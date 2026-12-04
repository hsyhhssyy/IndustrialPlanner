import { createSha256CanonicalHash, createStableJsonHash } from '@/shared/storage/hash-utils';
import { finishOrangeCloudLocalStep, OrangeCloudConflictError, orangeCloudAssetKey, type OrangeCloudReadSelection, type OrangeCloudAsset, type OrangeCloudChange, type OrangeCloudView } from '@/shared/storage/orange-cloud-data';
import { YituliuApiError } from '@/shared/storage/yituliu-session';
import { RemoteWriteConflictError } from '../remote-types';
import type { OrangeCloudJournalEntry } from './orange-cloud-journal';
import { canvasModuleIds, collectRetiredBodies, readBody, readRecord, writeRecord, type RecordState, type YituliuTransport } from './yituliu-remote';

export interface OrangeCloudScope { readonly accountKey: string; readonly sessionId: string }

function hashOf(value: unknown, previous: string | null | undefined): Promise<string> | string {
  return previous?.startsWith('sha256:') ? createSha256CanonicalHash(value) : createStableJsonHash(value);
}

function sameCanvasLineage(asset: RecordState['snapshot']['assets'][string] | undefined, entry: OrangeCloudJournalEntry): boolean {
  return entry.canvas !== undefined && asset?.canvasGeneration?.id === entry.canvas.id;
}

/** 识别本次请求或同一画布在它之后的提交，承接服务端已落库但客户端丢失回执的情况。 */
async function applied(record: RecordState, entry: OrangeCloudJournalEntry): Promise<boolean> {
  const receipt = record.snapshot.receipts?.[entry.op.id];
  if (receipt && receipt === await createSha256CanonicalHash(entry.op.changes)) return true;
  for (const change of entry.op.changes) {
    const asset = record.snapshot.assets[orangeCloudAssetKey(change.collection, change.assetId)];
    if (!asset) return false;
    if (entry.canvas && sameCanvasLineage(asset, entry) && asset.canvasGeneration!.sequence > entry.canvas.sequence) continue;
    if (asset.operationId !== entry.op.id || (asset.deletedAt !== null) !== Boolean(change.deleted)) return false;
    if (!change.deleted && await hashOf(change.value, asset.contentHash) !== asset.contentHash) return false;
  }
  return entry.op.changes.length > 0;
}

/** 对照最新清单和整批最终意图，检查此次新建的引用以及此次删除的目标。 */
function moduleRelationConflicts(record: RecordState, changes: readonly OrangeCloudChange[]): OrangeCloudChange[] {
  const assets = record.snapshot.assets;
  const edits = new Map(changes.map(change => [orangeCloudAssetKey(change.collection, change.assetId), change]));
  const removed = new Map<string, OrangeCloudChange>();
  const conflicts = new Set<OrangeCloudChange>();
  for (const [key, change] of edits) {
    if (change.deleted && (change.collection === 'custom-module-folders' || change.collection === 'module-canvas-folders' ||
        change.collection === 'custom-modules')) removed.set(key, change);
  }

  const removedCanvases = [...edits.values()].filter(change => change.collection === 'module-canvases' && change.deleted &&
    assets[orangeCloudAssetKey(change.collection, change.assetId)]?.deletedAt === null);
  if (removedCanvases.length && ![...edits.values()].some(change => change.collection === 'module-canvases' && !change.deleted)) {
    const keepsCanvas = Object.entries(assets).some(([key, asset]) =>
      asset.collection === 'module-canvases' && asset.deletedAt === null && !edits.has(key));
    if (!keepsCanvas) removedCanvases.forEach(change => conflicts.add(change));
  }

  function checkTarget(key: string, source: OrangeCloudChange | undefined, newReference: boolean, allowExternal: boolean) {
    const deletion = removed.get(key);
    if (deletion) {
      conflicts.add(deletion);
      return;
    }
    if (!source || !newReference || edits.has(key)) return;
    const target = assets[key];
    // 系统和推荐模块没有云端自定义模块记录；曾被删除的自定义模块则有墓碑。
    if (target ? target.deletedAt !== null : !allowExternal) conflicts.add(source);
  }

  for (const [key, change] of edits) {
    if (change.deleted || (change.collection !== 'custom-modules' && change.collection !== 'module-canvases')) continue;
    const previous = assets[key]?.moduleSummary;
    const value = change.value as { folderId?: unknown; stages?: unknown } | null;
    const folderCollection = change.collection === 'custom-modules' ? 'custom-module-folders' : 'module-canvas-folders';
    if (typeof value?.folderId === 'string') {
      checkTarget(orangeCloudAssetKey(folderCollection, value.folderId), change, value.folderId !== previous?.folderId, false);
    }
    if (change.collection === 'module-canvases') {
      const priorIds = new Set(previous?.moduleIds);
      for (const id of canvasModuleIds(value?.stages)) {
        checkTarget(orangeCloudAssetKey('custom-modules', id), change, !priorIds.has(id), true);
      }
    }
  }

  // 没有删除目标时无需枚举其他资产。更新或删除的子项已按最终稿检查。
  if (removed.size) for (const [key, asset] of Object.entries(assets)) {
    if (edits.has(key) || asset.deletedAt !== null || !asset.moduleSummary) continue;
    const { folderId, moduleIds } = asset.moduleSummary;
    if (folderId) {
      const collection = asset.collection === 'custom-modules' ? 'custom-module-folders' : 'module-canvas-folders';
      checkTarget(orangeCloudAssetKey(collection, folderId), undefined, false, false);
    }
    if (asset.collection === 'module-canvases') for (const id of moduleIds ?? []) {
      checkTarget(orangeCloudAssetKey('custom-modules', id), undefined, false, true);
    }
  }
  return [...conflicts];
}

