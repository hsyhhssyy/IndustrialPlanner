import { BLUEPRINT_SCHEMA_VERSION, type BlueprintDocument } from "@/domain/document/blueprint-document";
import type { ScenePresentation } from "@/domain/document/scene-view-input";
import { createWorldDocument, type CacheLinkEndpointDefinition, type WorldDocument, type WorldEntity } from "@/domain/document/world-document";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import { BASE_BUILTIN_ENTITY_ID_PREFIX, buildBaseBuiltinEntityId, isBaseBuiltinEntityId } from "@/domain/registry/types/base-definition";
import type { GridPoint, GridRect } from "@/domain/shared/grid";
import { convertGameBlueprint, isGameBlueprint } from "@/shared/game-blueprint";
import { normalizeBlueprintDocument } from "@/shared/blueprints/blueprint-document-codec";
import { MAX_BLUEPRINT_ENTITIES, MAX_BLUEPRINT_GRID_COORDINATE } from "@/shared/blueprints/blueprint-input-limits";
import { resolveBlueprintLayoutRegions } from "@/shared/geometry/blueprint-layout-regions";
import { resolveEntityGridGeometry, type ResolvedEntityGridGeometry } from "@/shared/geometry/entity-grid-geometry";
import { getGridBoundingBox } from "@/shared/geometry/grid";
import { translateRegionRects } from "@/shared/geometry/region-rects";
import { toJS } from "mobx";
import {
  checkRemoteBlueprintJsonSafety,
  decodeRemoteNativeBlueprint,
  fetchRemoteBlueprintJson,
  REMOTE_BLUEPRINT_MAX_BYTES,
  REMOTE_BLUEPRINT_TIMEOUT_MS,
  resolveRemoteBlueprintUrl,
  validateRemoteBlueprintRegistryReferences,
} from "../blueprint";

interface EmbedLayoutEntry {
  url: string;
  position: GridPoint;
}

type EmbedBlueprintSource =
  | { blueprintUrl: string; exportOfficial: boolean; layout?: never; allowMove?: never; showRegion?: never }
  | { blueprintUrl?: never; exportOfficial?: never; layout: readonly EmbedLayoutEntry[]; allowMove: boolean; showRegion: boolean };

type RemoteEmbedLayoutSource = {
  blueprintUrl?: never;
  exportOfficial?: never;
  layout?: never;
  layoutUrl: string;
  allowMove: boolean;
  showRegion: boolean;
};

interface EmbedBlueprintSettings {
  baseId?: string;
  view: "3d-top" | "blueprint";
  animations: boolean;
  autoplay: boolean;
  showBase: boolean;
  warmupSeconds: number;
}

export type BlueprintEmbedOptions = EmbedBlueprintSource & EmbedBlueprintSettings;
export type BlueprintEmbedRequestOptions = (
  | (EmbedBlueprintSource & { layoutUrl?: never })
  | RemoteEmbedLayoutSource
) & EmbedBlueprintSettings;

export interface EmbedLayoutPosition {
  readonly f: string;
  readonly p: string;
}

interface EmbedLayoutScene {
  blueprint: BlueprintDocument;
  regionAnnotations: NonNullable<ScenePresentation["regionAnnotations"]>;
}

type EmbedLayoutPreview = EmbedLayoutScene & { valid: boolean };
type EmbedLayoutMove = EmbedLayoutScene & { layout: readonly EmbedLayoutPosition[]; movedIndex: number };

export type EmbedLayoutPlacementValidator = (blueprint: BlueprintDocument, movedEntityIds: readonly string[]) => boolean;

export interface EmbedLayout {
  readonly enabled: boolean;
  getSnapshot(): readonly EmbedLayoutPosition[];
  getInstanceIndex(entityId: string): number | undefined;
  getPosition(index: number): GridPoint | undefined;
  preview(index: number, position: GridPoint, validatePlacement: EmbedLayoutPlacementValidator): EmbedLayoutPreview | null;
  move(index: number, position: GridPoint, validatePlacement: EmbedLayoutPlacementValidator): EmbedLayoutMove | null;
}

const EMBED_LAYOUT_REGION_COLORS = [
  "#3B82F6", "#10B981", "#F59E0B", "#EF4444", "#8B5CF6", "#06B6D4",
  "#EC4899", "#84CC16", "#F97316", "#6366F1", "#14B8A6", "#A855F7",
];

// 公共样本最大约 182 KiB；限制解压后的响应，避免外部输入无限占用内存。
// AI-REMOVED 2026-12-07:
// Reason: 远程蓝图拉取字节上限与超时常量抽取至 src/app/blueprint/remote-blueprint-loader.ts 供 Embed 与 Standalone 共用。
// Trigger: 集成外部蓝图 URL 导入功能。
// Evidence: ../blueprint 导出 REMOTE_BLUEPRINT_MAX_BYTES 与 REMOTE_BLUEPRINT_TIMEOUT_MS。
// Replacement: REMOTE_BLUEPRINT_MAX_BYTES / REMOTE_BLUEPRINT_TIMEOUT_MS
// Risk: Low
// Human Review: Required
//
// Original code:
// export const EMBED_BLUEPRINT_MAX_BYTES = 4 * 1024 * 1024;
// export const EMBED_BLUEPRINT_TIMEOUT_MS = 30_000;
export const EMBED_BLUEPRINT_MAX_BYTES = REMOTE_BLUEPRINT_MAX_BYTES;
export const EMBED_BLUEPRINT_TIMEOUT_MS = REMOTE_BLUEPRINT_TIMEOUT_MS;

