import {
  createDefaultLaunchRouterConfig,
  isLaunchBridgePathname,
  type LaunchRouterConfig,
  type LaunchTargetCandidate,
  type LaunchTimeoutsConfig,
} from "./config";
import {
  createLaunchRequestId,
  isDiscoverInstanceMessage,
  isInstanceReadyMessage,
  isLaunchMessage,
  isOpenExternalUrlMessage,
  isRetryFocusMessage,
  isUrlAcceptedMessage,
  isUrlHandledMessage,
  isUrlHandleFailedMessage,
  LAUNCH_MESSAGE_TYPES,
  type LaunchMessage,
} from "./protocol";
import { redactUrlForLog, validateExternalUrl } from "./url";

export interface LaunchMessagePortLike {
  onmessage: ((event: { readonly data: unknown }) => void) | null;
  postMessage(message: unknown, transfer?: unknown[]): void;
  close(): void;
  start?(): void;
}

export interface LaunchMessageChannelLike {
  readonly port1: LaunchMessagePortLike;
  readonly port2: LaunchMessagePortLike;
}

export interface LaunchServiceWorkerMessageSource {
  readonly id?: string;
  readonly url?: string;
  postMessage?(message: unknown, transfer?: unknown[]): void;
}

export interface LaunchServiceWorkerClient {
  readonly id: string;
  readonly url: string;
  readonly type: string;
  readonly frameType: string;
  postMessage(message: unknown, transfer?: unknown[]): void;
}

export interface LaunchServiceWorkerWindowClient extends LaunchServiceWorkerClient {
  readonly focused?: boolean;
  readonly visibilityState?: string;
  focus?(): Promise<unknown>;
}

export interface LaunchServiceWorkerClients {
  matchAll(options: {
    readonly includeUncontrolled?: boolean;
    readonly type: "window";
  }): Promise<readonly LaunchServiceWorkerWindowClient[]>;
  get(id: string): Promise<LaunchServiceWorkerClient | undefined>;
}

export interface LaunchServiceWorkerMessageEvent {
  readonly data: unknown;
  readonly origin?: string;
  readonly ports: readonly LaunchMessagePortLike[];
  readonly source: LaunchServiceWorkerMessageSource | null;
  waitUntil(promise: Promise<unknown>): void;
}

export interface LaunchServiceWorkerScope {
  readonly location: {
    readonly href: string;
    readonly origin: string;
  };
  readonly clients: LaunchServiceWorkerClients;
  addEventListener(
    type: "message",
    listener: (event: LaunchServiceWorkerMessageEvent) => void,
  ): void;
  removeEventListener?(
    type: "message",
    listener: (event: LaunchServiceWorkerMessageEvent) => void,
  ): void;
}

export interface LaunchServiceWorkerRouterDeps {
  readonly clients: LaunchServiceWorkerClients;
  readonly origin: string;
  readonly config?: Partial<Omit<LaunchRouterConfig, "timeouts">> & {
    readonly timeouts?: Partial<LaunchTimeoutsConfig>;
  };
  readonly createMessageChannel?: () => LaunchMessageChannelLike;
  readonly now?: () => number;
  readonly setTimer?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly clearTimer?: (timerId: ReturnType<typeof setTimeout>) => void;
}

export interface LaunchServiceWorkerRouter {
  handleMessage(event: LaunchServiceWorkerMessageEvent): void;
  dispose(): void;
}

interface DedupEntry {
  readonly expiresAt: number;
}

interface ProbedCandidate {
  readonly client: LaunchServiceWorkerWindowClient;
  readonly candidate: LaunchTargetCandidate;
}

function defaultCreateMessageChannel(): LaunchMessageChannelLike {
  return new MessageChannel() as unknown as LaunchMessageChannelLike;
}

function isWindowClientLike(client: LaunchServiceWorkerClient): client is LaunchServiceWorkerWindowClient {
  return client.type === "window";
}

