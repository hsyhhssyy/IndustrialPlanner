import type { OrangeModuleSummary } from '@/shared/storage/orange-cloud-data';
import { withStorageGeneration, assertLocalStorageGeneration } from "@/shared/storage/storage-generation";
import { assertYituliuSession, readYituliuSession, yituliuRequest, yituliuTargetKey, YituliuApiError } from '@/shared/storage/yituliu-session';
import { isSyncProviderTargetActive } from '@/shared/storage/sync-provider-activation';
import { createStableJsonHash, createSha256CanonicalHash } from '@/shared/storage/hash-utils';
import { readFromLocalStorage, trySaveToLocalStorage } from '@/shared/storage/browser-storage';
import { RemoteWriteConflictError } from '../remote-types';
import type { SyncRemote, SyncRemoteSession, SyncRemoteSessionContext, SyncLocalState, SyncRemoteCollection,
  RemoteCollectionIndex, RemoteAssetRef, RemoteAssetContent, RemoteCheckResult, SyncContentHashRequest,
  SyncRemoteWriteBatch, RemoteAssetPutParams, RemoteAssetTombstoneParams, RemoteApplyResult, RemoteWriteResult } from '../remote-types';
import { compressSnapshot, decompressSnapshot } from './codec';

const IDENTITY = { category: 'industrial-planner', version: '2', name: 'manifest' };
const ASSET_TYPES = new Set(['world-document', 'blueprint', 'blueprint-folder', 'custom-module', 'custom-module-folder', 'module-canvas', 'module-canvas-folder', 'planner-state']);
const COLLECTIONS = new Set(['world-documents', 'blueprints', 'blueprint-folders', 'custom-modules', 'custom-module-folders', 'module-canvases', 'module-canvas-folders', 'production-planning']);
interface Asset {
  collection: string;
  assetId: string;
  revision: number;
  contentHash: string | null;
  deletedAt: string | null;
  committedAt: string;
  operationId?: string;
  canvasGeneration?: { id: string; sequence: number };
  value?: unknown;
  body?: { name: string; id: number };
  bodyBytes?: number;
  baseSummary?: { documentKey: string; entityCount: number; updatedAt: string | null };
  moduleSummary?: OrangeModuleSummary;
  blueprintSummary?: { name: string; description: string; parentFolderId: string | null; updatedAt: string };
}
interface Snapshot { format: 2; receipts?: Record<string, string>; revision: number; assets: Record<string, Asset> }
export interface RecordState { id: number | null; hash: string | null; snapshot: Snapshot; indexBytesByCollection?: Record<string, number> }
export interface YituliuTransport {
  request(path: string, init?: RequestInit): Promise<unknown>;
  assertActive(): void;
}

/** 单条当前快照是 CAS 提交边界，不保存历史正文或 patch 链。
 * AI-CORRECTION 2026-12-04: 版本 2 只以清单作为 CAS 边界，正文按不可变版本保存。 */
export class YituliuSyncRemote implements SyncRemote {
  readonly localState: SyncLocalState;
  private readonly transport: YituliuTransport;
  private readonly controller = new AbortController();
  constructor(options?: { transport: YituliuTransport; localState: SyncLocalState }) {
    if (options) {
      this.transport = options.transport;
      this.localState = options.localState;
      return;
    }
    const session = readYituliuSession();
    const target = yituliuTargetKey(session);
    if (session === null || target === null) throw new Error('请先登录酸橙云');
    const assertActive = () => {
      assertLocalStorageGeneration();
      this.controller.signal.throwIfAborted();
      assertYituliuSession(session.id);
      if (!isSyncProviderTargetActive('yituliu', target)) throw new Error('酸橙云同步目标已切换');
    };
    this.transport = {
      assertActive,
      request: async (path, init) => {
        assertActive();
        const perform = () => yituliuRequest(session.id, path, { ...init, signal: this.controller.signal });
        const value = init?.method === "POST" ? await withStorageGeneration(perform) : await perform();
        assertActive();
        return value;
      },
    };
    this.localState = new YituliuLocalState(target, assertActive);
  }
  async beginSession(context: SyncRemoteSessionContext): Promise<SyncRemoteSession> {
    for (const collection of context.collections) if (!ASSET_TYPES.has(collection.assetType) || !COLLECTIONS.has(collection.adapterId)) throw new Error('酸橙云不支持该同步资产');
    return new YituliuRemoteSession(this.transport, this.localState);
  }
  dispose(): void { this.controller.abort(); }
  async resetRemote(): Promise<void> {
    const state = await readRecord(this.transport);
    const original = structuredClone(state);
    const now = new Date().toISOString();
    const revision = state.snapshot.revision + 1;
    for (const asset of Object.values(state.snapshot.assets)) {
      asset.deletedAt = now; asset.value = null; asset.contentHash = null; asset.revision = revision; asset.committedAt = now;
    }
    state.snapshot.revision = revision;
    await writeRecord(this.transport, state, original);
  }
}

