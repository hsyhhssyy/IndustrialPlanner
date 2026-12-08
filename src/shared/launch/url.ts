import { LAUNCH_PROTOCOL_VERSION } from "./protocol";

export type ExternalUrlValidator = (rawUrl: string, parsedUrl: URL) => boolean;

export interface ValidateExternalUrlOptions {
  readonly allowedProtocols?: readonly string[];
  readonly validateUrl?: ExternalUrlValidator;
}

export type ValidateExternalUrlResult =
  | {
    readonly valid: true;
    readonly url: string;
    readonly parsed: URL;
  }
  | {
    readonly valid: false;
    readonly reason: string;
  };

export type LaunchBridgeTransport = "fragment" | "postMessage";

export interface BuildLaunchBridgeUrlOptions {
  readonly launchPath?: string;
  readonly baseUrl?: string;
  readonly transport?: LaunchBridgeTransport;
  readonly allowedProtocols?: readonly string[];
  readonly validateUrl?: ExternalUrlValidator;
}

export type ParsedLaunchBridgeUrl =
  | {
    readonly kind: "ok";
    readonly url: string;
    readonly parsed: URL;
  }
  | {
    readonly kind: "postMessage";
  }
  | {
    readonly kind: "missing";
  }
  | {
    readonly kind: "invalid";
    readonly reason: string;
  };

export interface FallbackPayloadStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface FallbackPayloadHistoryLike {
  replaceState(data: unknown, unused: string, url?: string | URL | null): void;
}

export interface StoreFallbackLaunchPayloadOptions {
  readonly standaloneUrl?: string;
  readonly baseUrl?: string;
  readonly storageKey?: string;
  readonly storage?: FallbackPayloadStorageLike | null;
  readonly requestId?: string;
  readonly allowedProtocols?: readonly string[];
  readonly validateUrl?: ExternalUrlValidator;
  readonly now?: () => number;
}

export interface StoreFallbackLaunchPayloadResult {
  readonly navigationUrl: string;
  readonly storedInSessionStorage: boolean;
}

export interface ConsumeFallbackLaunchPayloadOptions {
  readonly storageKey?: string;
  readonly storage?: FallbackPayloadStorageLike | null;
  readonly currentUrl?: string;
  readonly history?: FallbackPayloadHistoryLike | null;
  readonly maxAgeMs?: number;
  readonly allowedProtocols?: readonly string[];
  readonly validateUrl?: ExternalUrlValidator;
  readonly now?: () => number;
}

export interface ConsumedFallbackLaunchPayload {
  readonly url: string;
  readonly source: "sessionStorage" | "fragment";
  readonly requestId?: string;
}

export const DEFAULT_ALLOWED_EXTERNAL_PROTOCOLS: readonly string[] = ["http:", "https:"];
export const DEFAULT_LAUNCH_PATH = "/launch/";
export const DEFAULT_FALLBACK_STORAGE_KEY = "industrial-planner:launch:fallback-payload";
export const DEFAULT_FALLBACK_PAYLOAD_MAX_AGE_MS = 5 * 60 * 1000;

const LAUNCH_BRIDGE_URL_KEY = "url";
const LAUNCH_BRIDGE_TRANSPORT_KEY = "transport";
const LAUNCH_FALLBACK_URL_KEY = "launchUrl";
const MAX_EXTERNAL_URL_LENGTH = 16 * 1024;
const LOG_PATH_MAX_LENGTH = 32;
// 拒绝任何 ASCII 控制字符，避免 WHATWG URL 解析器静默剥离制表符/换行符绕过协议检查。
// eslint-disable-next-line no-control-regex
const CONTROL_CHAR_PATTERN = /[\u0000-\u001F\u007F]/u;

interface StoredFallbackPayloadRecord {
  readonly protocolVersion: number;
  readonly url: string;
  readonly storedAt: number;
  readonly requestId?: string;
}

