import { resolveEditorPlacementGeometry, resolveEditorSceneSpace } from "./placement-space";
import { GridRectIndex } from "@/shared/geometry/grid-rect-index";
import { resolveEntityRangeGridRect } from "@/shared/geometry/entity-range";
import type { WorldDocument, WorldEntity } from "@/domain/document/world-document";
import type { EditorServices } from "./editor-services";
import {
  EntityCollectionType,
  type EntityPlacementValidationReason,
  type EntityPlacementValidationReasonCode,
  type EntityPlacementValidationResult,
} from "@/domain/editor/types/editor-types";
import { PLACEMENT_BEHAVIOR_TYPE } from "@/domain/registry/types/entity-placement-behavior";
import type { EntityDefinition } from "@/domain/registry/types/entity-definition";
import type { EntityRangePlacementRule } from "@/domain/registry/types/entity-range";
import type { RegistryQuery } from "@/domain/registry/registry-query";
import {
  LOGISTICS_KIND,
  type LogisticsKind,
} from "@/domain/shared/logistics";
// AI-REMOVED 2026-11-12: Reason: 资格由会话解析；Trigger: REQ-048；Evidence: 调用已迁移；Replacement: placement-space.ts；Risk: Low；Human Review: Required
// import type { BaseDefinition } from "@/domain/registry/types/base-definition";
import {
  isBaseBuiltinEntityId,
  resolveBaseBuiltinEntities,
} from "@/domain/registry/types/base-definition";
import type { GridEdge, GridRect } from "@/domain/shared/grid";
import { getRotatedGridFootprint } from "@/shared/geometry/grid";
import { resolveBaseAreas } from "@/shared/geometry/base-areas";
import { allowsFreeProtocolCorePlacement, resolveProtocolCoreDefinitionIdForBase } from "@/shared/protocol-core";
import { intersectsSceneBounds, isRectInSceneBounds, resolveSceneBoundarySegments } from "@/shared/geometry/scene-space";
// AI-REMOVED 2026-10-12:
// Reason: 地图和区域标签规则退役。
// Trigger: 用户确认设备地图与区域白名单重构。
// Evidence: 统一结构化资格与完整占地。
// Replacement: resolveEntityPlacementAreas 导入
// Risk: 旧标签不再提供放置资格；现有设备权限已迁入白名单。
// Human Review: Required
//
// Original code:
// import { BASE_AREA_ONLY_TAG_PREFIX, matchesEntityBaseOnlyTag } from "@/shared/base-tags";
// AI-REMOVED 2026-11-12: Reason: 资格由会话解析；Trigger: REQ-048；Evidence: 调用已迁移；Replacement: placement-space.ts；Risk: Low；Human Review: Required
// import { resolveEntityPlacementAreas } from "@/shared/entity-placement-whitelist";
import { rotateGridEdge } from "@/shared/geometry/port";
import { runInAction } from "mobx";

import type { EditorStateReadWrite } from "./state-impl";
import { isDraftEntity } from "./draft-entity";
import {
  hasOuterRingEdgeSnapBehavior,
  resolveOuterRingEdgeSnap,
} from "./placement-snapping";

const WAREHOUSE_BUS_SEGMENT_DEFINITION_ID = "log_hongs_bus";
const WAREHOUSE_BUS_SOURCE_DEFINITION_ID = "log_hongs_bus_source";
const OUTER_RING_EDGE_SNAP_REASON_MESSAGE = "必须靠近地图边缘放置";
const WAREHOUSE_BUS_SEED_CONFIG_KEY = "warehouseBusSeed";

const VALID_PLACEMENT_RESULT: EntityPlacementValidationResult = {
  canPlace: true,
  reasons: [],
};

const PLACEMENT_REASON_MESSAGES: Record<EntityPlacementValidationReasonCode, string> = {
  "outside-base": "必须放置在基地内",
  overlap: "不能与其他设备重叠",
  "warehouse-bus-disconnected": "未有效连接到源桩",
  "near-same-entity": "附近有同类设备",
  "range-partial-overlap": "同类作用范围只能完全重合或分离",
  "range-forbidden-entity": "作用范围内存在禁放设备",
};

interface PlacementValidationEntry {
  readonly entity: WorldEntity;
  readonly definition: EntityDefinition;
  readonly gridRect: GridRect;
}

export function syncPlacementValidationState(options: {
  document: WorldDocument;
  state: EditorStateReadWrite;
  workspace: EditorServices;
}): void {
  runInAction(() => {
    const validationByEntityId = resolvePlacementValidations(options);
    const invalidEntityIds = Object.entries(validationByEntityId)
      .filter(([, validation]) => !validation.canPlace)
      .map(([entityId]) => entityId);

    // AI-REMOVED 2026-09-15:
    // Reason: 整表替换唤醒未变化设备的校验订阅。
    // Trigger: REQ-032 虚影移动传播到内容面板。
    // Evidence: resolveCachedPlacementValidation 读取整表引用与单个实体键。
    // Replacement: 下方逐键比较，在同一个 action 内发布变化结果。
    // Risk: 保留规则和结果顺序；已消失实体键仍清除。
    // Human Review: Required
    //
    // Original code:
    // options.state.internalTransientState.placementValidationByEntityId = validationByEntityId;
    // options.state.collections[EntityCollectionType.invalidPlacement].replace(invalidEntityIds);
    const current = options.state.internalTransientState.placementValidationByEntityId;
    for (const entityId of Object.keys(current)) {
      if (!(entityId in validationByEntityId)) delete current[entityId];
    }
    for (const [entityId, next] of Object.entries(validationByEntityId)) {
      const previous = current[entityId];
      if (previous?.canPlace !== next.canPlace
        || previous.reasons.length !== next.reasons.length
        || previous.reasons.some((reason, index) => reason.code !== next.reasons[index]?.code
          || reason.message !== next.reasons[index]?.message)) {
        current[entityId] = next;
      }
    }
    const invalid = options.state.collections[EntityCollectionType.invalidPlacement];
    if (invalid.length !== invalidEntityIds.length
      || invalidEntityIds.some((id, index) => invalid[index] !== id)) {
      invalid.replace(invalidEntityIds);
    }
  });
}

export function resolveCachedPlacementValidation(options: {
  entityId: string;
  state: EditorStateReadWrite;
}): EntityPlacementValidationResult {
  return options.state.internalTransientState.placementValidationByEntityId[options.entityId]
    ?? VALID_PLACEMENT_RESULT;
}

export function hasOutsideBasePlacementReason(options: {
  document: WorldDocument;
  entityIds: readonly string[];
  state: EditorStateReadWrite;
  workspace: EditorServices;
}): boolean {
  return resolveOutsideBasePlacementEntityIds(options).size > 0;
}

export function resolveOutsideBasePlacementEntityIds(options: {
  document: WorldDocument;
  entityIds: readonly string[];
  state: EditorStateReadWrite;
  workspace: EditorServices;
}): ReadonlySet<string> {
  const validationByEntityId = resolvePlacementValidations({
    document: options.document,
    state: options.state,
    workspace: options.workspace,
  });

  return new Set(
    options.entityIds.filter((entityId) =>
      validationByEntityId[entityId]?.reasons.some((reason) => reason.code === "outside-base")
      ?? false,
    ),
  );
}

export function isPlacementDraftCommittable(options: {
  document: WorldDocument;
  workspace: EditorServices;
  draft: WorldEntity;
  outsideBase: boolean;
}): boolean {
  const { document, workspace, draft, outsideBase } = options;
  return !outsideBase
    && !(resolveProtocolCoreDefinitionIdForBase(document.baseId) === null
      && !allowsFreeProtocolCorePlacement(document.baseId, workspace.registry.baseDefinitions)
      && workspace.registry.queries.isProtocolCore(draft.definitionId));
}

export function shouldReplaceProtocolCore(
  draft: WorldEntity,
  document: WorldDocument,
  workspace: EditorServices,
): boolean {
  return workspace.registry.queries.isProtocolCore(draft.definitionId)
    && !allowsFreeProtocolCorePlacement(document.baseId, workspace.registry.baseDefinitions);
}

