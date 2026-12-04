// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BLUEPRINT_SCHEMA_VERSION, createBlueprintDocument } from '@/domain/document/blueprint-document';
import { listBlueprintDirectory as listLocalBlueprintDirectory, saveBlueprintDocument } from '@/shared/storage/blueprint-storage';
import { ORANGE_BLUEPRINT_ROOT, listBlueprintDirectory, openBlueprintRecord, saveLibraryBlueprint,
  type BlueprintSaveAttempt } from '@/shared/storage/orange-cloud-blueprints';
import { OrangeCloudConflictError, bindOrangeCloudData, orangeCloudAssetKey, registerOrangeCloudFinalizer,
  type OrangeCloudAsset, type OrangeCloudCollection, type OrangeCloudView, type OrangeCloudWrite } from '@/shared/storage/orange-cloud-data';
import { YituliuApiError } from '@/shared/storage/yituliu-session';
import { createStableJsonHash } from '@/shared/storage/hash-utils';
import { compressSnapshot } from '@/sync/clients/yituliu/codec';
import type { OrangeCloudJournal, OrangeCloudJournalEntry } from '@/sync/clients/yituliu/orange-cloud-journal';
import { OrangeCloudStore } from '@/sync/clients/yituliu/orange-cloud-store';
import { createFakeIndexedDbFactory } from './fake-indexed-db';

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

type Row = { id: number; hash: string; config: unknown };

function server() {
  const rows = new Map<string, Row>();
  const events: string[] = [];
  const controls = {
    beforePost: undefined as (() => Promise<void>) | undefined,
    afterPost: undefined as (() => Promise<void>) | undefined,
    exceeded: false,
  };
  let revision = 0;
  return { rows, events, controls, async request(owner: string, path: string, init?: RequestInit) {
    if (init?.method !== 'POST') {
      expect(init?.cache).toBe('no-store');
      expect(path).toMatch(/^\/oauth2\/config\/list\?/u);
      events.push('list');
      return rows.has(owner) ? [structuredClone(rows.get(owner))] : [];
    }
    const command = path.slice(path.lastIndexOf('/') + 1);
    events.push(command);
    const before = controls.beforePost;
    controls.beforePost = undefined;
    await before?.();
    if (controls.exceeded) throw new YituliuApiError(400, 10004);
    const body = JSON.parse(String(init.body)) as Row & { expectedHash?: string };
    const row = rows.get(owner);
    if (command === 'save' ? row !== undefined : (!row || row.id !== body.id || row.hash !== body.expectedHash)) {
      throw new YituliuApiError(409, 10005);
    }
    const saved = { id: 1, hash: (++revision).toString(16).padStart(64, '0'), config: body.config };
    rows.set(owner, saved);
    const after = controls.afterPost;
    controls.afterPost = undefined;
    await after?.();
    return { id: saved.id, hash: saved.hash };
  } };
}

function write(id: string, assetId: string, value: unknown, expectedRevision: number | null = null,
  collection: OrangeCloudCollection = 'blueprints'): OrangeCloudWrite {
  return { id, changes: [{ collection, assetId, value, expectedRevision }] };
}

const stores: OrangeCloudStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) store.dispose();
  vi.unstubAllGlobals();
});

