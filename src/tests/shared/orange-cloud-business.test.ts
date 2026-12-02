import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SyncConflictResolution } from "@/domain/sync";
import { bindOrangeCloudData, notifyOrangeCloudCommitted, orangeCloudAssetKey, OrangeCloudConflictError,
  type OrangeCloudAsset, type OrangeCloudCollection, type OrangeCloudDataPort, type OrangeCloudView,
  type OrangeCloudWrite } from "@/shared/storage/orange-cloud-data";
import { createOrangeCloudBusiness, type OrangeBusinessSource } from "@/sync/orange-cloud-business";
import { createFakeIndexedDbFactory } from "./fake-indexed-db";

const reportError = vi.hoisted(() => vi.fn());
const account = vi.hoisted(() => ({canSync: true, accountKey: "A", sessionId: "A-1"}));
vi.mock("@/shared/storage/orange-cloud-account", () => ({
  readOrangeCloudAccount: () => account, reportOrangeCloudError: reportError,
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return {promise, resolve};
}

const moduleId = "module";
const canvasId = "canvas";
const disposers: (() => void)[] = [];

function workspace() {
  const local = new Map<string, Map<string, unknown>>();
  const remote = new Map<string, Record<string, OrangeCloudAsset>>();
  const pending = new Map<string, Map<string, OrangeCloudWrite>>();
  const writes: OrangeCloudWrite[] = [];
  const queued: OrangeCloudWrite[] = [];
  const resolution = {value: "pause" as SyncConflictResolution};
  let revision = 0;

  function source(id: string): OrangeBusinessSource {
    const rows = new Map<string, unknown>();
    local.set(id, rows);
    return {id, listLocal: async () => [...rows].map(([id, value]) => ({id, value, deletedAt: null})),
      writeLocal: async entry => {
        if (entry.deletedAt !== null) rows.delete(entry.id);
        else rows.set(entry.id, entry.value);
      }};
  }

  function assets(owner = account.accountKey) {
    if (!remote.has(owner)) remote.set(owner, {});
    return remote.get(owner)!;
  }

  function journal(owner = account.accountKey) {
    if (!pending.has(owner)) pending.set(owner, new Map());
    return pending.get(owner)!;
  }

  function remoteEdit(collection: OrangeCloudCollection, assetId: string, value: unknown, deleted = false, operationId?: string) {
    assets()[orangeCloudAssetKey(collection, assetId)] = {collection, assetId, value, revision: ++revision,
      contentHash: deleted ? null : String(revision), deletedAt: deleted ? "2026-12-01T00:00:00Z" : null, operationId};
  }

  function snapshot(): OrangeCloudView {
    return {accountKey: account.accountKey, sessionId: account.sessionId, recordId: Object.keys(assets()).length ? 1 : null,
      assets: structuredClone(assets())};
  }

  const read = vi.fn(async () => snapshot());
  const port: OrangeCloudDataPort = {
    read, replaceConflict: async (_id, op) => { await port.discard(_id); return port.write(op); }, retry: async () => {}, pending: async () => [...journal().values()], discard: async id => { journal().delete(id); },
    status: () => ({phase: "idle", error: null}),
    saveLocally: async (_op, save) => save(),
    queueCanvas: op => { queued.push(op); journal().set(op.id, op); },
    write: async op => {
      writes.push(op);
      journal().set(op.id, op);
      const conflicts = [...op.conditions ?? [], ...op.changes].filter(change =>
        (assets()[orangeCloudAssetKey(change.collection, change.assetId)]?.revision ?? null) !== change.expectedRevision);
      if (conflicts.length || (op.requireEmpty && Object.keys(assets()).length)) {
        throw new OrangeCloudConflictError(op.id, conflicts.length ? conflicts : op.changes);
      }
      for (const change of op.changes) remoteEdit(change.collection, change.assetId, change.value, change.deleted, op.id);
      journal().delete(op.id);
      const view = snapshot();
      notifyOrangeCloudCommitted(op.id, view);
      return view;
    },
  };
  disposers.push(bindOrangeCloudData(port));
  const sources = ["world-documents", "module-canvases", "custom-modules", "production-planning", "blueprints"].map(source);
  const choose = vi.fn(async (changes: readonly {collection: string; assetId: string}[]) =>
    changes.map(change => ({adapterId: change.collection, assetId: change.assetId, resolution: resolution.value})));
  const pause = vi.fn();
  function start() {
    const service = createOrangeCloudBusiness({sources, choose, pause});
    disposers.push(service.dispose);
    return service;
  }
  const service = start();
  return {service, start, local, assets, journal, writes, queued, read, snapshot, choose, resolution, pause, remoteEdit};
}

beforeEach(() => {
  reportError.mockClear();
  Object.assign(account, {canSync: true, accountKey: "A", sessionId: "A-1"});
  vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());
});

afterEach(() => {
  for (const dispose of disposers.splice(0).reverse()) dispose();
  vi.unstubAllGlobals();
});

describe("酸橙云非蓝图业务副本", () => {
  it("仅首次联机确认空库才导入本机非蓝图，常态刷新不补扫普通蓝图", async () => {
    const f = workspace();
    f.local.get("blueprints")!.set("private", "私有蓝图");
    f.local.get("custom-modules")!.set(moduleId, "设备模块");
    f.local.get("world-documents")!.set(canvasId, "基地画布");
    await f.service.activate();
    expect(f.writes).toHaveLength(1);
    expect(f.writes[0]?.requireEmpty).toBe(true);
    expect(f.writes[0]?.changes.map(change => change.collection).sort()).toEqual(["custom-modules", "world-documents"]);
    await f.service.syncNow();
    expect(f.writes).toHaveLength(1);
    expect(f.local.get("blueprints")!.get("private")).toBe("私有蓝图");
  });

  it("读取失败、非空快照和独存的墓碑都不能触发空账号初始化", async () => {
    const f = workspace();
    f.local.get("custom-modules")!.set(moduleId, "本机");
    f.read.mockRejectedValueOnce(new Error("无法联机"));
    await expect(f.service.activate()).rejects.toThrow("无法联机");
    expect(f.writes).toHaveLength(0);
    expect(f.local.get("custom-modules")!.get(moduleId)).toBe("本机");
    f.remoteEdit("module-canvases", canvasId, null, true);
    await f.service.activate();
    expect(f.writes).toHaveLength(0);
    expect(f.assets()[orangeCloudAssetKey("module-canvases", canvasId)]?.deletedAt).not.toBeNull();
  });

  it("同账号恢复以逐项基线判断，只有本机改动的普通资产前台提交，远端单改直接采用", async () => {
    const f = workspace();
    f.remoteEdit("custom-modules", moduleId, "共同基线");
    f.remoteEdit("production-planning", "single", "规划一");
    await f.service.activate();
    account.canSync = false;
    await f.service.activate();
    f.local.get("custom-modules")!.set(moduleId, "离线编辑");
    f.remoteEdit("production-planning", "single", "规划二");
    f.service.dispose();
    const restored = f.start();
    account.canSync = true;
    await restored.activate();
    expect(f.writes.flatMap(op => op.changes.map(change => change.assetId))).toEqual([moduleId]);
    expect(f.assets()[orangeCloudAssetKey("custom-modules", moduleId)]?.value).toBe("离线编辑");
    expect(f.local.get("production-planning")!.get("single")).toBe("规划二");
    expect(f.choose).not.toHaveBeenCalled();
  });

  it.each(["pause", "use-local", "use-remote"] as const)("同一资产两端改动按 %s 处理", async choice => {
    const f = workspace();
    f.remoteEdit("custom-modules", moduleId, "基线");
    await f.service.activate();
    account.canSync = false;
    await f.service.activate();
    f.local.get("custom-modules")!.set(moduleId, "本地改");
    f.remoteEdit("custom-modules", moduleId, "远端改");
    f.resolution.value = choice;
    account.canSync = true;
    if (choice === "pause") {
      await expect(f.service.activate()).rejects.toThrow();
      expect(f.local.get("custom-modules")!.get(moduleId)).toBe("本地改");
      expect([...f.journal().values()].flatMap(op => op.changes).map(change => change.value)).toContain("本地改");
    } else {
      await f.service.activate();
      expect(f.local.get("custom-modules")!.get(moduleId)).toBe(choice === "use-local" ? "本地改" : "远端改");
    }
    expect(f.choose).toHaveBeenCalled();
    expect(f.assets()[orangeCloudAssetKey("custom-modules", moduleId)]?.value).toBe(choice === "use-local" ? "本地改" : "远端改");
  });

  it("A 的草稿不会成为空账号 B 的初始副本，B 只带入登出后 A 的已确认版本", async () => {
    const f = workspace();
    f.remoteEdit("world-documents", canvasId, "确认稿");
    await f.service.activate();
    f.local.get("world-documents")!.set(canvasId, "未确认稿");
    await f.service.save([{collection: "world-documents", assetId: canvasId, value: "未确认稿"}]);
    account.canSync = false;
    await f.service.activate();
    expect(f.local.get("world-documents")!.get(canvasId)).toBe("确认稿");
    Object.assign(account, {canSync: true, accountKey: "B", sessionId: "B-1"});
    await f.service.activate();
    expect(f.assets()[orangeCloudAssetKey("world-documents", canvasId)]?.value).toBe("确认稿");
    expect([...f.journal("A").values()][0]?.changes[0]?.value).toBe("未确认稿");
    expect(f.journal("B").size).toBe(0);
  });

  it("直接从 A 切到 B：首读断网并刷新后重试，仍不得用 A 的会话内容初始化 B", async () => {
    const f = workspace();
    f.remoteEdit("world-documents", canvasId, "A 画布");
    await f.service.activate();
    Object.assign(account, {accountKey: "B", sessionId: "B-1"});
    f.read.mockRejectedValueOnce(new Error("B 断网"));
    await expect(f.service.activate()).rejects.toThrow("B 断网");
    f.service.dispose();
    await f.start().activate();
    expect(f.writes.filter(op => op.accountKey === "B")).toHaveLength(0);
    expect(Object.values(f.assets("B")).map(asset => asset.value)).not.toContain("A 画布");
  });

  it("历史账号重新登录时，即使其云端已清空也不得作为首次登录重新灌库", async () => {
    const f = workspace();
    await f.service.activate();
    account.canSync = false;
    await f.service.activate();
    Object.assign(account, {accountKey: "B", sessionId: "B-1", canSync: true});
    f.remoteEdit("custom-modules", moduleId, "B 的模块");
    await f.service.activate();
    account.canSync = false;
    await f.service.activate();
    Object.assign(account, {accountKey: "A", sessionId: "A-2", canSync: true});
    await f.service.activate();
    expect(f.writes.filter(op => op.accountKey === "A" && op.requireEmpty)).toHaveLength(0);
    expect(Object.values(f.assets("A"))).toHaveLength(0);
  });

  it("他端带操作 ID 的同项变更也提示冲突，本机草稿的下一次编辑仍引用旧基线", async () => {
    const f = workspace();
    f.remoteEdit("world-documents", canvasId, "已确认");
    await f.service.activate();
    f.local.get("world-documents")!.set(canvasId, "待上传");
    await f.service.save([{collection: "world-documents", assetId: canvasId, value: "待上传"}]);
    f.remoteEdit("world-documents", canvasId, "他端编辑", false, "other-client-operation");
    await f.service.refresh(["world-documents"], canvasId);
    expect(reportError).toHaveBeenCalled();
    expect(f.local.get("world-documents")!.get(canvasId)).toBe("待上传");
    await f.service.save([{collection: "world-documents", assetId: canvasId, value: "后续编辑"}]);
    expect(f.queued.at(-1)?.changes[0]?.expectedRevision).toBe(1);
  });

  it("停用前的未确认稿和停用后基于已确认版本的另一份修改都可恢复", async () => {
    const f = workspace();
    f.remoteEdit("module-canvases", canvasId, "基线");
    await f.service.activate();
    f.local.get("module-canvases")!.set(canvasId, "停用前草稿");
    await f.service.save([{collection: "module-canvases", assetId: canvasId, value: "停用前草稿"}]);
    account.canSync = false;
    await f.service.activate();
    f.local.get("module-canvases")!.set(canvasId, "停用期间另一稿");
    account.canSync = true;
    await f.service.activate();
    const visibleOrRecoverable = [...f.journal().values()].flatMap(op => op.changes.map(change => change.value));
    visibleOrRecoverable.push(f.local.get("module-canvases")!.get(canvasId),
      f.assets()[orangeCloudAssetKey("module-canvases", canvasId)]?.value);
    expect(visibleOrRecoverable).toEqual(expect.arrayContaining(["停用前草稿", "停用期间另一稿"]));
  });

  it("刷新发起后的画布编辑不能被旧回读覆盖，待写沿用编辑基线", async () => {
    const f = workspace();
    f.remoteEdit("world-documents", canvasId, "初稿");
    await f.service.activate();
    const started = deferred<void>();
    const response = deferred<OrangeCloudView>();
    const old = f.snapshot();
    f.read.mockImplementationOnce(() => { started.resolve(); return response.promise; });
    const reading = f.service.refresh(["world-documents"], canvasId);
    await started.promise;
    f.local.get("world-documents")!.set(canvasId, "在编辑");
    const saving = f.service.save([{collection: "world-documents", assetId: canvasId, value: "在编辑"}]);
    response.resolve(old);
    await Promise.all([reading, saving]);
    expect(f.local.get("world-documents")!.get(canvasId)).toBe("在编辑");
    expect(f.queued.at(-1)?.changes[0]).toMatchObject({value: "在编辑", expectedRevision: 1});
  });
});
