import { BLUEPRINT_SCHEMA_VERSION } from "@/domain/document/blueprint-document";
import { reportStorageFailure } from "@/shared/storage/storage-failure";
import {
  runInAction,
} from "mobx";

import type {
  EditorHistoryActionDescriptor,
  EditorHistoryDocumentDelta,
  EditorHistoryRecord,
} from "@/domain/editor/editor-history";
import { createUuid } from "@/domain/shared/uuid";
import { freezeSnapshot } from "@/shared/snapshot/freeze-snapshot";

import type {
  EditorHistoryStateReadWrite,
} from "../state-impl";
import {
  readEditorHistoryState,
  writeEditorHistoryState,
  type PersistedEditorHistoryState,
} from "./history-storage";

/** 每张地图最多保留的历史记录条数 */
const MAX_HISTORY_PER_DOCUMENT = 100;

export interface EditorHistoryIntentChange {
  readonly before: unknown;
  readonly after: unknown;
}

export class EditorHistoryRuntime {
  // 意图仅作为同一条历史记录的内存载荷，不改变持久化格式或维护第二条撤销栈。
  private readonly intentChanges = new Map<string, { documentKey: string; change: EditorHistoryIntentChange }>();

  public getIntentChange(record: EditorHistoryRecord): EditorHistoryIntentChange | undefined {
    return this.intentChanges.get(record.id)?.change;
  }

  private readonly committedEditListeners = new Set<(record: EditorHistoryRecord) => void>();

  public subscribeCommittedEdits(listener: (record: EditorHistoryRecord) => void): () => void {
    this.committedEditListeners.add(listener);
    return () => { this.committedEditListeners.delete(listener); };
  }

  public dispose(): void {
    this.committedEditListeners.clear();
    this.intentChanges.clear();
    this.loadSerial += 1;
  }
  private loadSerial = 0;
  private writeQueue = Promise.resolve();
  private readonly writesByDocument = new Map<string, Promise<void>>();
  private requestedDocumentKey: string | null = null;
  private readonly documents = new Map<string, PersistedEditorHistoryState>();
  private readonly loadErrors = new Map<string, unknown>();
  private readonly loads = new Map<string, Promise<PersistedEditorHistoryState>>();

  public constructor(
    private readonly state: EditorHistoryStateReadWrite,
    private readonly options: { persistence?: "browser" | "memory" } = {},
  ) {}

  public loadDocumentHistory(documentKey: string): void {
    const serial = ++this.loadSerial;
    this.requestedDocumentKey = documentKey;

    runInAction(() => {
      this.state.isReady = false;
    });

    void (async () => {
      const persistedState = await this.readDocumentHistory(documentKey);

      if (serial !== this.loadSerial) {
        return;
      }

      // 磁盘记录只在首次加载时规范化；驻留历史保留原 sequence 与 cursor。
      const records = persistedState.records;
      const headSequence = resolveHeadSequence(records);
      const cursorSequence = Math.min(
        headSequence,
        Math.max(0, persistedState?.cursorSequence ?? headSequence),
      );

      runInAction(() => {
        this.state.documentKey = documentKey;
        this.state.records.replace([...records]);
        this.state.cursorSequence = cursorSequence;
        this.state.headSequence = headSequence;
        this.state.lastRecordId = records.at(-1)?.id ?? null;
        this.state.isReady = true;
      });
    })().catch(error => {
      this.loadErrors.set(documentKey, error);
      reportStorageFailure("editor-history load; original records preserved", error);
    });
  }

  /** 跨文档事务提交前准备出口历史，不改变当前历史面板。 */
  public async prepareDocumentHistory(documentKey: string): Promise<void> {
    await this.readDocumentHistory(documentKey);
  }

  /** 切换时等待当前文档与目标文档的历史写入。失败时可用最新内存记录重试。 */
  public async flushDocumentWrites(documentKeys: readonly string[]): Promise<void> {
    await Promise.all([...new Set(documentKeys)].map(async (documentKey) => {
      const pending = this.writesByDocument.get(documentKey);
      if (pending === undefined) return;
      try {
        await pending;
      } catch (error) {
        const snapshot = this.documents.get(documentKey);
        if (snapshot === undefined) throw error;
        this.enqueuePersistSnapshot(snapshot);
        await this.writesByDocument.get(documentKey);
      }
    }));
  }