function checkPreconditions(record: RecordState, entry: OrangeCloudJournalEntry): void {
  const { op } = entry;
  const assets = record.snapshot.assets;
  if (op.requireEmpty && record.id !== null) throw new OrangeCloudConflictError(op.id, op.changes);
  if (op.emptyFolderId && Object.values(assets).some(asset => {
    if (asset.deletedAt !== null || (asset.collection !== 'blueprints' && asset.collection !== 'blueprint-folders')) return false;
    const value = (asset.blueprintSummary ?? asset.value) as { parentFolderId?: unknown } | null;
    return value?.parentFolderId === op.emptyFolderId;
  })) throw new OrangeCloudConflictError(op.id, op.changes);

  const conflicts = (op.conditions ?? []).filter(condition =>
    (assets[orangeCloudAssetKey(condition.collection, condition.assetId)]?.revision ?? null) !== condition.expectedRevision);
  for (const change of op.changes) {
    const asset = assets[orangeCloudAssetKey(change.collection, change.assetId)];
    if ((asset?.revision ?? null) === change.expectedRevision) continue;
    // 同一编辑序列的下一稿可以接着已经确认的上一稿写入；其他标签页和设备的编辑有独立序列。
    if (entry.canvas && sameCanvasLineage(asset, entry) && asset!.canvasGeneration!.sequence < entry.canvas.sequence) continue;
    conflicts.push(change);
  }
  if (conflicts.length) throw new OrangeCloudConflictError(op.id, conflicts);
  const relations = moduleRelationConflicts(record, op.changes);
  if (relations.length) throw new OrangeCloudConflictError(op.id, relations);
}

export class OrangeCloudRecord {
  private cache: RecordState | undefined;
  private counter = 0;
  private readonly pendingRetirement = new Map<string, { original: RecordState; receipt: string }>();
  private lastRead = 0;

  constructor(readonly scope: OrangeCloudScope, private readonly transport: YituliuTransport) {}

  private remember(state: RecordState, request: number): RecordState {
    this.transport.assertActive();
    // 先发出的 GET 可以晚于本机另一笔已确认写入返回。
    if (this.cache && request < this.lastRead &&
        (this.cache.id !== state.id || this.cache.snapshot.revision >= state.snapshot.revision)) return this.cache;
    this.lastRead = Math.max(this.lastRead, request);
    this.cache = state;
    return state;
  }

