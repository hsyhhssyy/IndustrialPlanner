import { BLUEPRINT_SCHEMA_VERSION, type BlueprintDocument } from "@/domain/document/blueprint-document";
import { createUuid } from "@/domain/shared/uuid";
import { ORANGE_BLUEPRINT_ROOT, hasBlueprintLayout, isOrangeBlueprintFolder, type BlueprintLibrarySummary, type BlueprintLibraryFolder, type BlueprintLibraryRecord } from "@/shared/blueprints/blueprint-library";
import * as local from "./blueprint-storage";
import { readFromLocalStorage, trySaveToLocalStorage } from "./browser-storage";
import { submitOrangeBlueprintWrite } from "./orange-cloud-blueprint-conflicts";
import { reportStorageFailure } from "./storage-failure";
import { readOrangeCloudAccount } from "./orange-cloud-account";
import {
  orangeCloudAssetKey, readOrangeCloudView, registerOrangeCloudFinalizer, registerOrangeCloudFallbackCheck,
  saveOrangeCloudWriteLocally,
  type OrangeCloudReadSelection, type OrangeCloudAsset, type OrangeCloudCondition, type OrangeCloudView, type OrangeCloudWrite,
} from "./orange-cloud-data";
import { YituliuApiError } from "./yituliu-session";

export { ORANGE_BLUEPRINT_ROOT, isOrangeBlueprintFolder };
const prefix = ORANGE_BLUEPRINT_ROOT + "/";
const lastFolderKey = "industrial-planner.blueprint.last-saved-folder";
const root: local.BlueprintFolderRecord = {
  kind: "folder", schemaVersion: BLUEPRINT_SCHEMA_VERSION, folderId: ORANGE_BLUEPRINT_ROOT,
  parentFolderId: null, name: "酸橙云同步", createdAt: "", updatedAt: "",
};

function folderId(account: string, id: string | null): string {
  return id === null ? ORANGE_BLUEPRINT_ROOT : prefix + encodeURIComponent(account) + "/" + encodeURIComponent(id);
}

type Session = Pick<OrangeCloudView, "accountKey" | "sessionId">;

function businessFolderId(view: Session, id: string): string | null {
  if (id === ORANGE_BLUEPRINT_ROOT) return null;
  const ownPrefix = prefix + encodeURIComponent(view.accountKey) + "/";
  if (!id.startsWith(ownPrefix)) throw new Error("目录不属于当前酸橙云账号。");
  return decodeURIComponent(id.slice(ownPrefix.length));
}

export function blueprintAccountScope(): string {
  const {modeEnabled, canSync, accountKey, sessionId} = readOrangeCloudAccount();
  return JSON.stringify([modeEnabled, canSync, accountKey, sessionId]);
}

export function assertBlueprintCloudAccess(action: "save" | "open" = "save"): Session {
  const message = action === "save" ? "无法保存到酸橙云同步" : "无法打开酸橙云同步";
  const account = readOrangeCloudAccount();
  if (!account.accountKey || !account.sessionId) throw new Error(message + "，请先登录");
  if (account.registryBlocksSync) throw new Error(message + "，网络注册表启用期间无法同步。");
  if (!account.canSync) throw new Error(message + "，请先开启同步");
  return {accountKey: account.accountKey, sessionId: account.sessionId};
}

export function readLastBlueprintFolder(fallback: string | null): string | null {
  const preference = readFromLocalStorage<{folder: string | null}>(lastFolderKey);
  return preference && (preference.folder === null || typeof preference.folder === "string")
    ? preference.folder : fallback;
}

export function rememberBlueprintFolder(folder: string | null, selected?: BlueprintLibraryFolder | null): void {
  if (!trySaveToLocalStorage(lastFolderKey, {folder, name: selected?.name})) {
    reportStorageFailure(lastFolderKey, new Error("蓝图已保存，但无法记住本次保存位置。"));
  }
}

type Baseline = Session & {revision: number; parentCondition?: OrangeCloudCondition};
type CloudEntry<T> = T & {cloudBaseline?: Baseline};

