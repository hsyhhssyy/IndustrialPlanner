// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BLUEPRINT_SCHEMA_VERSION, createBlueprintDocument } from '@/domain/document/blueprint-document';
import { listBlueprintDirectory as listLocalBlueprintDirectory, saveBlueprintDocument } from '@/shared/storage/blueprint-storage';
import { ORANGE_BLUEPRINT_ROOT, listBlueprintDirectory, openBlueprintRecord, saveLibraryBlueprint,
  type BlueprintSaveAttempt } from '@/shared/storage/orange-cloud-blueprints';
import { OrangeCloudConflictError, bindOrangeCloudData, orangeCloudAssetKey, registerOrangeCloudFinalizer,
  type OrangeCloudCollection, type OrangeCloudView, type OrangeCloudWrite } from '@/shared/storage/orange-cloud-data';
import { openIndexedDbStores, waitForTransaction, waitForRequest } from '@/shared/storage/browser-storage';
import { RECOVERY_DATABASE } from '@/shared/storage/storage-generation';
import { createStableJsonHash } from '@/shared/storage/hash-utils';
import { compressSnapshot, decompressSnapshot } from '@/sync/clients/yituliu/codec';
import { IndexedOrangeCloudJournal, type OrangeCloudJournal, type OrangeCloudJournalEntry } from '@/sync/clients/yituliu/orange-cloud-journal';
import { OrangeCloudStore } from '@/sync/clients/yituliu/orange-cloud-store';
import { createFakeIdbKeyRangeFactory, createFakeIndexedDbFactory } from './fake-indexed-db';
import { createFakeOrangeCloudServer, identityKey, legacyIdentity, manifestIdentity, type FakeOrangeCloudRow } from './fake-orange-cloud-server';

vi.mock('@/shared/storage/orange-cloud-account', () => ({
  readOrangeCloudAccount: () => ({ modeEnabled: true, canSync: true, accountKey: 'a', sessionId: 'a:1' }),
}));

function blueprint(blueprintId: string, name: string, parentFolderId: string | null = null) {
  return { ...createBlueprintDocument({ blueprintId, name, baseId: 'base', initialGridPoint: { x: 0, y: 0 },
    entities: {}, entityOrder: [], slotLinks: [] }), kind: 'blueprint' as const, parentFolderId };
}

function journal(): OrangeCloudJournal {
  const rows = new Map<string, OrangeCloudJournalEntry>();
  return {
    async all(owner) { return structuredClone([...rows.values()].filter(row => row.owner === owner)); },
    async update(owner, slot, change) {
      const key = JSON.stringify([owner, slot]);
      const next = change(structuredClone(rows.get(key) ?? null));
      if (next) rows.set(key, structuredClone(next));
      else rows.delete(key);
      return structuredClone(next);
    },
  };
}


// AI-REMOVED 2026-12-04:
// Reason: 单记录 OAuth 测试服务只按账号存取，无法验证分项正文及清单的独立 key。
// Trigger: ST3-RQ-020 改为精确键读取、单清单 CAS 和按记录 ID 回收。
// Evidence: 本组回归需要在同一账号下同时持有多个版本正文和一份清单。
// Replacement: src/tests/shared/fake-orange-cloud-server.ts 的 createFakeOrangeCloudServer。
// Risk: Low
// Human Review: Required
//
// Original code:
// type Row = { id: number; hash: string; config: unknown };
//
// function server() {
//   const rows = new Map<string, Row>();
//   const events: string[] = [];
//   const controls = {
//     beforePost: undefined as (() => Promise<void>) | undefined,
//     afterPost: undefined as (() => Promise<void>) | undefined,
//     exceeded: false,
//   };
//   let revision = 0;
//   return { rows, events, controls, async request(owner: string, path: string, init?: RequestInit) {
//     if (init?.method !== 'POST') {
//       expect(init?.cache).toBe('no-store');
//       expect(path).toMatch(/^\/oauth2\/config\/list\?/u);
//       events.push('list');
//       return rows.has(owner) ? [structuredClone(rows.get(owner))] : [];
//     }
//     const command = path.slice(path.lastIndexOf('/') + 1);
//     events.push(command);
//     const before = controls.beforePost;
//     controls.beforePost = undefined;
//     await before?.();
//     if (controls.exceeded) throw new YituliuApiError(400, 10004);
//     const body = JSON.parse(String(init.body)) as Row & { expectedHash?: string };
//     const row = rows.get(owner);
//     if (command === 'save' ? row !== undefined : (!row || row.id !== body.id || row.hash !== body.expectedHash)) {
//       throw new YituliuApiError(409, 10005);
//     }
//     const saved = { id: 1, hash: (++revision).toString(16).padStart(64, '0'), config: body.config };
//     rows.set(owner, saved);
//     const after = controls.afterPost;
//     controls.afterPost = undefined;
//     await after?.();
//     return { id: saved.id, hash: saved.hash };
//   } };
// }

function write(id: string, assetId: string, value: unknown, expectedRevision: number | null = null,
  collection: OrangeCloudCollection = 'blueprints'): OrangeCloudWrite {
  return { id, changes: [{ collection, assetId, value, expectedRevision }] };
}

const stores: OrangeCloudStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.dispose();
  vi.unstubAllGlobals();
});

function device(cloud = createFakeOrangeCloudServer(), local = journal()) {
  let scope = { accountKey: 'a', sessionId: 'a:1' };
  const checkQuota = vi.fn(async () => undefined);
  const error = vi.fn();
  const store = new OrangeCloudStore({ journal: local, scope: () => scope, error, checkQuota,
    transport(owner, signal) {
      return {
        assertActive() { signal.throwIfAborted(); expect(scope).toEqual(owner); },
        request(path, init) { return cloud.request(owner.accountKey, path, init); },
      };
    },
  });
  stores.push(store);
  return { store, cloud, local, checkQuota, error, switchTo(accountKey: string, sessionId: string) {
    scope = { accountKey, sessionId };
    store.syncScope();
  } };
}

