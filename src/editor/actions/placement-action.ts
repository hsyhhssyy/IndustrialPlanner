import { resolveEditorPlacementGeometry } from "../placement-space";
import { createBlueprintDocument, type BlueprintDocument } from "@/domain/document/blueprint-document";
import type { SlotLinkDefinition, WorldEntity } from "@/domain/document/world-document";
import type { EditorAction } from "@/domain/editor/editor-action";
import type { SinglePlacementRequest } from "@/domain/editor/types/editor-session-types";
import { isBaseBuiltinEntityId } from "@/domain/registry/types/base-definition";
import type { DraftEntity } from "../draft-entity";
import { EntityCollectionType } from "@/domain/editor/types/editor-types";
import type { GridPoint, GridRectSize } from "@/domain/shared/grid";
import { createUuid } from "@/domain/shared/uuid";
import type { EntityPlacementDefaults } from "@/domain/registry/types/entity-definition";
// AI-REMOVED 2026-12-11:
// Reason: 物流替换移至共用校验文件。
// Trigger: 单成员蓝图阵列预览需要跟随提交的替换目标。
// Evidence: 预览和提交共享 resolvePlacementReplacementTargets。
// Replacement: placement-validation.ts。
// Risk: Low。
// Human Review: Required
//
// Original code:
// import type { EntityDefinition, EntityPlacementDefaults } from "@/domain/registry/types/entity-definition";
// import type { RegistryQuery } from "@/domain/registry/registry-query";
// import {
//   LOGISTICS_KIND,
//   type LogisticsKind,
// } from "@/domain/shared/logistics";

import {
  isPlacementDraftCommittable,
  resolveOutsideBasePlacementEntityIds,
  resolvePlacementReplacementTargets,
  resolvePlacementValidations,
  shouldReplaceProtocolCore,
  syncPlacementValidationState,
} from "../placement-validation";
import { action } from "mobx";
import type { EditorActionsContext } from "./types";
import { snapPlacementToOuterRingEdge } from "../placement-snapping";
import { cloneEntityConfig } from "../entity-config-clone";
import { translateRegionRects } from "@/shared/geometry/region-rects";
import { cloneRegionAnnotation } from "@/shared/region-annotations";
import { allowsFreeProtocolCorePlacement, resolveProtocolCoreDefinitionIdForBase } from "@/shared/protocol-core";
import { isEntityAvailableForBase, isRegionalBaseId } from "@/shared/simulation-engine";

type EditorPlacementActions = Pick<
  EditorAction,
  | "createSinglePlacementDraft"
  | "createBlueprintPlacementDraft"
  | "applyPlacementDraft"
  | "cancelPlacementDraft"
>;

