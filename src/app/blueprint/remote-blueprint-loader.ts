import {
  BLUEPRINT_SCHEMA_VERSION,
  type BlueprintDocument,
} from "@/domain/document/blueprint-document";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import {
  isBaseBuiltinEntityId,
  resolveBaseBuiltinEntities,
} from "@/domain/registry/types/base-definition";
import { normalizeBlueprintDocument } from "@/shared/blueprints/blueprint-document-codec";
import { MAX_BLUEPRINT_ENTITIES, MAX_BLUEPRINT_GRID_COORDINATE } from "@/shared/blueprints/blueprint-input-limits";
import { readGameBlueprintInput } from "@/shared/blueprints/game-blueprint-input";
import { isGameBlueprint } from "@/shared/game-blueprint";
import {
  createImportedBlueprintDocument,
  parseBlueprintTransferText,
} from "./blueprint-transfer";

// 公共样本最大约 182 KiB；限制解压后的响应，避免外部输入无限占用内存。
export const REMOTE_BLUEPRINT_MAX_BYTES = 4 * 1024 * 1024;
export const REMOTE_BLUEPRINT_TIMEOUT_MS = 30_000;

const MAX_REMOTE_JSON_DEPTH = 64;
const DANGEROUS_JSON_KEYS: ReadonlySet<string> = new Set(["__proto__", "constructor", "prototype"]);
// 拒绝 ASCII 控制字符，避免 WHATWG URL 解析器静默剥离制表符或换行符绕过协议校验。
// eslint-disable-next-line no-control-regex
const URL_CONTROL_CHAR_PATTERN = /[\u0000-\u001F\u007F]/u;

export type RemoteBlueprintErrorCode =
  | "INVALID_PARAMETER"
  | "INVALID_BLUEPRINT"
  | "UNSUPPORTED_VERSION"
  | "BLUEPRINT_TOO_LARGE"
  | "TIMEOUT"
  | "LOAD_FAILED"
  | "HTTP_ERROR"
  | "INVALID_JSON";

export type RemoteBlueprintError = Error & {
  readonly code: RemoteBlueprintErrorCode;
};

export interface ResolveRemoteBlueprintUrlOptions {
  readonly baseHref?: string;
  readonly fileLabel?: string;
  readonly requireLoopbackBaseForHttp?: boolean;
}

export interface FetchRemoteBlueprintJsonOptions {
  readonly maxBytes?: number;
  readonly timeoutMs?: number | null;
  readonly fileLabel?: string;
}

export interface FetchRemoteBlueprintJsonResult {
  readonly json: unknown;
  readonly text: string;
  readonly responseUrl: string;
}

export interface LoadRemoteBlueprintForImportOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly pageHref?: string;
}

