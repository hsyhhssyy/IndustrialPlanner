// @vitest-environment jsdom
import { Blob as NodeBlob } from "node:buffer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  checkOrangeCloudQuotaAfterSync, dismissOrangeCloudExpiryDialog, monitorOrangeCloudLogin, observeOrangeCloudUsage, readOrangeCloudAccount,
  readOrangeCloudDisplay, refreshOrangeCloudAccount, refreshOrangeCloudQuota, setOrangeCloudModeEnabled,
  setOrangeCloudSyncEnabled, subscribeToOrangeCloudAccount,
} from "@/shared/storage/orange-cloud-account";
import { bindOrangeCloudIndexReader, type OrangeCloudView, listOrangeCloudPending, orangeCloudAssetKey, readOrangeCloudView, retryOrangeCloudChanges, writeOrangeCloudChanges } from "@/shared/storage/orange-cloud-data";
import { EXPERIMENT_SETTINGS_KEY, ORANGE_CLOUD_MODE_KEY } from "@/shared/storage/orange-cloud-settings";
import { requestSyncProvider, readSelectedSyncProvider } from "@/shared/storage/sync-provider-activation";
import { logoutYituliu, YituliuApiError } from "@/shared/storage/yituliu-session";
import { compressSnapshot } from "@/sync/clients/yituliu/codec";
import { installOrangeCloudData } from "@/sync/clients/yituliu/install-orange-cloud";
import { createFakeIdbKeyRangeFactory, createFakeIndexedDbFactory } from "./fake-indexed-db";
import { createFakeOrangeCloudServer, identityKey, manifestIdentity } from "./fake-orange-cloud-server";

function session(uid: string, id: string) {
  localStorage.setItem("v3-yituliu-session", JSON.stringify({
    id, uid, name: uid, avatar: "https://example.com/" + uid, accessToken: "fixture",
    refreshToken: null, expiresAt: Date.now() + 600_000,
  }));
  refreshOrangeCloudAccount();
}
function master(enabled: boolean) {
  localStorage.setItem(EXPERIMENT_SETTINGS_KEY, JSON.stringify({ values: { "other-experimental-features": enabled } }));
  refreshOrangeCloudAccount();
}
function response(data: unknown, code = 200) { return new Response(JSON.stringify({ code, data })); }
function quota(usedBytes: number) { return response({ usedBytes, limitBytes: 1000, remainingBytes: 1000 - usedBytes }); }
let cleanup: (() => void)[] = [];
beforeEach(() => {
  vi.stubGlobal("location", new URL("https://endfield.hsyhhssyy.net/"));
  localStorage.clear();
  refreshOrangeCloudAccount();
  cleanup = [subscribeToOrangeCloudAccount(() => {})];
  master(true);
});
afterEach(() => {
  cleanup.reverse().forEach(dispose => dispose());
  localStorage.clear();
  refreshOrangeCloudAccount();
  vi.unstubAllGlobals();
});

