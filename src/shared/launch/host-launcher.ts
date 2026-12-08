import { createDefaultHostLauncherConfig, type HostLauncherConfig } from "./config";
import {
  createLaunchRequestId,
  isLaunchBridgeReadyMessage,
  LAUNCH_BRIDGE_HANDSHAKE_TYPE,
  LAUNCH_PROTOCOL_VERSION,
  type LaunchBridgeHandshakeMessage,
} from "./protocol";
import {
  buildLaunchBridgeUrl,
  redactUrlForLog,
  validateExternalUrl,
  type ExternalUrlValidator,
  type LaunchBridgeTransport,
} from "./url";

export interface LaunchWindowTargetLike {
  postMessage(message: unknown, targetOrigin: string): void;
  readonly closed?: boolean;
}

export type WindowOpenFn = (
  url?: string | URL,
  target?: string,
  features?: string,
) => LaunchWindowTargetLike | null;

export interface HostMessageEventSource {
  addEventListener(type: "message", listener: (event: MessageEvent<unknown>) => void): void;
  removeEventListener(type: "message", listener: (event: MessageEvent<unknown>) => void): void;
}

export interface OpenInStandaloneOptions {
  readonly launchPath?: string;
  readonly baseUrl?: string;
  readonly transport?: LaunchBridgeTransport;
  readonly targetOrigin?: string;
  readonly validateUrl?: ExternalUrlValidator;
  readonly handshakeTimeoutMs?: number;
  readonly debug?: boolean;
  readonly windowOpen?: WindowOpenFn;
  readonly messageTarget?: HostMessageEventSource;
}

export type OpenInStandaloneResult =
  | {
    readonly ok: true;
    readonly transport: LaunchBridgeTransport;
    readonly launchUrl: string;
    readonly requestId: string;
    readonly dispose: () => void;
  }
  | {
    readonly ok: false;
    readonly reason: "invalid-url" | "invalid-target-origin" | "window-open-unavailable" | "popup-blocked";
    readonly error: string;
    readonly launchUrl?: string;
    readonly dispose: () => void;
  };

export interface HostLauncher {
  openInStandalone(url: string, options?: OpenInStandaloneOptions): OpenInStandaloneResult;
}

const NOOP_DISPOSE = (): void => {};