function isEligibleStandaloneClient(
  client: LaunchServiceWorkerWindowClient,
  swOrigin: string,
  config: LaunchRouterConfig,
): boolean {
  if (client.type !== "window" || client.frameType !== "top-level") {
    return false;
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(client.url);
  } catch {
    return false;
  }

  if (parsedUrl.origin !== swOrigin) {
    return false;
  }

  if (isLaunchBridgePathname(parsedUrl.pathname, config.launchPath)) {
    return false;
  }

  if (parsedUrl.searchParams.has("embed")) {
    return false;
  }

  return config.isStandaloneUrl(parsedUrl);
}

function createReplySender(event: LaunchServiceWorkerMessageEvent): {
  readonly send: (message: LaunchMessage) => void;
  readonly close: () => void;
} {
  const replyPort = event.ports[0];
  if (replyPort !== undefined) {
    return {
      send: (message: LaunchMessage) => {
        try {
          replyPort.postMessage(message);
        } catch {
          // 对端端口可能已关闭。
        }
      },
      close: () => {
        try {
          replyPort.close();
        } catch {
          // 忽略关闭异常。
        }
      },
    };
  }

  const source = event.source;
  return {
    send: (message: LaunchMessage) => {
      if (source !== null && typeof source.postMessage === "function") {
        try {
          source.postMessage(message);
        } catch {
          // 忽略已断开的源窗口消息异常。
        }
      }
    },
    close: () => {},
  };
}

function isAllowedMessageOrigin(
  event: LaunchServiceWorkerMessageEvent,
  swOrigin: string,
  config: LaunchRouterConfig,
): boolean {
  const eventOrigin = event.origin;
  if (typeof eventOrigin === "string" && eventOrigin.length > 0) {
    if (config.validateOrigin !== undefined) {
      if (!config.validateOrigin(eventOrigin)) {
        return false;
      }
    } else if (eventOrigin !== swOrigin) {
      return false;
    }
  }

  const sourceUrl = event.source?.url;
  if (typeof sourceUrl === "string" && sourceUrl.length > 0) {
    try {
      const parsedSourceOrigin = new URL(sourceUrl).origin;
      if (config.validateOrigin !== undefined) {
        if (!config.validateOrigin(parsedSourceOrigin)) {
          return false;
        }
      } else if (parsedSourceOrigin !== swOrigin) {
        return false;
      }
    } catch {
      return false;
    }
  }

  return true;
}

