import {
  createDefaultIsStandaloneUrl,
  createStandaloneUrlReceiver,
  validateExternalUrl,
  type CreateStandaloneUrlReceiverOptions,
  type ExternalUrlHandler,
  type LaunchHandleUrlContext,
  type StandaloneUrlReceiver,
} from "@/shared/launch";

const MAX_PENDING_EXTERNAL_URLS = 64;

interface PendingExternalUrlEntry {
  readonly url: string;
  readonly context: LaunchHandleUrlContext;
  readonly resolve: () => void;
  readonly reject: (error: unknown) => void;
}

const registeredHandlers = new Set<ExternalUrlHandler>();
const pendingExternalUrls: PendingExternalUrlEntry[] = [];
let flushScheduled = false;
let isFlushingPendingUrls = false;

async function dispatchToRegisteredHandlers(
  url: string,
  context: LaunchHandleUrlContext,
): Promise<void> {
  for (const handler of [...registeredHandlers]) {
    await handler(url, context);
  }
}

async function flushPendingExternalUrls(): Promise<void> {
  if (isFlushingPendingUrls) {
    return;
  }

  isFlushingPendingUrls = true;
  try {
    while (pendingExternalUrls.length > 0 && registeredHandlers.size > 0) {
      const entry = pendingExternalUrls.shift()!;
      try {
        await dispatchToRegisteredHandlers(entry.url, entry.context);
        entry.resolve();
      } catch (error) {
        entry.reject(error);
      }
    }
  } finally {
    isFlushingPendingUrls = false;
    if (pendingExternalUrls.length > 0 && registeredHandlers.size > 0) {
      schedulePendingExternalUrlsFlush();
    }
  }
}

function schedulePendingExternalUrlsFlush(): void {
  if (flushScheduled || pendingExternalUrls.length === 0 || registeredHandlers.size === 0) {
    return;
  }

  flushScheduled = true;
  queueMicrotask(() => {
    flushScheduled = false;
    if (pendingExternalUrls.length > 0 && registeredHandlers.size > 0) {
      void flushPendingExternalUrls();
    }
  });
}

/** 本项目默认 Standalone 路由判定：同源、非 /launch、非 OAuth 回调且无 `?embed`。 */
export function isIndustrialPlannerStandaloneUrl(
  url: string | URL,
  expectedOrigin?: string,
): boolean {
  const matcher = createDefaultIsStandaloneUrl({
    expectedOrigin,
    launchPath: "/launch/",
  });
  return matcher(url);
}

/**
 * 注册外部 URL 处理回调；返回取消注册函数。
 * 若注册前已有待处理队列，通过微任务按 FIFO 顺序自动触发（兼容 React StrictMode 双挂载）。
 */
export function registerExternalUrlHandler(handler: ExternalUrlHandler): () => void {
  registeredHandlers.add(handler);
  schedulePendingExternalUrlsFlush();
  return () => {
    registeredHandlers.delete(handler);
  };
}

/**
 * 通用外部 URL 处理入口：校验 URL 并派发给已注册处理器；
 * 若处理器尚未注册（如冷启动初始化早期），先暂存于安全队列并在注册后按序触发。
 */
export async function handleExternalUrl(
  url: string,
  context: LaunchHandleUrlContext = { requestId: "direct" },
): Promise<void> {
  const validation = validateExternalUrl(url);
  if (!validation.valid) {
    throw new Error(`Invalid external URL: ${validation.reason}`);
  }

  // AI-REMOVED 2026-12-07:
  // Reason: 若在业务 handler 注册前收到冷启动/早期外部 URL，原直接遍历空集合会静默丢弃并误回报成功。
  // Trigger: 集成外部蓝图 URL 导入功能。
  // Evidence: 注册前调用 handleExternalUrl 应进入安全队列等待 registerExternalUrlHandler 后触发。
  // Replacement: 下方安全队列分支与已注册快路径
  // Risk: Low；已有 handler 且队列空闲时保持立即派发语义。
  // Human Review: Required
  //
  // Original code:
  // for (const handler of [...registeredHandlers]) {
  //   await handler(validation.url, context);
  // }
  if (registeredHandlers.size > 0 && pendingExternalUrls.length === 0 && !isFlushingPendingUrls) {
    await dispatchToRegisteredHandlers(validation.url, context);
    return;
  }

  if (pendingExternalUrls.length >= MAX_PENDING_EXTERNAL_URLS) {
    const overflowed = pendingExternalUrls.shift();
    overflowed?.reject(new Error("Pending external URL queue overflow"));
  }

  return new Promise<void>((resolve, reject) => {
    pendingExternalUrls.push({
      url: validation.url,
      context,
      resolve,
      reject,
    });
    if (registeredHandlers.size > 0) {
      schedulePendingExternalUrlsFlush();
    }
  });
}

export type AppStandaloneLaunchReceiverOptions = Omit<
  CreateStandaloneUrlReceiverOptions,
  "handleExternalUrl"
> & {
  readonly handleExternalUrl?: ExternalUrlHandler;
};

/** 创建供 WorkbenchApp 挂载的 Standalone Launch URL 接收器。 */
export function createAppStandaloneLaunchReceiver(
  options?: AppStandaloneLaunchReceiverOptions,
): StandaloneUrlReceiver {
  const effectiveHandler: ExternalUrlHandler = options?.handleExternalUrl
    ?? ((url, context) => handleExternalUrl(url, context));

  return createStandaloneUrlReceiver({
    ...options,
    handleExternalUrl: effectiveHandler,
  });
}
