// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createLaunchBridgeController,
  handleExternalUrl,
  isIndustrialPlannerStandaloneUrl,
  registerExternalUrlHandler,
  type LockManagerLike,
  type ServiceWorkerContainerLike,
  type ServiceWorkerLike,
  type ServiceWorkerRegistrationLike,
} from "@/app/launch";
import {
  LAUNCH_MESSAGE_TYPES,
  LAUNCH_PROTOCOL_VERSION,
  type LaunchMessagePortLike,
} from "@/shared/launch";

function createTestMessageChannel(): MessageChannel {
  let port1Handler: ((event: MessageEvent<unknown>) => void) | null = null;
  let port2Handler: ((event: MessageEvent<unknown>) => void) | null = null;
  let closed = false;

  const port1 = {
    get onmessage() {
      return port1Handler;
    },
    set onmessage(handler) {
      port1Handler = handler;
    },
    postMessage(message: unknown) {
      if (closed) return;
      queueMicrotask(() => port2Handler?.({ data: message } as MessageEvent<unknown>));
    },
    close() {
      closed = true;
      port1Handler = null;
    },
    start() {},
  } as unknown as MessagePort;

  const port2 = {
    get onmessage() {
      return port2Handler;
    },
    set onmessage(handler) {
      port2Handler = handler;
    },
    postMessage(message: unknown) {
      if (closed) return;
      queueMicrotask(() => port1Handler?.({ data: message } as MessageEvent<unknown>));
    },
    close() {
      closed = true;
      port2Handler = null;
    },
    start() {},
  } as unknown as MessagePort;

  return { port1, port2 } as MessageChannel;
}

describe("standalone-launch-bridge", () => {
  it("matches only same-origin non-launch, non-oauth, non-embed standalone URLs", () => {
    const origin = "https://planner.example.com";
    expect(isIndustrialPlannerStandaloneUrl("https://planner.example.com/", origin)).toBe(true);
    expect(isIndustrialPlannerStandaloneUrl("https://planner.example.com/index.html?bp=1", origin)).toBe(true);
    expect(isIndustrialPlannerStandaloneUrl("https://planner.example.com/launch/", origin)).toBe(false);
    expect(isIndustrialPlannerStandaloneUrl("https://planner.example.com/launch", origin)).toBe(false);
    expect(isIndustrialPlannerStandaloneUrl("https://planner.example.com/oauth/callback", origin)).toBe(false);
    expect(isIndustrialPlannerStandaloneUrl("https://planner.example.com/auth/callback/", origin)).toBe(false);
    expect(isIndustrialPlannerStandaloneUrl("https://planner.example.com/?embed=1", origin)).toBe(false);
    expect(isIndustrialPlannerStandaloneUrl("https://other.example.com/", origin)).toBe(false);
  });

  it("validates URLs and delegates to registered handlers without hardcoded business logic", async () => {
    const seen: string[] = [];
    const unregister = registerExternalUrlHandler(async (url) => {
      seen.push(url);
    });
    try {
      await handleExternalUrl("https://bp.example.com/demo?a=1+2");
      expect(seen).toEqual(["https://bp.example.com/demo?a=1+2"]);
      await expect(handleExternalUrl("javascript:alert(1)")).rejects.toThrow();
    } finally {
      unregister();
    }
  });
});

