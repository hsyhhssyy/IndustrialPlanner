import { openIndexedDbStores, waitForRequest, waitForTransaction } from '@/shared/storage/browser-storage';
import { assertIndexedDbGeneration, assertLocalStorageGeneration, guardedStoreNames, RECOVERY_DATABASE } from '@/shared/storage/storage-generation';
import type { OrangeCloudFallbackRecovery, OrangeCloudWrite } from '@/shared/storage/orange-cloud-data';

export interface CanvasGeneration {
  readonly id: string;
  readonly sequence: number;
}

export interface OrangeCloudJournalEntry {
  readonly owner: string;
  readonly slot: string;
  readonly op: OrangeCloudWrite;
  readonly order: number;
  readonly canvas?: CanvasGeneration;
  readonly phase: 'ready' | 'sent' | 'quota' | 'confirmed' | 'fallback' | 'withdraw';
  readonly previousPhase?: 'ready' | 'sent' | 'quota' | 'confirmed';
  readonly recovery?: OrangeCloudFallbackRecovery;
}

type JournalUpdate = (entry: OrangeCloudJournalEntry | null) => OrangeCloudJournalEntry | null;

export interface OrangeCloudJournal {
  all(owner: string): Promise<OrangeCloudJournalEntry[]>;
  update(owner: string, slot: string, change: JournalUpdate): Promise<OrangeCloudJournalEntry | null>;
}

const STORE = 'orange-cloud-unconfirmed';

/** 每个操作或画布编辑序列独占一行，短事务防止旧回执删除其他标签页刚保存的新稿。 */
export class IndexedOrangeCloudJournal implements OrangeCloudJournal {
  private async open(): Promise<IDBDatabase> {
    const database = await openIndexedDbStores({ databaseName: RECOVERY_DATABASE }, [STORE]);
    if (database === null) throw new Error('无法打开酸橙云待写记录。');
    return database;
  }

  async all(owner: string): Promise<OrangeCloudJournalEntry[]> {
    const db = await this.open();
    try {
      const range = IDBKeyRange.bound([['per-asset', owner]], [['per-asset', owner], []]);
      const entries = await waitForRequest(db.transaction(STORE).objectStore(STORE).getAll(range)) as OrangeCloudJournalEntry[];
      return entries.filter(entry => entry.owner === owner).sort((left, right) => left.order - right.order);
    } finally { db.close(); }
  }

  async update(owner: string, slot: string, change: JournalUpdate): Promise<OrangeCloudJournalEntry | null> {
    const db = await this.open();
    let tx: IDBTransaction | undefined;
    let done: Promise<void> | undefined;
    try {
      assertLocalStorageGeneration();
      tx = db.transaction(guardedStoreNames(db, [STORE]), 'readwrite');
      done = waitForTransaction(tx);
      void done.catch(() => undefined);
      await assertIndexedDbGeneration(tx, db);
      const store = tx.objectStore(STORE);
      const key = [['per-asset', owner], slot];
      const current = (await waitForRequest(store.get(key)) ?? null) as OrangeCloudJournalEntry | null;
      const next = change(current);
      if (next !== current) {
        if (next === null) store.delete(key);
        else store.put(next, key);
      }
      await done;
      return next;
    } catch (error) {
      try { tx?.abort(); } catch { /* 事务可能已经中止。 */ }
      await done?.catch(() => undefined);
      throw error;
    } finally { db.close(); }
  }
}
