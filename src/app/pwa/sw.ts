/// <reference lib="webworker" />

import {
  calculateTotalBytes as calculatePrecacheTotalBytes,
  createRuntimePrecacheCacheUrl,
  hashPrecacheEntries as hashManifestPrecacheEntries,
  isDeviceAnimationAssetUrl,
  isDeviceAudioAssetUrl,
  isPrecacheCompleteMarker,
  normalizePrecacheEntries,
  partitionPrecacheEntries,
  resolvePrecacheEntryByteSize,
  type PrecacheEntry as ManifestPrecacheEntry,
} from "./precache-manifest";
import { attachLaunchServiceWorkerRouter } from "../../shared/launch";

export {};

type PrecacheEntry = ManifestPrecacheEntry;

type PrecacheMetadata = {
  readonly entries: readonly PrecacheMetadataEntry[];
  readonly version: 1;
};

type PrecacheMetadataEntry = {
  readonly bytes: number;
  readonly cacheUrl: string;
  readonly revision: string | null;
  readonly sha256?: string;
  readonly url: string;
};

type ReusablePrecacheCache = {
  readonly cache: Cache;
  readonly cacheName: string;
  readonly metadata: ReadonlyMap<string, PrecacheMetadataEntry>;
};

type PrecacheInstallProgress = {
  completedBytes: number;
  completedFiles: number;
};

type PrecacheTaskKind = "animation" | "audio" | "core";

type AnimationDownloadTask = {
  readonly abortController: AbortController;
  readonly cacheName: string;
  readonly id: number;
  readonly promise: Promise<void>;
};

type OptionalPrecacheCompleteMarker = {
  readonly cacheName: string;
  readonly manifestHash: string;
  readonly totalBytes: number;
  readonly totalFiles: number;
  readonly version: 1;
};

type PwaClientMessage =
  | { readonly type: "PWA_AUDIO_CACHE_START" | "PWA_AUDIO_CACHE_CANCEL" }
  | { readonly type: "PWA_ANIMATION_CACHE_CANCEL" }
  | { readonly type: "PWA_ANIMATION_CACHE_START" }
  | { readonly type: "PWA_ANIMATION_CACHE_CHECK" }
  | { readonly type: "PWA_SKIP_WAITING" };

type PwaServiceWorkerMessage =
  | {
    readonly type: "PWA_PRECACHE_PROGRESS";
    readonly cacheName: string;
    readonly completedBytes: number;
    readonly completedFiles: number;
    readonly currentUrl: string;
    readonly task: PrecacheTaskKind;
    readonly totalBytes: number;
    readonly totalFiles: number;
  }
  | {
    readonly type: "PWA_PRECACHE_DONE";
    readonly cacheName: string;
    readonly task: PrecacheTaskKind;
    readonly totalBytes: number;
    readonly totalFiles: number;
  }
  | {
    readonly type: "PWA_PRECACHE_ERROR";
    readonly cacheName: string;
    readonly message: string;
    readonly task: PrecacheTaskKind;
  }
  | {
    readonly type: "PWA_ANIMATION_CACHE_CANCELLED" | "PWA_ANIMATION_CACHE_MISSING";
    readonly cacheName: string;
  }
  | {
    readonly type: "PWA_ANIMATION_CACHE_INVALIDATED" | "PWA_AUDIO_CACHE_INVALIDATED";
    readonly cacheName: string;
  }
  | {
    readonly type: "PWA_ACTIVATED";
    readonly cacheName: string;
  };

declare let self: ServiceWorkerGlobalScope & {
  readonly __WB_MANIFEST: readonly PrecacheEntry[];
};

const PRECACHE_DOWNLOAD_CONCURRENCY = 6;
const IS_ROUTER_ONLY_MODE = new URL(self.location.href).searchParams.get("mode") === "router";
const PRECACHE_METADATA_VERSION = 1;
const OPTIONAL_COMPLETE_MARKER_VERSION = 1;
const RAW_PRECACHE_ENTRIES = self.__WB_MANIFEST;
const PRECACHE_ENTRIES = normalizePrecacheEntries(RAW_PRECACHE_ENTRIES);
const {
  audioEntries: AUDIO_ENTRIES,
  animationEntries: ANIMATION_ENTRIES,
  coreEntries: CORE_ENTRIES,
} = partitionPrecacheEntries(PRECACHE_ENTRIES, self.registration.scope);
const CORE_MANIFEST_HASH = hashPrecacheEntries(CORE_ENTRIES);
const ANIMATION_MANIFEST_HASH = hashPrecacheEntries(ANIMATION_ENTRIES);
const CACHE_NAME = `industrial-planner-precache-${CORE_MANIFEST_HASH}`;
const ANIMATION_CACHE_NAME = `industrial-planner-animation-precache-${ANIMATION_MANIFEST_HASH}`;
const AUDIO_CACHE_PREFIX = "industrial-planner-audio-precache-";
const AUDIO_CACHE_NAME = `${AUDIO_CACHE_PREFIX}${hashPrecacheEntries(AUDIO_ENTRIES)}`;
let audioDownload: { abort: AbortController; promise: Promise<void> } | null = null;
const INDEX_CACHE_URL = createCacheUrl("index.html");
const PRECACHE_METADATA_CACHE_URL = createCacheUrl("__industrial_planner_precache_metadata__.json");
const ANIMATION_COMPLETE_MARKER_CACHE_URL = createCacheUrl("__industrial_planner_animation_complete__.json");
const AUDIO_COMPLETE_MARKER_CACHE_URL = createCacheUrl("__industrial_planner_audio_complete__.json");