export function resolvePlacementValidations(options: {
  document: WorldDocument;
  state?: EditorStateReadWrite;
  workspace: EditorServices;
  drafts?: readonly WorldEntity[];
  ignoredEntityIds?: ReadonlySet<string>;
}): Record<string, EntityPlacementValidationResult> {
  const definitionMap = new Map(
    options.workspace.registry.entityDefinitions.map((definition) => [
      definition.id,
      definition,
    ]),
  );
  const drafts = options.drafts ?? options.state?.drafts ?? [];
  const entries = resolveValidationEntries({
    document: options.document,
    state: options.state,
    drafts,
    ignoredEntityIds: options.ignoredEntityIds,
    definitionMap,
    registry: options.workspace.registry,
    includeBaseBuiltins: options.workspace.includeBaseBuiltins,
  });
  const mutableReasonsByEntityId = new Map<string, EntityPlacementValidationReason[]>(
    entries.map((entry) => [entry.entity.id, []]),
  );

  // AI-REMOVED 2026-11-12:
  // Reason: 不再以 unbounded 绕过几何和资格，改为显式空间与会话资格。
  // Trigger: REQ-048 有界／无界场景统一校验。
  // Evidence: 原分支同时跳过所有区域和设备资格规则。
  // Replacement: applyScenePlacementReasons。
  // Risk: 吸附、内外圈与 EDA 资格均需回归。
  // Human Review: Required
  // Original code:
  // if (options.state.internalTransientState.placementBounds !== "unbounded") {
  // applyOuterRingEdgeSnapReasons({
  // entries,
  // document: options.document,
  // registry: options.workspace.registry,
  // reasonsByEntityId: mutableReasonsByEntityId,
  // });
  // applyOutsideBaseReasons({
  // entries,
  // document: options.document,
  // registry: options.workspace.registry,
  // reasonsByEntityId: mutableReasonsByEntityId,
  // });
  // applyOutsideOuterRingReasons({
  // entries,
  // document: options.document,
  // registry: options.workspace.registry,
  // reasonsByEntityId: mutableReasonsByEntityId,
  // });
  // applyInsideBaseForbiddenReasons({
  // entries,
  // document: options.document,
  // registry: options.workspace.registry,
  // reasonsByEntityId: mutableReasonsByEntityId,
  // });
  // // AI-REMOVED 2026-10-12:
  // // Reason: 两种标签校验收敛为一次白名单校验。
  // // Trigger: 用户确认设备地图与区域白名单重构。
  // // Evidence: 支持多个地图与区域任选。
  // // Replacement: applyPlacementWhitelistReasons
  // // Risk: 旧标签不再提供放置资格；现有设备权限已迁入白名单。
  // // Human Review: Required
  // //
  // // Original code:
  // //   applyBaseAreaOnlyReasons({
  // //     entries,
  // //     document: options.document,
  // //     registry: options.workspace.registry,
  // //     reasonsByEntityId: mutableReasonsByEntityId,
  // //   });
  // //   applyBaseOnlyReasons({
  // //     entries,
  // //     document: options.document,
  // //     reasonsByEntityId: mutableReasonsByEntityId,
  // //   });
  // applyPlacementWhitelistReasons({
  // entries,
  // document: options.document,
  // registry: options.workspace.registry,
  // reasonsByEntityId: mutableReasonsByEntityId,
  // });
  // }
  // // AI-REMOVED 2026-09-16:
  // // Reason: 正式基地的碰撞结果不应随虚影移动重复计算。
  // // Trigger: 用户要求同时优化视口与虚影移动。
  // // Evidence: 原全场调用在每次 drafts 更新时执行。
  // // Replacement: applyCachedOverlapReasons；原规则函数保留用于静态重建与候选对判定。
  // // Risk: 文档、Registry、ghost 改变必须失效，已有回归覆盖。
  // // Human Review: Required
  // // Original code:
  // // applyOverlapReasons({
  // //   entries,
  // //   registry: options.workspace.registry,
  // //   reasonsByEntityId: mutableReasonsByEntityId,
  // // });
  applyScenePlacementReasons({ ...options, entries, reasonsByEntityId: mutableReasonsByEntityId });

  if (options.state !== undefined) {
    const placementPreview = resolvePlacementPreview({
      ...options, state: options.state, drafts, reasonsByEntityId: mutableReasonsByEntityId,
    });
    applyCachedOverlapReasons({
      ...options, state: options.state, entries, definitionMap, placementPreview, reasonsByEntityId: mutableReasonsByEntityId,
    });
  } else {
    applyOverlapReasons({ entries, reasonsByEntityId: mutableReasonsByEntityId });
    const ranges = resolvePlacementRanges(entries);
    if (ranges.length > 0) {
      applyRangePlacementReasons({
        ranges,
        rangeIndex: new GridRectIndex(ranges, (range) => range.gridRect),
        entryIndex: new GridRectIndex(entries, (entry) => entry.gridRect),
        registryQueries: options.workspace.registry.queries,
        reportConflict: (leftId, rightId, code) => {
          appendReason(mutableReasonsByEntityId, leftId, code);
          appendReason(mutableReasonsByEntityId, rightId, code);
        },
      });
    }
  }
  applyWarehouseConnectionReasons({
    entries,
    reasonsByEntityId: mutableReasonsByEntityId,
    requireConnectivity: options.workspace.warehouseConnectivity !== "deferred",
  });
  applyNearSameEntityReasons({
    entries,
    reasonsByEntityId: mutableReasonsByEntityId,
  });

  return Object.fromEntries(
    entries.map((entry) => {
      const reasons = mutableReasonsByEntityId.get(entry.entity.id) ?? [];

      return [
        entry.entity.id,
        {
          canPlace: reasons.length === 0,
          reasons,
        } satisfies EntityPlacementValidationResult,
      ];
    }),
  );
}

interface PlacementPreview {
  readonly previewIds: ReadonlySet<string>;
  readonly skippedDraftIds: ReadonlySet<string>;
  readonly replacesCore: boolean;
  readonly singleCommittableDraft: WorldEntity | undefined;
}

function resolvePlacementPreview(options: {
  document: WorldDocument;
  workspace: EditorServices;
  state: EditorStateReadWrite;
  drafts: readonly WorldEntity[];
  reasonsByEntityId: ReadonlyMap<string, readonly EntityPlacementValidationReason[]>;
}): PlacementPreview | undefined {
  const { document, workspace, state, drafts, reasonsByEntityId } = options;
  const placementType = state.internalTransientState.placementHistoryAction?.type;
  if (placementType !== "blueprint.place" && placementType !== "entity.place") {
    return undefined;
  }

  const previewIds = new Set(state.collections[EntityCollectionType.preview]);
  const skippedDraftIds = new Set<string>();
  let replacesCore = false;
  let previewDraftCount = 0;
  let committableDraft: WorldEntity | undefined;
  for (const draft of drafts) {
    if (!previewIds.has(draft.id)) continue;
    previewDraftCount += 1;
    if (!isPlacementDraftCommittable({
      document,
      workspace,
      draft,
      outsideBase: reasonsByEntityId.get(draft.id)?.some((reason) => reason.code === "outside-base") ?? false,
    })) {
      if (placementType === "blueprint.place") skippedDraftIds.add(draft.id);
      continue;
    }
    committableDraft = draft;
    replacesCore ||= placementType === "blueprint.place" && shouldReplaceProtocolCore(draft, document, workspace);
  }

  return {
    previewIds,
    skippedDraftIds,
    replacesCore,
    singleCommittableDraft: previewDraftCount === 1 ? committableDraft : undefined,
  };
}

function resolveValidationEntries(options: {
  document: WorldDocument;
  state?: EditorStateReadWrite;
  drafts: readonly WorldEntity[];
  definitionMap: ReadonlyMap<string, EntityDefinition>;
  registry: EditorServices["registry"];
  includeBaseBuiltins?: boolean;
  ignoredEntityIds?: ReadonlySet<string>;
}): PlacementValidationEntry[] {
  const ghostEntityIds = options.ignoredEntityIds
    ?? new Set(options.state?.collections[EntityCollectionType.ghost] ?? []);
  const entities = [
    ...resolveOrderedDocumentEntities(options.document),
    ...resolveBaseBuiltinEntities({
      baseDefinitions: options.includeBaseBuiltins === false ? [] : options.registry.baseDefinitions,
      baseId: options.document.baseId,
    }),
    // AI-REMOVED 2026-07-22:
    // Reason: 候选旋转校验需要传入不落盘的候选 draft 集合，不能固定读取当前 state.drafts。
    // Trigger: RotateToSnapOnBuilding 必须先验证四个真实 R 候选，再选择实际执行方向。
    // Evidence: resolvePlacementValidations 新增可选 drafts，默认值仍在调用入口回退到 options.state.drafts。
    // Replacement: options.drafts
    // Risk: Low
    // Human Review: Required
    //
    // Original code:
    // ...options.state.drafts,
    ...options.drafts,
  ];
  const seenEntityIds = new Set<string>();
  const entries: PlacementValidationEntry[] = [];

  for (const entity of entities) {
    if (seenEntityIds.has(entity.id) || ghostEntityIds.has(entity.id)) {
      continue;
    }

    seenEntityIds.add(entity.id);

    const definition = options.definitionMap.get(entity.definitionId);
    if (definition === undefined) {
      continue;
    }

    entries.push({
      entity,
      definition,
      gridRect: resolveEntityGridRect({ entity, definition }),
    });
  }

  return entries;
}