class YituliuLocalState implements SyncLocalState {
  constructor(private readonly target: string, private readonly assertActive: () => void) {}
  private key(kind: string, key: string): string { return `v4-yituliu-sync:${JSON.stringify([this.target, kind, key])}`; }
  private read<T>(kind: string, key: string): T | null { this.assertActive(); return readFromLocalStorage<T>(this.key(kind, key)); }
  private write(kind: string, key: string, value: unknown): void {
    this.assertActive();
    if (!trySaveToLocalStorage(this.key(kind, key), value)) throw new Error('无法保存酸橙云同步基线');
  }
  async getLastSyncedHash(key: string): Promise<string | null> { return this.read('hash', key); }
  async setLastSyncedHash(key: string, value: string | null): Promise<void> { this.write('hash', key, value); }
  async getRemoteRevision(key: string): Promise<number | null> { return this.read('revision', key); }
  async setRemoteRevision(key: string, value: number | null): Promise<void> { this.write('revision', key, value); }
  async getRemoteEtag(key: string): Promise<string | null> { return this.read('etag', key); }
  async setRemoteEtag(key: string, value: string | null): Promise<void> { this.write('etag', key, value); }
}

class YituliuRemoteSession implements SyncRemoteSession {
  private loaded: Promise<RecordState> | null = null;
  constructor(private readonly transport: YituliuTransport, public readonly localState: SyncLocalState) {}
  private load(): Promise<RecordState> { return this.loaded ??= readRecord(this.transport); }
  async computeContentHashes(requests: readonly SyncContentHashRequest[]): Promise<readonly string[]> {
    return Promise.all(requests.map(item => item.algorithm === 'sha256-canonical-json-v1' ? createSha256CanonicalHash(item.value) : createStableJsonHash(item.value)));
  }
  async prefetchIndexes(): Promise<void> { await this.load(); }
  async refreshIndexes(): Promise<void> { this.loaded = readRecord(this.transport); await this.loaded; }
  async readIndex(collection: SyncRemoteCollection): Promise<RemoteCollectionIndex> {
    const { snapshot, hash } = await this.load();
    const entries: RemoteCollectionIndex['entries'] = Object.create(null) as RemoteCollectionIndex['entries'];
    for (const asset of Object.values(snapshot.assets)) if (asset.collection === collection.adapterId) {
      entries[asset.assetId] = { revision: asset.revision, contentHash: asset.contentHash,
        deletedAt: asset.deletedAt, committedAt: asset.committedAt };
    }
    return { entries, revision: snapshot.revision, committedAt: null, etag: hash ?? 'missing' };
  }
  async readAsset(ref: RemoteAssetRef): Promise<RemoteAssetContent | null> {
    const key = assetKey(ref);
    let state = await this.load();
    let asset = state.snapshot.assets[key];
    for (let attempt = 0; asset?.body; attempt++) {
      try {
        asset = { ...asset, value: await readBody(this.transport, asset) };
        break;
      } catch (error) {
        if (attempt >= 3) throw error;
        await this.refreshIndexes();
        const latest = await this.load();
        if (latest.hash === state.hash) throw error;
        state = latest;
        asset = state.snapshot.assets[key];
      }
    }
    if (!asset || asset.deletedAt !== null || asset.contentHash === null) return null;
    const actual = (await this.computeContentHashes([{ algorithm: ref.collection.hashAlgorithm, value: asset.value }]))[0];
    if (actual !== asset.contentHash) throw new Error('酸橙云资产内容校验失败');
    return { revision: asset.revision, contentHash: asset.contentHash, value: asset.value, committedAt: asset.committedAt };
  }
  async checkCollections(collections: readonly SyncRemoteCollection[]): Promise<RemoteCheckResult> {
    const state = await this.load();
    const changed: string[] = [];
    for (const collection of collections) if (await this.localState.getRemoteEtag(collection.stateKey) !== (state.hash ?? 'missing')) changed.push(collection.adapterId);
    return { changedCollections: changed };
  }
  async markApplied(result: RemoteApplyResult): Promise<void> {
    this.transport.assertActive();
    if (!result.scopeComplete) return;
    if (result.collectionRevision !== null) await this.localState.setRemoteRevision(result.collection.stateKey, result.collectionRevision);
    // 只记录引擎实际应用的版本；本轮有上传时不提前标记未读取的集合。
    if (result.collectionEtag !== undefined) await this.localState.setRemoteEtag(result.collection.stateKey, result.collectionEtag);
  }
  beginWriteBatch(): SyncRemoteWriteBatch {
    const mutations: Array<{ type: 'put'; params: RemoteAssetPutParams } | { type: 'delete'; params: RemoteAssetTombstoneParams }> = [];
    let used = false;
    return {
      putAsset: params => { if (used) throw new Error('写入批次已结束'); mutations.push({ type: 'put', params }); },
      putTombstone: params => { if (used) throw new Error('写入批次已结束'); mutations.push({ type: 'delete', params }); },
      discard: async () => { used = true; mutations.length = 0; },
      commit: async () => {
        if (used) throw new Error('写入批次已结束');
        used = true;
        this.transport.assertActive();
        if (mutations.length === 0) return { writes: [] };
        const original = await this.load();
        const next = structuredClone(original);
        const revision = next.snapshot.revision + 1;
        if (!Number.isSafeInteger(revision)) throw new Error('同步修订号超过上限');
        const committedAt = new Date().toISOString();
        const writes: RemoteWriteResult[] = [];
        for (const mutation of mutations) {
          const params = mutation.params;
          if (!ASSET_TYPES.has(params.collection.assetType) || !COLLECTIONS.has(params.collection.adapterId)) throw new Error('酸橙云不支持该同步资产');
          const key = assetKey(params);
          const old = original.snapshot.assets[key];
          if ((old?.contentHash ?? null) !== params.baseContentHash
            || (params.baseRevision !== null && old?.revision !== params.baseRevision)) throw new RemoteWriteConflictError([]);
          const deletedAt = mutation.type === 'delete' ? mutation.params.deletedAt : null;
          const contentHash = mutation.type === 'put' ? mutation.params.contentHash : null;
          next.snapshot.assets[key] = { collection: params.collection.adapterId, assetId: params.assetId,
            revision, committedAt, deletedAt, contentHash, value: mutation.type === 'put' ? structuredClone(mutation.params.value) : null };
          writes.push({ collection: params.collection, assetId: params.assetId, revision, committedAt, deletedAt, contentHash });
        }
        next.snapshot.revision = revision;
        const saved = await writeRecord(this.transport, next, original);
        this.loaded = Promise.resolve(saved);
        return { writes };
      },
    };
  }
}