function device(cloud = server(), local = journal()) {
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
  it('每次独立打开都在线校验，兼容旧版业务键且编辑副本不会更改缓存', async () => {
    const { store, cloud } = device();
    const assetId = 'legacy';
    const key = orangeCloudAssetKey('blueprints', assetId);
    const value = { name: '旧蓝图' };
    const snapshot = { format: 1, revision: 3, assets: { [key]: {
      collection: 'blueprints', assetId, contentHash: createStableJsonHash(value), revision: 3,
      committedAt: '2026-12-01', deletedAt: null, value,
    } } };
    cloud.rows.set('a', { id: 1, hash: 'c'.repeat(64), config: await compressSnapshot(snapshot) });
    const first = await store.read();
    (first.assets[key]!.value as typeof value).name = '未保存';
    expect((await store.read()).assets[key]!.value).toEqual({ name: '旧蓝图' });
    await store.write(write('edit', assetId, { name: '已保存' }, 3));
    expect(cloud.events).toEqual(['list', 'list', 'list', 'save-if-match']);
  });

  it('旧版压缩快照在其他业务先同步后仍能重建云目录，墓碑与同 ID 普通副本保持隔离', async () => {
    vi.stubGlobal('indexedDB', createFakeIndexedDbFactory());
    const { store, cloud } = device();
    const unbind = bindOrangeCloudData(store);
    const root = blueprint('root-blueprint', '云端根蓝图');
    const nested = blueprint('same', '同名蓝图', 'inner');
    const removed = blueprint('removed', '已删除蓝图', 'inner');
    const folder = (folderId: string, parentFolderId: string | null, name: string) => ({
      kind: 'folder', schemaVersion: BLUEPRINT_SCHEMA_VERSION, folderId, parentFolderId, name,
      updatedAt: root.updatedAt, createdAt: root.createdAt,
    });
    const legacyEntries: Array<Omit<OrangeCloudAsset, 'contentHash' | 'revision'> & { committedAt: string }> = [
      { collection: 'blueprints', assetId: root.blueprintId, value: root, deletedAt: null, committedAt: root.updatedAt },
      { collection: 'blueprint-folders', assetId: 'outer', value: folder('outer', null, '外层'), deletedAt: null, committedAt: root.updatedAt },
      { collection: 'blueprint-folders', assetId: 'inner', value: folder('inner', 'outer', '内层'), deletedAt: null, committedAt: root.updatedAt },
      { collection: 'blueprints', assetId: nested.blueprintId, value: nested, deletedAt: null, committedAt: root.updatedAt },
      { collection: 'blueprints', assetId: removed.blueprintId, value: removed, deletedAt: root.updatedAt, committedAt: root.updatedAt },
    ];
    try {
      const assets = Object.fromEntries(legacyEntries.map(entry => [orangeCloudAssetKey(entry.collection, entry.assetId), {
        ...entry, revision: 3, contentHash: createStableJsonHash(entry.value),
      }]));
      cloud.rows.set('a', { id: 1, hash: 'c'.repeat(64), config: await compressSnapshot({ format: 1, revision: 3, assets }) });
      const ordinary = await saveBlueprintDocument(blueprint('same', '同名蓝图'));
      const unrelated = await saveBlueprintDocument(blueprint('ordinary', '本机私有蓝图'));
      const synced = await store.write(write('base-sync', 'base-doc', '基地数据', null, 'world-documents'));
      expect(synced.assets).toMatchObject(assets);
      expect(synced.assets[orangeCloudAssetKey('blueprints', 'ordinary')]).toBeUndefined();

      const cloudRoot = await listBlueprintDirectory(ORANGE_BLUEPRINT_ROOT);
      expect(cloudRoot.blueprints.map(record => record.name)).toEqual([root.name]);
      expect(cloudRoot.folders.map(entry => entry.name)).toEqual(['外层']);
      const outer = await listBlueprintDirectory(cloudRoot.folders[0]!.folderId);
      expect(outer.folders.map(entry => entry.name)).toEqual(['内层']);
      const inner = await listBlueprintDirectory(outer.folders[0]!.folderId);
      expect(inner.blueprints.map(entry => entry.blueprintId)).toEqual([nested.blueprintId]);
      expect((await openBlueprintRecord(inner.blueprints[0]!)).parentFolderId).toBe(inner.parentFolderId);
      expect((await listLocalBlueprintDirectory()).blueprints).toEqual(expect.arrayContaining([ordinary, unrelated]));
    } finally { unbind(); }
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
    expect((await a.store.read()).assets[orangeCloudAssetKey('blueprints', 'base')]?.value).toBe('再改');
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
    cloud.controls.exceeded = true;
    await expect(store.write(original)).rejects.toMatchObject({ code: 10004 });
    await expect(store.replaceConflict(original.id, replacement)).rejects.toThrow('仍可重试');
    expect((await store.pending()).map(item => item.id)).toEqual(['old']);
    cloud.controls.exceeded = false;
    await store.retry();
    expect((await store.replaceConflict(original.id, replacement)).assets[orangeCloudAssetKey('blueprints', 'bp')]?.value).toBe('本地');
    expect(cloud.events.filter(method => method === 'save')).toHaveLength(2);
  });

  it('旧画布冲突处理不会清掉排在同一槽位的新稿', async () => {
    const { store, local } = device();
    await store.write(write('server', 'c', '已改变', null, 'module-canvases'));
    store.queueCanvas(write('old', 'c', '旧草稿', null, 'module-canvases'));
    await expect(store.retry()).rejects.toBeInstanceOf(OrangeCloudConflictError);
    store.queueCanvas(write('latest', 'c', '我的更新稿', null, 'module-canvases'));
    await expect(store.replaceConflict('old', write('replacement', 'c', '旧草稿', 1, 'module-canvases'))).rejects.toThrow('其他操作处理');
    expect((await local.all('a')).map(row => row.op.id)).toEqual(['latest']);
    expect((await store.read()).assets[orangeCloudAssetKey('module-canvases', 'c')]?.value).toBe('已改变');
  });

  it('删除文件夹前的空目录检查在 CAS 重新读取后仍生效', async () => {
    const a = device();
    const b = device(a.cloud);
    await a.store.write(write('folder', 'f', { parentFolderId: null }, null, 'blueprint-folders'));
    a.cloud.controls.beforePost = () => b.store.write(write('child', 'bp', { parentFolderId: 'f' })).then(() => undefined);
    await expect(a.store.write({ id: 'remove', emptyFolderId: 'f', changes: [
      { collection: 'blueprint-folders', assetId: 'f', expectedRevision: 1, deleted: true, value: null },
    ] })).rejects.toBeInstanceOf(OrangeCloudConflictError);
    expect((await a.store.read()).assets[orangeCloudAssetKey('blueprint-folders', 'f')]?.deletedAt).toBeNull();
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
    expect((await fresh.store.read()).assets[orangeCloudAssetKey('blueprints', 'bp')]?.value).toBe('内容');
  });

  it('回执丢失后识别已确认的同笔提交，后续操作不重复上传', async () => {
    const { cloud, store } = device();
    cloud.controls.afterPost = async () => { throw new TypeError('网络意外中断'); };
    await store.write(write('once', 'bp', '内容'));
    await store.retry();
    expect(cloud.events.filter(method => method !== 'list')).toEqual(['save']);
    expect(await store.pending()).toEqual([]);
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
      const confirmed = await remote.store.read();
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
      expect(first.cloud.events.filter(method => method !== 'list')).toEqual(['save']);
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
    expect((await store.read()).assets[orangeCloudAssetKey(collection, 'doc')]?.value).toBe('第一稿');
    cloud.controls.exceeded = false;
    await store.retry();
    expect((await store.read()).assets[orangeCloudAssetKey(collection, 'doc')]?.value).toBe('第二稿');
    expect(await store.pending()).toEqual([]);
  });
});