/** 构造带稳定业务错误码的远程蓝图异常对象。 */
export function createRemoteBlueprintError(
  code: RemoteBlueprintErrorCode,
  message: string,
): RemoteBlueprintError {
  return Object.assign(new Error(message), { code });
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isLoopbackHostname(hostname: string): boolean {
  return hostname === "localhost" || hostname === "127.0.0.1" || hostname === "[::1]";
}

function isBlueprintGridPoint(value: unknown): boolean {
  return isPlainRecord(value)
    && Number.isSafeInteger(value.x)
    && Number.isSafeInteger(value.y)
    && Math.abs(Number(value.x)) <= MAX_BLUEPRINT_GRID_COORDINATE
    && Math.abs(Number(value.y)) <= MAX_BLUEPRINT_GRID_COORDINATE;
}

function isWarehouseEndpoint(entityId: string): boolean {
  return entityId === "warehouse" || entityId.startsWith("warehouse:");
}

function validateBlueprintEntityLimitsAndStructure(blueprint: BlueprintDocument): void {
  const invalid = () => createRemoteBlueprintError("INVALID_BLUEPRINT", "蓝图内容无效或超出支持范围。");
  const entityEntries = Object.entries(blueprint.entities);

  if (entityEntries.length > MAX_BLUEPRINT_ENTITIES || blueprint.entityOrder.length > MAX_BLUEPRINT_ENTITIES) {
    throw createRemoteBlueprintError("BLUEPRINT_TOO_LARGE", `蓝图最多支持 ${MAX_BLUEPRINT_ENTITIES} 个实体。`);
  }

  for (const [id, entity] of entityEntries) {
    if (
      !isPlainRecord(entity)
      || entity.id !== id
      || typeof entity.definitionId !== "string"
      || !isBlueprintGridPoint(entity.position)
      || typeof entity.rotation !== "number"
      || ![0, 90, 180, 270].includes(entity.rotation)
      || !isPlainRecord(entity.config)
      || !Array.isArray(entity.tags)
      || !entity.tags.every((tag) => typeof tag === "string")
    ) {
      throw invalid();
    }
  }

  if (
    !isBlueprintGridPoint(blueprint.initialGridPoint)
    || new Set(blueprint.entityOrder).size !== blueprint.entityOrder.length
    || blueprint.entityOrder.length !== entityEntries.length
  ) {
    throw invalid();
  }

  for (const link of blueprint.slotLinks) {
    if (!link || typeof link.id !== "string" || !["share-all", "share-cap"].includes(link.linkType)) {
      throw invalid();
    }
    for (const endpoint of [link.source, link.target]) {
      if (
        !endpoint
        || typeof endpoint.entityId !== "string"
        || typeof endpoint.storageSlotGroupId !== "string"
        || typeof endpoint.slotId !== "string"
        || !(
          Object.hasOwn(blueprint.entities, endpoint.entityId)
          || isWarehouseEndpoint(endpoint.entityId)
          || isBaseBuiltinEntityId(endpoint.entityId)
        )
      ) {
        throw invalid();
      }
    }
  }
}

/**
 * 校验并解析远程蓝图 URL：强制 https:（本地 loopback 允许 http:），拒绝凭据、危险协议、控制字符与片段，
 * 并无损保留正常 query 参数与临时签名。
 */
export function resolveRemoteBlueprintUrl(
  rawUrl: unknown,
  baseHrefOrOptions?: string | ResolveRemoteBlueprintUrlOptions,
): string {
  const options = typeof baseHrefOrOptions === "string"
    ? { baseHref: baseHrefOrOptions }
    : (baseHrefOrOptions ?? {});
  const fileLabel = options.fileLabel ?? "蓝图";

  if (typeof rawUrl !== "string" || !rawUrl.trim()) {
    throw createRemoteBlueprintError("INVALID_PARAMETER", `请提供${fileLabel}文件地址。`);
  }

  if (URL_CONTROL_CHAR_PATTERN.test(rawUrl)) {
    throw createRemoteBlueprintError("INVALID_PARAMETER", `${fileLabel}文件地址无效。`);
  }

  let baseUrl: URL | undefined;
  if (options.baseHref !== undefined) {
    try {
      baseUrl = new URL(options.baseHref);
    } catch {
      throw createRemoteBlueprintError("INVALID_PARAMETER", `${fileLabel}文件地址无效。`);
    }
  }

  let url: URL;
  try {
    url = baseUrl !== undefined ? new URL(rawUrl, baseUrl) : new URL(rawUrl);
  } catch {
    throw createRemoteBlueprintError("INVALID_PARAMETER", `${fileLabel}文件地址无效。`);
  }

  const targetIsLoopbackHttp = url.protocol === "http:" && isLoopbackHostname(url.hostname);
  const loopbackHttpAllowed = options.requireLoopbackBaseForHttp
    ? (baseUrl !== undefined && baseUrl.protocol === "http:" && isLoopbackHostname(baseUrl.hostname) && targetIsLoopbackHttp)
    : targetIsLoopbackHttp;

  if (
    (url.protocol !== "https:" && !loopbackHttpAllowed)
    || url.username
    || url.password
    || url.href.includes("#")
  ) {
    throw createRemoteBlueprintError("INVALID_PARAMETER", `${fileLabel}地址须为不含凭据或片段的 HTTPS 文件地址。`);
  }

  return url.href;
}

/**
 * 流式拉取远程蓝图 JSON（credentials: "omit", mode: "cors"），限制最大字节数并支持取消与超时控制。
 */
export async function fetchRemoteBlueprintJson(
  url: string,
  signal?: AbortSignal,
  options?: FetchRemoteBlueprintJsonOptions,
): Promise<FetchRemoteBlueprintJsonResult> {
  signal?.throwIfAborted();

  const maxBytes = options?.maxBytes ?? REMOTE_BLUEPRINT_MAX_BYTES;
  const timeoutMs = options?.timeoutMs === undefined ? REMOTE_BLUEPRINT_TIMEOUT_MS : options.timeoutMs;
  const fileLabel = options?.fileLabel ?? "蓝图";
  const useTimeout = timeoutMs !== null && Number.isFinite(timeoutMs) && timeoutMs > 0;

  let requestAbort: AbortController | undefined;
  let timedOut = false;
  let onCallerAbort: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  if (useTimeout) {
    requestAbort = new AbortController();
    onCallerAbort = () => {
      requestAbort?.abort(signal?.reason);
    };
    signal?.addEventListener("abort", onCallerAbort, { once: true });
    timer = setTimeout(() => {
      timedOut = true;
      requestAbort?.abort(createRemoteBlueprintError("TIMEOUT", `${fileLabel}读取超时，请重试。`));
    }, timeoutMs);
  }

  const fetchSignal = requestAbort ? requestAbort.signal : signal;

  try {
    let response: Response;
    try {
      response = await fetch(url, { signal: fetchSignal, credentials: "omit", mode: "cors" });
    } catch (error) {
      if (timedOut) {
        throw createRemoteBlueprintError("TIMEOUT", `${fileLabel}读取超时，请重试。`);
      }
      signal?.throwIfAborted();
      throw createRemoteBlueprintError(
        "LOAD_FAILED",
        error instanceof Error ? `无法读取${fileLabel}文件：${error.message}` : `无法读取${fileLabel}文件。`,
      );
    }

    if (!response.ok) {
      throw createRemoteBlueprintError("HTTP_ERROR", `${fileLabel}加载失败（HTTP ${response.status}）。`);
    }

    const reader = response.body?.getReader();
    if (!reader) {
      throw createRemoteBlueprintError("INVALID_BLUEPRINT", `${fileLabel}响应为空。`);
    }

    const decoder = new TextDecoder();
    let bytes = 0;
    let text = "";

    try {
      while (true) {
        const chunk = await reader.read();
        if (chunk.done) {
          break;
        }
        bytes += chunk.value.byteLength;
        if (bytes > maxBytes) {
          throw createRemoteBlueprintError("BLUEPRINT_TOO_LARGE", `${fileLabel}文件不能超过 4 MiB。`);
        }
        text += decoder.decode(chunk.value, { stream: true });
      }
      text += decoder.decode();
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }

    if (timedOut) {
      throw createRemoteBlueprintError("TIMEOUT", `${fileLabel}读取超时，请重试。`);
    }
    signal?.throwIfAborted();

    let json: unknown;
    try {
      json = JSON.parse(text) as unknown;
    } catch {
      throw createRemoteBlueprintError("INVALID_JSON", `${fileLabel}文件不是有效的 JSON。`);
    }

    return {
      json,
      text,
      responseUrl: response.url || url,
    };
  } catch (error) {
    if (timedOut) {
      throw createRemoteBlueprintError("TIMEOUT", `${fileLabel}读取超时，请重试。`);
    }
    signal?.throwIfAborted();
    throw error;
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
    if (onCallerAbort !== undefined) {
      signal?.removeEventListener("abort", onCallerAbort);
    }
  }
}

/** 递归校验反序列化后的 JSON 安全性：限制嵌套深度（<= 64）、有限数值并拒绝原型污染键。 */
export function checkRemoteBlueprintJsonSafety(value: unknown, depth = 0): void {
  const invalid = () => createRemoteBlueprintError("INVALID_BLUEPRINT", "蓝图内容无效或超出支持范围。");
  if (depth > MAX_REMOTE_JSON_DEPTH || (typeof value === "number" && !Number.isFinite(value))) {
    throw invalid();
  }
  if (value === null || typeof value !== "object") {
    return;
  }
  if (Array.isArray(value)) {
    for (let index = 0; index < value.length; index += 1) {
      checkRemoteBlueprintJsonSafety(value[index], depth + 1);
    }
    return;
  }
  for (const [key, child] of Object.entries(value)) {
    if (DANGEROUS_JSON_KEYS.has(key)) {
      throw invalid();
    }
    checkRemoteBlueprintJsonSafety(child, depth + 1);
  }
}

/** 解码并严格校验规划器原生 BlueprintDocument（拒绝高于当前 schemaVersion 的文档）。 */
export function decodeRemoteNativeBlueprint(value: unknown): BlueprintDocument {
  const invalid = () => createRemoteBlueprintError("INVALID_BLUEPRINT", "蓝图内容无效或超出支持范围。");
  if (!isPlainRecord(value) || !Number.isInteger(value.schemaVersion)) {
    throw invalid();
  }
  if (Number(value.schemaVersion) > BLUEPRINT_SCHEMA_VERSION) {
    throw createRemoteBlueprintError("UNSUPPORTED_VERSION", "蓝图版本高于当前查看器支持的版本。");
  }

  // 迁移前检查有限数值、嵌套深度与危险对象键，迁移后再核对实体和链接结构。
  checkRemoteBlueprintJsonSafety(value);
  if (!isPlainRecord(value.entities) || Object.keys(value.entities).length > MAX_BLUEPRINT_ENTITIES) {
    throw invalid();
  }

  for (const [id, entity] of Object.entries(value.entities)) {
    if (
      !isPlainRecord(entity)
      || entity.id !== id
      || typeof entity.definitionId !== "string"
      || !isBlueprintGridPoint(entity.position)
      || typeof entity.rotation !== "number"
      || ![0, 90, 180, 270].includes(entity.rotation)
      || !isPlainRecord(entity.config)
      || !Array.isArray(entity.tags)
      || !entity.tags.every((tag) => typeof tag === "string")
    ) {
      throw invalid();
    }
  }

  let blueprint: BlueprintDocument | null;
  try {
    blueprint = normalizeBlueprintDocument(value);
  } catch {
    throw invalid();
  }
  if (blueprint === null) {
    throw invalid();
  }

  validateBlueprintEntityLimitsAndStructure(blueprint);
  return blueprint;
}

/** 校验蓝图所引用的基地、设备定义与基地内建设备在当前注册表中均存在。 */
export function validateRemoteBlueprintRegistryReferences(
  blueprint: BlueprintDocument,
  registry: RegistryContract,
): void {
  if (!registry.baseDefinitions.some((base) => base.id === blueprint.baseId)) {
    throw createRemoteBlueprintError("INVALID_BLUEPRINT", "蓝图引用了未知基地。");
  }

  for (const entity of Object.values(blueprint.entities)) {
    if (!registry.queries.findEntityDefinition(entity.definitionId)) {
      throw createRemoteBlueprintError("INVALID_BLUEPRINT", `蓝图引用了未知设备：${entity.definitionId}`);
    }
  }

  const builtinIds = new Set(
    resolveBaseBuiltinEntities({
      baseDefinitions: registry.baseDefinitions,
      baseId: blueprint.baseId,
    }).map((entity) => entity.id),
  );

  for (const link of blueprint.slotLinks) {
    for (const { entityId } of [link.source, link.target]) {
      if (isBaseBuiltinEntityId(entityId) && !builtinIds.has(entityId)) {
        throw createRemoteBlueprintError("INVALID_BLUEPRINT", `蓝图引用了目标基地中不存在的内建设备：${entityId}`);
      }
    }
  }
}

function precheckRemoteBlueprintCapacityAndVersion(value: unknown): "native" | "transfer" {
  if (!isPlainRecord(value)) {
    throw createRemoteBlueprintError("INVALID_BLUEPRINT", "蓝图内容无效或超出支持范围。");
  }

  if (!isGameBlueprint(value) && "schemaVersion" in value) {
    if (typeof value.schemaVersion !== "number" || !Number.isInteger(value.schemaVersion) || value.schemaVersion < 1) {
      throw createRemoteBlueprintError("INVALID_BLUEPRINT", "蓝图内容无效或超出支持范围。");
    }
    if (value.schemaVersion > BLUEPRINT_SCHEMA_VERSION) {
      throw createRemoteBlueprintError("UNSUPPORTED_VERSION", "蓝图版本高于当前查看器支持的版本。");
    }
    if (isPlainRecord(value.entities) && Object.keys(value.entities).length > MAX_BLUEPRINT_ENTITIES) {
      throw createRemoteBlueprintError("BLUEPRINT_TOO_LARGE", `蓝图最多支持 ${MAX_BLUEPRINT_ENTITIES} 个实体。`);
    }
    return "native";
  }

  if (Array.isArray(value.devices) && value.devices.length > MAX_BLUEPRINT_ENTITIES) {
    throw createRemoteBlueprintError("BLUEPRINT_TOO_LARGE", `蓝图最多支持 ${MAX_BLUEPRINT_ENTITIES} 个实体。`);
  }

  const gameInput = readGameBlueprintInput(value);
  if (gameInput !== undefined && isPlainRecord(gameInput.data) && Array.isArray(gameInput.data.nodes)
    && gameInput.data.nodes.length > MAX_BLUEPRINT_ENTITIES) {
    throw createRemoteBlueprintError("BLUEPRINT_TOO_LARGE", `蓝图最多支持 ${MAX_BLUEPRINT_ENTITIES} 个实体。`);
  }

  return "transfer";
}

/**
 * 供 Standalone 外部导入使用的远程蓝图加载入口：
 * 校验 URL → 流式拉取 JSON（带超时与取消）→ 安全检查 JSON → 解析与版本迁移 → 实体数上限与注册表引用校验
 * → 生成可直接传给 SaveBlueprintDialog.openImported(...) 的导入副本（保留 legacyImports 迁移标记）。
 */
export async function loadRemoteBlueprintForImport(
  rawUrl: string,
  registry: RegistryContract,
  options?: LoadRemoteBlueprintForImportOptions,
): Promise<BlueprintDocument> {
  const signal = options?.signal;
  signal?.throwIfAborted();

  const resolvedUrl = resolveRemoteBlueprintUrl(rawUrl, options?.pageHref);
  const { json, text } = await fetchRemoteBlueprintJson(resolvedUrl, signal, {
    timeoutMs: options?.timeoutMs ?? REMOTE_BLUEPRINT_TIMEOUT_MS,
  });

  signal?.throwIfAborted();
  checkRemoteBlueprintJsonSafety(json);

  const kind = precheckRemoteBlueprintCapacityAndVersion(json);
  if (kind === "native") {
    // 复用严格原生解码器检查实体与链接结构完整性（防止调试开关等绕过 schemaVersion 拒绝）。
    decodeRemoteNativeBlueprint(json);
  }

  const parsed = parseBlueprintTransferText(text, registry);
  if (parsed === null) {
    throw createRemoteBlueprintError("INVALID_BLUEPRINT", "蓝图内容无效或超出支持范围。");
  }

  validateBlueprintEntityLimitsAndStructure(parsed);
  validateRemoteBlueprintRegistryReferences(parsed, registry);

  return createImportedBlueprintDocument(parsed);
}