export function createEditorPlacementActions({
  document,
  documentWriter,
  state,
  workspace,
}: EditorActionsContext): EditorPlacementActions {
  const resolveCollection = (collectionType: EntityCollectionType) =>
    state.collections[collectionType];

  let placementDraftCounter = 0;

  return {
    createSinglePlacementDraft: action((request: SinglePlacementRequest) => {
      const { definitionId: deviceDefinitionId, centerGridPoint } = request;
      const { baseId } = document.getSnapshot();
      if (!Number.isFinite(centerGridPoint.x) || !Number.isFinite(centerGridPoint.y)
        || !isEntityAvailableForBase(deviceDefinitionId, baseId)) return;
      const targetDefinitionId = workspace.registry.queries.isProtocolCore(deviceDefinitionId)
        && !allowsFreeProtocolCorePlacement(baseId, workspace.registry.baseDefinitions)
        ? resolveProtocolCoreDefinitionIdForBase(baseId)
        : deviceDefinitionId;
      if (targetDefinitionId === null) {
        return;
      }
      const definition = workspace.registry.entityDefinitions.find(
        (def) => def.id === targetDefinitionId,
      );

      if (definition === undefined) {
        return;
      }

      const currentDocument = document.getSnapshot();
      const preview = resolveCollection(EntityCollectionType.preview);
      // draft ID 仅需与已有 draft 去重；最终 ID 在 commit 时基于文档状态重新分配。
      // AI-CORRECTION 2026-11-12: 显式 entityId 必须在草稿与提交中保持稳定，创建和确认均拒绝冲突。
      if (request.entityId !== undefined && (request.entityId.trim().length === 0
        || isBaseBuiltinEntityId(request.entityId)
        || Object.hasOwn(currentDocument.entities, request.entityId)
        || state.drafts.some((draft) => draft.id === request.entityId))) return;
      const reservedIds = new Set<string>(
        state.drafts.map((entity) => entity.id),
      );

      const nextDraftId = request.entityId ?? generatePlacementDraftId(
        targetDefinitionId,
        ++placementDraftCounter,
        reservedIds,
      );

      const rawPosition = resolvePlacementDraftPosition({
        centerGridPoint,
        footprint: definition.footprint,
      });
      const draft: DraftEntity = {
        id: nextDraftId,
        definitionId: targetDefinitionId,
        position: rawPosition,
        rotation: 0,
        config: {},
        tags: [],
        originalEntityId: nextDraftId,
        retainPlacementId: request.entityId !== undefined,
      };

      // placementDefaults 必须在 state.drafts 赋值之前应用到 draft，
      // 确保 MobX 追踪到的 draft 已携带完整 config 与 slotLinks。
      let draftSlotLinks: typeof state.internalTransientState.placementDraftSlotLinks = null;
      if (definition.placementDefaults) {
        const expanded = expandPlacementDefaults(
          definition.placementDefaults,
          draft.id,
        );
        draft.config = expanded.config;
        draftSlotLinks = expanded.slotLinks;
      }

      if (request.config !== undefined) {
        draft.config = { ...draft.config, ...cloneEntityConfig(request.config) };
      }
      const snappedPlacement = snapPlacementToOuterRingEdge({
        definition, ...resolveEditorPlacementGeometry(workspace, currentDocument, draft),
        position: draft.position, rotation: draft.rotation,
      });
      draft.position = snappedPlacement.position;
      draft.rotation = snappedPlacement.rotation;
      state.internalTransientState.placementDraftSlotLinks = draftSlotLinks;
      state.regionAnnotations.placementPreview = [];
      state.regionAnnotations.moveFeedback = null;

      state.drafts = replacePreviewDrafts({
        drafts: state.drafts,
        previewDraftIds: preview,
        nextPreviewDrafts: [draft],
      });
      preview.replace([draft.id]);

      state.internalTransientState.placementHistoryAction = {
        type: "entity.place",
        label: "放置设备",
        detail: targetDefinitionId,
        entityIds: [draft.id],
        definitionIds: [targetDefinitionId],
        count: 1,
      };
      syncPlacementValidationState({
        document: currentDocument,
        state,
        workspace,
      });
    }),

    createBlueprintPlacementDraft: action((
      blueprint: BlueprintDocument,
      centerGridPoint: GridPoint,
    ) => {
      if (isRegionalBaseId(blueprint.baseId) || isRegionalBaseId(document.getSnapshot().baseId)) return;
      // 外部调用也经过蓝图公共边界；先移除跨基地引用，再重映射实体 ID。
      blueprint = createBlueprintDocument(blueprint);
      state.regionAnnotations.moveFeedback = null;
      const currentDocument = document.getSnapshot();
      const preview = resolveCollection(EntityCollectionType.preview);
      // draft ID 仅需与已有 draft 去重；最终 ID 在 commit 时基于文档状态重新分配。
      const reservedIds = new Set<string>(
        state.drafts.map((entity) => entity.id),
      );
      const placementVector = {
        x: centerGridPoint.x - blueprint.initialGridPoint.x,
        y: centerGridPoint.y - blueprint.initialGridPoint.y,
      };
      const nextPreviewDrafts: DraftEntity[] = [];
      const entityIdMap = new Map<string, string>();

      for (const entityId of blueprint.entityOrder) {
        const entity = blueprint.entities[entityId];

        if (entity === undefined) {
          continue;
        }

        const targetDefinitionId = workspace.registry.queries.isProtocolCore(entity.definitionId)
          && !allowsFreeProtocolCorePlacement(currentDocument.baseId, workspace.registry.baseDefinitions)
          ? resolveProtocolCoreDefinitionIdForBase(currentDocument.baseId)
          : entity.definitionId;
        if (targetDefinitionId === null) {
          continue;
        }
        const draftId = generatePlacementDraftId(
          targetDefinitionId,
          ++placementDraftCounter,
          reservedIds,
        );

        entityIdMap.set(entity.id, draftId);
        nextPreviewDrafts.push({
          ...cloneWorldEntity(entity),
          id: draftId,
          definitionId: targetDefinitionId,
          originalEntityId: draftId,
          position: {
            x: entity.position.x + placementVector.x,
            y: entity.position.y + placementVector.y,
          },
        });
      }

      state.drafts = replacePreviewDrafts({
        drafts: state.drafts,
        previewDraftIds: preview,
        nextPreviewDrafts,
      });
      preview.replace(nextPreviewDrafts.map((draft) => draft.id));
      state.internalTransientState.placementDraftEntityIdMap = entityIdMap;
      state.internalTransientState.placementOriginEntityIds = Object.keys(blueprint.entities);
      state.regionAnnotations.placementPreview = blueprint.regions.map((region) => ({
        ...cloneRegionAnnotation(region),
        rects: translateRegionRects(region.rects, placementVector),
      }));
      state.internalTransientState.placementDraftSlotLinks = blueprint.slotLinks.flatMap((slotLink) => {
        const sourceEntityId = resolveSlotLinkEntityIdForPlacement(slotLink.source.entityId, entityIdMap);
        const targetEntityId = resolveSlotLinkEntityIdForPlacement(slotLink.target.entityId, entityIdMap);

        if (sourceEntityId === null || targetEntityId === null) {
          return [];
        }

        return [{
          ...cloneSlotLinkDefinition(slotLink),
          id: createUuid(),
          source: {
            ...slotLink.source,
            entityId: sourceEntityId,
          },
          target: {
            ...slotLink.target,
            entityId: targetEntityId,
          },
        } satisfies SlotLinkDefinition];
      });
      state.internalTransientState.placementHistoryAction = {
        type: "blueprint.place",
        label: "放置蓝图",
        detail: blueprint.name,
        entityIds: nextPreviewDrafts.map((draft) => draft.id),
        definitionIds: resolveUniqueStrings(
          nextPreviewDrafts.map((draft) => draft.definitionId),
        ),
        blueprintId: blueprint.blueprintId,
        blueprintName: blueprint.name,
        count: nextPreviewDrafts.length,
      };
      syncPlacementValidationState({
        document: currentDocument,
        state,
        workspace,
      });
    }),

    applyPlacementDraft: action(() => {
      const currentDocument = document.getSnapshot();
      const previewDrafts = resolvePreviewDrafts({
        previewDraftIds: resolveCollection(EntityCollectionType.preview),
        drafts: state.drafts,
      });

      if (isRegionalBaseId(currentDocument.baseId)) {
        const validations = resolvePlacementValidations({ document: currentDocument, state, workspace });
        if (previewDrafts.some((draft) => validations[draft.id]?.canPlace !== true)) return false;
      }

      // 2026-05-24: 禁止确认放置 outside-base 的设备。
      // AI-CORRECTION 2026-08-23: 多设备蓝图改为提交合法子集；单设备仍保持原有整次拒绝语义。
      // AI-CORRECTION 2026-10-10: 提交时再次排除无核心基地的核心，覆盖基地切换或遗留虚影。
      const outsideBaseDraftIds = resolveOutsideBasePlacementEntityIds({
        document: currentDocument,
        entityIds: previewDrafts.map((draft) => draft.id),
        state,
        workspace,
      });
      const committedPreviewDrafts = previewDrafts.filter((draft) => isPlacementDraftCommittable({
        document: currentDocument,
        workspace,
        draft,
        outsideBase: outsideBaseDraftIds.has(draft.id),
      }));
      if (
        committedPreviewDrafts.length === 0
        || (previewDrafts.length === 1 && committedPreviewDrafts.length !== 1)
      ) {
        return false;
      }

      /*
        AI-REMOVED 2026-08-23:
        Reason: 原逻辑只要蓝图中任一设备存在 outside-base 就拒绝整张蓝图，无法兼容设备放置规则演进后的旧蓝图。
        Trigger: 用户要求约束无共同解时允许自由选择位置，并只放下该位置可放置的设备。
        Evidence: placement validation 已逐实体给出 outside-base；提交层可以安全筛选合法子集。
        Replacement: 上方 outsideBaseDraftIds + committedPreviewDrafts。
        Risk: Medium；蓝图可能部分落地，因此历史记录和 slotLinks 必须同步收敛到实际提交子集。
        Human Review: Required

        Original code:
        const validationByEntityId = state.internalTransientState.placementValidationByEntityId;
        if (previewDrafts.some((draft) => {
          const validation = validationByEntityId[draft.id];

          return validation?.reasons.some((reason) => reason.code === "outside-base") ?? false;
        })) {
          return false;
        }
      */

      // 构建 definition 查找表，用于物流族判定。
      const definitionMap = new Map(
        workspace.registry.entityDefinitions.map((def) => [def.id, def]),
      );

      // 找出被同一物流族设备放置替换的文档实体（仅单设备放置参与替换）。
      const replacementTargets = resolvePlacementReplacementTargets({
        previewDraft: previewDrafts.length === 1 ? previewDrafts[0] : undefined,
        candidates: () => Object.entries(currentDocument.entities),
        definitionMap,
        registryQueries: workspace.registry.queries,
      });
      const replacedEntityIds = new Set(Object.keys(replacementTargets));

      // 蓝图包含协议核心时，标记当前文档中的协议核心为被替换实体，
      // 使其在同一 commit 内被移除，避免出现两个协议核心。
      // AI-CORRECTION 2026-08-23: 仅实际提交的合法子集可以触发现有协议核心替换。
      // AI-CORRECTION 2026-10-11: 草稿箱放置核心正常新增，不替换文档中的其他核心。
      // AI-CORRECTION 2026-12-10: 预览和确认共用 shouldReplaceProtocolCore 判定核心是否触发替换。
      const committedPreviewHasProtocolCore = committedPreviewDrafts.some(
        (draft) => shouldReplaceProtocolCore(draft, currentDocument, workspace),
      );
      /*
        AI-REMOVED 2026-08-23:
        Reason: 部分蓝图提交时，已跳过的协议核心不得删除文档中现有协议核心。
        Trigger: 蓝图提交改为只提交不含 outside-base 的合法子集。
        Evidence: previewDrafts 包含被跳过成员，committedPreviewDrafts 才是实际写入集合。
        Replacement: committedPreviewHasProtocolCore
        Risk: Low
        Human Review: Required

        Original code:
        const previewHasProtocolCore = previewDrafts.some(
          (draft) => workspace.registry.queries.isProtocolCore(draft.definitionId),
        );
      */

      if (committedPreviewHasProtocolCore) {
        for (const [entityId, entity] of Object.entries(currentDocument.entities)) {
          if (workspace.registry.queries.isProtocolCore(entity.definitionId)) {
            replacedEntityIds.add(entityId);
          }
        }
      }

      const nextEntities = { ...currentDocument.entities };
      // 从 entities 中删除被替换的旧实体。
      for (const targetId of replacedEntityIds) {
        delete nextEntities[targetId];
      }
      // 从 entityOrder 中移除被替换的旧实体，并对历史累积的重复条目做去重。
      const nextEntityOrder = Array.from(new Set(
        currentDocument.entityOrder.filter(
          (id) => !replacedEntityIds.has(id),
        ),
      ));
      // 移除指向被替换实体的 slotLinks。
      const nextSlotLinks = currentDocument.slotLinks.filter(
        (link) =>
          !replacedEntityIds.has(link.source.entityId)
          && !replacedEntityIds.has(link.target.entityId),
      );

      // 替换 entity ID：基于文档现有实体 + 本次已分配 ID，按 definitionId 重新分配最终 ID。
      // AI-CORRECTION 2026-11-12: 显式单体身份不重分配；即使同位置替换也不能覆盖同 ID 的已有实体。
      const oldIdToNewId = new Map<string, string>();
      const newlyAllocatedIds = new Set<string>();
      const existingDocumentIds = new Set(Object.keys(currentDocument.entities));

      for (const draft of committedPreviewDrafts) {
        if (draft.retainPlacementId && (existingDocumentIds.has(draft.id) || newlyAllocatedIds.has(draft.id))) return false;
        const newId = draft.retainPlacementId ? draft.id : generateFinalEntityId(
          draft.definitionId,
          existingDocumentIds,
          newlyAllocatedIds,
        );
        newlyAllocatedIds.add(newId);
        oldIdToNewId.set(draft.id, newId);
      }

      for (const draft of committedPreviewDrafts) {
        const newId = oldIdToNewId.get(draft.id) ?? draft.id;

        // AI-CORRECTION 2026-06-09: config 中不再存储 entity ID 引用（links 已迁移至 document.slotLinks），
        // 不再需要 rewriteEntityIdInConfig 重写。
        const nextConfig = cloneEntityConfig(draft.config);

        nextEntities[newId] = {
          id: newId,
          definitionId: draft.definitionId,
          position: { ...draft.position },
          rotation: draft.rotation,
          config: nextConfig,
          tags: [...draft.tags],
        };
        // 2026-05-31: 防御 entityOrder 重复——若已存在则跳过。
        if (!nextEntityOrder.includes(newId)) {
          nextEntityOrder.push(newId);
        }
      }

      if (state.internalTransientState.placementDraftSlotLinks !== null) {
        const previewDraftIds = new Set(previewDrafts.map((draft) => draft.id));
        const committedPreviewDraftIds = new Set(
          committedPreviewDrafts.map((draft) => draft.id),
        );
        nextSlotLinks.push(
          ...state.internalTransientState.placementDraftSlotLinks
            .filter((link) =>
              isPlacementSlotLinkEndpointAvailable({
                entityId: link.source.entityId,
                previewDraftIds,
                committedPreviewDraftIds,
              })
              && isPlacementSlotLinkEndpointAvailable({
                entityId: link.target.entityId,
                previewDraftIds,
                committedPreviewDraftIds,
              }),
            )
            .map((link) => rewriteSlotLinkEntityIds(link, oldIdToNewId)),
        );
      }

      // AI-CORRECTION 2026-05-24: 必须在 documentWriter.commit 之前清除 placement state，
      // 因为 commit → setSnapshot → notify 会同步触发 hookPlacementValidation，
      // 而 syncPlacementValidationState 的 resolveValidationEntries 会包含 state.drafts。
      // 如果 drafts 未清除，预览 draft 会与刚放置的正式实体位置重叠，导致两者都被打入
      // invalidPlacement collection，进而被 resolveSimulationCompileDocument 过滤掉，
      // 最终导致仿真拓扑缺失该实体（如供电桩），触发 "运行中放置供电桩不生效" 的 bug。
      const historyAction = {
        ...(state.internalTransientState.placementHistoryAction
          ?? createPlacementHistoryAction(committedPreviewDrafts)),
        entityIds: committedPreviewDrafts.map((draft) => oldIdToNewId.get(draft.id)!),
        definitionIds: resolveUniqueStrings(
          committedPreviewDrafts.map((draft) => draft.definitionId),
        ),
        count: committedPreviewDrafts.length,
      };
      const reservedRegionIds = new Set(currentDocument.regions.map((region) => region.id));
      const committedRegions = state.regionAnnotations.placementPreview.map((region) => ({
        ...cloneRegionAnnotation(region),
        id: createPlacementRegionId(reservedRegionIds),
      }));
      // AI-CORRECTION 2026-11-12: 清理推迟至所有提交校验成功之后、发布之前，失败保留原预览。
      // AI-REMOVED 2026-11-12:
      // Reason: 策略拒绝或 reducer 抛错时不能丢失预览。
      // Trigger: REQ-048 原子放置提交。
      // Evidence: 原清理先于 documentWriter 的可失败计算。
      // Replacement: 下方 beforePublish。
      // Risk: Low
      // Human Review: Required
      // Original code:
      // clearPlacementState(state);

      const committedDocument = documentWriter.commit({
        action: historyAction,
        beforePublish: () => clearPlacementState(state),
        update: (documentSnapshot) => ({
          ...documentSnapshot,
          entities: nextEntities,
          entityOrder: nextEntityOrder,
          slotLinks: nextSlotLinks,
          regions: [...documentSnapshot.regions, ...committedRegions],
        }),
      });

      if (committedDocument === null) return false;
      syncPlacementValidationState({
        document: committedDocument,
        state,
        workspace,
      });
      return true;
    }),

    cancelPlacementDraft: action(() => {
      clearPlacementState(state);
      syncPlacementValidationState({
        document: document.getSnapshot(),
        state,
        workspace,
      });
    }),
  };
}

