import { isOrangeBlueprintWrite, resolveOrangeBlueprintConflict } from "@/shared/storage/orange-cloud-blueprint-conflicts";
import type { SyncAssetEntry, SyncAssetSource, SyncConflictDecision } from "@/domain/sync";
import { createUuid } from "@/domain/shared/uuid";
import { applyIndexedDbTransactionMutations, applyIndexedDbStoreMutations, readFromIndexedDb } from "@/shared/storage/browser-storage";
import { RECOVERY_DATABASE } from "@/shared/storage/storage-generation";
import { stringifyCanonicalJson } from "@/shared/storage/hash-utils";
import { checkOrangeCloudQuotaAfterSync, readOrangeCloudAccount, reportOrangeCloudError } from "@/shared/storage/orange-cloud-account";
import type { OrangeBusinessAccess, OrangeBusinessCollection, OrangeBusinessEdit, OrangeBusinessSelection } from "@/shared/storage/orange-cloud-business-access";
import {
  discardOrangeCloudWrite, listOrangeCloudPending, orangeCloudAssetKey, OrangeCloudConflictError,
  queueOrangeCloudCanvas, readOrangeCloudView, replaceOrangeCloudConflict, retryOrangeCloudChanges, subscribeOrangeCloudCommits,
  writeOrangeCloudChanges, type OrangeCloudAsset, type OrangeCloudChange, type OrangeCloudView, type OrangeCloudWrite,
} from "@/shared/storage/orange-cloud-data";

export const BUSINESS_COLLECTIONS: readonly OrangeBusinessCollection[] = [
  "custom-module-folders", "custom-modules", "module-canvas-folders", "module-canvases", "production-planning", "world-documents",
];

export type OrangeBusinessSource = Pick<SyncAssetSource, "id" | "listLocal" | "writeLocal" | "normalizeRemote" | "isRemoteVersionUnsupported">;
type AssetMap = Record<string, OrangeCloudAsset>;
type LocalMap = Map<string, OrangeBusinessEdit>;
type Session = Pick<OrangeCloudView, "accountKey" | "sessionId">;

interface Checkpoint extends Session {
  attached: boolean;
  blockSeedFor?: string;
  assets: AssetMap;
}

interface BusinessOptions {
  sources: readonly OrangeBusinessSource[];
  choose(changes: readonly OrangeCloudChange[], view: OrangeCloudView): Promise<readonly SyncConflictDecision[]>;
  pause(): void;
}

const checkpointLocation = { databaseName: RECOVERY_DATABASE, storeName: "orange-cloud-business", key: "v2:confirmed" };

function currentSession(): Session | null {
  const account = readOrangeCloudAccount();
  return account.canSync && account.accountKey && account.sessionId ? { accountKey: account.accountKey, sessionId: account.sessionId } : null;
}

function matches(left: Session | null, right: Session | null): boolean {
  return left?.accountKey === right?.accountKey && left?.sessionId === right?.sessionId;
}

function sameContent(left: OrangeBusinessEdit | undefined, right: OrangeCloudAsset | undefined): boolean {
  if (!left || left.deleted) return !right || right.deletedAt !== null;
  return !!right && right.deletedAt === null && stringifyCanonicalJson(left.value) === stringifyCanonicalJson(right.value);
}

function canvasBody(collection: OrangeBusinessCollection): boolean {
  return collection === "world-documents" || collection === "module-canvases";
}

