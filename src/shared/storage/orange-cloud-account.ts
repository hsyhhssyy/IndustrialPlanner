import { readFromLocalStorage, saveToLocalStorage } from "./browser-storage";
import { NETWORK_REGISTRY_SETTINGS_STORAGE_KEY, readNetworkRegistrySettings } from "./network-registry-settings";
import { EXPERIMENT_SETTINGS_KEY, ORANGE_CLOUD_MODE_KEY, readOrangeCloudSettings } from "./orange-cloud-settings";
import { requestSyncProvider } from "./sync-provider-activation";
import {
  hasExpiredOrangeCloudSession, readYituliuSession, refreshYituliuProfile,
  subscribeToYituliuSession, yituliuRequest, yituliuTargetKey,
} from "./yituliu-session";

const PREFERENCE_PREFIX = "v3-orange-cloud-sync:";
const accountListeners = new Set<() => void>();
const displayListeners = new Set<() => void>();

interface Account {
  readonly experimentalEnabled: boolean;
  readonly modeEnabled: boolean;
  readonly syncEnabled: boolean;
  readonly canSync: boolean;
  readonly accountKey: string | null;
  readonly sessionId: string | null;
  readonly name: string | null;
  readonly avatar: string | null;
  readonly registryBlocksSync: boolean;
}

interface Quota {
  readonly usedBytes: number;
  readonly limitBytes: number;
  readonly remainingBytes: number;
}

interface AccountDisplay {
  readonly quota: Quota | null;
  readonly quotaStatus: "idle" | "loading" | "ready" | "error";
  readonly notices: readonly { id: number; message: string }[];
  readonly expiredDialog: boolean;
}

let cachedAccount: Account | undefined;
let notifiedAccount: Account | undefined;
let detachStorage: (() => void) | undefined;
let noticeId = 0;
let quotaRequest = 0;
let validatingOnOpen: string | null = null;
let display: AccountDisplay = { quota: null, quotaStatus: "idle", notices: [], expiredDialog: false };

export function readOrangeCloudAccount(): Account {
  const { experimentalEnabled, modeEnabled } = readOrangeCloudSettings();
  const session = modeEnabled ? readYituliuSession() : null;
  const accountKey = yituliuTargetKey(session);
  const syncEnabled = accountKey !== null && readFromLocalStorage<boolean>(PREFERENCE_PREFIX + accountKey) !== false;
  const registryBlocksSync = modeEnabled && readNetworkRegistrySettings().enabled;
  const next = { experimentalEnabled, modeEnabled, syncEnabled, canSync: syncEnabled && !registryBlocksSync, accountKey,
    sessionId: accountKey ? session?.id ?? null : null, name: accountKey ? session?.name ?? null : null,
    avatar: accountKey ? session?.avatar ?? null : null, registryBlocksSync };
  if (cachedAccount && (Object.keys(next) as (keyof Account)[]).every(key => cachedAccount?.[key] === next[key])) {
    return cachedAccount;
  }
  cachedAccount = next;
  return next;
}

function updateDisplay(patch: Partial<AccountDisplay>): void {
  display = { ...display, ...patch };
  for (const listener of displayListeners) listener();
}

export function readOrangeCloudDisplay(): AccountDisplay { return display; }
export function subscribeToOrangeCloudDisplay(listener: () => void): () => void {
  displayListeners.add(listener);
  return () => { displayListeners.delete(listener); };
}

export function dismissOrangeCloudNotice(id: number): void {
  updateDisplay({ notices: display.notices.filter(notice => notice.id !== id) });
}

export function dismissOrangeCloudExpiryDialog(): void { updateDisplay({ expiredDialog: false }); }

export function reportOrangeCloudError(message: string): void {
  if (!readOrangeCloudAccount().modeEnabled || !message || display.notices.some(notice => notice.message === message)) return;
  updateDisplay({ notices: [...display.notices, { id: ++noticeId, message }] });
}

export function refreshOrangeCloudAccount(): void {
  const account = readOrangeCloudAccount();
  const previous = notifiedAccount;
  if (previous === account) return;
  notifiedAccount = account;
  if (previous?.sessionId !== account.sessionId || !account.modeEnabled) {
    ++quotaRequest;
    updateDisplay({ quota: null, quotaStatus: "idle", notices: [], expiredDialog: false });
  }
  if (account.modeEnabled && previous?.sessionId && !account.sessionId && hasExpiredOrangeCloudSession()) {
    if (validatingOnOpen === previous.sessionId) updateDisplay({ expiredDialog: true });
    else reportOrangeCloudError("酸橙云登录失效，请重新登录。");
  }
  if (account.modeEnabled && account.syncEnabled && account.registryBlocksSync && !previous?.registryBlocksSync) {
    reportOrangeCloudError("网络数据源已开启，酸橙云同步已被禁止。");
  }
  for (const listener of accountListeners) listener();
}

export function subscribeToOrangeCloudAccount(listener: () => void): () => void {
  accountListeners.add(listener);
  if (!detachStorage) {
    notifiedAccount = readOrangeCloudAccount();
    const detachSession = subscribeToYituliuSession(refreshOrangeCloudAccount);
    const storage = ({ key }: StorageEvent) => {
      if (key === null || key === ORANGE_CLOUD_MODE_KEY || key === EXPERIMENT_SETTINGS_KEY ||
        key === NETWORK_REGISTRY_SETTINGS_STORAGE_KEY || key.startsWith(PREFERENCE_PREFIX)) refreshOrangeCloudAccount();
    };
    globalThis.addEventListener?.("storage", storage);
    detachStorage = () => { detachSession(); globalThis.removeEventListener?.("storage", storage); };
  }
  return () => {
    accountListeners.delete(listener);
    if (!accountListeners.size) { detachStorage?.(); detachStorage = undefined; }
  };
}

