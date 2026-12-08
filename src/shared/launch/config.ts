import { LAUNCH_PROTOCOL_VERSION } from "./protocol";
import {
  DEFAULT_LAUNCH_PATH,
  type ExternalUrlValidator,
  type LaunchBridgeTransport,
} from "./url";

export interface LaunchTimeoutsConfig {
  readonly initTimeoutMs: number;
  readonly probeTimeoutMs: number;
  readonly responseTimeoutMs: number;
  readonly focusTimeoutMs: number;
}

export interface LaunchTargetCandidate {
  readonly clientId: string;
  readonly clientUrl: string;
  readonly focused: boolean;
  readonly visibilityState: string;
  readonly lastFocusedAt: number;
  readonly order: number;
}

export type LaunchTargetSelector = (
  candidates: readonly LaunchTargetCandidate[],
) => LaunchTargetCandidate | null | undefined;

export type LaunchOriginValidator = (origin: string) => boolean;

export interface LaunchHandleUrlContext {
  readonly requestId: string;
  readonly sourceOrigin?: string;
}

export type ExternalUrlHandler = (
  url: string,
  context: LaunchHandleUrlContext,
) => Promise<void> | void;

export interface BaseLaunchRuntimeConfig {
  readonly protocolVersion: number;
  readonly launchPath: string;
  readonly serviceWorkerUrl: string;
  readonly serviceWorkerScope: string;
  readonly isStandaloneUrl: (url: string | URL) => boolean;
  readonly validateUrl?: ExternalUrlValidator;
  readonly validateOrigin?: LaunchOriginValidator;
  readonly timeouts: LaunchTimeoutsConfig;
  readonly debug: boolean;
}

export interface LaunchRouterConfig extends BaseLaunchRuntimeConfig {
  readonly selectTargetClient: LaunchTargetSelector;
  readonly dedupTtlMs: number;
  readonly dedupMaxEntries: number;
}

export interface LaunchBridgeConfig extends BaseLaunchRuntimeConfig {
  readonly standaloneUrl: string;
  readonly coldStartLockName: string;
  readonly fallbackStorageKey?: string;
}

export interface StandaloneReceiverConfig {
  readonly protocolVersion: number;
  readonly handleExternalUrl: ExternalUrlHandler;
  readonly validateUrl?: ExternalUrlValidator;
  readonly validateOrigin?: LaunchOriginValidator;
  readonly fallbackStorageKey?: string;
  readonly dedupTtlMs: number;
  readonly dedupMaxEntries: number;
  readonly consumeFallbackOnStart: boolean;
  readonly debug: boolean;
}

export interface HostLauncherConfig {
  readonly launchPath: string;
  readonly baseUrl?: string;
  readonly transport: LaunchBridgeTransport;
  readonly targetOrigin?: string;
  readonly validateUrl?: ExternalUrlValidator;
  readonly handshakeTimeoutMs: number;
  readonly debug: boolean;
}

export const DEFAULT_LAUNCH_TIMEOUTS: LaunchTimeoutsConfig = {
  initTimeoutMs: 3000,
  probeTimeoutMs: 600,
  // AI-REMOVED 2026-12-07:
  // Reason: 外部蓝图 URL 导入需覆盖 30 秒远程蓝图拉取与校验时长，避免误报 ACK_TIMEOUT。
  // Trigger: 集成外部蓝图 URL 导入功能。
  // Evidence: REMOTE_BLUEPRINT_TIMEOUT_MS 为 30_000 ms，5_000 ms 会在下载大蓝图或慢速网络时过早超时。
  // Replacement: responseTimeoutMs: 35_000
  // Risk: Low；仅放宽兜底超时上限，正常快速响应仍立即完成。
  // Human Review: Required
  //
  // Original code:
  // responseTimeoutMs: 5000,
  responseTimeoutMs: 35_000,
  focusTimeoutMs: 1500,
};