function resolveOrderedDocumentEntities(document: WorldDocument): WorldEntity[] {
  const orderedEntityIds = [...document.entityOrder];
  const knownEntityIds = new Set(orderedEntityIds);

  for (const entityId of Object.keys(document.entities)) {
    if (knownEntityIds.has(entityId)) {
      continue;
    }

    orderedEntityIds.push(entityId);
  }

  return orderedEntityIds.flatMap((entityId) => {
    const entity = document.entities[entityId];

    return entity === undefined ? [] : [entity];
  });
}

// AI-REMOVED 2026-11-12:
// Reason: 合并为基于显式空间与会话资格的统一判定。
// Trigger: REQ-048，内存场景不能借来源基地几何校验。
// Evidence: 五个函数重复解析 Registry 基地并分别处理相同区域。
// Replacement: applyScenePlacementReasons。
// Risk: 原有放置理由与吸附反馈需要回归。
// Human Review: Required
// Original code:
// function applyOutsideBaseReasons(options: {
//   entries: readonly PlacementValidationEntry[];
//   document: WorldDocument;
//   registry: EditorServices["registry"];
//   reasonsByEntityId: Map<string, EntityPlacementValidationReason[]>;
// }): void {
//   const baseDefinition = resolveCurrentBaseDefinition({
//     baseId: options.document.baseId,
//     registry: options.registry,
//   });
//   if (baseDefinition === null) {
//     return;
//   }
//
//   const baseAreas = resolveBaseAreas(baseDefinition);
//
//   // AI-REMOVED 2026-09-26:
//   // Reason: 单矩形不能表达草稿箱不连续分区。
//   // Trigger: 新增位于主基地左上方的独立外扩区域。
//   // Evidence: resolveBaseAreas 给出主区域与全部分区的几何事实。
//   // Replacement: 下方逐区域完整包含判定。
//   // Risk: Low；原有主区域仍由同一字段生成。
//   // Human Review: Required
//   // Original code:
//   // const baseGridRect: GridRect = {
//   //   x: 0,
//   //   y: 0,
//   //   width: baseDefinition.placeableArea.width,
//   //   height: baseDefinition.placeableArea.height,
//   // };
//
//   for (const entry of options.entries) {
//     if (isBaseBuiltinEntityId(entry.entity.id)) {
//       continue;
//     }
//
//     if (!hasPlacementBehavior(
//       entry.definition,
//       PLACEMENT_BEHAVIOR_TYPE.cannotBePlacedOutsideBase,
//     )) {
//       continue;
//     }
//
//     if (!baseAreas.some((area) =>
//       isRectInSceneBounds(area.placeableBounds, entry.gridRect)
//     )) {
//       appendReason(options.reasonsByEntityId, entry.entity.id, "outside-base");
//     }
//   }
// }


// AI-REMOVED 2026-11-12:
// Reason: 合并为基于显式空间与会话资格的统一判定。
// Trigger: REQ-048，内存场景不能借来源基地几何校验。
// Evidence: 五个函数重复解析 Registry 基地并分别处理相同区域。
// Replacement: applyScenePlacementReasons。
// Risk: 原有放置理由与吸附反馈需要回归。
// Human Review: Required
// Original code:
// function applyOuterRingEdgeSnapReasons(options: {
//   entries: readonly PlacementValidationEntry[];
//   document: WorldDocument;
//   registry: EditorServices["registry"];
//   reasonsByEntityId: Map<string, EntityPlacementValidationReason[]>;
// }): void {
//   const baseDefinition = resolveCurrentBaseDefinition({
//     baseId: options.document.baseId,
//     registry: options.registry,
//   });
//   if (baseDefinition === null) {
//     return;
//   }
//
//   // 完全无界的并集没有基地内外之分，也没有可吸附的真实边。
//   if (resolveSceneBoundarySegments(baseDefinition.areas).length === 0) return;
//
//   for (const entry of options.entries) {
//     if (isBaseBuiltinEntityId(entry.entity.id)) {
//       continue;
//     }
//
//     if (!hasOuterRingEdgeSnapBehavior(entry.definition)) {
//       continue;
//     }
//
//     if (resolveOuterRingEdgeSnap({
//       definition: entry.definition,
//       baseDefinition,
//       position: entry.entity.position,
//       rotation: entry.entity.rotation,
//     }) !== null) {
//       continue;
//     }
//
//     appendReason(
//       options.reasonsByEntityId,
//       entry.entity.id,
//       "outside-base",
//       OUTER_RING_EDGE_SNAP_REASON_MESSAGE,
//     );
//   }
// }


// AI-REMOVED 2026-11-12:
// Reason: 合并为基于显式空间与会话资格的统一判定。
// Trigger: REQ-048，内存场景不能借来源基地几何校验。
// Evidence: 五个函数重复解析 Registry 基地并分别处理相同区域。
// Replacement: applyScenePlacementReasons。
// Risk: 原有放置理由与吸附反馈需要回归。
// Human Review: Required
// Original code:
// function applyOutsideOuterRingReasons(options: {
//   entries: readonly PlacementValidationEntry[];
//   document: WorldDocument;
//   registry: EditorServices["registry"];
//   reasonsByEntityId: Map<string, EntityPlacementValidationReason[]>;
// }): void {
//   const baseDefinition = resolveCurrentBaseDefinition({
//     baseId: options.document.baseId,
//     registry: options.registry,
//   });
//   if (baseDefinition === null) {
//     return;
//   }
//
//   const baseAreas = resolveBaseAreas(baseDefinition);
//
//   // AI-REMOVED 2026-09-26:
//   // Reason: 原外扩矩形只覆盖主区域，无法识别分离分区及中间空地。
//   // Trigger: 草稿箱新增独立的 0×0 核心与四边各 10 格外扩。
//   // Evidence: resolveBaseAreas 生成每块区域各自的 outerRect。
//   // Replacement: 下方逐区域完整包含判定。
//   // Risk: Low。
//   // Human Review: Required
//   // Original code:
//   // const outerRing = baseDefinition.outerRing;
//   // const outerRingGridRect: GridRect = {
//   //   x: -outerRing.left,
//   //   y: -outerRing.top,
//   //   width: baseDefinition.placeableArea.width + outerRing.left + outerRing.right,
//   //   height: baseDefinition.placeableArea.height + outerRing.top + outerRing.bottom,
//   // };
//
//   for (const entry of options.entries) {
//     if (isBaseBuiltinEntityId(entry.entity.id)) {
//       continue;
//     }
//
//     if (!baseAreas.some((area) =>
//       isRectInSceneBounds(area.outerBounds, entry.gridRect)
//     )) {
//       appendReason(options.reasonsByEntityId, entry.entity.id, "outside-base");
//     }
//   }
// }


// AI-REMOVED 2026-11-12:
// Reason: 合并为基于显式空间与会话资格的统一判定。
// Trigger: REQ-048，内存场景不能借来源基地几何校验。
// Evidence: 五个函数重复解析 Registry 基地并分别处理相同区域。
// Replacement: applyScenePlacementReasons。
// Risk: 原有放置理由与吸附反馈需要回归。
// Human Review: Required
// Original code:
// function applyInsideBaseForbiddenReasons(options: {
//   entries: readonly PlacementValidationEntry[];
//   document: WorldDocument;
//   registry: EditorServices["registry"];
//   reasonsByEntityId: Map<string, EntityPlacementValidationReason[]>;
// }): void {
//   const baseDefinition = resolveCurrentBaseDefinition({
//     baseId: options.document.baseId,
//     registry: options.registry,
//   });
//   if (baseDefinition === null) {
//     return;
//   }
//
//   const baseAreas = resolveBaseAreas(baseDefinition);
//
//   // AI-REMOVED 2026-09-26:
//   // Reason: 内部禁放规则需要覆盖所有分区的可建造核心。
//   // Trigger: 基地支持多块建造区。
//   // Evidence: resolveBaseAreas 统一提供主区域与分区核心矩形。
//   // Replacement: 下方逐区域相交判定。
//   // Risk: Low。
//   // Human Review: Required
//   // Original code:
//   // const baseGridRect: GridRect = {
//   //   x: 0,
//   //   y: 0,
//   //   width: baseDefinition.placeableArea.width,
//   //   height: baseDefinition.placeableArea.height,
//   // };
//
//   // 完全无界的并集没有基地内外之分，也没有可吸附的真实边。
//   if (resolveSceneBoundarySegments(baseDefinition.areas).length === 0) return;
//
//   for (const entry of options.entries) {
//     if (isBaseBuiltinEntityId(entry.entity.id)) {
//       continue;
//     }
//     if (!entry.definition.tags.includes("InnerRingNotAllowed")) {
//       continue;
//     }
//     if (baseAreas.some((area) =>
//       intersectsSceneBounds(area.placeableBounds, entry.gridRect)
//     )) {
//       appendReason(options.reasonsByEntityId, entry.entity.id, "outside-base");
//     }
//   }
// }