describe("酸橙云模式与账号偏好", () => {
  it("首次进入由独立实验选项控制，强制其他提供方为无", () => {
    expect(readOrangeCloudAccount().modeEnabled).toBe(false);
    expect(requestSyncProvider("webdav")).toBe(true);
    setOrangeCloudModeEnabled(true);
    expect(readSelectedSyncProvider()).toBe("none");
    expect(requestSyncProvider("cloudflare")).toBe(false);
    expect(readOrangeCloudAccount()).toMatchObject({ modeEnabled: true, canSync: false, sessionId: null });
    master(false);
    expect(readOrangeCloudAccount().modeEnabled).toBe(false);
    expect(localStorage.getItem(ORANGE_CLOUD_MODE_KEY)).toBe("true");
  });

  it("首次授权启用同步，同账号主动登出或换号后均恢复自己的开关", async () => {
    setOrangeCloudModeEnabled(true);
    session("A", "a1");
    expect(readOrangeCloudAccount().canSync).toBe(true);
    setOrangeCloudSyncEnabled(false);
    vi.stubGlobal("fetch", vi.fn(async () => response(null)));
    await logoutYituliu();
    expect(readOrangeCloudAccount()).toMatchObject({ canSync: false, name: null, avatar: null });
    session("B", "b");
    expect(readOrangeCloudAccount().canSync).toBe(true);
    session("A", "a2");
    expect(readOrangeCloudAccount()).toMatchObject({ name: "A", syncEnabled: false, canSync: false });
  });

  it("运行时网络数据源强制禁止同步，显示原因并保留有效会话和账号偏好", () => {
    setOrangeCloudModeEnabled(true);
    session("A", "a1");
    localStorage.setItem("v3-network-registry-settings", JSON.stringify({ enabled: true, url: "https://example.com" }));
    refreshOrangeCloudAccount();
    expect(readOrangeCloudAccount()).toMatchObject({ canSync: false, syncEnabled: true, name: "A" });
    expect(readOrangeCloudDisplay().notices.some(item => item.message.includes("禁止"))).toBe(true);
  });
});

