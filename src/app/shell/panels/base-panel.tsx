import { selectDocumentContent, sameDocumentContent } from "@/shared/snapshot/world-document-selection";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
// AI-REMOVED 2026-08-19:
// Reason: BasePanel 不再手工同步 App 层的多基地模式副本，因此无需 runInAction。
// Trigger: SimulationMode 单一事实源改造。
// Evidence: checkbox 直接读取 SimulationState.simulationMode，写入统一经过 SimulationAction。
// Replacement: None
// Risk: Low
// Human Review: Required
//
// Original code:
// import { runInAction } from "mobx";
// AI-CORRECTION 2026-08-19: runInAction 仍用于 effect 更新 siblingBaseCount；只移除了模式副本同步用途。
// AI-CORRECTION 2026-09-25: siblingBaseCount 已移除；runInAction 仍用于本面板其他状态更新。
import { runInAction } from "mobx";
import { observer } from "mobx-react-lite";
import { createPortal } from "react-dom";

import { useEditorDocumentSnapshot } from "../hooks";
import {
  fetchHelpMarkdownHtml,
  MarkdownTutorialOverlay,
} from "@/app/shell/dialogs";
import { WorkbenchIcon } from "@/app/shell/shared/workbench-icons";
import { NumberInput } from "@/app/shell/shared/number-input";
import LucideTrash2 from "~icons/lucide/trash-2";
import type { AppHost } from "@/app/host/app-host";
import { DEFAULT_WORLD_BASE_ID, type WorldDocument } from "@/domain/document/world-document";
import {
  buildWarehouseStatsEntries,
  // AI-REMOVED 2026-12-06:
  // Reason: BasePanel 改用带去抖动定时重排的稳定器 Hook，不再直接每帧无状态重排。
  // Trigger: Issue #47 左侧紧凑仓库统计表方案 A 改造。
  // Evidence: useStabilizedCompactWarehouseEntries 接管稳定排序与实时数值刷新。
  // Replacement: useStabilizedCompactWarehouseEntries。
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // resolveCompactWarehouseEntries,
  useStabilizedCompactWarehouseEntries,
  useWarehousePinnedItems,
  useWarehouseStats,
  WarehouseStatsView,
} from "@/app/shell/shared/warehouse-stats-view";
import { EntityCollectionType } from "@/domain/editor/types/editor-types";
// AI-REMOVED 2026-08-19:
// Reason: checkbox 改为读取 RegionalSettingsController，不再直接比较 SimulationMode。
// Trigger: 用户要求多基地选择持久化、同步，实验开关仅控制当前是否生效。
// Evidence: main.tsx 组合根根据持久选择派生有效 SimulationMode。
// Replacement: AppHost.regionalSettings.multiBaseEnabled。
// Risk: Low
// Human Review: Required
//
// Original code:
// import { SIMULATION_MODE } from "@/domain/shared/simulation-mode";
// AI-REMOVED 2026-12-07:
// Reason: 端口优先级与基地上限判定统一交由 base-configuration-problems.ts 中的 collectMergedBaseProblems 负责并执行兼容性去重。
// Trigger: ST3-RQ-019 基地问题面板接入官方蓝图兼容性告警与去重。
// Evidence: collectMergedBaseProblems 内部直接复用 isCustomPortPriorityGroupsEnabled、DEFAULT_PORT_PRIORITY_PROBLEM_* 与 resolveBaseMaxPipeLogistics（由 BasePanel 传上限）。
// Replacement: ./base-configuration-problems.ts collectMergedBaseProblems
// Risk: Low
// Human Review: Required
//
// Original code:
// import {
//   isCustomPortPriorityGroupsEnabled,
//   DEFAULT_PORT_PRIORITY_PROBLEM_TITLE,
//   DEFAULT_PORT_PRIORITY_PROBLEM_DESCRIPTION,
// } from "@/shared/port-priority-groups";
import { resolveBaseMaxPipeLogistics } from "@/shared/base-tags";
import {
  collectBaseFacilityUsage,
  resolveBaseFacilityScopeBaseIds,
} from "@/shared/base-facility-limits";
import {
  resolveViewportRectFromWorldGridRect,
  type ViewportClientRectLike,
} from "@/shared/geometry/viewport-transform";
import {
  collectUnknownWorldEntityDefinitionIssues,
  type UnknownWorldEntityDefinitionIssue,
} from "@/shared/world-document-unknown-entities";
// AI-REMOVED 2026-12-06:
// Reason: 正式多基地仿真移除实验门控。
// Trigger: 用户要求恒定解锁基地面板开关。
// Evidence: 基地面板直接展示开关，停机态和地图资格仍约束操作。
// Replacement: None
// Risk: Low
// Human Review: Required
// Original code:
// import { regionalSimulationUiState } from "@/app/state/regional-simulation-ui-state";
import { createPublicAssetUrl } from "@/shared/browser/public-asset-url";
// AI-REMOVED 2026-12-07:
// Reason: BasePanel 改由 collectMergedBaseProblems 统一计算配置与官方蓝图兼容性问题。
// Trigger: ST3-RQ-019 基地问题面板接入兼容性告警与去重。
// Evidence: collectBaseConfigurationProblems 仍由 collectMergedBaseProblems 内部调用并保留既有测试契约。
// Replacement: collectMergedBaseProblems, type BasePanelDiagnosticProblem
// Risk: Low
// Human Review: Required
//
// Original code:
// import {
//   collectBaseConfigurationProblems,
//   collectRuntimeInfiniteStorageEntityIds,
// } from "@/app/shell/panels/base-configuration-problems";
import {
  collectBaseFacilityLimitViolations,
  collectMergedBaseProblems,
  collectRuntimeInfiniteStorageEntityIds,
  type BasePanelDiagnosticProblem,
} from "./base-configuration-problems";
import styles from "@/app/shell/app-shell.module.scss";
import { cm } from "@/app/shell/shared/css-module-class";
import panelStyles from "@/app/shell/panels/panels.module.scss";
import { baseDisplayName } from "@/app/industrial-workbench";
import { isDraftBaseId, isRegionalMember, WULING_DRAFT_ID } from "@/shared/simulation-engine";
import { RegionalResourcesCard } from "@/app/shell/panels/regional-resources-card";

const BASE_PANEL_POWER_INTERVAL_MS = 250;
const BASE_PANEL_PROBLEM_INTERVAL_MS = 250;
const PROBLEM_POPOVER_MARGIN = 8;
const PROBLEM_POPOVER_GAP = 6;

interface ProblemPopoverPosition {
  readonly left: number;
  readonly top: number;
  readonly maxHeight?: number;
}

function overlapProblemPopover(a: ViewportClientRectLike, b: ViewportClientRectLike): boolean {
  return a.left < b.left + b.width && b.left < a.left + a.width
    && a.top < b.top + b.height && b.top < a.top + a.height;
}

function resolveProblemPopoverAvoidance(
  popup: DOMRectReadOnly,
  row: DOMRectReadOnly,
  target: ViewportClientRectLike,
): ProblemPopoverPosition | null {
  if (!overlapProblemPopover(popup, target)) return null;

  const margin = PROBLEM_POPOVER_MARGIN;
  const gap = PROBLEM_POPOVER_GAP;
  const right = window.innerWidth - margin;
  const bottom = window.innerHeight - margin;
  const above = Math.min(bottom, target.top - gap);
  const below = Math.max(margin, target.top + target.height + gap);
  const aboveHeight = Math.min(popup.height, above - margin);
  const belowHeight = Math.min(popup.height, bottom - below);
  const top = Math.max(margin, Math.min(popup.top, bottom - popup.height));
  const left = Math.max(margin, Math.min(popup.left, right - popup.width));
  const candidates = [
    { left: target.left - gap - popup.width, top, height: popup.height },
    { left: target.left + target.width + gap, top, height: popup.height },
    { left, top: Math.min(top, above - aboveHeight), height: aboveHeight },
    { left, top: Math.max(below, Math.min(top, bottom - belowHeight)), height: belowHeight },
  ].filter(candidate => candidate.left >= margin && candidate.left + popup.width <= right
    && candidate.top >= margin && candidate.top + candidate.height <= bottom
    // 留出一行可读正文及上下内边距；更长的内容在浮层内滚动。
    && candidate.height >= Math.min(popup.height, 44));

  const coversRow = (candidate: typeof candidates[number]) =>
    Number(overlapProblemPopover({ ...candidate, width: popup.width }, row));
  const distance = (candidate: typeof candidates[number]) =>
    Math.hypot(candidate.left - popup.left, candidate.top - popup.top);
  const placement = candidates.sort((a, b) => coversRow(a) - coversRow(b)
    || b.height - a.height || distance(a) - distance(b))[0];
  return placement === undefined ? null : {
    left: placement.left,
    top: placement.top,
    maxHeight: placement.height < popup.height ? placement.height : undefined,
  };
}