let animationDownloadTask: AnimationDownloadTask | null = null;
let nextAnimationDownloadTaskId = 1;

self.addEventListener("install", (event) => {
  if (IS_ROUTER_ONLY_MODE) {
    event.waitUntil(self.skipWaiting());
    return;
  }
  event.waitUntil(installPrecache());
});

self.addEventListener("activate", (event) => {
  if (IS_ROUTER_ONLY_MODE) {
    return;
  }
  event.waitUntil(activatePrecache());
});

attachLaunchServiceWorkerRouter(self);

self.addEventListener("message", (event) => {
  if (IS_ROUTER_ONLY_MODE) {
    return;
  }
  const message = event.data as PwaClientMessage | undefined;
  if (message?.type === "PWA_AUDIO_CACHE_START") {
    event.waitUntil(startAudioPrecache());
    return;
  }
  if (message?.type === "PWA_AUDIO_CACHE_CANCEL") {
    audioDownload?.abort.abort();
    return;
  }

  if (message?.type === "PWA_SKIP_WAITING") {
    event.waitUntil(self.skipWaiting());
    return;
  }

  if (message?.type === "PWA_ANIMATION_CACHE_START") {
    event.waitUntil(startAnimationPrecache());
    return;
  }

  if (message?.type === "PWA_ANIMATION_CACHE_CHECK") {
    event.waitUntil((async () => {
      try {
        const cache = await caches.open(ANIMATION_CACHE_NAME);
        const complete = await isOptionalPrecacheComplete(cache, "animation", ANIMATION_ENTRIES);
        event.source?.postMessage(complete ? {
          type: "PWA_PRECACHE_DONE", task: "animation", cacheName: ANIMATION_CACHE_NAME,
          totalBytes: calculateTotalBytes(ANIMATION_ENTRIES), totalFiles: ANIMATION_ENTRIES.length,
        } : { type: "PWA_ANIMATION_CACHE_MISSING", cacheName: ANIMATION_CACHE_NAME });
      } catch (error) {
        event.source?.postMessage({ type: "PWA_PRECACHE_ERROR", task: "animation", cacheName: ANIMATION_CACHE_NAME,
          message: error instanceof Error ? error.message : "Animation cache check failed" });
      }
    })());
    return;
  }

  if (message?.type === "PWA_ANIMATION_CACHE_CANCEL") {
    cancelAnimationPrecache();
  }
});

self.addEventListener("fetch", (event) => {
  if (IS_ROUTER_ONLY_MODE) {
    return;
  }
  const request = event.request;

  if (request.method !== "GET") {
    return;
  }
  // 2026-09-28: 回滚后的发布验证必须直连网络，禁止用离线 HTML 证明旧代码仍是当前发布。
  if (request.headers.get("X-IndustrialPlanner-Network-Only") === "1") return;
  // Registry URL 的每次显式拉取应采用当前网络响应。
  if (request.cache === "no-store") return;

  const requestUrl = new URL(request.url);
  if (requestUrl.origin !== self.location.origin) {
    return;
  }

  // AI-GENERATED 2026-06-13:
  // V2 旧版部署在 /v2/ 子路径下，不参与 PWA 预缓存。
  // SW 对 /v2/ 路径完全放行，避免用 v3 预缓存响应 v2 请求。
  // AI-CORRECTION 2026-08-19: V2 已退出新发布产物；继续放行该路径，使服务器返回 410/404，避免 PWA 缓存把历史地址解析成当前版本。
  if (requestUrl.pathname.startsWith("/v2/") || requestUrl.pathname === "/v2") {
    return;
  }

  // AI-GENERATED 2026-06-13:
  // changelog 图片不进入 PWA 缓存，每次在线加载，确保版本更新后图片即时生效。
  // AI-REMOVED 2026-06-29:
  // Reason: 安装型离线包需要覆盖 changelog 图片，否则离线打开更新记录会缺图。
  // Trigger: 用户要求不做实时缓存，而是安装后真正离线可用。
  // Evidence: public/changelog 下存在图片资源；旧逻辑在 fetch 阶段直接放行网络，离线无法回退到预缓存。
  // Replacement: vite.config.ts 的 globPatterns 覆盖图片资源，resolvePrecachedResponse 统一 cache-first。
  // Risk: 离线包体积增加；通过哈希复用和并发下载降低更新成本。
  // Human Review: Required
  //
  // Original code:
  // if (/^\/changelog\/.*\.(png|jpe?g|webp|svg|gif)$/i.test(requestUrl.pathname)) {
  //   return;
  // }

  event.respondWith(resolvePrecachedResponse(request));
});

