import {
  createBlueprintDocument,
  BLUEPRINT_SCHEMA_VERSION,
  type BlueprintDocument,
} from "@/domain/document/blueprint-document";
import type { SlotLinkDefinition, WorldEntity } from "@/domain/document/world-document";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import { normalizeBlueprintDocument } from "@/shared/blueprints/blueprint-document-codec";
import { convertGameBlueprint, isGameBlueprint } from "@/shared/game-blueprint";
import {
  exportGameBlueprint,
  type GameBlueprintExportExchangeFile,
  type GameBlueprintExportResult,
} from "@/shared/game-blueprint-export";
import { convertLegacyBlueprintJson } from "@/shared/storage";

const legacyImports = new WeakSet<BlueprintDocument>();
export function importedBlueprintNeedsMigration(document: BlueprintDocument): boolean { return legacyImports.has(document); }

export function serializeBlueprintDocumentForTransfer(blueprint: BlueprintDocument): string {
  return JSON.stringify(toPortableBlueprintDocument(blueprint), null, 2);
}

export function parseBlueprintTransferText(text: string, registry: RegistryContract): BlueprintDocument | null {
  try {
    const parsed = JSON.parse(text.trim()) as unknown;

    const document = normalizeBlueprintDocument(parsed) ?? convertLegacyBlueprintJson(parsed);
    if (document !== null && (parsed as { schemaVersion?: number })?.schemaVersion !== BLUEPRINT_SCHEMA_VERSION) legacyImports.add(document);
    return document ?? (isGameBlueprint(parsed) ? convertGameBlueprint(parsed, registry) : null);
  } catch {
    return null;
  }
}

export function createImportedBlueprintDocument(blueprint: BlueprintDocument): BlueprintDocument {
  const portableBlueprint = toPortableBlueprintDocument(blueprint);

  const imported = createBlueprintDocument({
    version: portableBlueprint.version,
    name: portableBlueprint.name,
    description: portableBlueprint.description,
    baseId: portableBlueprint.baseId,
    initialGridPoint: {
      ...portableBlueprint.initialGridPoint,
    },
    entities: cloneBlueprintEntities(portableBlueprint.entities),
    entityOrder: portableBlueprint.entityOrder,
    slotLinks: portableBlueprint.slotLinks.map(cloneSlotLinkDefinition),
    regions: portableBlueprint.regions.map(cloneRegionAnnotation),
  });
  if (legacyImports.has(blueprint)) legacyImports.add(imported);
  return imported;
}

export function downloadBlueprintDocumentForTransfer(blueprint: BlueprintDocument): void {
  // AI-REMOVED 2026-12-07:
  // Reason: 下载逻辑提取为共享 helper triggerJsonFileDownload，供原生导出、官方蓝图导出与问题清单下载共用。
  // Trigger: ST3-RQ-019 增加官方蓝图 JSON 与独立问题清单文件下载。
  // Evidence: 多处 JSON 文件下载共享完全一致的 Blob 与 anchor 清理流程。
  // Replacement: triggerJsonFileDownload
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // if (
  //   typeof Blob === "undefined"
  //   || typeof document === "undefined"
  //   || document.body === null
  //   || typeof URL?.createObjectURL !== "function"
  // ) {
  //   throw new Error("Blueprint file download is unavailable in the current environment.");
  // }
  //
  // const blob = new Blob([serializeBlueprintDocumentForTransfer(blueprint)], {
  //   type: "application/json;charset=utf-8",
  // });
  // const objectUrl = URL.createObjectURL(blob);
  // const anchor = document.createElement("a");
  //
  // anchor.href = objectUrl;
  // anchor.download = resolveBlueprintTransferFileName(blueprint.name);
  // anchor.rel = "noopener";
  // anchor.style.display = "none";
  //
  // document.body.append(anchor);
  // anchor.click();
  // anchor.remove();
  // URL.revokeObjectURL?.(objectUrl);
  triggerJsonFileDownload(
    serializeBlueprintDocumentForTransfer(blueprint),
    resolveBlueprintTransferFileName(blueprint.name),
  );
}

/** 基于共享导出器导出官方蓝图交换文件及兼容性问题列表，不修改原蓝图对象。 */
export function exportOfficialBlueprintForTransfer(
  blueprint: BlueprintDocument,
  registry: RegistryContract,
): GameBlueprintExportResult {
  return exportGameBlueprint(blueprint, registry);
}

/** 序列化官方蓝图交换文件（仅含目标格式字段）。 */
export function serializeOfficialBlueprintForTransfer(
  exportedBlueprint: GameBlueprintExportExchangeFile,
): string {
  return JSON.stringify(exportedBlueprint, null, 2);
}

/** 触发下载官方蓝图 JSON 文件。 */
export function downloadOfficialBlueprintForTransfer(
  exportedBlueprint: GameBlueprintExportExchangeFile,
  fileName?: string,
): void {
  triggerJsonFileDownload(
    serializeOfficialBlueprintForTransfer(exportedBlueprint),
    fileName ?? resolveOfficialBlueprintFileName(exportedBlueprint.blueprint_name),
  );
}

export interface SerializeGameBlueprintCompatibilityIssuesOptions {
  readonly blueprintName: string;
  readonly blueprintId?: string;
  readonly result: GameBlueprintExportResult;
}