// AI-REMOVED 2026-10-12:
// Reason: 地图与区域限制改用设备白名单，并在同一允许区域内检查完整占地。
// Trigger: 用户确认设备地图与区域白名单重构。
// Evidence: 复用 resolveBaseAreas；核心限定仍依据 cannot-be-placed-outside-base。
// Replacement: applyPlacementWhitelistReasons
// Risk: 旧标签不再提供放置资格；现有设备权限已迁入白名单。
// Human Review: Required
//
// Original code:
// function applyBaseOnlyReasons(options: {
//   entries: readonly PlacementValidationEntry[];
//   document: WorldDocument;
//   reasonsByEntityId: Map<string, EntityPlacementValidationReason[]>;
// }): void {
//   for (const entry of options.entries) {
//     if (isBaseBuiltinEntityId(entry.entity.id)) continue;
//     if (!matchesEntityBaseOnlyTag(entry.definition.tags, options.document.baseId)) {
//       appendReason(options.reasonsByEntityId, entry.entity.id, "outside-base");
//     }
//   }
// }
//
// function applyBaseAreaOnlyReasons(options: {
//   entries: readonly PlacementValidationEntry[];
//   document: WorldDocument;
//   registry: WorkspaceContract["registry"];
//   reasonsByEntityId: Map<string, EntityPlacementValidationReason[]>;
// }): void {
//   const baseDefinition = resolveCurrentBaseDefinition({
//     baseId: options.document.baseId,
//     registry: options.registry,
//   });
//   if (baseDefinition === null) return;
//
//   const areas = resolveBaseAreas(baseDefinition);
//   for (const entry of options.entries) {
//     if (isBaseBuiltinEntityId(entry.entity.id)) continue;
//     const areaTag = entry.definition.tags.find((tag) =>
//       tag.startsWith(BASE_AREA_ONLY_TAG_PREFIX)
//     );
//     if (areaTag === undefined) continue;
//     const requiredAreaId = areaTag.slice(BASE_AREA_ONLY_TAG_PREFIX.length);
//     const requiredArea = areas.find((area) => area.id === requiredAreaId);
//     if (requiredArea === undefined
//       || !isGridRectContainedBy(requiredArea.outerRect, entry.gridRect)) {
//       appendReason(options.reasonsByEntityId, entry.entity.id, "outside-base");
//     }
//   }
// }
//

// AI-REMOVED 2026-11-12:
// Reason: 合并为基于显式空间与会话资格的统一判定。
// Trigger: REQ-048，内存场景不能借来源基地几何校验。
// Evidence: 五个函数重复解析 Registry 基地并分别处理相同区域。
// Replacement: applyScenePlacementReasons。
// Risk: 原有放置理由与吸附反馈需要回归。
// Human Review: Required
// Original code:
// function applyPlacementWhitelistReasons(options: {
//   entries: readonly PlacementValidationEntry[];
//   document: WorldDocument;
//   registry: EditorServices["registry"];
//   reasonsByEntityId: Map<string, EntityPlacementValidationReason[]>;
// }): void {
//   const base = resolveCurrentBaseDefinition({ baseId: options.document.baseId, registry: options.registry });
//   const areas = base === null ? [] : resolveBaseAreas(base);
//   for (const entry of options.entries) {
//     if (isBaseBuiltinEntityId(entry.entity.id)) continue;
//     const allowedAreas = base === null ? [] : resolveEntityPlacementAreas(entry.definition, base, areas);
//     const coreOnly = entry.definition.placementBehaviors.some((behavior) =>
//       behavior.type === PLACEMENT_BEHAVIOR_TYPE.cannotBePlacedOutsideBase,
//     );
//     if (!allowedAreas.some((area) =>
//       isRectInSceneBounds(coreOnly ? area.placeableBounds : area.outerBounds, entry.gridRect),
//     )) {
//       appendReason(options.reasonsByEntityId, entry.entity.id, "outside-base");
//     }
//   }
// }


// AI-REMOVED 2026-09-16:
// Reason: 每次为全体校验对象建桶并逐项查询，比已有扫描更慢。
// Trigger: 本轮同场景对照 0.85 ms -> 1.36 ms，拒绝性能回退。
// Evidence: interaction-performance-20260916/mobile/summary.json。
// Replacement: 原扫描用于缓存静态碰撞；applyCachedOverlapReasons 只查询变化虚影。
// Risk: 缓存按文档实体、基地、Registry、ghost 集合失效。
// Human Review: Required
// Original code:
// function applyOverlapReasons(options: {
//   entries: readonly PlacementValidationEntry[];
//   registry: WorkspaceContract["registry"];
//   reasonsByEntityId: Map<string, EntityPlacementValidationReason[]>;
// }): void {
//   // 沿 x 轴扫描候选，跳过不可能相交的设备；所有碰撞与替换规则保持原样。
//   // AI-CORRECTION 2026-09-16: 在 x 排序上增加二维桶过滤，避免纵向长产线产生大量无关候选。
//   const entries = [...options.entries].sort((left, right) => left.gridRect.x - right.gridRect.x);
//   const occupancy = new GridRectIndex(entries, (entry) => entry.gridRect);
//   const order = new Map(entries.map((entry, index) => [entry, index]));
//   for (let leftIndex = 0; leftIndex < entries.length; leftIndex += 1) {
//     const left = entries[leftIndex];
//     if (left === undefined) {
//       continue;
//     }
//
//     // AI-REMOVED 2026-09-16:
//     // Reason: 按二维桶缩小重叠候选，保留原 x 排序和成对判定顺序。
//     // Trigger: 手机拖动与虚影移动性能优化。
//     // Evidence: Trace 中重复资源请求及全场候选查询。
//     // Replacement: occupancy.intersecting
//     // Risk: 保留可见资源与原判定规则，需回归编辑后刷新。
//     // Human Review: Required
//     // Original code:
//     //     for (let rightIndex = leftIndex + 1; rightIndex < entries.length; rightIndex += 1) {
//     //       const right = entries[rightIndex];
//     for (const right of occupancy.intersecting(left.gridRect)) {
//       if (order.get(right)! <= leftIndex) continue;
//       if (right !== undefined && right.gridRect.x >= left.gridRect.x + left.gridRect.width) break;
//       if (right === undefined || !areGridRectsIntersecting(left.gridRect, right.gridRect)) {
//         continue;
//       }
//
//       const leftIsBaseBuiltin = isBaseBuiltinEntityId(left.entity.id);
//       const rightIsBaseBuiltin = isBaseBuiltinEntityId(right.entity.id);
//       if (leftIsBaseBuiltin || rightIsBaseBuiltin) {
//         if (!leftIsBaseBuiltin) {
//           appendReason(options.reasonsByEntityId, left.entity.id, "overlap");
//         }
//         if (!rightIsBaseBuiltin) {
//           appendReason(options.reasonsByEntityId, right.entity.id, "overlap");
//         }
//         continue;
//       }
//
//       if (isAllowedPipeOverlapPair({
//         left,
//         right,
//       })) {
//         continue;
//       }
//
//       if (isAllowedLogisticsPlacementReplacement({
//         left,
//         right,
//         registryQueries: options.registry.queries,
//       })) {
//         continue;
//       }
//
//       // 拖拽中 draft 与文档实体 overlap 时，仅标记 draft 为 invalid，
//       // 文档中正式 entity 不显示 invalid。draft 放下后（变为普通 entity）
//       // 再触发 validation 时双方都会正常标记。
//       const leftIsDraft = isDraftEntity(left.entity);
//       const rightIsDraft = isDraftEntity(right.entity);
//       if (leftIsDraft && !rightIsDraft) {
//         appendReason(options.reasonsByEntityId, left.entity.id, "overlap");
//         continue;
//       }
//       if (!leftIsDraft && rightIsDraft) {
//         appendReason(options.reasonsByEntityId, right.entity.id, "overlap");
//         continue;
//       }
//
//       appendReason(options.reasonsByEntityId, left.entity.id, "overlap");
//       appendReason(options.reasonsByEntityId, right.entity.id, "overlap");
//     }
//   }
// }