/** 校验外部 URL；默认仅允许 http/https，并拒绝控制字符、非法格式和空白绕过。 */
export function validateExternalUrl(
  rawUrl: unknown,
  options?: ValidateExternalUrlOptions,
): ValidateExternalUrlResult {
  if (typeof rawUrl !== "string") {
    return { valid: false, reason: "URL must be a string" };
  }

  if (rawUrl.length === 0 || rawUrl.length > MAX_EXTERNAL_URL_LENGTH) {
    return { valid: false, reason: "URL length is out of range" };
  }

  if (CONTROL_CHAR_PATTERN.test(rawUrl) || rawUrl !== rawUrl.trim()) {
    return { valid: false, reason: "URL contains control characters or surrounding whitespace" };
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { valid: false, reason: "URL format is invalid" };
  }

  const allowedProtocols = options?.allowedProtocols ?? DEFAULT_ALLOWED_EXTERNAL_PROTOCOLS;
  if (!allowedProtocols.includes(parsed.protocol)) {
    return { valid: false, reason: `Unsupported URL protocol: ${parsed.protocol}` };
  }

  if (parsed.hostname.length === 0) {
    return { valid: false, reason: "URL host is empty" };
  }

  if (options?.validateUrl !== undefined && !options.validateUrl(rawUrl, parsed)) {
    return { valid: false, reason: "URL rejected by custom validator" };
  }

  return {
    valid: true,
    url: rawUrl,
    parsed,
  };
}

/** 日志脱敏：只输出 origin 与截断后的 pathname，绝不输出 query、fragment 或凭据。 */
export function redactUrlForLog(rawUrl: string): string {
  if (typeof rawUrl !== "string" || CONTROL_CHAR_PATTERN.test(rawUrl)) {
    return "[invalid-url]";
  }

  try {
    const parsed = new URL(rawUrl);
    const origin = parsed.origin === "null" ? parsed.protocol : parsed.origin;
    const pathname = parsed.pathname.length > LOG_PATH_MAX_LENGTH
      ? `${parsed.pathname.slice(0, LOG_PATH_MAX_LENGTH)}…`
      : parsed.pathname;
    return `${origin}${pathname}`;
  } catch {
    return "[invalid-url]";
  }
}

/** 使用 encodeURIComponent 无损编码参数值，确保 '+' 不会在解码时被当作空格。 */
export function encodeLaunchParamValue(value: string): string {
  return encodeURIComponent(value);
}

/** 无损解码参数值，保留原始 '+' 字符；编码损坏时返回 null。 */
export function decodeLaunchParamValue(encodedValue: string): string | null {
  try {
    return decodeURIComponent(encodedValue);
  } catch {
    return null;
  }
}

function findHashParamRawValue(hash: string, key: string): string | null {
  const normalizedHash = hash.startsWith("#") ? hash.slice(1) : hash;
  if (normalizedHash.length === 0) {
    return null;
  }

  const segments = normalizedHash.split("&");
  for (const segment of segments) {
    const separatorIndex = segment.indexOf("=");
    if (separatorIndex === -1) {
      if (segment === key) {
        return "";
      }
      continue;
    }

    const segmentKey = segment.slice(0, separatorIndex);
    if (segmentKey === key) {
      return segment.slice(separatorIndex + 1);
    }
  }

  return null;
}

function removeHashParam(hash: string, key: string): { readonly nextHash: string; readonly removed: boolean } {
  const normalizedHash = hash.startsWith("#") ? hash.slice(1) : hash;
  if (normalizedHash.length === 0) {
    return { nextHash: "", removed: false };
  }

  const segments = normalizedHash.split("&");
  const kept: string[] = [];
  let removed = false;

  for (const segment of segments) {
    const separatorIndex = segment.indexOf("=");
    const segmentKey = separatorIndex === -1 ? segment : segment.slice(0, separatorIndex);
    if (segmentKey === key) {
      removed = true;
      continue;
    }
    if (segment.length > 0) {
      kept.push(segment);
    }
  }

  return {
    nextHash: kept.length > 0 ? `#${kept.join("&")}` : "",
    removed,
  };
}

function resolveBaseUrl(explicitBaseUrl?: string): string {
  if (explicitBaseUrl !== undefined) {
    return explicitBaseUrl;
  }
  if (typeof globalThis.location?.href === "string" && globalThis.location.href.length > 0) {
    return globalThis.location.href;
  }
  return "https://industrial-planner.local/";
}