function assetKey(ref: RemoteAssetRef): string { return JSON.stringify([ref.collection.adapterId, ref.assetId]); }
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value); }

export async function readRecord(transport: YituliuTransport, cache?: RecordState): Promise<RecordState> {
  transport.assertActive();
  const rows = await transport.request(`/oauth2/config/list?${new URLSearchParams(IDENTITY)}`, { cache: 'no-store' });
  transport.assertActive();
  if (!Array.isArray(rows) || rows.length > 1) throw new Error('酸橙云配置列表无效或存在重复快照');
  if (rows.length === 0) return { id: null, hash: null, snapshot: { format: 2, revision: 0, assets: {} } };
  const row: unknown = rows[0];
  if (!isRecord(row) || Object.entries(IDENTITY).some(([field, value]) => row[field] !== value) || !Number.isSafeInteger(row.id) || typeof row.id !== 'number' || row.id <= 0
    || typeof row.hash !== 'string' || !/^[a-fA-F0-9]{64}$/u.test(row.hash)) throw new Error('酸橙云快照元数据无效');
  if (cache && cache.id === row.id && cache.hash === row.hash) {
    transport.assertActive();
    return cache;
  }
  const snapshot = await decompressSnapshot(row.config);
  if (!isRecord(snapshot) || snapshot.format !== 2 || !Number.isSafeInteger(snapshot.revision) || (snapshot.revision as number) < 0 || !isRecord(snapshot.assets)) throw new Error('酸橙云快照格式无效');
  const bodyIds = new Set<number>();
  const bodyNames = new Set<string>();
  for (const [key, asset] of Object.entries(snapshot.assets)) {
    if (!isRecord(asset) || typeof asset.collection !== 'string' || !COLLECTIONS.has(asset.collection) || typeof asset.assetId !== 'string'
      || key !== JSON.stringify([asset.collection, asset.assetId]) || !Number.isSafeInteger(asset.revision)
      || (asset.revision as number) <= 0 || (asset.revision as number) > (snapshot.revision as number)
      || typeof asset.committedAt !== 'string' || !(asset.deletedAt === null || typeof asset.deletedAt === 'string')
      || !(asset.contentHash === null || typeof asset.contentHash === 'string')
      || (asset.deletedAt === null) !== (asset.contentHash !== null)) throw new Error('酸橙云快照资产无效');
    if (asset.deletedAt !== null || asset.collection.endsWith('-folders')) {
      if (asset.body !== undefined || asset.bodyBytes !== undefined || asset.value === undefined ||
          (asset.deletedAt !== null && asset.value !== null)) throw new Error('酸橙云目录或墓碑格式无效。');
    } else {
      if (!validBody(asset.body) || !Number.isSafeInteger(asset.bodyBytes) || (asset.bodyBytes as number) <= 0 ||
          asset.value !== undefined || bodyIds.has(asset.body.id) || bodyNames.has(asset.body.name)) {
        throw new Error('酸橙云正文引用无效。');
      }
      bodyIds.add(asset.body.id);
      bodyNames.add(asset.body.name);
    }
  }
  transport.assertActive();
  return { id: row.id, hash: row.hash, indexBytesByCollection: allocateIndexBytes(snapshot as unknown as Snapshot, configBytes(row.config)), snapshot: snapshot as unknown as Snapshot };
}