describe("LaunchBridgeController", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("Scenario A: delivers URL, focuses existing instance, and attempts auto-close while preserving fallback hint when close is blocked", async () => {
    const activeWorker: ServiceWorkerLike = {
      state: "activated",
      postMessage(message: unknown, transfer?: Transferable[]) {
        const msg = message as Record<string, unknown>;
        const port = transfer?.[0] as unknown as LaunchMessagePortLike | undefined;
        if (msg.type === LAUNCH_MESSAGE_TYPES.OPEN_EXTERNAL_URL) {
          port?.postMessage({
            protocolVersion: LAUNCH_PROTOCOL_VERSION,
            requestId: msg.requestId,
            type: LAUNCH_MESSAGE_TYPES.INSTANCE_FOUND,
            clientId: "standalone-1",
          });
          port?.postMessage({
            protocolVersion: LAUNCH_PROTOCOL_VERSION,
            requestId: msg.requestId,
            type: LAUNCH_MESSAGE_TYPES.URL_ACCEPTED,
            url: msg.url,
            clientId: "standalone-1",
          });
          port?.postMessage({
            protocolVersion: LAUNCH_PROTOCOL_VERSION,
            requestId: msg.requestId,
            type: LAUNCH_MESSAGE_TYPES.FOCUS_SUCCEEDED,
            clientId: "standalone-1",
          });
          port?.postMessage({
            protocolVersion: LAUNCH_PROTOCOL_VERSION,
            requestId: msg.requestId,
            type: LAUNCH_MESSAGE_TYPES.URL_HANDLED,
            url: msg.url,
            clientId: "standalone-1",
            payload: { pageTitle: "🔔 待保存蓝图 - 终末地工业系统仿真器" },
          });
        }
      },
    };

    const getRegistration = vi.fn(async () => ({
      active: activeWorker,
      installing: null,
      waiting: null,
    }));
    const register = vi.fn();
    const windowClose = vi.fn();

    const controller = createLaunchBridgeController({
      getCurrentUrl: () => "https://planner.example.com/launch/#url=https%3A%2F%2Fbp.example.com%2Fitem%3Fa%3D1%2B2",
      serviceWorker: {
        getRegistration,
        register,
      } as ServiceWorkerContainerLike,
      windowClose,
      isWindowClosed: () => false,
      createMessageChannel: createTestMessageChannel,
    });

    await controller.start();
    const snapshot = controller.getSnapshot();
    expect(snapshot.state).toBe("COMPLETED");
    expect(snapshot.focusState).toBe("succeeded");
    expect(snapshot.accepted).toBe(true);
    expect(snapshot.handled).toBe(true);
    expect(snapshot.targetPageTitle).toBe("🔔 待保存蓝图 - 终末地工业系统仿真器");
    expect(snapshot.canRetryFocus).toBe(false);
    expect(snapshot.canManualClose).toBe(true);
    expect(windowClose).toHaveBeenCalledTimes(1);
    // 已有注册必须复用，不得覆盖离线 PWA 的 /sw.js。
    expect(register).not.toHaveBeenCalled();

    controller.dispose();
  });

  it("Scenario B: uses Web Locks to reconfirm and falls back to location.replace when no instance exists", async () => {
    const activeWorker: ServiceWorkerLike = {
      state: "activated",
      postMessage(message: unknown, transfer?: Transferable[]) {
        const msg = message as Record<string, unknown>;
        const port = transfer?.[0] as unknown as LaunchMessagePortLike | undefined;
        port?.postMessage({
          protocolVersion: LAUNCH_PROTOCOL_VERSION,
          requestId: msg.requestId,
          type: LAUNCH_MESSAGE_TYPES.INSTANCE_NOT_FOUND,
        });
      },
    };

    const installingWorkerListeners = new Set<() => void>();
    const mutableReg: {
      active: ServiceWorkerLike | null;
      installing: ServiceWorkerLike | null;
      waiting: ServiceWorkerLike | null;
    } = {
      active: null,
      installing: {
        state: "installing",
        postMessage: () => {},
        addEventListener: (_type, listener) => installingWorkerListeners.add(listener),
        removeEventListener: (_type, listener) => installingWorkerListeners.delete(listener),
      },
      waiting: null,
    };

    const register = vi.fn(async (): Promise<ServiceWorkerRegistrationLike> => {
      queueMicrotask(() => {
        mutableReg.active = activeWorker;
        mutableReg.installing = null;
        for (const listener of installingWorkerListeners) {
          listener();
        }
      });
      return mutableReg;
    });

    const lockCalls: string[] = [];
    const locks: LockManagerLike = {
      request: async (name, cb) => {
        lockCalls.push(name);
        return cb();
      },
    };
    const storageMap = new Map<string, string>();
    const storage = {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => { storageMap.set(k, v); },
      removeItem: (k: string) => { storageMap.delete(k); },
    };
    const locationReplace = vi.fn();

    const controller = createLaunchBridgeController({
      getCurrentUrl: () => "https://planner.example.com/launch/#url=https%3A%2F%2Fbp.example.com%2Fcold",
      serviceWorker: {
        getRegistration: async () => undefined,
        register,
      },
      locks,
      storage,
      locationReplace,
      createMessageChannel: createTestMessageChannel,
    });

    await controller.start();

    expect(register).toHaveBeenCalledWith("/sw.js?mode=router", expect.objectContaining({ scope: "/" }));
    expect(lockCalls).toHaveLength(1);
    expect(controller.getSnapshot().state).toBe("FALLBACK");
    expect(locationReplace).toHaveBeenCalledWith("https://planner.example.com/");
    expect(storageMap.size).toBe(1);

    controller.dispose();
  });

  it("Scenario C: completes delivery when focus fails and supports manual retryFocus()", async () => {
    let retryAttempts = 0;
    const activeWorker: ServiceWorkerLike = {
      state: "activated",
      postMessage(message: unknown, transfer?: Transferable[]) {
        const msg = message as Record<string, unknown>;
        const port = transfer?.[0] as unknown as LaunchMessagePortLike | undefined;
        if (msg.type === LAUNCH_MESSAGE_TYPES.OPEN_EXTERNAL_URL) {
          port?.postMessage({
            protocolVersion: LAUNCH_PROTOCOL_VERSION,
            requestId: msg.requestId,
            type: LAUNCH_MESSAGE_TYPES.INSTANCE_FOUND,
            clientId: "standalone-c",
          });
          port?.postMessage({
            protocolVersion: LAUNCH_PROTOCOL_VERSION,
            requestId: msg.requestId,
            type: LAUNCH_MESSAGE_TYPES.URL_ACCEPTED,
            url: msg.url,
          });
          port?.postMessage({
            protocolVersion: LAUNCH_PROTOCOL_VERSION,
            requestId: msg.requestId,
            type: LAUNCH_MESSAGE_TYPES.FOCUS_FAILED,
            clientId: "standalone-c",
            error: "Transient focus denial",
          });
          port?.postMessage({
            protocolVersion: LAUNCH_PROTOCOL_VERSION,
            requestId: msg.requestId,
            type: LAUNCH_MESSAGE_TYPES.URL_HANDLED,
            url: msg.url,
          });
        } else if (msg.type === LAUNCH_MESSAGE_TYPES.RETRY_FOCUS) {
          retryAttempts += 1;
          port?.postMessage({
            protocolVersion: LAUNCH_PROTOCOL_VERSION,
            requestId: msg.requestId,
            type: LAUNCH_MESSAGE_TYPES.FOCUS_SUCCEEDED,
            clientId: "standalone-c",
          });
        }
      },
    };

    const locationReplace = vi.fn();
    const windowClose = vi.fn();
    const controller = createLaunchBridgeController({
      getCurrentUrl: () => "https://planner.example.com/launch/#url=https%3A%2F%2Fbp.example.com%2Ffocus",
      serviceWorker: {
        getRegistration: async () => ({ active: activeWorker, installing: null, waiting: null }),
        register: vi.fn(),
      },
      locationReplace,
      windowClose,
      isWindowClosed: () => true,
      createMessageChannel: createTestMessageChannel,
    });

    await controller.start();

    expect(controller.getSnapshot().state).toBe("COMPLETED");
    expect(controller.getSnapshot().focusState).toBe("failed");
    expect(controller.getSnapshot().canRetryFocus).toBe(true);
    expect(locationReplace).not.toHaveBeenCalled();

    const retried = await controller.retryFocus();
    expect(retried).toBe(true);
    expect(retryAttempts).toBe(1);
    expect(controller.getSnapshot().focusState).toBe("succeeded");
    expect(controller.getSnapshot().canRetryFocus).toBe(false);
    expect(windowClose).toHaveBeenCalledTimes(1);

    controller.dispose();
  });

  it("treats WAITING_ACK timeout as FAILED without falling back or creating duplicate tabs", async () => {
    vi.useFakeTimers();

    const activeWorker: ServiceWorkerLike = {
      state: "activated",
      postMessage(message: unknown, transfer?: Transferable[]) {
        const msg = message as Record<string, unknown>;
        const port = transfer?.[0] as unknown as LaunchMessagePortLike | undefined;
        if (msg.type === LAUNCH_MESSAGE_TYPES.OPEN_EXTERNAL_URL) {
          port?.postMessage({
            protocolVersion: LAUNCH_PROTOCOL_VERSION,
            requestId: msg.requestId,
            type: LAUNCH_MESSAGE_TYPES.INSTANCE_FOUND,
            clientId: "standalone-hang",
          });
          port?.postMessage({
            protocolVersion: LAUNCH_PROTOCOL_VERSION,
            requestId: msg.requestId,
            type: LAUNCH_MESSAGE_TYPES.URL_ACCEPTED,
            url: msg.url,
          });
        }
      },
    };

    const locationReplace = vi.fn();
    const controller = createLaunchBridgeController({
      config: {
        timeouts: {
          probeTimeoutMs: 50,
          responseTimeoutMs: 100,
        },
      },
      getCurrentUrl: () => "https://planner.example.com/launch/#url=https%3A%2F%2Fbp.example.com%2Fhang",
      serviceWorker: {
        getRegistration: async () => ({ active: activeWorker, installing: null, waiting: null }),
        register: vi.fn(),
      },
      locationReplace,
      createMessageChannel: createTestMessageChannel,
    });

    const startPromise = controller.start();
    await vi.advanceTimersByTimeAsync(250);
    await startPromise;

    expect(controller.getSnapshot().state).toBe("FAILED");
    expect(controller.getSnapshot().errorCode).toBe("ACK_TIMEOUT");
    expect(locationReplace).not.toHaveBeenCalled();

    controller.dispose();
  });

  it("rejects invalid #url= immediately in FAILED state", async () => {
    const getRegistration = vi.fn();
    const controller = createLaunchBridgeController({
      getCurrentUrl: () => "https://planner.example.com/launch/#url=javascript%3Aalert(1)",
      serviceWorker: {
        getRegistration,
        register: vi.fn(),
      },
    });

    await controller.start();

    expect(controller.getSnapshot().state).toBe("FAILED");
    expect(controller.getSnapshot().errorCode).toBe("INVALID_URL");
    expect(controller.getSnapshot().canRetry).toBe(false);
    expect(getRegistration).not.toHaveBeenCalled();

    await controller.retry();
    expect(controller.getSnapshot().state).toBe("FAILED");

    controller.dispose();
  });

  it("distinguishes accepted vs handled strictly, blocks COMPLETED and window.close before URL_HANDLED, and keeps targetPageTitle", async () => {
    let emittedPort: LaunchMessagePortLike | undefined;
    let activeRequestId: unknown;
    let activeTargetUrl: unknown;

    const activeWorker: ServiceWorkerLike = {
      state: "activated",
      postMessage(message: unknown, transfer?: Transferable[]) {
        const msg = message as Record<string, unknown>;
        const port = transfer?.[0] as unknown as LaunchMessagePortLike | undefined;
        if (msg.type === LAUNCH_MESSAGE_TYPES.OPEN_EXTERNAL_URL) {
          emittedPort = port;
          activeRequestId = msg.requestId;
          activeTargetUrl = msg.url;
          port?.postMessage({
            protocolVersion: LAUNCH_PROTOCOL_VERSION,
            requestId: msg.requestId,
            type: LAUNCH_MESSAGE_TYPES.INSTANCE_FOUND,
            clientId: "standalone-ack",
          });
          port?.postMessage({
            protocolVersion: LAUNCH_PROTOCOL_VERSION,
            requestId: msg.requestId,
            type: LAUNCH_MESSAGE_TYPES.URL_ACCEPTED,
            url: msg.url,
            clientId: "standalone-ack",
          });
          port?.postMessage({
            protocolVersion: LAUNCH_PROTOCOL_VERSION,
            requestId: msg.requestId,
            type: LAUNCH_MESSAGE_TYPES.FOCUS_SUCCEEDED,
            clientId: "standalone-ack",
          });
        }
      },
    };

    const windowClose = vi.fn();
    const controller = createLaunchBridgeController({
      getCurrentUrl: () => "https://planner.example.com/launch/#url=https%3A%2F%2Fbp.example.com%2Fack",
      serviceWorker: {
        getRegistration: async () => ({ active: activeWorker, installing: null, waiting: null }),
        register: vi.fn(),
      },
      windowClose,
      isWindowClosed: () => false,
      createMessageChannel: createTestMessageChannel,
    });

    const startPromise = controller.start();
    await vi.waitFor(() => {
      expect(controller.getSnapshot().accepted).toBe(true);
      expect(controller.getSnapshot().focusState).toBe("succeeded");
    });

    // 尚未收到 URL_HANDLED 前，绝不进入 COMPLETED 且绝不触发 window.close()
    expect(controller.getSnapshot().state).toBe("WAITING_ACK");
    expect(controller.getSnapshot().handled).toBe(false);
    expect(controller.getSnapshot().targetPageTitle).toBeNull();
    expect(windowClose).not.toHaveBeenCalled();

    emittedPort?.postMessage({
      protocolVersion: LAUNCH_PROTOCOL_VERSION,
      requestId: activeRequestId,
      type: LAUNCH_MESSAGE_TYPES.URL_HANDLED,
      url: activeTargetUrl,
      clientId: "standalone-ack",
      payload: { pageTitle: "🔔 Pending Blueprint - Endfield Industrial System Simulator" },
    });

    await startPromise;
    expect(controller.getSnapshot().state).toBe("COMPLETED");
    expect(controller.getSnapshot().handled).toBe(true);
    expect(controller.getSnapshot().targetPageTitle).toBe(
      "🔔 Pending Blueprint - Endfield Industrial System Simulator",
    );
    expect(windowClose).toHaveBeenCalledTimes(1);

    controller.dispose();
  });

  it("supports requestClose() with 150ms closeBlocked fallback and supports retry() when original URL is valid", async () => {
    vi.useFakeTimers();

    let attemptCount = 0;
    const activeWorker: ServiceWorkerLike = {
      state: "activated",
      postMessage(message: unknown, transfer?: Transferable[]) {
        const msg = message as Record<string, unknown>;
        const port = transfer?.[0] as unknown as LaunchMessagePortLike | undefined;
        if (msg.type === LAUNCH_MESSAGE_TYPES.OPEN_EXTERNAL_URL) {
          attemptCount += 1;
          port?.postMessage({
            protocolVersion: LAUNCH_PROTOCOL_VERSION,
            requestId: msg.requestId,
            type: LAUNCH_MESSAGE_TYPES.INSTANCE_FOUND,
            clientId: "standalone-retry",
          });
          port?.postMessage({
            protocolVersion: LAUNCH_PROTOCOL_VERSION,
            requestId: msg.requestId,
            type: LAUNCH_MESSAGE_TYPES.URL_ACCEPTED,
            url: msg.url,
          });
          if (attemptCount === 1) {
            port?.postMessage({
              protocolVersion: LAUNCH_PROTOCOL_VERSION,
              requestId: msg.requestId,
              type: LAUNCH_MESSAGE_TYPES.URL_HANDLE_FAILED,
              url: msg.url,
              error: "Transient error",
              code: "HTTP_ERROR",
            });
          } else {
            port?.postMessage({
              protocolVersion: LAUNCH_PROTOCOL_VERSION,
              requestId: msg.requestId,
              type: LAUNCH_MESSAGE_TYPES.FOCUS_FAILED,
              clientId: "standalone-retry",
              error: "Focus blocked",
            });
            port?.postMessage({
              protocolVersion: LAUNCH_PROTOCOL_VERSION,
              requestId: msg.requestId,
              type: LAUNCH_MESSAGE_TYPES.URL_HANDLED,
              url: msg.url,
              payload: { pageTitle: "🔔 待保存蓝图 - 终末地工业系统仿真器" },
            });
          }
        }
      },
    };

    const windowClose = vi.fn();
    let windowClosed = false;
    const controller = createLaunchBridgeController({
      getCurrentUrl: () => "https://planner.example.com/launch/#url=https%3A%2F%2Fbp.example.com%2Fretry",
      serviceWorker: {
        getRegistration: async () => ({ active: activeWorker, installing: null, waiting: null }),
        register: vi.fn(),
      },
      windowClose,
      isWindowClosed: () => windowClosed,
      createMessageChannel: createTestMessageChannel,
    });

    await controller.start();
    expect(controller.getSnapshot().state).toBe("FAILED");
    expect(controller.getSnapshot().canRetry).toBe(true);
    expect(controller.getSnapshot().canManualClose).toBe(true);

    // 第一次在 FAILED 状态点击 retry() 应重新走完整流程并成功到达 COMPLETED
    await controller.retry();
    expect(attemptCount).toBe(2);
    expect(controller.getSnapshot().state).toBe("COMPLETED");
    expect(controller.getSnapshot().focusState).toBe("failed");
    expect(controller.getSnapshot().handled).toBe(true);
    expect(controller.getSnapshot().closeBlocked).toBe(false);
    // focusState === "failed" 不得自动调用 windowClose()
    expect(windowClose).not.toHaveBeenCalled();

    // 用户点击「关闭此页面」调用 requestClose()，150ms 内未关闭应标记 closeBlocked = true
    controller.requestClose();
    expect(windowClose).toHaveBeenCalledTimes(1);
    expect(controller.getSnapshot().closeBlocked).toBe(false);
    await vi.advanceTimersByTimeAsync(150);
    expect(controller.getSnapshot().closeBlocked).toBe(true);

    // 若页面在 150ms 内成功关闭，不再触发 closeBlocked
    const controllerClosed = createLaunchBridgeController({
      getCurrentUrl: () => "https://planner.example.com/launch/#url=https%3A%2F%2Fbp.example.com%2Fretry",
      serviceWorker: {
        getRegistration: async () => ({ active: activeWorker, installing: null, waiting: null }),
        register: vi.fn(),
      },
      windowClose: () => {
        windowClosed = true;
      },
      isWindowClosed: () => windowClosed,
      createMessageChannel: createTestMessageChannel,
    });
    windowClosed = false;
    await controllerClosed.start();
    controllerClosed.requestClose();
    await vi.advanceTimersByTimeAsync(150);
    expect(controllerClosed.getSnapshot().closeBlocked).toBe(false);

    controllerClosed.dispose();
    controller.dispose();
  });
});