export function embedError(code: string, message: string): Error & { code: string } {
  return Object.assign(new Error(message), { code });
}

export function parseBlueprintExportUrl(href: string): string {
  const page = new URL(href);
  const params = page.searchParams;
  if (params.getAll("blueprintUrl").length > 1) {
    throw embedError("INVALID_PARAMETER", "参数 blueprintUrl 不可重复。");
  }
  return resolveEmbedFileUrl(params.get("blueprintUrl"), page);
}

export function parseBlueprintEmbedOptions(href: string): BlueprintEmbedRequestOptions {
  const page = new URL(href);
  const params = page.searchParams;
  for (const key of ["embed", "blueprintUrl", "layoutUrl", "baseId", "view", "animations", "autoplay", "showBase", "allowMove", "showRegion", "exportOfficial", "warmupSeconds"]) {
    if (params.getAll(key).length > 1) throw embedError("INVALID_PARAMETER", `参数 ${key} 不可重复。`);
  }
  const embed = params.get("embed");
  const layoutUrl = params.get("layoutUrl");
  if (layoutUrl !== null && embed !== "layout") {
    throw embedError("INVALID_PARAMETER", "参数 layoutUrl 仅用于 embed=layout。");
  }
  if (embed !== "blueprint" && params.has("blueprintUrl")) {
    throw embedError("INVALID_PARAMETER", "清单模式请通过各条目的 f 指定蓝图文件。");
  }
  const flag = (key: string, fallback = "0") => {
    const value = params.get(key) ?? fallback;
    if (value !== "0" && value !== "1") throw embedError("INVALID_PARAMETER", `参数 ${key} 必须为 0 或 1。`);
    return value === "1";
  };
  const allowMove = flag("allowMove");
  const showRegion = flag("showRegion");
  const exportOfficial = flag("exportOfficial");
  const source = embed === "blueprint"
    ? { blueprintUrl: resolveEmbedFileUrl(params.get("blueprintUrl"), page), exportOfficial }
    : embed === "layout" ? { layoutUrl: resolveEmbedFileUrl(layoutUrl, page, "蓝图清单"), allowMove, showRegion }
      : { layout: parseInlineEmbedLayout(embed, page), allowMove, showRegion };
  const baseId = params.get("baseId");
  if (baseId !== null && !baseId.trim()) throw embedError("INVALID_PARAMETER", "参数 baseId 必须为有效基地 ID。");
  const view = params.get("view") ?? "3d-top";
  if (view !== "3d-top" && view !== "blueprint") throw embedError("INVALID_PARAMETER", "未知的蓝图显示模式。");
  const warmup = params.get("warmupSeconds") ?? "0";
  const warmupSeconds = Number(warmup);
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(warmup) || !Number.isFinite(warmupSeconds)) {
    throw embedError("INVALID_PARAMETER", "参数 warmupSeconds 必须为非负有限秒数。");
  }
  return { ...source, ...(baseId === null ? {} : { baseId }),
    view, animations: flag("animations"), autoplay: flag("autoplay"), showBase: flag("showBase", "1"), warmupSeconds };
}

function parseInlineEmbedLayout(value: string | null, page: URL): EmbedLayoutEntry[] {
  let layout: unknown;
  try { layout = JSON.parse(value ?? ""); }
  catch { throw embedError("INVALID_PARAMETER", "参数 embed 须为 blueprint、layout 或有效的蓝图清单 JSON。"); }
  return parseEmbedLayout(layout, page);
}

function parseEmbedLayout(layout: unknown, base: URL): EmbedLayoutEntry[] {
  if (!Array.isArray(layout) || layout.length === 0) {
    throw embedError("INVALID_PARAMETER", "蓝图清单必须为非空数组。");
  }
  return layout.map((entry: unknown, index) => {
    if (!record(entry)) throw embedError("INVALID_PARAMETER", `蓝图清单第 ${index + 1} 项须为对象。`);
    const match = typeof entry.p === "string" ? /^(-?\d+)x(-?\d+)$/.exec(entry.p) : null;
    const position = match && { x: Number(match[1]), y: Number(match[2]) };
    if (!position || !point(position)) {
      throw embedError("INVALID_POSITION", `蓝图清单第 ${index + 1} 项的 p 须为两个有效整数格坐标，以小写 x 分隔。`);
    }
    try {
      return { url: resolveEmbedFileUrl(entry.f, base), position };
    } catch (error) {
      throw layoutEntryError(index, null, error);
    }
  });
}

function resolveEmbedFileUrl(source: unknown, base: URL, file = "蓝图"): string {
  // AI-REMOVED 2026-12-07:
  // Reason: 远程 URL 安全校验抽取至 src/app/blueprint/remote-blueprint-loader.ts。
  // Trigger: 集成外部蓝图 URL 导入功能。
  // Evidence: ../blueprint 导出 resolveRemoteBlueprintUrl。
  // Replacement: resolveRemoteBlueprintUrl
  // Risk: Low；通过 requireLoopbackBaseForHttp: true 保持 Embed 对本地开发 loopback 的原有校验语义。
  // Human Review: Required
  //
  // Original code:
  // if (typeof source !== "string" || !source.trim()) {
  //   throw embedError("INVALID_PARAMETER", `请提供${file}文件地址。`);
  // }
  // let url: URL;
  // try { url = new URL(source, base); }
  // catch { throw embedError("INVALID_PARAMETER", `${file}文件地址无效。`); }
  // const loopback = (value: string) => ["localhost", "127.0.0.1", "[::1]"].includes(value);
  // const localDevelopment = base.protocol === "http:" && loopback(base.hostname)
  //   && url.protocol === "http:" && loopback(url.hostname);
  // if ((url.protocol !== "https:" && !localDevelopment) || url.username || url.password || url.href.includes("#")) {
  //   throw embedError("INVALID_PARAMETER", `${file}地址须为不含凭据或片段的 HTTPS 文件地址。`);
  // }
  // return url.href;
  return resolveRemoteBlueprintUrl(source, {
    baseHref: base.href,
    fileLabel: file,
    requireLoopbackBaseForHttp: true,
  });
}