// AI-REMOVED 2026-12-06:
// Reason: 撤回本次改动中超出用户确认范围的机制。
// Trigger: 用户确认局部回滚。
// Evidence: 保留原中文帮助来源。
// Replacement: REGIONAL_MULTI_BASE_HELP_PATH。
// Risk: Low
// Human Review: Required
// Original code:
// const REGIONAL_MULTI_BASE_HELP_PATHS = {
//   "zh-CN": createPublicAssetUrl("help/config-guide/experimental-regional-multi-base.md"),
//   "en-US": createPublicAssetUrl("help/config-guide/regional-multi-base.en-us.md"),
// };
const REGIONAL_MULTI_BASE_HELP_PATH = createPublicAssetUrl(
  "help/config-guide/experimental-regional-multi-base.md",
);

interface RegionalUnknownEntityProblem {
  readonly baseId: string;
  readonly baseName: string;
  readonly issue: UnknownWorldEntityDefinitionIssue;
}

function areStringSetsEqual(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  return left.size === right.size && [...left].every((value) => right.has(value));
}

// AI-REMOVED 2026-07-27:
// Reason: app 不应维护 4 个管道物流设备 definition ID。
// Trigger: 用户要求 registry 外只使用 Query，并明确管道物流设备不包括管道节。
// Evidence: RegistryQuery.isPipeLogistics 精确覆盖分流器、汇流器、桥接器和准入口。
// Replacement: BasePanel.deviceStats 中的 registry.queries.isPipeLogistics。
// Risk: Low
// Human Review: Required
//
// Original code:
// const PIPE_ATTACHMENT_IDS = new Set([
//   "pipe_splitter", "pipe_converger", "pipe_connector", "pipe_admission",
// ]);