export const DEFAULT_LAUNCH_SERVICE_WORKER_URL = "/sw.js?mode=router";
export const DEFAULT_LAUNCH_SERVICE_WORKER_SCOPE = "/";
export const DEFAULT_STANDALONE_URL = "/";
export const DEFAULT_COLD_START_LOCK_NAME = "industrial-planner:launch:cold-start";
export const DEFAULT_DEDUP_TTL_MS = 60_000;
export const DEFAULT_DEDUP_MAX_ENTRIES = 200;

export function normalizeLaunchPathPrefix(launchPath: string): string {
  const pathname = launchPath.split(/[?#]/u, 1)[0] ?? DEFAULT_LAUNCH_PATH;
  const withoutIndex = pathname.endsWith("/index.html")
    ? pathname.slice(0, -"/index.html".length)
    : pathname;
  const trimmed = withoutIndex.replace(/\/+$/u, "");
  return trimmed.length > 0 ? trimmed : "/launch";
}

export function isLaunchBridgePathname(
  pathname: string,
  launchPath: string = DEFAULT_LAUNCH_PATH,
): boolean {
  const prefix = normalizeLaunchPathPrefix(launchPath);
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

function isExcludedAuthCallbackPathname(pathname: string): boolean {
  return pathname === "/oauth/callback"
    || pathname.startsWith("/oauth/callback/")
    || pathname === "/auth/callback"
    || pathname.startsWith("/auth/callback/");
}

export interface DefaultStandaloneUrlOptions {
  readonly expectedOrigin?: string;
  readonly launchPath?: string;
}

/** 构造默认 Standalone 路由识别器：要求同源、非 Launch Bridge、非 OAuth 回调且无 `?embed`。 */
export function createDefaultIsStandaloneUrl(
  options?: DefaultStandaloneUrlOptions,
): (url: string | URL) => boolean {
  const launchPath = options?.launchPath ?? DEFAULT_LAUNCH_PATH;
  return (input: string | URL): boolean => {
    let parsed: URL;
    try {
      parsed = input instanceof URL ? input : new URL(input);
    } catch {
      return false;
    }

    const expectedOrigin = options?.expectedOrigin
      ?? (typeof globalThis.location?.origin === "string" ? globalThis.location.origin : undefined);
    if (expectedOrigin !== undefined && parsed.origin !== expectedOrigin) {
      return false;
    }

    if (isLaunchBridgePathname(parsed.pathname, launchPath)) {
      return false;
    }

    if (isExcludedAuthCallbackPathname(parsed.pathname)) {
      return false;
    }

    if (parsed.searchParams.has("embed")) {
      return false;
    }

    return true;
  };
}

/** 确定性目标实例选择：1. focused 2. visible 3. lastFocusedAt 最大 4. 稳定顺序。 */
export function defaultSelectTargetClient(
  candidates: readonly LaunchTargetCandidate[],
): LaunchTargetCandidate | null {
  if (candidates.length === 0) {
    return null;
  }

  const sorted = [...candidates].sort((left, right) => {
    if (left.focused !== right.focused) {
      return left.focused ? -1 : 1;
    }

    const leftVisible = left.visibilityState === "visible";
    const rightVisible = right.visibilityState === "visible";
    if (leftVisible !== rightVisible) {
      return leftVisible ? -1 : 1;
    }

    if (left.lastFocusedAt !== right.lastFocusedAt) {
      return right.lastFocusedAt - left.lastFocusedAt;
    }

    return left.order - right.order;
  });

  return sorted[0] ?? null;
}

export function createDefaultLaunchRouterConfig(
  overrides?: Partial<Omit<LaunchRouterConfig, "timeouts">> & {
    readonly timeouts?: Partial<LaunchTimeoutsConfig>;
    readonly expectedOrigin?: string;
  },
): LaunchRouterConfig {
  const launchPath = overrides?.launchPath ?? DEFAULT_LAUNCH_PATH;
  return {
    protocolVersion: overrides?.protocolVersion ?? LAUNCH_PROTOCOL_VERSION,
    launchPath,
    serviceWorkerUrl: overrides?.serviceWorkerUrl ?? DEFAULT_LAUNCH_SERVICE_WORKER_URL,
    serviceWorkerScope: overrides?.serviceWorkerScope ?? DEFAULT_LAUNCH_SERVICE_WORKER_SCOPE,
    isStandaloneUrl: overrides?.isStandaloneUrl
      ?? createDefaultIsStandaloneUrl({
        expectedOrigin: overrides?.expectedOrigin,
        launchPath,
      }),
    validateUrl: overrides?.validateUrl,
    validateOrigin: overrides?.validateOrigin,
    selectTargetClient: overrides?.selectTargetClient ?? defaultSelectTargetClient,
    timeouts: {
      ...DEFAULT_LAUNCH_TIMEOUTS,
      ...overrides?.timeouts,
    },
    dedupTtlMs: overrides?.dedupTtlMs ?? DEFAULT_DEDUP_TTL_MS,
    dedupMaxEntries: overrides?.dedupMaxEntries ?? DEFAULT_DEDUP_MAX_ENTRIES,
    debug: overrides?.debug ?? false,
  };
}

export function createDefaultLaunchBridgeConfig(
  overrides?: Partial<Omit<LaunchBridgeConfig, "timeouts">> & {
    readonly timeouts?: Partial<LaunchTimeoutsConfig>;
  },
): LaunchBridgeConfig {
  const launchPath = overrides?.launchPath ?? DEFAULT_LAUNCH_PATH;
  return {
    protocolVersion: overrides?.protocolVersion ?? LAUNCH_PROTOCOL_VERSION,
    launchPath,
    standaloneUrl: overrides?.standaloneUrl ?? DEFAULT_STANDALONE_URL,
    serviceWorkerUrl: overrides?.serviceWorkerUrl ?? DEFAULT_LAUNCH_SERVICE_WORKER_URL,
    serviceWorkerScope: overrides?.serviceWorkerScope ?? DEFAULT_LAUNCH_SERVICE_WORKER_SCOPE,
    coldStartLockName: overrides?.coldStartLockName ?? DEFAULT_COLD_START_LOCK_NAME,
    fallbackStorageKey: overrides?.fallbackStorageKey,
    isStandaloneUrl: overrides?.isStandaloneUrl ?? createDefaultIsStandaloneUrl({ launchPath }),
    validateUrl: overrides?.validateUrl,
    validateOrigin: overrides?.validateOrigin,
    timeouts: {
      ...DEFAULT_LAUNCH_TIMEOUTS,
      ...overrides?.timeouts,
    },
    debug: overrides?.debug ?? false,
  };
}

export function createDefaultStandaloneReceiverConfig(
  overrides: Partial<StandaloneReceiverConfig> & {
    readonly handleExternalUrl: ExternalUrlHandler;
  },
): StandaloneReceiverConfig {
  return {
    protocolVersion: overrides.protocolVersion ?? LAUNCH_PROTOCOL_VERSION,
    handleExternalUrl: overrides.handleExternalUrl,
    validateUrl: overrides.validateUrl,
    validateOrigin: overrides.validateOrigin,
    fallbackStorageKey: overrides.fallbackStorageKey,
    dedupTtlMs: overrides.dedupTtlMs ?? DEFAULT_DEDUP_TTL_MS,
    dedupMaxEntries: overrides.dedupMaxEntries ?? DEFAULT_DEDUP_MAX_ENTRIES,
    consumeFallbackOnStart: overrides.consumeFallbackOnStart ?? true,
    debug: overrides.debug ?? false,
  };
}

export function createDefaultHostLauncherConfig(
  overrides?: Partial<HostLauncherConfig>,
): HostLauncherConfig {
  return {
    launchPath: overrides?.launchPath ?? DEFAULT_LAUNCH_PATH,
    baseUrl: overrides?.baseUrl,
    transport: overrides?.transport ?? "fragment",
    targetOrigin: overrides?.targetOrigin,
    validateUrl: overrides?.validateUrl,
    handshakeTimeoutMs: overrides?.handshakeTimeoutMs ?? DEFAULT_LAUNCH_TIMEOUTS.initTimeoutMs,
    debug: overrides?.debug ?? false,
  };
}