function applyOverlapReasons(options: {
  entries: readonly PlacementValidationEntry[];
  reasonsByEntityId: Map<string, EntityPlacementValidationReason[]>;
}): void {
  // 沿 x 轴扫描候选，跳过不可能相交的设备；所有碰撞与替换规则保持原样。
  // AI-CORRECTION 2026-12-12: 预览的物流替换豁免由调用方按实际替换目标处理。
  const entries = [...options.entries].sort((left, right) => left.gridRect.x - right.gridRect.x);
  for (let leftIndex = 0; leftIndex < entries.length; leftIndex += 1) {
    const left = entries[leftIndex];
    if (left === undefined) {
      continue;
    }

    for (let rightIndex = leftIndex + 1; rightIndex < entries.length; rightIndex += 1) {
      const right = entries[rightIndex];
      if (right !== undefined && right.gridRect.x >= left.gridRect.x + left.gridRect.width) break;
      if (right === undefined || !areGridRectsIntersecting(left.gridRect, right.gridRect)) {
        continue;
      }

      const leftIsBaseBuiltin = isBaseBuiltinEntityId(left.entity.id);
      const rightIsBaseBuiltin = isBaseBuiltinEntityId(right.entity.id);
      if (leftIsBaseBuiltin || rightIsBaseBuiltin) {
        if (!leftIsBaseBuiltin) {
          appendReason(options.reasonsByEntityId, left.entity.id, "overlap");
        }
        if (!rightIsBaseBuiltin) {
          appendReason(options.reasonsByEntityId, right.entity.id, "overlap");
        }
        continue;
      }

      if (isAllowedPipeOverlapPair({
        left,
        right,
      })) {
        continue;
      }

      // AI-REMOVED 2026-12-12:
      // Reason: 碰撞校验的成对判断无法确认本次放置是否会清除旧实体。
      // Trigger: 多成员蓝图的同族虚影覆盖旧物流设备未标为重叠。
      // Evidence: applyPlacementDraft 只为单成员解析替换目标。
      // Replacement: applyCachedOverlapReasons 使用提交共用的替换目标。
      // Risk: 多成员蓝图预览会显示原先被掩盖的同族重叠。
      // Human Review: Required
      //
      // Original code:
      // if (isAllowedLogisticsPlacementReplacement({
      //   left,
      //   right,
      //   registryQueries: options.registry.queries,
      // })) {
      //   continue;
      // }

      // 拖拽中 draft 与文档实体 overlap 时，仅标记 draft 为 invalid，
      // 文档中正式 entity 不显示 invalid。draft 放下后（变为普通 entity）
      // 再触发 validation 时双方都会正常标记。
      const leftIsDraft = isDraftEntity(left.entity);
      const rightIsDraft = isDraftEntity(right.entity);
      if (leftIsDraft && !rightIsDraft) {
        appendReason(options.reasonsByEntityId, left.entity.id, "overlap");
        continue;
      }
      if (!leftIsDraft && rightIsDraft) {
        appendReason(options.reasonsByEntityId, right.entity.id, "overlap");
        continue;
      }

      appendReason(options.reasonsByEntityId, left.entity.id, "overlap");
      appendReason(options.reasonsByEntityId, right.entity.id, "overlap");
    }
  }
}

function applyWarehouseConnectionReasons(options: {
  entries: readonly PlacementValidationEntry[];
  reasonsByEntityId: Map<string, EntityPlacementValidationReason[]>;
  requireConnectivity: boolean;
}): void {
  const sourceEntries = options.requireConnectivity ? options.entries.filter((entry) =>
    isWarehouseBusSeedEntry(entry)
    && hasNoBasePlacementReason(options.reasonsByEntityId, entry.entity.id),
  ) : [];
  const segmentEntries = options.requireConnectivity ? options.entries.filter((entry) =>
    entry.definition.id === WAREHOUSE_BUS_SEGMENT_DEFINITION_ID,
  ) : [];
  const validSegmentIds = resolveValidWarehouseBusSegmentIds({
    sourceEntries,
    segmentEntries,
    reasonsByEntityId: options.reasonsByEntityId,
  });

  for (const entry of options.entries) {
    if (!options.requireConnectivity || isBaseBuiltinEntityId(entry.entity.id)) {
      continue;
    }

    if (!hasPlacementBehavior(entry.definition, PLACEMENT_BEHAVIOR_TYPE.mustConnectToHub)) {
      continue;
    }

    if (isConnectedToWarehouseHub({
      entry,
      sourceEntries,
      segmentEntries,
      validSegmentIds,
    })) {
      continue;
    }

    appendReason(
      options.reasonsByEntityId,
      entry.entity.id,
      "warehouse-bus-disconnected",
    );
  }

  for (const entry of options.entries) {
    if (isBaseBuiltinEntityId(entry.entity.id)) {
      continue;
    }

    if (!hasPlacementBehavior(entry.definition, PLACEMENT_BEHAVIOR_TYPE.mustConnectToHubViaOppositePortEdge)) {
      continue;
    }

    const requiredEdge = resolvePortOppositeWorldEdge(entry);
    if (requiredEdge === null) {
      appendReason(options.reasonsByEntityId, entry.entity.id, "warehouse-bus-disconnected");
      continue;
    }

    if (!options.requireConnectivity) {
      continue;
    }

    if (isEntryAdjacentToHubOnEdge({
      entry,
      edge: requiredEdge,
      sourceEntries,
      segmentEntries,
      validSegmentIds,
    })) {
      continue;
    }

    appendReason(
      options.reasonsByEntityId,
      entry.entity.id,
      "warehouse-bus-disconnected",
    );
  }
}

function applyNearSameEntityReasons(options: {
  entries: readonly PlacementValidationEntry[];
  reasonsByEntityId: Map<string, EntityPlacementValidationReason[]>;
}): void {
  const groups = new Map<string, PlacementValidationEntry[]>();
  for (const entry of options.entries) {
    if (!entry.definition.placementBehaviors.some((b) => b.type === PLACEMENT_BEHAVIOR_TYPE.noNearSameEntity)) continue;
    const group = groups.get(entry.definition.id) ?? [];
    group.push(entry); groups.set(entry.definition.id, group);
  }
  const indexes = new Map([...groups].map(([id, entries]) => [id, new GridRectIndex(entries, (entry) => entry.gridRect)]));
  const order = new Map(options.entries.map((entry, index) => [entry, index]));
  for (let leftIndex = 0; leftIndex < options.entries.length; leftIndex += 1) {
    const left = options.entries[leftIndex];
    if (left === undefined) {
      continue;
    }

    const behavior = left.definition.placementBehaviors.find(
      (b) => b.type === PLACEMENT_BEHAVIOR_TYPE.noNearSameEntity,
    );
    if (behavior === undefined || behavior.type !== PLACEMENT_BEHAVIOR_TYPE.noNearSameEntity) {
      continue;
    }

    const range = behavior.range;

    // AI-REMOVED 2026-09-16:
    // Reason: 同类邻近规则只查询相同定义及规定范围内的设备。
    // Trigger: 手机拖动与虚影移动性能优化。
    // Evidence: Trace 中重复资源请求及全场候选查询。
    // Replacement: indexes / candidates
    // Risk: 保留可见资源与原判定规则，需回归编辑后刷新。
    // Human Review: Required
    // Original code:
    //     for (let rightIndex = leftIndex + 1; rightIndex < options.entries.length; rightIndex += 1) {
    //       const right = options.entries[rightIndex];
    const candidates = indexes.get(left.definition.id)!.intersecting({
      x: left.gridRect.x - range, y: left.gridRect.y - range,
      width: left.gridRect.width + 2 * range, height: left.gridRect.height + 2 * range,
    });
    for (const right of candidates) {
      if (order.get(right)! <= leftIndex) continue;
      if (right === undefined || right.definition.id !== left.definition.id) {
        continue;
      }

      if (areGridRectsWithinRange(left.gridRect, right.gridRect, range)) {
        appendReason(options.reasonsByEntityId, left.entity.id, "near-same-entity");
        appendReason(options.reasonsByEntityId, right.entity.id, "near-same-entity");
      }
    }
  }
}

function areGridRectsWithinRange(a: GridRect, b: GridRect, range: number): boolean {
  // 将 a 的足印向外扩展 range 格，检查 b 是否与之相交
  const expanded: GridRect = {
    x: a.x - range,
    y: a.y - range,
    width: a.width + range * 2,
    height: a.height + range * 2,
  };
  return areGridRectsIntersecting(expanded, b);
}

function isWarehouseBusSeedEntry(entry: PlacementValidationEntry): boolean {
  if (entry.definition.id === WAREHOUSE_BUS_SOURCE_DEFINITION_ID) {
    return true;
  }

  return (
    isBaseBuiltinEntityId(entry.entity.id)
    && entry.definition.id === WAREHOUSE_BUS_SEGMENT_DEFINITION_ID
    && entry.entity.config[WAREHOUSE_BUS_SEED_CONFIG_KEY] === true
  );
}

function resolvePortOppositeWorldEdge(
  entry: PlacementValidationEntry,
): GridEdge | null {
  const firstPortGroup = entry.definition.portGroups[0];
  if (firstPortGroup === undefined) {
    return null;
  }

  const firstPort = firstPortGroup.ports[0];
  if (firstPort === undefined) {
    return null;
  }

  // rotation=0 时端口边的对边
  const oppositeAtZero = oppositeGridEdge(firstPort.edge);
  // 按 entity rotation 旋转得到世界坐标中的边
  return rotateGridEdge(oppositeAtZero, entry.entity.rotation);
}