export async function loadEmbedBlueprint(url: string, signal: AbortSignal): Promise<BlueprintDocument> {
  return decodeEmbedBlueprint((await fetchEmbedBlueprintJson(url, signal)).json);
}

export type EmbedBlueprintLoadProgress =
  | { stage: "manifest" }
  | { stage: "files"; completed: number; total: number }
  | { stage: "registry" }
  | { stage: "layout" };

export async function resolveBlueprintEmbedOptions(
  options: BlueprintEmbedRequestOptions,
  signal: AbortSignal,
): Promise<BlueprintEmbedOptions> {
  signal.throwIfAborted();
  if (options.layoutUrl === undefined) return options;

  const { layoutUrl, ...settings } = options;
  const { json, responseUrl } = await fetchEmbedBlueprintJson(layoutUrl, signal, "蓝图清单");
  const base = new URL(resolveEmbedFileUrl(responseUrl, new URL(layoutUrl), "蓝图清单"));
  return { ...settings, layout: parseEmbedLayout(json, base) };
}

export async function fetchEmbedNativeBlueprintInput(
  url: string,
  signal: AbortSignal,
  timeoutMs: number = EMBED_BLUEPRINT_TIMEOUT_MS,
): Promise<unknown> {
  // AI-REMOVED 2026-12-07:
  // Reason: 超时取消与流式 JSON 读取逻辑抽取至 fetchRemoteBlueprintJson 统一维护。
  // Trigger: 集成外部蓝图 URL 导入功能。
  // Evidence: fetchRemoteBlueprintJson 内置 AbortSignal 透传与超时控制并抛出同款 TIMEOUT 错误码。
  // Replacement: fetchRemoteBlueprintJson
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // signal.throwIfAborted();
  // const requestAbort = new AbortController();
  // let timedOut = false;
  // const onCallerAbort = () => requestAbort.abort(signal.reason);
  // signal.addEventListener("abort", onCallerAbort, { once: true });
  // const timer = setTimeout(() => {
  //   timedOut = true;
  //   requestAbort.abort(embedError("TIMEOUT", "蓝图读取超时，请重试。"));
  // }, timeoutMs);
  // try {
  //   const { json } = await fetchEmbedBlueprintJson(url, requestAbort.signal);
  //   if (timedOut) throw embedError("TIMEOUT", "蓝图读取超时，请重试。");
  //   signal.throwIfAborted();
  //   return preflightNativeBlueprintExportInput(json);
  // } catch (error) {
  //   if (timedOut) throw embedError("TIMEOUT", "蓝图读取超时，请重试。");
  //   signal.throwIfAborted();
  //   throw error;
  // } finally {
  //   clearTimeout(timer);
  //   signal.removeEventListener("abort", onCallerAbort);
  // }
  const { json } = await fetchRemoteBlueprintJson(url, signal, {
    maxBytes: EMBED_BLUEPRINT_MAX_BYTES,
    timeoutMs,
  });
  return preflightNativeBlueprintExportInput(json);
}

export function preflightNativeBlueprintExportInput(value: unknown): unknown {
  checkEmbedJson(value);
  if (isGameBlueprint(value)) {
    throw embedError("INVALID_BLUEPRINT", "该文件为游戏蓝图，仅支持导出规划器原生蓝图。");
  }
  const invalid = () => embedError("INVALID_BLUEPRINT", "蓝图内容无效或超出支持范围。");
  if (!record(value) || !Number.isInteger(value.schemaVersion) || Number(value.schemaVersion) < 1) {
    throw invalid();
  }
  if (Number(value.schemaVersion) > BLUEPRINT_SCHEMA_VERSION) {
    throw embedError("UNSUPPORTED_VERSION", "蓝图版本高于当前查看器支持的版本。");
  }
  if (!record(value.entities)) throw invalid();
  if (Object.keys(value.entities).length > MAX_BLUEPRINT_ENTITIES) {
    throw embedError("BLUEPRINT_TOO_LARGE", `蓝图最多可导出 ${MAX_BLUEPRINT_ENTITIES} 个实体。`);
  }
  for (const [id, entity] of Object.entries(value.entities)) {
    if (!record(entity) || entity.id !== id || typeof entity.definitionId !== "string"
      || !record(entity.config)
      || !Array.isArray(entity.tags) || !entity.tags.every(tag => typeof tag === "string")) {
      throw invalid();
    }
  }
  if (!Array.isArray(value.slotLinks)) throw invalid();
  for (const link of value.slotLinks) {
    if (!record(link) || typeof link.id !== "string" || typeof link.linkType !== "string"
      || !record(link.source) || typeof link.source.entityId !== "string"
      || typeof link.source.storageSlotGroupId !== "string" || typeof link.source.slotId !== "string"
      || !record(link.target) || typeof link.target.entityId !== "string"
      || typeof link.target.storageSlotGroupId !== "string" || typeof link.target.slotId !== "string") {
      throw invalid();
    }
  }
  let blueprint: BlueprintDocument | null;
  try { blueprint = normalizeBlueprintDocument(value); }
  catch { throw invalid(); }
  if (blueprint === null || !point(blueprint.initialGridPoint)) throw invalid();
  return value;
}