function gate() {
  let open!: () => void;
  const wait = new Promise<void>(resolve => { open = resolve; });
  return { open, wait };
}

describe('酸橙云远端记录和待写草稿', () => {
  it('忽略旧版业务键，独立读取会在线校验且编辑副本不会更改缓存', async () => {
    const { store, cloud } = device();
    const assetId = 'legacy';
    const key = orangeCloudAssetKey('blueprints', assetId);
    const value = { name: '旧蓝图' };
    const snapshot = { format: 1, revision: 3, assets: { [key]: {
      collection: 'blueprints', assetId, contentHash: createStableJsonHash(value), revision: 3,
      committedAt: '2026-12-01', deletedAt: null, value,
    } } };
    const legacyKey = identityKey('a', legacyIdentity);
    const old = { ...legacyIdentity, id: 1, hash: 'c'.repeat(64), config: await compressSnapshot(snapshot) };
    cloud.rows.set(legacyKey, old);
    expect((await store.read()).assets).toEqual({});
    await store.write({ ...write('initial', 'base', { name: '本机基地' }, null, 'world-documents'), requireEmpty: true });
    const workKey = orangeCloudAssetKey('world-documents', 'base');
    const first = await store.read({ items: [{ collection: 'world-documents', assetId: 'base' }] });
    (first.assets[workKey]!.value as typeof value).name = '未保存';
    const independentlyOpenedAt = cloud.events.length;
    expect((await store.read({ items: [{ collection: 'world-documents', assetId: 'base' }] })).assets[workKey]!.value).toEqual({ name: '本机基地' });
    expect(cloud.events[independentlyOpenedAt]).toMatchObject({ command: 'list', identity: manifestIdentity });
    expect(cloud.rows.get(legacyKey)).toEqual(old);
    expect(cloud.events.every(event => event.identity.version === '2')).toBe(true);
  });

  it('保留旧版本的本地待写记录且不会重放到新格式', async () => {
    vi.stubGlobal('indexedDB', createFakeIndexedDbFactory());
    vi.stubGlobal('IDBKeyRange', createFakeIdbKeyRangeFactory());
    const database = (await openIndexedDbStores({ databaseName: RECOVERY_DATABASE }, ['orange-cloud-unconfirmed']))!;
    const legacy: OrangeCloudJournalEntry = { owner: 'a', slot: 'operation:legacy', phase: 'sent', order: 0,
      op: write('legacy', 'bp', '旧版待写') };
    try {
      const tx = database.transaction('orange-cloud-unconfirmed', 'readwrite');
      const done = waitForTransaction(tx);
      tx.objectStore('orange-cloud-unconfirmed').put(legacy, [legacy.owner, legacy.slot]);
      await done;
      const { cloud, store } = device(createFakeOrangeCloudServer(), new IndexedOrangeCloudJournal());
      expect(await store.pending()).toEqual([]);
      await store.retry();
      expect(cloud.rows.size).toBe(0);
      await store.write({ ...write('new', 'base', '本机基地', null, 'world-documents'), requireEmpty: true });
      expect((await store.read()).assets).not.toHaveProperty([orangeCloudAssetKey('blueprints', 'bp')]);
      const stored = await waitForRequest(database.transaction('orange-cloud-unconfirmed')
        .objectStore('orange-cloud-unconfirmed').get([legacy.owner, legacy.slot]));
      expect(stored).toEqual(legacy);
    } finally { database.close(); }
  });

  it('五类正文分项保存，目录层级和墓碑独立于正文及同 ID 普通副本', async () => {
    vi.stubGlobal('indexedDB', createFakeIndexedDbFactory());
    const { store, cloud } = device();
    const unbind = bindOrangeCloudData(store);
    const root = blueprint('root-blueprint', '云端根蓝图');
    const nested = blueprint('same', '同名蓝图', 'inner');
    const removed = blueprint('removed', '已删除蓝图', 'inner');
    const updatedAt = '2026-12-01T00:00:00Z';
    const base = { documentKey: 'base-doc-v1', entities: { entity: {} }, meta: { updatedAt } };
    const module = { name: '自定义模块', folderId: 'custom-folder', color: '#808080', iconItemIds: ['item_id'],
      inputs: [{itemId:'input',perMinute:2}], outputs: [{itemId:'output',perMinute:3}], notes: '模块摘要说明' };
    const canvas = { name: '模块配平画布', folderId: null };
    const folder = (folderId: string, parentFolderId: string | null, name: string) => ({
      kind: 'folder', schemaVersion: BLUEPRINT_SCHEMA_VERSION, folderId, parentFolderId, name,
      updatedAt: root.updatedAt, createdAt: root.createdAt,
    });
    try {
      const ordinary = await saveBlueprintDocument(blueprint('same', '同名蓝图'));
      const unrelated = await saveBlueprintDocument(blueprint('ordinary', '本机私有蓝图'));
      const staged = [
        write('init-root', root.blueprintId, root),
        write('init-outer', 'outer', folder('outer', null, '外层'), null, 'blueprint-folders'),
        write('init-inner', 'inner', folder('inner', 'outer', '内层'), null, 'blueprint-folders'),
        write('init-empty', 'empty', folder('empty', 'outer', '空目录'), null, 'blueprint-folders'),
        write('init-nested', nested.blueprintId, nested),
        write('init-removed', removed.blueprintId, removed),
        write('init-base', 'base-doc', base, null, 'world-documents'),
        write('init-mod-folder', 'custom-folder', {id:'custom-folder', name:'模块目录'}, null, 'custom-module-folders'),
        write('init-mod', 'module', module, null, 'custom-modules'),
        write('init-canvas', 'canvas', canvas, null, 'module-canvases'),
        write('init-plan', 'single', '产线规划', null, 'production-planning'),
      ];
      const seeded = await store.write({ id: 'seed-all', changes: staged.flatMap(op => op.changes) });
      expect(cloud.rows.size).toBe(8);
      const manifest = cloud.rows.get(identityKey('a', manifestIdentity))!;
      const published = await decompressSnapshot(manifest.config) as {
        assets: Record<string, { body?: { name: string; id: number }; bodyBytes?: number }>;
      };
      const bodies = Object.values(published.assets).filter(asset => asset.body);
      expect(bodies).toHaveLength(7);
      for (const { body, bodyBytes } of bodies) {
        const row = cloud.rows.get(identityKey('a', { ...manifestIdentity, name: body!.name }));
        expect(row?.id).toBe(body!.id);
        expect(bodyBytes).toBe(new TextEncoder().encode(JSON.stringify(row?.config)).length);
      }
      cloud.events.length = 0;
      const fresh = device(cloud);
      const index = await fresh.store.read();
      const indexBytes = Object.values(index.indexBytesByCollection ?? {}).reduce((total, bytes) => total + bytes, 0);
      expect(index.indexBytesByCollection).toEqual(seeded.indexBytesByCollection);
      expect(indexBytes).toBeGreaterThan(0);
      expect(indexBytes).toBeLessThan(new TextEncoder().encode(JSON.stringify(manifest.config)).length);
      const baseKey = orangeCloudAssetKey('world-documents', 'base-doc');
      const moduleKey = orangeCloudAssetKey('custom-modules', 'module');
      const canvasKey = orangeCloudAssetKey('module-canvases', 'canvas');
      expect(index.assets[baseKey]?.baseSummary).toEqual({ documentKey: base.documentKey, entityCount: 1, updatedAt });
      expect(index.assets[moduleKey]?.moduleSummary).toEqual({...module, inputs:[['input',2]], outputs:[['output',3]]});
      expect(index.assets[canvasKey]?.moduleSummary).toEqual({...canvas, inputItemIds: [], moduleIds: []});
      for (const key of [baseKey, moduleKey, canvasKey]) expect(index.assets[key]?.value).toBeUndefined();
      expect(cloud.events).toEqual([{ command: 'list', owner: 'a', identity: manifestIdentity }]);
      const deletedKey = orangeCloudAssetKey('blueprints', removed.blueprintId);
      const deletedRevision = (await store.read()).assets[deletedKey]!.revision;
      await store.write({ id: 'remove', changes: [{ collection: 'blueprints', assetId: removed.blueprintId,
        expectedRevision: deletedRevision, deleted: true, value: null }] });

      cloud.events.length = 0;
      const cloudRoot = await listBlueprintDirectory(ORANGE_BLUEPRINT_ROOT);
      expect(cloudRoot.blueprints.map(record => record.name)).toEqual([root.name]);
      expect(cloudRoot.folders.map(entry => entry.name)).toEqual(['外层']);
      const outer = await listBlueprintDirectory(cloudRoot.folders[0]!.folderId);
      expect(outer.folders.map(entry => entry.name).sort()).toEqual(['内层', '空目录']);
      const innerFolder = outer.folders.find(entry => entry.name === '内层')!;
      const inner = await listBlueprintDirectory(innerFolder.folderId);
      expect(inner.blueprints.map(entry => entry.blueprintId)).toEqual([nested.blueprintId]);
      expect(cloud.events).toHaveLength(3);
      expect(cloud.events.every(event => event.command === 'list' && event.identity.name === manifestIdentity.name)).toBe(true);

      cloud.events.length = 0;
      expect((await openBlueprintRecord(inner.blueprints[0]!)).parentFolderId).toBe(inner.parentFolderId);
      const bodyReads = cloud.events.filter(event => event.identity.name !== manifestIdentity.name);
      expect(bodyReads).toHaveLength(1);
      expect(bodyReads[0]).toMatchObject({ command: 'list', identity: {
        category: 'industrial-planner', version: '2', name: expect.stringMatching(/^[a-f0-9]{32}$/u),
      } });

      const folderKey = orangeCloudAssetKey('blueprint-folders', 'inner');
      const folderRevision = (await store.read()).assets[folderKey]!.revision;
      cloud.events.length = 0;
      await store.write(write('move-inner', 'inner', folder('inner', null, '重命名'), folderRevision, 'blueprint-folders'));
      expect(cloud.events.filter(event => event.command === 'save' || event.command === 'save-if-match'))
        .toEqual([{ command: 'save-if-match', owner: 'a', identity: manifestIdentity }]);

      const baseline = (await store.read()).assets[baseKey]!.revision;
      cloud.events.length = 0;
      const updated = await store.write(write('base-sync', 'base-doc', '基地编辑', baseline, 'world-documents'));
      expect(cloud.events.filter(event => event.command === 'save' || event.command === 'save-if-match')).toEqual([
        { command: 'save', owner: 'a', identity: { ...manifestIdentity, name: expect.stringMatching(/^[a-f0-9]{32}$/u) } },
        { command: 'save-if-match', owner: 'a', identity: manifestIdentity },
      ]);
      expect(updated.assets[baseKey]?.value).toBe('基地编辑');
      expect((await listLocalBlueprintDirectory()).blueprints).toEqual(expect.arrayContaining([ordinary, unrelated]));
    } finally { unbind(); }
  });

  it('清单的通用开销和墓碑不计入资产类别，只有墓碑时分类用量为零', async () => {
    const { store, cloud } = device();
    const base = write('base', 'live', '活跃正文', null, 'world-documents');
    await store.write({ id: 'mixed', changes: [
      ...base.changes,
      { collection: 'blueprints', assetId: 'deleted', expectedRevision: null, deleted: true, value: null },
    ] });
    const manifestKey = identityKey('a', manifestIdentity);
    const encoded = cloud.rows.get(manifestKey)!.config;
    const manifest = await decompressSnapshot(encoded) as { assets: Record<string, unknown> };
    const key = orangeCloudAssetKey('world-documents', 'live');
    const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
    const attributable = bytes(key) + 1 + bytes(manifest.assets[key]);
    const { store: reader } = device(cloud);
    const mixed = await reader.read();
    expect(mixed.indexBytesByCollection).toEqual({
      'world-documents': Math.round(bytes(encoded) * attributable / bytes(manifest)),
    });

    const revision = mixed.assets[key]!.revision;
    const written = await store.write({ id: 'all-deleted', changes: [
      { collection: 'world-documents', assetId: 'live', expectedRevision: revision, deleted: true, value: null },
    ] });
    const reread = await reader.read();
    expect(reread.indexBytesByCollection).toEqual(written.indexBytesByCollection);
    expect(Object.values(reread.indexBytesByCollection ?? {}).reduce((total, usage) => total + usage, 0)).toBe(0);
    expect(bytes(cloud.rows.get(manifestKey)!.config)).toBeGreaterThan(0);
  });

  it('另一台设备抢先修改无关条目时 CAS 重试，目标已变则保留远端并报冲突', async () => {
    const a = device();
    const b = device(a.cloud);
    await a.store.write(write('seed', 'base', '初始'));
    a.cloud.controls.beforePost = () => b.store.write(write('b', 'second', '其他设备')).then(() => undefined);
    const merged = await a.store.write(write('a', 'base', '改过', 1));
    expect(Object.keys(merged.assets)).toHaveLength(2);
    a.cloud.controls.beforePost = () => b.store.write(write('b2', 'base', '再改', 3)).then(() => undefined);
    await expect(a.store.write(write('a2', 'base', '过时编辑', 3))).rejects.toBeInstanceOf(OrangeCloudConflictError);
    expect((await a.store.pending()).map(op => op.id)).toEqual(['a2']);
    expect((await a.store.read({ items: [{ collection: 'blueprints', assetId: 'base' }] })).assets[orangeCloudAssetKey('blueprints', 'base')]?.value).toBe('再改');
  });

  it.each([false, true])('连续四次 CAS 拒绝后按原不确定性处理同项冲突，先前有未知回执为 %s', async unknown => {
    const a = device();
    const b = device(a.cloud);
    const key = orangeCloudAssetKey('blueprints', 'bp');
    await a.store.write(write('base', 'bp', '基线'));
    const op = write('stale', 'bp', '我的修改', 1);
    if (unknown) {
      a.cloud.controls.beforePost = async () => { throw new TypeError('请求回执未知'); };
      await expect(a.store.write(op)).rejects.toThrow('请求回执未知');
    }
    let changes = 0;
    const concurrent = async () => {
      changes++;
      const id = 'unrelated-' + changes;
      await b.store.write(write(id, id, '无关修改', null, 'world-documents'));
      a.cloud.controls.beforePost = concurrent;
    };
    const before = a.cloud.manifestWrites().length;
    a.cloud.controls.beforePost = concurrent;
    try {
      const result = unknown ? a.store.retry() : a.store.write(op);
      await expect(result).rejects.toThrow('稍后重试');
      expect(changes).toBe(4);
      expect(a.cloud.manifestWrites()).toHaveLength(before + 8);
      expect((await a.local.all('a')).map(entry => [entry.op.id, entry.phase])).toEqual([
        ['stale', unknown ? 'sent' : 'ready'],
      ]);
    } finally { a.cloud.controls.beforePost = undefined; }
    const updated = await b.store.write(write('other', 'bp', '他端修改', 1));
    if (unknown) {
      await expect(a.store.retry()).rejects.toThrow('仍待核实');
      expect((await a.local.all('a')).map(entry => [entry.op.id, entry.phase])).toEqual([['stale', 'sent']]);
      return;
    }
    await expect(a.store.retry()).rejects.toBeInstanceOf(OrangeCloudConflictError);
    const accepted = await a.store.replaceConflict('stale', write('accepted', 'bp', '我的修改', updated.assets[key]!.revision));
    expect(accepted.assets[key]?.value).toBe('我的修改');
    expect(await a.store.pending()).toEqual([]);
  });

  it('选择使用本地时原槽原子替换，超限保留替代提交且异地确认后不会覆盖新值', async () => {
    const a = device();
    await a.store.write(write('seed', 'bp', '远端'));
    const old = write('old', 'bp', '本机');
    await expect(a.store.write(old)).rejects.toBeInstanceOf(OrangeCloudConflictError);
    const replacement = write('accepted', 'bp', '本机', 1);
    a.cloud.controls.exceeded = true;
    await expect(a.store.replaceConflict(old.id, replacement)).rejects.toMatchObject({ code: 10004 });
    const rows = await a.local.all('a');
    expect(rows.map(row => [row.slot, row.op.id])).toEqual([['operation:old', 'accepted']]);
    a.cloud.controls.exceeded = false;
    const fresh = device(a.cloud, a.local);
    await fresh.store.retry();
    expect((await a.store.replaceConflict(old.id, replacement)).assets[orangeCloudAssetKey('blueprints', 'bp')]?.operationId).toBe('accepted');
    expect(await a.store.pending()).toEqual([]);
  });

  it('不能把单纯离线/超限误当冲突，原操作被后台确认后返回确切回执', async () => {
    const { store, cloud } = device();
    const original = write('old', 'bp', '本地');
    const replacement = write('new', 'bp', '替代');
    cloud.controls.manifestExceeded = true;
    await expect(store.write(original)).rejects.toMatchObject({ code: 10004 });
    await expect(store.replaceConflict(original.id, replacement)).rejects.toThrow('仍可重试');
    expect((await store.pending()).map(item => item.id)).toEqual(['old']);
    cloud.controls.manifestExceeded = false;
    await store.retry();
    expect((await store.replaceConflict(original.id, replacement)).assets[orangeCloudAssetKey('blueprints', 'bp')]?.value).toBe('本地');
    expect(cloud.manifestWrites().filter(event => event.command === 'save')).toHaveLength(2);
  });

  it('旧画布冲突处理不会清掉排在同一槽位的新稿', async () => {
    const { store, local } = device();
    await store.write(write('server', 'c', '已改变', null, 'module-canvases'));
    store.queueCanvas(write('old', 'c', '旧草稿', null, 'module-canvases'));
    await expect(store.retry()).rejects.toBeInstanceOf(OrangeCloudConflictError);
    store.queueCanvas(write('latest', 'c', '我的更新稿', null, 'module-canvases'));
    await expect(store.replaceConflict('old', write('replacement', 'c', '旧草稿', 1, 'module-canvases'))).rejects.toThrow('其他操作处理');
    expect((await local.all('a')).map(row => row.op.id)).toEqual(['latest']);
    expect((await store.read({ items: [{ collection: 'module-canvases', assetId: 'c' }] })).assets[orangeCloudAssetKey('module-canvases', 'c')]?.value).toBe('已改变');
  });

  it('删除文件夹前的空目录检查在 CAS 重新读取后仍生效', async () => {
    const a = device();
    const b = device(a.cloud);
    await a.store.write(write('folder', 'f', { parentFolderId: null }, null, 'blueprint-folders'));
    a.cloud.controls.beforePost = () => b.store.write(write('child', 'bp', blueprint('bp', '并发新增', 'f'))).then(() => undefined);
    await expect(a.store.write({ id: 'remove', emptyFolderId: 'f', changes: [
      { collection: 'blueprint-folders', assetId: 'f', expectedRevision: 1, deleted: true, value: null },
    ] })).rejects.toBeInstanceOf(OrangeCloudConflictError);
    expect((await a.store.read()).assets[orangeCloudAssetKey('blueprint-folders', 'f')]?.deletedAt).toBeNull();
  });

  describe.each([
    {
      relation: '自定义模块被配平画布引用',
      parent: 'custom-modules', child: 'module-canvases',
      childValue: { name: '画布', stages: [{ entries: [{ moduleId: 'parent', quantity: 1 }] }] },
    },
    {
      relation: '自定义模块移入模块目录',
      parent: 'custom-module-folders', child: 'custom-modules',
      childValue: { name: '模块', folderId: 'parent' },
    },
    {
      relation: '配平画布移入画布目录',
      parent: 'module-canvas-folders', child: 'module-canvases',
      childValue: { name: '画布', folderId: 'parent' },
    },
  ] as const)('$relation', ({parent, child, childValue}) => {
    it.each([false, true])('并发删除和新增引用只允许一个结果发布，删除先到为 %s', async deleteFirst => {
      const a = device();
      const b = device(a.cloud);
      const parentKey = orangeCloudAssetKey(parent, 'parent');
      const childKey = orangeCloudAssetKey(child, 'child');
      const parentValue = { id: 'parent', name: '目标' };
      const start = await a.store.write({ id: 'seed-relation', changes: [
        ...write('parent', 'parent', parentValue, null, parent).changes,
        ...write('child', 'child', { name: '未建立引用', folderId: null }, null, child).changes,
      ] });
      const remove = { id: 'delete-parent', changes: [
        { collection: parent, assetId: 'parent', deleted: true, value: null, expectedRevision: start.assets[parentKey]!.revision },
      ] };
      const link = write('new-reference', 'child', childValue, start.assets[childKey]!.revision, child);
      a.cloud.controls.beforePost = async () => { await b.store.write(deleteFirst ? remove : link); };
      await expect(a.store.write(deleteFirst ? link : remove)).rejects.toBeInstanceOf(OrangeCloudConflictError);
      const latest = await b.store.read({items:[{collection:child,assetId:'child'}]});
      if (deleteFirst) {
        expect(latest.assets[parentKey]?.deletedAt).toEqual(expect.any(String));
        expect(latest.assets[childKey]?.value).toEqual({ name: '未建立引用', folderId: null });
      } else {
        expect(latest.assets[parentKey]?.deletedAt).toBeNull();
        expect(latest.assets[childKey]?.value).toEqual(childValue);
      }
    });

    it('同批解除引用并删除目标可以发布', async () => {
      const {store} = device();
      const seeded = await store.write({ id: 'with-reference', changes: [
        ...write('parent', 'parent', { id: 'parent', name: '目标' }, null, parent).changes,
        ...write('child', 'child', childValue, null, child).changes,
      ] });
      const parentKey = orangeCloudAssetKey(parent, 'parent');
      const childKey = orangeCloudAssetKey(child, 'child');
      const detached = { name: '已移出或解除引用', folderId: null, stages: [] };
      await store.write({ id: 'detach-and-delete', changes: [
        { collection: parent, assetId: 'parent', deleted: true, value: null, expectedRevision: seeded.assets[parentKey]!.revision },
        ...write('unlink', 'child', detached, seeded.assets[childKey]!.revision, child).changes,
      ] });
      const latest = await store.read({items:[{collection:child,assetId:'child'}]});
      expect(latest.assets[parentKey]?.deletedAt).toEqual(expect.any(String));
      expect(latest.assets[childKey]?.value).toEqual(detached);
    });
  });

  it('两设备不能分别删尽配平画布，同批删旧建新仍可提交', async () => {
    const a = device();
    const b = device(a.cloud);
    const collection = 'module-canvases';
    const remove = (assetId: string, expectedRevision: number) => ({
      collection, assetId, value: null, deleted: true, expectedRevision,
    }) as const;
    const seeded = await a.store.write({id:'seed-canvases', changes:[
      ...write('canvas-a', 'canvas-a', {name:'画布甲'}, null, collection).changes,
      ...write('canvas-b', 'canvas-b', {name:'画布乙'}, null, collection).changes,
    ]});
    const aKey = orangeCloudAssetKey(collection, 'canvas-a');
    const bKey = orangeCloudAssetKey(collection, 'canvas-b');
    const deleteA = remove('canvas-a', seeded.assets[aKey]!.revision);
    const deleteB = remove('canvas-b', seeded.assets[bKey]!.revision);
    a.cloud.controls.beforePost = async () => { await b.store.write({id:'delete-b', changes:[deleteB]}); };
    await expect(a.store.write({id:'delete-a', changes:[deleteA]})).rejects.toBeInstanceOf(OrangeCloudConflictError);
    const afterRace = await a.store.read();
    expect(afterRace.assets[aKey]?.deletedAt).toBeNull();
    expect(afterRace.assets[bKey]?.deletedAt).toEqual(expect.any(String));

    await a.store.write({id:'replace-a', changes:[
      deleteA, ...write('canvas-c', 'canvas-c', {name:'新画布'}, null, collection).changes,
    ]});
    const latest = await b.store.read({collections:[collection]});
    expect(Object.values(latest.assets).filter(asset => asset.deletedAt === null).map(asset => asset.assetId)).toEqual(['canvas-c']);
  });

  it('系统和推荐模块无需云记录，现有异常目录引用不阻断无关保存', async () => {
    const {store,cloud} = device();
    const stage = { name: '画布', stages: [{ entries: [
      { moduleId: 'system:fixture', quantity: 1 }, { moduleId: 'recommended:fixture', quantity: 2 },
    ] }] };
    await store.write(write('system-and-recommended', 'canvas', stage, null, 'module-canvases'));
    await store.write({ id: 'module-in-folder', changes: [
      ...write('folder', 'old', { id: 'old', name: '历史旧目录' }, null, 'custom-module-folders').changes,
      ...write('module', 'module', { name: '历史模块', folderId: 'old' }, null, 'custom-modules').changes,
    ] });
    const key = identityKey('a', manifestIdentity);
    const row = cloud.rows.get(key)!;
    const snapshot = await decompressSnapshot(row.config) as { assets: Record<string, unknown> };
    const missingParent = orangeCloudAssetKey('custom-module-folders', 'old');
    delete snapshot.assets[missingParent];
    cloud.rows.set(key, {...row, hash:'e'.repeat(64), config:await compressSnapshot(snapshot)});
    const changed = await store.write(write('unrelated-base', 'base', '无关基地', null, 'world-documents'));
    const moduleKey = orangeCloudAssetKey('custom-modules', 'module');
    expect(changed.assets[moduleKey]?.moduleSummary?.folderId).toBe('old');
    expect(changed.assets[missingParent]).toBeUndefined();
    expect(changed.assets[orangeCloudAssetKey('world-documents', 'base')]?.value).toBe('无关基地');
  });

  it('仅在业务条目为空的已确认云端初始化，保留竞争写入和目录条件', async () => {
    const a = device();
    const b = device(a.cloud);
    a.cloud.controls.beforePost = () => b.store.write(write('other', 'folder', { name: '先到' }, null, 'blueprint-folders')).then(() => undefined);
    await expect(a.store.write({ ...write('init', 'base', '本机', null, 'world-documents'), requireEmpty: true }))
      .rejects.toBeInstanceOf(OrangeCloudConflictError);
    await expect(a.store.write({ ...write('into', 'bp', '内容'),
      conditions: [{ collection: 'blueprint-folders', assetId: 'folder', expectedRevision: 2 }],
    })).rejects.toBeInstanceOf(OrangeCloudConflictError);
    expect(Object.keys((await a.store.read()).assets)).toEqual([orangeCloudAssetKey('blueprint-folders', 'folder')]);
  });

  it('超限持久暂存且仍查询用量，换号互相隔离，同账号重登后重试', async () => {
    const old = device();
    old.cloud.controls.exceeded = true;
    await expect(old.store.write(write('upload', 'bp', '内容'))).rejects.toMatchObject({ code: 10004 });
    expect(old.checkQuota).toHaveBeenCalledOnce();
    expect(old.store.status().phase).toBe('error');
    old.store.dispose();
    const fresh = device(old.cloud, old.local);
    fresh.switchTo('b', 'b:1');
    expect(await fresh.store.pending()).toEqual([]);
    fresh.switchTo('a', 'a:2');
    expect((await fresh.store.pending()).map(op => op.id)).toEqual(['upload']);
    old.cloud.controls.exceeded = false;
    await fresh.store.retry();
    expect(await fresh.store.pending()).toEqual([]);
    expect((await fresh.store.read({ items: [{ collection: 'blueprints', assetId: 'bp' }] })).assets[orangeCloudAssetKey('blueprints', 'bp')]?.value).toBe('内容');
  });

  it('回执丢失后识别已确认的同笔提交，后续操作不重复上传', async () => {
    const { cloud, store } = device();
    cloud.controls.afterPost = async () => { throw new TypeError('网络意外中断'); };
    await store.write(write('once', 'bp', '内容'));
    await store.retry();
    expect(cloud.manifestWrites().map(event => event.command)).toEqual(['save']);
    expect(await store.pending()).toEqual([]);
  });

  it('清单成功响应丢失并就地验真后回收确定已退役的正文', async () => {
    const a = device();
    const b = device(a.cloud);
    const key = orangeCloudAssetKey('blueprints', 'bp');
    await a.store.write(write('base', 'bp', '基线'));
    const retired = [...a.cloud.rows.values()].find(row => row.name !== manifestIdentity.name)!;
    const retiredKey = identityKey('a', retired);
    a.cloud.controls.afterPost = async () => { throw new TypeError('清单回执丢失'); };
    const view = await a.store.write(write('update', 'bp', '新正文', 1));
    expect(view.assets[key]?.value).toBe('新正文');
    expect(a.cloud.rows.has(retiredKey)).toBe(false);
    expect(a.cloud.events).toContainEqual({ command: 'delete', owner: 'a', identity: {
      ...manifestIdentity, name: retired.name,
    } });
    const confirmed = await b.store.read({ items: [{ collection: 'blueprints', assetId: 'bp' }] });
    expect(confirmed.assets[key]?.value).toBe('新正文');
    expect(await a.store.pending()).toEqual([]);
  });

  it('清单超限时其他客户端看不到部分批次，重试可发布已上传正文', async () => {
    const a = device();
    const b = device(a.cloud);
    const op = { id: 'batch', changes: [
      ...write('first', 'bp', '蓝图正文').changes,
      ...write('second', 'base', '基地正文', null, 'world-documents').changes,
    ] };
    a.cloud.controls.manifestExceeded = true;
    await expect(a.store.write(op)).rejects.toMatchObject({ code: 10004 });
    expect((await b.store.read()).assets).toEqual({});
    expect((await a.store.pending()).map(item => item.id)).toEqual([op.id]);
    a.cloud.controls.manifestExceeded = false;
    await a.store.retry();
    const view = await b.store.read({ collections: ['blueprints', 'world-documents'] });
    expect(view.assets[orangeCloudAssetKey('blueprints', 'bp')]?.value).toBe('蓝图正文');
    expect(view.assets[orangeCloudAssetKey('world-documents', 'base')]?.value).toBe('基地正文');
    expect(await a.store.pending()).toEqual([]);
  });

  it('旧清单引用的正文被回收后重读清单，返回新内容而非假空', async () => {
    const a = device();
    const b = device(a.cloud);
    const key = orangeCloudAssetKey('blueprints', 'bp');
    await a.store.write(write('initial', 'bp', '初稿'));
    const body = [...a.cloud.rows.values()].find(row => row.name !== manifestIdentity.name)!;
    a.cloud.controls.beforeBodyList = async () => {
      await a.store.write(write('replacement', 'bp', '新稿', 1));
      expect(a.cloud.rows.has(identityKey('a', body))).toBe(false);
    };
    const view = await b.store.read({ items: [{ collection: 'blueprints', assetId: 'bp' }] });
    expect(view.assets[key]?.value).toBe('新稿');
  });

  it('回收已退役正文时保留其他客户端暂停发布的正文', async () => {
    const a = device();
    const b = device(a.cloud);
    await b.store.write(write('initial', 'bp', '他端初稿'));
    const key = orangeCloudAssetKey('world-documents', 'base');
    let staged: FakeOrangeCloudRow | undefined;
    a.cloud.controls.beforePost = async () => {
      const bodyRows = [...a.cloud.rows.values()].filter(row => row.name !== manifestIdentity.name);
      staged = bodyRows.find(row => row.id === Math.max(...bodyRows.map(item => item.id)));
      await b.store.write(write('replacement', 'bp', '他端新稿', 1));
      expect(a.cloud.rows.get(identityKey('a', staged!))).toEqual(staged);
      expect((await b.store.read()).assets[key]).toBeUndefined();
    };
    await a.store.write(write('paused', 'base', '本机基地', null, 'world-documents'));
    const confirmed = await b.store.read({ items: [{ collection: 'world-documents', assetId: 'base' }] });
    expect(confirmed.assets[key]?.value).toBe('本机基地');
    expect(a.cloud.rows.get(identityKey('a', staged!))).toEqual(staged);
  });

  it('切换账号后丢弃旧账号的迟到正文，随后读取当前账号', async () => {
    const a = device();
    const b = device(a.cloud);
    b.switchTo('b', 'b:1');
    await a.store.write(write('a-seed', 'bp', 'A 正文'));
    await b.store.write(write('b-seed', 'bp', 'B 正文'));
    const selection = { items: [{ collection: 'blueprints' as const, assetId: 'bp' }] };
    a.cloud.controls.beforeBodyList = async () => { a.switchTo('b', 'b:1'); };
    await expect(a.store.read(selection)).rejects.toThrow();
    const current = await a.store.read(selection);
    expect(current.accountKey).toBe('b');
    expect(current.assets[orangeCloudAssetKey('blueprints', 'bp')]?.value).toBe('B 正文');
  });

  it('回执丢失后同项已由他端更新，核实原操作时不覆盖他端成果', async () => {
    const a = device();
    const b = device(a.cloud);
    const key = orangeCloudAssetKey('blueprints', 'bp');
    a.cloud.controls.afterPost = async () => {
      const revision = (await b.store.read()).assets[key]!.revision;
      await b.store.write(write('subsequent', 'bp', '后续成果', revision));
      throw new TypeError('清单回执丢失');
    };
    await a.store.write(write('original', 'bp', '初稿')).catch(() => undefined);
    const beforeRetry = a.cloud.manifestWrites().length;
    await a.store.retry().catch(() => undefined);
    expect(a.cloud.manifestWrites()).toHaveLength(beforeRetry);
    expect((await b.store.read({ items: [{ collection: 'blueprints', assetId: 'bp' }] })).assets[key]?.value).toBe('后续成果');
  });

  it('本地改存必须保存成功才取消超限的新建，之后不会补传', async () => {
    const { cloud, store } = device();
    const op = write('move-local', 'bp', '内容');
    cloud.controls.exceeded = true;
    await expect(store.write(op)).rejects.toMatchObject({ code: 10004 });
    await expect(store.saveLocally(op, async () => { throw new Error('本机不可写'); })).rejects.toThrow('本机不可写');
    expect((await store.pending()).map(item => item.id)).toEqual(['move-local']);
    await expect(store.saveLocally(op, async () => 'local-id')).resolves.toBe('local-id');
    cloud.controls.exceeded = false;
    await store.retry();
    expect(cloud.rows.size).toBe(0);
    expect(await store.pending()).toEqual([]);
  });

  it('超限蓝图重试在途时改存普通目录，保留他端后续版本并且无关待写仍可提交', async () => {
    vi.stubGlobal('indexedDB', createFakeIndexedDbFactory());
    const local = device();
    const remote = device(local.cloud);
    const unbind = bindOrangeCloudData(local.store);
    const attempt: BlueprintSaveAttempt = { id: 'fallback' };
    const document = blueprint('draft', '本机新建蓝图');
    const updatedRemotely = blueprint(attempt.id, '他端更新');
    const unrelated = write('another', 'other', '无关待写', null, 'world-documents');
    const accepted = gate();
    const release = gate();
    try {
      local.cloud.controls.exceeded = true;
      await expect(saveLibraryBlueprint(document, ORANGE_BLUEPRINT_ROOT, null, attempt)).rejects.toMatchObject({ code: 10004 });
      expect(local.store.status().phase).toBe('error');
      await expect(local.store.write(unrelated)).rejects.toMatchObject({ code: 10004 });
      local.cloud.controls.exceeded = false;
      local.cloud.controls.afterPost = async () => {
        accepted.open();
        await release.wait;
      };
      const retry = local.store.retry();
      const fallback = (async () => {
        await accepted.wait;
        const save = saveLibraryBlueprint(document, null, null, attempt);
        const conflict = expect(save).rejects.toBeInstanceOf(OrangeCloudConflictError);
        try {
          expect((await listLocalBlueprintDirectory()).blueprints).toEqual([]);
          const key = orangeCloudAssetKey('blueprints', attempt.id);
          const created = (await remote.store.read()).assets[key]!;
          await remote.store.write(write('from-another-device', attempt.id, updatedRemotely, created.revision));
        } finally { release.open(); }
        await conflict;
      })();
      await Promise.all([retry, fallback]);
      expect(local.error).toHaveBeenCalledWith(expect.stringContaining('请处理冲突后再保存'));
      expect(local.store.status()).toEqual({ phase: 'error', error: expect.stringContaining('请处理冲突后再保存') });
      expect((await local.store.pending()).map(op => op.id)).toEqual([attempt.id]);
      expect((await listLocalBlueprintDirectory()).blueprints.map(record => record.name)).toEqual([document.name]);
      const confirmed = await remote.store.read({ items: [{ collection: 'blueprints', assetId: attempt.id },
        { collection: 'world-documents', assetId: 'other' }] });
      expect(confirmed.assets[orangeCloudAssetKey('blueprints', attempt.id)]).toMatchObject({ value: updatedRemotely, deletedAt: null });
      expect(confirmed.assets[orangeCloudAssetKey('world-documents', 'other')]?.value).toBe('无关待写');
    } finally {
      release.open();
      unbind();
    }
  });

  it('早先回执未知时，后来一次超限不能证明从未落库，改存后封住迟到的旧请求', async () => {
    const { cloud, store, local } = device();
    const op = write('ambiguous', 'bp', '内容');
    cloud.controls.beforePost = async () => { throw new TypeError('发送后断线'); };
    await expect(store.write(op)).rejects.toThrow('发送后断线');
    cloud.controls.exceeded = true;
    await expect(store.retry()).rejects.toMatchObject({ code: 10004 });
    expect((await local.all('a'))[0]?.phase).toBe('sent');
    cloud.controls.exceeded = false;
    await store.saveLocally(op, async () => 'local-id');
    const entry = (await store.read()).assets[orangeCloudAssetKey('blueprints', 'bp')];
    expect(entry?.deletedAt).toEqual(expect.any(String));
    expect(await store.pending()).toEqual([]);
  });

  it('跨目录写入确认后，刷新会继续处理本地收尾且不重复上传', async () => {
    const first = device();
    let fail = true;
    const finish = vi.fn(async () => { if (fail) throw new Error('本地来源暂时不可写'); });
    const remove = registerOrangeCloudFinalizer('test-move', finish);
    try {
      await expect(first.store.write({ ...write('move', 'bp', '内容'), finalizer: 'test-move' })).rejects.toThrow('本地来源暂时不可写');
      first.store.dispose();
      fail = false;
      const fresh = device(first.cloud, first.local);
      await fresh.store.retry();
      expect(finish).toHaveBeenCalledTimes(2);
      expect(first.cloud.manifestWrites().map(event => event.command)).toEqual(['save']);
      expect(await fresh.store.pending()).toEqual([]);
    } finally { remove(); }
  });

  it('云端移出前先幂等落到本机，普通存储失败时云端原件仍在', async () => {
    const { store, cloud, local } = device();
    const key = orangeCloudAssetKey('blueprints', 'bp');
    await store.write(write('create', 'bp', '内容'));
    let fail = true;
    const copy = vi.fn(async (_op: OrangeCloudWrite, view: OrangeCloudView) => {
      expect(view.assets[key]?.value).toBe('内容');
      if (fail) throw new Error('普通目录不可写');
    });
    const unregister = registerOrangeCloudFinalizer('test-move-out', copy);
    try {
      const op: OrangeCloudWrite = { id: 'withdraw', changes: [
        { collection: 'blueprints', assetId: 'bp', expectedRevision: 1, deleted: true, value: null },
      ], beforeCommit: 'test-move-out' };
      await expect(store.write(op)).rejects.toThrow('普通目录不可写');
      expect((await store.read()).assets[key]?.deletedAt).toBeNull();
      store.dispose();
      fail = false;
      const fresh = device(cloud, local);
      await fresh.store.retry();
      expect(copy).toHaveBeenCalledTimes(2);
      expect((await fresh.store.read()).assets[key]?.deletedAt).toEqual(expect.any(String));
    } finally { unregister(); }
  });

  it.each(['world-documents', 'module-canvases'] as const)('%s 上传在途时仍接收下一稿，旧回执和拒绝均不清除新稿', async collection => {
    const { store, cloud } = device();
    const accepted = gate();
    const release = gate();
    cloud.controls.afterPost = async () => { accepted.open(); await release.wait; };
    store.queueCanvas(write('first', 'doc', '第一稿', null, collection));
    const inFlight = store.retry();
    try {
      await accepted.wait;
      store.queueCanvas(write('latest', 'doc', '第二稿', null, collection));
      expect((await store.pending()).map(op => op.id)).toEqual(['latest']);
    } finally { release.open(); }
    await inFlight;
    expect((await store.pending()).map(op => op.id)).toEqual(['latest']);
    cloud.controls.exceeded = true;
    await expect(store.retry()).rejects.toMatchObject({ code: 10004 });
    expect(store.status().phase).toBe('error');
    expect((await store.pending())[0]?.changes[0]?.value).toBe('第二稿');
    expect((await store.read({ items: [{ collection, assetId: 'doc' }] })).assets[orangeCloudAssetKey(collection, 'doc')]?.value).toBe('第一稿');
    cloud.controls.exceeded = false;
    await store.retry();
    expect((await store.read({ items: [{ collection, assetId: 'doc' }] })).assets[orangeCloudAssetKey(collection, 'doc')]?.value).toBe('第二稿');
    expect(await store.pending()).toEqual([]);
  });
});