function isEntryAdjacentToHubOnEdge(options: {
  entry: PlacementValidationEntry;
  edge: GridEdge;
  sourceEntries: readonly PlacementValidationEntry[];
  segmentEntries: readonly PlacementValidationEntry[];
  validSegmentIds: ReadonlySet<string>;
}): boolean {
  const candidates = [
    ...options.sourceEntries,
    ...options.segmentEntries.filter(
      (seg) =>
        seg.entity.id !== options.entry.entity.id
        && options.validSegmentIds.has(seg.entity.id),
    ),
  ];

  return candidates.some((candidate) =>
    isEntryAdjacentOnEdge(options.entry, candidate, options.edge),
  );
}

function isEntryAdjacentOnEdge(
  entry: PlacementValidationEntry,
  candidate: PlacementValidationEntry,
  edge: GridEdge,
): boolean {
  const a = entry.gridRect;
  const b = candidate.gridRect;

  switch (edge) {
    case "NORTH":
      return a.y === b.y + b.height && overlapsX(a, b);
    case "SOUTH":
      return a.y + a.height === b.y && overlapsX(a, b);
    case "EAST":
      return a.x + a.width === b.x && overlapsY(a, b);
    case "WEST":
      return a.x === b.x + b.width && overlapsY(a, b);
  }
}

function overlapsX(a: GridRect, b: GridRect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x;
}

function overlapsY(a: GridRect, b: GridRect): boolean {
  return a.y < b.y + b.height && a.y + a.height > b.y;
}

function oppositeGridEdge(edge: GridEdge): GridEdge {
  switch (edge) {
    case "NORTH":
      return "SOUTH";
    case "EAST":
      return "WEST";
    case "SOUTH":
      return "NORTH";
    case "WEST":
      return "EAST";
  }
}

function resolveValidWarehouseBusSegmentIds(options: {
  sourceEntries: readonly PlacementValidationEntry[];
  segmentEntries: readonly PlacementValidationEntry[];
  reasonsByEntityId: Map<string, EntityPlacementValidationReason[]>;
}): Set<string> {
  const validSegmentIds = new Set<string>();
  let didChange = true;

  while (didChange) {
    didChange = false;

    for (const segment of options.segmentEntries) {
      if (
        validSegmentIds.has(segment.entity.id)
        || !hasNoBasePlacementReason(options.reasonsByEntityId, segment.entity.id)
      ) {
        continue;
      }

      if (
        isEntryAdjacentToAny(segment, options.sourceEntries)
        || isEntryAdjacentToAny(
          segment,
          options.segmentEntries.filter((entry) => validSegmentIds.has(entry.entity.id)),
        )
      ) {
        validSegmentIds.add(segment.entity.id);
        didChange = true;
      }
    }
  }

  return validSegmentIds;
}

function isConnectedToWarehouseHub(options: {
  entry: PlacementValidationEntry;
  sourceEntries: readonly PlacementValidationEntry[];
  segmentEntries: readonly PlacementValidationEntry[];
  validSegmentIds: ReadonlySet<string>;
}): boolean {
  if (isEntryAdjacentToAny(options.entry, options.sourceEntries)) {
    return true;
  }

  return isEntryAdjacentToAny(
    options.entry,
    options.segmentEntries.filter((entry) =>
      entry.entity.id !== options.entry.entity.id
      && options.validSegmentIds.has(entry.entity.id),
    ),
  );
}

function hasNoBasePlacementReason(
  reasonsByEntityId: Map<string, EntityPlacementValidationReason[]>,
  entityId: string,
): boolean {
  return !(reasonsByEntityId.get(entityId) ?? []).some((reason) =>
    reason.code === "outside-base" || reason.code === "overlap",
  );
}

function isEntryAdjacentToAny(
  entry: PlacementValidationEntry,
  candidates: readonly PlacementValidationEntry[],
): boolean {
  return candidates.some((candidate) =>
    candidate.entity.id !== entry.entity.id
    && areGridRectsEdgeAdjacent(entry.gridRect, candidate.gridRect),
  );
}

function appendReason(
  reasonsByEntityId: Map<string, EntityPlacementValidationReason[]>,
  entityId: string,
  code: EntityPlacementValidationReasonCode,
  message = PLACEMENT_REASON_MESSAGES[code],
): void {
  const reasons = reasonsByEntityId.get(entityId);
  if (reasons === undefined || reasons.some((reason) => reason.code === code)) {
    return;
  }

  reasons.push({
    code,
    message,
  });
}

interface PlacementRangeEntry {
  readonly entityId: string;
  readonly gridRect: GridRect;
  readonly rule: EntityRangePlacementRule;
}

function resolvePlacementRanges(entries: readonly PlacementValidationEntry[]): PlacementRangeEntry[] {
  const ranges: PlacementRangeEntry[] = [];
  for (const { entity, definition } of entries) {
    for (const range of definition.ranges ?? []) {
      if (range.placementRule === undefined) continue;
      ranges.push({
        entityId: entity.id,
        gridRect: resolveEntityRangeGridRect({ entity, definition, range }),
        rule: range.placementRule,
      });
    }
  }
  return ranges;
}

type RangeConflictCode = "range-partial-overlap" | "range-forbidden-entity";

type ReportRangeConflict = (
  leftId: string,
  rightId: string,
  code: RangeConflictCode,
) => void;

function applyRangePlacementReasons(options: {
  ranges: readonly PlacementRangeEntry[];
  rangeIndex: GridRectIndex<PlacementRangeEntry> | null;
  entryIndex: GridRectIndex<PlacementValidationEntry>;
  registryQueries: RegistryQuery;
  reportConflict: ReportRangeConflict;
}): void {
  for (const range of options.ranges) {
    for (const other of options.rangeIndex?.intersecting(range.gridRect) ?? []) {
      if (range.rule.groupId !== other.rule.groupId || areGridRectsEqual(range.gridRect, other.gridRect)) continue;
      options.reportConflict(range.entityId, other.entityId, "range-partial-overlap");
    }
    for (const entry of options.entryIndex.intersecting(range.gridRect)) {
      applyRangeOccupancyReason(range, entry, options.registryQueries, options.reportConflict);
    }
  }
}

function applyRangeOccupancyReason(
  range: PlacementRangeEntry,
  entry: PlacementValidationEntry,
  registryQueries: RegistryQuery,
  reportConflict: ReportRangeConflict,
): void {
  if (entry.entity.id === range.entityId) return;
  const definitionId = entry.definition.id;
  if (range.rule.allowedSegments.includes(LOGISTICS_KIND.belt) && registryQueries.isBelt(definitionId)) return;
  if (range.rule.allowedSegments.includes(LOGISTICS_KIND.pipe) && registryQueries.isPipe(definitionId)) return;
  reportConflict(range.entityId, entry.entity.id, "range-forbidden-entity");
}

function hasPlacementBehavior(
  definition: EntityDefinition,
  behaviorType: string,
): boolean {
  return definition.placementBehaviors?.some((behavior) => behavior.type === behaviorType) ?? false;
}

function isAllowedPipeOverlapPair(options: {
  left: PlacementValidationEntry;
  right: PlacementValidationEntry;
}): boolean {
  return (
    hasPlacementBehavior(options.left.definition, PLACEMENT_BEHAVIOR_TYPE.allowPipeOverlap)
    && hasPlacementBehavior(options.right.definition, PLACEMENT_BEHAVIOR_TYPE.allowBeltOverlap)
  ) || (
    hasPlacementBehavior(options.right.definition, PLACEMENT_BEHAVIOR_TYPE.allowPipeOverlap)
    && hasPlacementBehavior(options.left.definition, PLACEMENT_BEHAVIOR_TYPE.allowBeltOverlap)
  );
}

// AI-REMOVED 2026-11-12: Reason: 空间由会话提供；Trigger: REQ-048；Evidence: 唯一消费者已迁移；Replacement: placement-space.ts；Risk: Low；Human Review: Required
// Original code:
// function resolveCurrentBaseDefinition(options: {
//   baseId: string;
//   registry: EditorServices["registry"];
// }
// ): BaseDefinition | null {
//   return options.registry.baseDefinitions.find((definition) =>
//     definition.id === options.baseId,
//   ) ?? null;
// }

function resolveEntityGridRect(options: {
  entity: WorldEntity;
  definition: EntityDefinition;
}): GridRect {
  const footprint = getRotatedGridFootprint(
    options.definition.footprint,
    options.entity.rotation,
  );

  return {
    x: options.entity.position.x,
    y: options.entity.position.y,
    width: footprint.width,
    height: footprint.height,
  };
}