/** 序列化独立的官方蓝图兼容性问题清单 JSON，不修改原蓝图或结果对象。 */
export function serializeGameBlueprintCompatibilityIssues(
  options: SerializeGameBlueprintCompatibilityIssuesOptions,
): string {
  const { blueprintName, blueprintId, result } = options;
  let errorCount = 0;
  let warningCount = 0;
  for (const issue of result.issues) {
    if (issue.severity === "error") {
      errorCount += 1;
    } else {
      warningCount += 1;
    }
  }

  return JSON.stringify({
    blueprintName,
    ...(blueprintId !== undefined ? { blueprintId } : {}),
    format: "akeblueprint/1",
    exportable: result.blueprint !== null,
    summary: {
      totalCount: result.issues.length,
      errorCount,
      warningCount,
    },
    issues: result.issues.map((issue) => ({
      code: issue.code,
      severity: issue.severity,
      message: issue.message,
      ...(issue.entityId !== undefined ? { entityId: issue.entityId } : {}),
      ...(issue.path !== undefined ? { path: issue.path } : {}),
      ...(issue.position !== undefined ? { position: { x: issue.position.x, y: issue.position.y } } : {}),
      ...(issue.linkId !== undefined ? { linkId: issue.linkId } : {}),
    })),
  }, null, 2);
}

/** 触发下载独立的官方蓝图兼容性问题清单文件。 */
export function downloadGameBlueprintCompatibilityIssues(
  options: SerializeGameBlueprintCompatibilityIssuesOptions & {
    readonly fileName?: string;
  },
): void {
  triggerJsonFileDownload(
    serializeGameBlueprintCompatibilityIssues(options),
    options.fileName ?? resolveOfficialBlueprintIssuesFileName(options.blueprintName),
  );
}

/** 生成官方蓝图 JSON 下载文件名。 */
export function resolveOfficialBlueprintFileName(name: string): string {
  return `${resolveBlueprintFileStem(name)}-official.json`;
}

/** 生成官方蓝图兼容性问题清单下载文件名。 */
export function resolveOfficialBlueprintIssuesFileName(name: string): string {
  return `${resolveBlueprintFileStem(name)}-official-issues.json`;
}

function triggerJsonFileDownload(content: string, fileName: string): void {
  if (
    typeof Blob === "undefined"
    || typeof document === "undefined"
    || document.body === null
    || typeof URL?.createObjectURL !== "function"
  ) {
    throw new Error("Blueprint file download is unavailable in the current environment.");
  }

  const blob = new Blob([content], {
    type: "application/json;charset=utf-8",
  });
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");

  anchor.href = objectUrl;
  anchor.download = fileName;
  anchor.rel = "noopener";
  anchor.style.display = "none";

  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL?.(objectUrl);
}

function toPortableBlueprintDocument(blueprint: BlueprintDocument): BlueprintDocument {
  return {
    ...createBlueprintDocument({
      blueprintId: blueprint.blueprintId,
      version: blueprint.version,
      name: blueprint.name,
      description: blueprint.description,
      baseId: blueprint.baseId,
      initialGridPoint: {
        ...blueprint.initialGridPoint,
      },
      entities: cloneBlueprintEntities(blueprint.entities),
      entityOrder: [...blueprint.entityOrder],
      slotLinks: blueprint.slotLinks.map(cloneSlotLinkDefinition),
      regions: blueprint.regions.map(cloneRegionAnnotation),
      createdAt: blueprint.createdAt,
      updatedAt: blueprint.updatedAt,
    }),
    schemaVersion: blueprint.schemaVersion,
    name: blueprint.name,
    description: blueprint.description,
  };
}

function cloneBlueprintEntities(
  entities: BlueprintDocument["entities"],
): Record<string, WorldEntity> {
  const nextEntities: Record<string, WorldEntity> = {};

  for (const [entityId, entity] of Object.entries(entities)) {
    nextEntities[entityId] = cloneWorldEntity(entity);
  }

  return nextEntities;
}

function cloneWorldEntity(entity: WorldEntity): WorldEntity {
  return {
    ...entity,
    position: {
      ...entity.position,
    },
    config: {
      ...entity.config,
    },
    tags: [...entity.tags],
  };
}

function cloneSlotLinkDefinition(slotLink: SlotLinkDefinition): SlotLinkDefinition {
  return {
    ...slotLink,
    source: {
      ...slotLink.source,
    },
    target: {
      ...slotLink.target,
    },
  };
}

function cloneRegionAnnotation(region: BlueprintDocument["regions"][number]) {
  return {
    ...region,
    rects: region.rects.map((rect) => ({ ...rect })),
  };
}

function resolveBlueprintTransferFileName(name: string): string {
  return `${resolveBlueprintFileStem(name)}.json`;
}

function resolveBlueprintFileStem(name: string): string {
  const normalizedStem = name
    .trim()
    .replace(/\s+/g, "-")
    .replace(/[<>:"/\\|?*]/g, "_")
    .split("")
    .map((character) => (character.charCodeAt(0) <= 0x1F ? "_" : character))
    .join("")
    .replace(/\.+$/g, "");

  return normalizedStem.length > 0 ? normalizedStem : "blueprint";
}
