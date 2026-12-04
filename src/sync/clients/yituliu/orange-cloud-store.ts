import { checkOrangeCloudFallback, clearOrangeCloudFallbackReceipt, finishOrangeCloudLocalStep, notifyOrangeCloudCommitted, notifyOrangeCloudWrites,
  orangeCloudAssetKey, OrangeCloudConflictError, type OrangeCloudDataPort, type OrangeCloudReadSelection, type OrangeCloudFallbackRecovery,
  type OrangeCloudView, type OrangeCloudWrite, type OrangeCloudWriteState } from '@/shared/storage/orange-cloud-data';
import { stringifyCanonicalJson } from '@/shared/storage/hash-utils';
import { createUuid } from '@/domain/shared/uuid';
import { YituliuApiError } from '@/shared/storage/yituliu-session';
import type { OrangeCloudJournal, OrangeCloudJournalEntry } from './orange-cloud-journal';
import { OrangeCloudRecord, type OrangeCloudScope } from './orange-cloud-record';
import type { YituliuTransport } from './yituliu-remote';

interface StoreOptions {
  journal: OrangeCloudJournal;
  scope(): OrangeCloudScope | null;
  transport(scope: OrangeCloudScope, signal: AbortSignal): YituliuTransport;
  error(message: string): void;
  checkQuota(): Promise<void>;
}

interface LiveRecord {
  readonly record: OrangeCloudRecord;
  readonly controller: AbortController;
}

interface CanvasLane {
  readonly id: string;
  readonly baseRevision: number | null;
  sequence: number;
  firstQueued: number;
  timer?: ReturnType<typeof setTimeout>;
}

const localLocks = new Map<string, Promise<void>>();

/** 同笔操作的前台提交、其他标签页手动重试以及改存必须串行。远端最终裁决始终通过 CAS。 */
async function withOperationLock<T>(scope: OrangeCloudScope, slot: string, work: () => Promise<T>): Promise<T> {
  const key = 'industrial-planner-orange-cloud:' + JSON.stringify([scope.accountKey, slot]);
  if (globalThis.navigator?.locks) return navigator.locks.request(key, work);
  const previous = localLocks.get(key) ?? Promise.resolve();
  const running = previous.then(work);
  const settled = running.then(() => undefined, () => undefined);
  localLocks.set(key, settled);
  try { return await running; }
  finally { if (localLocks.get(key) === settled) localLocks.delete(key); }
}

function sameEntry(left: OrangeCloudJournalEntry | null, right: OrangeCloudJournalEntry): boolean {
  return left?.op.id === right.op.id && left.canvas?.sequence === right.canvas?.sequence;
}

function message(error: unknown): string { return error instanceof Error ? error.message : String(error); }

export class OrangeCloudStore implements OrangeCloudDataPort {
  private live: LiveRecord | null = null;
  private readonly canvas = new Map<string, CanvasLane>();
  private readonly timers = new Set<ReturnType<typeof setTimeout>>();
  private changes = 0;
  private readonly pendingSlots = new Set<string>();
  private readonly errors = new Map<string, string>();
  private inProgress = 0;
  private disposed = false;
  private staging: Promise<void> = Promise.resolve();

  constructor(private readonly options: StoreOptions) {}

  syncScope(): void {
    const scope = this.options.scope();
    if (!this.live || (scope?.accountKey === this.live.record.scope.accountKey && scope.sessionId === this.live.record.scope.sessionId)) return;
    this.clearLive();
    notifyOrangeCloudWrites();
  }

  private clearLive(): void {
    const previous = this.live;
    this.live = null;
    previous?.controller.abort();
    for (const timer of this.timers) clearTimeout(timer);
    this.timers.clear();
    this.changes++;
    this.canvas.clear();
    this.errors.clear();
    this.pendingSlots.clear();
    this.inProgress = 0;
  }

  dispose(): void { this.disposed = true; this.clearLive(); }