  async read(): Promise<RecordState> {
    this.transport.assertActive();
    const request = ++this.counter;
    const state = await readRecord(this.transport, this.cache);
    if (state !== this.cache) {
      for (const asset of Object.values(state.snapshot.assets)) {
        if (!asset.body && asset.deletedAt === null && await hashOf(asset.value, asset.contentHash) !== asset.contentHash) {
          throw new Error('酸橙云快照的业务内容校验失败。');
        }
      }
    }
    return this.remember(state, request);
  }

  view(record: RecordState): OrangeCloudView {
    // 业务编辑方可以修改自己的正文，但不能通过返回值改写后续校验要复用的快照。
    return { ...this.scope, recordId: record.id, indexBytesByCollection: { ...record.indexBytesByCollection }, assets: structuredClone(record.snapshot.assets) as Record<string, OrangeCloudAsset> };
  }

  async readView(selection?: OrangeCloudReadSelection): Promise<OrangeCloudView> {
    let record = await this.read();
    for (let attempt = 0; attempt < 4; attempt++) {
      const view = this.view(record);
      const assets = { ...view.assets };
      try {
        for (const [key, item] of Object.entries(assets)) {
          const indexed = record.snapshot.assets[key]!;
          if (!indexed.body || (!selection?.collections?.includes(item.collection) &&
              !selection?.items?.some(ref => ref.collection === item.collection && ref.assetId === item.assetId))) continue;
          assets[key] = { ...item, value: await readBody(this.transport, indexed) };
        }
        this.transport.assertActive();
        return { ...view, assets };
      } catch (error) {
        const latest = await this.read();
        if (latest.hash === record.hash) throw error;
        record = latest;
      }
    }
    throw new Error('酸橙云正文持续变化，请重新打开。');
  }

  private async verifyApplied(state: RecordState, entry: OrangeCloudJournalEntry): Promise<boolean> {
    if (!await applied(state, entry)) return false;
    const pending = this.pendingRetirement.get(entry.op.id);
    if (pending && pending.receipt === state.snapshot.receipts?.[entry.op.id]) {
      await collectRetiredBodies(this.transport, pending.original, state, Object.keys(pending.original.snapshot.assets));
      this.pendingRetirement.delete(entry.op.id);
    }
    this.transport.assertActive();
    return true;
  }

  async inspect(entry: OrangeCloudJournalEntry): Promise<{ state: RecordState; result: 'confirmed' | 'conflict' | 'pending' }> {
    const state = await this.read();
    if (await this.verifyApplied(state, entry)) return { state, result: 'confirmed' };
    try { checkPreconditions(state, entry); }
    catch (error) {
      if (error instanceof OrangeCloudConflictError) {
        if (entry.phase === 'sent') throw new Error('酸橙云提交结果仍待核实。');
        return { state, result: 'conflict' };
      }
      throw error;
    }
    return { state, result: 'pending' };
  }