function resolveValidatedTargetOrigin(
  explicitOrigin: string | undefined,
  launchUrl: string,
): string | null {
  const candidateOrigin = explicitOrigin ?? new URL(launchUrl).origin;
  if (candidateOrigin === "*" || candidateOrigin === "null") {
    return null;
  }

  try {
    const parsed = new URL(candidateOrigin);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

function defaultWindowOpen(
  url?: string | URL,
  target?: string,
  features?: string,
): LaunchWindowTargetLike | null {
  if (typeof globalThis.open !== "function") {
    return null;
  }
  return globalThis.open(url, target, features) as LaunchWindowTargetLike | null;
}

/**
 * 在当前调用线程同步执行 `window.open`，避免异步跳转被浏览器弹窗拦截器阻止。
 * 默认使用 `#url=` fragment + `noopener`；仅当显式选择 `"postMessage"` 时才校验 `targetOrigin` 并握手投递。
 */
export function openInStandalone(
  rawUrl: string,
  options?: OpenInStandaloneOptions,
): OpenInStandaloneResult {
  const transport: LaunchBridgeTransport = options?.transport ?? "fragment";
  const validation = validateExternalUrl(rawUrl, {
    validateUrl: options?.validateUrl,
  });

  if (!validation.valid) {
    return {
      ok: false,
      reason: "invalid-url",
      error: validation.reason,
      dispose: NOOP_DISPOSE,
    };
  }

  const launchUrl = buildLaunchBridgeUrl(validation.url, {
    launchPath: options?.launchPath,
    baseUrl: options?.baseUrl,
    transport,
    validateUrl: options?.validateUrl,
  });
  const requestId = createLaunchRequestId();

  const openFn = options?.windowOpen ?? defaultWindowOpen;
  if (options?.windowOpen === undefined && typeof globalThis.open !== "function") {
    return {
      ok: false,
      reason: "window-open-unavailable",
      error: "window.open is not available in this environment",
      launchUrl,
      dispose: NOOP_DISPOSE,
    };
  }

  if (transport === "fragment") {
    // 同步调用 window.open 且强制携带 noopener；规范下返回值可能为 null。
    openFn(launchUrl, "_blank", "noopener");
    if (options?.debug) {
      console.info("[LaunchHost] Opened launch bridge via fragment:", redactUrlForLog(validation.url));
    }
    return {
      ok: true,
      transport,
      launchUrl,
      requestId,
      dispose: NOOP_DISPOSE,
    };
  }

  const targetOrigin = resolveValidatedTargetOrigin(options?.targetOrigin, launchUrl);
  if (targetOrigin === null) {
    return {
      ok: false,
      reason: "invalid-target-origin",
      error: "Explicit valid http/https targetOrigin is required for postMessage transport",
      launchUrl,
      dispose: NOOP_DISPOSE,
    };
  }

  const openedWindow = openFn(launchUrl, "_blank");
  if (openedWindow === null) {
    return {
      ok: false,
      reason: "popup-blocked",
      error: "Browser blocked opening the launch bridge window",
      launchUrl,
      dispose: NOOP_DISPOSE,
    };
  }

  const messageTarget: HostMessageEventSource | undefined = options?.messageTarget
    ?? (typeof globalThis.addEventListener === "function" ? globalThis : undefined);
  const timeoutMs = options?.handshakeTimeoutMs ?? 3000;
  let settled = false;
  let timerId: ReturnType<typeof setTimeout> | undefined;

  const cleanup = () => {
    if (timerId !== undefined) {
      clearTimeout(timerId);
      timerId = undefined;
    }
    if (messageTarget !== undefined) {
      messageTarget.removeEventListener("message", handleMessage);
    }
  };

  const handleMessage = (event: MessageEvent<unknown>) => {
    if (settled) {
      return;
    }
    if (event.origin !== targetOrigin || event.source !== (openedWindow as unknown)) {
      return;
    }
    if (!isLaunchBridgeReadyMessage(event.data, LAUNCH_PROTOCOL_VERSION)) {
      return;
    }

    settled = true;
    cleanup();

    const handshake: LaunchBridgeHandshakeMessage = {
      protocolVersion: LAUNCH_PROTOCOL_VERSION,
      requestId,
      type: LAUNCH_BRIDGE_HANDSHAKE_TYPE,
      url: validation.url,
    };

    try {
      openedWindow.postMessage(handshake, targetOrigin);
    } catch {
      // 目标窗口可能已在握手完成前关闭。
    }
  };

  if (messageTarget !== undefined) {
    messageTarget.addEventListener("message", handleMessage);
  }
  timerId = setTimeout(() => {
    settled = true;
    cleanup();
  }, timeoutMs);

  return {
    ok: true,
    transport,
    launchUrl,
    requestId,
    dispose: () => {
      settled = true;
      cleanup();
    },
  };
}

export function createHostLauncher(overrides?: Partial<HostLauncherConfig>): HostLauncher {
  const defaults = createDefaultHostLauncherConfig(overrides);
  return {
    openInStandalone(url: string, options?: OpenInStandaloneOptions): OpenInStandaloneResult {
      return openInStandalone(url, {
        launchPath: options?.launchPath ?? defaults.launchPath,
        baseUrl: options?.baseUrl ?? defaults.baseUrl,
        transport: options?.transport ?? defaults.transport,
        targetOrigin: options?.targetOrigin ?? defaults.targetOrigin,
        validateUrl: options?.validateUrl ?? defaults.validateUrl,
        handshakeTimeoutMs: options?.handshakeTimeoutMs ?? defaults.handshakeTimeoutMs,
        debug: options?.debug ?? defaults.debug,
        windowOpen: options?.windowOpen,
        messageTarget: options?.messageTarget,
      });
    },
  };
}