async function installPrecache(): Promise<void> {
  const cacheNamesBeforeInstall = await caches.keys();
  const cacheAlreadyExisted = cacheNamesBeforeInstall.includes(CACHE_NAME);
  const cache = await caches.open(CACHE_NAME);
  const totalFiles = CORE_ENTRIES.length;
  const totalBytes = calculateTotalBytes(CORE_ENTRIES);
  const cachedEntries: PrecacheEntry[] = [];
  const progress: PrecacheInstallProgress = {
    completedBytes: 0,
    completedFiles: 0,
  };

  try {
    const reusableCaches = await openReusablePrecacheCaches(cacheNamesBeforeInstall);
    const entriesToDownload: PrecacheEntry[] = [];

    for (const entry of CORE_ENTRIES) {
      const reusedBytes = await tryReusePrecachedEntry(entry, cache, reusableCaches, CACHE_NAME);

      if (reusedBytes === null) {
        entriesToDownload.push(entry);
        continue;
      }

      cachedEntries.push(entry);
      await reportPrecacheProgress("core", CACHE_NAME, entry, reusedBytes, progress, totalBytes, totalFiles);
    }

    await downloadPrecacheEntries(entriesToDownload, cache, async (entry, downloadedBytes) => {
      if (downloadedBytes !== null) {
        cachedEntries.push(entry);
      }

      await reportPrecacheProgress(
        "core",
        CACHE_NAME,
        entry,
        downloadedBytes ?? 0,
        progress,
        totalBytes,
        totalFiles,
      );
    });

    await writePrecacheMetadata(cache, cachedEntries);
    await broadcastMessage({
      type: "PWA_PRECACHE_DONE",
      cacheName: CACHE_NAME,
      task: "core",
      totalBytes,
      totalFiles,
    });
  } catch (error) {
    if (!cacheAlreadyExisted) {
      await caches.delete(CACHE_NAME);
    }

    await broadcastMessage({
      type: "PWA_PRECACHE_ERROR",
      cacheName: CACHE_NAME,
      message: error instanceof Error ? error.message : "Unknown precache error",
      task: "core",
    });
    throw error;
  }
}

async function startAnimationPrecache(): Promise<void> {
  const currentTask = animationDownloadTask;

  if (currentTask !== null && currentTask.cacheName === ANIMATION_CACHE_NAME
    && !currentTask.abortController.signal.aborted) {
    return currentTask.promise;
  }

  if (currentTask !== null) {
    currentTask.abortController.abort(new DOMException("Animation package changed", "AbortError"));
    await currentTask.promise;
  }

  const abortController = new AbortController();
  const taskId = nextAnimationDownloadTaskId;
  nextAnimationDownloadTaskId += 1;
  const promise = installAnimationPrecache(taskId, abortController.signal).finally(() => {
    if (animationDownloadTask?.id === taskId) {
      animationDownloadTask = null;
    }
  });

  animationDownloadTask = {
    abortController,
    cacheName: ANIMATION_CACHE_NAME,
    id: taskId,
    promise,
  };

  return promise;
}

async function startAudioPrecache(): Promise<void> {
  if (audioDownload) {
    if (!audioDownload.abort.signal.aborted) return audioDownload.promise;
    await audioDownload.promise;
  }
  const abort = new AbortController();
  const promise = (async () => {
    try {
      const cacheNames = await caches.keys();
      const cache = await caches.open(AUDIO_CACHE_NAME);
      await installOptionalPrecacheEntries("audio", AUDIO_ENTRIES, AUDIO_CACHE_NAME,
        AUDIO_CACHE_PREFIX, cache, cacheNames, abort.signal, () => abort.signal.throwIfAborted());
      abort.signal.throwIfAborted();
      await Promise.all(cacheNames.filter((name) => name.startsWith(AUDIO_CACHE_PREFIX) && name !== AUDIO_CACHE_NAME)
        .map((name) => caches.delete(name)));
      await broadcastMessage({ type: "PWA_PRECACHE_DONE", task: "audio", cacheName: AUDIO_CACHE_NAME,
        totalFiles: AUDIO_ENTRIES.length, totalBytes: calculateTotalBytes(AUDIO_ENTRIES) });
    } catch (error) {
      if (!abort.signal.aborted) await broadcastMessage({ type: "PWA_PRECACHE_ERROR", task: "audio",
        cacheName: AUDIO_CACHE_NAME, message: error instanceof Error ? error.message : "Audio download failed" });
    } finally {
      if (audioDownload?.abort === abort) audioDownload = null;
    }
  })();
  audioDownload = { abort, promise };
  return promise;
}

/** 可选资源共用校验和文件级续传；生命周期及完整包策略由各自调用方拥有。 */
async function installOptionalPrecacheEntries(
  task: "animation" | "audio", entries: readonly PrecacheEntry[], cacheName: string,
  cachePrefix: string, cache: Cache, existingCaches: readonly string[], signal: AbortSignal,
  assertActive: () => void,
): Promise<void> {
  if (await isOptionalPrecacheComplete(cache, task, entries)) {
    assertActive();
    return;
  }
  assertActive();
  await cache.delete(task === "animation" ? ANIMATION_COMPLETE_MARKER_CACHE_URL : AUDIO_COMPLETE_MARKER_CACHE_URL);
  const reusable = await openReusablePrecacheCaches(existingCaches, cachePrefix);
  const cached: PrecacheEntry[] = [];
  const missing: PrecacheEntry[] = [];
  const progress: PrecacheInstallProgress = { completedBytes: 0, completedFiles: 0 };
  const totalBytes = calculateTotalBytes(entries);
  for (const entry of entries) {
    assertActive();
    const bytes = await tryReusePrecachedEntry(entry, cache, reusable, cacheName);
    if (bytes === null) missing.push(entry);
    else {
      cached.push(entry);
      // AI-REMOVED 2026-10-09:
      // Reason: 缓存校验与复用不属于网络下载，不应逐文件触发下载进度。
      // Trigger: 刷新后完整动画和音频包仍弹出下载提示。
      // Evidence: 此分支只读取已缓存的文件；missing 才交给下载器。
      // Replacement: 下方仅在 missing 非空时广播复用起点；下载回调继续上报进度。
      // Risk: Low。Human Review: Required
      // Original code:
      // await reportPrecacheProgress(task, cacheName, entry, bytes, progress, totalBytes, entries.length);
      progress.completedFiles += 1;
      progress.completedBytes += bytes;
    }
  }
  assertActive();
  await writePrecacheMetadata(cache, cached);
  if (missing.length > 0) {
    await broadcastOptionalProgress(task, cacheName, progress, totalBytes, entries.length, "");
  }
  await downloadPrecacheEntries(missing, cache, async (entry, bytes) => {
    assertActive();
    if (bytes === null) throw new Error(`Required ${task} resource is unavailable: ${entry.url}`);
    cached.push(entry);
    await writePrecacheMetadata(cache, cached);
    await reportPrecacheProgress(task, cacheName, entry, bytes, progress, totalBytes, entries.length);
  }, signal);
  assertActive();
  if (cached.length !== entries.length) throw new Error(`Incomplete ${task} package`);
  await writePrecacheMetadata(cache, cached);
  await writeOptionalPrecacheCompleteMarker(cache, task, entries, cacheName);
}