function configBytes(config: unknown): number {
  return new TextEncoder().encode(JSON.stringify(config)).byteLength;
}

function allocateIndexBytes(snapshot: Snapshot, bytes: number): Record<string, number> {
  const weights: Record<string, number> = {};
  const total = configBytes(snapshot);
  for (const [key, asset] of Object.entries(snapshot.assets)) {
    if (asset.deletedAt !== null || (asset.collection === 'production-planning' && asset.assetId !== 'single')) continue;
    // 只归属键、冒号及条目值。逗号、外层对象、全局回执、墓碑等权重留给未知内容。
    const size = configBytes(key) + 1 + configBytes(asset);
    weights[asset.collection] = (weights[asset.collection] ?? 0) + size;
  }
  let cumulative = 0;
  let assigned = 0;
  for (const collection of ['blueprints', 'blueprint-folders', 'world-documents', 'custom-modules',
    'custom-module-folders', 'module-canvases', 'module-canvas-folders', 'production-planning']) {
    const weight = weights[collection];
    if (!weight) continue;
    cumulative += weight;
    const end = Math.round(bytes * cumulative / total);
    weights[collection] = end - assigned;
    assigned = end;
  }
  return weights;
}

function validBody(value: unknown): value is NonNullable<Asset['body']> {
  return isRecord(value) && typeof value.name === 'string' && /^[a-f0-9]{32}$/u.test(value.name)
    && typeof value.id === 'number' && Number.isSafeInteger(value.id) && value.id > 0;
}

async function exactBody(transport: YituliuTransport, name: string) {
  const identity = { ...IDENTITY, name };
  transport.assertActive();
  const rows = await transport.request('/oauth2/config/list?' + new URLSearchParams(identity), { cache: 'no-store' });
  transport.assertActive();
  if (!Array.isArray(rows) || rows.length > 1) throw new Error('酸橙云正文列表无效。');
  const row: unknown = rows[0];
  if (row === undefined) return null;
  if (!isRecord(row) || Object.entries(identity).some(([field, value]) => row[field] !== value)
    || typeof row.id !== 'number' || !Number.isSafeInteger(row.id) || row.id <= 0) throw new Error('酸橙云正文身份无效。');
  return { id: row.id, config: row.config };
}

