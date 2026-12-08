import {
  createDefaultLaunchBridgeConfig,
  createLaunchRequestId,
  isFocusFailedMessage,
  isFocusSucceededMessage,
  isInstanceFoundMessage,
  isInstanceNotFoundMessage,
  isLaunchBridgeHandshakeMessage,
  isRequestFailedMessage,
  isUrlAcceptedMessage,
  isUrlHandledMessage,
  isUrlHandleFailedMessage,
  LAUNCH_BRIDGE_READY_TYPE,
  LAUNCH_MESSAGE_TYPES,
  LaunchStateMachine,
  parseLaunchBridgeUrl,
  redactUrlForLog,
  storeFallbackLaunchPayload,
  validateExternalUrl,
  type FallbackPayloadStorageLike,
  type LaunchBridgeConfig,
  type LaunchState,
  type LaunchStateTransition,
  type LaunchTimeoutsConfig,
} from "@/shared/launch";
import { isIndustrialPlannerStandaloneUrl } from "./standalone-launch-bridge";

export type LaunchFocusState = "pending" | "succeeded" | "failed";

export interface LaunchBridgeSnapshot {
  readonly state: LaunchState;
  readonly focusState: LaunchFocusState;
  readonly accepted: boolean;
  readonly handled: boolean;
  readonly targetPageTitle: string | null;
  readonly closeBlocked: boolean;
  readonly canRetry: boolean;
  readonly statusMessage: string;
  readonly detailMessage: string | null;
  readonly errorCode: string | null;
  readonly targetClientId: string | null;
  readonly canRetryFocus: boolean;
  readonly isRetryingFocus: boolean;
  readonly canManualClose: boolean;
  readonly history: readonly LaunchStateTransition[];
}

export type LaunchBridgeListener = (snapshot: LaunchBridgeSnapshot) => void;

export interface ServiceWorkerRegistrationLike {
  readonly active: ServiceWorkerLike | null;
  readonly installing: ServiceWorkerLike | null;
  readonly waiting: ServiceWorkerLike | null;
  addEventListener?(type: "updatefound", listener: () => void): void;
  removeEventListener?(type: "updatefound", listener: () => void): void;
}

export interface ServiceWorkerLike {
  readonly state: string;
  postMessage(message: unknown, transfer?: Transferable[]): void;
  addEventListener?(type: "statechange", listener: () => void): void;
  removeEventListener?(type: "statechange", listener: () => void): void;
}

export interface ServiceWorkerContainerLike {
  getRegistration(clientURL?: string): Promise<ServiceWorkerRegistrationLike | undefined>;
  register(
    scriptURL: string | URL,
    options?: RegistrationOptions,
  ): Promise<ServiceWorkerRegistrationLike>;
}

export interface LockManagerLike {
  request<T>(name: string, callback: () => Promise<T>): Promise<T>;
}

export interface LaunchBridgeControllerDeps {
  readonly config?: Partial<Omit<LaunchBridgeConfig, "timeouts">> & {
    readonly timeouts?: Partial<LaunchTimeoutsConfig>;
  };
  readonly getCurrentUrl?: () => string;
  readonly serviceWorker?: ServiceWorkerContainerLike | null;
  readonly locks?: LockManagerLike | null;
  readonly storage?: FallbackPayloadStorageLike | null;
  readonly locationReplace?: (url: string) => void;
  readonly windowClose?: () => void;
  readonly isWindowClosed?: () => boolean;
  readonly getOpener?: () => { postMessage(message: unknown, targetOrigin: string): void } | null;
  readonly addWindowMessageListener?: (listener: (event: MessageEvent<unknown>) => void) => () => void;
  readonly createMessageChannel?: () => MessageChannel;
  readonly now?: () => number;
  readonly closeCheckDelayMs?: number;
}

const DEFAULT_CLOSE_CHECK_DELAY_MS = 150;

function normalizePageTitle(pageTitle: unknown): string | null {
  if (typeof pageTitle !== "string") {
    return null;
  }
  const trimmed = pageTitle.trim();
  return trimmed.length > 0 ? trimmed : null;
}

type SwDeliveryResult =
  | { readonly outcome: "completed" }
  | { readonly outcome: "not-found" }
  | { readonly outcome: "failed"; readonly errorCode: string; readonly message: string };

function getDefaultServiceWorker(): ServiceWorkerContainerLike | null {
  if (typeof globalThis.navigator === "undefined" || !("serviceWorker" in globalThis.navigator)) {
    return null;
  }
  return globalThis.navigator.serviceWorker as unknown as ServiceWorkerContainerLike;
}

function getDefaultLocks(): LockManagerLike | null {
  if (typeof globalThis.navigator === "undefined") {
    return null;
  }
  const navWithLocks = globalThis.navigator as Navigator & { readonly locks?: LockManagerLike };
  if (typeof navWithLocks.locks?.request !== "function") {
    return null;
  }
  return navWithLocks.locks;
}

