// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createLaunchServiceWorkerRouter,
  createStandaloneUrlReceiver,
  LAUNCH_MESSAGE_TYPES,
  LAUNCH_PROTOCOL_VERSION,
  storeFallbackLaunchPayload,
  type LaunchMessageChannelLike,
  type LaunchMessagePortLike,
  type LaunchServiceWorkerMessageEvent,
  type LaunchServiceWorkerWindowClient,
  type ReceiverMessageEventLike,
  type ReceiverServiceWorkerContainerLike,
} from "@/shared/launch";

function createFakeMessageChannel(): LaunchMessageChannelLike {
  let port1Handler: ((event: { readonly data: unknown }) => void) | null = null;
  let port2Handler: ((event: { readonly data: unknown }) => void) | null = null;
  let closed = false;

  const port1: LaunchMessagePortLike = {
    get onmessage() {
      return port1Handler;
    },
    set onmessage(handler) {
      port1Handler = handler;
    },
    postMessage(message: unknown) {
      if (closed) {
        return;
      }
      queueMicrotask(() => {
        port2Handler?.({ data: message });
      });
    },
    close() {
      closed = true;
      port1Handler = null;
    },
    start() {},
  };

  const port2: LaunchMessagePortLike = {
    get onmessage() {
      return port2Handler;
    },
    set onmessage(handler) {
      port2Handler = handler;
    },
    postMessage(message: unknown) {
      if (closed) {
        return;
      }
      queueMicrotask(() => {
        port1Handler?.({ data: message });
      });
    },
    close() {
      closed = true;
      port2Handler = null;
    },
    start() {},
  };

  return { port1, port2 };
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => {
    queueMicrotask(() => queueMicrotask(() => resolve()));
  });
}