function resolvePlacementDraftPosition(options: {
  centerGridPoint: GridPoint;
  footprint: GridRectSize;
}): GridPoint {
  const centerOffset = {
    x: resolvePlacementCenterOffset(options.footprint.width),
    y: resolvePlacementCenterOffset(options.footprint.height),
  };

  return {
    x: options.centerGridPoint.x - centerOffset.x,
    y: options.centerGridPoint.y - centerOffset.y,
  };
}

function resolvePlacementCenterOffset(size: number): number {
  return Math.floor((size - 1) / 2);
}

// AI-REMOVED 2026-11-12:
// Reason: 放置解析统一到会话空间。
// Trigger: REQ-048。
// Evidence: 唯一调用已迁移。
// Replacement: placement-space.ts。
// Risk: Low
// Human Review: Required
// Original code:
// function resolveBaseDefinition(
//   baseId: string,
//   baseDefinitions: EditorActionsContext["workspace"]["registry"]["baseDefinitions"],
// ) {
//   return baseDefinitions.find((definition) => definition.id === baseId) ?? null;
// }


const PLACEMENT_SELF = "[Self]";

function expandPlacementDefaults(
  defaults: EntityPlacementDefaults,
  entityId: string,
): { config: Record<string, unknown>; slotLinks: SlotLinkDefinition[] } {
  return {
    config: defaults.config ? { ...defaults.config } : {},
    slotLinks: (defaults.slotLinks ?? []).map((link) => ({
      ...link,
      id: link.id.replaceAll(PLACEMENT_SELF, entityId),
      source: {
        ...link.source,
        entityId: link.source.entityId.replaceAll(PLACEMENT_SELF, entityId),
      },
    })),
  };
}