/** 信任安装时成功校验的包；刷新只读标记、元数据和键，不重读/回写整包。 */
async function isOptionalPrecacheComplete(
  cache: Cache, task: "animation" | "audio", entries: readonly PrecacheEntry[],
): Promise<boolean> {
  if (!await hasOptionalPrecacheCompleteMarker(cache, task)) return false;
  const metadata = await readPrecacheMetadata(cache);
  const cachedUrls = new Set((await cache.keys()).map((request) => request.url));
  return entries.every((entry) => {
    const cacheUrl = createCacheUrl(entry.url);
    const metadataEntry = metadata.get(cacheUrl);
    return cachedUrls.has(cacheUrl) && metadataEntry !== undefined
      && isPrecacheMetadataEntryCompatible(entry, metadataEntry);
  });
}

function cancelAnimationPrecache(): void {
  animationDownloadTask?.abortController.abort(
    new DOMException("Animation download cancelled", "AbortError"),
  );
}

async function installAnimationPrecache(taskId: number, signal: AbortSignal): Promise<void> {
  const cacheNamesBeforeDownload = await caches.keys();
  const cache = await caches.open(ANIMATION_CACHE_NAME);
  const totalFiles = ANIMATION_ENTRIES.length;
  const totalBytes = calculateTotalBytes(ANIMATION_ENTRIES);
  // AI-REMOVED 2026-09-26: 已移至 installOptionalPrecacheEntries；原因及风险见下方记录。
  // const cachedEntries: PrecacheEntry[] = [];
  // AI-REMOVED 2026-10-09:
  // Reason: 完整包必须先静默检查；无条件清除完成标记和广播会制造重复下载提示。
  // Trigger: 每次刷新重新显示动画下载进度。
  // Evidence: 原代码在检查缓存前删除标记并广播 0% 下载进度。
  // Replacement: installOptionalPrecacheEntries 的完成检查、失效处理和缺失文件进度。
  // Risk: Low。Human Review: Required
  // Original code:
  // const progress: PrecacheInstallProgress = {
  //   completedBytes: 0,
  //   completedFiles: 0,
  // };
  //
  // await cache.delete(ANIMATION_COMPLETE_MARKER_CACHE_URL);
  // await broadcastAnimationProgress(progress, totalBytes, totalFiles, "");

  try {
  // AI-REMOVED 2026-09-26:
  // Reason: 动画和音频共用可续传、校验及进度下载流程。
  // Trigger: 独立可选音频离线包。
  // Evidence: 两种资源均使用同一 PrecacheEntry 与哈希验证。
  // Replacement: installOptionalPrecacheEntries。
  // Risk: 需回归动画取消、续传。
  // Human Review: Required
  // Original code:
  //     const reusableCaches = await openReusablePrecacheCaches(
  //       cacheNamesBeforeDownload,
  //       "industrial-planner-animation-precache-",
  //     );
  //     const entriesToDownload: PrecacheEntry[] = [];
  //
  //     for (const entry of ANIMATION_ENTRIES) {
  //       throwIfAnimationTaskInactive(taskId, signal);
  //       const reusedBytes = await tryReusePrecachedEntry(entry, cache, reusableCaches);
  //
  //       if (reusedBytes === null) {
  //         entriesToDownload.push(entry);
  //         continue;
  //       }
  //
  //       cachedEntries.push(entry);
  //       await reportPrecacheProgress(
  //         "animation",
  //         ANIMATION_CACHE_NAME,
  //         entry,
  //         reusedBytes,
  //         progress,
  //         totalBytes,
  //         totalFiles,
  //       );
  //     }
  //
  //     await writePrecacheMetadata(cache, cachedEntries);
  //     await downloadPrecacheEntries(entriesToDownload, cache, async (entry, downloadedBytes) => {
  //       throwIfAnimationTaskInactive(taskId, signal);
  //
  //       if (downloadedBytes === null) {
  //         throw new Error(`Required animation resource is unavailable: ${entry.url}`);
  //       }
  //
  //       cachedEntries.push(entry);
  //       await writePrecacheMetadata(cache, cachedEntries);
  //       await reportPrecacheProgress(
  //         "animation",
  //         ANIMATION_CACHE_NAME,
  //         entry,
  //         downloadedBytes,
  //         progress,
  //         totalBytes,
  //         totalFiles,
  //       );
  //     }, signal);
  //     throwIfAnimationTaskInactive(taskId, signal);
  //
  //     await writePrecacheMetadata(cache, cachedEntries);
  //
  //     if (cachedEntries.length !== ANIMATION_ENTRIES.length) {
  //       throw new Error(
  //         `Animation package is incomplete: expected ${ANIMATION_ENTRIES.length}, got ${cachedEntries.length}`,
  //       );
  //     }
  //
    await installOptionalPrecacheEntries("animation", ANIMATION_ENTRIES, ANIMATION_CACHE_NAME,
      "industrial-planner-animation-precache-", cache, cacheNamesBeforeDownload, signal,
      () => throwIfAnimationTaskInactive(taskId, signal));

    // AI-REMOVED 2026-10-09:
    // Reason: 动画和音频统一在共用安装器完成校验后写入标记。
    // Trigger: 修复可选资源包刷新恢复。Evidence: installOptionalPrecacheEntries 已写入标记。
    // Replacement: writeOptionalPrecacheCompleteMarker。Risk: Low。Human Review: Required
    // Original code:
    // await writeAnimationCompleteMarker(cache, totalBytes, totalFiles);
    await cleanupObsoleteAnimationCaches();
    await broadcastMessage({
      type: "PWA_PRECACHE_DONE",
      cacheName: ANIMATION_CACHE_NAME,
      task: "animation",
      totalBytes,
      totalFiles,
    });
  } catch (error) {
    if (signal.aborted || !isCurrentAnimationTask(taskId)) {
      await broadcastMessage({
        type: "PWA_ANIMATION_CACHE_CANCELLED",
        cacheName: ANIMATION_CACHE_NAME,
      });
      return;
    }

    await broadcastMessage({
      type: "PWA_PRECACHE_ERROR",
      cacheName: ANIMATION_CACHE_NAME,
      message: error instanceof Error ? error.message : "Unknown animation precache error",
      task: "animation",
    });
  }
}