describe("launch service worker router", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("filters non-standalone clients, probes responsiveness, and selects unique target deterministically", async () => {
    const receivedByClient: Record<string, unknown[]> = {};
    const makeClient = (opts: {
      id: string;
      url: string;
      type?: string;
      frameType?: string;
      focused?: boolean;
      visibilityState?: string;
      lastFocusedAt?: number;
      responsive?: boolean;
      focusRejects?: boolean;
    }): LaunchServiceWorkerWindowClient & { readonly focus: ReturnType<typeof vi.fn> } => {
      receivedByClient[opts.id] = [];
      const focusMock = vi.fn(async () => {
        if (opts.focusRejects) {
          throw new Error("Focus blocked");
        }
      });

      return {
        id: opts.id,
        url: opts.url,
        type: opts.type ?? "window",
        frameType: opts.frameType ?? "top-level",
        focused: opts.focused ?? false,
        visibilityState: opts.visibilityState ?? "visible",
        focus: focusMock,
        postMessage(message: unknown, transfer?: unknown[]) {
          receivedByClient[opts.id]!.push(message);
          const port = transfer?.[0] as LaunchMessagePortLike | undefined;
          const msg = message as Record<string, unknown>;
          if (msg.type === LAUNCH_MESSAGE_TYPES.INSTANCE_PROBE) {
            if (opts.responsive === false) {
              return;
            }
            port?.postMessage({
              protocolVersion: LAUNCH_PROTOCOL_VERSION,
              requestId: msg.requestId,
              type: LAUNCH_MESSAGE_TYPES.INSTANCE_READY,
              probeId: msg.probeId,
              lastFocusedAt: opts.lastFocusedAt ?? 0,
            });
          } else if (msg.type === LAUNCH_MESSAGE_TYPES.OPEN_EXTERNAL_URL) {
            port?.postMessage({
              protocolVersion: LAUNCH_PROTOCOL_VERSION,
              requestId: msg.requestId,
              type: LAUNCH_MESSAGE_TYPES.URL_ACCEPTED,
              url: msg.url,
            });
            setTimeout(() => {
              port?.postMessage({
                protocolVersion: LAUNCH_PROTOCOL_VERSION,
                requestId: msg.requestId,
                type: LAUNCH_MESSAGE_TYPES.URL_HANDLED,
                url: msg.url,
                payload: { pageTitle: "🔔 待保存蓝图 - 终末地工业系统仿真器" },
              });
            }, 50);
          }
        },
      };
    };

    const crossOrigin = makeClient({ id: "cross", url: "https://other.example.com/" });
    const launchPage = makeClient({ id: "launch", url: "https://app.example.com/launch/" });
    const embedIframe = makeClient({ id: "iframe", url: "https://app.example.com/?embed=1", frameType: "nested" });
    const embedTop = makeClient({ id: "embed-top", url: "https://app.example.com/?embed=1" });
    const frozenFocused = makeClient({ id: "frozen", url: "https://app.example.com/", focused: true, responsive: false });
    const hiddenRecent = makeClient({ id: "hidden-recent", url: "https://app.example.com/", focused: false, visibilityState: "hidden", lastFocusedAt: 9999 });
    const visibleOlder = makeClient({ id: "visible-older", url: "https://app.example.com/", focused: false, visibilityState: "visible", lastFocusedAt: 100 });
    const visibleNewer = makeClient({ id: "visible-newer", url: "https://app.example.com/", focused: false, visibilityState: "visible", lastFocusedAt: 500 });

    const router = createLaunchServiceWorkerRouter({
      origin: "https://app.example.com",
      clients: {
        matchAll: async () => [crossOrigin, launchPage, embedIframe, embedTop, frozenFocused, hiddenRecent, visibleOlder, visibleNewer],
        get: async () => undefined,
      },
      createMessageChannel: createFakeMessageChannel,
      config: {
        timeouts: {
          probeTimeoutMs: 40,
          responseTimeoutMs: 500,
        },
      },
    });

    const channel = createFakeMessageChannel();
    const replies: Array<Record<string, unknown>> = [];
    channel.port1.onmessage = (event) => {
      replies.push(event.data as Record<string, unknown>);
    };

    let waitUntilPromise: Promise<unknown> | undefined;
    const swEvent: LaunchServiceWorkerMessageEvent = {
      origin: "https://app.example.com",
      ports: [channel.port2],
      source: null,
      data: {
        protocolVersion: LAUNCH_PROTOCOL_VERSION,
        requestId: "req-route-1",
        type: LAUNCH_MESSAGE_TYPES.OPEN_EXTERNAL_URL,
        url: "https://bp.example.com/plan",
      },
      waitUntil(promise) {
        waitUntilPromise = promise;
      },
    };

    router.handleMessage(swEvent);
    expect(waitUntilPromise).toBeDefined();
    await waitUntilPromise;
    await flushMicrotasks();

    // 不得向被过滤客户端或非选中客户端广播 OPEN_EXTERNAL_URL。
    expect(receivedByClient.cross).toHaveLength(0);
    expect(receivedByClient.launch).toHaveLength(0);
    expect(receivedByClient.iframe).toHaveLength(0);
    expect(receivedByClient["embed-top"]).toHaveLength(0);
    expect(receivedByClient["visible-older"]).toHaveLength(1); // 仅收到探活
    expect(receivedByClient["hidden-recent"]).toHaveLength(1); // 仅收到探活
    expect(receivedByClient["visible-newer"]?.map((m) => (m as { type: string }).type)).toEqual([
      LAUNCH_MESSAGE_TYPES.INSTANCE_PROBE,
      LAUNCH_MESSAGE_TYPES.OPEN_EXTERNAL_URL,
    ]);

    // 验证尽早聚焦且回包顺序正确。
    expect(visibleNewer.focus).toHaveBeenCalledTimes(1);
    const replyTypes = replies.map((r) => r.type);
    expect(replyTypes).toContain(LAUNCH_MESSAGE_TYPES.INSTANCE_FOUND);
    expect(replyTypes).toContain(LAUNCH_MESSAGE_TYPES.URL_ACCEPTED);
    expect(replyTypes).toContain(LAUNCH_MESSAGE_TYPES.FOCUS_SUCCEEDED);
    expect(replyTypes).toContain(LAUNCH_MESSAGE_TYPES.URL_HANDLED);
    expect(replyTypes.indexOf(LAUNCH_MESSAGE_TYPES.FOCUS_SUCCEEDED))
      .toBeLessThan(replyTypes.indexOf(LAUNCH_MESSAGE_TYPES.URL_HANDLED));
    const handledReply = replies.find((r) => r.type === LAUNCH_MESSAGE_TYPES.URL_HANDLED);
    expect(handledReply?.payload).toEqual({
      pageTitle: "🔔 待保存蓝图 - 终末地工业系统仿真器",
    });

    // 同一 requestId 重复投递应被幂等去重，不再触发探活或投递。
    router.handleMessage(swEvent);
    expect(receivedByClient["visible-newer"]).toHaveLength(2);

    // 非 Launch 消息（如 PWA_*）不应被拦截或响应。
    const pwaWaitUntil = vi.fn();
    router.handleMessage({
      origin: "https://app.example.com",
      ports: [],
      source: null,
      data: { type: "PWA_SKIP_WAITING" },
      waitUntil: pwaWaitUntil,
    });
    expect(pwaWaitUntil).not.toHaveBeenCalled();

    router.dispose();
  });

  it("supports RETRY_FOCUS against an existing client", async () => {
    const focusMock = vi.fn(async () => {});
    const targetClient: LaunchServiceWorkerWindowClient = {
      id: "client-focus",
      url: "https://app.example.com/",
      type: "window",
      frameType: "top-level",
      focus: focusMock,
      postMessage: vi.fn(),
    };

    const router = createLaunchServiceWorkerRouter({
      origin: "https://app.example.com",
      clients: {
        matchAll: async () => [targetClient],
        get: async (id) => (id === "client-focus" ? targetClient : undefined),
      },
      createMessageChannel: createFakeMessageChannel,
    });

    const channel = createFakeMessageChannel();
    const replies: Array<Record<string, unknown>> = [];
    channel.port1.onmessage = (event) => {
      replies.push(event.data as Record<string, unknown>);
    };

    let waitUntilPromise: Promise<unknown> | undefined;
    router.handleMessage({
      origin: "https://app.example.com",
      ports: [channel.port2],
      source: null,
      data: {
        protocolVersion: LAUNCH_PROTOCOL_VERSION,
        requestId: "retry-1",
        type: LAUNCH_MESSAGE_TYPES.RETRY_FOCUS,
        targetClientId: "client-focus",
      },
      waitUntil(promise) {
        waitUntilPromise = promise;
      },
    });

    await waitUntilPromise;
    await flushMicrotasks();

    expect(focusMock).toHaveBeenCalledTimes(1);
    expect(replies[0]).toMatchObject({
      type: LAUNCH_MESSAGE_TYPES.FOCUS_SUCCEEDED,
      clientId: "client-focus",
    });

    router.dispose();
  });
});