function clearPlacementState(state: EditorActionsContext["state"]): void {
  const preview = state.collections[EntityCollectionType.preview];
  const previewDraftIds = [...preview];

  state.drafts = state.drafts.filter((entity) => !previewDraftIds.includes(entity.id));
  preview.replace([]);
  state.internalTransientState.placementDraftSlotLinks = null;
  state.internalTransientState.placementDraftEntityIdMap = null;
  state.internalTransientState.placementOriginEntityIds = null;
  state.internalTransientState.placementHistoryAction = null;
  state.regionAnnotations.placementPreview = [];
}

function createPlacementRegionId(reservedIds: Set<string>): string {
  let id = createUuid();
  while (reservedIds.has(id)) {
    id = createUuid();
  }
  reservedIds.add(id);
  return id;
}

function replacePreviewDrafts(options: {
  drafts: readonly DraftEntity[];
  previewDraftIds: readonly string[];
  nextPreviewDrafts: readonly DraftEntity[];
}): DraftEntity[] {
  const previewDraftIdSet = new Set(options.previewDraftIds);

  return [
    ...options.drafts.filter((entity) => !previewDraftIdSet.has(entity.id)),
    ...options.nextPreviewDrafts,
  ];
}

function resolvePreviewDrafts(options: {
  previewDraftIds: readonly string[];
  drafts: readonly DraftEntity[];
}): DraftEntity[] {
  const draftMap = new Map(options.drafts.map((entity) => [entity.id, entity]));
  const previewDrafts: DraftEntity[] = [];

  for (const draftId of options.previewDraftIds) {
    const draft = draftMap.get(draftId);

    if (draft === undefined) {
      continue;
    }

    previewDrafts.push(draft);
  }

  return previewDrafts;
}