export async function readEmbedBlueprintFiles(
  request: BlueprintEmbedRequestOptions,
  signal: AbortSignal,
  onProgress?: (progress: EmbedBlueprintLoadProgress) => void | Promise<void>,
) {
  if (request.layoutUrl !== undefined) {
    signal.throwIfAborted();
    await onProgress?.({ stage: "manifest" });
  }
  const options = request.layoutUrl === undefined ? request : await resolveBlueprintEmbedOptions(request, signal);
  const nativeBaseIds = new Set<string>();
  const entries = options.layout ?? [{ url: options.blueprintUrl }];
  const decoded = new Map<string, { kind: "game"; value: unknown } | { kind: "native"; blueprint: BlueprintDocument }>();
  const total = new Set(entries.map(entry => entry.url)).size;
  const preserveRawNativeInput = options.layout === undefined && options.exportOfficial === true;
  let rawNativeBlueprintInput: unknown;
  signal.throwIfAborted();
  await onProgress?.({ stage: "files", completed: 0, total });
  for (const [index, entry] of entries.entries()) {
    if (decoded.has(entry.url)) continue;
    try {
      const { json: value } = await fetchEmbedBlueprintJson(entry.url, signal);
      if (isGameBlueprint(value)) {
        checkEmbedJson(value);
        decoded.set(entry.url, { kind: "game", value });
      } else {
        const blueprint = decodeEmbedBlueprint(value);
        nativeBaseIds.add(blueprint.baseId);
        decoded.set(entry.url, { kind: "native", blueprint });
        if (preserveRawNativeInput && index === 0) {
          rawNativeBlueprintInput = structuredClone(value);
        }
      }
    } catch (error) {
      signal.throwIfAborted();
      throw options.layout ? layoutEntryError(index, entry.url, error) : error;
    }
    signal.throwIfAborted();
    await onProgress?.({ stage: "files", completed: decoded.size, total });
  }

  return {
    options,
    entries,
    decoded,
    nativeBaseIds,
    ...(rawNativeBlueprintInput === undefined ? {} : { rawNativeBlueprintInput }),
  };
}

export async function loadEmbedBlueprintScene(
  request: BlueprintEmbedRequestOptions,
  registrySource: RegistryContract | Promise<RegistryContract>,
  signal: AbortSignal,
  onProgress?: (progress: EmbedBlueprintLoadProgress) => void | Promise<void>,
): Promise<EmbedLayoutScene & { options: BlueprintEmbedOptions; layout?: EmbedLayout; rawNativeBlueprintInput?: unknown }> {
  let reportFiles = true;
  let registryReady = false;
  const [registry, { options, entries, decoded, nativeBaseIds, rawNativeBlueprintInput }] = await Promise.all([
    Promise.resolve(registrySource).then(registry => {
      if (request.baseId !== undefined && !registry.baseDefinitions.some(base => base.id === request.baseId)) {
        throw embedError("INVALID_PARAMETER", `未知的基地 ID：${request.baseId}。`);
      }
      registryReady = true;
      return registry;
    }),
    readEmbedBlueprintFiles(request, signal, onProgress && (progress => {
      if (reportFiles) return onProgress(progress);
    })).then(async files => {
      signal.throwIfAborted();
      if (reportFiles && !registryReady) await onProgress?.({ stage: "registry" });
      return files;
    }),
  ]).finally(() => { reportFiles = false; });
  signal.throwIfAborted();
  if (options.baseId === undefined && nativeBaseIds.size > 1) {
    throw embedError("BASE_CONFLICT", `原生蓝图的基地不同（${[...nativeBaseIds].join("、")}），请显式指定 baseId。`);
  }
  await onProgress?.({ stage: "layout" });
  signal.throwIfAborted();
  const baseId = options.baseId ?? nativeBaseIds.values().next().value ?? "draft_box";
  const converted = new Map<string, BlueprintDocument>();
  let entityCount = 0;
  const blueprints = entries.map((entry, index) => {
    signal.throwIfAborted();
    try {
      const existing = converted.get(entry.url);
      const source = decoded.get(entry.url)!;
      const blueprint = existing ?? (source.kind === "game"
        ? convertGameBlueprint(source.value, registry, { baseId })
        : rebaseEmbedBlueprint(source.blueprint, baseId));
      if (!existing) {
        validateEmbedRegistryReferences(blueprint, registry);
        converted.set(entry.url, blueprint);
      }
      entityCount += blueprint.entityOrder.length;
      if (entityCount > MAX_BLUEPRINT_ENTITIES) {
        throw embedError("BLUEPRINT_TOO_LARGE", `蓝图最多可展示 ${MAX_BLUEPRINT_ENTITIES} 个实体。`);
      }
      return blueprint;
    } catch (error) {
      const failure = record(error) && typeof error.code === "string" ? error
        : embedError("INVALID_BLUEPRINT", error instanceof Error ? error.message : "蓝图内容无效。");
      throw options.layout ? layoutEntryError(index, entry.url, failure) : failure;
    }
  });
  const [first] = blueprints;
  if (first === undefined) throw embedError("INVALID_PARAMETER", "蓝图清单必须为非空数组。");
  if (!options.layout) {
    return {
      blueprint: first,
      options,
      regionAnnotations: [],
      ...(rawNativeBlueprintInput === undefined ? {} : { rawNativeBlueprintInput }),
    };
  }

  return { ...createEmbedLayoutScene(first, blueprints, options.layout, options.allowMove, registry, signal), options };
}