function defaultLocationReplace(url: string): void {
  globalThis.location.replace(url);
}

function defaultWindowClose(): void {
  if (typeof globalThis.close === "function") {
    globalThis.close();
  }
}

function defaultIsWindowClosed(): boolean {
  return Boolean(globalThis.closed);
}

function defaultAddWindowMessageListener(
  listener: (event: MessageEvent<unknown>) => void,
): () => void {
  if (typeof globalThis.addEventListener !== "function") {
    return () => {};
  }
  globalThis.addEventListener("message", listener);
  return () => {
    globalThis.removeEventListener("message", listener);
  };
}

export class LaunchBridgeController {
  private readonly config: LaunchBridgeConfig;
  private stateMachine: LaunchStateMachine;
  private readonly now?: () => number;
  private readonly closeCheckDelayMs: number;
  private readonly listeners = new Set<LaunchBridgeListener>();
  private readonly getCurrentUrl: () => string;
  private readonly serviceWorker: ServiceWorkerContainerLike | null;
  private readonly locks: LockManagerLike | null;
  private readonly storage: FallbackPayloadStorageLike | null | undefined;
  private readonly locationReplace: (url: string) => void;
  private readonly windowClose: () => void;
  private readonly isWindowClosed: () => boolean;
  private readonly getOpener: () => { postMessage(message: unknown, targetOrigin: string): void } | null;
  private readonly addWindowMessageListener: (
    listener: (event: MessageEvent<unknown>) => void,
  ) => () => void;
  private readonly createMessageChannel: () => MessageChannel;
  private readonly cleanups = new Set<() => void>();

  private activeWorker: ServiceWorkerLike | null = null;
  private targetUrl: string | null = null;
  private targetClientId: string | null = null;
  private focusState: LaunchFocusState = "pending";
  private accepted = false;
  private handled = false;
  private targetPageTitle: string | null = null;
  private closeBlocked = false;
  private statusMessage = "正在查找仿真器……";
  private detailMessage: string | null = null;
  private errorCode: string | null = null;
  private canRetryFocus = false;
  private isRetryingFocus = false;
  private canManualClose = false;
  private closeCheckTimerId: ReturnType<typeof setTimeout> | undefined;
  private started = false;
  private disposed = false;

  public constructor(deps: LaunchBridgeControllerDeps = {}) {
    this.config = createDefaultLaunchBridgeConfig({
      isStandaloneUrl: (url) => isIndustrialPlannerStandaloneUrl(url),
      ...deps.config,
    });
    this.now = deps.now;
    this.closeCheckDelayMs = deps.closeCheckDelayMs ?? DEFAULT_CLOSE_CHECK_DELAY_MS;
    this.stateMachine = new LaunchStateMachine({ now: this.now });
    this.getCurrentUrl = deps.getCurrentUrl ?? (() => globalThis.location.href);
    this.serviceWorker = deps.serviceWorker === undefined
      ? getDefaultServiceWorker()
      : deps.serviceWorker;
    this.locks = deps.locks === undefined ? getDefaultLocks() : deps.locks;
    this.storage = deps.storage;
    this.locationReplace = deps.locationReplace ?? defaultLocationReplace;
    this.windowClose = deps.windowClose ?? defaultWindowClose;
    this.isWindowClosed = deps.isWindowClosed ?? defaultIsWindowClosed;
    this.getOpener = deps.getOpener ?? (() => (globalThis.opener as {
      postMessage(message: unknown, targetOrigin: string): void;
    } | null));
    this.addWindowMessageListener = deps.addWindowMessageListener ?? defaultAddWindowMessageListener;
    this.createMessageChannel = deps.createMessageChannel ?? (() => new MessageChannel());
  }

  public getSnapshot(): LaunchBridgeSnapshot {
    const state = this.stateMachine.getState();
    return {
      state,
      focusState: this.focusState,
      accepted: this.accepted,
      handled: this.handled,
      targetPageTitle: this.targetPageTitle,
      closeBlocked: this.closeBlocked,
      canRetry: state === "FAILED" && this.targetUrl !== null,
      statusMessage: this.statusMessage,
      detailMessage: this.detailMessage,
      errorCode: this.errorCode,
      targetClientId: this.targetClientId,
      canRetryFocus: this.canRetryFocus,
      isRetryingFocus: this.isRetryingFocus,
      canManualClose: this.canManualClose,
      history: this.stateMachine.getHistory(),
    };
  }

  public subscribe(listener: LaunchBridgeListener): () => void {
    if (this.disposed) {
      return () => {};
    }
    this.listeners.add(listener);
    listener(this.getSnapshot());
    return () => {
      this.listeners.delete(listener);
    };
  }

