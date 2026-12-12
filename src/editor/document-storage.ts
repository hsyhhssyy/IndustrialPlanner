import {
  type WorldDocument,
  createWorldDocument,
  DEFAULT_WORLD_BASE_ID,
} from "@/domain/document/world-document";
import {
  listFromIndexedDb,
  readFromIndexedDb,
  saveToIndexedDb,
} from "@/shared/storage";
// AI-REMOVED 2026-10-08:
// Reason: 收敛全局迁移入口，避免重复调度及旧缓存覆盖。
// Trigger: REQ-041 用户授权统一迁移。
// Evidence: 启动、导入和保存调用链审查。
// Replacement: 共享文档 codec
// Risk: 需回归迁移失败与恢复。
// Human Review: Required
// Original code:
// import { migrateBlueprintDocumentState } from "@/shared/blueprint-device-id-migration";
import { normalizeWorldDocument } from "@/shared/storage/world-document-storage";
export { normalizeWorldDocument } from "@/shared/storage/world-document-storage";
import { reaction, runInAction } from "mobx";

import { createLogger } from "@/shared/logging/logger";
import { isRegionalMember } from "@/shared/simulation-engine";
import type { EditorRuntimeHost } from "./editor-host";
import { ensureProtocolCoreEntity } from "./ensure-protocol-core";
import { EditorDocumentRepository } from "./document-repository";
import type { EditorStateReadWrite } from "./state-impl";
import type { EditorServices } from "./editor-services";
import type { SnapshotStoreReadWrite } from "@/shared/snapshot/snapshot-store";
import { trySaveToIndexedDb } from "@/shared/storage/browser-storage";
import { emitStorageChange } from "@/shared/storage/storage-change-event";
import { reportStorageFailure } from "@/shared/storage/storage-failure";

const logger = createLogger("document-storage");

const DOCUMENT_DATABASE_NAME = "v3-industrial-planner";
const WORD_DOCUMENT_STORE_NAME = "worddocument";
const documentStorageFlushers = new WeakMap<EditorRuntimeHost, () => Promise<void>>();

/** 跨文档事务开始前，等待初始化及已排队的自动保存，避免旧快照随后覆盖事务。 */
export async function flushEditorDocumentStorage(editorHost: EditorRuntimeHost): Promise<void> {
  await documentStorageFlushers.get(editorHost)?.();
}

export const WORLD_DOCUMENT_DATABASE_LOCATION = {
  databaseName: DOCUMENT_DATABASE_NAME,
  storeName: WORD_DOCUMENT_STORE_NAME,
};

export function createEditorDocumentRepository(options: {
  readonly persistence?: "browser" | "memory";
  readonly document: SnapshotStoreReadWrite<WorldDocument>;
  readonly state: EditorStateReadWrite;
  readonly workspace: EditorServices;
}): EditorDocumentRepository {
  return new EditorDocumentRepository({
    persistence: options.persistence,
    activeDocument: options.document,
    read: async (baseId) => {
      const storedDocument = await resolveLatestWorldDocumentForBase({
        baseId,
        latestDocumentIdByBaseId: options.state.internalPersistState.latestDocumentIdByBaseId,
      });
      return ensureProtocolCoreEntity({
        document: storedDocument ?? createWorldDocument({ baseId }),
        queries: options.workspace.registry.queries,
        baseDefinitions: options.workspace.registry.baseDefinitions,
        isNewDocument: storedDocument === null,
      });
    },
    write: async (document, origin = "local") => {
      const saved = await trySaveToIndexedDb(createWordDocumentLocation(document.documentKey), document);
      if (saved) emitStorageChange({
        assetType: "world-document", assetId: document.documentKey, origin, timestamp: Date.now(),
      });
      return saved;
    },
    reportError: (error) => {
      logger.error("Editor document persistence failed.", { error: String(error) });
      reportStorageFailure("world-document", error);
    },
  });
}