  /** 等待历史读取（含迁移写回）及保存完成；等待期间追加的写入也必须排空。 */
  // AI-CORRECTION 2026-10-08: 读取不再写回 schema；统一调度器承担持久化，flush 仍等待现有读取和业务保存。
  public async flush(): Promise<void> {
    let pending: Promise<void>;
    do {
      pending = this.writeQueue;
      await pending;
      await Promise.all(this.loads.values());
    } while (pending !== this.writeQueue || this.loads.size > 0);
  }

// AI-REMOVED 2026-10-09:
// Reason: 迁移只在页面启动执行，运行期通过刷新重建工作台。
// Trigger: 用户要求迁移仅做 JSON 转换，移除仿真验收与运行态恢复。
// Evidence: REQ-041 启动、输入采纳与任务恢复调用链。
// Replacement: 刷新页面后重新创建 Editor
// Risk: 运行中接收旧数据将刷新页面，仿真保持停止。
// Human Review: Required
// Original code:
//   public async refreshAfterMigration(): Promise<void> {
//     await this.flush();
//     this.documents.clear();
//     this.loadErrors.clear();
//     if (this.requestedDocumentKey !== null) {
//       this.loadDocumentHistory(this.requestedDocumentKey);
//       await this.flush();
//     }
//   }
  public record(options: {
    documentKey: string;
    action: EditorHistoryActionDescriptor;
    delta: EditorHistoryDocumentDelta;
  }): EditorHistoryRecord {
    const prepared = this.prepareRecord(options);
    prepared.commit();
    prepared.publish();
    return prepared.record;
  }

  /** 所有可失败的计算先完成，文档发布前更新游标，发布后再通知已提交动作。 */
  public prepareRecord(options: {
    documentKey: string;
    action: EditorHistoryActionDescriptor;
    delta: EditorHistoryDocumentDelta;
    intentChange?: EditorHistoryIntentChange;
  }): { record: EditorHistoryRecord; commit(): void; publish(): void } {
    if (this.loadErrors.has(options.documentKey)) throw this.loadErrors.get(options.documentKey);
    const isActive = this.requestedDocumentKey === null || this.requestedDocumentKey === options.documentKey;
    const previous = this.documents.get(options.documentKey);
    const cursor = previous?.cursorSequence
      ?? (this.state.documentKey === options.documentKey ? this.state.cursorSequence : 0);
    const records = previous?.records
      ?? (this.state.documentKey === options.documentKey ? [...this.state.records] : []);

    const nextSequence = cursor + 1;
    const recordsBeforeCursor = records.filter((record) =>
      record.sequence <= cursor,
    );
    const record: EditorHistoryRecord = freezeSnapshot({
      schemaVersion: 2,
      id: createUuid(),
      documentKey: options.documentKey,
      sequence: nextSequence,
      createdAt: new Date().toISOString(),
      action: structuredClone(options.action),
      delta: options.delta,
    });
    const nextRecords = [
      ...recordsBeforeCursor,
      record,
    ];

    // 限制每张地图最多保留 MAX_HISTORY_PER_DOCUMENT 条记录
    const trimmedRecords = nextRecords.length > MAX_HISTORY_PER_DOCUMENT
      ? nextRecords.slice(nextRecords.length - MAX_HISTORY_PER_DOCUMENT)
      : nextRecords;

    let committed = false;
    let published = false;
    return {
      record,
      commit: () => {
        if (committed) return;
        committed = true;
        this.requestedDocumentKey ??= options.documentKey;
        if (isActive) this.loadSerial += 1;
        if (isActive) {
          runInAction(() => {
            this.state.documentKey = options.documentKey;
            this.state.records.replace(trimmedRecords);
            this.state.cursorSequence = nextSequence;
            this.state.headSequence = nextSequence;
            this.state.lastRecordId = record.id;
            this.state.isReady = true;
          });
        }

        this.enqueuePersistSnapshot({
          schemaVersion: 3, documentSchemaVersion: BLUEPRINT_SCHEMA_VERSION, documentKey: options.documentKey,
          cursorSequence: nextSequence, records: trimmedRecords,
        });
        const retained = new Set(trimmedRecords.map((entry) => entry.id));
        for (const [id, entry] of this.intentChanges) {
          if (entry.documentKey === options.documentKey && !retained.has(id)) this.intentChanges.delete(id);
        }
        if (options.intentChange !== undefined) {
          this.intentChanges.set(record.id, { documentKey: options.documentKey, change: options.intentChange });
        }
      },
      publish: () => {
        if (!committed || published) return;
        published = true;
        // 展示订阅失败不能回滚已提交文档，也不能阻断其他订阅。
        for (const listener of [...this.committedEditListeners]) {
          try {
            listener(record);
          } catch (error) {
            console.error("Committed edit listener failed", error);
          }
        }
      },
    };
  }

