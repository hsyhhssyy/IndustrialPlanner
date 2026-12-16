import { readFromLocalStorage, trySaveToLocalStorage } from "./browser-storage";

export type BrowserStoragePersistenceStatus = "unknown" | "protected" | "unprotected" | "unavailable";

const DECLINED_PREFERENCE_KEY = "industrial-planner.storage-persistence-declined";
let status: BrowserStoragePersistenceStatus = "unknown";
let pendingQuery: Promise<BrowserStoragePersistenceStatus> | null = null;
let pendingRequest: Promise<BrowserStoragePersistenceStatus> | null = null;
let automaticRequestUsed = false;
const listeners = new Set<() => void>();

export function getBrowserStoragePersistenceStatus(): BrowserStoragePersistenceStatus {
  return status;
}

export function subscribeToBrowserStoragePersistence(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function getBrowserStorageRequester(): StorageManager | undefined {
  try {
    const storage = globalThis.navigator?.storage;
    if (typeof storage?.persisted === "function" && typeof storage.persist === "function") return storage;
  } catch { /* 此环境不允许访问持久存储 API。 */ }
  return undefined;
}

export function canRequestBrowserStoragePersistence(): boolean {
  return getBrowserStorageRequester() !== undefined;
}

function publishStatus(next: BrowserStoragePersistenceStatus): BrowserStoragePersistenceStatus {
  if (status === next) return next;
  status = next;
  for (const listener of listeners) {
    try { listener(); } catch { /* 订阅方失败不应改变浏览器授权结果。 */ }
  }
  return next;
}

async function readBrowserStoragePersistence(): Promise<BrowserStoragePersistenceStatus> {
  try {
    const storage = globalThis.navigator?.storage;
    if (typeof storage?.persisted !== "function") return publishStatus("unavailable");

    const persisted = await storage.persisted();
    if (persisted === true) return publishStatus("protected");
    if (persisted === false && typeof storage.persist === "function") return publishStatus("unprotected");
  } catch { /* 浏览器无法确认授权状态。 */ }
  return publishStatus("unavailable");
}

function refreshBrowserStoragePersistence(): Promise<BrowserStoragePersistenceStatus> {
  pendingQuery ??= Promise.resolve().then(readBrowserStoragePersistence).finally(() => { pendingQuery = null; });
  return pendingQuery;
}

export function queryBrowserStoragePersistence(): Promise<BrowserStoragePersistenceStatus> {
  return pendingRequest ?? refreshBrowserStoragePersistence();
}

function readDeclinedPreference(): boolean {
  try {
    return readFromLocalStorage<boolean>(DECLINED_PREFERENCE_KEY) === true;
  } catch {
    // 拒绝偏好不可读取时，仍可通过浏览器检查和申请。
    return false;
  }
}

export function requestBrowserStoragePersistence(
  mode: "automatic" | "manual",
): Promise<BrowserStoragePersistenceStatus> {
  if (pendingRequest !== null) return pendingRequest;
  if (mode === "automatic" && automaticRequestUsed) return Promise.resolve(status);

  automaticRequestUsed = true;
  pendingRequest = (async () => {
    const current = await refreshBrowserStoragePersistence();
    if (current === "protected" || (mode === "automatic" && readDeclinedPreference())) return current;

    try {
      const storage = getBrowserStorageRequester();
      if (storage !== undefined) {
        const granted = await storage.persist();
        if (granted === true) return publishStatus("protected");
        if (granted === false) {
          trySaveToLocalStorage(DECLINED_PREFERENCE_KEY, true);
          return publishStatus("unprotected");
        }
      }
    } catch { /* 浏览器可能拒绝访问此 API。 */ }
    return publishStatus("unavailable");
  })().finally(() => { pendingRequest = null; });
  return pendingRequest;
}