interface EmbedLayoutInstance {
  readonly instanceId: string;
  readonly url: string;
  readonly name: string;
  readonly geometry: ResolvedEntityGridGeometry | null;
  readonly entities: readonly WorldEntity[];
  readonly slotLinks: BlueprintDocument["slotLinks"];
  readonly regions: BlueprintDocument["regions"];
}

interface PlacedEmbedLayoutInstance {
  readonly position: GridPoint;
  readonly entities: readonly WorldEntity[];
  readonly regions: BlueprintDocument["regions"];
  readonly rects: readonly GridRect[];
}

function createEmbedLayoutScene(
  first: BlueprintDocument,
  blueprints: readonly BlueprintDocument[],
  entries: readonly EmbedLayoutEntry[],
  enabled: boolean,
  registry: RegistryContract,
  signal: AbortSignal,
): EmbedLayoutScene & { layout: EmbedLayout } {
  const entityDefinitionMap = new Map(registry.entityDefinitions.map(definition => [definition.id, definition]));
  const geometryByBlueprint = new Map<BlueprintDocument, ReturnType<typeof resolveEntityGridGeometry>>();
  const instances = entries.map((entry, index): EmbedLayoutInstance => {
    signal.throwIfAborted();
    const blueprint = blueprints[index]!;
    if (!geometryByBlueprint.has(blueprint)) {
      geometryByBlueprint.set(blueprint, resolveEntityGridGeometry({
        entities: Object.values(blueprint.entities), entityDefinitionMap,
      }));
    }
    const prefix = `embed-${index + 1}:`;
    const remapEndpoint = (endpoint: CacheLinkEndpointDefinition): CacheLinkEndpointDefinition => {
      const { entityId, storageSlotGroupId, slotId } = endpoint;
      return { entityId: isWarehouseEndpoint(entityId) || isBaseBuiltinEntityId(entityId) ? entityId : prefix + entityId,
        storageSlotGroupId, slotId };
    };
    return {
      instanceId: `embed-layout-${index + 1}`,
      url: entry.url,
      name: blueprint.name,
      geometry: geometryByBlueprint.get(blueprint) ?? null,
      entities: blueprint.entityOrder.map(id => ({ ...structuredClone(blueprint.entities[id]!), id: prefix + id })),
      slotLinks: blueprint.slotLinks.map(link => ({
        ...link, id: prefix + link.id, source: remapEndpoint(link.source), target: remapEndpoint(link.target),
      })),
      regions: blueprint.regions.map(region => ({ ...region, id: prefix + region.id })),
    };
  });
  const placements = entries.map((entry, index) => {
    signal.throwIfAborted();
    const placement = placeEmbedLayoutInstance(instances[index]!, entry.position);
    if (placement === null) {
      throw layoutEntryError(index, entry.url, embedError("INVALID_POSITION", "蓝图摆放后超出可支持的网格范围。"));
    }
    return placement;
  });
  const entityOrder = instances.flatMap(instance => instance.entities.map(entity => entity.id));
  const slotLinks = instances.flatMap(instance => instance.slotLinks);
  const compose = (placed: readonly PlacedEmbedLayoutInstance[]): EmbedLayoutScene => {
    const entities: BlueprintDocument["entities"] = {};
    for (const placement of placed) {
      for (const entity of placement.entities) entities[entity.id] = entity;
    }
    const bounds = getGridBoundingBox(placed.flatMap(({ position }, index) => {
      const footprint = instances[index]!.geometry?.boundingBox;
      return footprint === undefined ? [] : [{ position, footprint }];
    }));
    const regionAnnotations = resolveBlueprintLayoutRegions(placed.map(({ rects }, index) => ({
      instanceId: instances[index]!.instanceId, rects,
    }))).flatMap(({ instanceId, rects, labelAnchor }, index) => {
      if (labelAnchor === null) return [];
      const color = EMBED_LAYOUT_REGION_COLORS[index % EMBED_LAYOUT_REGION_COLORS.length]!;
      const name = instances[index]!.name;
      return [{ annotation: { id: instanceId, name, description: "", color, rects }, labelAnchor }];
    });
    const blueprint: BlueprintDocument = {
      ...first, entities, entityOrder, slotLinks, regions: placed.flatMap(placement => placement.regions),
      initialGridPoint: { x: bounds?.left ?? 0, y: bounds?.top ?? 0 },
    };
    return { blueprint, regionAnnotations };
  };
  const initial = compose(placements);
  signal.throwIfAborted();
  const layout = enabled ? createMovableEmbedLayout(instances, placements, initial, compose)
    : createFixedEmbedLayout(getEmbedLayoutPositions(instances, placements));
  return { ...initial, layout };
}