export function hookDocumentStorage(
  editorHost: EditorRuntimeHost,
  options: {
    persistence?: "browser" | "memory";
    initialDocument?: WorldDocument;
    canEnterBase?: (baseId: string) => boolean;
  } = {},
): () => void {
  const repository = editorHost.internalDocuments;
  if (options.persistence === "memory") {
    const unsubscribe = editorHost.internalDocument.subscribe((document, context) => {
      repository.observeActive(document, context.origin);
    });
    void repository.initialize(async () => options.initialDocument ?? editorHost.internalDocument.getSnapshot());
    return () => {
      unsubscribe();
      repository.dispose();
    };
  }
  let disposed = false;
  let scopeSerial = 0;
  let scopeKey = "";
  const reconcileScope = (): void => {
    const active = editorHost.internalDocument.getSnapshot();
    const enabled = editorHost.services.app?.state.settings.regionalMultiBaseEnabled === true;
    const bases = editorHost.services.registry.baseDefinitions;
    const currentBase = bases.find((base) => base.id === active.baseId);
    const baseIds = [active.baseId];
    if (enabled && currentBase !== undefined) {
      baseIds.push(...bases.filter((base) => base.id !== currentBase.id && isRegionalMember(base, currentBase))
        .map((base) => base.id));
    }
    const key = baseIds.join("\u0000");
    if (key === scopeKey) return;
    scopeKey = key;
    repository.setScope(baseIds);
    const serial = ++scopeSerial;
    void (async () => {
      await repository.ready();
      if (disposed || serial !== scopeSerial) return;
      // AI-REMOVED 2026-09-24:
      // Reason: 首次建表竞态已由共享 IndexedDB 开库边界处理，预载不应等待无关文档的保存。
      // Trigger: REQ-038 首次保存失败导致整个区域预载被阻断。
      // Evidence: 真实浏览器捕获并发升级后缺少 worddocument 的 NotFoundError。
      // Replacement: browser-storage.ts openIndexedDbStores；下方 retain 仍在释放缓存前等待保存。
      // Risk: Low；预载读取不发布当前画布，释放仍受持久化结果约束。
      // Human Review: Required
      //
      // Original code:
      // await repository.flush();
      // if (disposed || serial !== scopeSerial) return;
      if (enabled) await repository.readMany(baseIds);
      if (disposed || serial !== scopeSerial) return;
      await repository.retain(baseIds, () => serial === scopeSerial);
    })().catch((error: unknown) => {
      if (!disposed && serial === scopeSerial) {
        scopeKey = "";
        logger.error("Failed to prepare regional documents.", { error: String(error) });
        reportStorageFailure("regional-documents load", error);
      }
    });
  };
  const unsubscribe = editorHost.internalDocument.subscribe((document, context) => {
    repository.observeActive(document, context.origin);
    if (context.origin !== "initial") {
      rememberLatestWorldDocument(editorHost, document);
      reconcileScope();
    }
  });
  void repository.initialize(() => options.initialDocument !== undefined
    ? Promise.resolve(options.initialDocument) : resolveInitialDocument(editorHost, options.canEnterBase));
  const stopModeReaction = reaction(
    () => editorHost.services.app?.state.settings.regionalMultiBaseEnabled === true,
    reconcileScope,
  );
  documentStorageFlushers.set(editorHost, () => repository.flush());
  return () => {
    disposed = true;
    scopeSerial += 1;
    stopModeReaction();
    unsubscribe();
    documentStorageFlushers.delete(editorHost);
    repository.dispose();
  };
}

// AI-REMOVED 2026-09-24:
// Reason: 单活动文档专用保存队列由 Editor 区域文档管理统一接管。
// Trigger: REQ-038 要求驻留文档、切换复用和跨文档保存不能互相覆盖。
// Evidence: 原 writeQueue 只订阅当前文档，后台修改无法共享顺序控制。
// Replacement: EditorDocumentRepository 与上方 hookDocumentStorage。
// Risk: 保存顺序、初始化和关闭时未保存内容必须通过真实浏览器验证。
// Human Review: Required
//
// Original code:
// export function hookDocumentStorage(editorHost: EditorHost): () => void {
//   let disposed = false;
//   let unsubscribeDocument: (() => void) | null = null;
//   let writeQueue = Promise.resolve();
//
//   const enqueueWrite = (
//     document: WorldDocument,
//   ): void => {
//     writeQueue = writeQueue
//       .catch(() => undefined)
//       .then(() => writeWorldDocument(document));
//   };
//
//   const initialization = (async () => {
//     const initialDocument = await resolveInitialDocument(editorHost);
//
//     if (disposed) {
//       return;
//     }
//
//     rememberLatestWorldDocument(editorHost, initialDocument);
//     editorHost.internalDocument.setSnapshot(initialDocument);
//     enqueueWrite(initialDocument);
//
//     unsubscribeDocument = editorHost.internalDocument.subscribe((document) => {
//       rememberLatestWorldDocument(editorHost, document);
//       enqueueWrite(document);
//     });
//   })();
//
//   documentStorageFlushers.set(editorHost, async () => {
//     await initialization;
//     let pending: Promise<void>;
//     do {
//       pending = writeQueue;
//       await pending;
//     } while (pending !== writeQueue);
//   });
//
//   return () => {
//     disposed = true;
//     unsubscribeDocument?.();
//     unsubscribeDocument = null;
//     documentStorageFlushers.delete(editorHost);
//   };
// }
//