function throwIfAnimationTaskInactive(taskId: number, signal: AbortSignal): void {
  if (signal.aborted || !isCurrentAnimationTask(taskId)) {
    throw signal.reason ?? new DOMException("Animation download is no longer active", "AbortError");
  }
}

function isCurrentAnimationTask(taskId: number): boolean {
  return animationDownloadTask?.id === taskId;
}

async function broadcastOptionalProgress(
  task: "animation" | "audio",
  cacheName: string,
  progress: PrecacheInstallProgress,
  totalBytes: number,
  totalFiles: number,
  currentUrl: string,
): Promise<void> {
  await broadcastMessage({
    type: "PWA_PRECACHE_PROGRESS",
    cacheName,
    completedBytes: progress.completedBytes,
    completedFiles: progress.completedFiles,
    currentUrl,
    task,
    totalBytes,
    totalFiles,
  });
}

async function writeOptionalPrecacheCompleteMarker(
  cache: Cache,
  task: "animation" | "audio",
  entries: readonly PrecacheEntry[],
  cacheName: string,
): Promise<void> {
  const marker: OptionalPrecacheCompleteMarker = {
    cacheName,
    manifestHash: hashPrecacheEntries(entries),
    totalBytes: calculateTotalBytes(entries),
    totalFiles: entries.length,
    version: OPTIONAL_COMPLETE_MARKER_VERSION,
  };

  await cache.put(
    task === "animation" ? ANIMATION_COMPLETE_MARKER_CACHE_URL : AUDIO_COMPLETE_MARKER_CACHE_URL,
    new Response(JSON.stringify(marker), {
      headers: {
        "content-type": "application/json; charset=utf-8",
      },
    }),
  );
}

async function cleanupObsoleteAnimationCaches(): Promise<void> {
  const cacheNames = await caches.keys();

  await Promise.all(
    cacheNames
      .filter((cacheName) =>
        cacheName.startsWith("industrial-planner-animation-precache-")
        && cacheName !== ANIMATION_CACHE_NAME
      )
      .map((cacheName) => caches.delete(cacheName)),
  );
}

async function openReusablePrecacheCaches(
  cacheNames: readonly string[],
  cacheNamePrefix = "industrial-planner-precache-",
): Promise<readonly ReusablePrecacheCache[]> {
  return Promise.all(
    cacheNames
      .filter((cacheName) => cacheName.startsWith(cacheNamePrefix))
      .map(async (cacheName) => {
        const cache = await caches.open(cacheName);

        return {
          cache,
          cacheName,
          metadata: await readPrecacheMetadata(cache),
        };
      }),
  );
}

