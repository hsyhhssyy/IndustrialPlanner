import { createSha256CanonicalHash, createStableJsonHash, stringifyCanonicalJson } from '@/shared/storage/hash-utils';
import { finishOrangeCloudLocalStep, OrangeCloudConflictError, orangeCloudAssetKey, type OrangeCloudAsset, type OrangeCloudChange, type OrangeCloudView } from '@/shared/storage/orange-cloud-data';
import { YituliuApiError } from '@/shared/storage/yituliu-session';
import { RemoteWriteConflictError } from '../remote-types';
import type { OrangeCloudJournalEntry } from './orange-cloud-journal';
import { readRecord, writeRecord, type RecordState, type YituliuTransport } from './yituliu-remote';

export interface OrangeCloudScope { readonly accountKey: string; readonly sessionId: string }

function hashOf(value: unknown, previous: string | null | undefined): Promise<string> | string {
  return previous?.startsWith('sha256:') ? createSha256CanonicalHash(value) : createStableJsonHash(value);
}

function sameCanvasLineage(asset: RecordState['snapshot']['assets'][string] | undefined, entry: OrangeCloudJournalEntry): boolean {
  return entry.canvas !== undefined && asset?.canvasGeneration?.id === entry.canvas.id;
}

/** 识别本次请求或同一画布在它之后的提交，承接服务端已落库但客户端丢失回执的情况。 */
function applied(record: RecordState, entry: OrangeCloudJournalEntry): boolean {
  for (const change of entry.op.changes) {
    const asset = record.snapshot.assets[orangeCloudAssetKey(change.collection, change.assetId)];
    if (!asset) return false;
    if (entry.canvas && sameCanvasLineage(asset, entry) && asset.canvasGeneration!.sequence > entry.canvas.sequence) continue;
    if (asset.operationId !== entry.op.id || (asset.deletedAt !== null) !== Boolean(change.deleted)) return false;
    if (!change.deleted && stringifyCanonicalJson(change.value) !== stringifyCanonicalJson(asset.value)) return false;
  }
  return entry.op.changes.length > 0;
}

function checkPreconditions(record: RecordState, entry: OrangeCloudJournalEntry): void {
  const { op } = entry;
  const assets = record.snapshot.assets;
  if (op.requireEmpty && Object.keys(assets).length !== 0) throw new OrangeCloudConflictError(op.id, op.changes);
  if (op.emptyFolderId && Object.values(assets).some(asset => {
    if (asset.deletedAt !== null || (asset.collection !== 'blueprints' && asset.collection !== 'blueprint-folders')) return false;
    const value = asset.value as { parentFolderId?: unknown } | null;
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
}

export class OrangeCloudRecord {
  private cache: RecordState | undefined;
  private counter = 0;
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
        if (asset.deletedAt === null && await hashOf(asset.value, asset.contentHash) !== asset.contentHash) {
          throw new Error('酸橙云快照的业务内容校验失败。');
        }
      }
    }
    return this.remember(state, request);
  }

  view(record: RecordState): OrangeCloudView {
    // 业务编辑方可以修改自己的正文，但不能通过返回值改写后续校验要复用的快照。
    return { ...this.scope, recordId: record.id, assets: structuredClone(record.snapshot.assets) as Record<string, OrangeCloudAsset> };
  }

  async inspect(entry: OrangeCloudJournalEntry): Promise<{ state: RecordState; result: 'confirmed' | 'conflict' | 'pending' }> {
    const state = await this.read();
    if (applied(state, entry)) return { state, result: 'confirmed' };
    try { checkPreconditions(state, entry); }
    catch (error) {
      if (error instanceof OrangeCloudConflictError) return { state, result: 'conflict' };
      throw error;
    }
    return { state, result: 'pending' };
  }

  async commit(entry: OrangeCloudJournalEntry, beforeSend: () => Promise<void>): Promise<RecordState> {
    for (let attempt = 0; attempt < 4; attempt++) {
      const original = await this.read();
      if (applied(original, entry)) return original;
      checkPreconditions(original, entry);
      if (entry.op.beforeCommit) {
        await finishOrangeCloudLocalStep(entry.op, this.view(original), entry.op.beforeCommit);
        this.transport.assertActive();
      }
      const revision = original.snapshot.revision + 1;
      if (!Number.isSafeInteger(revision)) throw new Error('酸橙云同步修订号超过上限。');
      const next: RecordState = { ...original, snapshot: { ...original.snapshot, revision, assets: { ...original.snapshot.assets } } };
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
      await beforeSend();
      this.transport.assertActive();
      const request = ++this.counter;
      try {
        const saved = await writeRecord(this.transport, next);
        return this.remember(saved, request);
      } catch (error) {
        if (error instanceof RemoteWriteConflictError) continue;
        if (!(error instanceof YituliuApiError) || error.status >= 500 || error.code === -1) {
          this.transport.assertActive();
          const verified = await this.read().catch(() => null);
          if (verified && applied(verified, entry)) return verified;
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
      if (asset && (asset.operationId !== entry.op.id || stringifyCanonicalJson(asset.value) !== stringifyCanonicalJson(original.value))) {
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