// AI-REMOVED 2026-11-12:
// Reason: 统一为 SceneBounds 包含判断。
// Trigger: REQ-048 空间迁移。
// Evidence: 全部有效调用已改用 isRectInSceneBounds。
// Replacement: shared/geometry/scene-space.ts。
// Risk: Low。
// Human Review: Required
// Original code:
// function isGridRectContainedBy(container: GridRect, target: GridRect): boolean {
//   return (
//     target.x >= container.x
//     && target.y >= container.y
//     && target.x + target.width <= container.x + container.width
//     && target.y + target.height <= container.y + container.height
//   );
// }

function areGridRectsIntersecting(left: GridRect, right: GridRect): boolean {
  return (
    left.x < right.x + right.width
    && left.x + left.width > right.x
    && left.y < right.y + right.height
    && left.y + left.height > right.y
  );
}

function areGridRectsEdgeAdjacent(left: GridRect, right: GridRect): boolean {
  const touchesVerticalEdge =
    left.x + left.width === right.x || right.x + right.width === left.x;
  const overlapsY = left.y < right.y + right.height && left.y + left.height > right.y;
  if (touchesVerticalEdge && overlapsY) {
    return true;
  }

  const touchesHorizontalEdge =
    left.y + left.height === right.y || right.y + right.height === left.y;
  const overlapsX = left.x < right.x + right.width && left.x + left.width > right.x;
  return touchesHorizontalEdge && overlapsX;
}

/**
 * 返回设备定义所属的物流族标签，不存在则返回 null。
 * 用于判定两个设备是否为同一物流族（BeltFamily / PipeFamily），决定是否允许放置替换。
 * AI-CORRECTION 2026-07-27: 当前返回 registry 物流族类型，不再解析 tag。
 */
function resolveLogisticsKind(
  definition: EntityDefinition,
  registryQueries: RegistryQuery,
): LogisticsKind | null {
  // AI-CORRECTION 2026-07-27: 物流族由 RegistryQuery 判定，不再读取 BeltFamily / PipeFamily tag。
  if (registryQueries.isBeltFamily(definition.id)) {
    return LOGISTICS_KIND.belt;
  }

  if (registryQueries.isPipeFamily(definition.id)) {
    return LOGISTICS_KIND.pipe;
  }

  return null;
}

// AI-REMOVED 2026-12-12:
// Reason: 同族完全重合和 ID 前缀不足以证明本次确认会替换旧实体。
// Trigger: 多成员蓝图中同族物流重叠不标红且确认后两者共存。
// Evidence: applyPlacementDraft 只在单成员同锚点同族时删除替换对象。
// Replacement: resolvePlacementPreview 与 resolvePlacementReplacementTargets。
// Risk: 原先未标出的无效重叠将按正常碰撞规则显示。
// Human Review: Required
//
// Original code:
// /**
//  * 判定一对重叠实体是否为合法的物流放置替换。
//  * 条件：
//  *   1. 一方是 placement-draft 预览实体，另一方是 document 正式实体
//  *   2. 双方属于同一物流族（BeltFamily / PipeFamily）
//  *      AI-CORRECTION 2026-07-27: 同族关系由 isBeltFamily / isPipeFamily Query 判定，不再依赖 tag。
//  *   3. 双方占据的 grid rect 完全相同
//  * 满足以上条件时不报重叠错误，放置提交时由 applyPlacementDraft 执行实际替换。
//  * 移动草稿（move-draft:）不满足条件 1，因此移动时仍然会报重叠。
//  */
// function isAllowedLogisticsPlacementReplacement(options: {
//   left: PlacementValidationEntry;
//   right: PlacementValidationEntry;
//   registryQueries: RegistryQuery;
// }): boolean {
//   const leftIsPlacementDraft = options.left.entity.id.startsWith("placement-draft:");
//   const rightIsPlacementDraft = options.right.entity.id.startsWith("placement-draft:");
//
//   // 必须恰好一方是 placement draft
//   if (leftIsPlacementDraft === rightIsPlacementDraft) {
//     return false;
//   }
//
//   const leftFamily = resolveLogisticsKind(
//     options.left.definition,
//     options.registryQueries,
//   );
//   const rightFamily = resolveLogisticsKind(
//     options.right.definition,
//     options.registryQueries,
//   );
//
//   // 双方必须同族
//   if (leftFamily === null || leftFamily !== rightFamily) {
//     return false;
//   }
//
//   // grid rect 必须完全相同
//   return areGridRectsEqual(options.left.gridRect, options.right.gridRect);
// }

/**
 * 找出应被放置替换的现有文档实体。
 *
 * 仅单设备 placement draft 参与替换：
 *   - previewDrafts 必须恰好有 1 个，且其 id 以 "placement-draft:" 开头
 *   - 该 draft 覆盖的文档实体与之属于同一物流族（BeltFamily / PipeFamily）
 *     AI-CORRECTION 2026-07-27: 同族关系由 isBeltFamily / isPipeFamily Query 判定。
 *   - 两者占据的 grid rect 完全相同
 *
 * 蓝图放置（多个 previewDrafts）不会被此函数处理，避免批量误删。
 * AI-CORRECTION 2026-12-11: 单成员蓝图同样可替换。提交匹配锚点与物流族，足印相等只用于碰撞规则。
 * 调用方在传入唯一预览草稿前已检查成员数。
 * AI-CORRECTION 2026-12-12: 碰撞豁免现在也使用按锚点与物流族确定的实际替换目标。
 */
export function resolvePlacementReplacementTargets(options: {
  previewDraft: WorldEntity | undefined;
  candidates: () => Iterable<readonly [string, WorldEntity]>;
  definitionMap: ReadonlyMap<string, EntityDefinition>;
  registryQueries: RegistryQuery;
}): Record<string, WorldEntity> {
  // 仅单设备放置参与替换。
  // AI-CORRECTION 2026-12-11: 调用方负责选择恰好有一个预览成员的情形。
  const draft = options.previewDraft;
  if (draft === undefined || !draft.id.startsWith("placement-draft:")) {
    return {};
  }

  const draftDef = options.definitionMap.get(draft.definitionId);
  if (draftDef === undefined) {
    return {};
  }

  const draftFamily = resolveLogisticsKind(draftDef, options.registryQueries);
  if (draftFamily === null) {
    return {};
  }

  const result: Record<string, WorldEntity> = {};

  for (const [entityId, entity] of options.candidates()) {
    // 与 draft 位置不同，跳过。
    if (
      entity.position.x !== draft.position.x
      || entity.position.y !== draft.position.y
    ) {
      continue;
    }

    const entityDef = options.definitionMap.get(entity.definitionId);
    if (entityDef === undefined) {
      continue;
    }

    if (resolveLogisticsKind(entityDef, options.registryQueries) !== draftFamily) {
      continue;
    }

    result[entityId] = entity;
  }

  return result;
}

function areGridRectsEqual(left: GridRect, right: GridRect): boolean {
  return (
    left.x === right.x
    && left.y === right.y
    && left.width === right.width
    && left.height === right.height
  );
}

interface PlacementOverlapCache {
  entities: WorldDocument["entities"];
  entityOrder: WorldDocument["entityOrder"];
  baseId: string;
  definitions: EditorServices["registry"]["entityDefinitions"];
  bases: EditorServices["registry"]["baseDefinitions"];
  ghostKey: string;
  includeBaseBuiltins: boolean;
  ids: ReadonlySet<string>;
  index: GridRectIndex<PlacementValidationEntry>;
  rangeIndex: GridRectIndex<PlacementRangeEntry> | null;
  documentCoreIds: ReadonlySet<string>;
  reasons: Map<string, EntityPlacementValidationReason[]>;
  rangeConflictsByEntityId: Map<string, {
    codes: RangeConflictCode[];
    reports: { otherId: string; code: RangeConflictCode }[];
  }>;
}

const placementOverlapCaches = new WeakMap<EditorStateReadWrite, PlacementOverlapCache>();