function asset(view: OrangeCloudView, collection: OrangeCloudCondition["collection"], id: string) {
  return view.assets[orangeCloudAssetKey(collection, id)];
}

function visibleEntry(view: OrangeCloudView, item: OrangeCloudAsset): CloudEntry<local.BlueprintStorageEntry> {
  const value = local.normalizeBlueprintStorageEntry(item.value);
  if (!value || (value.kind === "blueprint" ? value.blueprintId : value.folderId) !== item.assetId
      || (value.kind === "blueprint" ? "blueprints" : "blueprint-folders") !== item.collection) {
    throw new Error("酸橙云蓝图或目录数据无效。");
  }
  const fields = {
    parentFolderId: folderId(view.accountKey, value.parentFolderId),
    cloudBaseline: {
      accountKey: view.accountKey, sessionId: view.sessionId, revision: item.revision,
      parentCondition: parentConditions(view, value.parentFolderId)[0],
    },
  };
  return value.kind === "folder"
    ? {...value, ...fields, folderId: folderId(view.accountKey, value.folderId)}
    : {...value, ...fields};
}

function parentConditions(view: OrangeCloudView, parent: string | null): OrangeCloudCondition[] {
  if (parent === null) return [];
  const item = asset(view, "blueprint-folders", parent);
  if (!item || item.deletedAt !== null) throw new Error("酸橙云目标目录已删除。");
  return [{collection: "blueprint-folders", assetId: parent, expectedRevision: item.revision}];
}

function verifySession(view: Session, baseline?: Baseline) {
  if (baseline && (baseline.accountKey !== view.accountKey || baseline.sessionId !== view.sessionId)) {
    throw new Error("酸橙云账号或会话已改变，请重新打开。");
  }
}

async function readView(selection?: OrangeCloudReadSelection) {
  assertBlueprintCloudAccess("open");
  return readOrangeCloudView(selection);
}

export async function listBlueprintDirectory(parent: string | null = null): Promise<local.BlueprintDirectoryListing<BlueprintLibrarySummary>> {
  if (!parent || !isOrangeBlueprintFolder(parent)) {
    const listing = await local.listBlueprintDirectory(parent);
    if (parent === null && readOrangeCloudAccount().modeEnabled) listing.folders.unshift({...root});
    return listing;
  }
  return listCloudFolder(await readView(), parent);
}

function listCloudFolder(view: OrangeCloudView, parent: string): local.BlueprintDirectoryListing<BlueprintLibrarySummary> {
  const businessId = businessFolderId(view, parent);
  parentConditions(view, businessId);
  const listing: local.BlueprintDirectoryListing<BlueprintLibrarySummary> = {parentFolderId: parent, folders: [], blueprints: []};
  for (const item of Object.values(view.assets)) {
    if (item.deletedAt !== null || !["blueprints", "blueprint-folders"].includes(item.collection)) continue;
    if (item.collection === "blueprints") {
      const summary = item.blueprintSummary;
      if (!summary) throw new Error("酸橙云蓝图摘要无效。");
      if (summary.parentFolderId !== businessId) continue;
      const entry: CloudEntry<BlueprintLibrarySummary> = {
        ...summary, blueprintId: item.assetId, parentFolderId: parent,
        cloudBaseline: {accountKey: view.accountKey, sessionId: view.sessionId, revision: item.revision,
          parentCondition: parentConditions(view, businessId)[0]},
      };
      listing.blueprints.push(entry);
    } else {
      const entry = visibleEntry(view, item);
      if (entry.kind === "folder" && entry.parentFolderId === parent) listing.folders.push(entry);
    }
    // AI-REMOVED 2026-12-04:
    // Reason: 目录消费真实清单摘要。
    // Trigger: REQ-020 浏览时只读目录。
    // Evidence: 旧实现按完整正文校验列表项。
    // Replacement: 上方蓝图摘要与目录分支。
    // Risk: Low
    // Human Review: Required
    // Original code:
    // if (typeof item.value !== "object" || item.value === null || !("parentFolderId" in item.value)) {
    // throw new Error("酸橙云蓝图目录关系无效。");
    // }
    // if (item.value.parentFolderId !== businessId) continue;
    // const entry = visibleEntry(view, item);
    // if (entry.kind === "folder") listing.folders.push(entry);
    // else listing.blueprints.push(entry);
  }
  listing.folders.sort((a,b) => a.name.localeCompare(b.name, "zh-CN"));
  listing.blueprints.sort((a,b) => a.name.localeCompare(b.name, "zh-CN"));
  return listing;
}