describe("standalone url receiver", () => {
  it("answers probes, emits URL_ACCEPTED before completion, deduplicates requestId, and guards StrictMode double-mount", async () => {
    const messageListeners = new Set<(event: ReceiverMessageEventLike) => void>();
    const swContainer: ReceiverServiceWorkerContainerLike = {
      addEventListener: (_type, listener) => {
        messageListeners.add(listener);
      },
      removeEventListener: (_type, listener) => {
        messageListeners.delete(listener);
      },
    };

    const storage = new Map<string, string>();
    const memoryStorage = {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => { storage.set(k, v); },
      removeItem: (k: string) => { storage.delete(k); },
    };
    let currentTime = 5000;
    storeFallbackLaunchPayload("https://bp.example.com/fallback?x=a+b", {
      baseUrl: "https://app.example.com/launch/",
      storage: memoryStorage,
      now: () => currentTime,
    });

    const handledUrls: string[] = [];
    let resolveAsyncTask: (() => void) | undefined;

    // 模拟 React StrictMode 双挂载：第一次立即 dispose，不应提前消费降级载荷。
    const firstReceiver = createStandaloneUrlReceiver({
      serviceWorker: swContainer,
      handleExternalUrl: async (url) => {
        handledUrls.push(url);
      },
      fallbackOptions: { storage: memoryStorage },
      now: () => currentTime,
    });
    firstReceiver.dispose();

    const receiver = createStandaloneUrlReceiver({
      serviceWorker: swContainer,
      handleExternalUrl: async (url) => {
        handledUrls.push(url);
        if (url.includes("async")) {
          await new Promise<void>((resolve) => {
            resolveAsyncTask = resolve;
          });
        }
      },
      fallbackOptions: { storage: memoryStorage },
      now: () => currentTime,
    });

    await flushMicrotasks();
    expect(handledUrls).toEqual(["https://bp.example.com/fallback?x=a+b"]);

    // 探活响应携带 lastFocusedAt
    currentTime = 8000;
    window.dispatchEvent(new Event("focus"));
    expect(receiver.getLastFocusedAt()).toBe(8000);

    const probeReplies: unknown[] = [];
    for (const listener of messageListeners) {
      listener({
        origin: window.location.origin,
        ports: [{ postMessage: (msg) => probeReplies.push(msg) }],
        data: {
          protocolVersion: LAUNCH_PROTOCOL_VERSION,
          requestId: "req-probe",
          type: LAUNCH_MESSAGE_TYPES.INSTANCE_PROBE,
          probeId: "p-1",
        },
      });
    }
    expect(probeReplies[0]).toMatchObject({
      type: LAUNCH_MESSAGE_TYPES.INSTANCE_READY,
      probeId: "p-1",
      lastFocusedAt: 8000,
    });

    // 先发送 URL_ACCEPTED，再等待异步任务完成发送 URL_HANDLED；重复 requestId 不重复执行。
    const deliveryReplies1: Array<Record<string, unknown>> = [];
    const deliveryReplies2: Array<Record<string, unknown>> = [];
    const openMsg = {
      protocolVersion: LAUNCH_PROTOCOL_VERSION,
      requestId: "req-async",
      type: LAUNCH_MESSAGE_TYPES.OPEN_EXTERNAL_URL,
      url: "https://bp.example.com/async",
    };

    for (const listener of messageListeners) {
      listener({
        origin: window.location.origin,
        ports: [{ postMessage: (msg) => deliveryReplies1.push(msg as Record<string, unknown>) }],
        data: openMsg,
      });
      listener({
        origin: window.location.origin,
        ports: [{ postMessage: (msg) => deliveryReplies2.push(msg as Record<string, unknown>) }],
        data: openMsg,
      });
    }

    expect(deliveryReplies1.map((m) => m.type)).toEqual([LAUNCH_MESSAGE_TYPES.URL_ACCEPTED]);
    expect(deliveryReplies2.map((m) => m.type)).toEqual([LAUNCH_MESSAGE_TYPES.URL_ACCEPTED]);
    expect(handledUrls).toEqual([
      "https://bp.example.com/fallback?x=a+b",
      "https://bp.example.com/async",
    ]);

    resolveAsyncTask?.();
    await flushMicrotasks();

    expect(deliveryReplies1.map((m) => m.type)).toEqual([
      LAUNCH_MESSAGE_TYPES.URL_ACCEPTED,
      LAUNCH_MESSAGE_TYPES.URL_HANDLED,
    ]);
    expect(deliveryReplies2.map((m) => m.type)).toEqual([
      LAUNCH_MESSAGE_TYPES.URL_ACCEPTED,
      LAUNCH_MESSAGE_TYPES.URL_HANDLED,
    ]);

    receiver.dispose();
  });

  it("includes trimmed document.title in URL_HANDLED payload after handleExternalUrl resolves and omits empty titles", async () => {
    const previousTitle = document.title;
    const messageListeners = new Set<(event: ReceiverMessageEventLike) => void>();
    const swContainer: ReceiverServiceWorkerContainerLike = {
      addEventListener: (_type, listener) => {
        messageListeners.add(listener);
      },
      removeEventListener: (_type, listener) => {
        messageListeners.delete(listener);
      },
    };

    const receiver = createStandaloneUrlReceiver({
      serviceWorker: swContainer,
      consumeFallbackOnStart: false,
      handleExternalUrl: async (url) => {
        if (url.includes("with-title")) {
          document.title = "  🔔 待保存蓝图 - 终末地工业系统仿真器  ";
        } else {
          document.title = "   ";
        }
      },
    });

    try {
      const repliesWithTitle: Array<Record<string, unknown>> = [];
      for (const listener of messageListeners) {
        listener({
          origin: window.location.origin,
          ports: [{ postMessage: (msg) => repliesWithTitle.push(msg as Record<string, unknown>) }],
          data: {
            protocolVersion: LAUNCH_PROTOCOL_VERSION,
            requestId: "req-page-title",
            type: LAUNCH_MESSAGE_TYPES.OPEN_EXTERNAL_URL,
            url: "https://bp.example.com/with-title",
          },
        });
      }
      await flushMicrotasks();

      expect(repliesWithTitle[1]).toMatchObject({
        type: LAUNCH_MESSAGE_TYPES.URL_HANDLED,
        payload: { pageTitle: "🔔 待保存蓝图 - 终末地工业系统仿真器" },
      });

      const repliesBlankTitle: Array<Record<string, unknown>> = [];
      for (const listener of messageListeners) {
        listener({
          origin: window.location.origin,
          ports: [{ postMessage: (msg) => repliesBlankTitle.push(msg as Record<string, unknown>) }],
          data: {
            protocolVersion: LAUNCH_PROTOCOL_VERSION,
            requestId: "req-blank-title",
            type: LAUNCH_MESSAGE_TYPES.OPEN_EXTERNAL_URL,
            url: "https://bp.example.com/blank-title",
          },
        });
      }
      await flushMicrotasks();

      expect(repliesBlankTitle[1]?.type).toBe(LAUNCH_MESSAGE_TYPES.URL_HANDLED);
      expect(repliesBlankTitle[1]?.payload).toBeUndefined();
    } finally {
      receiver.dispose();
      document.title = previousTitle;
    }
  });
});