async function tryReusePrecachedEntry(
  entry: PrecacheEntry,
  targetCache: Cache,
  reusableCaches: readonly ReusablePrecacheCache[],
  targetCacheName: string,
): Promise<number | null> {
  const cacheUrl = createCacheUrl(entry.url);

  for (const reusableCache of reusableCaches) {
    const metadataEntry = reusableCache.metadata.get(cacheUrl);

    if (metadataEntry !== undefined && !isPrecacheMetadataEntryCompatible(entry, metadataEntry)) {
      continue;
    }

    const cachedResponse = await reusableCache.cache.match(cacheUrl);
    if (cachedResponse === undefined || !cachedResponse.ok) {
      continue;
    }

    const verifiedBytes = await tryVerifyPrecacheResponse(entry, cachedResponse.clone());
    if (verifiedBytes === null) {
      continue;
    }

    // 同一包的文件已在目标缓存中；校验恢复时避免再写回相同内容。
    // caches.open 同一名称可能返回不同对象，需按缓存条目的实际归属判断。
    if (reusableCache.cacheName !== targetCacheName) {
      await targetCache.put(cacheUrl, cachedResponse);
    }
    return verifiedBytes;
  }

  return null;
}

async function downloadPrecacheEntries(
  entries: readonly PrecacheEntry[],
  cache: Cache,
  onEntryComplete: (entry: PrecacheEntry, completedBytes: number | null) => Promise<void>,
  parentSignal?: AbortSignal,
): Promise<void> {
  if (entries.length === 0) {
    return;
  }

  const abortController = new AbortController();
  const handleParentAbort = () => {
    abortController.abort(parentSignal?.reason);
  };

  if (parentSignal?.aborted === true) {
    abortController.abort(parentSignal.reason);
  } else {
    parentSignal?.addEventListener("abort", handleParentAbort, { once: true });
  }

  let nextEntryIndex = 0;
  let firstError: unknown = null;
  const workerCount = Math.min(PRECACHE_DOWNLOAD_CONCURRENCY, entries.length);

  const workers = Array.from({ length: workerCount }, async () => {
    while (!abortController.signal.aborted) {
      const entryIndex = nextEntryIndex;
      nextEntryIndex += 1;

      if (entryIndex >= entries.length) {
        return;
      }

      const entry = entries[entryIndex];
      if (entry === undefined) {
        return;
      }

      try {
        const downloadedBytes = await downloadAndCachePrecacheEntry(entry, cache, abortController.signal);
        await onEntryComplete(entry, downloadedBytes);
      } catch (error) {
        if (firstError === null) {
          firstError = error;
        }

        abortController.abort();
        return;
      }
    }
  });

  await Promise.allSettled(workers);
  parentSignal?.removeEventListener("abort", handleParentAbort);

  if (firstError !== null) {
    throw firstError;
  }

  if (abortController.signal.aborted) {
    throw abortController.signal.reason ?? new DOMException("Download aborted", "AbortError");
  }
}

async function downloadAndCachePrecacheEntry(
  entry: PrecacheEntry,
  cache: Cache,
  signal: AbortSignal,
): Promise<number | null> {
  const fetchUrl = createFetchUrl(entry);
  const response = await fetch(fetchUrl, {
    credentials: "same-origin",
    signal,
  });

  if (!response.ok) {
    if (response.status === 404 || response.status === 410) {
      return null;
    }

    throw new Error(`Failed to precache ${entry.url}: ${response.status}`);
  }

  const responseBytes = await verifyPrecacheResponse(entry, response.clone());

  if (signal.aborted) {
    throw signal.reason ?? new DOMException("Download aborted", "AbortError");
  }

  await cache.put(createCacheUrl(entry.url), response);

  return responseBytes;
}

async function reportPrecacheProgress(
  task: PrecacheTaskKind,
  cacheName: string,
  entry: PrecacheEntry,
  entryBytes: number,
  progress: PrecacheInstallProgress,
  totalBytes: number,
  totalFiles: number,
): Promise<void> {
  progress.completedFiles += 1;
  progress.completedBytes += entryBytes;
  await broadcastMessage({
    type: "PWA_PRECACHE_PROGRESS",
    cacheName,
    completedBytes: progress.completedBytes,
    completedFiles: progress.completedFiles,
    currentUrl: entry.url,
    task,
    totalBytes,
    totalFiles,
  });
}

async function tryVerifyPrecacheResponse(entry: PrecacheEntry, response: Response): Promise<number | null> {
  try {
    return await verifyPrecacheResponse(entry, response);
  } catch {
    return null;
  }
}

async function verifyPrecacheResponse(entry: PrecacheEntry, response: Response): Promise<number> {
  const expectedBytes = resolvePrecacheEntryByteSize(entry);
  const fallbackResponseSize = resolveResponseSize(entry, response);
  const responseBody = await response.arrayBuffer();
  const actualBytes = responseBody.byteLength;

  if (expectedBytes > 0 && actualBytes !== expectedBytes) {
    throw new Error(`Invalid precache size for ${entry.url}: expected ${expectedBytes}, got ${actualBytes}`);
  }

  if (typeof entry.sha256 === "string" && entry.sha256.length > 0) {
    const actualSha256 = await calculateSha256Hex(responseBody);

    if (actualSha256 !== entry.sha256) {
      throw new Error(`Invalid precache hash for ${entry.url}`);
    }
  }

  return expectedBytes > 0 ? expectedBytes : Math.max(fallbackResponseSize, actualBytes);
}