export async function readBody(transport: YituliuTransport, asset: Asset): Promise<unknown> {
  if (!asset.body) return asset.value;
  const row = await exactBody(transport, asset.body.name);
  if (!row || row.id !== asset.body.id || configBytes(row.config) !== asset.bodyBytes) throw new Error('酸橙云正文已退役或无效。');
  const value = await decompressSnapshot(row.config);
  const hash = asset.contentHash?.startsWith('sha256:') ? await createSha256CanonicalHash(value) : createStableJsonHash(value);
  if (hash !== asset.contentHash) throw new Error('酸橙云正文校验失败。');
  transport.assertActive();
  return value;
}

async function stageBody(transport: YituliuTransport, asset: Asset, baseRevision: number | null) {
  const config = await compressSnapshot(asset.value);
  const digest = await createSha256CanonicalHash([asset.collection, asset.assetId, baseRevision, asset.operationId ?? asset.committedAt, config]);
  const name = digest.slice(7, 39);
  const identity = { ...IDENTITY, name };
  let saved: unknown;
  transport.assertActive();
  try {
    saved = await transport.request('/oauth2/config/save', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...identity, config }) });
  } catch (error) {
    if (error instanceof YituliuApiError && error.code !== 10005 && error.status !== 409 && error.status < 500 && error.code !== -1) throw error;
    const existing = await exactBody(transport, name);
    if (!existing || !isRecord(existing.config) || existing.config.data !== config.data ||
        existing.config.format !== config.format || existing.config.encoding !== config.encoding) throw error;
    saved = existing;
  }
  transport.assertActive();
  if (!isRecord(saved) || !validBody({ id: saved.id, name })) throw new Error('酸橙云正文写入回执无效。');
  return { body: { id: saved.id as number, name }, bodyBytes: configBytes(config) };
}

/** 目录投影与清单 CAS 校验读取相同的画布引用。 */
export function canvasModuleIds(stages: unknown): string[] {
  if (!Array.isArray(stages)) return [];
  return [...new Set(stages.flatMap(stage =>
    isRecord(stage) && Array.isArray(stage.entries) ? stage.entries.flatMap(entry =>
      isRecord(entry) && typeof entry.moduleId === 'string' ? [entry.moduleId] : []) : []))];
}

function summaryPorts(value: unknown): [string, number][] {
  if (!Array.isArray(value)) return [];
  return value.flatMap(port => isRecord(port) && typeof port.itemId === 'string' && typeof port.perMinute === 'number'
    ? [[port.itemId, port.perMinute] as [string, number]] : []);
}

