import { afterEach, describe, expect, it, vi } from "vitest";
import { createBlueprintDocument } from "@/domain/document/blueprint-document";
import * as local from "@/shared/storage/blueprint-storage";
import {
  ORANGE_BLUEPRINT_ROOT, canDeleteBlueprintFolder, listBlueprintDirectory, openBlueprintRecord, createBlueprintFolder,
  readLastBlueprintFolder, rememberBlueprintFolder, saveLibraryBlueprint, type BlueprintSaveAttempt,
} from "@/shared/storage/orange-cloud-blueprints";
import { bindOrangeCloudData, checkOrangeCloudFallback, finishOrangeCloudLocalStep, orangeCloudAssetKey, type OrangeCloudAsset, type OrangeCloudDataPort, type OrangeCloudReadSelection, type OrangeCloudView, type OrangeCloudWrite } from "@/shared/storage/orange-cloud-data";
import { bindOrangeBlueprintConflicts, resolveOrangeBlueprintConflict } from "@/shared/storage/orange-cloud-blueprint-conflicts";
import { OrangeCloudConflictError } from "@/shared/storage/orange-cloud-data";
import { YituliuApiError } from "@/shared/storage/yituliu-session";
import { createFakeIndexedDbFactory } from "./fake-indexed-db";

const account = vi.hoisted(() => ({modeEnabled: true, canSync: true, accountKey: "A", sessionId: "a"}));
vi.mock("@/shared/storage/orange-cloud-account", () => ({readOrangeCloudAccount: () => account}));

const doc = createBlueprintDocument({blueprintId: "same", name: "云端", baseId: "base",
  initialGridPoint: {x: 0, y: 0}, entities: {}, entityOrder: [], slotLinks: []});
const blueprints = {collection: "blueprints", assetId: "same", revision: 3,
  value: {...doc, kind: "blueprint", parentFolderId: null},
  blueprintSummary: {name: doc.name, description: doc.description ?? "", updatedAt: doc.updatedAt, parentFolderId: null}, contentHash: "blueprint", deletedAt: null} satisfies OrangeCloudAsset;

function service(...assets: OrangeCloudAsset[]) {
  vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());
  const view: OrangeCloudView = {accountKey: "A", sessionId: "a", recordId: 1,
    assets: Object.fromEntries(assets.map(asset => [orangeCloudAssetKey(asset.collection, asset.assetId), asset]))};
  const fallbackCalled = vi.fn();
  const io = {
    read: vi.fn(async (selection?: OrangeCloudReadSelection) => ({...view,
      assets: Object.fromEntries(Object.entries(view.assets).map(([key, item]) => [
        key, item.collection !== "blueprints" || selection?.collections?.includes(item.collection) ||
          selection?.items?.some(ref => ref.collection === item.collection && ref.assetId === item.assetId) ?
          item : {...item, value: undefined},
      ])),
    })), write: vi.fn(async (_op: OrangeCloudWrite) => view),
    replaceConflict: vi.fn(), retry: vi.fn(), queueCanvas: vi.fn(), discard: vi.fn(), pending: vi.fn(), status: vi.fn(),
    saveLocally: async <T>(_op: OrangeCloudWrite, save: () => Promise<T>): Promise<T> => { fallbackCalled(); return save(); },
  };
  const dispose = bindOrangeCloudData(io satisfies OrangeCloudDataPort);
  return {io, dispose, fallbackCalled};
}

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  account.canSync = true;
});