export async function loadCloudBlueprintDirectory(id: string) {
  const view = await readView();
  const resolvedFolderStack: BlueprintLibraryFolder[] = [];
  const visited = new Set<string>();
  let parent = businessFolderId(view, id);
  while (parent !== null) {
    if (visited.has(parent)) throw new Error("酸橙云目录层级存在循环。");
    visited.add(parent);
    const item = asset(view, "blueprint-folders", parent);
    if (!item || item.deletedAt !== null) throw new Error("酸橙云目录已删除。");
    const entry = visibleEntry(view, item);
    if (entry.kind !== "folder") throw new Error("酸橙云目录数据无效。");
    resolvedFolderStack.unshift(entry);
    parent = businessFolderId(view, entry.parentFolderId!);
  }
  resolvedFolderStack.unshift({...root});
  return {resolvedFolderStack, listing: listCloudFolder(view, id)};
}

export async function readBlueprintFolder(id: string): Promise<local.BlueprintFolderRecord | null> {
  if (id === ORANGE_BLUEPRINT_ROOT) return {...root};
  if (!isOrangeBlueprintFolder(id)) return local.readBlueprintFolder(id);
  const view = await readView();
  const item = asset(view, "blueprint-folders", businessFolderId(view, id)!);
  if (!item || item.deletedAt !== null) throw new Error("酸橙云目录已删除。");
  const folder = visibleEntry(view, item);
  return folder.kind === "folder" ? folder : null;
}

export async function openBlueprintRecord<T extends BlueprintLibrarySummary>(record: T): Promise<BlueprintLibraryRecord> {
  if (!isOrangeBlueprintFolder(record.parentFolderId)) {
    if (!hasBlueprintLayout(record)) throw new Error("本地蓝图缺少正文，请重新打开目录。");
    return record;
  }
  const view = await readView({items: [{collection: "blueprints", assetId: record.blueprintId}]});
  verifySession(view, (record as CloudEntry<T>).cloudBaseline);
  const item = asset(view, "blueprints", record.blueprintId);
  if (!item || item.deletedAt !== null) throw new Error("酸橙云蓝图已删除。");
  const result = visibleEntry(view, item);
  if (result.kind !== "blueprint") throw new Error("酸橙云蓝图类型无效。");
  return result;
}

export async function createBlueprintFolder(input: local.CreateBlueprintFolderInput, opened?: BlueprintLibraryFolder | null, operationId = createUuid()) {
  if (!isOrangeBlueprintFolder(input.parentFolderId)) return local.createBlueprintFolder(input);
  const session = assertBlueprintCloudAccess();
  const parent = businessFolderId(session, input.parentFolderId!);
  const conditions = selectedParentConditions(session, parent, opened);
  const now = new Date().toISOString();
  const value: local.BlueprintFolderRecord = {
    schemaVersion: BLUEPRINT_SCHEMA_VERSION, kind: "folder", name: input.name.trim(),
    folderId: operationId, parentFolderId: parent, createdAt: now, updatedAt: now,
  };
  if (!value.name) return null;
  await submitOrangeBlueprintWrite({id: operationId, ...session, conditions,
    changes: [{collection: "blueprint-folders", assetId: operationId, expectedRevision: null, value}]});
  return value;
}