  private active(op?: OrangeCloudWrite): OrangeCloudRecord {
    this.syncScope();
    const scope = this.options.scope();
    if (!scope || this.disposed) throw new Error('请先登录并开启酸橙云同步。');
    if ((op?.accountKey && op.accountKey !== scope.accountKey) || (op?.sessionId && op.sessionId !== scope.sessionId)) {
      throw new Error('酸橙云账号已切换，请重新打开。');
    }
    if (!this.live) {
      const controller = new AbortController();
      const record = new OrangeCloudRecord(scope, this.options.transport(scope, controller.signal));
      this.live = { record, controller };
    }
    return this.live.record;
  }

  private stillActive(record: OrangeCloudRecord): boolean {
    const scope = this.options.scope();
    return !this.disposed && this.live?.record === record && scope?.accountKey === record.scope.accountKey
      && scope.sessionId === record.scope.sessionId;
  }

  private assertActive(record: OrangeCloudRecord): void {
    if (!this.stillActive(record)) throw new Error('酸橙云同步已停用或账号已切换。');
  }

  private afterSync(record: OrangeCloudRecord): void {
    if (this.stillActive(record)) void this.options.checkQuota().catch(() => undefined);
  }

  private report(record: OrangeCloudRecord, error: unknown, slot?: string): void {
    if (!this.stillActive(record)) return;
    if (slot) this.errors.set(slot, message(error));
    this.options.error(message(error));
    notifyOrangeCloudWrites();
  }

  status(): OrangeCloudWriteState {
    const error = this.errors.values().next().value;
    if (error) return { phase: 'error', error };
    if (this.inProgress > 0) return { phase: 'saving', error: null };
    return { phase: this.pendingSlots.size ? 'pending' : 'idle', error: null };
  }

  async read(selection?: OrangeCloudReadSelection): Promise<OrangeCloudView> {
    const record = this.active();
    try {
      const current = await record.readView(selection);
      this.assertActive(record);
      return current;
    } catch (error) { this.report(record, error); throw error; }
  }

  private entry(record: OrangeCloudRecord, op: OrangeCloudWrite, slot: string): OrangeCloudJournalEntry {
    if (!op.id || !op.changes.length || op.changes.some(change => !change.assetId || (!change.deleted && change.value === undefined))) {
      throw new Error('酸橙云写入缺少业务身份或正文。');
    }
    const targets = new Set(op.changes.map(change => orangeCloudAssetKey(change.collection, change.assetId)));
    if (targets.size !== op.changes.length) throw new Error('一次酸橙云写入中存在重复业务条目。');
    return { owner: record.scope.accountKey, slot, op: structuredClone(op), order: Date.now(), phase: 'ready' };
  }

  private async update(record: OrangeCloudRecord, entry: OrangeCloudJournalEntry,
    patch: (current: OrangeCloudJournalEntry) => OrangeCloudJournalEntry | null): Promise<OrangeCloudJournalEntry | null> {
    const next = await this.options.journal.update(entry.owner, entry.slot, current => sameEntry(current, entry) ? patch(current!) : current);
    if (this.stillActive(record)) {
      this.changes++;
      if (next) this.pendingSlots.add(entry.slot);
      else this.pendingSlots.delete(entry.slot);
      notifyOrangeCloudWrites();
    }
    return next;
  }

  private async pendingEntries(record: OrangeCloudRecord): Promise<OrangeCloudJournalEntry[]> {
    await this.staging;
    const version = this.changes;
    const entries = await this.options.journal.all(record.scope.accountKey);
    this.assertActive(record);
    if (version === this.changes && (entries.length !== this.pendingSlots.size || entries.some(entry => !this.pendingSlots.has(entry.slot)))) {
      this.pendingSlots.clear();
      for (const entry of entries) this.pendingSlots.add(entry.slot);
      notifyOrangeCloudWrites();
    }
    return entries;
  }

  async pending(): Promise<readonly OrangeCloudWrite[]> {
    if (!this.options.scope() || this.disposed) return [];
    return (await this.pendingEntries(this.active())).map(entry => entry.op);
  }