function placeEmbedLayoutInstance(instance: EmbedLayoutInstance, position: GridPoint): PlacedEmbedLayoutInstance | null {
  if (!point(position)) return null;
  const bounds = instance.geometry?.boundingBox;
  // AI-REMOVED 2026-12-04:
  // Reason: 拼合初次加载与拖动预览共用同一坐标校验，预览失败需要返回空候选。
  // Trigger: ST3-RQ-018 拒绝越界落位，并保留初次加载的清单行号错误。
  // Evidence: createEmbedLayoutScene 包装无效位置错误，preview/move 不提交空候选。
  // Replacement: 本函数直接返回 null，由调用入口决定错误行为。
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // const ensurePosition = (position: GridPoint) => {
  //   if (!point(position)) throw layoutEntryError(index, entry.url,
  //     embedError("INVALID_POSITION", "蓝图摆放后超出可支持的网格范围。"));
  // };
  if (bounds !== undefined && !point({ x: position.x + bounds.width - 1, y: position.y + bounds.height - 1 })) return null;
  const offset = { x: position.x - (bounds?.left ?? 0), y: position.y - (bounds?.top ?? 0) };
  for (const region of instance.regions) {
    for (const rect of region.rects) {
      if (!point({ x: rect.x + offset.x, y: rect.y + offset.y })
        || !point({ x: rect.x + rect.width + offset.x - 1, y: rect.y + rect.height + offset.y - 1 })) return null;
    }
  }
  const regions = instance.regions.map(region => ({ ...region, rects: translateRegionRects(region.rects, offset) }));
  const rects = instance.geometry?.entries.map(({ gridArea: { position, footprint } }) => ({
    x: position.x + offset.x, y: position.y + offset.y, width: footprint.width, height: footprint.height,
  })) ?? [];
  const entities = instance.entities.map(entity => ({
    ...entity, position: { x: entity.position.x + offset.x, y: entity.position.y + offset.y },
  }));
  return { position: { ...position }, entities, regions, rects };
}

function getEmbedLayoutPositions(
  instances: readonly EmbedLayoutInstance[],
  placements: readonly PlacedEmbedLayoutInstance[],
): readonly EmbedLayoutPosition[] {
  return Object.freeze(placements.map(({ position: { x, y } }, index) =>
    Object.freeze({ f: instances[index]!.url, p: `${x}x${y}` })));
}

function createFixedEmbedLayout(snapshot: readonly EmbedLayoutPosition[]): EmbedLayout {
  return {
    enabled: false,
    getSnapshot: () => snapshot,
    getInstanceIndex: () => undefined,
    getPosition: () => undefined,
    preview: () => null,
    move: () => null,
  };
}

function createMovableEmbedLayout(
  instances: readonly EmbedLayoutInstance[],
  placements: PlacedEmbedLayoutInstance[],
  initial: EmbedLayoutScene,
  compose: (placements: readonly PlacedEmbedLayoutInstance[]) => EmbedLayoutScene,
): EmbedLayout {
  const entityOwners = new Map<string, number>();
  const memberIds = instances.map((instance, index) => instance.entities.map(({ id }) => {
    entityOwners.set(id, index);
    return id;
  }));
  let current = initial;
  let snapshot = getEmbedLayoutPositions(instances, placements);
  let cached: {
    index: number;
    placement: PlacedEmbedLayoutInstance;
    result: EmbedLayoutPreview;
    validatePlacement: EmbedLayoutPlacementValidator;
  } | undefined;
  const candidate = (index: number, position: GridPoint, validatePlacement: EmbedLayoutPlacementValidator) => {
    const instance = instances[index];
    const movedEntityIds = memberIds[index];
    if (instance === undefined || movedEntityIds === undefined || movedEntityIds.length === 0) return null;
    if (cached?.index === index && cached.validatePlacement === validatePlacement
      && cached.placement.position.x === position.x && cached.placement.position.y === position.y) return cached;
    const placement = placeEmbedLayoutInstance(instance, position);
    if (placement === null) return null;
    const result = compose(placements.map((existing, currentIndex) => currentIndex === index ? placement : existing));
    cached = {
      index,
      placement,
      result: { ...result, valid: validatePlacement(result.blueprint, movedEntityIds) },
      validatePlacement,
    };
    return cached;
  };
  return {
    enabled: true,
    getSnapshot: () => snapshot,
    getInstanceIndex: entityId => entityOwners.get(entityId),
    getPosition: index => {
      const position = placements[index]?.position;
      return position === undefined ? undefined : { ...position };
    },
    preview: (index, position, validatePlacement) => {
      const original = placements[index]?.position;
      if (original?.x === position.x && original.y === position.y) return { ...current, valid: true };
      return candidate(index, position, validatePlacement)?.result ?? null;
    },
    move: (index, position, validatePlacement) => {
      const original = placements[index]?.position;
      if (original?.x === position.x && original.y === position.y) return null;
      const next = candidate(index, position, validatePlacement);
      if (next?.result.valid !== true) return null;
      placements[index] = next.placement;
      const { blueprint, regionAnnotations } = next.result;
      current = { blueprint, regionAnnotations };
      snapshot = getEmbedLayoutPositions(instances, placements);
      cached = undefined;
      return { ...current, layout: snapshot, movedIndex: index };
    },
  };
}

export async function loadEmbedBlueprintLayout(
  options: BlueprintEmbedRequestOptions,
  registrySource: RegistryContract | Promise<RegistryContract>,
  signal: AbortSignal,
  onProgress?: (progress: EmbedBlueprintLoadProgress) => void | Promise<void>,
): Promise<BlueprintDocument> {
  return (await loadEmbedBlueprintScene(options, registrySource, signal, onProgress)).blueprint;
}