  public async start(): Promise<void> {
    if (this.started || this.disposed) {
      return;
    }
    this.started = true;
    this.emitSnapshot();

    const targetUrl = await this.resolveTargetUrl();
    if (this.disposed) {
      return;
    }
    if (targetUrl === null) {
      return;
    }
    this.targetUrl = targetUrl;

    if (this.config.debug) {
      console.info("[LaunchBridge] Resolved URL:", redactUrlForLog(targetUrl));
    }

    // AI-REMOVED 2026-12-07:
    // Reason: 抽出 executeDeliveryFlow 供 start() 与 FAILED 状态下的 retry() 共同复用。
    // Trigger: Launch 页面分阶段 ACK 与失败重试需求。
    // Evidence: retry() 需要在原始 URL 有效时重置会话并重新执行投递流程。
    // Replacement: this.executeDeliveryFlow(targetUrl)
    // Risk: Low
    // Human Review: Required
    //
    // Original code:
    // const worker = await this.ensureServiceWorkerActive();
    // if (this.disposed) {
    //   return;
    // }
    // if (worker === null) {
    //   this.enterFallback(targetUrl, "service-worker-unavailable");
    //   return;
    // }
    // this.activeWorker = worker;
    //
    // this.transition("DISCOVERING", "正在查找已打开的应用窗口…", null, "sw-ready");
    //
    // const firstAttempt = await this.deliverViaServiceWorker(worker, targetUrl);
    // if (this.disposed) {
    //   return;
    // }
    //
    // if (firstAttempt.outcome === "completed") {
    //   return;
    // }
    //
    // if (firstAttempt.outcome === "failed") {
    //   this.enterFailed(firstAttempt.errorCode, firstAttempt.message);
    //   return;
    // }
    //
    // // 首次未发现实例时，通过 Web Locks 串行协调冷启动并再确认一次，防止并发打开重复 Standalone。
    // await this.coordinateColdStart(worker, targetUrl);
    await this.executeDeliveryFlow(targetUrl);
  }

  public async retry(): Promise<void> {
    if (
      this.disposed
      || this.stateMachine.getState() !== "FAILED"
      || this.targetUrl === null
    ) {
      return;
    }

    this.clearCloseCheckTimer();
    this.runActiveCleanups();
    this.stateMachine.dispose();
    this.stateMachine = new LaunchStateMachine({ now: this.now });

    this.accepted = false;
    this.handled = false;
    this.targetPageTitle = null;
    this.closeBlocked = false;
    this.focusState = "pending";
    this.targetClientId = null;
    this.errorCode = null;
    this.canRetryFocus = false;
    this.isRetryingFocus = false;
    this.canManualClose = false;
    this.statusMessage = "正在查找仿真器……";
    this.detailMessage = null;
    this.emitSnapshot();

    await this.executeDeliveryFlow(this.targetUrl);
  }

  public requestClose(): void {
    if (this.disposed) {
      return;
    }
    this.attemptWindowClose();
  }

  private async executeDeliveryFlow(targetUrl: string): Promise<void> {
    const worker = await this.ensureServiceWorkerActive();
    if (this.disposed) {
      return;
    }
    if (worker === null) {
      this.enterFallback(targetUrl, "service-worker-unavailable");
      return;
    }
    this.activeWorker = worker;

    this.transition("DISCOVERING", "正在查找仿真器……", null, "sw-ready");

    const firstAttempt = await this.deliverViaServiceWorker(worker, targetUrl);
    if (this.disposed) {
      return;
    }

    if (firstAttempt.outcome === "completed") {
      return;
    }

    if (firstAttempt.outcome === "failed") {
      this.enterFailed(firstAttempt.errorCode, firstAttempt.message);
      return;
    }

    // 首次未发现实例时，通过 Web Locks 串行协调冷启动并再确认一次，防止并发打开重复 Standalone。
    await this.coordinateColdStart(worker, targetUrl);
  }

  public async retryFocus(): Promise<boolean> {
    if (
      this.disposed
      || this.stateMachine.getState() !== "COMPLETED"
      || this.targetClientId === null
      || this.activeWorker === null
      || this.isRetryingFocus
    ) {
      return false;
    }

    this.isRetryingFocus = true;
    this.detailMessage = "正在尝试切换至应用窗口…";
    this.emitSnapshot();

    const succeeded = await this.sendRetryFocus(this.activeWorker, this.targetClientId);
    if (this.disposed) {
      return false;
    }

    this.isRetryingFocus = false;
    if (succeeded) {
      this.focusState = "succeeded";
      this.canRetryFocus = false;
      this.statusMessage = "蓝图已发送至仿真器";
      this.detailMessage = null;
      if (this.handled) {
        this.attemptAutoClose();
      }
      this.emitSnapshot();
      return true;
    }

    this.focusState = "failed";
    this.canRetryFocus = true;
    this.detailMessage = "已在您之前打开的仿真器中弹出蓝图保存对话框，请切换至该标签页完成保存。";
    this.emitSnapshot();
    return false;
  }