function generatePlacementDraftId(
  definitionId: string,
  counter: number,
  reservedIds: Set<string>,
): string {
  const baseId = `placement-draft:${definitionId}`;
  let nextId = `${baseId}:${counter}`;

  while (reservedIds.has(nextId)) {
    nextId = `${baseId}:${++counter}`;
  }

  reservedIds.add(nextId);
  return nextId;
}

/**
 * 基于文档现有实体 ID 和本次已分配 ID，为指定 definitionId 生成不冲突的最终实体 ID。
 *
 * 格式：`definitionId:N`，N 为当前最大值 +1（从 1 开始）。
 *
 * @param definitionId 设备定义 ID，如 "item_port_storager_1"
 * AI-CORRECTION 2026-07-19: 当前无前缀示例为 "storager_1"；上行保留迁移前 ID 作历史审计。
 * @param existingDocumentIds 提交前文档快照中所有实体 ID 的集合
 * @param newlyAllocatedIds 本次 commit 中已分配的最终 ID 集合（防止同一批 draft 内冲突）
 */
function generateFinalEntityId(
  definitionId: string,
  existingDocumentIds: ReadonlySet<string>,
  newlyAllocatedIds: Set<string>,
): string {
  const prefix = `${definitionId}:`;
  let maxCounter = 0;

  for (const id of existingDocumentIds) {
    if (id.startsWith(prefix)) {
      const num = parseInt(id.slice(prefix.length), 10);

      if (!isNaN(num) && num > maxCounter) {
        maxCounter = num;
      }
    }
  }

  for (const id of newlyAllocatedIds) {
    if (id.startsWith(prefix)) {
      const num = parseInt(id.slice(prefix.length), 10);

      if (!isNaN(num) && num > maxCounter) {
        maxCounter = num;
      }
    }
  }

  const newId = `${prefix}${maxCounter + 1}`;

  newlyAllocatedIds.add(newId);
  return newId;
}