function selectedParentConditions(session: Session, parent: string | null, opened?: BlueprintLibraryFolder | null): OrangeCloudCondition[] {
  if (parent === null) return [];
  const baseline = (opened as CloudEntry<BlueprintLibraryFolder> | null)?.cloudBaseline;
  if (!baseline || opened?.folderId !== folderId(session.accountKey, parent)) throw new Error("请重新打开酸橙云目标目录。");
  verifySession(session, baseline);
  return [{collection: "blueprint-folders", assetId: parent, expectedRevision: baseline.revision}];
}

export async function canDeleteBlueprintFolder(id: string) {
  if (!isOrangeBlueprintFolder(id)) return local.canDeleteBlueprintFolder(id);
  if (id === ORANGE_BLUEPRINT_ROOT) return false;
  const listing = await listBlueprintDirectory(id);
  return !listing.folders.length && !listing.blueprints.length;
}

export async function changeBlueprintFolder(folder: BlueprintLibraryFolder, name?: string) {
  if (!isOrangeBlueprintFolder(folder.folderId)) return name === undefined
    ? local.deleteBlueprintFolder(folder.folderId) : local.renameBlueprintFolder({folderId: folder.folderId, name});
  if (folder.folderId === ORANGE_BLUEPRINT_ROOT) throw new Error("酸橙云同步根目录不可修改。");
  const session = assertBlueprintCloudAccess();
  const id = businessFolderId(session, folder.folderId)!;
  const baseline = (folder as CloudEntry<BlueprintLibraryFolder>).cloudBaseline;
  verifySession(session, baseline);
  const original = local.normalizeBlueprintStorageEntry({...folder, folderId: id, parentFolderId: businessFolderId(session, folder.parentFolderId!)});
  if (!baseline || original?.kind !== "folder") throw new Error("酸橙云目录已改变，请重新打开。");
  const value = {...original, name: name ?? original.name, updatedAt: new Date().toISOString()};
  await submitOrangeBlueprintWrite({id: createUuid(), ...session, emptyFolderId: name === undefined ? id : undefined,
    conditions: baseline.parentCondition ? [{...baseline.parentCondition}] : [],
    changes: [{collection: "blueprint-folders", assetId: id, expectedRevision: baseline.revision, value, deleted: name === undefined}]});
  return value;
}

export async function deleteBlueprintRecord(record: BlueprintLibrarySummary) {
  if (!isOrangeBlueprintFolder(record.parentFolderId)) return local.deleteBlueprintDocument(record.blueprintId);
  const baseline = (record as CloudEntry<BlueprintLibraryRecord>).cloudBaseline;
  if (!baseline) throw new Error("请重新打开酸橙云蓝图。");
  verifySession(assertBlueprintCloudAccess(), baseline);
  await submitOrangeBlueprintWrite({id: createUuid(), accountKey: baseline.accountKey, sessionId: baseline.sessionId, conditions: baseline.parentCondition ? [{...baseline.parentCondition}] : [],
    changes: [{collection: "blueprints", assetId: record.blueprintId, expectedRevision: baseline.revision, value: null, deleted: true}]});
  return record;
}

export interface BlueprintSaveAttempt {
  id: string;
  updatedAt?: string;
  rejectedCreate?: OrangeCloudWrite;
}

registerOrangeCloudFallbackCheck("blueprint-local-create", async (receipt) => {
  if (typeof receipt !== "string") throw new Error("缺少改存事务标识。");
  return local.hasLocalBlueprintReceipt(receipt);
}, async (receipt) => {
  if (typeof receipt === "string") await local.clearLocalBlueprintReceipt(receipt);
});

registerOrangeCloudFinalizer("blueprint-move-out", async (op) => {
  const destination = local.normalizeBlueprintStorageEntry(op.beforeCommitData);
  if (destination?.kind !== "blueprint") throw new Error("缺少本地移出目标。");
  await local.saveMovedBlueprintIfAbsent(destination);
});

registerOrangeCloudFinalizer("blueprint-move-in", async (op, view) => {
  const source = local.normalizeBlueprintStorageEntry(op.finalizerData);
  const target = op.changes[0];
  if (source?.kind !== "blueprint" || !target) throw new Error("酸橙云移入操作缺少来源。");
  const current = asset(view, "blueprints", target.assetId);
  if (!current || current.deletedAt !== null || current.operationId !== op.id) {
    throw new Error("云端目标已改变，本地蓝图已保留。");
  }
  await local.removeMovedBlueprintIfUnchanged(source);
});

