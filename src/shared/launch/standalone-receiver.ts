import {
  createDefaultStandaloneReceiverConfig,
  type ExternalUrlHandler,
  type StandaloneReceiverConfig,
} from "./config";
import {
  isInstanceProbeMessage,
  isOpenExternalUrlMessage,
  LAUNCH_MESSAGE_TYPES,
  type LaunchMessage,
} from "./protocol";
import {
  consumeFallbackLaunchPayload,
  redactUrlForLog,
  validateExternalUrl,
  type ConsumeFallbackLaunchPayloadOptions,
} from "./url";

export interface ReceiverMessagePortLike {
  postMessage(message: unknown): void;
}

export interface ReceiverServiceWorkerContainerLike {
  readonly controller?: {
    postMessage(message: unknown): void;
  } | null;
  addEventListener(type: "message", listener: (event: ReceiverMessageEventLike) => void): void;
  removeEventListener(type: "message", listener: (event: ReceiverMessageEventLike) => void): void;
}

export interface ReceiverMessageEventLike {
  readonly data: unknown;
  readonly origin?: string;
  readonly ports?: readonly ReceiverMessagePortLike[];
  readonly source?: {
    postMessage?(message: unknown): void;
  } | null;
}

export interface ReceiverWindowLike {
  addEventListener(type: "focus", listener: () => void): void;
  removeEventListener(type: "focus", listener: () => void): void;
}

export interface ReceiverDocumentLike {
  readonly title?: string;
  readonly visibilityState: string;
  hasFocus(): boolean;
  addEventListener(type: "visibilitychange", listener: () => void): void;
  removeEventListener(type: "visibilitychange", listener: () => void): void;
}

export interface CreateStandaloneUrlReceiverOptions
  extends Partial<StandaloneReceiverConfig> {
  readonly handleExternalUrl: ExternalUrlHandler;
  readonly serviceWorker?: ReceiverServiceWorkerContainerLike | null;
  readonly windowTarget?: ReceiverWindowLike | null;
  readonly documentTarget?: ReceiverDocumentLike | null;
  readonly expectedOrigin?: string;
  readonly fallbackOptions?: Omit<
    ConsumeFallbackLaunchPayloadOptions,
    "storageKey" | "validateUrl" | "now"
  >;
  readonly now?: () => number;
}

export interface StandaloneUrlReceiver {
  getLastFocusedAt(): number;
  dispose(): void;
}

interface DedupTaskEntry {
  readonly expiresAt: number;
  readonly promise: Promise<void>;
}

function resolveReplyTarget(
  event: ReceiverMessageEventLike,
  swContainer: ReceiverServiceWorkerContainerLike | null,
): ((message: LaunchMessage) => void) {
  const port = event.ports?.[0];
  if (port !== undefined) {
    return (message: LaunchMessage) => {
      try {
        port.postMessage(message);
      } catch {
        // 发送端可能已超时关闭端口。
      }
    };
  }

  const source = event.source;
  if (source !== null && source !== undefined && typeof source.postMessage === "function") {
    return (message: LaunchMessage) => {
      try {
        source.postMessage?.(message);
      } catch {
        // 忽略已失效的源对象。
      }
    };
  }

  const controller = swContainer?.controller ?? null;
  if (controller !== null) {
    return (message: LaunchMessage) => {
      try {
        controller.postMessage(message);
      } catch {
        // 忽略控制者失效异常。
      }
    };
  }

  return () => {};
}

function getDefaultServiceWorkerContainer(): ReceiverServiceWorkerContainerLike | null {
  if (typeof globalThis.navigator === "undefined" || !("serviceWorker" in globalThis.navigator)) {
    return null;
  }
  const container = globalThis.navigator.serviceWorker;
  if (typeof container?.addEventListener !== "function") {
    return null;
  }
  return container as unknown as ReceiverServiceWorkerContainerLike;
}

function getDefaultWindow(): ReceiverWindowLike | null {
  if (typeof globalThis.window === "undefined" || typeof globalThis.window.addEventListener !== "function") {
    return null;
  }
  return globalThis.window;
}