  async commit(entry: OrangeCloudJournalEntry, beforeSend: () => Promise<void>, afterCasRejected?: () => Promise<void>): Promise<RecordState> {
    const staged = new Map<string, { body: { id: number; name: string }; bodyBytes: number }>();
    for (let attempt = 0; attempt < 4; attempt++) {
      const original = await this.read();
      if (await this.verifyApplied(original, entry)) return original;
      try { checkPreconditions(original, entry); }
      catch (error) {
        if (entry.phase === 'sent' && error instanceof OrangeCloudConflictError) throw new Error('酸橙云提交结果仍待核实。');
        throw error;
      }
      if (entry.op.beforeCommit) {
        const view = this.view(original);
        const assets = { ...view.assets };
        try {
          for (const target of [...entry.op.changes, ...(entry.op.conditions ?? [])]) {
            const key = orangeCloudAssetKey(target.collection, target.assetId);
            const indexed = original.snapshot.assets[key];
            if (indexed?.body && assets[key]?.value === undefined) {
              assets[key] = { ...assets[key]!, value: await readBody(this.transport, indexed) };
            }
          }
        } catch (error) {
          if ((await this.read()).hash !== original.hash) continue;
          throw error;
        }
        await finishOrangeCloudLocalStep(entry.op, { ...view, assets }, entry.op.beforeCommit);
        this.transport.assertActive();
      }
      const revision = original.snapshot.revision + 1;
      if (!Number.isSafeInteger(revision)) throw new Error('酸橙云同步修订号超过上限。');
      const next: RecordState = { ...original, snapshot: { ...original.snapshot, revision, assets: { ...original.snapshot.assets } } };
      const receiptEntries = Object.entries(original.snapshot.receipts ?? {}).slice(-63);
      receiptEntries.push([entry.op.id, await createSha256CanonicalHash(entry.op.changes)]);
      next.snapshot.receipts = Object.fromEntries(receiptEntries);
      const committedAt = new Date().toISOString();
      for (const change of entry.op.changes) {
        const key = orangeCloudAssetKey(change.collection, change.assetId);
        next.snapshot.assets[key] = {
          collection: change.collection, assetId: change.assetId, revision, committedAt,
          contentHash: change.deleted ? null : await hashOf(change.value, original.snapshot.assets[key]?.contentHash),
          deletedAt: change.deleted ? committedAt : null, value: change.deleted ? null : change.value,
          operationId: entry.op.id, ...(entry.canvas ? { canvasGeneration: entry.canvas } : {}),
        };
      }
      // 可以在准备压缩快照时切换账号或编辑新稿，送出前持久化这笔提交的未知结果边界。
      this.transport.assertActive();
      const request = ++this.counter;
      try {
        const saved = await writeRecord(this.transport, next, original, beforeSend, staged);
        this.pendingRetirement.delete(entry.op.id);
        return this.remember(saved, request);
      } catch (error) {
        if (error instanceof RemoteWriteConflictError) {
          await afterCasRejected?.();
          continue;
        }
        if (!(error instanceof YituliuApiError) || error.status >= 500 || error.code === -1) {
          this.transport.assertActive();
          const previous: RecordState['snapshot']['assets'] = {};
          for (const change of entry.op.changes) {
            const key = orangeCloudAssetKey(change.collection, change.assetId);
            const asset = original.snapshot.assets[key];
            if (asset?.body) previous[key] = asset;
          }
          if (Object.keys(previous).length) {
            // 只保留发生替换的已发布引用。跨重开没有该前态，宁可保留额外占用。
            if (this.pendingRetirement.size >= 64) {
              const oldest = this.pendingRetirement.keys().next().value;
              if (oldest !== undefined) this.pendingRetirement.delete(oldest);
            }
            this.pendingRetirement.set(entry.op.id, { original: { ...original, snapshot: {
              format: 2, revision: original.snapshot.revision, assets: previous } }, receipt: next.snapshot.receipts[entry.op.id]! });
          }
          const verified = await this.read().catch(() => null);
          if (verified && (original.id === null || verified.id === original.id) && await this.verifyApplied(verified, entry)) return verified;
        }
        throw error;
      }
    }
    throw new Error('其他设备正在更新酸橙云配置，已保留修改，请稍后重试。');
  }

  async withdraw(entry: OrangeCloudJournalEntry): Promise<void> {
    const original = entry.op.changes[0]!;
    const key = orangeCloudAssetKey(original.collection, original.assetId);
    const rollbackId = 'withdraw:' + entry.op.id;
    for (let attempt = 0; attempt < 4; attempt++) {
      const latest = await this.read();
      const asset = latest.snapshot.assets[key];
      if (asset?.deletedAt != null) return;
      if (asset && (asset.operationId !== entry.op.id || await hashOf(original.value, asset.contentHash) !== asset.contentHash)) {
        throw new OrangeCloudConflictError(entry.op.id, [original]);
      }
      // 若此前请求结果未知，给尚不存在的条目写墓碑。并发的旧条件提交会失败，不能在改存之后迟到并复活。
      const withdrawal: OrangeCloudChange = { collection: original.collection, assetId: original.assetId,
        expectedRevision: asset?.revision ?? null, deleted: true, value: null };
      try {
        await this.commit({ ...entry, op: { id: rollbackId, changes: [withdrawal] } }, async () => {});
        return;
      } catch (error) {
        if (!(error instanceof OrangeCloudConflictError)) throw error;
      }
    }
    throw new OrangeCloudConflictError(entry.op.id, [original]);
  }
}