export function setOrangeCloudModeEnabled(enabled: boolean): void {
  if (enabled && !requestSyncProvider("none")) throw new Error("无法保存网络同步设置。");
  saveToLocalStorage(ORANGE_CLOUD_MODE_KEY, enabled);
  refreshOrangeCloudAccount();
}

export function setOrangeCloudSyncEnabled(enabled: boolean): void {
  const { accountKey, registryBlocksSync } = readOrangeCloudAccount();
  if (!accountKey) throw new Error("请先登录酸橙云。");
  if (enabled && registryBlocksSync) throw new Error("网络数据源已开启，酸橙云同步已被禁止。");
  saveToLocalStorage(PREFERENCE_PREFIX + accountKey, enabled);
  refreshOrangeCloudAccount();
}

export function orangeCloudErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isQuota(value: unknown): value is Quota {
  if (!value || typeof value !== "object") return false;
  return (["usedBytes", "limitBytes", "remainingBytes"] as const).every(key => {
    const bytes = (value as Partial<Quota>)[key];
    return Number.isSafeInteger(bytes) && typeof bytes === "number" && bytes >= 0;
  });
}

async function queryQuota(afterSync: boolean): Promise<void> {
  const { sessionId } = readOrangeCloudAccount();
  if (!sessionId) return;
  const request = ++quotaRequest;
  updateDisplay({ quota: null, quotaStatus: "loading" });
  try {
    const quota = await yituliuRequest(sessionId, "/oauth2/config/quota", { cache: "no-store" });
    if (readOrangeCloudAccount().sessionId !== sessionId) return;
    if (!isQuota(quota)) throw new Error("酸橙云返回的配额数据无效。");
    if (request === quotaRequest) updateDisplay({ quota, quotaStatus: "ready" });
    if (afterSync && quota.usedBytes > 0 && (quota.limitBytes === 0 || quota.usedBytes / quota.limitBytes > 0.9)) {
      reportOrangeCloudError("酸橙云存储用量已超过 90%，请释放空间或申请提额。");
    }
  } catch (error) {
    if (readOrangeCloudAccount().sessionId !== sessionId) return;
    if (request === quotaRequest) updateDisplay({ quota: null, quotaStatus: "error" });
    reportOrangeCloudError("酸橙云用量查询失败：" + orangeCloudErrorMessage(error));
  }
}

export function refreshOrangeCloudQuota(): Promise<void> { return queryQuota(false); }
export function checkOrangeCloudQuotaAfterSync(): Promise<void> { return queryQuota(true); }

/** 首次打开页面检查历史会话，运行中恢复前台、恢复网络或令牌到期时也重新验证。 */
export function monitorOrangeCloudLogin(): () => void {
  let disposed = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let checking: string | null = null;
  let observed = readOrangeCloudAccount();
  const check = async (opening = false) => {
    const { modeEnabled, sessionId } = readOrangeCloudAccount();
    if (!modeEnabled) return;
    if (!sessionId) {
      if (opening && hasExpiredOrangeCloudSession()) updateDisplay({ expiredDialog: true });
      return;
    }
    if (checking === sessionId) return;
    checking = sessionId;
    if (opening) validatingOnOpen = sessionId;
    try {
      await refreshYituliuProfile(sessionId);
    } catch (error) {
      if (!disposed && readOrangeCloudAccount().sessionId === sessionId) {
        reportOrangeCloudError("酸橙云账号验证失败：" + orangeCloudErrorMessage(error));
      }
    } finally {
      if (checking === sessionId) checking = null;
      if (validatingOnOpen === sessionId) validatingOnOpen = null;
      if (!disposed && readOrangeCloudAccount().sessionId === sessionId) {
        clearTimeout(timer);
        const expires = readYituliuSession()?.expiresAt ?? Date.now();
        timer = setTimeout(() => { void check(); }, Math.min(2_147_483_647, Math.max(60_000, expires - Date.now())));
      }
    }
  };
  const detach = subscribeToOrangeCloudAccount(() => {
    const current = readOrangeCloudAccount();
    const changed = current.sessionId !== observed.sessionId || current.modeEnabled !== observed.modeEnabled;
    observed = current;
    if (changed) { clearTimeout(timer); void check(); }
  });
  const visible = () => { if (document.visibilityState === "visible") void check(); };
  const online = () => { void check(); };
  const offline = () => { if (readOrangeCloudAccount().sessionId) reportOrangeCloudError("网络连接已断开，暂时无法访问酸橙云。"); };
  document.addEventListener("visibilitychange", visible);
  globalThis.addEventListener("online", online);
  globalThis.addEventListener("offline", offline);
  // StrictMode 会同步清理首次挂载，延迟至本轮结束只验证仍活跃的页面。
  queueMicrotask(() => { if (!disposed) void check(true); });
  return () => {
    disposed = true;
    clearTimeout(timer);
    detach();
    document.removeEventListener("visibilitychange", visible);
    globalThis.removeEventListener("online", online);
    globalThis.removeEventListener("offline", offline);
  };
}