function getDefaultDocument(): ReceiverDocumentLike | null {
  if (typeof globalThis.document === "undefined" || typeof globalThis.document.addEventListener !== "function") {
    return null;
  }
  return globalThis.document;
}

function resolveCurrentPageTitle(documentTarget: ReceiverDocumentLike | null): string {
  if (documentTarget !== null && typeof documentTarget.title === "string") {
    return documentTarget.title.trim();
  }
  if (typeof document !== "undefined" && typeof document.title === "string") {
    return document.title.trim();
  }
  return "";
}

/** 创建 Standalone 端 URL 接收器：响应探活、幂等接收外部 URL、维护聚焦时间戳并消费降级载荷。 */
export function createStandaloneUrlReceiver(
  options: CreateStandaloneUrlReceiverOptions,
): StandaloneUrlReceiver {
  const config = createDefaultStandaloneReceiverConfig(options);
  const now = options.now ?? (() => Date.now());
  const swContainer = options.serviceWorker === undefined
    ? getDefaultServiceWorkerContainer()
    : options.serviceWorker;
  const windowTarget = options.windowTarget === undefined
    ? getDefaultWindow()
    : options.windowTarget;
  const documentTarget = options.documentTarget === undefined
    ? getDefaultDocument()
    : options.documentTarget;
  const expectedOrigin = options.expectedOrigin
    ?? (typeof globalThis.location?.origin === "string" ? globalThis.location.origin : undefined);

  let disposed = false;
  let lastFocusedAt = now();
  const handledTasks = new Map<string, DedupTaskEntry>();

  function pruneDedupMap(currentTime: number): void {
    for (const [key, entry] of handledTasks) {
      if (entry.expiresAt <= currentTime) {
        handledTasks.delete(key);
      }
    }
    while (handledTasks.size >= config.dedupMaxEntries) {
      const oldestKey = handledTasks.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      handledTasks.delete(oldestKey);
    }
  }

  function isTrustedOrigin(eventOrigin: string | undefined): boolean {
    if (eventOrigin === undefined || eventOrigin.length === 0) {
      return true;
    }
    if (config.validateOrigin !== undefined) {
      return config.validateOrigin(eventOrigin);
    }
    return expectedOrigin === undefined || eventOrigin === expectedOrigin;
  }

  const updateFocusedTimestamp = () => {
    if (disposed) {
      return;
    }
    lastFocusedAt = now();
  };

  const handleVisibilityChange = () => {
    if (disposed) {
      return;
    }
    if (documentTarget?.visibilityState === "visible") {
      lastFocusedAt = now();
    }
  };

  function buildUrlHandledMessage(requestId: string, url: string): LaunchMessage {
    const pageTitle = resolveCurrentPageTitle(documentTarget);
    return {
      protocolVersion: config.protocolVersion,
      requestId,
      type: LAUNCH_MESSAGE_TYPES.URL_HANDLED,
      url,
      ...(pageTitle.length > 0 ? { payload: { pageTitle } } : {}),
    };
  }

  async function processOpenUrl(
    requestId: string,
    rawUrl: string,
    sourceOrigin: string | undefined,
    reply: (message: LaunchMessage) => void,
  ): Promise<void> {
    const validation = validateExternalUrl(rawUrl, {
      validateUrl: config.validateUrl,
    });
    if (!validation.valid) {
      reply({
        protocolVersion: config.protocolVersion,
        requestId,
        type: LAUNCH_MESSAGE_TYPES.URL_HANDLE_FAILED,
        url: rawUrl,
        error: validation.reason,
        code: "INVALID_URL",
      });
      return;
    }

    reply({
      protocolVersion: config.protocolVersion,
      requestId,
      type: LAUNCH_MESSAGE_TYPES.URL_ACCEPTED,
      url: validation.url,
    });

    const currentTime = now();
    pruneDedupMap(currentTime);
    const existingTask = handledTasks.get(requestId);
    if (existingTask !== undefined && existingTask.expiresAt > currentTime) {
      try {
        await existingTask.promise;
        reply(buildUrlHandledMessage(requestId, validation.url));
      } catch (error) {
        reply({
          protocolVersion: config.protocolVersion,
          requestId,
          type: LAUNCH_MESSAGE_TYPES.URL_HANDLE_FAILED,
          url: validation.url,
          error: error instanceof Error ? error.message : "Failed to handle external URL",
        });
      }
      return;
    }

    if (config.debug) {
      console.info("[StandaloneLaunchReceiver] Handling URL:", redactUrlForLog(validation.url));
    }

    const taskPromise = Promise.resolve(
      config.handleExternalUrl(validation.url, {
        requestId,
        sourceOrigin,
      }),
    );

    handledTasks.set(requestId, {
      expiresAt: currentTime + config.dedupTtlMs,
      promise: taskPromise,
    });

    try {
      await taskPromise;
      reply(buildUrlHandledMessage(requestId, validation.url));
    } catch (error) {
      reply({
        protocolVersion: config.protocolVersion,
        requestId,
        type: LAUNCH_MESSAGE_TYPES.URL_HANDLE_FAILED,
        url: validation.url,
        error: error instanceof Error ? error.message : "Failed to handle external URL",
      });
    }
  }

  const handleServiceWorkerMessage = (event: ReceiverMessageEventLike) => {
    if (disposed) {
      return;
    }

    if (!isTrustedOrigin(event.origin)) {
      return;
    }

    const data = event.data;

    if (isInstanceProbeMessage(data, config.protocolVersion)) {
      const reply = resolveReplyTarget(event, swContainer);
      reply({
        protocolVersion: config.protocolVersion,
        requestId: data.requestId,
        type: LAUNCH_MESSAGE_TYPES.INSTANCE_READY,
        probeId: data.probeId,
        lastFocusedAt,
        focused: documentTarget?.hasFocus() ?? false,
        visibilityState: documentTarget?.visibilityState ?? "visible",
      });
      return;
    }

    if (isOpenExternalUrlMessage(data, config.protocolVersion)) {
      const reply = resolveReplyTarget(event, swContainer);
      void processOpenUrl(data.requestId, data.url, data.sourceOrigin, reply);
    }
  };

  swContainer?.addEventListener("message", handleServiceWorkerMessage);
  windowTarget?.addEventListener("focus", updateFocusedTimestamp);
  documentTarget?.addEventListener("visibilitychange", handleVisibilityChange);

  // 通过微任务消费降级载荷，兼容 React StrictMode 双挂载：首次挂载若立即 dispose，不会提前消费载荷。
  if (config.consumeFallbackOnStart) {
    queueMicrotask(() => {
      if (disposed) {
        return;
      }

      const payload = consumeFallbackLaunchPayload({
        ...options.fallbackOptions,
        storageKey: config.fallbackStorageKey,
        validateUrl: config.validateUrl,
        now,
      });
      if (payload === null) {
        return;
      }

      if (config.debug) {
        console.info(
          "[StandaloneLaunchReceiver] Consumed fallback payload:",
          redactUrlForLog(payload.url),
        );
      }

      void Promise.resolve(
        config.handleExternalUrl(payload.url, {
          requestId: payload.requestId ?? `fallback-${now().toString(36)}`,
        }),
      ).catch(() => {
        // 降级载荷由应用回调自行处理异常，避免未捕获 Promise 拒绝。
      });
    });
  }

  return {
    getLastFocusedAt(): number {
      return lastFocusedAt;
    },

    dispose(): void {
      if (disposed) {
        return;
      }
      disposed = true;
      swContainer?.removeEventListener("message", handleServiceWorkerMessage);
      windowTarget?.removeEventListener("focus", updateFocusedTimestamp);
      documentTarget?.removeEventListener("visibilitychange", handleVisibilityChange);
      handledTasks.clear();
    },
  };
}