async function resolveInitialDocument(
  editorHost: EditorRuntimeHost,
  canEnterBase?: (baseId: string) => boolean,
): Promise<WorldDocument> {
  const lastDocumentId = resolveLastDocumentId(editorHost);
  logger.info("resolveInitialDocument start", { lastDocumentId });

  let document: WorldDocument | null = null;
  let isNewDocument = false;

  if (lastDocumentId !== null) {
    document = await readWorldDocument(lastDocumentId);
    logger.info("resolveInitialDocument readWorldDocument", {
      lastDocumentId,
      found: document !== null,
      baseId: document?.baseId,
      entityCount: document !== null ? Object.keys(document.entities).length : 0,
    });
  } else {
    logger.info("resolveInitialDocument no lastDocumentId, will create new");
  }

  // 校验 baseId 有效性。IndexedDB 可能残留已废弃基地的旧文档，或 V2 迁移引入了不存在的 baseId。
  if (document !== null) {
    const isValidBase = editorHost.services.registry.baseDefinitions
      .some((definition) => definition.id === document!.baseId);
    if (!isValidBase) {
      logger.warn("resolveInitialDocument baseId invalid, discarding document", {
        baseId: document.baseId,
      });
      document = null;
    }
  }

  if (document !== null && canEnterBase?.(document.baseId) === false) {
    document = await resolveLatestWorldDocumentForBase({
      baseId: DEFAULT_WORLD_BASE_ID,
      latestDocumentIdByBaseId: editorHost.internalState.internalPersistState.latestDocumentIdByBaseId,
    });
  }

  if (document === null) {
    isNewDocument = true;
    document = createWorldDocument();
    logger.info("resolveInitialDocument created new document", {
      baseId: document.baseId,
      documentKey: document.documentKey,
    });
  }

  // 确保协议核心实体在首次加载时即存在，与 loadLatestBaseDocument 路径保持一致。
  // AI-CORRECTION 2026-12-12: 白垩洲无协议核心，仍沿用同一初始化入口。
  // AI-CORRECTION 2026-10-11: 草稿箱仅首次新建初始化核心，已有文档允许没有核心或包含多个核心。
  const result = ensureProtocolCoreEntity({
    document,
    queries: editorHost.services.registry.queries,
    baseDefinitions: editorHost.services.registry.baseDefinitions,
    isNewDocument,
  });

  logger.info("resolveInitialDocument done", {
    baseId: result.baseId,
    documentKey: result.documentKey,
    entityCount: Object.keys(result.entities).length,
    hasProtocolCore: Object.values(result.entities).some(
      (e) => editorHost.services.registry.queries.isProtocolCore(e.definitionId),
    ),
  });

  return result;
}

export async function readWorldDocument(
  documentKey: string,
): Promise<WorldDocument | null> {
  const persistedDocument = await readFromIndexedDb<unknown>(
    createWordDocumentLocation(documentKey),
    { strict: true },
  );

  const result = normalizeWorldDocument(persistedDocument);
  if (persistedDocument !== null && result === null) throw new Error("Stored world document is unreadable; original retained.");

  logger.info("readWorldDocument", {
    documentKey,
    hasRawData: persistedDocument !== undefined,
    normalized: result !== null,
    baseId: result?.baseId ?? null,
    entityCount: result !== null ? Object.keys(result.entities).length : 0,
  });

  return result;
}