describe("酸橙云账户共享容量", () => {
  it("每轮重新查配额，仅当实际用量严格超过 90% 时提示", async () => {
    setOrangeCloudModeEnabled(true);
    session("A", "a1");
    const fetch = vi.fn().mockResolvedValueOnce(quota(900)).mockResolvedValueOnce(quota(901));
    vi.stubGlobal("fetch", fetch);
    await checkOrangeCloudQuotaAfterSync();
    expect(readOrangeCloudDisplay()).toMatchObject({ quota: { usedBytes: 900 }, notices: [] });
    await checkOrangeCloudQuotaAfterSync();
    expect(readOrangeCloudDisplay().quota?.usedBytes).toBe(901);
    expect(readOrangeCloudDisplay().notices.some(item => item.message.includes("90%"))).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("停用同步仍可查用量，查询失败清除旧结果并提示原因", async () => {
    setOrangeCloudModeEnabled(true);
    session("A", "a1");
    setOrangeCloudSyncEnabled(false);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(quota(120)).mockRejectedValueOnce(new Error("offline")));
    await refreshOrangeCloudQuota();
    expect(readOrangeCloudDisplay().quota?.usedBytes).toBe(120);
    await refreshOrangeCloudQuota();
    expect(readOrangeCloudDisplay()).toMatchObject({ quota: null, quotaStatus: "error" });
    expect(readOrangeCloudDisplay().notices.some(item => item.message.includes("offline"))).toBe(true);
    expect(readOrangeCloudAccount()).toMatchObject({ sessionId: "a1", syncEnabled: false });
  });

  it.each(["查询失败", "用量恰好 90%"] as const)("HTTP 200 的 10004 写入失败在配额%s时仍会提示并可重试", async quotaResult => {
    setOrangeCloudModeEnabled(true);
    session("A", "a1");
    vi.stubGlobal("Blob", NodeBlob);
    vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());
    vi.stubGlobal("IDBKeyRange", createFakeIdbKeyRangeFactory());
    const operation = {
      id: "quota-limited-create",
      changes: [{ collection: "blueprints" as const, assetId: "new-blueprint", expectedRevision: null, value: { name: "待上传" } }],
    };
    const cloud = createFakeOrangeCloudServer();
    cloud.controls.exceeded = true;
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      const { pathname, search } = new URL(url);
      if (pathname === "/oauth2/config/quota") {
        if (quotaResult === "查询失败") throw new Error("配额网络断开");
        return quota(900);
      }
      try {
        return response(await cloud.request("A", pathname + search, init));
      } catch (error) {
        if (error instanceof YituliuApiError && error.code === 10004) return response(null, 10004);
        throw error;
      }
    });
    vi.stubGlobal("fetch", fetch);
    cleanup.push(installOrangeCloudData());

    await expect(writeOrangeCloudChanges(operation)).rejects.toMatchObject({ status: 200, code: 10004 });
    const insufficientSpace = "酸橙云账号共享存储空间不足，请释放空间或申请提额。";
    expect(readOrangeCloudDisplay().notices.map(item => item.message)).toContain(insufficientSpace);
    await vi.waitFor(() => {
      const expected = quotaResult === "查询失败"
        ? { quotaStatus: "error", quota: null }
        : { quotaStatus: "ready", quota: { usedBytes: 900, limitBytes: 1000, remainingBytes: 100 } };
      expect(readOrangeCloudDisplay()).toMatchObject(expected);
    });
    const notices = readOrangeCloudDisplay().notices.map(item => item.message);
    expect(notices).toEqual(quotaResult === "查询失败"
      ? [insufficientSpace, "酸橙云用量查询失败：配额网络断开"]
      : [insufficientSpace]);
    expect(readOrangeCloudAccount()).toMatchObject({
      sessionId: "a1", avatar: "https://example.com/A", canSync: true, syncEnabled: true,
    });
    expect(await listOrangeCloudPending()).toMatchObject([operation]);

    cloud.controls.exceeded = false;
    await retryOrangeCloudChanges();
    expect(await listOrangeCloudPending()).toEqual([]);
    const [change] = operation.changes;
    const key = orangeCloudAssetKey(change!.collection, change!.assetId);
    const read = await readOrangeCloudView({ items: [change!] });
    expect(read.assets[key]?.value).toEqual(change!.value);
    const saves = cloud.events.filter(event => event.command === "save");
    expect(saves.map(event => event.identity.name)).toEqual([
      expect.stringMatching(/^[a-f0-9]{32}$/u), expect.stringMatching(/^[a-f0-9]{32}$/u), manifestIdentity.name,
    ]);
  });

  it("停用同步时打开或重开用量只查询账号配额和新格式清单", async () => {
    setOrangeCloudModeEnabled(true);
    session("A", "a1");
    setOrangeCloudSyncEnabled(false);
    vi.stubGlobal("Blob", NodeBlob);
    const cloud = createFakeOrangeCloudServer();
    const manifest = await compressSnapshot({format:2, revision:1, assets: {
      [orangeCloudAssetKey("world-documents", "base")]: {
        collection: "world-documents", assetId: "base", body: {id: 3, name: "a".repeat(32)}, bodyBytes: 200,
        revision: 1, committedAt: "2026-12-04T00:00:00Z", deletedAt: null, contentHash: "fixture",
      },
    }});
    cloud.rows.set(identityKey("A", manifestIdentity), {...manifestIdentity, id:1, hash:"f".repeat(64), config:manifest});
    let usedBytes = 700;
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      const {pathname, search} = new URL(url);
      if (pathname === "/oauth2/config/quota") return quota(usedBytes);
      return response(await cloud.request("A", pathname + search, init));
    });
    vi.stubGlobal("fetch", fetch);
    cleanup.push(installOrangeCloudData());
    const close = observeOrangeCloudUsage();
    try {
      await vi.waitFor(() => expect(readOrangeCloudDisplay()).toMatchObject({usageStatus:"ready", quota:{usedBytes:700}}));
      const first = readOrangeCloudDisplay().usage!;
      expect(first.bases).toBeGreaterThan(200);
      expect(first.unknown + first.bases).toBe(700);
      expect(first.available).toBe(300);
      expect(fetch.mock.calls.map(([url]) => new URL(url).pathname).sort()).toEqual(["/oauth2/config/list", "/oauth2/config/quota"]);
      expect(cloud.events).toEqual([{command:"list", owner:"A", identity:manifestIdentity}]);
    } finally { close(); }

    usedBytes = 850;
    fetch.mockClear();
    const closeAgain = observeOrangeCloudUsage();
    try {
      await vi.waitFor(() => expect(readOrangeCloudDisplay()).toMatchObject({usageStatus:"ready", quota:{usedBytes:850}, usage:{available:150}}));
      expect(fetch).toHaveBeenCalledTimes(2);
      expect(cloud.events).toHaveLength(2);
      expect(readOrangeCloudAccount().canSync).toBe(false);
    } finally { closeAgain(); }
  });

  it("配额先到时显示实际总量和临时未知，明细失败不清掉配额", async () => {
    setOrangeCloudModeEnabled(true);
    session("A", "a1");
    let reject!: (error: Error) => void;
    const index = new Promise<OrangeCloudView>((_resolve, fail) => { reject = fail; });
    cleanup.push(bindOrangeCloudIndexReader(() => index));
    vi.stubGlobal("fetch", vi.fn(async () => quota(370)));
    await refreshOrangeCloudQuota();
    expect(readOrangeCloudDisplay()).toMatchObject({quotaStatus:"ready", usageStatus:"loading",
      quota:{usedBytes:370}, usage:{unknown:370, available:630}});
    reject(new Error("明细断网"));
    await vi.waitFor(() => expect(readOrangeCloudDisplay()).toMatchObject({quotaStatus:"ready", usageStatus:"error",
      quota:{usedBytes:370}, usage:{unknown:370, available:630}}));

    vi.stubGlobal("fetch", vi.fn(async () => {throw new Error("配额断网");}));
    await refreshOrangeCloudQuota();
    expect(readOrangeCloudDisplay()).toMatchObject({quotaStatus:"error", quota:null, usage:null});
    expect(readOrangeCloudAccount().sessionId).toBe("a1");
  });

  it("换号后丢弃 A 的迟到清单和配额，B 只显示自身最近结果", async () => {
    setOrangeCloudModeEnabled(true);
    session("A", "a1");
    const accountA = readOrangeCloudAccount().accountKey!;
    let finishIndex!: (view: OrangeCloudView) => void;
    let finishQuota!: (result: Response) => void;
    const indexA = new Promise<OrangeCloudView>(resolve => { finishIndex = resolve; });
    const quotaA = new Promise<Response>(resolve => { finishQuota = resolve; });
    cleanup.push(bindOrangeCloudIndexReader(async () => {
      const {accountKey, sessionId} = readOrangeCloudAccount();
      if (sessionId === "a1") return indexA;
      return {accountKey:accountKey!, sessionId:sessionId!, recordId:null, assets:{}};
    }));
    const fetch = vi.fn().mockReturnValueOnce(quotaA).mockResolvedValueOnce(quota(10));
    vi.stubGlobal("fetch", fetch);
    const first = refreshOrangeCloudQuota();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    session("B", "b1");
    await refreshOrangeCloudQuota();
    await vi.waitFor(() => expect(readOrangeCloudDisplay()).toMatchObject({usageStatus:"ready", usage:{unknown:10, available:990}}));
    finishIndex({accountKey:accountA, sessionId:"a1", recordId:1, assets:{}, indexBytesByCollection:{blueprints:650}});
    finishQuota(quota(951));
    await first;
    expect(readOrangeCloudDisplay()).toMatchObject({quota:{usedBytes:10}, usageStatus:"ready",
      usage:{blueprints:0, unknown:10, available:990}, notices:[]});
  });

  it("连续同步的明细请求单飞并尾随更新，账号配额独立于慢清单", async () => {
    setOrangeCloudModeEnabled(true);
    session("A", "a1");
    const accountKey = readOrangeCloudAccount().accountKey!;
    const resolvers: Array<(view: OrangeCloudView) => void> = [];
    let inFlight = 0;
    let maxInFlight = 0;
    const readIndex = vi.fn(async () => {
      maxInFlight = Math.max(maxInFlight, ++inFlight);
      try { return await new Promise<OrangeCloudView>(resolve => resolvers.push(resolve)); }
      finally { inFlight--; }
    });
    cleanup.push(bindOrangeCloudIndexReader(readIndex));
    let usedBytes = 200;
    vi.stubGlobal("fetch", vi.fn(async () => quota(usedBytes)));
    const readout = (blueprints: number): OrangeCloudView => ({
      accountKey, sessionId:"a1", recordId:1, assets:{}, indexBytesByCollection:{blueprints},
    });
    const close = observeOrangeCloudUsage();
    try {
      await vi.waitFor(() => expect(readOrangeCloudDisplay()).toMatchObject({quota:{usedBytes:200}, usageStatus:"loading"}));
      for (const replacement of [300, 400, 500]) {
        usedBytes = replacement;
        await checkOrangeCloudQuotaAfterSync();
        expect(readOrangeCloudDisplay().quota?.usedBytes).toBe(replacement);
      }
      expect(readIndex).toHaveBeenCalledOnce();
      resolvers[0]!(readout(90));
      await vi.waitFor(() => expect(readOrangeCloudDisplay()).toMatchObject({quota:{usedBytes:500}, usageStatus:"loading",
        usage:{blueprints:90, unknown:410, available:500}}));
      await vi.waitFor(() => expect(readIndex).toHaveBeenCalledTimes(2));
      expect(maxInFlight).toBe(1);
      resolvers[1]!(readout(125));
      await vi.waitFor(() => expect(readOrangeCloudDisplay()).toMatchObject({usageStatus:"ready",
        usage:{blueprints:125, unknown:375, available:500}}));
      expect(readIndex).toHaveBeenCalledTimes(2);
    } finally { close(); }
  });

  it("后台同步连续刷新时慢配额仍能显示首份结果并合并尾随刷新", async () => {
    setOrangeCloudModeEnabled(true);
    session("A", "a1");
    const accountKey = readOrangeCloudAccount().accountKey!;
    cleanup.push(bindOrangeCloudIndexReader(async () => ({accountKey, sessionId:"a1", recordId:null, assets:{}})));
    const resolvers: Array<(response: Response) => void> = [];
    let pending = 0;
    let maxPending = 0;
    const fetch = vi.fn(async () => {
      maxPending = Math.max(maxPending, ++pending);
      try { return await new Promise<Response>(resolve => resolvers.push(resolve)); }
      finally { pending--; }
    });
    vi.stubGlobal("fetch", fetch);
    const close = observeOrangeCloudUsage();
    try {
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
      const ticks = Array.from({length:3}, () => checkOrangeCloudQuotaAfterSync());
      await Promise.resolve();
      expect(fetch).toHaveBeenCalledOnce();
      resolvers[0]!(quota(910));
      await vi.waitFor(() => expect(readOrangeCloudDisplay()).toMatchObject({quotaStatus:"ready",
        quota:{usedBytes:910},usage:{unknown:910,available:90}}));
      expect(readOrangeCloudDisplay().notices.some(notice => notice.message.includes("90%"))).toBe(true);
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
      expect(maxPending).toBe(1);
      resolvers[1]!(quota(700));
      await Promise.all(ticks);
      await vi.waitFor(() => expect(readOrangeCloudDisplay()).toMatchObject({quotaStatus:"ready",
        quota:{usedBytes:700},usage:{unknown:700,available:300}}));
      expect(fetch).toHaveBeenCalledTimes(2);
    } finally { close(); }
  });

  it("关闭重开后仅当前气泡接收清单，关闭后的后台同步只读取配额", async () => {
    setOrangeCloudModeEnabled(true);
    session("A", "a1");
    const accountKey = readOrangeCloudAccount().accountKey!;
    const resolvers: Array<(view: OrangeCloudView) => void> = [];
    const readIndex = vi.fn(() => new Promise<OrangeCloudView>(resolve => resolvers.push(resolve)));
    cleanup.push(bindOrangeCloudIndexReader(readIndex));
    vi.stubGlobal("fetch", vi.fn(async () => quota(120)));
    const readout = (blueprints: number): OrangeCloudView => ({
      accountKey, sessionId:"a1", recordId:1, assets:{}, indexBytesByCollection:{blueprints},
    });
    const close = observeOrangeCloudUsage();
    try { await vi.waitFor(() => expect(readIndex).toHaveBeenCalledOnce()); }
    finally { close(); }
    await checkOrangeCloudQuotaAfterSync();
    expect(readIndex).toHaveBeenCalledOnce();

    const closeAgain = observeOrangeCloudUsage();
    try {
      await vi.waitFor(() => expect(readIndex).toHaveBeenCalledTimes(2));
      resolvers[1]!(readout(70));
      await vi.waitFor(() => expect(readOrangeCloudDisplay()).toMatchObject({usageStatus:"ready", usage:{blueprints:70, unknown:50}}));
      resolvers[0]!(readout(30));
      await Promise.resolve();
      await Promise.resolve();
      expect(readOrangeCloudDisplay()).toMatchObject({usageStatus:"ready", usage:{blueprints:70, unknown:50}});
    } finally { closeAgain(); }
  });

  it("过期的 A 账号配额响应不能复用到 B 的头像气泡", async () => {
    setOrangeCloudModeEnabled(true);
    session("A", "a1");
    let finish!: (value: Response) => void;
    const pending = new Promise<Response>(resolve => { finish = resolve; });
    const fetch = vi.fn().mockReturnValueOnce(pending).mockResolvedValueOnce(quota(10));
    vi.stubGlobal("fetch", fetch);
    const first = checkOrangeCloudQuotaAfterSync();
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    session("B", "b1");
    await refreshOrangeCloudQuota();
    finish(quota(951));
    await first;
    expect(readOrangeCloudDisplay()).toMatchObject({ quota: { usedBytes: 10 }, notices: [] });
  });
});