async function calculateSha256Hex(value: ArrayBuffer): Promise<string> {
  if (self.crypto?.subtle === undefined) {
    throw new Error("SHA-256 digest is not available in this browser");
  }

  const digest = await self.crypto.subtle.digest("SHA-256", value);

  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function writePrecacheMetadata(cache: Cache, entries: readonly PrecacheEntry[]): Promise<void> {
  const metadata: PrecacheMetadata = {
    entries: entries.map((entry) => ({
      bytes: resolvePrecacheEntryByteSize(entry),
      cacheUrl: createCacheUrl(entry.url),
      revision: entry.revision,
      sha256: entry.sha256,
      url: entry.url,
    })),
    version: PRECACHE_METADATA_VERSION,
  };

  await cache.put(
    PRECACHE_METADATA_CACHE_URL,
    new Response(JSON.stringify(metadata), {
      headers: {
        "content-type": "application/json; charset=utf-8",
      },
    }),
  );
}

async function readPrecacheMetadata(cache: Cache): Promise<ReadonlyMap<string, PrecacheMetadataEntry>> {
  const response = await cache.match(PRECACHE_METADATA_CACHE_URL);

  if (response === undefined) {
    return new Map();
  }

  try {
    return parsePrecacheMetadata(await response.json());
  } catch {
    return new Map();
  }
}

function parsePrecacheMetadata(value: unknown): ReadonlyMap<string, PrecacheMetadataEntry> {
  if (!isRecord(value) || value.version !== PRECACHE_METADATA_VERSION || !Array.isArray(value.entries)) {
    return new Map();
  }

  const metadataByCacheUrl = new Map<string, PrecacheMetadataEntry>();

  for (const rawEntry of value.entries) {
    const entry = parsePrecacheMetadataEntry(rawEntry);

    if (entry !== null) {
      metadataByCacheUrl.set(entry.cacheUrl, entry);
    }
  }

  return metadataByCacheUrl;
}

function parsePrecacheMetadataEntry(value: unknown): PrecacheMetadataEntry | null {
  if (!isRecord(value)
    || typeof value.bytes !== "number"
    || !Number.isFinite(value.bytes)
    || value.bytes < 0
    || typeof value.cacheUrl !== "string"
    || !(typeof value.revision === "string" || value.revision === null)
    || typeof value.url !== "string") {
    return null;
  }

  if (value.sha256 !== undefined && typeof value.sha256 !== "string") {
    return null;
  }

  return {
    bytes: value.bytes,
    cacheUrl: value.cacheUrl,
    revision: value.revision,
    sha256: value.sha256,
    url: value.url,
  };
}

function isPrecacheMetadataEntryCompatible(entry: PrecacheEntry, metadataEntry: PrecacheMetadataEntry): boolean {
  const expectedBytes = resolvePrecacheEntryByteSize(entry);

  if (metadataEntry.url !== entry.url) {
    return false;
  }

  if (expectedBytes > 0 && metadataEntry.bytes > 0 && metadataEntry.bytes !== expectedBytes) {
    return false;
  }

  if (
    typeof entry.sha256 === "string"
    && entry.sha256.length > 0
    && typeof metadataEntry.sha256 === "string"
    && metadataEntry.sha256.length > 0
  ) {
    return metadataEntry.sha256 === entry.sha256;
  }

  return entry.revision === metadataEntry.revision;
}

async function activatePrecache(): Promise<void> {
  const cacheNames = await caches.keys();

  await Promise.all(
    cacheNames
      .filter((cacheName) =>
        cacheName.startsWith("industrial-planner-precache-") && cacheName !== CACHE_NAME
      )
      .map((cacheName) => caches.delete(cacheName)),
  );
  await self.clients.claim();
  await broadcastMessage({
    type: "PWA_ACTIVATED",
    cacheName: CACHE_NAME,
  });
}

async function resolvePrecachedResponse(request: Request): Promise<Response> {
  const requestUrl = new URL(request.url);

  if (isDeviceAudioAssetUrl(requestUrl, self.registration.scope)) {
    const cache = await caches.open(AUDIO_CACHE_NAME);
    const cacheUrl = createRuntimePrecacheCacheUrl(requestUrl, self.registration.scope);
    const cached = await cache.match(cacheUrl);
    if (cached === undefined && AUDIO_ENTRIES.some((entry) => createCacheUrl(entry.url) === cacheUrl)
      && await hasOptionalPrecacheCompleteMarker(cache, "audio")) {
      await cache.delete(AUDIO_COMPLETE_MARKER_CACHE_URL);
      await broadcastMessage({ type: "PWA_AUDIO_CACHE_INVALIDATED", cacheName: AUDIO_CACHE_NAME });
    }
    return cached ?? fetch(request);
  }

  if (isDeviceAnimationAssetUrl(requestUrl, self.registration.scope)) {
    return resolveAnimationPrecachedResponse(request);
  }

  const cache = await caches.open(CACHE_NAME);
  const isNavigation = request.mode === "navigate";
  // AI-REMOVED 2026-12-07:
  // Reason: 多页独立 HTML 入口（如 blueprint-export.html、oauth/callback/、auth/callback/）导航请求若统一写入或回退到 INDEX_CACHE_URL，会在线覆盖主站 index.html 缓存并在离线时回退错页。
  // Trigger: ST3-RQ-019 新增独立导出页 blueprint-export.html 后独立代码审查发现导航缓存污染隐患。
  // Evidence: src/app/pwa/sw.ts L988-1015 原逻辑将全部 navigate 请求映射到 INDEX_CACHE_URL。
  // Replacement: 按独立多页入口自身标准化路径缓存与回退，仅主站 SPA 导航使用 INDEX_CACHE_URL。
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // const cacheUrl = isNavigation
  //   ? INDEX_CACHE_URL
  //   : createRuntimePrecacheCacheUrl(requestUrl, self.registration.scope);
  const runtimeCacheUrl = createRuntimePrecacheCacheUrl(requestUrl, self.registration.scope);
  const navigationCacheUrl = isNavigation
    ? resolveNavigationCacheUrl(runtimeCacheUrl)
    : runtimeCacheUrl;

  // AI-CORRECTION 2026-06-13:
  // 导航请求改用 network-first：先尝试网络获取最新 index.html，
  // 成功后更新缓存；网络失败时回退到缓存中的 index.html。
  // 旧逻辑为 cache-first，导致旧 SW 在 waiting 期间始终返回缓存中的
  // 旧 index.html → 旧 hash 的 assets 已在服务器上被替换 → 404 白屏。
  // AI-CORRECTION 2026-12-07: 多页独立 HTML 入口（如 blueprint-export.html、oauth/callback/index.html 等）各自独立缓存与回退，避免污染主站 index.html。
  if (isNavigation) {
    try {
      const networkResponse = await fetch(request);
      if (networkResponse.ok) {
        await cache.put(navigationCacheUrl, networkResponse.clone());
        return networkResponse;
      }
    } catch {
      // 网络不可用，回退到缓存（离线场景）
    }

    const cachedResponse = await cache.match(navigationCacheUrl);
    if (cachedResponse !== undefined) {
      return cachedResponse;
    }

    return fetch(request);
  }

  // 非导航请求（assets/ 等）保持 cache-first：文件名含内容 hash，
  // 缓存命中即直接返回，避免不必要网络请求并保证离线可用。
  const cachedResponse = await cache.match(navigationCacheUrl);

  if (cachedResponse !== undefined) {
    return cachedResponse;
  }

  return fetch(request);
}

function resolveNavigationCacheUrl(runtimeCacheUrl: string): string {
  const normalizedUrl = runtimeCacheUrl.endsWith("/")
    ? `${runtimeCacheUrl}index.html`
    : runtimeCacheUrl;
  if (
    normalizedUrl !== INDEX_CACHE_URL
    && CORE_ENTRIES.some((entry) => createCacheUrl(entry.url) === normalizedUrl)
  ) {
    return normalizedUrl;
  }
  if (normalizedUrl !== INDEX_CACHE_URL && normalizedUrl.toLowerCase().endsWith(".html")) {
    return normalizedUrl;
  }
  return INDEX_CACHE_URL;
}

async function resolveAnimationPrecachedResponse(request: Request): Promise<Response> {
  const cache = await caches.open(ANIMATION_CACHE_NAME);

  if (await hasOptionalPrecacheCompleteMarker(cache, "animation")) {
    const cacheUrl = createRuntimePrecacheCacheUrl(
      new URL(request.url),
      self.registration.scope,
    );
    const cachedResponse = await cache.match(cacheUrl);

    if (cachedResponse !== undefined) {
      return cachedResponse;
    }

    // 只有当前清单管理的资源缺失才使整包失效；其他路径继续按在线请求处理。
    if (ANIMATION_ENTRIES.some((entry) => createCacheUrl(entry.url) === cacheUrl)) {
      await cache.delete(ANIMATION_COMPLETE_MARKER_CACHE_URL);
      await broadcastMessage({
        type: "PWA_ANIMATION_CACHE_INVALIDATED",
        cacheName: ANIMATION_CACHE_NAME,
      });
    }
  }

  return fetch(request);
}

async function hasOptionalPrecacheCompleteMarker(cache: Cache, task: "animation" | "audio"): Promise<boolean> {
  const response = await cache.match(task === "animation" ? ANIMATION_COMPLETE_MARKER_CACHE_URL : AUDIO_COMPLETE_MARKER_CACHE_URL);

  if (response === undefined) {
    return false;
  }

  try {
    const value: unknown = await response.json();

    return isPrecacheCompleteMarker(value,
      task === "animation" ? ANIMATION_ENTRIES : AUDIO_ENTRIES,
      task === "animation" ? ANIMATION_CACHE_NAME : AUDIO_CACHE_NAME);
  } catch {
    return false;
  }
}

async function broadcastMessage(message: PwaServiceWorkerMessage): Promise<void> {
  const clients = await self.clients.matchAll({
    includeUncontrolled: true,
    type: "window",
  });

  for (const client of clients) {
    client.postMessage(message);
  }
}

function createFetchUrl(entry: PrecacheEntry): string {
  const url = new URL(entry.url, self.registration.scope);

  if (entry.revision !== null) {
    url.searchParams.set("__WB_REVISION__", entry.revision);
  }

  return url.href;
}

function createCacheUrl(path: string): string {
  const url = new URL(path, self.registration.scope);
  url.hash = "";

  return url.href;
}

function calculateTotalBytes(entries: readonly PrecacheEntry[]): number {
  return calculatePrecacheTotalBytes(entries);
}

function resolveResponseSize(entry: PrecacheEntry, response: Response): number {
  const expectedBytes = resolvePrecacheEntryByteSize(entry);
  if (expectedBytes > 0) {
    return expectedBytes;
  }

  const contentLength = response.headers.get("content-length");
  if (contentLength === null) {
    return 0;
  }

  const parsed = Number(contentLength);

  return Number.isFinite(parsed) ? parsed : 0;
}

function hashPrecacheEntries(entries: readonly PrecacheEntry[]): string {
  return hashManifestPrecacheEntries(entries);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