function rebaseEmbedBlueprint(blueprint: BlueprintDocument, baseId: string): BlueprintDocument {
  if (blueprint.baseId === baseId && !blueprint.slotLinks.some(link =>
    [link.source, link.target].some(endpoint => endpoint.entityId.startsWith("warehouse:"))
  )) return blueprint;

  const oldBuiltinPrefix = `${BASE_BUILTIN_ENTITY_ID_PREFIX}${blueprint.baseId}:`;
  const rebaseEndpoint = (endpoint: CacheLinkEndpointDefinition): CacheLinkEndpointDefinition => {
    const { entityId } = endpoint;
    if (isWarehouseEndpoint(entityId)) return { ...endpoint, entityId: "warehouse" };
    if (entityId.startsWith(oldBuiltinPrefix)) {
      return { ...endpoint, entityId: buildBaseBuiltinEntityId({ baseId, builtinEntityId: entityId.slice(oldBuiltinPrefix.length) }) };
    }
    return endpoint;
  };
  return {
    ...blueprint, baseId,
    slotLinks: blueprint.slotLinks.map(link => ({ ...link, source: rebaseEndpoint(link.source), target: rebaseEndpoint(link.target) })),
  };
}

function layoutEntryError(index: number, url: string | null, error: unknown): Error {
  const code = record(error) && typeof error.code === "string" ? error.code : "LOAD_FAILED";
  const message = error instanceof Error ? error.message : "蓝图加载失败。";
  const fileUrl = url === null ? null : new URL(url);
  const file = fileUrl === null ? "" : `（${fileUrl.origin}${fileUrl.pathname}）`;
  return embedError(code, `蓝图清单第 ${index + 1} 项${file}：${message}`);
}

async function fetchEmbedBlueprintJson(url: string, signal: AbortSignal, file = "蓝图"): Promise<{
  json: unknown;
  responseUrl: string;
}> {
  // AI-REMOVED 2026-12-07:
  // Reason: 流式拉取与字节上限检查抽取至 src/app/blueprint/remote-blueprint-loader.ts。
  // Trigger: 集成外部蓝图 URL 导入功能。
  // Evidence: ../blueprint 导出 fetchRemoteBlueprintJson。
  // Replacement: fetchRemoteBlueprintJson
  // Risk: Low；传入 timeoutMs: null 由调用方 signal 控制超时，保持原有单文件/清单读取语义。
  // Human Review: Required
  //
  // Original code:
  // signal.throwIfAborted();
  // let response: Response;
  // try {
  //   response = await fetch(url, { signal, credentials: "omit", mode: "cors" });
  // } catch (error) {
  //   signal.throwIfAborted();
  //   throw embedError("LOAD_FAILED", error instanceof Error ? `无法读取${file}文件：${error.message}` : `无法读取${file}文件。`);
  // }
  // if (!response.ok) throw embedError("HTTP_ERROR", `${file}加载失败（HTTP ${response.status}）。`);
  // const reader = response.body?.getReader();
  // if (!reader) throw embedError("INVALID_BLUEPRINT", `${file}响应为空。`);
  // const decoder = new TextDecoder();
  // let bytes = 0;
  // let text = "";
  // try {
  //   while (true) {
  //     const chunk = await reader.read();
  //     if (chunk.done) break;
  //     bytes += chunk.value.byteLength;
  //     if (bytes > EMBED_BLUEPRINT_MAX_BYTES) throw embedError("BLUEPRINT_TOO_LARGE", `${file}文件不能超过 4 MiB。`);
  //     text += decoder.decode(chunk.value, { stream: true });
  //   }
  //   text += decoder.decode();
  // } finally {
  //   await reader.cancel().catch(() => undefined);
  //   reader.releaseLock();
  // }
  // signal.throwIfAborted();
  // try { return { json: JSON.parse(text) as unknown, responseUrl: response.url || url }; }
  // catch { throw embedError("INVALID_JSON", `${file}文件不是有效的 JSON。`); }
  const { json, responseUrl } = await fetchRemoteBlueprintJson(url, signal, {
    maxBytes: EMBED_BLUEPRINT_MAX_BYTES,
    timeoutMs: null,
    fileLabel: file,
  });
  return { json, responseUrl };
}

export function decodeEmbedBlueprint(value: unknown): BlueprintDocument {
  // AI-REMOVED 2026-12-07:
  // Reason: 原生蓝图安全解码抽取至 src/app/blueprint/remote-blueprint-loader.ts。
  // Trigger: 集成外部蓝图 URL 导入功能。
  // Evidence: ../blueprint 导出 decodeRemoteNativeBlueprint。
  // Replacement: decodeRemoteNativeBlueprint
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // const invalid = () => embedError("INVALID_BLUEPRINT", "蓝图内容无效或超出支持范围。");
  // if (!record(value) || !Number.isInteger(value.schemaVersion)) throw invalid();
  // if (Number(value.schemaVersion) > BLUEPRINT_SCHEMA_VERSION) {
  //   throw embedError("UNSUPPORTED_VERSION", "蓝图版本高于当前查看器支持的版本。");
  // }
  // // 迁移前检查有限数值、嵌套深度与危险对象键，迁移后再核对实体和链接结构。
  // checkEmbedJson(value);
  // if (!record(value.entities) || Object.keys(value.entities).length > MAX_BLUEPRINT_ENTITIES) throw invalid();
  // for (const [id, entity] of Object.entries(value.entities)) {
  //   if (!record(entity) || entity.id !== id || typeof entity.definitionId !== "string"
  //     || !point(entity.position) || ![0, 90, 180, 270].includes(Number(entity.rotation))
  //     || typeof entity.rotation !== "number" || !record(entity.config)
  //     || !Array.isArray(entity.tags) || !entity.tags.every(tag => typeof tag === "string")) throw invalid();
  // }
  // let blueprint: BlueprintDocument | null;
  // try { blueprint = normalizeBlueprintDocument(value); }
  // catch { throw invalid(); }
  // if (blueprint === null || !point(blueprint.initialGridPoint)
  //   || new Set(blueprint.entityOrder).size !== blueprint.entityOrder.length
  //   || blueprint.entityOrder.length !== Object.keys(blueprint.entities).length) throw invalid();
  // for (const link of blueprint.slotLinks) {
  //   if (!link || typeof link.id !== "string" || !["share-all", "share-cap"].includes(link.linkType)) throw invalid();
  //   for (const endpoint of [link.source, link.target]) {
  //     if (!endpoint || typeof endpoint.entityId !== "string" || typeof endpoint.storageSlotGroupId !== "string"
  //       || typeof endpoint.slotId !== "string"
  //       || !(Object.hasOwn(blueprint.entities, endpoint.entityId) || isWarehouseEndpoint(endpoint.entityId)
  //         || isBaseBuiltinEntityId(endpoint.entityId))) throw invalid();
  //   }
  // }
  // return blueprint;
  return decodeRemoteNativeBlueprint(value);
}