/**
 * 替换 slotLink 中 source / target 的 entityId。
 */
function rewriteSlotLinkEntityIds(
  link: SlotLinkDefinition,
  oldIdToNewId: ReadonlyMap<string, string>,
): SlotLinkDefinition {
  const newSourceId = oldIdToNewId.get(link.source.entityId) ?? link.source.entityId;
  const newTargetId = oldIdToNewId.get(link.target.entityId) ?? link.target.entityId;

  if (newSourceId === link.source.entityId && newTargetId === link.target.entityId) {
    return link;
  }

  return {
    ...link,
    source: { ...link.source, entityId: newSourceId },
    target: { ...link.target, entityId: newTargetId },
  };
}

function isPlacementSlotLinkEndpointAvailable(options: {
  entityId: string;
  previewDraftIds: ReadonlySet<string>;
  committedPreviewDraftIds: ReadonlySet<string>;
}): boolean {
  return !options.previewDraftIds.has(options.entityId)
    || options.committedPreviewDraftIds.has(options.entityId);
}

function cloneWorldEntity(entity: WorldEntity): WorldEntity {
  return {
    ...entity,
    position: {
      ...entity.position,
    },
    config: cloneEntityConfig(entity.config),
    tags: [...entity.tags],
  };
}

function createPlacementHistoryAction(
  previewDrafts: readonly DraftEntity[],
) {
  return {
    type: "entity.place" as const,
    label: "放置设备",
    entityIds: previewDrafts.map((draft) => draft.id),
    definitionIds: resolveUniqueStrings(
      previewDrafts.map((draft) => draft.definitionId),
    ),
    count: previewDrafts.length,
  };
}