export async function saveLibraryBlueprint(
  document: BlueprintDocument, targetFolder: string | null, source: BlueprintLibraryRecord | null,
  attempt: BlueprintSaveAttempt, openedFolder?: BlueprintLibraryFolder | null,
) {
  const baseline = (source as CloudEntry<BlueprintLibraryRecord> | null)?.cloudBaseline;
  if (!isOrangeBlueprintFolder(targetFolder)) {
    if (!attempt.rejectedCreate && !baseline) {
      return local.saveBlueprintDocument(document, {parentFolderId: targetFolder});
    }
    const destination = local.normalizeBlueprintStorageEntry({
      ...document, blueprintId: attempt.id, kind: "blueprint", parentFolderId: targetFolder,
    });
    if (destination?.kind !== "blueprint") throw new Error("本地目标蓝图无效。");
    if (attempt.rejectedCreate) {
      const receipt = JSON.stringify([attempt.rejectedCreate.accountKey, attempt.rejectedCreate.id]);
      return saveOrangeCloudWriteLocally(attempt.rejectedCreate, () => local.saveMovedBlueprintIfAbsent(destination, receipt),
        {finalizer: "blueprint-local-create", data: receipt});
    }
    if (!baseline || !source) throw new Error("缺少云端来源，请重新打开蓝图。");
    const session = assertBlueprintCloudAccess();
    verifySession(session, baseline);
    await submitOrangeBlueprintWrite({id: attempt.id, ...session,
      beforeCommit: "blueprint-move-out", beforeCommitData: JSON.parse(JSON.stringify(destination)) as unknown,
      conditions: baseline.parentCondition ? [{...baseline.parentCondition}] : [],
      changes: [{collection: "blueprints", assetId: source.blueprintId, expectedRevision: baseline.revision, deleted: true, value: null}]});
    return destination;
  }
  const session = assertBlueprintCloudAccess();
  verifySession(session, baseline);
  const parent = businessFolderId(session, targetFolder!);
  const conditions = selectedParentConditions(session, parent, openedFolder);
  if (baseline?.parentCondition && baseline.parentCondition.assetId !== parent) conditions.push(baseline.parentCondition);
  const localSource = source && !baseline ? await local.readBlueprintRecord(source.blueprintId) : null;
  if (source && !baseline && (!localSource || localSource.updatedAt !== source.updatedAt || localSource.parentFolderId !== source.parentFolderId)) {
    throw new Error("本地蓝图已改变，请重新打开。");
  }
  const id = baseline ? document.blueprintId : attempt.id;
  const value = local.normalizeBlueprintStorageEntry({...document, blueprintId: id, kind: "blueprint", parentFolderId: parent});
  if (value?.kind !== "blueprint") throw new Error("蓝图数据无效。");
  const op: OrangeCloudWrite = {id: attempt.id, ...session,
    conditions: conditions.map(condition => ({...condition})),
    changes: [{collection: "blueprints", assetId: id, expectedRevision: baseline?.revision ?? null, value: JSON.parse(JSON.stringify(value)) as unknown}],
    ...(localSource ? {finalizer: "blueprint-move-in", finalizerData: localSource} : {})};
  try {
    await submitOrangeBlueprintWrite(op);
  } catch (error) {
    if (!source && error instanceof YituliuApiError && error.code === 10004) attempt.rejectedCreate = op;
    throw error;
  }
  return value;
}

export function unavailableBlueprintFolder(id: string): BlueprintLibraryFolder[] {
  const last = readFromLocalStorage<{folder: string | null; name?: string}>(lastFolderKey);
  const name = last?.folder === id && last.name ? last.name : "云端子目录";
  return id === ORANGE_BLUEPRINT_ROOT ? [root] : [root, {...root, folderId: id, name, parentFolderId: ORANGE_BLUEPRINT_ROOT}];
}