export async function writeWorldDocument(
  document: WorldDocument,
): Promise<void> {
  await saveToIndexedDb(
    createWordDocumentLocation(document.documentKey),
    document,
  );
}

export async function listWorldDocuments(): Promise<WorldDocument[]> {
  const persistedDocuments = await listFromIndexedDb<unknown>(
    WORLD_DOCUMENT_DATABASE_LOCATION,
    { strict: true },
  );

  return persistedDocuments.flatMap((persistedDocument) => {
    const document = normalizeWorldDocument(persistedDocument);

    if (document === null) throw new Error("Stored world document is unreadable; original retained.");
    return [document];
  });
}

export async function resolveLatestWorldDocumentForBase(options: {
  baseId: string;
  latestDocumentIdByBaseId: Readonly<Record<string, string>>;
}): Promise<WorldDocument | null> {
  const latestDocumentId = options.latestDocumentIdByBaseId[options.baseId];

  logger.info("resolveLatestWorldDocumentForBase start", {
    baseId: options.baseId,
    latestDocumentId: latestDocumentId ?? null,
  });

  if (typeof latestDocumentId === "string" && latestDocumentId.trim() !== "") {
    const document = await readWorldDocument(latestDocumentId);

    if (document?.baseId === options.baseId) {
      logger.info("resolveLatestWorldDocumentForBase found by latestDocumentId", {
        baseId: options.baseId,
        documentKey: document.documentKey,
        entityCount: Object.keys(document.entities).length,
      });
      return document;
    }
  }

  const documents = await listWorldDocuments();
  const matched = documents.filter((d) => d.baseId === options.baseId);

  logger.info("resolveLatestWorldDocumentForBase listWorldDocuments", {
    baseId: options.baseId,
    totalDocuments: documents.length,
    matchedForBase: matched.length,
  });

  const result = matched.sort(compareWorldDocumentRecency)[0] ?? null;

  logger.info("resolveLatestWorldDocumentForBase done", {
    baseId: options.baseId,
    found: result !== null,
    documentKey: result?.documentKey ?? null,
    entityCount: result !== null ? Object.keys(result.entities).length : 0,
  });

  return result;
}

export async function listLatestWorldDocumentsByBase(
  latestDocumentIdByBaseId: Readonly<Record<string, string>>,
): Promise<Map<string, WorldDocument>> {
  const documents = await listWorldDocuments();
  const latestByBaseId = new Map<string, WorldDocument>();

  for (const document of documents) {
    const currentLatest = latestByBaseId.get(document.baseId);

    if (
      currentLatest === undefined
      || compareWorldDocumentRecency(document, currentLatest) < 0
    ) {
      latestByBaseId.set(document.baseId, document);
    }
  }

  for (const [baseId, documentKey] of Object.entries(latestDocumentIdByBaseId)) {
    const indexedDocument = await readWorldDocument(documentKey);

    if (indexedDocument?.baseId === baseId) {
      latestByBaseId.set(baseId, indexedDocument);
    }
  }

  return latestByBaseId;
}

export function rememberLatestWorldDocument(
  editorHost: EditorRuntimeHost,
  document: WorldDocument,
): void {
  setLastDocumentId(editorHost, document.documentKey);
  setLatestDocumentIdByBaseId(editorHost, document.baseId, document.documentKey);
}

function createWordDocumentLocation(documentKey: string) {
  return {
    ...WORLD_DOCUMENT_DATABASE_LOCATION,
    key: documentKey,
  };
}

function resolveLastDocumentId(editorHost: EditorRuntimeHost): string | null {
  const lastDocumentId =
    editorHost.internalState.internalPersistState.lastDocumentId;

  return typeof lastDocumentId === "string" && lastDocumentId.trim() !== ""
    ? lastDocumentId
    : null;
}

function setLastDocumentId(
  editorHost: EditorRuntimeHost,
  documentKey: string,
): void {
  if (editorHost.internalState.internalPersistState.lastDocumentId === documentKey) {
    return;
  }

  runInAction(() => {
    editorHost.internalState.internalPersistState.lastDocumentId = documentKey;
  });
}