function resolveUniqueStrings(values: readonly string[]): string[] {
  return Array.from(new Set(values));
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

/**
 * 蓝图放置时解析 slotLink 端点的 entityId。
 * - 在 entityIdMap 中 → 替换为 draft ID
 * - 是全球哨兵（warehouse / base-builtin） → 保留原值
 * - 其他（蓝图外部引用） → 返回 null，整个 link 被丢弃
 */
function resolveSlotLinkEntityIdForPlacement(
  entityId: string,
  entityIdMap: ReadonlyMap<string, string>,
): string | null {
  const draftId = entityIdMap.get(entityId);
  if (draftId !== undefined) {
    return draftId;
  }
  // AI-CORRECTION 2026-06-10: warehouse 和 base-builtin 哨兵不在 blueprint entities 中，
  // 但必须保留——否则取货口/暗管出口的仓库链接会被丢弃。
  if (entityId === "warehouse" || entityId.startsWith("warehouse:") || entityId.startsWith("base-builtin:")) {
    return entityId;
  }
  return null;
}

// AI-REMOVED 2026-12-11:
// Reason: 将物流替换目标解析迁到预览与提交均可调用的位置，复用同文件物流族判断。
// Trigger: 单成员蓝图阵列校验需反映同锚点、同物流族的实际替换。
// Evidence: applyPlacementDraft 与 createBlueprintPlacementDraft 的 ID 和成员数约束。
// Replacement: placement-validation.ts 中的 resolvePlacementReplacementTargets 和 resolveLogisticsKind。
// Risk: Low，提交仍在原文档实体中查找。
// Human Review: Required
//
// Original code:
// /**
//  * 解析物流族标签，返回 "belt" | "pipe" | null。
//  * 与 placement-validation.ts 中的同名函数保持语义一致。
//  * AI-CORRECTION 2026-07-27: 当前返回 registry 物流族类型，不再解析 tag；
//  * 字面值由 LOGISTICS_KIND 统一提供。
//  */
// function resolveLogisticsKind(
//   definition: EntityDefinition,
//   registryQueries: RegistryQuery,
// ): LogisticsKind | null {
//   // AI-CORRECTION 2026-07-27: 物流族由 RegistryQuery 判定，不再读取 BeltFamily / PipeFamily tag。
//   if (registryQueries.isBeltFamily(definition.id)) {
//     return LOGISTICS_KIND.belt;
//   }
//
//   if (registryQueries.isPipeFamily(definition.id)) {
//     return LOGISTICS_KIND.pipe;
//   }
//
//   return null;
// }
//
// /**
//  * 找出应被放置替换的现有文档实体。
//  *
//  * 仅单设备 placement draft 参与替换：
//  *   - previewDrafts 必须恰好有 1 个，且其 id 以 "placement-draft:" 开头
//  *   - 该 draft 覆盖的文档实体与之属于同一物流族（BeltFamily / PipeFamily）
//  *     AI-CORRECTION 2026-07-27: 同族关系由 isBeltFamily / isPipeFamily Query 判定。
//  *   - 两者占据的 grid rect 完全相同
//  *
//  * 蓝图放置（多个 previewDrafts）不会被此函数处理，避免批量误删。
//  */
// function resolvePlacementReplacementTargets(options: {
//   previewDrafts: readonly DraftEntity[];
//   currentEntities: Record<string, WorldEntity>;
//   definitionMap: ReadonlyMap<string, EntityDefinition>;
//   registryQueries: RegistryQuery;
// }): Record<string, WorldEntity> {
//   // 仅单设备放置参与替换。
//   if (options.previewDrafts.length !== 1) {
//     return {};
//   }
//
//   const draft = options.previewDrafts[0];
//   if (draft === undefined || !draft.id.startsWith("placement-draft:")) {
//     return {};
//   }
//
//   const draftDef = options.definitionMap.get(draft.definitionId);
//   if (draftDef === undefined) {
//     return {};
//   }
//
//   const draftFamily = resolveLogisticsKind(draftDef, options.registryQueries);
//   if (draftFamily === null) {
//     return {};
//   }
//
//   const result: Record<string, WorldEntity> = {};
//
//   for (const [entityId, entity] of Object.entries(options.currentEntities)) {
//     // 与 draft 位置不同，跳过。
//     if (
//       entity.position.x !== draft.position.x
//       || entity.position.y !== draft.position.y
//     ) {
//       continue;
//     }
//
//     const entityDef = options.definitionMap.get(entity.definitionId);
//     if (entityDef === undefined) {
//       continue;
//     }
//
//     if (resolveLogisticsKind(entityDef, options.registryQueries) !== draftFamily) {
//       continue;
//     }
//
//     result[entityId] = entity;
//   }
//
//   return result;
// }