  public dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.clearCloseCheckTimer();
    this.runActiveCleanups();
    this.listeners.clear();
    this.stateMachine.dispose();
  }

  private runActiveCleanups(): void {
    for (const cleanup of [...this.cleanups]) {
      cleanup();
    }
    this.cleanups.clear();
  }

  private emitSnapshot(): void {
    if (this.disposed) {
      return;
    }
    const snapshot = this.getSnapshot();
    for (const listener of [...this.listeners]) {
      listener(snapshot);
    }
  }

  private registerCleanup(cleanup: () => void): () => void {
    this.cleanups.add(cleanup);
    return () => {
      this.cleanups.delete(cleanup);
      cleanup();
    };
  }

  private transition(
    nextState: LaunchState,
    statusMessage: string,
    detailMessage: string | null,
    reason?: string,
  ): void {
    if (this.disposed) {
      return;
    }
    this.stateMachine.transition(nextState, reason);
    this.statusMessage = statusMessage;
    this.detailMessage = detailMessage;
    this.emitSnapshot();
  }

  private enterFailed(errorCode: string, statusMessage: string, detailMessage: string | null = null): void {
    if (this.disposed || this.stateMachine.isTerminal()) {
      return;
    }
    this.errorCode = errorCode;
    this.canRetryFocus = false;
    this.canManualClose = true;
    this.transition("FAILED", statusMessage, detailMessage, errorCode);
  }

  private enterFallback(targetUrl: string, reason: string): void {
    if (this.disposed || this.stateMachine.isTerminal()) {
      return;
    }
    this.transition("FALLBACK", "正在打开应用…", null, reason);

    try {
      const fallback = storeFallbackLaunchPayload(targetUrl, {
        standaloneUrl: this.config.standaloneUrl,
        baseUrl: this.getCurrentUrl(),
        storageKey: this.config.fallbackStorageKey,
        storage: this.storage,
        validateUrl: this.config.validateUrl,
      });
      this.locationReplace(fallback.navigationUrl);
    } catch {
      this.enterFailed("FALLBACK_FAILED", "未能打开应用，请稍后重试。");
    }
  }

  private async resolveTargetUrl(): Promise<string | null> {
    const currentUrl = this.getCurrentUrl();
    const parsed = parseLaunchBridgeUrl(currentUrl, {
      validateUrl: this.config.validateUrl,
    });

    if (parsed.kind === "ok") {
      return parsed.url;
    }

    if (parsed.kind === "invalid") {
      this.enterFailed("INVALID_URL", "链接无效，无法打开目标内容。");
      return null;
    }

    if (parsed.kind === "postMessage") {
      return this.waitForPostMessageHandshake(currentUrl);
    }

    this.enterFailed("MISSING_URL", "缺少有效的目标链接。");
    return null;
  }

  private waitForPostMessageHandshake(currentUrl: string): Promise<string | null> {
    const opener = this.getOpener();
    if (opener === null) {
      this.enterFailed("MISSING_OPENER", "未能获取发起页面连接。");
      return Promise.resolve(null);
    }

    let currentOrigin: string;
    try {
      currentOrigin = new URL(currentUrl).origin;
    } catch {
      this.enterFailed("INVALID_BRIDGE_URL", "当前页面地址无效。");
      return Promise.resolve(null);
    }

    return new Promise<string | null>((resolve) => {
      let settled = false;
      let timerId: ReturnType<typeof setTimeout> | undefined;

      const finish = (result: string | null) => {
        if (settled) {
          return;
        }
        settled = true;
        if (timerId !== undefined) {
          clearTimeout(timerId);
          timerId = undefined;
        }
        unregisterCleanup();
        resolve(result);
      };

      const removeListener = this.addWindowMessageListener((event) => {
        if (settled || this.disposed) {
          return;
        }

        if (event.source !== (opener as unknown)) {
          return;
        }

        const originTrusted = this.config.validateOrigin !== undefined
          ? this.config.validateOrigin(event.origin)
          : event.origin === currentOrigin;
        if (!originTrusted) {
          return;
        }

        if (!isLaunchBridgeHandshakeMessage(event.data, this.config.protocolVersion)) {
          return;
        }

        const validation = validateExternalUrl(event.data.url, {
          validateUrl: this.config.validateUrl,
        });
        if (!validation.valid) {
          this.enterFailed("INVALID_URL", "链接无效，无法打开目标内容。");
          finish(null);
          return;
        }

        finish(validation.url);
      });

      const unregisterCleanup = this.registerCleanup(() => {
        if (timerId !== undefined) {
          clearTimeout(timerId);
          timerId = undefined;
        }
        removeListener();
      });

      timerId = setTimeout(() => {
        this.enterFailed("HANDSHAKE_TIMEOUT", "等待链接传递超时，请重试。");
        finish(null);
      }, this.config.timeouts.initTimeoutMs);

      try {
        // 默认仅向同源发送就绪通知；仅当显式配置跨源 validateOrigin 时允许向跨源 opener 发出非敏感就绪信号。
        const readyTargetOrigin = this.config.validateOrigin !== undefined ? "*" : currentOrigin;
        opener.postMessage(
          {
            protocolVersion: this.config.protocolVersion,
            type: LAUNCH_BRIDGE_READY_TYPE,
          },
          readyTargetOrigin,
        );
      } catch {
        // 忽略窗口通信异常，继续等待握手或超时。
      }
    });
  }

  private async ensureServiceWorkerActive(): Promise<ServiceWorkerLike | null> {
    if (this.serviceWorker === null) {
      return null;
    }

    const deadline = Date.now() + this.config.timeouts.initTimeoutMs;

    try {
      let registration = await this.serviceWorker.getRegistration(this.config.serviceWorkerScope);
      if (
        registration === undefined
        || (registration.active === null && registration.installing === null && registration.waiting === null)
      ) {
        registration = await this.serviceWorker.register(this.config.serviceWorkerUrl, {
          scope: this.config.serviceWorkerScope,
          type: "module",
          updateViaCache: "none",
        });
      }

      if (this.disposed) {
        return null;
      }

      if (registration.active !== null) {
        return registration.active;
      }

      const remainingMs = Math.max(0, deadline - Date.now());
      if (remainingMs === 0) {
        return null;
      }

      return await this.waitForRegistrationActiveWorker(registration, remainingMs);
    } catch {
      return null;
    }
  }

  private waitForRegistrationActiveWorker(
    registration: ServiceWorkerRegistrationLike,
    timeoutMs: number,
  ): Promise<ServiceWorkerLike | null> {
    if (registration.active !== null) {
      return Promise.resolve(registration.active);
    }

    return new Promise<ServiceWorkerLike | null>((resolve) => {
      let settled = false;
      let timerId: ReturnType<typeof setTimeout> | undefined;
      const watchedWorkers = new Set<ServiceWorkerLike>();

      const finish = (worker: ServiceWorkerLike | null) => {
        if (settled) {
          return;
        }
        settled = true;
        if (timerId !== undefined) {
          clearTimeout(timerId);
          timerId = undefined;
        }
        unregisterCleanup();
        resolve(worker);
      };

      const checkWorkers = () => {
        if (registration.active !== null) {
          finish(registration.active);
          return;
        }
        const candidate = registration.waiting ?? registration.installing;
        if (candidate !== null) {
          watchWorker(candidate);
        }
      };

      const onStateChange = () => {
        checkWorkers();
      };

      const watchWorker = (worker: ServiceWorkerLike) => {
        if (watchedWorkers.has(worker)) {
          return;
        }
        watchedWorkers.add(worker);
        worker.addEventListener?.("statechange", onStateChange);
      };

      const onUpdateFound = () => {
        if (registration.installing !== null) {
          watchWorker(registration.installing);
        }
      };

      registration.addEventListener?.("updatefound", onUpdateFound);

      const unregisterCleanup = this.registerCleanup(() => {
        if (timerId !== undefined) {
          clearTimeout(timerId);
          timerId = undefined;
        }
        registration.removeEventListener?.("updatefound", onUpdateFound);
        for (const worker of watchedWorkers) {
          worker.removeEventListener?.("statechange", onStateChange);
        }
        watchedWorkers.clear();
      });

      timerId = setTimeout(() => {
        finish(registration.active);
      }, timeoutMs);

      checkWorkers();
    });
  }

  private async coordinateColdStart(
    worker: ServiceWorkerLike,
    targetUrl: string,
  ): Promise<void> {
    const runReconfirmation = async (): Promise<void> => {
      if (this.disposed) {
        return;
      }

      const discoveredClientId = await this.discoverExistingClient(worker);
      if (this.disposed) {
        return;
      }

      if (discoveredClientId === "error") {
        this.enterFailed("DISCOVERY_FAILED", "检测应用窗口失败，请稍后重试。");
        return;
      }

      if (discoveredClientId === null) {
        this.enterFallback(targetUrl, "no-standalone-instance");
        return;
      }

      this.targetClientId = discoveredClientId;
      this.transition("INSTANCE_FOUND", "正在加载蓝图……", null, "lock-reconfirmed");

      const delivery = await this.deliverViaServiceWorker(worker, targetUrl, discoveredClientId);
      if (this.disposed) {
        return;
      }

      if (delivery.outcome === "not-found") {
        this.enterFallback(targetUrl, "instance-closed-before-accept");
      } else if (delivery.outcome === "failed") {
        this.enterFailed(delivery.errorCode, delivery.message);
      }
    };

    if (this.locks !== null) {
      try {
        await this.locks.request(this.config.coldStartLockName, runReconfirmation);
      } catch {
        if (!this.disposed && !this.stateMachine.isTerminal()) {
          await runReconfirmation();
        }
      }
      return;
    }

    await runReconfirmation();
  }

  private discoverExistingClient(worker: ServiceWorkerLike): Promise<string | null | "error"> {
    const requestId = createLaunchRequestId();
    const channel = this.createMessageChannel();

    return new Promise<string | null | "error">((resolve) => {
      let settled = false;
      let timerId: ReturnType<typeof setTimeout> | undefined;

      const finish = (result: string | null | "error") => {
        if (settled) {
          return;
        }
        settled = true;
        if (timerId !== undefined) {
          clearTimeout(timerId);
          timerId = undefined;
        }
        unregisterCleanup();
        resolve(result);
      };

      const unregisterCleanup = this.registerCleanup(() => {
        if (timerId !== undefined) {
          clearTimeout(timerId);
          timerId = undefined;
        }
        channel.port1.onmessage = null;
        try {
          channel.port1.close();
        } catch {
          // 忽略端口关闭异常。
        }
      });

      channel.port1.onmessage = (event) => {
        const data = event.data;
        if (isInstanceFoundMessage(data, this.config.protocolVersion) && data.requestId === requestId) {
          finish(data.clientId);
          return;
        }
        if (isInstanceNotFoundMessage(data, this.config.protocolVersion) && data.requestId === requestId) {
          finish(null);
          return;
        }
        if (isRequestFailedMessage(data, this.config.protocolVersion) && data.requestId === requestId) {
          finish("error");
        }
      };
      channel.port1.start?.();

      const timeoutMs = this.config.timeouts.probeTimeoutMs + this.config.timeouts.responseTimeoutMs;
      timerId = setTimeout(() => {
        finish("error");
      }, timeoutMs);

      try {
        worker.postMessage(
          {
            protocolVersion: this.config.protocolVersion,
            requestId,
            type: LAUNCH_MESSAGE_TYPES.DISCOVER_INSTANCE,
            sourceOrigin: new URL(this.getCurrentUrl()).origin,
          },
          [channel.port2],
        );
      } catch {
        finish("error");
      }
    });
  }

  private deliverViaServiceWorker(
    worker: ServiceWorkerLike,
    targetUrl: string,
    knownClientId?: string,
  ): Promise<SwDeliveryResult> {
    const requestId = createLaunchRequestId();
    const channel = this.createMessageChannel();

    return new Promise<SwDeliveryResult>((resolve) => {
      let settled = false;
      let urlAccepted = false;
      let urlHandled = false;
      let responseTimerId: ReturnType<typeof setTimeout> | undefined;
      let focusTimerId: ReturnType<typeof setTimeout> | undefined;

      const clearTimers = () => {
        if (responseTimerId !== undefined) {
          clearTimeout(responseTimerId);
          responseTimerId = undefined;
        }
        if (focusTimerId !== undefined) {
          clearTimeout(focusTimerId);
          focusTimerId = undefined;
        }
      };

      const finish = (result: SwDeliveryResult) => {
        if (settled) {
          return;
        }
        settled = true;
        clearTimers();
        unregisterCleanup();
        resolve(result);
      };

      const completeDelivery = () => {
        if (this.disposed || this.stateMachine.isTerminal() || !this.handled) {
          finish({ outcome: "completed" });
          return;
        }

        // AI-REMOVED 2026-12-07:
        // Reason: 按新协议严格仅在 handled && focusState === "succeeded" 时自动关闭，聚焦失败不提示无效重试按钮。
        // Trigger: Launch 页面基于 ACK 的分阶段交互与移除已知无效聚焦按钮需求。
        // Evidence: 浏览器聚焦失败时不自动关闭且保留成功状态与手动切换指引。
        // Replacement: 下方更新后的 COMPLETED 状态文案、canManualClose 设置与 attemptWindowClose()
        // Risk: Low
        // Human Review: Required
        //
        // Original code:
        // if (this.focusState === "succeeded") {
        //   this.canRetryFocus = false;
        //   this.transition(
        //     "COMPLETED",
        //     "已发送至应用窗口，本页面即将关闭。",
        //     null,
        //     "delivered-and-focused",
        //   );
        //   this.attemptAutoClose();
        //   this.emitSnapshot();
        //   finish({ outcome: "completed" });
        //   return;
        // }
        //
        // this.canRetryFocus = true;
        // this.canManualClose = true;
        // this.transition(
        //   "COMPLETED",
        //   "内容已在已打开的应用窗口中加载。",
        //   "浏览器未能自动切换窗口，请点击“切换至应用”重试或手动切换到应用标签页。",
        //   "delivered-focus-failed",
        // );
        this.canManualClose = true;
        if (this.focusState === "succeeded") {
          this.canRetryFocus = false;
          this.transition(
            "COMPLETED",
            "蓝图已发送至仿真器",
            null,
            "delivered-and-focused",
          );
          this.attemptAutoClose();
          finish({ outcome: "completed" });
          return;
        }

        this.canRetryFocus = true;
        this.transition(
          "COMPLETED",
          "蓝图已发送至仿真器",
          "已在您之前打开的仿真器中弹出蓝图保存对话框，请切换至该标签页完成保存。",
          "delivered-focus-failed",
        );
        finish({ outcome: "completed" });
      };

      const unregisterCleanup = this.registerCleanup(() => {
        clearTimers();
        channel.port1.onmessage = null;
        try {
          channel.port1.close();
        } catch {
          // 忽略端口关闭异常。
        }
      });

      channel.port1.onmessage = (event) => {
        if (settled || this.disposed) {
          return;
        }
        const data = event.data;

        if (isInstanceNotFoundMessage(data, this.config.protocolVersion) && data.requestId === requestId) {
          if (!urlAccepted) {
            finish({ outcome: "not-found" });
          }
          return;
        }

        if (isInstanceFoundMessage(data, this.config.protocolVersion) && data.requestId === requestId) {
          this.targetClientId = data.clientId;
          if (this.stateMachine.getState() === "DISCOVERING") {
            this.transition("INSTANCE_FOUND", "正在加载蓝图……", null, "instance-found");
          }
          if (this.stateMachine.getState() === "INSTANCE_FOUND") {
            this.transition("DELIVERING", "正在加载蓝图……", null, "delivering");
          }
          return;
        }

        if (isUrlAcceptedMessage(data, this.config.protocolVersion) && data.requestId === requestId) {
          urlAccepted = true;
          this.accepted = true;
          if (data.clientId !== undefined) {
            this.targetClientId = data.clientId;
          }
          if (this.stateMachine.getState() === "DISCOVERING") {
            this.transition("INSTANCE_FOUND", "正在加载蓝图……", null, "instance-implicit");
          }
          if (
            this.stateMachine.getState() === "INSTANCE_FOUND"
            || this.stateMachine.getState() === "DELIVERING"
          ) {
            this.transition("WAITING_ACK", "蓝图已发送，正在等待仿真器处理……", null, "url-accepted");
          } else {
            this.emitSnapshot();
          }
          return;
        }

        if (isFocusSucceededMessage(data, this.config.protocolVersion) && data.requestId === requestId) {
          this.focusState = "succeeded";
          this.targetClientId = data.clientId;
          if (urlHandled && this.handled) {
            completeDelivery();
          } else {
            this.emitSnapshot();
          }
          return;
        }

        if (isFocusFailedMessage(data, this.config.protocolVersion) && data.requestId === requestId) {
          this.focusState = "failed";
          this.targetClientId = data.clientId;
          if (urlHandled && this.handled) {
            completeDelivery();
          } else {
            this.emitSnapshot();
          }
          return;
        }

        if (isUrlHandledMessage(data, this.config.protocolVersion) && data.requestId === requestId) {
          urlHandled = true;
          this.handled = true;
          this.targetPageTitle = normalizePageTitle(data.payload?.pageTitle);
          if (responseTimerId !== undefined) {
            clearTimeout(responseTimerId);
            responseTimerId = undefined;
          }
          if (data.clientId !== undefined) {
            this.targetClientId = data.clientId;
          }
          if (this.stateMachine.getState() === "DISCOVERING") {
            this.transition("INSTANCE_FOUND", "正在加载蓝图……", null, "url-handled-implicit-found");
          }
          if (this.stateMachine.getState() === "INSTANCE_FOUND") {
            this.transition("DELIVERING", "正在加载蓝图……", null, "url-handled-implicit-delivering");
          }

          if (this.focusState !== "pending") {
            if (this.stateMachine.getState() === "WAITING_ACK" || this.stateMachine.getState() === "DELIVERING") {
              this.transition("FOCUSING", "蓝图已发送，正在等待仿真器处理……", null, "url-handled");
            }
            completeDelivery();
            return;
          }

          if (this.stateMachine.getState() === "WAITING_ACK" || this.stateMachine.getState() === "DELIVERING") {
            this.transition("FOCUSING", "蓝图已发送，正在等待仿真器处理……", null, "waiting-focus");
          }
          focusTimerId = setTimeout(() => {
            if (this.focusState === "pending") {
              this.focusState = "failed";
            }
            completeDelivery();
          }, this.config.timeouts.focusTimeoutMs);
          return;
        }

        if (isUrlHandleFailedMessage(data, this.config.protocolVersion) && data.requestId === requestId) {
          finish({
            outcome: "failed",
            errorCode: data.code ?? "URL_HANDLE_FAILED",
            message: "蓝图加载失败，请重试。",
          });
          return;
        }

        if (isRequestFailedMessage(data, this.config.protocolVersion) && data.requestId === requestId) {
          finish({
            outcome: "failed",
            errorCode: data.code ?? "REQUEST_FAILED",
            message: "蓝图加载失败，请重试。",
          });
        }
      };
      channel.port1.start?.();

      const totalWaitMs = knownClientId !== undefined
        ? this.config.timeouts.responseTimeoutMs
        : this.config.timeouts.probeTimeoutMs + this.config.timeouts.responseTimeoutMs;

      responseTimerId = setTimeout(() => {
        finish({
          outcome: "failed",
          errorCode: urlAccepted ? "ACK_TIMEOUT" : "DELIVERY_TIMEOUT",
          message: "蓝图加载失败，请重试。",
        });
      }, totalWaitMs);

      if (knownClientId !== undefined && this.stateMachine.getState() === "INSTANCE_FOUND") {
        this.transition("DELIVERING", "正在加载蓝图……", null, "delivering-known-client");
      }

      try {
        worker.postMessage(
          {
            protocolVersion: this.config.protocolVersion,
            requestId,
            type: LAUNCH_MESSAGE_TYPES.OPEN_EXTERNAL_URL,
            url: targetUrl,
            targetClientId: knownClientId,
            sourceOrigin: new URL(this.getCurrentUrl()).origin,
          },
          [channel.port2],
        );
      } catch {
        finish({
          outcome: "failed",
          errorCode: "POST_FAILED",
          message: "无法与后台调度服务通信，请关闭后重试。",
        });
      }
    });
  }

  private sendRetryFocus(worker: ServiceWorkerLike, targetClientId: string): Promise<boolean> {
    const requestId = createLaunchRequestId();
    const channel = this.createMessageChannel();

    return new Promise<boolean>((resolve) => {
      let settled = false;
      let timerId: ReturnType<typeof setTimeout> | undefined;

      const finish = (succeeded: boolean) => {
        if (settled) {
          return;
        }
        settled = true;
        if (timerId !== undefined) {
          clearTimeout(timerId);
          timerId = undefined;
        }
        unregisterCleanup();
        resolve(succeeded);
      };

      const unregisterCleanup = this.registerCleanup(() => {
        if (timerId !== undefined) {
          clearTimeout(timerId);
          timerId = undefined;
        }
        channel.port1.onmessage = null;
        try {
          channel.port1.close();
        } catch {
          // 忽略端口关闭异常。
        }
      });

      channel.port1.onmessage = (event) => {
        const data = event.data;
        if (isFocusSucceededMessage(data, this.config.protocolVersion) && data.requestId === requestId) {
          finish(true);
          return;
        }
        if (
          (isFocusFailedMessage(data, this.config.protocolVersion)
            || isRequestFailedMessage(data, this.config.protocolVersion))
          && data.requestId === requestId
        ) {
          finish(false);
        }
      };
      channel.port1.start?.();

      timerId = setTimeout(() => {
        finish(false);
      }, this.config.timeouts.focusTimeoutMs);

      try {
        worker.postMessage(
          {
            protocolVersion: this.config.protocolVersion,
            requestId,
            type: LAUNCH_MESSAGE_TYPES.RETRY_FOCUS,
            targetClientId,
          },
          [channel.port2],
        );
      } catch {
        finish(false);
      }
    });
  }

  private clearCloseCheckTimer(): void {
    if (this.closeCheckTimerId !== undefined) {
      clearTimeout(this.closeCheckTimerId);
      this.closeCheckTimerId = undefined;
    }
  }

  private attemptWindowClose(): void {
    if (this.disposed) {
      return;
    }
    this.clearCloseCheckTimer();
    try {
      this.windowClose();
    } catch {
      // 浏览器阻止关闭时通过后续存活检测标记 closeBlocked。
    }

    if (this.isWindowClosed()) {
      return;
    }

    this.closeCheckTimerId = setTimeout(() => {
      this.closeCheckTimerId = undefined;
      if (this.disposed || this.isWindowClosed()) {
        return;
      }
      this.closeBlocked = true;
      this.canManualClose = true;
      this.detailMessage = "浏览器限制了自动关闭，请手动关闭当前标签页。";
      this.emitSnapshot();
    }, this.closeCheckDelayMs);
  }

  private attemptAutoClose(): void {
    // AI-REMOVED 2026-12-07:
    // Reason: 统一通过 150ms 延迟检测关闭是否被阻止并设置 closeBlocked 状态，不再同步硬写旧文案。
    // Trigger: Launch 页面 closeBlocked 状态与 requestClose() 统一管理。
    // Evidence: 浏览器关闭标签页可能是异步的，短暂延迟后检测 isWindowClosed() 可避免误闪提示。
    // Replacement: this.attemptWindowClose()
    // Risk: Low
    // Human Review: Required
    //
    // Original code:
    // try {
    //   this.windowClose();
    // } catch {
    //   // 浏览器阻止关闭时保留降级提示。
    // }
    //
    // if (!this.isWindowClosed()) {
    //   this.canManualClose = true;
    //   this.detailMessage = "浏览器已阻止自动关闭此标签页，您可手动关闭。";
    // }
    this.canManualClose = true;
    this.attemptWindowClose();
  }
}

export function createLaunchBridgeController(
  deps?: LaunchBridgeControllerDeps,
): LaunchBridgeController {
  return new LaunchBridgeController(deps);
}