describe("登录启动检查与运行时失效", () => {
  it("页面打开时发现旧登录已失效，用重新登录对话框通知", async () => {
    setOrangeCloudModeEnabled(true);
    session("A", "a1");
    vi.stubGlobal("fetch", vi.fn(async () => response(null, 90009)));
    cleanup.push(monitorOrangeCloudLogin());
    await vi.waitFor(() => expect(readOrangeCloudDisplay().expiredDialog).toBe(true));
    expect(readOrangeCloudAccount().sessionId).toBeNull();
    expect(readOrangeCloudDisplay().notices).toEqual([]);
    dismissOrangeCloudExpiryDialog();
  });

  it("运行中先发生断网后确认登录失效，分别显示具体原因", async () => {
    setOrangeCloudModeEnabled(true);
    session("A", "a1");
    const fetch = vi.fn().mockResolvedValueOnce(response({ uid: "A", nickname: "账号A", avatar: null }))
      .mockRejectedValueOnce(new Error("network-down")).mockResolvedValueOnce(response(null, 90009));
    vi.stubGlobal("fetch", fetch);
    cleanup.push(monitorOrangeCloudLogin());
    await vi.waitFor(() => expect(readOrangeCloudAccount().name).toBe("账号A"));
    window.dispatchEvent(new Event("online"));
    await vi.waitFor(() => expect(readOrangeCloudDisplay().notices.some(item => item.message.includes("network-down"))).toBe(true));
    expect(readOrangeCloudAccount()).toMatchObject({ canSync: true, sessionId: "a1" });
    window.dispatchEvent(new Event("online"));
    await vi.waitFor(() => expect(readOrangeCloudAccount().sessionId).toBeNull());
    expect(readOrangeCloudDisplay().expiredDialog).toBe(false);
    expect(readOrangeCloudDisplay().notices.some(item => item.message.includes("登录失效"))).toBe(true);
  });
});