/** 构造 Launch Bridge 页面地址，默认写入 `#url=ENCODED_URL`。 */
export function buildLaunchBridgeUrl(
  targetUrl: string,
  options?: BuildLaunchBridgeUrlOptions,
): string {
  const validation = validateExternalUrl(targetUrl, {
    allowedProtocols: options?.allowedProtocols,
    validateUrl: options?.validateUrl,
  });
  if (!validation.valid) {
    throw new Error(`Invalid external launch URL: ${validation.reason}`);
  }

  const bridgeUrl = new URL(
    options?.launchPath ?? DEFAULT_LAUNCH_PATH,
    resolveBaseUrl(options?.baseUrl),
  );
  const transport = options?.transport ?? "fragment";

  bridgeUrl.hash = transport === "postMessage"
    ? `${LAUNCH_BRIDGE_TRANSPORT_KEY}=postMessage`
    : `${LAUNCH_BRIDGE_URL_KEY}=${encodeLaunchParamValue(validation.url)}`;

  return bridgeUrl.href;
}

/** 解析 Launch Bridge 地址中的 `#url=`（无损保留 `+` 与 Unicode）或 postMessage 传输标记。 */
export function parseLaunchBridgeUrl(
  rawBridgeUrl: string,
  options?: ValidateExternalUrlOptions,
): ParsedLaunchBridgeUrl {
  let parsedBridge: URL;
  try {
    parsedBridge = new URL(rawBridgeUrl);
  } catch {
    return { kind: "invalid", reason: "Launch bridge URL is invalid" };
  }

  const rawTargetParam = findHashParamRawValue(parsedBridge.hash, LAUNCH_BRIDGE_URL_KEY);
  if (rawTargetParam !== null) {
    const decoded = decodeLaunchParamValue(rawTargetParam);
    if (decoded === null) {
      return { kind: "invalid", reason: "Launch bridge URL fragment encoding is invalid" };
    }

    const validation = validateExternalUrl(decoded, options);
    if (!validation.valid) {
      return { kind: "invalid", reason: validation.reason };
    }

    return {
      kind: "ok",
      url: validation.url,
      parsed: validation.parsed,
    };
  }

  const transportParam = findHashParamRawValue(parsedBridge.hash, LAUNCH_BRIDGE_TRANSPORT_KEY)
    ?? parsedBridge.searchParams.get(LAUNCH_BRIDGE_TRANSPORT_KEY);
  if (transportParam === "postMessage") {
    return { kind: "postMessage" };
  }

  return { kind: "missing" };
}

function getDefaultSessionStorage(): FallbackPayloadStorageLike | null {
  try {
    return typeof globalThis.sessionStorage !== "undefined" ? globalThis.sessionStorage : null;
  } catch {
    return null;
  }
}

function getDefaultHistory(): FallbackPayloadHistoryLike | null {
  try {
    return typeof globalThis.history !== "undefined" ? globalThis.history : null;
  } catch {
    return null;
  }
}

/** 写入降级启动载荷：优先使用 sessionStorage，失败时回退到 `#launchUrl=` fragment 参数。 */
export function storeFallbackLaunchPayload(
  rawUrl: string,
  options?: StoreFallbackLaunchPayloadOptions,
): StoreFallbackLaunchPayloadResult {
  const validation = validateExternalUrl(rawUrl, {
    allowedProtocols: options?.allowedProtocols,
    validateUrl: options?.validateUrl,
  });
  if (!validation.valid) {
    throw new Error(`Cannot store invalid fallback launch URL: ${validation.reason}`);
  }

  const storage = options?.storage === undefined ? getDefaultSessionStorage() : options.storage;
  const storageKey = options?.storageKey ?? DEFAULT_FALLBACK_STORAGE_KEY;
  const now = options?.now ?? (() => Date.now());
  const standaloneTarget = new URL(
    options?.standaloneUrl ?? "/",
    resolveBaseUrl(options?.baseUrl),
  );

  let storedInSessionStorage = false;
  if (storage !== null) {
    const record: StoredFallbackPayloadRecord = {
      protocolVersion: LAUNCH_PROTOCOL_VERSION,
      url: validation.url,
      storedAt: now(),
      requestId: options?.requestId,
    };
    try {
      storage.setItem(storageKey, JSON.stringify(record));
      storedInSessionStorage = true;
    } catch {
      storedInSessionStorage = false;
    }
  }

  if (!storedInSessionStorage) {
    const cleaned = removeHashParam(standaloneTarget.hash, LAUNCH_FALLBACK_URL_KEY);
    const param = `${LAUNCH_FALLBACK_URL_KEY}=${encodeLaunchParamValue(validation.url)}`;
    standaloneTarget.hash = cleaned.nextHash.length > 0
      ? `${cleaned.nextHash.slice(1)}&${param}`
      : param;
  }

  return {
    navigationUrl: standaloneTarget.href,
    storedInSessionStorage,
  };
}