export const BasePanel = observer(function BasePanel({ appHost, active = true }: { appHost: AppHost; active?: boolean }) {
  const t = appHost.actions.translate;
  const editor = appHost.workspace.editor;
  const currentDocument = useEditorDocumentSnapshot(editor, selectDocumentContent, sameDocumentContent);
  const activeDocumentBaseId = currentDocument?.baseId ?? null;
  const currentBaseId = currentDocument?.baseId ?? DEFAULT_WORLD_BASE_ID;
  const currentBase = appHost.workspace.registry.baseDefinitions.find(
    (definition) => definition.id === currentBaseId,
  ) ?? null;
  const draft = isDraftBaseId(currentBaseId);
  const currentBaseName = currentBase ? baseDisplayName(currentBase, t) : currentBaseId;
  const [regionalHelpTutorialVisible, setRegionalHelpTutorialVisible] = useState(false);
  // AI-REMOVED 2026-09-25:
  // Reason: Dense 支持单基地合图，基地数量不再决定区域开关是否可用。
  // Trigger: 草稿箱只有一个基地且需要继承全局区域模式选择。
  // Evidence: createDenseRegionalDocument 支持单份文档。
  // Replacement: Dense Host 启动时从当前地区基地集合决定合图内容。
  // Risk: Low
  // Human Review: Required
  // Original code:
  // useEffect(() => {
  //   const siblings = appHost.workspace.registry.baseDefinitions.filter((definition) =>
  //     definition.tag === currentBase?.tag,
  //   ).length - 1;
  //   runInAction(() => {
  //     regionalSimulationUiState.siblingBaseCount = Math.max(0, siblings);
  //   });
  // }, [appHost.workspace.registry.baseDefinitions, currentBase?.tag]);
  const warehouseStats = useWarehouseStats(appHost, active);
  const pinnedItems = useWarehousePinnedItems(appHost);
  // AI-REMOVED 2026-12-06:
  // Reason: 改用 useMemo + recorded-and-pinned 底表并接入去抖动稳定器，支持未仿真显示已置顶物品与平滑重排。
  // Trigger: Issue #50 与 Issue #47 改造。
  // Evidence: 左侧面板需要固定置顶并防抖动排序，且未仿真时展示已置顶项。
  // Replacement: 下方 warehouseEntries 与 useStabilizedCompactWarehouseEntries。
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // const warehouseEntries = buildWarehouseStatsEntries({
  //   appHost,
  //   stats: warehouseStats,
  //   pinnedItemIds: pinnedItems.pinnedItemIds,
  // });
  // const compactWarehouseEntries = resolveCompactWarehouseEntries(warehouseEntries);
  const locale = appHost.state.settings.locale;
  const itemDefinitions = appHost.workspace.registry.itemDefinitions;
  const warehouseEntries = useMemo(() => buildWarehouseStatsEntries({
    appHost,
    stats: warehouseStats,
    pinnedItemIds: pinnedItems.pinnedItemIds,
    scope: "recorded-and-pinned",
    locale,
    itemDefinitions,
  }), [appHost, itemDefinitions, locale, pinnedItems.pinnedItemIds, warehouseStats]);
  const compactWarehouseEntries = useStabilizedCompactWarehouseEntries({
    entries: warehouseEntries,
    active,
    resetKey: activeDocumentBaseId ?? "__no_document__",
    hasStats: warehouseStats !== null,
  });

  const pipeLogisticsDeviceCount = useMemo(() => {
    // AI-REMOVED 2026-12-10:
    // Reason: 地图设备数量以游戏计数口径为准，不使用文档实体总数。
    // Trigger: Issue #48 将设备数量和设备压力作为独立指标。
    // Evidence: 普通传送带和管道实体不占游戏设备数量额度。
    // Replacement: collectBaseFacilityUsage 的 deviceCount。
    // Risk: Low
    // Human Review: Required
    // Original code:
    // const totalDevices = entities.length;
    // AI-CORRECTION 2026-12-10: 管道物流设备统计和专项诊断共用当前基地计数。
    if (currentDocument === null) return 0;
    const entities = Object.values(currentDocument.entities);
    const queries = appHost.workspace.registry.queries;
    // 管道物流设备仅包含四种物流角色，明确不包括管道节。
    // AI-CORRECTION 2026-12-11: 作弊管口保留管道物流角色，但不占基地的管道物流设备专项额度。
    return entities.filter((entity) =>
      queries.isPipeLogistics(entity.definitionId)
      && queries.findEntityDefinition(entity.definitionId)?.uiGroup !== "cheat",
    ).length;
  }, [appHost.workspace.registry.queries, currentDocument]);

  // -------------------------------------------------------------------------
  // 基地问题收集
  // -------------------------------------------------------------------------

  // AI-REMOVED 2026-12-07:
  // Reason: 问题模型统一导出为 BasePanelDiagnosticProblem，避免重复定义。
  // Trigger: ST3-RQ-019 基地问题面板接入兼容性告警与去重。
  // Evidence: base-configuration-problems.ts 导出 BasePanelDiagnosticProblem。
  // Replacement: BasePanelDiagnosticProblem
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // interface BaseProblem {
  //   readonly message: string;
  //   readonly severity: "error" | "warning" | "info";
  //   readonly tooltip: string;
  //   /** 关联的设备 ID，用于点击聚焦 */
  //   readonly entityId?: string;
  //   readonly unknownEntity?: {
  //     readonly baseId: string;
  //     readonly entityId: string;
  //   };
  // }

  /** 根据 definitionId 解析设备中文名 */
  const resolveDeviceName = useCallback(
    (definitionId: string): string => {
      const definition = appHost.workspace.registry.entityDefinitions.find(
        (d) => d.id === definitionId,
      );
      if (definition === undefined) return definitionId;
      const translated = t(definition.nameKey);
      return translated === definition.nameKey ? definitionId : translated;
    },
    [appHost.workspace.registry.entityDefinitions, t],
  );

  const [runtimeInfiniteStorageEntityIds, setRuntimeInfiniteStorageEntityIds] = useState<
    ReadonlySet<string>
  >(() => new Set());
  useEffect(() => {
    if (!active) return;
    const tick = () => {
      const simulation = appHost.workspace.simulation;
      if (currentDocument === null || simulation === null) {
        setRuntimeInfiniteStorageEntityIds((current) =>
          current.size === 0 ? current : new Set(),
        );
        return;
      }

      const entities = Object.values(currentDocument.entities);
      const runtimeSlotItemsByEntityId = new Map(
        entities.flatMap((entity) => {
          const runtimeStatus = simulation.queries.getDeviceRuntimeStatus(entity.id);
          return runtimeStatus === null
            ? []
            : [[entity.id, runtimeStatus.slotItems] as const];
        }),
      );
      const next = collectRuntimeInfiniteStorageEntityIds({
        entities,
        entityDefinitions: appHost.workspace.registry.entityDefinitions,
        runtimeSlotItemsByEntityId,
      });
      setRuntimeInfiniteStorageEntityIds((current) =>
        areStringSetsEqual(current, next) ? current : next,
      );
    };

    tick();
    const intervalId = window.setInterval(tick, BASE_PANEL_PROBLEM_INTERVAL_MS);
    return () => window.clearInterval(intervalId);
  }, [active, appHost, appHost.workspace.registry.entityDefinitions, currentDocument]);

  // AI-REMOVED 2026-08-19:
  // Reason: 多基地 checkbox 不再从 SimulationMode 读取，组件级 simulation 局部变量失去用途。
  // Trigger: 多基地选择迁移到可持久化、可同步的 RegionalSettingsController。
  // Evidence: 事件处理器在其局部作用域内仍会按需读取 simulation 以关闭时间轴。
  // Replacement: appHost.regionalSettings.multiBaseEnabled。
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // const simulation = appHost.workspace.simulation;
  // AI-CORRECTION 2026-09-20: ST2-RQ-035 后静态 UI 读取 AppSettings 投影；RegionalSettingsController 仅保存同步资产原值。
  // AI-CORRECTION 2026-12-06: AppSettings 同时校验当前地图资格和地区设置资产保存的选择。
  // AI-CORRECTION 2026-12-06: AppSettings 恢复只读取地区选择；地图资格仍由基地面板独立校验。
  const multiBaseEnabled = !draft && appHost.state.settings.regionalMultiBaseEnabled;
  const regionalMultiBaseSupported = !draft && appHost.workspace.simulation?.engineKind === "factorio-dense";
  const currentUnknownEntityProblems = useMemo<RegionalUnknownEntityProblem[]>(() => {
    if (currentDocument === null) return [];
    return collectUnknownWorldEntityDefinitionIssues({
      document: currentDocument,
      entityDefinitions: appHost.workspace.registry.entityDefinitions,
    })
      .filter((issue) => issue.origin === "document")
      .map((issue) => ({
        baseId: currentDocument.baseId,
        baseName: currentBaseName,
        issue,
      }));
  }, [
    appHost.workspace.registry.entityDefinitions,
    currentBaseName,
    currentDocument,
  ]);
  // AI-REMOVED 2026-12-10:
  // Reason: 未知设备和建造用量共用其他基地文档，订阅变更获取最新内存态。
  // Trigger: Issue #48 需要布局切换和其他基地变化后刷新计数。
  // Evidence: readLatestBaseDocuments 和 subscribeBaseDocuments 已支持 Editor 最新内存文档。
  // Replacement: relatedBaseIds 与 relatedDocuments。
  // Risk: Low
  // Human Review: Required
  // Original code:
  // const [siblingUnknownEntityProblems, setSiblingUnknownEntityProblems] = useState<
  //   readonly RegionalUnknownEntityProblem[]
  // >([]);
  // useEffect(() => {
  //   if (
  //     !multiBaseEnabled
  //     || activeDocumentBaseId === null
  //     || currentBase === null
  //     || editor === null
  //   ) {
  //     setSiblingUnknownEntityProblems([]);
  //     return;
  //   }
  //
  //   const siblingBases = appHost.workspace.registry.baseDefinitions.filter((definition) =>
  //     definition.tag === currentBase.tag
  //     && definition.id !== activeDocumentBaseId
  //   );
  //   if (siblingBases.length === 0) {
  //     setSiblingUnknownEntityProblems([]);
  //     return;
  //   }
  //
  //   let cancelled = false;
  //   void editor.queries.readLatestBaseDocuments(
  //     siblingBases.map((definition) => definition.id),
  //   ).then((documents) => {
  //     if (cancelled) return;
  //     const problems = siblingBases.flatMap((definition, index) => {
  //       const document = documents[index];
  //       if (document === undefined) return [];
  //       return collectUnknownWorldEntityDefinitionIssues({
  //         document,
  //         entityDefinitions: appHost.workspace.registry.entityDefinitions,
  //       })
  //         .filter((issue) => issue.origin === "document")
  //         .map((issue) => ({
  //           baseId: definition.id,
  //           baseName: definition.name,
  //           issue,
  //         }));
  //     });
  //     setSiblingUnknownEntityProblems(problems);
  //   }).catch(() => {
  //     if (!cancelled) setSiblingUnknownEntityProblems([]);
  //   });
  //
  //   return () => {
  //     cancelled = true;
  //   };
  // }, [
  //   appHost.workspace.registry.baseDefinitions,
  //   appHost.workspace.registry.entityDefinitions,
  //   activeDocumentBaseId,
  //   currentBase,
  //   editor,
  //   multiBaseEnabled,
  // ]);
  const registry = appHost.workspace.registry;
  const siblingBases = useMemo(() => {
    if (!multiBaseEnabled || activeDocumentBaseId === null || currentBase === null) return [];
    return registry.baseDefinitions.filter((definition) =>
      isRegionalMember(definition, currentBase) && definition.id !== activeDocumentBaseId
    );
  }, [activeDocumentBaseId, currentBase, multiBaseEnabled, registry.baseDefinitions]);

  const relatedBaseIds = useMemo(() => {
    if (!multiBaseEnabled || activeDocumentBaseId === null) return [];
    return [...new Set([
      ...resolveBaseFacilityScopeBaseIds(registry, activeDocumentBaseId),
      ...siblingBases.map((base) => base.id),
    ])];
  }, [activeDocumentBaseId, multiBaseEnabled, registry, siblingBases]);

  const [relatedSnapshot, setRelatedSnapshot] = useState<{
    readonly editor: typeof editor;
    readonly baseIds: readonly string[];
    readonly documents: readonly WorldDocument[];
  } | null>(null);
  useEffect(() => {
    if (editor === null || relatedBaseIds.length === 0) return;

    let requestId = 0;
    let disposed = false;
    const refresh = () => {
      const pendingRequestId = ++requestId;
      void editor.queries.readLatestBaseDocuments(relatedBaseIds).then((documents) => {
        if (!disposed && requestId === pendingRequestId) {
          setRelatedSnapshot({ editor, baseIds: relatedBaseIds, documents });
        }
      }).catch(() => {
        if (!disposed && requestId === pendingRequestId) {
          setRelatedSnapshot(null);
        }
      });
    };
    const relevantBaseIds = new Set(relatedBaseIds);
    const unsubscribe = editor.queries.subscribeBaseDocuments((changedBaseIds) => {
      if (changedBaseIds.some((id) => relevantBaseIds.has(id))) refresh();
    });
    refresh();
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [editor, relatedBaseIds]);

  const relatedDocuments = relatedSnapshot !== null
    && relatedSnapshot.editor === editor
    && relatedSnapshot.baseIds === relatedBaseIds
    ? relatedSnapshot.documents
    : undefined;
  const siblingUnknownEntityProblems = useMemo<readonly RegionalUnknownEntityProblem[]>(() => {
    if (relatedDocuments === undefined) return [];
    const basesById = new Map(siblingBases.map((base) => [base.id, base]));
    return relatedDocuments.flatMap((document) => {
      const base = basesById.get(document.baseId);
      if (base === undefined) return [];
      return collectUnknownWorldEntityDefinitionIssues({
        document,
        entityDefinitions: registry.entityDefinitions,
      })
        .filter((issue) => issue.origin === "document")
        .map((issue) => ({
          baseId: base.id,
          baseName: base.name,
          issue,
        }));
    });
  }, [registry.entityDefinitions, relatedDocuments, siblingBases]);

  const facilityUsage = useMemo(() => {
    if (currentDocument === null) return null;
    return collectBaseFacilityUsage({
      registry,
      document: currentDocument,
      relatedDocuments: relatedDocuments ?? [],
    });
  }, [currentDocument, registry, relatedDocuments]);

  const resolveMapName = useCallback((map: { readonly id: string; readonly name: string }) => {
    const key = `deviceStats.map.${map.id}`;
    const translated = t(key);
    return translated === key ? map.name : translated;
  }, [t]);
  const facilityLimitProblems = useMemo<BasePanelDiagnosticProblem[]>(() => {
    if (facilityUsage === null) return [];
    const baseNames = new Map(registry.baseDefinitions.map((base) => {
      const key = `baseProblems.baseName.${base.id}`;
      const translated = t(key);
      return [base.id, translated === key ? base.name : translated];
    }));
    const baseListFormatter = new Intl.ListFormat(locale);
    return collectBaseFacilityLimitViolations(facilityUsage).map((violation) => {
      const { code, scope, scopeId, scopeName, count, limit, excess, contributingBaseIds, definitionId } = violation;
      const name = definitionId === undefined
        ? t(code === "facility-device-count-limit" ? "deviceStats.totalDevices" : "deviceStats.pressure")
        : resolveDeviceName(definitionId);
      let scopeLabel: string | undefined;
      if (scope === "map" && facilityUsage.maps.length > 1 && scopeId !== undefined && scopeName !== undefined) {
        scopeLabel = resolveMapName({ id: scopeId, name: scopeName });
      }
      if (scope === "area" && facilityUsage.areas.length > 1) {
        scopeLabel = scopeName;
      }
      const location = scopeLabel;
      const label = location === undefined
        ? name
        : t("deviceStats.scopedLabel").replace("{name}", () => location).replace("{label}", () => name);
      const baseList = contributingBaseIds.map((id) => baseNames.get(id) ?? id);
      const message = t("baseProblems.facilityLimit")
        .replace("{label}", () => label)
        .replace("{count}", String(count))
        .replace("{limit}", String(limit))
        .replace("{excess}", String(excess))
        .replace("{bases}", () => baseListFormatter.format(baseList));
      return { code, message, tooltip: message, severity: "error", definitionId };
    });
  }, [facilityUsage, locale, registry.baseDefinitions, resolveDeviceName, resolveMapName, t]);

  const facilityMaps = facilityUsage?.maps ?? [];
  const deviceStatMaps = facilityMaps.length > 0
    ? facilityMaps
    : [{
      id: currentBaseId,
      name: currentBaseName,
      deviceCount: 0,
      deviceCountLimit: null,
      pressure: 0,
      pressureLimit: null,
    }];
  const unlimited = t("deviceStats.unlimited");

  const invalidDocumentEntityIds = JSON.stringify(
    editor?.state.collections[EntityCollectionType.invalidPlacement]
      .filter((id) => currentDocument?.entities[id] !== undefined) ?? [],
  );
  const defaultPortPriorities = appHost.portPriorityDefaults.getAll();
  const baseProblems = useMemo<BasePanelDiagnosticProblem[]>(() => {
    if (currentDocument === null || editor === null) return [];

    const invalidIds: string[] = JSON.parse(invalidDocumentEntityIds);
    const unknownProblems: BasePanelDiagnosticProblem[] = [
      ...currentUnknownEntityProblems,
      ...siblingUnknownEntityProblems,
    ].map((problem) => {
      const prefix = problem.baseId === currentDocument.baseId
        ? ""
        : `${problem.baseName}：`;
      const message = `${prefix}存在无法识别的设备「${problem.issue.entityId}」，仿真时将忽略`;
      const relatedLinkText = problem.issue.relatedSlotLinkCount === 0
        ? "没有关联链接"
        : `关联的 ${problem.issue.relatedSlotLinkCount} 条链接也会在仿真时忽略`;
      const handlingText = problem.baseId === currentDocument.baseId
        ? "可在此处确认删除这条失效数据。"
        : `请先切换至「${problem.baseName}」处理。`;
      return {
        message,
        severity: "error",
        tooltip: `设备定义「${problem.issue.definitionId}」不存在；位置 (${problem.issue.position.x}, ${problem.issue.position.y})；${relatedLinkText}。${handlingText}`,
        unknownEntity: {
          baseId: problem.baseId,
          entityId: problem.issue.entityId,
        },
      };
    });

    const maxPipe = currentBase !== null
      ? resolveBaseMaxPipeLogistics(currentBase.tags)
      : null;

    return collectMergedBaseProblems({
      document: currentDocument,
      registry: appHost.workspace.registry,
      multiBaseEnabled,
      runtimeInfiniteStorageEntityIds,
      unknownEntityProblems: unknownProblems,
      invalidPlacementEntityIds: invalidIds,
      defaultPortPriorities,
      pipeLogisticsDeviceCount,
      facilityLimitProblems,
      maxPipeLogisticsDevices: maxPipe,
      resolveDeviceName,
    });
    // AI-REMOVED 2026-12-07:
    // Reason: 原内联组装未接入官方蓝图兼容性分析，且端口优先级缺失 entityId。
    // Trigger: ST3-RQ-019 基地问题面板接入兼容性告警与去重。
    // Evidence: collectMergedBaseProblems 统一合并已知配置问题、端口优先级（带 entityId）与兼容性问题并去重。
    // Replacement: 上方 collectMergedBaseProblems 调用
    // Risk: Low
    // Human Review: Required
    //
    // Original code:
    // const problems: BaseProblem[] = [];
    // if (currentDocument === null || editor === null) return problems;
    //
    // const entities = Object.values(currentDocument.entities);
    // const invalidIds: string[] = JSON.parse(invalidDocumentEntityIds);
    //
    // for (const problem of [
    //   ...currentUnknownEntityProblems,
    //   ...siblingUnknownEntityProblems,
    // ]) {
    //   const prefix = problem.baseId === currentDocument.baseId
    //     ? ""
    //     : `${problem.baseName}：`;
    //   const message = `${prefix}存在无法识别的设备「${problem.issue.entityId}」，仿真时将忽略`;
    //   const relatedLinkText = problem.issue.relatedSlotLinkCount === 0
    //     ? "没有关联链接"
    //     : `关联的 ${problem.issue.relatedSlotLinkCount} 条链接也会在仿真时忽略`;
    //   const handlingText = problem.baseId === currentDocument.baseId
    //     ? "可在此处确认删除这条失效数据。"
    //     : `请先切换至「${problem.baseName}」处理。`;
    //   problems.push({
    //     message,
    //     severity: "error",
    //     tooltip: `设备定义「${problem.issue.definitionId}」不存在；位置 (${problem.issue.position.x}, ${problem.issue.position.y})；${relatedLinkText}。${handlingText}`,
    //     unknownEntity: {
    //       baseId: problem.baseId,
    //       entityId: problem.issue.entityId,
    //     },
    //   });
    // }
    //
    // // ① 无效放置
    // for (const entityId of invalidIds) {
    //   const entity = entities.find((e) => e.id === entityId);
    //   if (entity === undefined) continue;
    //   const deviceName = resolveDeviceName(entity.definitionId);
    //   const msg = `设备「${deviceName}」放置无效`;
    //   problems.push({ message: msg, severity: "error", tooltip: msg, entityId: entity.id });
    // }
    //
    // // ② 管道物流数超限
    // // AI-CORRECTION 2026-07-27: 此处统计管道物流设备，不包括管道节。
    // const maxPipe = currentBase !== null
    //   ? resolveBaseMaxPipeLogistics(currentBase.tags)
    //   : null;
    // if (maxPipe !== null && deviceStats.pipeLogisticsDevices > maxPipe) {
    //   const msg = `管道物流设备数 (${deviceStats.pipeLogisticsDevices}) 超过基地上限 (${maxPipe})`;
    //   problems.push({ message: msg, severity: "error", tooltip: msg });
    // }
    //
    // // ③ 端口优先级组
    // for (const entity of entities) {
    //   if (defaultPortPriorities.has(entity.id)) {
    //     problems.push({
    //       message: DEFAULT_PORT_PRIORITY_PROBLEM_TITLE,
    //       severity: "info",
    //       tooltip: DEFAULT_PORT_PRIORITY_PROBLEM_DESCRIPTION,
    //       entityId: entity.id,
    //     });
    //   }
    //   if (isCustomPortPriorityGroupsEnabled(entity.config)) {
    //     const deviceName = resolveDeviceName(entity.definitionId);
    //     const msg = `设备「${deviceName}」配置了端口优先级组`;
    //     problems.push({ message: msg, severity: "warning", tooltip: msg });
    //   }
    // }
    //
    // // ④ 作弊设备、无效无限资源与普通槽位无限配置
    // problems.push(...collectBaseConfigurationProblems({
    //   entities,
    //   entityDefinitions: appHost.workspace.registry.entityDefinitions,
    //   itemDefinitions: appHost.workspace.registry.itemDefinitions,
    //   slotLinks: currentDocument.slotLinks,
    //   multiBaseEnabled,
    //   runtimeInfiniteStorageEntityIds,
    //   registryQueries: appHost.workspace.registry.queries,
    // }));
    //
    // return problems;
  }, [
    appHost.workspace.registry,
    currentDocument,
    currentBase,
    currentUnknownEntityProblems,
    pipeLogisticsDeviceCount,
    facilityLimitProblems,
    defaultPortPriorities,
    editor,
    multiBaseEnabled,
    resolveDeviceName,
    runtimeInfiniteStorageEntityIds,
    siblingUnknownEntityProblems,
    invalidDocumentEntityIds,
  ]);

  const [activeProblemTooltip, setActiveProblemTooltip] = useState<number | null>(null);
  const [popoverRect, setPopoverRect] = useState<ProblemPopoverPosition | null>(null);
  const [pendingUnknownEntityDeleteId, setPendingUnknownEntityDeleteId] = useState<
    string | null
  >(null);
  const problemRowRefs = useRef<Map<number, HTMLElement>>(new Map());
  const problemPopoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (activeProblemTooltip !== null && baseProblems[activeProblemTooltip] === undefined) {
      setActiveProblemTooltip(null);
      setPopoverRect(null);
      setPendingUnknownEntityDeleteId(null);
    }
  }, [activeProblemTooltip, baseProblems]);

  const deleteUnknownEntity = useCallback((entityId: string) => {
    if (editor === null) return;
    const document = editor.document.getSnapshot();
    const entity = document.entities[entityId];
    if (
      entity === undefined
      || appHost.workspace.registry.entityDefinitions.some(
        (definition) => definition.id === entity.definitionId,
      )
    ) {
      setPendingUnknownEntityDeleteId(null);
      return;
    }

    const preservedSelection = [...editor.state.collections.selection]
      .filter((selectedEntityId) => selectedEntityId !== entityId);
    runInAction(() => {
      editor.actions.clearCollection(EntityCollectionType.selection);
      editor.actions.addToCollection({
        collectionType: EntityCollectionType.selection,
        entityId,
      });
      editor.actions.deleteCollection(EntityCollectionType.selection);
      for (const selectedEntityId of preservedSelection) {
        editor.actions.addToCollection({
          collectionType: EntityCollectionType.selection,
          entityId: selectedEntityId,
        });
      }
    });
    setPendingUnknownEntityDeleteId(null);
    setActiveProblemTooltip(null);
    setPopoverRect(null);
  }, [appHost.workspace.registry.entityDefinitions, editor]);

  // 点击外部关闭 popover
  const handleDocumentPointerDown = useCallback((e: PointerEvent) => {
    const target = e.target as Node | null;
    if (target === null) return;
    if (problemPopoverRef.current?.contains(target)) return;
    // 点击在触发按钮所在行上 → 不关闭
    if (activeProblemTooltip !== null) {
      const rowEl = problemRowRefs.current.get(activeProblemTooltip);
      if (rowEl?.contains(target)) return;
    }
    setPendingUnknownEntityDeleteId(null);
    setActiveProblemTooltip(null);
    setPopoverRect(null);
  }, [activeProblemTooltip]);

  useEffect(() => {
    if (activeProblemTooltip === null) return;
    document.addEventListener("pointerdown", handleDocumentPointerDown, true);
    return () => document.removeEventListener("pointerdown", handleDocumentPointerDown, true);
  }, [activeProblemTooltip, handleDocumentPointerDown]);

  // 主动轮询仿真文档级运行时数据（非 MobX 被动响应）
  const [totalPowerDemand, setTotalPowerDemand] = useState<number | null>(null);
  const [currentPowerGeneration, setCurrentPowerGeneration] = useState<number | null>(null);
  const [isPowerOutage, setIsPowerOutage] = useState<boolean>(false);
  const [baseBatteryJoules, setBaseBatteryJoules] = useState<number | null>(null);
  const [baseBatteryCapacity, setBaseBatteryCapacity] = useState<number | null>(null);

  useEffect(() => {
    if (!active) return;
    const tick = () => {
      const docStatus = appHost.workspace.simulation?.queries.getDocumentRuntimeStatus() ?? null;
      setTotalPowerDemand(docStatus?.totalPowerDemand ?? null);
      setCurrentPowerGeneration(docStatus?.currentPowerGeneration ?? null);
      setIsPowerOutage(docStatus?.isPowerOutage ?? false);
      // AI-REMOVED 2026-09-12:
      // Reason: 电池读数属于文档运行时投影，不再借用已退役的性能 statistics 状态。
      // Trigger: 用户确认从 SimulationState 移除 statistics。
      // Evidence: getDocumentRuntimeStatus 已统一返回双引擎的电池当前值与容量。
      // Replacement: 下方 docStatus.baseBatteryJoules / baseBatteryCapacity。
      // Risk: Low。
      // Human Review: Required
      //
      // Original code:
      // const stats = appHost.workspace.simulation?.state.statistics;
      // setBaseBatteryJoules(stats?.baseBatteryJoules ?? null);
      // setBaseBatteryCapacity(stats?.baseBatteryCapacity ?? null);
      setBaseBatteryJoules(docStatus?.baseBatteryJoules ?? null);
      setBaseBatteryCapacity(docStatus?.baseBatteryCapacity ?? null);
    };

    tick();
    const intervalId = window.setInterval(tick, BASE_PANEL_POWER_INTERVAL_MS);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [active, appHost]);

  const powerMode: "real" | "infinite" =
    currentDocument?.documentSettings?.powerMode === "real" ? "real" : "infinite";

  const handleTogglePowerMode = () => {
    if (editor === null) return;
    const nextMode: "real" | "infinite" = powerMode === "real" ? "infinite" : "real";
    // 写入 documentSettings（silent）→ simulation 自动监听到并同步到 worker
    editor.actions.writeDocumentSettings({ powerMode: nextMode });
  };

  // 手动覆盖总耗电
  const powerConsumptionOverride: number | undefined = (() => {
    const raw = currentDocument?.documentSettings?.powerConsumptionOverride;
    return typeof raw === "number" && Number.isFinite(raw) && raw >= 0 ? raw : undefined;
  })();
  const hasOverride = powerConsumptionOverride !== undefined;

  const handleOverrideCommit = (value: number) => {
    if (editor === null) return;
    editor.actions.writeDocumentSettings({ powerConsumptionOverride: Math.max(0, value) });
  };

  const handleClearOverride = () => {
    if (editor === null) return;
    editor.actions.writeDocumentSettings({ powerConsumptionOverride: undefined });
  };

  // 电力横条数据
  const demandDisplay = totalPowerDemand !== null ? `${totalPowerDemand} kW` : "-- kW";
  const isInfinite = powerMode === "infinite";
  const generationDisplay = isInfinite
    ? "∞"
    : currentPowerGeneration !== null
      ? `${currentPowerGeneration} kW`
      : "-- kW";

  // 电池剩余百分比
  let percentageText = "--%";
  if (baseBatteryJoules !== null && baseBatteryCapacity !== null && baseBatteryCapacity > 0) {
    const rawPct = (baseBatteryJoules / baseBatteryCapacity) * 100;
    // 99.5~99.9 强制显示 99%，防止四舍五入虚标 100%
    // AI-CORRECTION 2026-06-12: 阈值从 >=99.5→99 调整为 >=99.995→99.99，显示从整数改为2位小数
    const pct = (rawPct >= 99.995 && rawPct < 100) ? 99.99 : Math.min(100, rawPct);
    percentageText = `${pct.toFixed(2)}%`;
  }

  // 停电时文字变红
  const powerRowClassName = isPowerOutage && !isInfinite
    ? cm(styles, "power-bar-label", "power-bar-outage")
    : cm(styles, "power-bar-label");
  const activeBaseProblem = activeProblemTooltip === null
    ? null
    : (baseProblems[activeProblemTooltip] ?? null);
  const activeProblemEntityId = activeBaseProblem?.entityId;
  const mainCanvas = appHost.mainCanvas;
  const problemFocusHighlight = active && activeProblemEntityId !== undefined
    ? mainCanvas.problemFocusHighlight
    : null;
  useLayoutEffect(() => {
    const popup = problemPopoverRef.current;
    const row = activeProblemTooltip === null ? undefined : problemRowRefs.current.get(activeProblemTooltip);
    if (popup === null || row === undefined || problemFocusHighlight === null
      || problemFocusHighlight.entityId !== activeProblemEntityId) return;
    const { clientRect, center, gridCellPixelSize, displayRotation } = mainCanvas.view.state;
    if (clientRect.width === 0 || clientRect.height === 0) return;
    const target = resolveViewportRectFromWorldGridRect({
      gridRect: problemFocusHighlight.bounds,
      viewportBounds: clientRect,
      viewportCenter: center,
      gridCellPixelSize,
      displayRotation,
    });
    if (target === null) return;

    const placement = resolveProblemPopoverAvoidance(popup.getBoundingClientRect(), row.getBoundingClientRect(), target);
    if (placement !== null) setPopoverRect(placement);
  }, [activeProblemEntityId, activeProblemTooltip, mainCanvas, problemFocusHighlight]);
  const activeUnknownEntity = activeBaseProblem?.unknownEntity ?? null;
  const activeUnknownEntityId = activeUnknownEntity?.entityId ?? null;

  return (
    <div className={cm(styles, "stack")}>
      <article className={cm(styles, "inspector-card")}>
        <div className={cm(styles, "card-header")}>
          <h3>{t("rightDock.base")}</h3>
          {draft && <span className={cm(styles, "regional-resources-region")}>
            {currentBaseId === WULING_DRAFT_ID ? t("workbench.base.wuling") : t("workbench.base.valley4")}
          </span>}
        </div>
        <button
          className={cm(styles, "base-current-button")}
          data-ui-button-id="base-current-select"
          disabled={editor === null}
          onClick={() => {
            appHost.internalActions.openDialog("base-select");
          }}
          type="button"
        >
          <span className={cm(styles, "base-current-button-label")} title={currentBaseName}>{currentBaseName}</span>
          <span className={cm(styles, "base-current-button-icon")}>
            <WorkbenchIcon kind="edit" />
          </span>
        </button>
        {/* AI-REMOVED 2026-12-06:
         * Reason: 基地面板开关成为正式入口。
         * Trigger: 用户要求恒定解锁此开关。
         * Evidence: 地图资格和运行状态已在开关本身校验。
         * Replacement: 下方直接显示基地面板开关。
         * Risk: Low
         * Human Review: Required
         * Original code:
         * {regionalSimulationUiState.experimentalEnabled && (
         * )}
         */}
        <div className={cm(styles, "base-regional-switch")}>
          <label className={cm(styles, "base-regional-switch-control")}>
            <input
              checked={multiBaseEnabled}
              disabled={
                !regionalMultiBaseSupported
                // AI-REMOVED 2026-09-25:
                // Reason: Dense 单基地合图可用，开关不再受同地区基地数量限制。
                // Trigger: 草稿箱单基地启动。
                // Evidence: Dense regional document 仅要求至少一份基地文档。
                // Replacement: !regionalMultiBaseSupported 与运行态门禁。
                // Risk: Low
                // Human Review: Required
                // Original code:
                // || regionalSimulationUiState.siblingBaseCount < 1
                || appHost.workspace.simulation?.state.runningState !== "stop"
              }
              onChange={(event) => {
                const simulation = appHost.workspace.simulation;
                if (simulation === null || !regionalMultiBaseSupported) return;

                const enabled = event.target.checked;
                if (
                  enabled
                  && (
                    appHost.internalState.workbench.dialogState.timeline.visible
                    || simulation.state.timeline.enabled
                  )
                ) {
                  simulation.actions.disableTimeline();
                }

                // AI-REMOVED 2026-08-19:
                // Reason: 多基地选择属于可同步的地区设置资产，SimulationMode 仅保存实验开关过滤后的当前有效模式。
                // Trigger: 用户要求“同时运行所有基地”具备记忆并跨设备同步，同时关闭实验开关不得丢失选择。
                // Evidence: RegionalSettingsController.multiBaseEnabled 已是持久化与同步的唯一事实来源。
                // Replacement: appHost.regionalSettings.setMultiBaseEnabled(enabled)。
                // Risk: Low
                // Human Review: Required
                //
                // Original code:
                // simulation.actions.setRegionalMultiBaseEnabled(enabled);
                appHost.regionalSettings.setMultiBaseEnabled(enabled);
                // AI-REMOVED 2026-08-19:
                // Reason: checkbox 状态直接观察 SimulationState.simulationMode，不再同步 App 副本。
                // Trigger: SimulationMode 单一事实源改造。
                // Evidence: Action 会在非 stop 状态拒绝切换，直接读取 state 可避免 UI 错误显示已切换。
                // Replacement: simulation.actions.setRegionalMultiBaseEnabled(enabled)。
                // Risk: Low
                // Human Review: Required
                //
                // Original code:
                // runInAction(() => {
                //   regionalSimulationUiState.allBasesEnabled = enabled;
                // });
                // AI-CORRECTION 2026-08-19: 当前 checkbox 读取 RegionalSettingsController，SimulationMode 由 main.tsx 的实验门控 reaction 派生。
                // AI-CORRECTION 2026-08-20: 当前控件使用 switch 语义与外观，状态仍读取 RegionalSettingsController。
                // AI-CORRECTION 2026-09-20: 当前 switch 读取 AppSettings；SimulationMode 只在 Simulation.start 时固化。
                if (enabled) {
                  setRegionalHelpTutorialVisible(true);
                }
              }}
              role="switch"
              type="checkbox"
            />
            <span className={cm(styles, "base-regional-switch-track")} aria-hidden="true">
              <span className={cm(styles, "base-regional-switch-thumb")} />
            </span>
            <span className={cm(styles, "base-regional-switch-label")}>
              {t("basePanel.runAllBases")}
            </span>
          </label>
          {/* AI-REMOVED 2026-12-06:
           * Reason: 撤回本次改动中超出用户确认范围的机制。
           * Trigger: 用户确认局部回滚。
           * Evidence: 帮助恢复共享静态路径，组件无需随语言重挂载。
           * Replacement: REGIONAL_MULTI_BASE_HELP_PATH。
           * Risk: Low
           * Human Review: Required
           * Original code:
           *   key={appHost.state.settings.locale}
           *   path={REGIONAL_MULTI_BASE_HELP_PATHS[appHost.state.settings.locale]}
           */}
          <RegionalMultiBaseHelp
            compactLayout={appHost.state.screenProfile.deviceClass === "mobile"}
            unavailable={!regionalMultiBaseSupported}
            onCloseTutorial={() => setRegionalHelpTutorialVisible(false)}
            t={t}
            tutorialVisible={regionalHelpTutorialVisible}
          />
        </div>
      </article>
      {(!draft || currentBaseId === WULING_DRAFT_ID) && (
        <RegionalResourcesCard
          appHost={appHost}
          regionTag={draft ? "草稿箱" : currentBase?.tag ?? currentBaseName}
        />
      )}
      <article className={cm(styles, "inspector-card")}>
        <div className={cm(styles, "card-header")}>
          <h3>{t("rightDock.power")}</h3>
        </div>
        <div className={cm(styles, "power-bar-shell")}>
          <div className={powerRowClassName}>
            <span className={cm(styles, "power-bar-values")}>
              {demandDisplay}
              <span className={cm(styles, "power-bar-separator")}>/</span>
              {generationDisplay}
            </span>
            <span className={cm(styles, "power-bar-percent")}>{percentageText}</span>
          </div>
        </div>
        <label className={cm(styles, "power-infinite-switch")}>
          <span className={cm(styles, "power-infinite-switch-label")}>
            {t("workbench.power.infiniteSwitch")}
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={isInfinite}
            className={cm(styles, isInfinite ? "power-switch-on" : "power-switch-off")}
            onClick={handleTogglePowerMode}
          >
            <span className={cm(styles, "power-switch-thumb")} />
          </button>
        </label>
        {!isInfinite ? (
          <div className={cm(panelStyles, "power-override-row")}>
            <label className={cm(panelStyles, "power-override-label")}>
              {t("workbench.power.covered")}
            </label>
            <div className={cm(panelStyles, "power-override-controls")}>
              <NumberInput
                className={cm(panelStyles, "power-override-input")}
                min={0}
                placeholder={t("workbench.powerValue.covered")}
                value={hasOverride ? powerConsumptionOverride : ""}
                onCommit={handleOverrideCommit}
              />
              {hasOverride ? (
                <button
                  aria-label={t("workbench.power.clearOverride")}
                  className={cm(panelStyles, "power-override-clear")}
                  type="button"
                  onClick={handleClearOverride}
                >
                  <LucideTrash2 aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </div>
        ) : null}
      </article>
      <article className={cm(styles, "inspector-card")}>
        <div className={cm(styles, "card-header warehouse-stats-card-header")}>
          <h3>{t("warehouseStats.title")}</h3>
          <button
            className={cm(styles, "warehouse-stats-more-button")}
            // AI-REMOVED 2026-12-06:
            // Reason: 未运行仿真时也允许打开仓库统计详情弹窗，提前置顶或取消置顶物品。
            // Trigger: Issue #50 放开未仿真打开详情弹窗。
            // Evidence: WarehouseStatsDialog 在 stats === null 时以 all-items 全物品底表渲染。
            // Replacement: 移除 disabled 限制。
            // Risk: Low
            // Human Review: Required
            //
            // Original code:
            // disabled={warehouseStats === null}
            onClick={() => appHost.internalActions.openDialog("warehouse-stats")}
            type="button"
          >
            {t("warehouseStats.more")}
          </button>
        </div>
        {/* AI-REMOVED 2026-12-06:
         * Reason: 未运行仿真时若有已置顶物品，紧凑面板也需直接显示这些置顶物品。
         * Trigger: 用户补充需求：未运行仿真时左侧紧凑仓库统计面板也显示已置顶物品。
         * Evidence: recorded-and-pinned 模式会在 stats === null 时输出 pinnedItemIds 对应条目。
         * Replacement: 仅在 warehouseStats === null && compactWarehouseEntries.length === 0 时显示提示占位。
         * Risk: Low
         * Human Review: Required
         *
         * Original code:
         * {warehouseStats === null ? (
         *   <div className={cm(styles, "warehouse-stats-placeholder")}>{t("warehouseStats.runToView")}</div>
         * ) : (
         *   <WarehouseStatsView
         *     appHost={appHost}
         *     entries={compactWarehouseEntries}
         *     mode="compact"
         *     onTogglePinned={pinnedItems.togglePinned}
         *     pinnedItemIds={pinnedItems.pinnedItemIds}
         *   />
         * )}
         */}
        {warehouseStats === null && compactWarehouseEntries.length === 0 ? (
          <div className={cm(styles, "warehouse-stats-placeholder")}>{t("warehouseStats.runToView")}</div>
        ) : (
          <WarehouseStatsView
            appHost={appHost}
            entries={compactWarehouseEntries}
            mode="compact"
            onTogglePinned={pinnedItems.togglePinned}
            pinnedItemIds={pinnedItems.pinnedItemIds}
          />
        )}
      </article>
      <article className={cm(styles, "inspector-card")}>
        <div className={cm(styles, "card-header")}>
          <h3>{t("deviceStats.title")}</h3>
        </div>
        {deviceStatMaps.map((map) => (
          <div key={map.id} data-device-stat-map={map.id}>
            {deviceStatMaps.length > 1 && (
              <div className={cm(styles, "device-stats-row")}>{resolveMapName(map)}</div>
            )}
            <div className={cm(styles, "device-stats-row")} data-device-stat="deviceCount">
              <span>{t("deviceStats.totalDevices")}</span>
              <span>{map.deviceCount} / {map.deviceCountLimit ?? unlimited}</span>
            </div>
            <div className={cm(styles, "device-stats-row")} data-device-stat="pressure">
              <span>{t("deviceStats.pressure")}</span>
              <span>{map.pressure} / {map.pressureLimit ?? unlimited}</span>
            </div>
          </div>
        ))}
        <div className={cm(styles, "device-stats-row")} data-device-stat="pipeLogisticsCount">
          <span>{t("deviceStats.pipeLogisticsDevices")}</span>
          <span>{pipeLogisticsDeviceCount}</span>
        </div>
      </article>
      <article className={cm(styles, "inspector-card")}>
        <div className={cm(styles, "card-header")}>
          <h3>{t("baseProblems.title")}</h3>
        </div>
        <div className={cm(panelStyles, "base-problem-list")} role="list">
          {baseProblems.length > 0 ? (
            baseProblems.map((problem, index) => (
              <div
                className={cm(panelStyles, "base-problem-row")}
                data-problem-code={problem.code}
                data-problem-definition-id={problem.definitionId}
                data-problem-entity-id={problem.entityId}
                data-problem-severity={problem.severity}
                key={index}
                ref={(el) => {
                  if (el !== null) {
                    problemRowRefs.current.set(index, el);
                  } else {
                    problemRowRefs.current.delete(index);
                  }
                }}
                role="listitem"
              >
                <button
                  className={cm(panelStyles, "base-problem-button")}
                  onClick={(e) => {
                    e.stopPropagation();
                    const problem = baseProblems[index];
                    if (problem === undefined) return;
                    setPendingUnknownEntityDeleteId(null);
                    // 若关联了设备，聚焦到该设备
                    if (problem.entityId !== undefined && editor !== null) {
                      appHost.mainCanvas.focusOnProblemEntity(problem.entityId);
                    }
                    if (activeProblemTooltip === index) {
                      setActiveProblemTooltip(null);
                      setPopoverRect(null);
                    } else {
                      const rect = e.currentTarget.getBoundingClientRect();
                      const margin = PROBLEM_POPOVER_MARGIN;
                      const estimatedWidth = 300;
                      const estimatedMaxHeight = 180;
                      const left = Math.max(
                        margin,
                        Math.min(rect.right + PROBLEM_POPOVER_GAP, window.innerWidth - estimatedWidth - margin),
                      );
                      const top = Math.max(
                        margin,
                        Math.min(rect.top, window.innerHeight - estimatedMaxHeight - margin),
                      );
                      setPopoverRect({
                        top,
                        left,
                      });
                      setActiveProblemTooltip(index);
                    }
                  }}
                  type="button"
                >
                  {problem.message}
                </button>
              </div>
            ))
          ) : (
            <div className={cm(panelStyles, "base-problem-empty")}>{t("baseProblems.empty")}</div>
          )}
        </div>
        {activeProblemTooltip !== null && popoverRect !== null
          ? createPortal(
            <div
              className={cm(panelStyles, "base-problem-popover")}
              ref={problemPopoverRef}
              style={{
                position: "fixed",
                top: `${popoverRect.top}px`,
                left: `${popoverRect.left}px`,
                maxHeight: popoverRect.maxHeight,
              }}
            >
              <div className={cm(panelStyles, "base-problem-popover-text")}>
                {activeBaseProblem?.tooltip}
              </div>
              {activeUnknownEntity?.baseId === currentDocument?.baseId ? (
                <button
                  className={cm(
                    panelStyles,
                    pendingUnknownEntityDeleteId === activeUnknownEntityId
                      ? "base-problem-delete-button is-confirm"
                      : "base-problem-delete-button",
                  )}
                  onClick={() => {
                    const entityId = activeUnknownEntityId;
                    if (entityId === null) return;
                    if (pendingUnknownEntityDeleteId !== entityId) {
                      setPendingUnknownEntityDeleteId(entityId);
                      return;
                    }
                    deleteUnknownEntity(entityId);
                  }}
                  type="button"
                >
                  <LucideTrash2 aria-hidden="true" />
                  {pendingUnknownEntityDeleteId === activeUnknownEntityId
                    ? "确认删除失效数据"
                    : "从基地中删除"}
                </button>
              ) : null}
            </div>,
            document.body,
          )
          : null}
      </article>
    </div>
  );
});

function RegionalMultiBaseHelp({
  compactLayout,
  // AI-REMOVED 2026-12-06:
  // Reason: 撤回本次改动中超出用户确认范围的机制。
  // Trigger: 用户确认局部回滚。
  // Evidence: 组件不再接收按语言切换的帮助资源。
  // Replacement: REGIONAL_MULTI_BASE_HELP_PATH。
  // Risk: Low
  // Human Review: Required
  // Original code:
  // path,
  unavailable,
  onCloseTutorial,
  t,
  tutorialVisible,
}: {
  compactLayout: boolean;
  // AI-REMOVED 2026-12-06:
  // Reason: 撤回本次改动中超出用户确认范围的机制。
  // Trigger: 用户确认局部回滚。
  // Evidence: 组件不再接收按语言切换的帮助资源。
  // Replacement: REGIONAL_MULTI_BASE_HELP_PATH。
  // Risk: Low
  // Human Review: Required
  // Original code:
  // path: string;
  unavailable: boolean;
  onCloseTutorial: () => void;
  t: AppHost["actions"]["translate"];
  tutorialVisible: boolean;
}) {
  const tooltipId = useId();
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);
  const [tooltipVisible, setTooltipVisible] = useState(false);
  const [tooltipHtml, setTooltipHtml] = useState<string | null>(null);
  const [tooltipLoadFailed, setTooltipLoadFailed] = useState(false);
  const [tooltipPosition, setTooltipPosition] = useState<{
    left: number;
    maxHeight: number;
    top?: number;
    bottom?: number;
  } | null>(null);
  const title = t("basePanel.runAllBasesHelp");

  useEffect(() => {
    if (unavailable || !tooltipVisible || tooltipHtml !== null || tooltipLoadFailed) return;

    let cancelled = false;
    void fetchHelpMarkdownHtml(REGIONAL_MULTI_BASE_HELP_PATH, {
      stripLeadingH1: true,
    }).then((html) => {
      if (!cancelled) {
        setTooltipHtml(html);
      }
    }).catch(() => {
      if (!cancelled) {
        setTooltipLoadFailed(true);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [unavailable, tooltipHtml, tooltipLoadFailed, tooltipVisible]);

  useEffect(() => {
    if (!tooltipVisible) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (
        target === null
        || buttonRef.current?.contains(target)
        || tooltipRef.current?.contains(target)
      ) {
        return;
      }
      setTooltipVisible(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopImmediatePropagation();
        setTooltipVisible(false);
      }
    };
    const handleViewportChange = (event: Event) => {
      if (event.type === "scroll" && event.target instanceof Node && tooltipRef.current?.contains(event.target)) {
        return;
      }
      setTooltipVisible(false);
    };

    document.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("keydown", handleKeyDown, true);
    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("scroll", handleViewportChange, true);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("keydown", handleKeyDown, true);
      window.removeEventListener("resize", handleViewportChange);
      window.removeEventListener("scroll", handleViewportChange, true);
    };
  }, [tooltipVisible]);

  const handleToggleTooltip = () => {
    if (tooltipVisible) {
      setTooltipVisible(false);
      return;
    }

    const rect = buttonRef.current?.getBoundingClientRect();
    if (rect === undefined) return;

    const horizontalPadding = 8;
    const popoverWidth = Math.min(360, window.innerWidth - horizontalPadding * 2);
    const left = Math.max(
      horizontalPadding,
      Math.min(
        rect.right - popoverWidth,
        window.innerWidth - popoverWidth - horizontalPadding,
      ),
    );
    const gap = 8;
    const spaceAbove = Math.max(0, rect.top - gap - horizontalPadding);
    const spaceBelow = Math.max(0, window.innerHeight - rect.bottom - gap - horizontalPadding);
    setTooltipPosition(spaceBelow >= spaceAbove
      ? { left, maxHeight: spaceBelow, top: rect.bottom + gap }
      : { left, maxHeight: spaceAbove, bottom: window.innerHeight - rect.top + gap });
    setTooltipVisible(true);
  };

  return (
    <>
      <button
        aria-controls={tooltipVisible ? tooltipId : undefined}
        aria-expanded={tooltipVisible}
        aria-label={title}
        className={cm(panelStyles, "base-regional-help-button")}
        onClick={handleToggleTooltip}
        ref={buttonRef}
        title={title}
        type="button"
      >
        <WorkbenchIcon kind="help" />
      </button>
      {tooltipVisible && tooltipPosition !== null
        ? createPortal(
          <div
            className={cm(panelStyles, "base-regional-help-tooltip")}
            id={tooltipId}
            ref={tooltipRef}
            role="tooltip"
            style={{
              position: "fixed",
              ...tooltipPosition,
            }}
          >
            {unavailable ? (
              <p>{t("basePanel.runAllBasesUnavailable")}</p>
            ) : tooltipLoadFailed ? (
              <p>{t("basePanel.runAllBasesHelpLoadFailed")}</p>
            ) : tooltipHtml === null ? (
              <p>{t("basePanel.runAllBasesHelpLoading")}</p>
            ) : (
              <div
                className={cm(panelStyles, "base-regional-help-markdown")}
                dangerouslySetInnerHTML={{ __html: tooltipHtml }}
              />
            )}
          </div>,
          document.body,
        )
        : null}
      <MarkdownTutorialOverlay
        compactLayout={compactLayout}
        dialogKey="regional-multi-base-guide"
        dismissHint="(点击任意位置关闭)"
        notice="请注意"
        onClose={onCloseTutorial}
        path={REGIONAL_MULTI_BASE_HELP_PATH}
        title={title}
        visible={tutorialVisible}
      />
    </>
  );
}