  private async send(record: OrangeCloudRecord, entry: OrangeCloudJournalEntry): Promise<OrangeCloudView> {
    this.assertActive(record);
    this.inProgress++;
    this.errors.delete(entry.slot);
    this.pendingSlots.add(entry.slot);
    notifyOrangeCloudWrites();
    try {
      if (entry.phase === 'fallback' || entry.phase === 'withdraw') {
        throw new Error('该笔新建蓝图正在改存到本地。');
      }
      const confirmed = entry.phase === 'confirmed' ? await record.read() : await record.commit(entry, async () => {
        const updated = await this.update(record, entry, current => ({ ...current, phase: 'sent' }));
        if (!sameEntry(updated, entry)) throw new SupersededCanvas();
      }, async () => {
        this.assertActive(record);
        if (entry.phase !== 'sent') {
          await this.update(record, entry, current => ({ ...current, phase: 'ready' }));
        }
      });
      this.assertActive(record);
      const published = record.view(confirmed);
      const assets = { ...published.assets };
      for (const change of entry.op.changes) {
        const key = orangeCloudAssetKey(change.collection, change.assetId);
        const asset = assets[key];
        if (asset?.operationId === entry.op.id && !change.deleted) {
          assets[key] = { ...asset, value: structuredClone(change.value) };
        }
      }
      const view = { ...published, assets };
      if (entry.op.finalizer) {
        await this.update(record, entry, current => ({ ...current, phase: 'confirmed' }));
        this.assertActive(record);
        await finishOrangeCloudLocalStep(entry.op, view);
      }
      this.assertActive(record);
      await this.update(record, entry, () => null);
      this.assertActive(record);
      notifyOrangeCloudCommitted(entry.op.id, view);
      return view;
    } catch (error) {
      if (error instanceof OrangeCloudConflictError && entry.phase !== 'sent') {
        await this.update(record, entry, current => ({ ...current, phase: 'ready' }));
      }
      if (error instanceof YituliuApiError && error.code === 10004) {
        // 本次 10004 只否定本次请求。若更早有回执未知的同一笔请求，改存仍需核实并防止迟到提交。
        await this.update(record, entry, current => ({ ...current, phase: entry.phase === 'sent' ? 'sent' : 'quota' }));
      }
      if (!(error instanceof SupersededCanvas)) this.report(record, error, entry.slot);
      throw error;
    } finally {
      if (this.stillActive(record)) { this.inProgress--; notifyOrangeCloudWrites(); }
    }
  }

  async write(op: OrangeCloudWrite): Promise<OrangeCloudView> {
    const record = this.active(op);
    const pending = (await this.pendingEntries(record)).find(row => row.op.id === op.id);
    const entry = this.entry(record, op, pending?.slot ?? 'operation:' + op.id);
    try {
      return await withOperationLock(record.scope, entry.slot, async () => {
        this.assertActive(record);
        const staged = await this.options.journal.update(entry.owner, entry.slot, current => {
          if (current && stringifyCanonicalJson(current.op.changes) !== stringifyCanonicalJson(op.changes)) {
            throw new OrangeCloudConflictError(op.id, current.op.changes);
          }
          return current ?? entry;
        });
        return this.send(record, staged!);
      });
    } finally { this.afterSync(record); }
  }