/** 正式基地的碰撞结果复用；虚影仍使用同一套碰撞/替换规则，连接类全局规则继续正常运行。 */
function applyCachedOverlapReasons(options: {
  document: WorldDocument; state: EditorStateReadWrite; workspace: EditorServices;
  entries: readonly PlacementValidationEntry[];
  definitionMap: ReadonlyMap<string, EntityDefinition>;
  placementPreview?: PlacementPreview;
  reasonsByEntityId: Map<string, EntityPlacementValidationReason[]>;
  ignoredEntityIds?: ReadonlySet<string>;
}): void {
  const { document, state, workspace } = options;
  const registry = workspace.registry;
  const ignoredEntityIds = options.ignoredEntityIds
    ?? new Set(state.collections[EntityCollectionType.ghost]);
  const ghostKey = JSON.stringify([...ignoredEntityIds].sort());
  const includeBaseBuiltins = workspace.includeBaseBuiltins !== false;
  let cached = placementOverlapCaches.get(state);
  if (!cached || cached.entities !== document.entities || cached.entityOrder !== document.entityOrder
    || cached.baseId !== document.baseId || cached.definitions !== registry.entityDefinitions
    || cached.bases !== registry.baseDefinitions || cached.ghostKey !== ghostKey
    || cached.includeBaseBuiltins !== includeBaseBuiltins) {
    const entries = resolveValidationEntries({ document, state, registry, drafts: [], ignoredEntityIds,
      includeBaseBuiltins: workspace.includeBaseBuiltins,
      definitionMap: new Map(registry.entityDefinitions.map((definition) => [definition.id, definition])) });
    const reasons = new Map<string, EntityPlacementValidationReason[]>(entries.map((entry) => [entry.entity.id, []]));
    applyOverlapReasons({ entries, reasonsByEntityId: reasons });
    const index = new GridRectIndex(entries, (entry) => entry.gridRect);
    const ranges = resolvePlacementRanges(entries);
    const rangeIndex = ranges.length === 0 ? null : new GridRectIndex(ranges, (range) => range.gridRect);
    const documentCoreIds = new Set(entries.filter(({ entity }) =>
      document.entities[entity.id] === entity && registry.queries.isProtocolCore(entity.definitionId),
    ).map(({ entity }) => entity.id));
    // 保留阵列冲突的检测顺序，只有受到替换影响的设备需要重放原始记录。
    const rangeConflictsByEntityId: PlacementOverlapCache["rangeConflictsByEntityId"] = new Map();
    applyRangePlacementReasons({
      ranges, rangeIndex, entryIndex: index, registryQueries: registry.queries,
      reportConflict: (leftId, rightId, code) => {
        for (const [id, otherId] of [[leftId, rightId], [rightId, leftId]] as const) {
          let conflicts = rangeConflictsByEntityId.get(id);
          if (!conflicts) {
            conflicts = { codes: [], reports: [] };
            rangeConflictsByEntityId.set(id, conflicts);
          }
          if (!conflicts.codes.includes(code)) conflicts.codes.push(code);
          conflicts.reports.push({ otherId, code });
        }
      },
    });
    cached = { entities: document.entities, entityOrder: document.entityOrder, baseId: document.baseId,
      definitions: registry.entityDefinitions, bases: registry.baseDefinitions, ghostKey, includeBaseBuiltins,
      ids: new Set(entries.map((entry) => entry.entity.id)), index, rangeIndex, documentCoreIds, reasons, rangeConflictsByEntityId };
    placementOverlapCaches.set(state, cached);
  }

  const { placementPreview, reasonsByEntityId } = options;
  const replacedCoreIds = placementPreview?.replacesCore ? cached.documentCoreIds : undefined;
  const singleDraft = placementPreview?.singleCommittableDraft;
  const replacementTargets = singleDraft === undefined ? {} : resolvePlacementReplacementTargets({
    previewDraft: singleDraft,
    candidates: () => cached.index.at(singleDraft.position).flatMap(({ entity }) =>
      document.entities[entity.id] === entity ? [[entity.id, entity] as const] : [],
    ),
    definitionMap: options.definitionMap,
    registryQueries: registry.queries,
  });
  const replacedRangeIds = new Set([...Object.keys(replacementTargets), ...(replacedCoreIds ?? [])]);
  for (const [id, reasons] of cached.reasons) {
    for (const reason of reasons) appendReason(reasonsByEntityId, id, reason.code);
  }
  const affectedRangeIds = new Set<string>();
  for (const id of replacedRangeIds) {
    const conflicts = cached.rangeConflictsByEntityId.get(id);
    if (!conflicts) continue;
    for (const { otherId } of conflicts.reports) affectedRangeIds.add(otherId);
  }
  for (const [id, conflicts] of cached.rangeConflictsByEntityId) {
    if (replacedRangeIds.has(id)) continue;
    if (!affectedRangeIds.has(id)) {
      for (const code of conflicts.codes) appendReason(reasonsByEntityId, id, code);
      continue;
    }
    for (const { otherId, code } of conflicts.reports) {
      if (!replacedRangeIds.has(otherId)) appendReason(reasonsByEntityId, id, code);
    }
  }

  const reportConflict: ReportRangeConflict = (leftId, rightId, code) => {
    if (replacedRangeIds.has(leftId) || replacedRangeIds.has(rightId)) return;
    appendReason(reasonsByEntityId, leftId, code);
    appendReason(reasonsByEntityId, rightId, code);
  };
  const drafts = options.entries.filter((entry) => !cached.ids.has(entry.entity.id));
  const rangeDrafts = placementPreview
    ? drafts.filter((entry) => !placementPreview.skippedDraftIds.has(entry.entity.id))
    : drafts;
  const draftRanges = resolvePlacementRanges(rangeDrafts);
  if (draftRanges.length > 0) {
    const rangeIndex = new GridRectIndex(draftRanges, (range) => range.gridRect);
    applyRangePlacementReasons({
      ranges: draftRanges, rangeIndex, entryIndex: new GridRectIndex(rangeDrafts, (entry) => entry.gridRect),
      registryQueries: registry.queries, reportConflict,
    });
    applyRangePlacementReasons({
      ranges: draftRanges, rangeIndex: cached.rangeIndex, entryIndex: cached.index,
      registryQueries: registry.queries, reportConflict,
    });
  }
  for (let i = 0; i < drafts.length; i++) {
    const draft = drafts[i]!;
    if (cached.rangeIndex && !placementPreview?.skippedDraftIds.has(draft.entity.id)) {
      for (const range of cached.rangeIndex.intersecting(draft.gridRect)) {
        applyRangeOccupancyReason(range, draft, registry.queries, reportConflict);
      }
    }
    const candidates = cached.index.intersecting(draft.gridRect);
    for (let j = 0; j < i; j++) {
      if (areGridRectsIntersecting(drafts[j]!.gridRect, draft.gridRect)) candidates.push(drafts[j]!);
    }
    const ignoresReplacedCore = replacedCoreIds !== undefined
      && placementPreview?.previewIds.has(draft.entity.id) === true
      && isDraftEntity(draft.entity);
    for (const other of candidates) {
      // 只忽略此次蓝图与待移除文档核心之间的重叠。
      // AI-CORRECTION 2026-12-12: 单成员放置也忽略该虚影与提交时实际替换的旧物流设备之间的重叠。
      if ((ignoresReplacedCore && replacedCoreIds.has(other.entity.id))
        || (draft.entity.id === singleDraft?.id && Object.hasOwn(replacementTargets, other.entity.id))) {
        continue;
      }
      applyOverlapReasons({ entries: [other, draft], reasonsByEntityId });
    }
  }
}

/** 每项资格限制与完整占地在同一区域内成立；缺失边界不产生虚构内外圈。 */
function applyScenePlacementReasons(options: {
  entries: readonly PlacementValidationEntry[];
  document: WorldDocument;
  workspace: EditorServices;
  reasonsByEntityId: Map<string, EntityPlacementValidationReason[]>;
}): void {
  const space = resolveEditorSceneSpace(options.workspace, options.document);
  const areas = resolveBaseAreas(space);
  const hasBoundary = resolveSceneBoundarySegments(space.areas).length > 0;
  for (const entry of options.entries) {
    if (isBaseBuiltinEntityId(entry.entity.id)) continue;
    const geometry = resolveEditorPlacementGeometry(options.workspace, options.document, entry.entity);
    if (hasBoundary && hasOuterRingEdgeSnapBehavior(entry.definition)
      && resolveOuterRingEdgeSnap({ definition: entry.definition, ...geometry,
        position: entry.entity.position, rotation: entry.entity.rotation }) === null) {
      appendReason(options.reasonsByEntityId, entry.entity.id, "outside-base", OUTER_RING_EDGE_SNAP_REASON_MESSAGE);
    }
    const coreOnly = hasPlacementBehavior(entry.definition, PLACEMENT_BEHAVIOR_TYPE.cannotBePlacedOutsideBase);
    const allowed = new Set(geometry.allowedAreaIds);
    if (!areas.some((area) => allowed.has(area.id)
      && isRectInSceneBounds(coreOnly ? area.placeableBounds : area.outerBounds, entry.gridRect))) {
      appendReason(options.reasonsByEntityId, entry.entity.id, "outside-base");
    }
    if (hasBoundary && entry.definition.tags.includes("InnerRingNotAllowed")
      && areas.some((area) => intersectsSceneBounds(area.placeableBounds, entry.gridRect))) {
      appendReason(options.reasonsByEntityId, entry.entity.id, "outside-base");
    }

  }
}