  public setCursorSequence(documentKey: string, cursorSequence: number): void {
    this.loadSerial += 1;

    if (this.state.documentKey !== documentKey) {
      return;
    }

    const nextCursorSequence = Math.min(
      this.state.headSequence,
      Math.max(0, Math.floor(cursorSequence)),
    );

    runInAction(() => {
      this.state.cursorSequence = nextCursorSequence;
    });

    this.enqueuePersist();
  }

  public clear(documentKey: string): void {
    this.loadSerial += 1;
    for (const [id, entry] of this.intentChanges) {
      if (entry.documentKey === documentKey) this.intentChanges.delete(id);
    }

    runInAction(() => {
      this.state.documentKey = documentKey;
      this.state.records.replace([]);
      this.state.cursorSequence = 0;
      this.state.headSequence = 0;
      this.state.lastRecordId = null;
      this.state.isReady = true;
    });

    this.enqueuePersist();
  }

  public getUndoRecord(): EditorHistoryRecord | null {
    return this.state.records.find((record) =>
      record.sequence === this.state.cursorSequence,
    ) ?? null;
  }

  public getRedoRecord(): EditorHistoryRecord | null {
    return this.state.records.find((record) =>
      record.sequence === this.state.cursorSequence + 1,
    ) ?? null;
  }

  public getRecordBySequence(sequence: number): EditorHistoryRecord | null {
    return this.state.records.find((record) =>
      record.sequence === sequence,
    ) ?? null;
  }

  private enqueuePersist(): void {
    const documentKey = this.state.documentKey;

    if (documentKey === null) {
      return;
    }

    const snapshot = {
      // AI-CORRECTION 2026-08-20: 持久化包装升级为 schema 2；record 自身仍使用领域定义的 schema 1。
      // AI-CORRECTION 2026-09-09: 持久化包装升级为 schema 3；record schema 2 增加区域差量。
      schemaVersion: 3 as const,
      documentSchemaVersion: BLUEPRINT_SCHEMA_VERSION,
      documentKey,
      cursorSequence: this.state.cursorSequence,
      records: this.state.records.map((record) => record),
    };

    this.enqueuePersistSnapshot(snapshot);
  }

  private enqueuePersistSnapshot(snapshot: PersistedEditorHistoryState): void {
    if (this.loadErrors.has(snapshot.documentKey)) throw this.loadErrors.get(snapshot.documentKey);
    this.documents.set(snapshot.documentKey, snapshot);
    if (this.options.persistence === "memory") return;
    this.writeQueue = this.writeQueue
      .catch(() => undefined)
      .then(() => writeEditorHistoryState(snapshot));
    this.writesByDocument.set(snapshot.documentKey, this.writeQueue);
    void this.writeQueue.catch(error => reportStorageFailure("editor-history", error));
  }

  private async readDocumentHistory(documentKey: string): Promise<PersistedEditorHistoryState> {
    const cached = this.documents.get(documentKey);
    if (cached !== undefined) return cached;
    const pending = this.loads.get(documentKey);
    if (pending !== undefined) return pending;
    const load = (async () => {
      // AI-REMOVED 2026-12-12:
      // Reason: 读取目标历史不依赖其他文档的历史写入
      // Trigger: 基地切换的源和目标可能与后台文档写入无关
      // Evidence: 已入队的同文档历史先持有最新内存快照，上方已有检查
      // Replacement: flushDocumentWrites 在切换时按文档键等待源和目标的写入
      // Risk: Low
      // Human Review: Required
      //
      // Original code:
      // await this.writeQueue;
      const persisted = this.options.persistence === "memory" ? null : await readEditorHistoryState(documentKey);
      const latest = this.documents.get(documentKey);
      if (latest !== undefined) return latest;
      const records = normalizeRecordList(persisted?.records ?? [], documentKey);
      const head = resolveHeadSequence(records);
      const snapshot: PersistedEditorHistoryState = {
        schemaVersion: 3, documentSchemaVersion: BLUEPRINT_SCHEMA_VERSION, documentKey, records,
        cursorSequence: Math.min(head, Math.max(0, persisted?.cursorSequence ?? head)),
      };
      this.documents.set(documentKey, snapshot);
      this.loadErrors.delete(documentKey);
      return snapshot;
    })().finally(() => this.loads.delete(documentKey));
    this.loads.set(documentKey, load);
    return load;
  }
}

function normalizeRecordList(
  records: readonly EditorHistoryRecord[],
  documentKey: string,
): EditorHistoryRecord[] {
  return records
    .filter((record) => record.documentKey === documentKey)
    .slice()
    .sort((left, right) => left.sequence - right.sequence)
    .map((record, index) => ({
      ...record,
      sequence: index + 1,
    }));
}

function resolveHeadSequence(records: readonly EditorHistoryRecord[]): number {
  return records.length === 0
    ? 0
    : Math.max(...records.map((record) => record.sequence));
}
