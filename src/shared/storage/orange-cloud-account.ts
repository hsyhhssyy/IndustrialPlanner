import { readFromLocalStorage, saveToLocalStorage } from "./browser-storage";
import { NETWORK_REGISTRY_SETTINGS_STORAGE_KEY, readNetworkRegistrySettings } from "./network-registry-settings";
import { EXPERIMENT_SETTINGS_KEY, ORANGE_CLOUD_MODE_KEY, readOrangeCloudSettings } from "./orange-cloud-settings";
import { readPublishedOrangeCloudIndex, type OrangeCloudView } from "./orange-cloud-data";
import { estimateOrangeCloudUsage, type OrangeCloudUsage } from "./orange-cloud-usage";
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
  readonly usage: OrangeCloudUsage | null;
  readonly usageStatus: "idle" | "loading" | "ready" | "error";
  readonly quotaStatus: "idle" | "loading" | "ready" | "error";
  readonly notices: readonly { id: number; message: string }[];
  readonly expiredDialog: boolean;
}

let cachedAccount: Account | undefined;
let notifiedAccount: Account | undefined;
let detachStorage: (() => void) | undefined;
let noticeId = 0;
let quotaRequest = 0;
interface UsageRead {
  readonly accountKey: string;
  readonly sessionId: string;
  index: OrangeCloudView | null;
  status: AccountDisplay["usageStatus"];
  running: boolean;
  refreshAgain: boolean;
  quotaFlight?: Promise<void>;
  quotaTail?: Promise<void>;
  quotaTailAfterSync?: boolean;
}
let usageRead: UsageRead | null = null;
let usageObservers = 0;
let pendingQuotaWarning: { accountKey: string; sessionId: string } | null = null;
let validatingOnOpen: string | null = null;
let display: AccountDisplay = { quota: null, quotaStatus: "idle", usage: null, usageStatus: "idle", notices: [], expiredDialog: false };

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
  if (previous?.sessionId !== account.sessionId || previous?.accountKey !== account.accountKey || !account.modeEnabled) {
    ++quotaRequest;
    usageRead = null;
    pendingQuotaWarning = null;
    updateDisplay({ quota: null, quotaStatus: "idle", usage: null, usageStatus: "idle", notices: [], expiredDialog: false });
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

async function refreshUsageIndex(read: UsageRead): Promise<void> {
  if (read.running) {
    read.refreshAgain = true;
    return;
  }
  const active = () => {
    const account = readOrangeCloudAccount();
    return usageRead === read && account.sessionId === read.sessionId && account.accountKey === read.accountKey;
  };
  read.running = true;
  try {
    do {
      read.refreshAgain = false;
      if (read.index !== null) {
        read.status = "loading";
        if (display.quotaStatus !== "error") updateDisplay({ usageStatus: "loading" });
      }
      try {
        const index = await readPublishedOrangeCloudIndex();
        if (!active()) return;
        if (index.sessionId !== read.sessionId || index.accountKey !== read.accountKey) throw new Error("酸橙云明细会话已切换。");
        read.index = index;
        read.status = "ready";
      } catch {
        if (!active()) return;
        read.index = null;
        read.status = "error";
      }
      if (display.quotaStatus !== "error") {
        updateDisplay({ usageStatus: read.status, usage: display.quota ? estimateOrangeCloudUsage(read.index, display.quota) : null });
      }
    } while (read.refreshAgain && active());
  } finally {
    read.running = false;
  }
}

async function queryQuota(afterSync: boolean, opening = false): Promise<void> {
  const { sessionId, accountKey } = readOrangeCloudAccount();
  if (!sessionId || !accountKey) return;
  const sameRead = usageRead?.accountKey === accountKey && usageRead.sessionId === sessionId;
  const newRead = opening || (!afterSync && (!sameRead || !usageObservers));
  if (newRead) {
    usageRead = { accountKey, sessionId, index: null, status: "loading", running: false, refreshAgain: false };
  } else if (!sameRead || !usageObservers) {
    usageRead = null;
  }
  const read = usageRead;
  if (afterSync) pendingQuotaWarning = { accountKey, sessionId };
  if (newRead || !sameRead || !display.quota) {
    updateDisplay({ quota: null, quotaStatus: "loading", usage: null, usageStatus: read?.status ?? "idle" });
  }
  if (read?.quotaFlight) {
    // 清单延迟或不可用时，配额响应仍能更新显示并完成同步后的告警检查。
    void refreshUsageIndex(read);
    read.quotaTailAfterSync ||= afterSync;
    if (!read.quotaTail) {
      const generation = quotaRequest;
      read.quotaTail = read.quotaFlight.then(() => {
        read.quotaTail = undefined;
        const warnAfterSync = read.quotaTailAfterSync === true;
        read.quotaTailAfterSync = false;
        if (generation !== quotaRequest) return;
        const account = readOrangeCloudAccount();
        if (account.sessionId !== sessionId || account.accountKey !== accountKey) return;
        return startQuotaRequest(sessionId, accountKey, read === usageRead ? read : null, warnAfterSync);
      });
    }
    return read.quotaTail;
  }
  const pending = startQuotaRequest(sessionId, accountKey, read, afterSync);
  if (read) void refreshUsageIndex(read);
  return pending;
}

function startQuotaRequest(sessionId: string, accountKey: string, read: UsageRead | null, afterSync: boolean): Promise<void> {
  const request = ++quotaRequest;
  if (afterSync) pendingQuotaWarning = { accountKey, sessionId };
  const pending: Promise<void> = receiveQuota().finally(() => {
    if (read?.quotaFlight === pending) read.quotaFlight = undefined;
  });
  if (read) read.quotaFlight = pending;
  return pending;

  async function receiveQuota(): Promise<void> {
    const active = () => {
      const account = readOrangeCloudAccount();
      return request === quotaRequest && account.sessionId === sessionId && account.accountKey === accountKey;
    };
    try {
      const quota = await yituliuRequest(sessionId, "/oauth2/config/quota", { cache: "no-store" });
      if (!active()) return;
      if (!isQuota(quota)) throw new Error("酸橙云返回的配额数据无效。");
      const current = read === usageRead ? read : null;
      updateDisplay({ quota, quotaStatus: "ready", usage: estimateOrangeCloudUsage(current?.index ?? null, quota),
        usageStatus: current?.status ?? "idle" });
      const needsQuotaWarning = pendingQuotaWarning?.accountKey === accountKey && pendingQuotaWarning.sessionId === sessionId;
      if (needsQuotaWarning && 10n * BigInt(quota.usedBytes) > 9n * BigInt(quota.limitBytes)) {
        reportOrangeCloudError("酸橙云存储用量已超过 90%，请释放空间或申请提额。");
      }
      pendingQuotaWarning = null;
    } catch (error) {
      if (!active()) return;
      pendingQuotaWarning = null;
      updateDisplay({ quota: null, quotaStatus: "error", usage: null, usageStatus: "idle" });
      reportOrangeCloudError("酸橙云用量查询失败：" + orangeCloudErrorMessage(error));
    }
  }
}

export function refreshOrangeCloudQuota(): Promise<void> { return queryQuota(false); }
/** 气泡打开时重新读取账号，关闭后后台同步只刷新服务端配额。 */
export function observeOrangeCloudUsage(): () => void {
  usageObservers++;
  void queryQuota(false, true);
  return () => {
    if (--usageObservers === 0) usageRead = null;
  };
}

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
