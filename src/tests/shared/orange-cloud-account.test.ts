// @vitest-environment jsdom
import { Blob as NodeBlob } from "node:buffer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  checkOrangeCloudQuotaAfterSync, dismissOrangeCloudExpiryDialog, monitorOrangeCloudLogin, readOrangeCloudAccount,
  readOrangeCloudDisplay, refreshOrangeCloudAccount, refreshOrangeCloudQuota, setOrangeCloudModeEnabled,
  setOrangeCloudSyncEnabled, subscribeToOrangeCloudAccount,
} from "@/shared/storage/orange-cloud-account";
import { listOrangeCloudPending, retryOrangeCloudChanges, writeOrangeCloudChanges } from "@/shared/storage/orange-cloud-data";
import { EXPERIMENT_SETTINGS_KEY, ORANGE_CLOUD_MODE_KEY } from "@/shared/storage/orange-cloud-settings";
import { requestSyncProvider, readSelectedSyncProvider } from "@/shared/storage/sync-provider-activation";
import { logoutYituliu } from "@/shared/storage/yituliu-session";
import { installOrangeCloudData } from "@/sync/clients/yituliu/install-orange-cloud";
import { createFakeIndexedDbFactory } from "./fake-indexed-db";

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
    vi.stubGlobal("IDBKeyRange", { bound: (lower: IDBValidKey, upper: IDBValidKey) => ({ lower, upper }) });
    const operation = {
      id: "quota-limited-create",
      changes: [{ collection: "blueprints" as const, assetId: "new-blueprint", expectedRevision: null, value: { name: "待上传" } }],
    };
    let rejectWrite = true;
    const fetch = vi.fn(async (url: string) => {
      switch (new URL(url).pathname) {
        case "/oauth2/config/list": return response([]);
        case "/oauth2/config/save":
          return rejectWrite ? response(null, 10004) : response({ id: 1, hash: "a".repeat(64) });
        case "/oauth2/config/quota":
          if (quotaResult === "查询失败") throw new Error("配额网络断开");
          return quota(900);
        default: throw new Error("出现未预期的酸橙云请求");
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

    rejectWrite = false;
    await retryOrangeCloudChanges();
    expect(await listOrangeCloudPending()).toEqual([]);
    expect(fetch.mock.calls.filter(([url]) => new URL(url).pathname === "/oauth2/config/save")).toHaveLength(2);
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