export async function writeRecord(transport: YituliuTransport, state: RecordState, original: RecordState,
  beforePublish?: () => Promise<void>, staged = new Map<string, Awaited<ReturnType<typeof stageBody>>>()): Promise<RecordState> {
  const assets: Record<string, Asset> = {};
  const replaced: string[] = [];
  for (const [key, asset] of Object.entries(state.snapshot.assets)) {
    const old = original.snapshot.assets[key];
    if (old === asset || (old && old.revision === asset.revision)) { assets[key] = old; continue; }
    if (old?.body) replaced.push(key);
    const indexed = { ...asset };
    if (asset.deletedAt !== null) {
      delete indexed.body;
      delete indexed.bodyBytes;
      delete indexed.blueprintSummary;
      delete indexed.baseSummary;
      delete indexed.moduleSummary;
    } else if (!asset.collection.endsWith('-folders')) {
      const stageKey = JSON.stringify([key, old?.revision ?? null]);
      let prepared = staged.get(stageKey);
      if (!prepared) {
        prepared = await stageBody(transport, asset, old?.revision ?? null);
        staged.set(stageKey, prepared);
      }
      Object.assign(indexed, prepared);
      if (asset.collection === 'blueprints' && isRecord(asset.value)) {
        const { name, description, parentFolderId, updatedAt } = asset.value;
        if (typeof name === 'string' && (parentFolderId === null || typeof parentFolderId === 'string')) {
          indexed.blueprintSummary = { name, description: typeof description === 'string' ? description : '', parentFolderId,
            updatedAt: typeof updatedAt === 'string' ? updatedAt : asset.committedAt };
        }
      }
      if (asset.collection === 'world-documents' && isRecord(asset.value)) {
        const { documentKey, entities, meta } = asset.value;
        if (typeof documentKey === 'string' && isRecord(entities)) {
          indexed.baseSummary = { documentKey, entityCount: Object.keys(entities).length,
            updatedAt: isRecord(meta) && typeof meta.updatedAt === 'string' ? meta.updatedAt : null };
        }
      }
      if ((asset.collection === 'custom-modules' || asset.collection === 'module-canvases') && isRecord(asset.value)) {
        const { name, folderId, color, iconItemIds, notes, inputs, outputs, globalInputs, stages } = asset.value;
        if (typeof name === 'string' && (folderId == null || typeof folderId === 'string')) {
          indexed.moduleSummary = { name, folderId: folderId ?? null,
            ...(asset.collection === 'module-canvases' ? {
              inputItemIds: [...new Set(summaryPorts(globalInputs).map(([id]) => id))],
              moduleIds: canvasModuleIds(stages),
            } : {notes: typeof notes === 'string' ? notes.slice(0, 200) : '',
              ...(typeof notes === 'string' && notes.length > 200 ? {notesTruncated: true} : {}),
              inputs: summaryPorts(inputs), outputs: summaryPorts(outputs)}),
            ...(typeof color === 'string' ? { color } : {}),
            ...(Array.isArray(iconItemIds) && iconItemIds.every((id: unknown) => typeof id === 'string') ? { iconItemIds: [...iconItemIds] } : {}) };
        }
      }
      delete indexed.value;
    }
    assets[key] = indexed;
  }
  const snapshot = { ...state.snapshot, assets };
  const config = await compressSnapshot(snapshot);
  await beforePublish?.();
  transport.assertActive();
  try {
    const saved = await transport.request(state.id === null ? '/oauth2/config/save' : '/oauth2/config/save-if-match', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...IDENTITY, config, ...(state.id === null ? {} : { id: state.id, expectedHash: state.hash }) }),
    });
    if (!isRecord(saved) || typeof saved.id !== 'number' || !Number.isSafeInteger(saved.id) || saved.id <= 0
      || (state.id !== null && saved.id !== state.id) || typeof saved.hash !== 'string' || !/^[a-fA-F0-9]{64}$/u.test(saved.hash)) throw new Error('酸橙云保存响应无效');
    transport.assertActive();
    const confirmed = { ...state, snapshot, indexBytesByCollection: allocateIndexBytes(snapshot, configBytes(config)),
      id: saved.id, hash: saved.hash };
    await collectRetiredBodies(transport, original, confirmed, replaced);
    transport.assertActive();
    return confirmed;
  } catch (error) {
    if (error instanceof YituliuApiError && (error.status === 409 || error.code === 10005)) throw new RemoteWriteConflictError([]);
    // 丢失响应时由下一轮读取当前快照判断；不盲目重发创建或覆盖。
    throw error;
  }
}

/** 用发出 CAS 时的前态和确认过的发布态回收。首次创建、换清单及缺少前态时没有可回收的引用。 */
export async function collectRetiredBodies(transport: YituliuTransport, original: RecordState,
  confirmed: RecordState, replaced: readonly string[]): Promise<void> {
  if (original.id === null || original.id !== confirmed.id || confirmed.snapshot.revision <= original.snapshot.revision) return;
  const liveNames = new Set(Object.values(confirmed.snapshot.assets).map(asset => asset.body?.name));
  for (const key of replaced) {
    const previous = original.snapshot.assets[key];
    const body = previous?.body;
    const current = confirmed.snapshot.assets[key];
    if (!body || !current || current.revision <= previous.revision || liveNames.has(body.name)) continue;
    // 只有成功发布的前一版清单证明该引用已退役。删除按已确认的服务端 ID，不会触及新建记录。
    try {
      transport.assertActive();
      const row = await exactBody(transport, body.name);
      if (row?.id === body.id) await transport.request('/oauth2/config/delete', { method: 'POST',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: body.id }) });
    } catch { /* 已发布事务保持成功，清理失败仅导致额外占用。 */ }
  }
  transport.assertActive();
}