  async replaceConflict(id: string, replacement: OrangeCloudWrite): Promise<OrangeCloudView> {
    const record = this.active(replacement);
    if (!id || id === replacement.id) throw new Error('冲突重试需要新的操作身份。');
    const rows = await this.pendingEntries(record);
    const initial = rows.find(entry => entry.op.id === id) ?? rows.find(entry => entry.op.id === replacement.id);
    const next = this.entry(record, replacement, initial?.slot ?? 'operation:' + id);
    try {
      return await withOperationLock(record.scope, next.slot, async () => {
        this.assertActive(record);
        const current = await this.options.journal.update(next.owner, next.slot, row => row);
        if (current?.op.id === replacement.id) {
          if (stringifyCanonicalJson(current.op.changes) !== stringifyCanonicalJson(replacement.changes)) {
            throw new Error('冲突重试身份已用于其他内容。');
          }
          return this.send(record, current);
        }
        if (!current || current.op.id !== id || (initial && !sameEntry(current, initial))) {
          const inspection = await record.inspect(next);
          this.assertActive(record);
          // 原意图或替代提交已被另一标签页确认。没有确凿回执时绝不复活被撤销/替换的草稿。
          if (inspection.result === 'confirmed' || replacement.changes.every(change =>
            inspection.state.snapshot.assets[orangeCloudAssetKey(change.collection, change.assetId)]?.operationId === id)) {
            return record.readView({items: replacement.changes});
          }
          throw new Error('这笔酸橙云修改已被其他操作处理，请重新打开。');
        }
        if (current.phase === 'fallback' || current.phase === 'withdraw') throw new Error('该笔蓝图正在改存到本地。');
        const inspected = await record.inspect(current);
        this.assertActive(record);
        if (inspected.result === 'confirmed' || current.phase === 'confirmed') {
          return this.send(record, { ...current, phase: 'confirmed' });
        }
        if (inspected.result !== 'conflict') throw new Error('原酸橙云写入仍可重试。');
        const targets = new Set(current.op.changes.map(change => orangeCloudAssetKey(change.collection, change.assetId)));
        if (replacement.changes.some(change => !targets.has(orangeCloudAssetKey(change.collection, change.assetId)))) {
          throw new Error('替代提交超出原操作的范围。');
        }
        const updated = await this.update(record, current, old => ({ ...next, order: old.order, canvas: old.canvas }));
        if (!updated || updated.op.id !== next.op.id) throw new Error('已收到较新的编辑，请重新打开。');
        return this.send(record, updated);
      });
    } finally { this.afterSync(record); }
  }

  queueCanvas(op: OrangeCloudWrite): void {
    const record = this.active(op);
    const change = op.changes[0];
    if (op.changes.length !== 1 || !change || change.deleted ||
        (change.collection !== 'world-documents' && change.collection !== 'module-canvases')) {
      throw new Error('只有画布正文可进入酸橙云后台上传队列。');
    }
    const key = orangeCloudAssetKey(change.collection, change.assetId);
    let lane = this.canvas.get(key);
    if (!lane || lane.baseRevision !== change.expectedRevision) {
      // 基线变更后开启新的编辑序列，旧序列中已经排定的待传仍然完成。
      lane = { id: createUuid(), sequence: 0, baseRevision: change.expectedRevision, firstQueued: Date.now() };
      this.canvas.set(key, lane);
    }
    const queued = lane;
    const slot = 'canvas:' + queued.id;
    const entry: OrangeCloudJournalEntry = {
      ...this.entry(record, op, slot), canvas: { id: queued.id, sequence: ++queued.sequence },
    };
    if (queued.timer === undefined) queued.firstQueued = Date.now();
    if (queued.timer !== undefined) { clearTimeout(queued.timer); this.timers.delete(queued.timer); }
    this.changes++;
    this.pendingSlots.add(slot);
    notifyOrangeCloudWrites();
    const stage = this.staging.then(async () => {
      await this.options.journal.update(entry.owner, slot, () => entry);
    });
    this.staging = stage.catch(error => this.report(record, error, slot));
    const delay = Math.max(0, Math.min(5_000, queued.firstQueued + 30_000 - Date.now()));
    queued.timer = setTimeout(() => {
      this.timers.delete(queued.timer!);
      queued.timer = undefined;
      void stage.then(async () => {
        if (this.stillActive(record)) await this.flushSlot(record, slot);
      }).catch(() => undefined).finally(() => this.afterSync(record));
    }, delay);
    this.timers.add(queued.timer);
  }

  private async flushSlot(record: OrangeCloudRecord, slot: string): Promise<void> {
    await withOperationLock(record.scope, slot, async () => {
      this.assertActive(record);
      const current = await this.options.journal.update(record.scope.accountKey, slot, entry => entry);
      if (!current) return;
      if (current.phase === 'withdraw' || current.phase === 'fallback') {
        await this.recoverFallback(record, current);
        return;
      }
      try { await this.send(record, current); }
      catch (error) { if (!(error instanceof SupersededCanvas)) throw error; }
    });
  }