function parseStoredFallbackRecord(rawValue: string | null): StoredFallbackPayloadRecord | null {
  if (rawValue === null || rawValue.length === 0) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(rawValue);
    if (
      typeof parsed !== "object"
      || parsed === null
      || Array.isArray(parsed)
    ) {
      return null;
    }

    const record = parsed as Record<string, unknown>;
    if (
      record.protocolVersion !== LAUNCH_PROTOCOL_VERSION
      || typeof record.url !== "string"
      || typeof record.storedAt !== "number"
      || !Number.isFinite(record.storedAt)
    ) {
      return null;
    }

    if (record.requestId !== undefined && typeof record.requestId !== "string") {
      return null;
    }

    return {
      protocolVersion: record.protocolVersion,
      url: record.url,
      storedAt: record.storedAt,
      requestId: record.requestId,
    };
  } catch {
    return null;
  }
}

/** 消费降级启动载荷（sessionStorage 优先，其次 `#launchUrl=`），并用 history.replaceState 清理地址栏。 */
export function consumeFallbackLaunchPayload(
  options?: ConsumeFallbackLaunchPayloadOptions,
): ConsumedFallbackLaunchPayload | null {
  const storage = options?.storage === undefined ? getDefaultSessionStorage() : options.storage;
  const storageKey = options?.storageKey ?? DEFAULT_FALLBACK_STORAGE_KEY;
  const now = options?.now ?? (() => Date.now());
  const maxAgeMs = options?.maxAgeMs ?? DEFAULT_FALLBACK_PAYLOAD_MAX_AGE_MS;
  const validationOptions: ValidateExternalUrlOptions = {
    allowedProtocols: options?.allowedProtocols,
    validateUrl: options?.validateUrl,
  };

  let storageCandidate: ConsumedFallbackLaunchPayload | null = null;
  if (storage !== null) {
    let rawRecord: string | null = null;
    try {
      rawRecord = storage.getItem(storageKey);
      if (rawRecord !== null) {
        storage.removeItem(storageKey);
      }
    } catch {
      rawRecord = null;
    }

    const record = parseStoredFallbackRecord(rawRecord);
    if (record !== null) {
      const ageMs = now() - record.storedAt;
      if (ageMs >= -5_000 && ageMs <= maxAgeMs) {
        const validation = validateExternalUrl(record.url, validationOptions);
        if (validation.valid) {
          storageCandidate = {
            url: validation.url,
            source: "sessionStorage",
            requestId: record.requestId,
          };
        }
      }
    }
  }

  const currentHref = options?.currentUrl
    ?? (typeof globalThis.location?.href === "string" ? globalThis.location.href : undefined);

  let fragmentCandidate: ConsumedFallbackLaunchPayload | null = null;
  if (currentHref !== undefined) {
    try {
      const parsedLocation = new URL(currentHref);
      const rawFragmentUrl = findHashParamRawValue(parsedLocation.hash, LAUNCH_FALLBACK_URL_KEY);
      if (rawFragmentUrl !== null) {
        const decoded = decodeLaunchParamValue(rawFragmentUrl);
        if (decoded !== null) {
          const validation = validateExternalUrl(decoded, validationOptions);
          if (validation.valid) {
            fragmentCandidate = {
              url: validation.url,
              source: "fragment",
            };
          }
        }

        const { nextHash, removed } = removeHashParam(parsedLocation.hash, LAUNCH_FALLBACK_URL_KEY);
        if (removed) {
          const history = options?.history === undefined ? getDefaultHistory() : options.history;
          const cleanedUrl = `${parsedLocation.pathname}${parsedLocation.search}${nextHash}`;
          try {
            history?.replaceState(null, "", cleanedUrl);
          } catch {
            // 部分沙箱环境可能禁止 replaceState，消费逻辑仍继续。
          }
        }
      }
    } catch {
      // 当前 URL 不可解析时忽略 fragment 检查。
    }
  }

  return storageCandidate ?? fragmentCandidate;
}