describe("酸橙云虚拟蓝图库", () => {
  it("独立打开时重新查询，云端同 ID 蓝图与普通副本互不覆盖", async () => {
    const {io, dispose} = service(blueprints);
    try {
      await local.saveBlueprintDocument({...doc, name: "本地"});
      expect((await listBlueprintDirectory()).folders[0]?.folderId).toBe(ORANGE_BLUEPRINT_ROOT);
      const cloud = (await listBlueprintDirectory(ORANGE_BLUEPRINT_ROOT)).blueprints[0]!;
      expect(cloud.name).toBe("云端");
      const opened = await openBlueprintRecord(cloud);
      await expect(local.saveBlueprintDocument(opened)).rejects.toThrow("须通过酸橙云");
      expect(opened.name).toBe("云端");
      io.read.mockRejectedValueOnce(new Error("断网"));
      await expect(openBlueprintRecord(cloud)).rejects.toThrow("断网");
      expect(io.read).toHaveBeenCalledTimes(3);
      expect(io.read).toHaveBeenNthCalledWith(2, {items: [{collection: "blueprints", assetId: "same"}]});
      expect((await local.listBlueprintDirectory()).blueprints.map(row => row.name)).toEqual(["本地"]);
    } finally { dispose(); }
  });

  it("云目录禁用时保留历史目标和入口，并拦截写入与根目录删除", async () => {
    const {io, dispose} = service();
    try {
      rememberBlueprintFolder(ORANGE_BLUEPRINT_ROOT);
      account.canSync = false;
      expect(readLastBlueprintFolder(null)).toBe(ORANGE_BLUEPRINT_ROOT);
      expect((await listBlueprintDirectory()).folders[0]?.folderId).toBe(ORANGE_BLUEPRINT_ROOT);
      await expect(listBlueprintDirectory(ORANGE_BLUEPRINT_ROOT)).rejects.toThrow("开启同步");
      await expect(saveLibraryBlueprint(doc, ORANGE_BLUEPRINT_ROOT, null, {id: "attempt"})).rejects.toThrow("开启同步");
      expect(await canDeleteBlueprintFolder(ORANGE_BLUEPRINT_ROOT)).toBe(false);
      expect(io.write).not.toHaveBeenCalled();
    } finally { dispose(); }
  });

  it("编辑保留打开时资产修订，云端拒绝时普通副本不受影响", async () => {
    const {io, dispose} = service(blueprints);
    try {
      const cloud = await openBlueprintRecord((await listBlueprintDirectory(ORANGE_BLUEPRINT_ROOT)).blueprints[0]!);
      io.write.mockRejectedValueOnce(new Error("版本冲突"));
      await expect(saveLibraryBlueprint({...cloud, name: "修改"}, ORANGE_BLUEPRINT_ROOT, cloud, {id: "edit"})).rejects.toThrow("版本冲突");
      expect(io.write).toHaveBeenCalledWith(expect.objectContaining({accountKey: "A", sessionId: "a",
        changes: [expect.objectContaining({assetId: "same", expectedRevision: 3})]}));
      expect(await local.readBlueprintRecord("same")).toBeNull();
    } finally { dispose(); }
  });

  it("子目录读写以当前账号及所选目录的修订为条件", async () => {
    const {io, dispose} = service({...blueprints, collection: "blueprint-folders", assetId: "folder",
      value: {kind: "folder", schemaVersion: 7, folderId: "folder", parentFolderId: null, name: "子目录",
        updatedAt: doc.updatedAt, createdAt: doc.createdAt}});
    try {
      const folder = (await listBlueprintDirectory(ORANGE_BLUEPRINT_ROOT)).folders[0]!;
      await createBlueprintFolder({name: "更深一层", parentFolderId: folder.folderId}, folder, "new-folder");
      expect(io.write).toHaveBeenCalledWith(expect.objectContaining({conditions: [
        {collection: "blueprint-folders", assetId: "folder", expectedRevision: 3},
      ]}));
    } finally { dispose(); }
  });

  it("移入前保留本地原件，远端确认后仍保留其间修改过的本地原件", async () => {
    const {io, dispose} = service();
    try {
      const source = (await local.saveBlueprintDocument({...doc, name: "原件"}))!;
      await saveLibraryBlueprint(source, ORANGE_BLUEPRINT_ROOT, source, {id: "move-in"});
      expect((await local.readBlueprintRecord(source.blueprintId))?.name).toBe("原件");
      await local.saveBlueprintDocument({...source, name: "等待期间修改"});
      const moved = io.write.mock.calls[0]![0];
      const change = moved.changes[0]!;
      const remote = {...blueprints, assetId: change.assetId, value: change.value, operationId: moved.id};
      const view = {accountKey: "A", sessionId: "a", recordId: 1, assets: {
        [orangeCloudAssetKey("blueprints", change.assetId)]: remote,
      }};
      await expect(finishOrangeCloudLocalStep(moved, view)).rejects.toThrow("保留原件");
      expect((await local.readBlueprintRecord(source.blueprintId))?.name).toBe("等待期间修改");
    } finally { dispose(); }
  });

  it.each(["use-local", "use-remote"] as const)("蓝图冲突以 %s 处理，旧待写仅在明确决议后替换或撤销", async resolution => {
    const {io, dispose} = service(blueprints);
    const unbind = bindOrangeBlueprintConflicts(async changes => changes.map(change => ({
      adapterId: change.collection, assetId: change.assetId, resolution,
    })), () => {});
    try {
      const change = {collection: "blueprints" as const, assetId: "same", expectedRevision: 1, value: blueprints.value};
      const op = {accountKey: "A", sessionId: "a", id: "stale", changes: [change]};
      await resolveOrangeBlueprintConflict(op, new OrangeCloudConflictError(op.id, [change]));
      if (resolution === "use-remote") {
        expect(io.discard).toHaveBeenCalledWith("stale");
        expect(io.replaceConflict).not.toHaveBeenCalled();
      } else {
        expect(io.replaceConflict).toHaveBeenCalledWith("stale", expect.objectContaining({
          changes: [{...change, expectedRevision: 3}],
        }));
        expect(io.discard).not.toHaveBeenCalled();
      }
    } finally { unbind(); dispose(); }
  });

  it("目标父目录已消失时采用本地不能覆盖或重新创建云端层级", async () => {
    const {io, dispose} = service(blueprints);
    const unbind = bindOrangeBlueprintConflicts(async changes => changes.map(change => ({
      adapterId: change.collection, assetId: change.assetId, resolution: "use-local",
    })), () => {});
    try {
      const change = {collection: "blueprints" as const, assetId: "same", expectedRevision: 1, value: blueprints.value};
      const dependency = {collection: "blueprint-folders" as const, assetId: "removed-parent", expectedRevision: 2};
      const op = {accountKey: "A", id: "move", changes: [change], conditions: [dependency]};
      await expect(resolveOrangeBlueprintConflict(op, new OrangeCloudConflictError(op.id, [dependency]))).rejects.toThrow("操作前提");
      expect(io.replaceConflict).not.toHaveBeenCalled();
      expect(io.discard).not.toHaveBeenCalled();
    } finally { unbind(); dispose(); }
  });

  it("移出操作把本地写入注册在撤回前，重试不得覆盖同 ID 普通蓝图", async () => {
    const {io, dispose} = service(blueprints);
    try {
      const ordinary = (await local.saveBlueprintDocument({...doc, name: "本地同 ID"}))!;
      const source = await openBlueprintRecord((await listBlueprintDirectory(ORANGE_BLUEPRINT_ROOT)).blueprints[0]!);
      await saveLibraryBlueprint(source, null, source, {id: "move-out"});
      const op = io.write.mock.calls[0]![0];
      expect(op.changes[0]).toMatchObject({deleted: true, assetId: source.blueprintId, expectedRevision: 3});
      expect(op.beforeCommit).toBe("blueprint-move-out");
      const current = await io.read({items: [{collection: "blueprints", assetId: source.blueprintId}]});
      await finishOrangeCloudLocalStep(op, current, op.beforeCommit);
      await finishOrangeCloudLocalStep(op, current, op.beforeCommit);
      expect(await local.readBlueprintRecord(ordinary.blueprintId)).toEqual(ordinary);
      expect((await local.readBlueprintRecord("move-out"))?.name).toBe(source.name);
    } finally { dispose(); }
  });

  it("仅同次被明确超限拒绝的新建经改存仲裁写入普通目录", async () => {
    const {io, dispose, fallbackCalled} = service();
    try {
      const attempt: BlueprintSaveAttempt = {id: "single-create"};
      io.write.mockRejectedValueOnce(new YituliuApiError(200, 10004));
      await expect(saveLibraryBlueprint(doc, ORANGE_BLUEPRINT_ROOT, null, attempt)).rejects.toMatchObject({code: 10004});
      await saveLibraryBlueprint(doc, null, null, attempt);
      expect(fallbackCalled).toHaveBeenCalledOnce();
      expect((await local.readBlueprintRecord("single-create"))?.name).toBe("云端");
      await local.deleteBlueprintDocument("single-create");
      await expect(checkOrangeCloudFallback({finalizer: "blueprint-local-create", data: JSON.stringify(["A", "single-create"])})).resolves.toBe(true);
    } finally { dispose(); }
  });
});