/** 创建无业务逻辑依赖的纯 Launch Service Worker 路由器，便于独立单元测试。 */
export function createLaunchServiceWorkerRouter(
  deps: LaunchServiceWorkerRouterDeps,
): LaunchServiceWorkerRouter {
  const config = createDefaultLaunchRouterConfig({
    ...deps.config,
    expectedOrigin: deps.origin,
  });
  const createChannel = deps.createMessageChannel ?? defaultCreateMessageChannel;
  const now = deps.now ?? (() => Date.now());
  const setTimer = deps.setTimer ?? ((cb, ms) => setTimeout(cb, ms));
  const clearTimer = deps.clearTimer ?? ((id) => clearTimeout(id));
  const recentRequests = new Map<string, DedupEntry>();
  const pendingProbeWaiters = new Map<string, (data: unknown) => void>();
  const pendingDeliveryWaiters = new Map<string, (data: unknown) => void>();
  let disposed = false;

  function pruneDedupEntries(currentTime: number): void {
    for (const [key, entry] of recentRequests) {
      if (entry.expiresAt <= currentTime) {
        recentRequests.delete(key);
      }
    }
    while (recentRequests.size >= config.dedupMaxEntries) {
      const oldestKey = recentRequests.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      recentRequests.delete(oldestKey);
    }
  }

  function tryClaimRequest(dedupKey: string): boolean {
    const currentTime = now();
    pruneDedupEntries(currentTime);
    const existing = recentRequests.get(dedupKey);
    if (existing !== undefined && existing.expiresAt > currentTime) {
      return false;
    }
    recentRequests.set(dedupKey, {
      expiresAt: currentTime + config.dedupTtlMs,
    });
    return true;
  }

  async function probeClient(
    client: LaunchServiceWorkerWindowClient,
    requestId: string,
    order: number,
  ): Promise<ProbedCandidate | null> {
    if (disposed) {
      return null;
    }

    const probeId = createLaunchRequestId();
    const channel = createChannel();

    return new Promise<ProbedCandidate | null>((resolve) => {
      let settled = false;
      let timerId: ReturnType<typeof setTimeout> | undefined;

      const finish = (result: ProbedCandidate | null) => {
        if (settled) {
          return;
        }
        settled = true;
        if (timerId !== undefined) {
          clearTimer(timerId);
          timerId = undefined;
        }
        pendingProbeWaiters.delete(probeId);
        channel.port1.onmessage = null;
        try {
          channel.port1.close();
        } catch {
          // 忽略端口关闭异常。
        }
        resolve(result);
      };

      const onReply = (data: unknown) => {
        if (!isInstanceReadyMessage(data, config.protocolVersion)) {
          return;
        }
        if (data.probeId !== probeId) {
          return;
        }
        finish({
          client,
          candidate: {
            clientId: client.id,
            clientUrl: client.url,
            focused: client.focused ?? data.focused ?? false,
            visibilityState: client.visibilityState ?? data.visibilityState ?? "hidden",
            lastFocusedAt: data.lastFocusedAt,
            order,
          },
        });
      };

      pendingProbeWaiters.set(probeId, onReply);
      channel.port1.onmessage = (portEvent) => {
        onReply(portEvent.data);
      };
      channel.port1.start?.();

      timerId = setTimer(() => {
        finish(null);
      }, config.timeouts.probeTimeoutMs);

      try {
        client.postMessage(
          {
            protocolVersion: config.protocolVersion,
            requestId,
            type: LAUNCH_MESSAGE_TYPES.INSTANCE_PROBE,
            probeId,
          },
          [channel.port2],
        );
      } catch {
        finish(null);
      }
    });
  }

  async function discoverResponsiveClients(
    requestId: string,
    preferredClientId?: string,
  ): Promise<{
    readonly probed: readonly ProbedCandidate[];
    readonly selected: ProbedCandidate | null;
  }> {
    const allClients = await deps.clients.matchAll({
      type: "window",
      includeUncontrolled: true,
    });

    const eligibleClients = allClients.filter((client) =>
      isEligibleStandaloneClient(client, deps.origin, config)
    );

    const targetList = preferredClientId !== undefined
      ? eligibleClients.filter((client) => client.id === preferredClientId)
      : eligibleClients;

    if (targetList.length === 0) {
      return { probed: [], selected: null };
    }

    const probeResults = await Promise.all(
      targetList.map((client, index) => probeClient(client, requestId, index)),
    );
    const responsive = probeResults.filter(
      (entry): entry is ProbedCandidate => entry !== null,
    );
    if (responsive.length === 0) {
      return { probed: [], selected: null };
    }

    const selectedCandidate = config.selectTargetClient(
      responsive.map((entry) => entry.candidate),
    );
    if (selectedCandidate === null || selectedCandidate === undefined) {
      return { probed: responsive, selected: null };
    }

    const selected = responsive.find(
      (entry) => entry.candidate.clientId === selectedCandidate.clientId,
    ) ?? null;

    return { probed: responsive, selected };
  }

  async function focusTargetClient(
    client: LaunchServiceWorkerWindowClient,
    requestId: string,
    reply: { readonly send: (message: LaunchMessage) => void },
  ): Promise<void> {
    if (typeof client.focus !== "function") {
      reply.send({
        protocolVersion: config.protocolVersion,
        requestId,
        type: LAUNCH_MESSAGE_TYPES.FOCUS_FAILED,
        clientId: client.id,
        error: "WindowClient.focus is not supported",
      });
      return;
    }

    try {
      await client.focus();
      reply.send({
        protocolVersion: config.protocolVersion,
        requestId,
        type: LAUNCH_MESSAGE_TYPES.FOCUS_SUCCEEDED,
        clientId: client.id,
      });
    } catch (error) {
      reply.send({
        protocolVersion: config.protocolVersion,
        requestId,
        type: LAUNCH_MESSAGE_TYPES.FOCUS_FAILED,
        clientId: client.id,
        error: error instanceof Error ? error.message : "Failed to focus target window",
      });
    }
  }

  async function deliverUrlToClient(
    target: ProbedCandidate,
    message: { readonly requestId: string; readonly url: string; readonly sourceOrigin?: string },
    reply: { readonly send: (message: LaunchMessage) => void; readonly close: () => void },
  ): Promise<void> {
    const { requestId, url, sourceOrigin } = message;
    const channel = createChannel();

    const deliveryPromise = new Promise<void>((resolve) => {
      let settled = false;
      let timerId: ReturnType<typeof setTimeout> | undefined;

      const finish = () => {
        if (settled) {
          return;
        }
        settled = true;
        if (timerId !== undefined) {
          clearTimer(timerId);
          timerId = undefined;
        }
        pendingDeliveryWaiters.delete(requestId);
        channel.port1.onmessage = null;
        try {
          channel.port1.close();
        } catch {
          // 忽略端口关闭异常。
        }
        resolve();
      };

      const onTargetMessage = (data: unknown) => {
        if (isUrlAcceptedMessage(data, config.protocolVersion) && data.requestId === requestId) {
          reply.send({
            protocolVersion: config.protocolVersion,
            requestId,
            type: LAUNCH_MESSAGE_TYPES.URL_ACCEPTED,
            url: data.url,
            clientId: target.client.id,
          });
          return;
        }

        if (isUrlHandledMessage(data, config.protocolVersion) && data.requestId === requestId) {
          const pageTitle = data.payload?.pageTitle;
          reply.send({
            protocolVersion: config.protocolVersion,
            requestId,
            type: LAUNCH_MESSAGE_TYPES.URL_HANDLED,
            url: data.url,
            clientId: target.client.id,
            ...(pageTitle !== undefined ? { payload: { pageTitle } } : {}),
          });
          finish();
          return;
        }

        if (isUrlHandleFailedMessage(data, config.protocolVersion) && data.requestId === requestId) {
          reply.send({
            protocolVersion: config.protocolVersion,
            requestId,
            type: LAUNCH_MESSAGE_TYPES.URL_HANDLE_FAILED,
            url: data.url,
            error: data.error,
            code: data.code,
            clientId: target.client.id,
          });
          finish();
        }
      };

      pendingDeliveryWaiters.set(requestId, onTargetMessage);
      channel.port1.onmessage = (portEvent) => {
        onTargetMessage(portEvent.data);
      };
      channel.port1.start?.();

      timerId = setTimer(() => {
        reply.send({
          protocolVersion: config.protocolVersion,
          requestId,
          type: LAUNCH_MESSAGE_TYPES.REQUEST_FAILED,
          error: "Timed out waiting for standalone URL acknowledgement",
          code: "RESPONSE_TIMEOUT",
        });
        finish();
      }, config.timeouts.responseTimeoutMs);

      try {
        target.client.postMessage(
          {
            protocolVersion: config.protocolVersion,
            requestId,
            type: LAUNCH_MESSAGE_TYPES.OPEN_EXTERNAL_URL,
            url,
            sourceOrigin,
          },
          [channel.port2],
        );
      } catch (error) {
        reply.send({
          protocolVersion: config.protocolVersion,
          requestId,
          type: LAUNCH_MESSAGE_TYPES.REQUEST_FAILED,
          error: error instanceof Error ? error.message : "Failed to post URL to target window",
          code: "DELIVERY_POST_FAILED",
        });
        finish();
      }
    });

    // 尽早并行尝试聚焦目标窗口，不等待 URL_HANDLED 完成。
    const focusPromise = focusTargetClient(target.client, requestId, reply);
    await Promise.allSettled([deliveryPromise, focusPromise]);
    reply.close();
  }

  async function processDiscoverInstance(
    requestId: string,
    reply: { readonly send: (message: LaunchMessage) => void; readonly close: () => void },
  ): Promise<void> {
    try {
      const { probed, selected } = await discoverResponsiveClients(requestId);
      if (selected === null) {
        reply.send({
          protocolVersion: config.protocolVersion,
          requestId,
          type: LAUNCH_MESSAGE_TYPES.INSTANCE_NOT_FOUND,
          reason: "No responsive standalone instance",
        });
        return;
      }

      reply.send({
        protocolVersion: config.protocolVersion,
        requestId,
        type: LAUNCH_MESSAGE_TYPES.INSTANCE_FOUND,
        clientId: selected.candidate.clientId,
        clientUrl: selected.candidate.clientUrl,
        focused: selected.candidate.focused,
        visibilityState: selected.candidate.visibilityState,
        candidateCount: probed.length,
      });
    } catch (error) {
      reply.send({
        protocolVersion: config.protocolVersion,
        requestId,
        type: LAUNCH_MESSAGE_TYPES.REQUEST_FAILED,
        error: error instanceof Error ? error.message : "Discovery failed",
        code: "DISCOVERY_FAILED",
      });
    } finally {
      reply.close();
    }
  }

  async function processOpenExternalUrl(
    requestId: string,
    rawUrl: string,
    targetClientId: string | undefined,
    sourceOrigin: string | undefined,
    reply: { readonly send: (message: LaunchMessage) => void; readonly close: () => void },
  ): Promise<void> {
    const urlValidation = validateExternalUrl(rawUrl, {
      validateUrl: config.validateUrl,
    });
    if (!urlValidation.valid) {
      reply.send({
        protocolVersion: config.protocolVersion,
        requestId,
        type: LAUNCH_MESSAGE_TYPES.REQUEST_FAILED,
        error: urlValidation.reason,
        code: "INVALID_URL",
      });
      reply.close();
      return;
    }

    if (config.debug) {
      console.info("[LaunchSWRouter] Routing URL:", redactUrlForLog(urlValidation.url));
    }

    try {
      const { probed, selected } = await discoverResponsiveClients(requestId, targetClientId);
      if (selected === null) {
        reply.send({
          protocolVersion: config.protocolVersion,
          requestId,
          type: LAUNCH_MESSAGE_TYPES.INSTANCE_NOT_FOUND,
          reason: "No responsive standalone instance",
        });
        reply.close();
        return;
      }

      reply.send({
        protocolVersion: config.protocolVersion,
        requestId,
        type: LAUNCH_MESSAGE_TYPES.INSTANCE_FOUND,
        clientId: selected.candidate.clientId,
        clientUrl: selected.candidate.clientUrl,
        focused: selected.candidate.focused,
        visibilityState: selected.candidate.visibilityState,
        candidateCount: probed.length,
      });

      await deliverUrlToClient(
        selected,
        {
          requestId,
          url: urlValidation.url,
          sourceOrigin,
        },
        reply,
      );
    } catch (error) {
      reply.send({
        protocolVersion: config.protocolVersion,
        requestId,
        type: LAUNCH_MESSAGE_TYPES.REQUEST_FAILED,
        error: error instanceof Error ? error.message : "Failed to route external URL",
        code: "ROUTER_FAILED",
      });
      reply.close();
    }
  }

  async function processRetryFocus(
    requestId: string,
    targetClientId: string,
    reply: { readonly send: (message: LaunchMessage) => void; readonly close: () => void },
  ): Promise<void> {
    try {
      const allClients = await deps.clients.matchAll({
        type: "window",
        includeUncontrolled: true,
      });
      let target = allClients.find(
        (client) => client.id === targetClientId && isEligibleStandaloneClient(client, deps.origin, config),
      );
      if (target === undefined) {
        const directClient = await deps.clients.get(targetClientId);
        if (directClient !== undefined
          && isWindowClientLike(directClient)
          && isEligibleStandaloneClient(directClient, deps.origin, config)) {
          target = directClient;
        }
      }

      if (target === undefined) {
        reply.send({
          protocolVersion: config.protocolVersion,
          requestId,
          type: LAUNCH_MESSAGE_TYPES.FOCUS_FAILED,
          clientId: targetClientId,
          error: "Target standalone window is no longer available",
        });
        return;
      }

      await focusTargetClient(target, requestId, reply);
    } catch (error) {
      reply.send({
        protocolVersion: config.protocolVersion,
        requestId,
        type: LAUNCH_MESSAGE_TYPES.FOCUS_FAILED,
        clientId: targetClientId,
        error: error instanceof Error ? error.message : "Failed to retry focus",
      });
    } finally {
      reply.close();
    }
  }

  return {
    handleMessage(event: LaunchServiceWorkerMessageEvent): void {
      if (disposed) {
        return;
      }

      const data = event.data;

      // 先处理直接通过 SW 全局 message 事件回传的探活/投递回包。
      if (isInstanceReadyMessage(data, config.protocolVersion)) {
        pendingProbeWaiters.get(data.probeId)?.(data);
        return;
      }
      if (
        (isUrlAcceptedMessage(data, config.protocolVersion)
          || isUrlHandledMessage(data, config.protocolVersion)
          || isUrlHandleFailedMessage(data, config.protocolVersion))
        && pendingDeliveryWaiters.has(data.requestId)
      ) {
        pendingDeliveryWaiters.get(data.requestId)?.(data);
        return;
      }

      if (!isLaunchMessage(data, config.protocolVersion)) {
        return;
      }

      if (!isAllowedMessageOrigin(event, deps.origin, config)) {
        const reply = createReplySender(event);
        reply.send({
          protocolVersion: config.protocolVersion,
          requestId: data.requestId,
          type: LAUNCH_MESSAGE_TYPES.REQUEST_FAILED,
          error: "Untrusted message origin",
          code: "UNTRUSTED_ORIGIN",
        });
        reply.close();
        return;
      }

      if (isDiscoverInstanceMessage(data, config.protocolVersion)) {
        if (!tryClaimRequest(`discover:${data.requestId}`)) {
          return;
        }
        const reply = createReplySender(event);
        event.waitUntil(processDiscoverInstance(data.requestId, reply));
        return;
      }

      if (isOpenExternalUrlMessage(data, config.protocolVersion)) {
        if (!tryClaimRequest(`open:${data.requestId}`)) {
          return;
        }
        const reply = createReplySender(event);
        event.waitUntil(
          processOpenExternalUrl(
            data.requestId,
            data.url,
            data.targetClientId,
            data.sourceOrigin,
            reply,
          ),
        );
        return;
      }

      if (isRetryFocusMessage(data, config.protocolVersion)) {
        if (!tryClaimRequest(`retry-focus:${data.requestId}`)) {
          return;
        }
        const reply = createReplySender(event);
        event.waitUntil(processRetryFocus(data.requestId, data.targetClientId, reply));
      }
    },

    dispose(): void {
      disposed = true;
      recentRequests.clear();
      pendingProbeWaiters.clear();
      pendingDeliveryWaiters.clear();
    },
  };
}

/** 在 Service Worker 全局作用域挂载 Launch 路由器（与 PWA_* 消息完全隔离）。 */
export function attachLaunchServiceWorkerRouter(
  swGlobal: LaunchServiceWorkerScope,
  config?: Partial<Omit<LaunchRouterConfig, "timeouts">> & {
    readonly timeouts?: Partial<LaunchTimeoutsConfig>;
  },
): () => void {
  const router = createLaunchServiceWorkerRouter({
    clients: swGlobal.clients,
    origin: swGlobal.location.origin,
    config,
  });

  const listener = (event: LaunchServiceWorkerMessageEvent) => {
    router.handleMessage(event);
  };

  swGlobal.addEventListener("message", listener);

  return () => {
    swGlobal.removeEventListener?.("message", listener);
    router.dispose();
  };
}