  async retry(verified?: OrangeCloudView): Promise<void> {
    const record = this.active();
    let firstError: unknown;
    try {
      // 同一轮前台刷新已校验完整配置，各笔条件提交仍各自读取最新版本。
      if (verified?.accountKey !== record.scope.accountKey || verified.sessionId !== record.scope.sessionId) await this.read();
      for (const entry of await this.pendingEntries(record)) {
        this.assertActive(record);
        try { await this.flushSlot(record, entry.slot); }
        catch (error) { firstError ??= error; }
      }
      if (firstError) throw firstError;
    } finally { this.afterSync(record); }
  }

  async discard(id: string): Promise<void> {
    const record = this.active();
    const entry = (await this.pendingEntries(record)).find(item => item.op.id === id);
    if (!entry) return;
    await withOperationLock(record.scope, entry.slot, async () => {
      this.assertActive(record);
      const remaining = await this.update(record, entry, current => {
        if (current.phase === 'fallback' || current.phase === 'withdraw') throw new Error('正在处理本地改存，暂不能丢弃这笔修改。');
        return null;
      });
      if (!remaining) this.errors.delete(entry.slot);
      notifyOrangeCloudWrites();
    });
  }

  private async settleLocalSave(record: OrangeCloudRecord, entry: OrangeCloudJournalEntry): Promise<void> {
    if (entry.previousPhase !== 'quota' && entry.previousPhase !== 'ready') {
      const withdrawal = { ...entry, phase: 'withdraw' } as const;
      await this.update(record, entry, () => withdrawal);
      await record.withdraw(withdrawal);
    }
    await this.update(record, entry, () => null);
    if (entry.recovery) await clearOrangeCloudFallbackReceipt(entry.recovery).catch(() => undefined);
    this.errors.delete(entry.slot);
    notifyOrangeCloudWrites();
  }

  private async recoverFallback(record: OrangeCloudRecord, entry: OrangeCloudJournalEntry): Promise<void> {
    if (entry.phase === 'fallback') {
      if (!entry.recovery) throw new Error('请重新打开保存界面核实上次改存到本地的结果。');
      if (!await checkOrangeCloudFallback(entry.recovery)) {
        const restored = { ...entry, phase: entry.previousPhase ?? 'sent' } as const;
        await this.update(record, entry, () => restored);
        await this.send(record, restored);
        return;
      }
    }
    await this.settleLocalSave(record, entry);
  }

  async saveLocally<T>(op: OrangeCloudWrite, saveLocal: () => Promise<T>, recovery?: OrangeCloudFallbackRecovery): Promise<T> {
    const record = this.active(op);
    const blueprint = op.changes[0];
    if (op.changes.length !== 1 || blueprint?.collection !== 'blueprints' || blueprint.deleted || blueprint.expectedRevision !== null) {
      throw new Error('只有明确超限的新建蓝图可改存此笔上传。');
    }
    const original = this.entry(record, op, 'operation:' + op.id);
    return withOperationLock(record.scope, original.slot, async () => {
      this.assertActive(record);
      const row = await this.options.journal.update(original.owner, original.slot, old => old);
      const previousPhase = row?.previousPhase ?? (row?.phase === 'fallback' || row?.phase === 'withdraw' ? 'sent' : row?.phase) ?? 'confirmed';
      const entry: OrangeCloudJournalEntry = { ...original, phase: 'fallback', previousPhase, recovery: recovery ?? row?.recovery };
      // 没有日志表示可能已被后台重试确认。先核实在途结果，再进行本地事务。
      if (previousPhase === 'sent' || previousPhase === 'confirmed') {
        const inspection = await record.inspect({ ...entry, phase: 'sent' });
        if (!row && inspection.result !== 'confirmed') throw new Error('这笔蓝图的云端提交结果仍待核实。');
      }
      this.assertActive(record);
      await this.options.journal.update(entry.owner, entry.slot, () => entry);
      let saved: T;
      try {
        saved = await saveLocal();
      } catch (error) {
        await this.update(record, entry, () => row);
        throw error;
      }
      try {
        this.assertActive(record);
        await this.settleLocalSave(record, entry);
        return saved;
      } catch (error) {
        this.report(record, error, entry.slot);
        throw error;
      } finally { this.afterSync(record); }
    });
  }
}

class SupersededCanvas extends Error {}