/** 业务工作区只保留已确认的非蓝图副本和其版本。待提交意图由账号隔离的持久队列单独保管。 */
export function createOrangeCloudBusiness(options: BusinessOptions): OrangeBusinessAccess & {
  activate(): Promise<OrangeCloudView | undefined>; syncNow(verified?: OrangeCloudView): Promise<void>; dispose(): void;
} {
  const sources = new Map(options.sources.filter(source => BUSINESS_COLLECTIONS.some(id => source.id === id)).map(source => [source.id, source]));
  let checkpoint: Checkpoint | null = null;
  let loaded = false;
  let legacyAttachedOwner: string | undefined;
  let readySession: Session | null = null;
  let disposed = false;
  const editingRevisions = new Map<string, number | null>();
  const ownCommits = new Map<string, string>();
  const incomingCanvas = new Map<string, { scope: Session; change: OrangeCloudChange }>();
  let tail: Promise<unknown> = Promise.resolve();
  let persistTail: Promise<unknown> = Promise.resolve();

  function serialized<T>(task: () => Promise<T>): Promise<T> {
    const result = tail.then(task, task);
    tail = result.catch(() => undefined);
    return result;
  }

  function assertActive(scope: Session): void {
    if (disposed || !matches(currentSession(), scope)) throw new Error("酸橙云同步已停用或账号已切换。");
  }

  function persist(): Promise<unknown> {
    if (!checkpoint) return Promise.resolve();
    const snapshot = { ...checkpoint, assets: { ...checkpoint.assets } };
    const write = async () => {
      const saved = await applyIndexedDbStoreMutations(checkpointLocation, [
        { type: "put", key: checkpointLocation.key, value: snapshot },
        { type: "put", key: "v2:account:" + snapshot.accountKey, value: snapshot },
      ], { strict: true });
      if (!saved) throw new Error("无法保存酸橙云已确认副本。");
    };
    persistTail = persistTail.then(write, write);
    return persistTail;
  }

  async function localEntries(collections: readonly OrangeBusinessCollection[], assetId?: string): Promise<LocalMap> {
    const map: LocalMap = new Map();
    for (const collection of collections) {
      const source = sources.get(collection);
      if (!source) continue;
      for (const entry of await source.listLocal()) {
        if (entry.deletedAt !== null || (assetId !== undefined && entry.id !== assetId)) continue;
        map.set(orangeCloudAssetKey(collection, entry.id), { collection, assetId: entry.id, value: entry.value });
      }
    }
    return map;
  }

  async function materialize(local: LocalMap, remote: Readonly<AssetMap>, collections: readonly OrangeBusinessCollection[], assetId: string | undefined,
    guard: () => void, pending: ReadonlyMap<string, OrangeCloudChange> = new Map(), keysInScope?: ReadonlySet<string>): Promise<void> {
    const selected = new Set<string>(collections);
    const keys = [...new Set([...local.keys(), ...Object.keys(remote), ...pending.keys(), ...incomingCanvas.keys()])];
    const collectionAt = (key: string) => (pending.get(key) ?? remote[key] ?? local.get(key) ?? incomingCanvas.get(key)?.change)?.collection;
    const rank = (key: string) => BUSINESS_COLLECTIONS.findIndex(id => id === collectionAt(key));
    // 先落目录，再落引用目录的模块与画布，防止本地规范化时丢失所属目录。
    for (const key of keys.sort((left, right) => rank(left) - rank(right))) {
      guard();
      if (keysInScope && !keysInScope.has(key)) continue;
      const previous = local.get(key);
      const confirmed = remote[key];
      const editing = incomingCanvas.get(key);
      const draft = editing && matches(readySession, editing.scope) && matches(currentSession(), editing.scope)
        ? editing.change : pending.get(key);
      const item = draft ?? confirmed ?? previous;
      if (!item || !selected.has(item.collection) || (assetId !== undefined && item.assetId !== assetId)) continue;
      const source = sources.get(item.collection);
      if (!source) continue;
      const deleted = draft ? draft.deleted === true : !confirmed || confirmed.deletedAt !== null;
      const raw = draft ? draft.value : confirmed?.value;
      if (deleted && !previous) continue;
      if (!deleted && source.isRemoteVersionUnsupported?.(raw)) throw new Error("酸橙云数据由更新版本创建，请更新应用后再打开。");
      if (!deleted && raw === undefined) throw new Error("酸橙云业务正文未就绪，已保留本机副本。");
      const value = deleted ? previous?.value : source.normalizeRemote ? source.normalizeRemote(raw) : raw;
      if (!deleted && value == null) throw new Error("酸橙云业务数据格式无效，已保留本机副本。");
      if (!deleted && previous && stringifyCanonicalJson(previous.value) === stringifyCanonicalJson(value)) continue;
      const entry: SyncAssetEntry = { id: item.assetId, value, deletedAt: deleted ? confirmed?.deletedAt ?? new Date().toISOString() : null };
      await source.writeLocal(entry);
    }
    guard();
  }

  function remember(view: OrangeCloudView, collections: readonly OrangeBusinessCollection[], assetId?: string,
    pending: ReadonlyMap<string, OrangeCloudChange> = new Map(), keysInScope?: ReadonlySet<string>): void {
    if (!checkpoint || !matches(checkpoint, view)) return;
    const selected = new Set<string>(collections);
    const accepted = (asset: OrangeCloudAsset) => (!keysInScope || keysInScope.has(orangeCloudAssetKey(asset.collection, asset.assetId))) && selected.has(asset.collection) && (assetId === undefined || asset.assetId === assetId);
    for (const [key, asset] of Object.entries(checkpoint.assets)) {
      if (!accepted(asset) || view.assets[key]) continue;
      delete checkpoint.assets[key];
      const draft = pending.get(key) ?? incomingCanvas.get(key)?.change;
      if (draft) {
        editingRevisions.set(key, draft.expectedRevision);
        if (draft.expectedRevision !== null) reportOrangeCloudError("酸橙云中的同一项已移除，本机工作稿已保留。");
      } else editingRevisions.delete(key);
    }
    for (const [key, asset] of Object.entries(view.assets)) {
      if (!accepted(asset)) continue;
      checkpoint.assets[key] = asset;
      const draft = pending.get(key) ?? incomingCanvas.get(key)?.change;
      editingRevisions.set(key, draft ? draft.expectedRevision : asset.revision);
      if (draft && draft.expectedRevision !== asset.revision && (!asset.operationId || asset.operationId !== ownCommits.get(key))) {
        reportOrangeCloudError("酸橙云中的同一项已有修改，本机工作稿已保留。");
      }
    }
  }

  const unsubscribe = subscribeOrangeCloudCommits((id, view) => {
    if (!checkpoint || !matches(currentSession(), view) || !matches(checkpoint, view)) return;
    for (const [key, asset] of Object.entries(view.assets)) {
      if (asset.operationId === id && sources.has(asset.collection)) {
        checkpoint.assets[key] = asset;
        ownCommits.set(key, id);
        editingRevisions.set(key, asset.revision);
        if (asset.collection === "module-canvases") {
          const collection = asset.collection;
          void serialized(async () => {
            if (disposed || !matches(currentSession(), view) || !matches(checkpoint, view)) return;
            const local = await localEntries([collection], asset.assetId);
            const pending = await drafts();
            // 新稿已确认后迟到的旧回执不能写回旧的模块画布。
            if (checkpoint?.assets[key]?.operationId !== id) return;
            await materialize(local, view.assets, [collection], asset.assetId, () => assertActive(view), pending);
          }).catch(error => { if (matches(currentSession(), view)) reportOrangeCloudError(String(error)); });
        }
      }
    }
    void persist().catch(error => reportOrangeCloudError(String(error)));
  });

  async function drafts(): Promise<Map<string, OrangeCloudChange>> {
    const pending = new Map<string, OrangeCloudChange>();
    for (const write of await listOrangeCloudPending()) {
      for (const change of write.changes) if (sources.has(change.collection)) pending.set(orangeCloudAssetKey(change.collection, change.assetId), change);
    }
    return pending;
  }

  async function resolveRejected(scope: Session, changes: readonly OrangeCloudChange[], conflict: OrangeCloudConflictError): Promise<OrangeCloudView> {
    const view = await readOrangeCloudView({items: changes});
    assertActive(scope);
    const keys = new Set(conflict.items.map(item => orangeCloudAssetKey(item.collection, item.assetId)));
    const choices = await options.choose(changes.filter(item => keys.has(orangeCloudAssetKey(item.collection, item.assetId))), view);
    assertActive(scope);
    if (choices.some(item => item.resolution === "pause") || !choices.length) {
      options.pause();
      throw new Error("酸橙云冲突尚未解决，已暂停同步并保留修改。");
    }
    const edits: OrangeCloudChange[] = [];
    const fromRemote: OrangeCloudChange[] = [];
    for (const change of changes) {
      const key = orangeCloudAssetKey(change.collection, change.assetId);
      const choice = choices.find(item => item.adapterId === change.collection && item.assetId === change.assetId);
      if (choice?.resolution === "use-remote") fromRemote.push(change);
      else edits.push(choice ? { ...change, expectedRevision: view.assets[key]?.revision ?? null } : change);
    }
    let result = view;
    if (edits.length) {
      try { result = await replaceOrangeCloudConflict(conflict.operationId, { ...scope, id: createUuid(), changes: edits }); }
      catch (error) {
        if (!(error instanceof OrangeCloudConflictError)) throw error;
        result = await resolveRejected(scope, edits, error);
      }
    } else await discardOrangeCloudWrite(conflict.operationId);
    if (fromRemote.length && edits.length) result = await readOrangeCloudView({items: changes});
    for (const item of fromRemote) {
      const collection = item.collection as OrangeBusinessCollection;
      const local = await localEntries([collection], item.assetId);
      await materialize(local, result.assets, [collection], item.assetId, () => assertActive(scope));
      remember(result, [collection], item.assetId);
    }
    await persist();
    return result;
  }

  async function commit(scope: Session, changes: readonly OrangeCloudChange[]): Promise<OrangeCloudView> {
    const signature = stringifyCanonicalJson(changes);
    const pending = (await listOrangeCloudPending()).find(write => !write.requireEmpty && !write.finalizer &&
      stringifyCanonicalJson(write.changes) === signature);
    const operation: OrangeCloudWrite = { ...scope, id: pending?.id ?? createUuid(), changes };
    try { return await writeOrangeCloudChanges(operation); }
    catch (error) {
      if (!(error instanceof OrangeCloudConflictError)) throw error;
      return resolveRejected(scope, changes, error);
    }
  }

  async function completeBusinessView(view: OrangeCloudView, collections: readonly OrangeBusinessCollection[] = BUSINESS_COLLECTIONS,
    assetId?: string, keysInScope?: ReadonlySet<string>): Promise<OrangeCloudView> {
    const selected = new Set<string>(collections);
    const needsBody = (asset: OrangeCloudAsset) => sources.has(asset.collection) && selected.has(asset.collection)
      && (!keysInScope || keysInScope.has(orangeCloudAssetKey(asset.collection, asset.assetId)))
      && (assetId === undefined || assetId === asset.assetId) && asset.deletedAt === null && asset.value === undefined;
    const assets = { ...view.assets };
    const missing: OrangeCloudAsset[] = [];
    for (const [key, asset] of Object.entries(assets)) {
      if (!needsBody(asset)) continue;
      const cached = checkpoint?.accountKey === view.accountKey ? checkpoint.assets[key] : undefined;
      if (cached?.revision === asset.revision && cached.contentHash === asset.contentHash && cached.value !== undefined) {
        assets[key] = { ...asset, value: cached.value };
      } else missing.push(asset);
    }
    if (!missing.length) return { ...view, assets };
    // 首次接管工作区或停用后恢复需要完整的非蓝图本地副本，仅下载未持有的已发布版本。
    const fetched = await readOrangeCloudView({items: missing});
    assertActive(view);
    const combined = { ...fetched.assets };
    for (const [key, asset] of Object.entries(combined)) {
      const previous = assets[key];
      if (asset.value === undefined && previous?.revision === asset.revision && previous.contentHash === asset.contentHash) {
        combined[key] = { ...asset, value: previous.value };
      }
    }
    if (!keysInScope && Object.values(combined).some(needsBody)) {
      throw new Error("酸橙云接管期间其他设备已更新工作区，请重新同步。");
    }
    return { ...fetched, assets: combined };
  }

  async function activate(scope = currentSession()): Promise<OrangeCloudView | undefined> {
    if (!loaded) {
      if (!scope && typeof indexedDB === "undefined") return;
      checkpoint = await readFromIndexedDb<Checkpoint>(checkpointLocation, { strict: true });
      if (!checkpoint) {
        // 旧副本只提取归属，不能把其中的正文、基线或待写意图带到新清单。
        const legacy = await readFromIndexedDb<Pick<Checkpoint, "accountKey" | "attached">>(
          {...checkpointLocation, key: "confirmed"}, {strict: true});
        if (legacy?.attached) legacyAttachedOwner = legacy.accountKey;
      }
      loaded = true;
    }
    if (!scope && !checkpoint?.attached) { readySession = null; return; }
    if (scope && matches(readySession, scope)) return;
    if (checkpoint?.attached && !matches(checkpoint, scope)) {
      // 显式登出形成普通本机副本；直接切号不把前一会话的内容用于初始化新账号。
      if (scope && checkpoint.accountKey !== scope.accountKey) checkpoint.blockSeedFor = scope.accountKey;
      const guard = () => { if (disposed || (scope && !matches(currentSession(), scope))) throw new Error("酸橙云账号已切换。"); };
      const local = await localEntries(BUSINESS_COLLECTIONS);
      await materialize(local, checkpoint.assets, BUSINESS_COLLECTIONS, undefined, guard);
      checkpoint.attached = false;
      await persist();
    }
    readySession = null;
    ownCommits.clear();
    editingRevisions.clear();
    incomingCanvas.clear();
    if (!scope) return;
    assertActive(scope);
    let view = await readOrangeCloudView();
    const local = await localEntries(BUSINESS_COLLECTIONS);
    assertActive(scope);
    const copyKey = (owner: string) => "v2:local-work:" + owner;
    if (legacyAttachedOwner && !checkpoint) {
      // 接管 B 的工作区之前，先把 A 实际工作存储的非蓝图内容放回 A 的账号范围。
      // AI-CORRECTION 2026-12-04: A 自身已有新清单时，首次接管同样必须保全实际工作数据。
      // 同账号多标签页或物化中断后再次启动时，首个快照不可被已部分覆盖的工作区替换。
      const key = copyKey(legacyAttachedOwner);
      const {storeName} = checkpointLocation;
      const preserved = await applyIndexedDbTransactionMutations(checkpointLocation,
        [{storeName, operations: [{type: "put", key, value: [...local.values()]}]}], {strict: true},
        {expectedValues: [{storeName, key, value: null}, {storeName, key: checkpointLocation.key, value: null}]});
      if (!preserved && !(await readFromIndexedDb({...checkpointLocation, key}, {strict: true}))) {
        throw new Error("工作区归属已改变，请重新打开后切换酸橙云账号。");
      }
      assertActive(scope);
    }
    const previous = checkpoint?.accountKey === scope.accountKey ? checkpoint : null;
    const known = previous ?? await readFromIndexedDb<Checkpoint>({ ...checkpointLocation, key: "v2:account:" + scope.accountKey }, { strict: true });
    const preserved = !known
      ? await readFromIndexedDb<OrangeBusinessEdit[]>({...checkpointLocation, key: copyKey(scope.accountKey)}, {strict: true})
      : null;
    const canSeedCurrent = (!legacyAttachedOwner || legacyAttachedOwner === scope.accountKey) && checkpoint?.blockSeedFor !== scope.accountKey;
    const seed = preserved ?? (canSeedCurrent ? [...local.values()] : []);
    const initialization = (await listOrangeCloudPending()).find(write => write.requireEmpty);
    if (initialization && view.recordId !== null) {
      // 首次写入可能丢回执，也可能由其他设备先建库。两者都无需拿本机初始副本再覆盖。
      // AI-REMOVED 2026-12-04:
      // Reason: 末次操作 ID 无法证明旧初始化操作未提交。
      // Trigger: REQ-020 回执未知时保留待写。
      // Evidence: 其他客户端可改写同项的末次操作标识。
      // Replacement: 下方按发布回执核实。
      // Risk: Low
      // Human Review: Required
      // Original code:
      // if (initialization.changes.every(change => view.assets[orangeCloudAssetKey(change.collection, change.assetId)]?.operationId === initialization.id)) {
      //   view = await writeOrangeCloudChanges({ ...initialization, ...scope });
      // } else await discardOrangeCloudWrite(initialization.id);
      try { view = await writeOrangeCloudChanges({...initialization, ...scope}); }
      catch (error) {
        // 确切前提冲突允许放弃初始化；结果未知由日志保留，等可核实后再继续。
        if (!(error instanceof OrangeCloudConflictError)) throw error;
        await discardOrangeCloudWrite(initialization.id);
        view = await readOrangeCloudView();
      }
    } else if (!known && view.recordId === null && (initialization || seed.length)) {
      const operation = initialization ? { ...initialization, ...scope } : { ...scope, id: createUuid(), requireEmpty: true,
        changes: seed.map(edit => ({ ...edit, expectedRevision: null })) };
      try { view = await writeOrangeCloudChanges(operation); }
      catch (error) {
        if (!(error instanceof OrangeCloudConflictError)) throw error;
        await discardOrangeCloudWrite(operation.id);
        view = await readOrangeCloudView();
      }
    }
    assertActive(scope);
    view = await completeBusinessView(view);
    if (preserved && view.recordId !== null) {
      const conflicts: OrangeCloudChange[] = [];
      for (const item of preserved) {
        const remote = view.assets[orangeCloudAssetKey(item.collection, item.assetId)];
        if (!sameContent(item, remote)) conflicts.push({...item, expectedRevision: remote?.revision ?? null});
      }
      if (conflicts.length) {
        const choices = await options.choose(conflicts, view);
        assertActive(scope);
        const localChanges: OrangeCloudChange[] = [];
        for (const change of conflicts) {
          const choice = choices.find(item => item.adapterId === change.collection && item.assetId === change.assetId);
          if (!choice || choice.resolution === "pause") {
            options.pause();
            throw new Error("已暂停同步，本账号的本机工作副本已保留。");
          }
          if (choice.resolution === "use-local") localChanges.push(change);
        }
        if (localChanges.length) view = await completeBusinessView(await commit(scope, localChanges));
      }
    }
    const pending = await drafts();
    if (previous && !previous.attached) {
      const edits: OrangeCloudChange[] = [];
      for (const key of new Set([...Object.keys(previous.assets), ...local.keys()])) {
        const old = previous.assets[key];
        const item = local.get(key);
        const identity = item ?? old;
        if (!identity || sameContent(item, old) || sameContent(item, view.assets[key])) continue;
        const change = { collection: identity.collection, assetId: identity.assetId, value: item ? item.value : old?.value,
          deleted: !item, expectedRevision: old?.revision ?? null };
        const priorDraft = pending.get(key);
        if (priorDraft && priorDraft.deleted === change.deleted && stringifyCanonicalJson(priorDraft.value) === stringifyCanonicalJson(change.value)) continue;
        // 停用前的待写继续保留在原日志。另一份本地编辑具有独立操作 ID 和原始版本。
        if (!priorDraft && item && change.expectedRevision !== null && canvasBody(item.collection) && change.expectedRevision === (view.assets[key]?.revision ?? null)) {
          queueOrangeCloudCanvas({ ...scope, id: createUuid(), changes: [change] });
          pending.set(key, change);
        } else edits.push(change);
      }
      if (edits.length) {
        view = await completeBusinessView(await commit(scope, edits));
        for (const edit of edits) pending.delete(orangeCloudAssetKey(edit.collection, edit.assetId));
      }
    }
    assertActive(scope);
    await materialize(local, view.assets, BUSINESS_COLLECTIONS, undefined, () => assertActive(scope), pending);
    checkpoint = { ...scope, attached: true, assets: {} };
    remember(view, BUSINESS_COLLECTIONS, undefined, pending);
    await persist();
    assertActive(scope);
    legacyAttachedOwner = undefined;
    readySession = scope;
    return view;
  }

  async function refresh(collections: readonly OrangeBusinessCollection[], assetId?: string): Promise<OrangeCloudView> {
    const scope = currentSession();
    if (!scope) throw new Error("酸橙云同步当前不可用。");
    if (assetId !== undefined && collections.some(collection => collection === "custom-modules" || collection === "module-canvases")) {
      return refreshSelected(() => collections.map(collection => ({collection, assetId})));
    }
    await activate();
    assertActive(scope);
    const view = await completeBusinessView(await readOrangeCloudView(), collections, assetId);
    const local = await localEntries(collections, assetId);
    const pending = await drafts();
    await materialize(local, view.assets, collections, assetId, () => assertActive(scope), pending);
    remember(view, collections, assetId, pending);
    await persist();
    return view;
  }

  async function refreshSelected(select: OrangeBusinessSelection, verified?: OrangeCloudView): Promise<OrangeCloudView> {
    const scope = currentSession();
    if (!scope || (verified && !matches(scope, verified))) throw new Error("酸橙云账号已切换。");
    await activate(scope);
    assertActive(scope);
    let view = verified ?? await readOrangeCloudView();
    const pending = await drafts();
    const selectedTargets = (snapshot: OrangeCloudView) => {
      const requested = [...select(snapshot, pending)];
      for (const {collection, assetId} of [...requested]) {
        if (collection !== "custom-modules" && collection !== "module-canvases") continue;
        const parent = snapshot.assets[orangeCloudAssetKey(collection, assetId)]?.moduleSummary?.folderId;
        if (parent) requested.push({collection: collection === "custom-modules" ? "custom-module-folders" : "module-canvas-folders", assetId: parent});
      }
      return requested;
    };
    for (let attempt = 0; attempt < 4; attempt++) {
      const requested = selectedTargets(view);
      const keys = new Set(requested.map(item => orangeCloudAssetKey(item.collection, item.assetId)));
      view = await completeBusinessView(view, BUSINESS_COLLECTIONS, undefined, keys);
      assertActive(scope);
      const latest = selectedTargets(view);
      if (latest.some(item => {
        const key = orangeCloudAssetKey(item.collection, item.assetId);
        const asset = view.assets[key];
        return !keys.has(key) || (asset?.deletedAt === null && asset.value === undefined);
      })) continue;
      const collections = [...new Set(latest.map(item => item.collection))];
      const selected = new Set(latest.map(item => orangeCloudAssetKey(item.collection, item.assetId)));
      const local = await localEntries(collections);
      await materialize(local, view.assets, collections, undefined, () => assertActive(scope), pending, selected);
      remember(view, collections, undefined, pending, selected);
      await persist();
      assertActive(scope);
      return view;
    }
    throw new Error("酸橙云依赖在读取期间持续变化，请重新打开。");
  }

  const run = <T>(scope: Session | null, task: () => Promise<T>): Promise<T> => serialized(async () => {
    if (scope) assertActive(scope);
    try { return await task(); }
    catch (error) {
      if (matches(currentSession(), scope)) reportOrangeCloudError(error instanceof Error ? error.message : String(error));
      throw error;
    }
  });
  return {
    activate: () => {
      const scope = currentSession();
      return run(scope, () => activate(scope));
    },
    refreshSelected: (select, verified) => run(currentSession(), () => refreshSelected(select, verified)),
    refresh: (collections, assetId) => run(currentSession(), async () => { await refresh(collections, assetId); }),
    save: edits => {
      const scope = currentSession();
      const version = (edit: OrangeBusinessEdit) => {
        const key = orangeCloudAssetKey(edit.collection, edit.assetId);
        return editingRevisions.has(key) ? editingRevisions.get(key)! : checkpoint?.assets[key]?.revision ?? null;
      };
      const changes = edits.map(edit => ({ ...edit, expectedRevision: version(edit) }));
      const background = edits.every(edit => canvasBody(edit.collection) && !edit.deleted && !edit.foreground);
      if (scope && background && changes.every(change => change.expectedRevision !== null) && matches(readySession, scope)) {
        // 编辑事件发生时固定基线和正文，避免较早启动的下载覆盖正在编辑的画布。
        for (const change of changes) incomingCanvas.set(orangeCloudAssetKey(change.collection, change.assetId), { scope, change });
      }
      return run(scope, async () => {
        if (!scope) throw new Error("酸橙云同步已停用。");
        const alreadyReady = matches(scope, readySession);
        await activate();
        assertActive(scope);
        if (!alreadyReady) for (const change of changes) change.expectedRevision = version(change);
        if (background && changes.every(change => change.expectedRevision !== null)) {
          for (const change of changes) {
            const key = orangeCloudAssetKey(change.collection, change.assetId);
            queueOrangeCloudCanvas({ ...scope, id: createUuid(), changes: [change] });
            if (incomingCanvas.get(key)?.change === change) incomingCanvas.delete(key);
          }
          return;
        }
        let result = await commit(scope, changes);
        for (const edit of edits) {
          result = await completeBusinessView(result, [edit.collection], edit.assetId);
          const local = await localEntries([edit.collection], edit.assetId);
          await materialize(local, result.assets, [edit.collection], edit.assetId, () => assertActive(scope));
          remember(result, [edit.collection], edit.assetId);
        }
        await persist();
      });
    },
    syncNow: verified => run(currentSession(), async () => {
      const scopeAtStart = currentSession();
      const view = verified && matches(verified, scopeAtStart) ? verified : await refresh(BUSINESS_COLLECTIONS).catch(async error => {
        if (scopeAtStart && matches(currentSession(), scopeAtStart)) await checkOrangeCloudQuotaAfterSync();
        throw error;
      });
      for (;;) {
        try { await retryOrangeCloudChanges(view); return; }
        catch (error) {
          if (!(error instanceof OrangeCloudConflictError)) throw error;
          const op = (await listOrangeCloudPending()).find(write => write.id === error.operationId);
          const scope = currentSession();
          if (!scope || !op) throw error;
          if (isOrangeBlueprintWrite(op)) {
            await resolveOrangeBlueprintConflict(op, error);
          } else {
            if (op.changes.some(change => !sources.has(change.collection))) throw error;
            await resolveRejected(scope, op.changes, error);
          }
        }
      }
    }),
    dispose: () => { disposed = true; unsubscribe(); },
  };
}