function setLatestDocumentIdByBaseId(
  editorHost: EditorRuntimeHost,
  baseId: string,
  documentKey: string,
): void {
  if (
    editorHost.internalState.internalPersistState.latestDocumentIdByBaseId[baseId]
    === documentKey
  ) {
    return;
  }

  runInAction(() => {
    editorHost.internalState.internalPersistState.latestDocumentIdByBaseId = {
      ...editorHost.internalState.internalPersistState.latestDocumentIdByBaseId,
      [baseId]: documentKey,
    };
  });
}

function compareWorldDocumentRecency(left: WorldDocument, right: WorldDocument): number {
  const updatedAtDelta = timestampToNumber(right.meta.updatedAt) - timestampToNumber(left.meta.updatedAt);

  if (updatedAtDelta !== 0) {
    return updatedAtDelta;
  }

  const createdAtDelta = timestampToNumber(right.meta.createdAt) - timestampToNumber(left.meta.createdAt);

  if (createdAtDelta !== 0) {
    return createdAtDelta;
  }

  return right.documentKey.localeCompare(left.documentKey);
}

function timestampToNumber(value: string): number {
  const timestamp = Date.parse(value);

  return Number.isFinite(timestamp) ? timestamp : 0;
}

// AI-REMOVED 2026-10-08:
// Reason: 收敛全局迁移入口，避免重复调度及旧缓存覆盖。
// Trigger: REQ-041 用户授权统一迁移。
// Evidence: 启动、导入和保存调用链审查。
// Replacement: shared/storage/world-document-storage.ts
// Risk: 需回归迁移失败与恢复。
// Human Review: Required
// Original code:
// export function normalizeWorldDocument(
//   value: unknown,
// ): WorldDocument | null {
//   if (!isWorldDocumentLike(value)) {
//     return null;
//   }
//
//   // 2026-05-31: 反序列化时对 entityOrder 做去重，作为历史数据修复的最后防线。
//   const migration = migrateBlueprintDocumentState({
//     baseId: value.baseId,
//     entities: value.entities,
//     entityOrder: value.entityOrder,
//     slotLinks: value.slotLinks,
//     regions: value.regions,
//   }, value.schemaVersion);
//
//   if (migration === null) {
//     return null;
//   }
//
//   // 2026-07-23: 清理 entityOrder 中 entities 已不存在的无效 ID，
//   // 修复历史删除操作未同步清理 entityOrder 导致计数虚高的问题。
//   const validEntityOrder = Array.from(new Set(migration.entityOrder))
//     .filter((entityId) => entityId in migration.entities);
//
//   return {
//     ...value,
//     schemaVersion: migration.schemaVersion,
//     entities: migration.entities,
//     entityOrder: validEntityOrder,
//     slotLinks: [...migration.slotLinks],
//     regions: migration.regions,
//   };
// }
//
// function isWorldDocumentLike(
//   value: unknown,
// ): value is WorldDocument {
//   return (
//     isRecord(value) &&
//     typeof value.schemaVersion === "number" &&
//     typeof value.documentKey === "string" &&
//     value.documentKey.trim() !== "" &&
//     typeof value.baseId === "string" &&
//     isRecord(value.meta) &&
//     isRecord(value.entities) &&
//     Array.isArray(value.entityOrder) &&
//     Array.isArray(value.slotLinks) &&
//     (value.schemaVersion < 7 || Array.isArray(value.regions)) &&
//     isWorldDocumentSettingsLike(value.documentSettings)
//   );
// }
//
// function isWorldDocumentSettingsLike(
//   value: unknown,
// ): value is WorldDocument["documentSettings"] {
//   return (
//     isRecord(value)
//     && isWorldDocumentViewportSettingsLike(value.viewport)
//   );
// }
//
// function isWorldDocumentViewportSettingsLike(
//   value: unknown,
// ): value is WorldDocument["documentSettings"]["viewport"] {
//   return (
//     isRecord(value)
//     && isRecord(value.center)
//     && typeof value.center.x === "number"
//     && Number.isFinite(value.center.x)
//     && typeof value.center.y === "number"
//     && Number.isFinite(value.center.y)
//     && typeof value.gridSize === "number"
//     && Number.isFinite(value.gridSize)
//     && value.gridSize > 0
//   );
// }
//
// function isRecord(value: unknown): value is Record<string, unknown> {
//   return typeof value === "object" && value !== null;
// }