function checkEmbedJson(item: unknown): void {
  // AI-REMOVED 2026-12-07:
  // Reason: JSON 嵌套深度与危险键检查抽取至 src/app/blueprint/remote-blueprint-loader.ts。
  // Trigger: 集成外部蓝图 URL 导入功能。
  // Evidence: ../blueprint 导出 checkRemoteBlueprintJsonSafety。
  // Replacement: checkRemoteBlueprintJsonSafety
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // const invalid = () => embedError("INVALID_BLUEPRINT", "蓝图内容无效或超出支持范围。");
  // if (depth > 64 || typeof item === "number" && !Number.isFinite(item)) throw invalid();
  // if (item === null || typeof item !== "object") return;
  // for (const [key, child] of Object.entries(item)) {
  //   if (["__proto__", "constructor", "prototype"].includes(key)) throw invalid();
  //   checkEmbedJson(child, depth + 1);
  // }
  checkRemoteBlueprintJsonSafety(item);
}

function validateEmbedRegistryReferences(blueprint: BlueprintDocument, registry: RegistryContract): void {
  // AI-REMOVED 2026-12-07:
  // Reason: 蓝图注册表引用校验抽取至 src/app/blueprint/remote-blueprint-loader.ts。
  // Trigger: 集成外部蓝图 URL 导入功能。
  // Evidence: ../blueprint 导出 validateRemoteBlueprintRegistryReferences。
  // Replacement: validateRemoteBlueprintRegistryReferences
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // if (!registry.baseDefinitions.some(base => base.id === blueprint.baseId)) {
  //   throw embedError("INVALID_BLUEPRINT", "蓝图引用了未知基地。");
  // }
  // for (const entity of Object.values(blueprint.entities)) {
  //   if (!registry.queries.findEntityDefinition(entity.definitionId)) {
  //     throw embedError("INVALID_BLUEPRINT", `蓝图引用了未知设备：${entity.definitionId}`);
  //   }
  // }
  // const builtinIds = new Set(resolveBaseBuiltinEntities({ baseDefinitions: registry.baseDefinitions, baseId: blueprint.baseId })
  //   .map(entity => entity.id));
  // for (const link of blueprint.slotLinks) {
  //   for (const { entityId } of [link.source, link.target]) {
  //     if (isBaseBuiltinEntityId(entityId) && !builtinIds.has(entityId)) {
  //       throw embedError("INVALID_BLUEPRINT", `蓝图引用了目标基地中不存在的内建设备：${entityId}`);
  //     }
  //   }
  // }
  validateRemoteBlueprintRegistryReferences(blueprint, registry);
}

export function createEmbedWorldDocument(
  blueprint: BlueprintDocument,
  registry: RegistryContract,
  viewport?: { width: number; height: number; gridCellPixelSize: number },
): WorldDocument {
  validateEmbedRegistryReferences(blueprint, registry);
  const document = createWorldDocument({ baseId: blueprint.baseId });
  const bounds = resolveEmbedBlueprintBounds(blueprint, registry);
  return {
    ...document,
    meta: { ...document.meta, name: blueprint.name },
    entities: structuredClone(toJS(blueprint.entities)),
    entityOrder: [...blueprint.entityOrder],
    slotLinks: structuredClone(toJS(blueprint.slotLinks)),
    regions: structuredClone(toJS(blueprint.regions)),
    documentSettings: {
      ...document.documentSettings,
      viewport: {
        ...document.documentSettings.viewport,
        gridSize: viewport ? Math.min(1,
          viewport.width / ((bounds.width + 2) * viewport.gridCellPixelSize),
          viewport.height / ((bounds.height + 2) * viewport.gridCellPixelSize),
        ) : 1,
        center: { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 },
      },
    },
  };
}

export function resolveEmbedBlueprintBounds(blueprint: BlueprintDocument, registry: RegistryContract): GridRect {
  const bounds = resolveEntityGridGeometry({
    entities: Object.values(blueprint.entities),
    entityDefinitionMap: new Map(registry.entityDefinitions.map(definition => [definition.id, definition])),
  })?.boundingBox;
  return bounds ? { x: bounds.left, y: bounds.top, width: bounds.width, height: bounds.height }
    : { x: 0, y: 0, width: 0, height: 0 };
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isWarehouseEndpoint(entityId: string): boolean {
  return entityId === "warehouse" || entityId.startsWith("warehouse:");
}

function point(value: unknown): boolean {
  return record(value) && Number.isSafeInteger(value.x) && Number.isSafeInteger(value.y)
    && Math.abs(Number(value.x)) <= MAX_BLUEPRINT_GRID_COORDINATE
    && Math.abs(Number(value.y)) <= MAX_BLUEPRINT_GRID_COORDINATE;
}
