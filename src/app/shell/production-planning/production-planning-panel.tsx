// AI-REMOVED 2026-10-03: Reason: 树表行样式已提取。Trigger: 共用树表。Evidence: 本文件不再使用 CSSProperties。
// Replacement: production-planning-tree-table.tsx。Risk: Low。Human Review: Required
// Original code: import type { CSSProperties } from "react";
import { createProductionPlanningSummaryNode, mergeProductionPlanningSummaryNodes } from "./production-planning-ledger";
import { ProductionPlanningTreeTableView } from "./production-planning-tree-table";
import { ProductionPlanningUnsupportedNotice } from "./production-planning-unsupported-notice";
import { resolveProductionPlanningEdaBlockReason } from "./production-planning-eda-block";
import { RecipeChoiceControls } from "./recipe-choice-controls";
import { createBlueprintPlannerPlan } from "./blueprint-planner-adapter";
import { formatPlannerCycleIssue } from "@/shared/planner-cycle";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type PointerEvent, type ReactNode } from "react";
import { runInAction } from "mobx";
import { observer, useLocalObservable } from "mobx-react-lite";
import LucideBox from "~icons/lucide/box";
import LucideBoxes from "~icons/lucide/boxes";
import LucideSprout from "~icons/lucide/sprout";
import LucideArrowLeft from "~icons/lucide/arrow-left";
import LucideCalculator from "~icons/lucide/calculator";
import LucideChevronDown from "~icons/lucide/chevron-down";
import LucideChevronRight from "~icons/lucide/chevron-right";
import LucideFactory from "~icons/lucide/factory";
import LucideInfinity from "~icons/lucide/infinity";
import LucideListTree from "~icons/lucide/list-tree";
import LucidePackagePlus from "~icons/lucide/package-plus";
import LucidePlus from "~icons/lucide/plus";
import LucideTarget from "~icons/lucide/target";
import LucideRepeat from "~icons/lucide/repeat";
import LucideTrash2 from "~icons/lucide/trash-2";
import LucideWorkflow from "~icons/lucide/workflow";
import LucideGitBranch from "~icons/lucide/git-branch";

import type { AppHost } from "@/app/host/app-host";
import { readOrangeCloudAccount } from "@/shared/storage/orange-cloud-account";
import type { PlannerFlowViewportState } from "@/shared/storage/planner-storage";
import type { RecipeDefinition } from "@/domain/registry/types/recipe-definition";
import type {
  ModuleBalancingCustomModule,
  ModuleBalancingRecommendedModule,
} from "@/app/toolbox-types";
import { readRecommendedModuleLibrary } from "@/app/shell/module-balancing";
import {
  isItemAvailableByActivity,
  isRecipeAvailableByActivity,
  resolveEffectiveActivityIds,
} from "@/shared/registry/activity-availability";
import {
  BELT_TRANSPORT_DURATION_SECONDS,
  PIPE_TRANSPORT_DURATION_SECONDS,
} from "@/domain/registry";
import {
  LOGISTICS_KIND,
  type LogisticsKind,
} from "@/domain/shared/logistics";
import {
  buildProductionPlanningIndex,
  computeItemDefaultPerMinute,
  computeProductionPlan,
  createProductionPlanningId,
  formatProductionDeviceCount,
  formatProductionFlow,
  isWaterPurifierNodeRecipe,
  resolveProductionPlanningEntityIconSrc,
  resolveProductionPlanningModuleIconSrcs,
  // AI-REMOVED 2026-10-03: Reason: 配方控件已提取。Trigger: 共用树表。Evidence: 无其他有效引用。
  // Replacement: recipe-choice-controls.tsx。Risk: Low。Human Review: Required
  // Original code: resolveProductionPlanningCandidateName,
  resolveProductionPlanningItemIconSrc,
  resolveProductionPlanningItemName,
  resolveProductionPlanningRecipeName,
  type ProductionPlanningByproductPolicy,
  type ProductionPlanningDeviceMinimumConsumptionMode,
  type ProductionPlanningDisplayMode,
  type ProductionPlanningIndex,
  type ProductionPlanningItemNode,
  type ProductionPlanningPort,
  type ProductionPlanningRecipeNode,
  type ProductionPlanningResult,
  type ProductionPlanningSewagePolicy,
  type ProductionPlanningSourceConfig,
  type ProductionPlanningWaterPurifierPolicy,
  type ProductionPlanningViewMode,
} from "@/app/shell/production-planning/production-planning-model";
import {
  createProductionPlanningRecipeCandidateId,
  normalizeProductionPlanningCandidateChoiceId,
  // AI-REMOVED 2026-10-03: Reason: 类型随配方控件提取。Trigger: 共用配方选择。
  // Evidence: 无剩余有效引用。Replacement: recipe-choice-controls.tsx。Risk: Low。Human Review: Required
  // Original code: type ProductionPlanningCandidate,
} from "./production-planning-candidate";
import { ProductionFlowGraph } from "@/app/shell/production-planning/flow";
import {
  buildProductionPlanningDeviceMinimumConsumptionRecipeId,
  isProductionPlanningDeviceMinimumConsumptionRecipeId,
  resolveProductionPlanningDeviceMinimumConsumptionHostRecipeId,
  resolveProductionPlanningRecipeInputPorts,
} from "@/app/shell/production-planning/production-planning-ledger";
import { ProcessGraphView } from "@/app/shell/production-planning/process";
import { createProductionPlanningModule } from "./production-planning-module";
import { ProductionPlanningInputStore } from "./production-planning-state";
import { hookPlannerIndexedDbPersistence } from "./production-planning-persist";
import { reconcileProductionPlanningRecipeChoices } from "./production-planning-preferences";
import styles from "@/app/shell/app-shell.module.scss";
import { cm } from "@/app/shell/shared/css-module-class";
import { CompositeItemIcon } from "@/app/shell/shared";
import { NumberInput } from "@/app/shell/shared/number-input";
import { RecipeDisplay } from "@/app/shell/shared/recipe-display";
import { createEntityIconAssetUrl, createPublicAssetUrl } from "@/shared/browser/public-asset-url";
import { createLogger } from "@/shared/logging/logger";
import { WATER_PURIFIER_BYPRODUCT_RECIPE_ID } from "@/shared/water-purifier-node";

const logger = createLogger("production-planning");

type ProductionPlanningScreen = "input" | "result";

type ProductionPlanningCalculation = {
  readonly targets: readonly ProductionPlanningPort[];
  readonly supplies: readonly ProductionPlanningPort[];
  readonly infiniteItemIds: ReadonlySet<string>;
  readonly recipeChoices: Readonly<Record<string, string>>;
  readonly sourceConfig: ProductionPlanningSourceConfig;
  readonly useModules: boolean;
  readonly plan: ProductionPlanningResult;
};

type ProductionPlanningSwipeState = {
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
};

type ProductionPlanningTreeRow = {
  readonly id: string;
  readonly depth: number;
  readonly parentIds: readonly string[];
  readonly childIds: readonly string[];
  readonly demandReferenceIds: readonly string[];
  readonly recipeId: string;
  readonly targetItemId: string;
  readonly recipeNode: ProductionPlanningRecipeNode;
  readonly recipeNodes: readonly ProductionPlanningRecipeNode[];
  readonly total: ProductionPlanningResult["recipeTotals"][number] | null;
  readonly inputItemIds: readonly string[];
  readonly outputItemIds: readonly string[];
  readonly isByproduct: boolean;
  readonly isShared: boolean;
  readonly isSharedDemandReference: boolean;
  readonly isPlantCycle: boolean;
  readonly isPlantCycleReference: boolean;
  readonly isDeviceMinimumConsumption: boolean;
  readonly consumedPerMinute: number;
  readonly sourceRowId: string | null;
};

// AI-REMOVED 2026-05-24:
// Reason: 树表已收敛为 ledger row；当前有效行均为“配方/外部供给/处置动作 + 目标物品”，不再存在真实 item 行。
// Trigger: 用户要求清理旧 item 死路线，移除树图节点分类。
// Evidence: buildLedgerProductionPlanningTreeRows 只通过 ensureRecipeRow 创建行；碳块验收中详情面板没有进入 item 分支。
// Replacement: ProductionPlanningTreeRow
// Risk: Medium；树图类型收敛会影响所有 row.kind 分支，需通过类型检查和树图验收确认。
// Human Review: Required
//
// Original code:
// type ProductionPlanningTreeRow = ProductionPlanningTreeItemRow | ProductionPlanningTreeRecipeRow;
//
// type ProductionPlanningTreeRowBase = {
//   readonly id: string;
//   readonly depth: number;
//   readonly parentIds: readonly string[];
//   readonly childIds: readonly string[];
// };
//
// type ProductionPlanningTreeItemRow = ProductionPlanningTreeRowBase & {
//   readonly kind: "item";
//   readonly itemId: string;
//   readonly node: ProductionPlanningItemNode;
//   readonly nodes: readonly ProductionPlanningItemNode[];
//   readonly total: ProductionPlanningResult["itemTotals"][number] | null;
//   readonly producerIds: readonly string[];
//   readonly consumerIds: readonly string[];
//   readonly isByproduct: boolean;
// };
//
// type ProductionPlanningTreeRecipeRow = ProductionPlanningTreeRowBase & {
//   readonly kind: "recipe";
//   readonly recipeId: string;
//   readonly targetItemId: string;
//   readonly recipeNode: ProductionPlanningRecipeNode;
//   readonly recipeNodes: readonly ProductionPlanningRecipeNode[];
//   readonly total: ProductionPlanningResult["recipeTotals"][number] | null;
//   readonly inputItemIds: readonly string[];
//   readonly outputItemIds: readonly string[];
//   readonly isByproduct: boolean;
// };

const PRODUCTION_PLANNING_EPSILON = 0.0001;
const EXTERNAL_SUPPLY_RECIPE_ID_PREFIX = "external-supply:";
const SHARED_DEMAND_RECIPE_ID_PREFIX = "shared-demand:";
const EXTERNAL_SUPPLY_ENTITY_ID = "sp_hub_1";

// AI-REMOVED 2026-10-26:
// Reason: 新计算需要默认收起支线，不再预先收集全部支线物品并标记展开。
// Trigger: 用户确认主链保持展开、支线默认收起，终端不显示箭头。
// Evidence: 原收集器把零输入资源也加入展开列表，且同物品多个位置共用状态。
// Replacement: 新计算使用空展开列表；支线能力与路径由 process-graph-builder.ts 统一生成。
// Risk: Low；新计算重置支线状态，主链仍默认展开。
// Human Review: Required
// Original code:
// /**
//  * 从 plan 中收集所有可展开的工序图节点 ID。
//  * 可展开节点 = 所有配方中作为非主原料（inputs[1:]）出现的 item。
//  */
// function collectAllProcessExpandableItemIds(plan: ProductionPlanningResult): string[] {
//   const expandableIds = new Set<string>();
//   const visited = new Set<string>();
//
//   function traverse(node: ProductionPlanningItemNode) {
//     const itemId = node.itemId;
//     if (itemId.length === 0 || visited.has(itemId)) return;
//     visited.add(itemId);
//
//     const recipeNode = node.recipeNode;
//     if (recipeNode !== null) {
//       const inputs = recipeNode.inputs;
//       // inputs[0] 是主原料，inputs[1:] 是可在工序图中展开的二级输入
//       for (let i = 1; i < inputs.length; i++) {
//         const inputItemId = inputs[i]!.itemId;
//         // 外部供给的物品 recipeNode 为 null，不需要展开
//         if (inputItemId.length > 0 && recipeNode.inputItems[i]?.recipeNode !== null) {
//           expandableIds.add(inputItemId);
//         }
//       }
//       for (const inputItem of recipeNode.inputItems) {
//         traverse(inputItem);
//       }
//     }
//   }
//
//   for (const root of plan.roots) {
//     traverse(root);
//   }
//
//   return [...expandableIds];
// }

export const ProductionPlanningPanel = observer(function ProductionPlanningPanel({
  appHost,
  isTouch,
  onOpenGeneratedModuleEditor,
}: {
  appHost: AppHost;
  isTouch: boolean;
  onOpenGeneratedModuleEditor: (module: ModuleBalancingCustomModule) => void;
}) {
  const t = appHost.actions.translate;
  const balancingState = appHost.internalState.workbench.toolbox.moduleBalancing;
  const showAllActivityContent = appHost.internalState.settings.toolboxShowAllActivityContent;
  const selectedActivityIds = appHost.internalState.settings.selectedActivityIds;
  const [recommendedModules, setRecommendedModules] = useState<ModuleBalancingRecommendedModule[]>([]);
  const [recommendedModulesReady, setRecommendedModulesReady] = useState(false);
  const customModuleSignature = JSON.stringify(balancingState.customModules.map((module) => ({
    id: module.id,
    name: module.name,
    color: module.color,
    iconItemIds: module.iconItemIds,
    notes: module.notes,
    inputs: module.inputs,
    outputs: module.outputs,
  })));
  const index = useMemo(
    () => {
      void customModuleSignature;
      return buildProductionPlanningIndex(appHost.workspace.registry, {
        includeInactiveActivityContent: showAllActivityContent,
        activeActivityIds: resolveEffectiveActivityIds({ selectedActivityIds }),
        modules: [
          ...balancingState.customModules,
          ...recommendedModules.filter((module) => (
            !balancingState.customModules.some((custom) => custom.id === module.id)
          )),
        ],
      });
    },
    [
      appHost.workspace.registry,
      balancingState,
      customModuleSignature,
      recommendedModules,
      selectedActivityIds,
      showAllActivityContent,
    ],
  );
  const store = useLocalObservable(() => new ProductionPlanningInputStore());
  const [reload, setReload] = useState(0);
  useEffect(() => hookPlannerIndexedDbPersistence(store), [store, reload]);
  useEffect(() => {
    let active = true;
    // AI-REMOVED 2026-08-29:
    // Reason: 推荐模块目录读取必须同时维护 ready 状态，避免开启模块后在目录未完成快照时求解；重复读取没有意义。
    // Trigger: ST2-RQ-019 推荐模块目录快照完整性约束。
    // Evidence: 下方同一读取链在 finally 中设置 recommendedModulesReady。
    // Replacement: 紧随其后的 readRecommendedModuleLibrary 调用。
    // Risk: Low
    // Human Review: Required
    //
    // Original code:
    // void readRecommendedModuleLibrary()
    //   .then((library) => {
    //     if (active) {
    //       setRecommendedModules([...library.modules]);
    //     }
    //   })
    //   .catch(() => undefined);
    void readRecommendedModuleLibrary()
      .then((library) => {
        if (active) {
          setRecommendedModules([...library.modules]);
        }
      })
      .catch(() => undefined)
      .finally(() => {
        if (active) {
          setRecommendedModulesReady(true);
        }
      });
    return () => {
      active = false;
    };
  }, []);
  const {
    targets,
    supplies,
    displayMode,
    viewMode,
    useModules,
    recipeChoices,
    sourceConfig,
    session,
    hydrated,
  } = store;
  // AI-REMOVED 2026-05-21:
  // Reason: 页面位置需要跟产线规划会话一起持久化，不能继续只放在组件内存状态。
  // Trigger: 用户要求关闭后再打开恢复上次处于输入页还是计算结果页。
  // Evidence: Search-First 显示现有 IndexedDB planner-state 已持久化输入、展示模式和视图模式，但 activeScreen 仍是本地 useState。
  // Replacement: ProductionPlanningInputStore.session.activeScreen
  // Risk: Low；计算结果仍由持久化输入重新计算，不直接持久化 plan。
  // Human Review: Required
  //
  // Original code:
  // const [activeScreen, setActiveScreen] = useState<ProductionPlanningScreen>("input");
  const activeScreen = session.activeScreen;
  const runtime = appHost.internalState.runtime;
  const newSessionRequested = runtime.productionPlanningNewSessionRequested;
  const [calculation, setCalculation] = useState<ProductionPlanningCalculation | null>(null);
  // 2026-11-25：EDA 入口只给统一结论，具体原因写日志。
  const [edaNoticeVisible, setEdaNoticeVisible] = useState(false);
  useEffect(() => appHost.productionPlanningDiagnostics.connect(() => ({
    hydrated: store.hydrated,
    input: { targets: store.targets.map(clonePort), supplies: store.supplies.map(clonePort), recipeChoices: { ...store.recipeChoices } },
    calculation: calculation ? { targets: calculation.targets.map(clonePort), supplies: calculation.supplies.map(clonePort),
      recipeChoices: { ...calculation.recipeChoices } } : null,
  })), [appHost, store, calculation]);
  const swipeStateRef = useRef<ProductionPlanningSwipeState | null>(null);

  // 2026-10-29：等持久化读取完成再消费新建意图，避免迟到的旧会话覆盖空白任务。
  useLayoutEffect(() => {
    if (!hydrated || !newSessionRequested) return;
    runInAction(() => {
      store.startNewSession();
      runtime.productionPlanningNewSessionRequested = false;
    });
    setCalculation(null);
  }, [hydrated, newSessionRequested, store, runtime]);
  // AI-CORRECTION 2026-05-22:
  // 自然资源不再从 infiniteItemIds 补齐；缺失时走 null 配方（矿机/水泵）生产。
  // infiniteItemIds 现在仅包含 external-supply 模式下的污水。
  const infiniteItemIds = useMemo(() => {
    const result = new Set<string>();
    if (sourceConfig.sewagePolicy === "external-supply") {
      result.add("item_liquid_sewage");
    }
    return result;
  }, [sourceConfig.sewagePolicy]);
  const resultRecipeChoiceMap = useMemo(
    () => new Map(Object.entries(calculation?.recipeChoices ?? recipeChoices)),
    [calculation?.recipeChoices, recipeChoices],
  );

  useEffect(() => {
    if (!hydrated || showAllActivityContent) {
      return;
    }

    const activeActivityIds = resolveEffectiveActivityIds({ selectedActivityIds });
    if (!hasInactiveProductionPlanningContent(store, appHost.workspace.registry, activeActivityIds)) {
      return;
    }

    runInAction(() => {
      store.reset();
    });
    setCalculation(null);
  }, [
    appHost.workspace.registry,
    hydrated,
    selectedActivityIds,
    showAllActivityContent,
    store,
  ]);

  const setActiveScreen = (nextScreen: ProductionPlanningScreen) => {
    if (store.session.activeScreen === nextScreen) {
      return;
    }

    runInAction(() => {
      store.session = { ...store.session, activeScreen: nextScreen };
    });
  };

  const setFlowViewport = (flowViewport: PlannerFlowViewportState) => {
    runInAction(() => {
      store.session = { ...store.session, flowViewport };
    });
  };

  const setProcessViewport = (processViewport: PlannerFlowViewportState) => {
    runInAction(() => {
      store.session = { ...store.session, processViewport };
    });
  };

  const toggleProcessBranch = (branchId: string) => {
    runInAction(() => {
      const current = store.session.processExpandedItems;
      const next = current.includes(branchId)
        ? current.filter((id) => id !== branchId)
        : [...current, branchId];
      store.session = { ...store.session, processExpandedItems: next };
    });
  };

  const setTreeScrollTop = (scrollTop: number) => {
    const treeScrollTop = Math.max(0, scrollTop);
    if (store.session.treeScrollTop === treeScrollTop) {
      return;
    }

    runInAction(() => {
      store.session = { ...store.session, treeScrollTop };
    });
  };

  // AI-REMOVED 2026-07-27:
  // Reason: 用户要求将配方选择作为长期偏好持久化，不应在修改需求/供给配置时被动清空。
  // Trigger: “修改配置再次计算时保留并总是使用上次手动选择的配方偏好”。
  // Evidence: 该函数会在 updateDemandInput 中对任意配置变更清空 store.recipeChoices。
  // Replacement: updateDemandInput 仅更新输入，不再触碰 recipeChoices。
  // AI-CORRECTION 2026-10-30：目标物品集合变化时改为按剩余产线依赖清理；数量、供给与来源策略变化仍保留偏好。
  // Risk: Low；旧偏好可能在当前配置下不可用，但求解器会回退到可用配方，不会中断计算。
  // Human Review: Required
  //
  // Original code:
  // const clearRecipeChoicesForDemandChange = () => {
  //   if (Object.keys(store.recipeChoices).length > 0) {
  //     store.recipeChoices = {};
  //   }
  // };

  const updateDemandInput = (mutate: () => void) => {
    const previousTargets = store.targets.map(clonePort);
    runInAction(() => {
      mutate();
      const recipeChoices = new Map(Object.entries(store.recipeChoices));
      const retained = reconcileProductionPlanningRecipeChoices(previousTargets, {
        targets: store.targets, supplies: store.supplies, infiniteItemIds,
        recipeChoices, sourceConfig: store.sourceConfig, useModules: store.useModules,
      }, index);
      if (retained !== recipeChoices) store.recipeChoices = Object.fromEntries(retained);
    });
  };

  useEffect(() => {
    if (
      !hydrated
      || newSessionRequested
      || activeScreen !== "result"
      || calculation !== null
      || (useModules && !recommendedModulesReady)
    ) {
      return;
    }

    if (targets.length === 0) {
      runInAction(() => {
        store.session = { ...store.session, activeScreen: "input" };
      });
      return;
    }

    const calculationTargets = targets.map(clonePort);
    const calculationSupplies = supplies.map(clonePort);
    const calculationInfiniteItemIds = new Set(infiniteItemIds);
    const calculationRecipeChoices = { ...recipeChoices };
    const calculationSourceConfig: ProductionPlanningSourceConfig = {
      waterPolicy: sourceConfig.waterPolicy,
      acidPolicy: sourceConfig.acidPolicy,
      sewagePolicy: sourceConfig.sewagePolicy,
      waterPurifierPolicy: sourceConfig.waterPurifierPolicy,
      includeDeviceMinimumConsumption: sourceConfig.includeDeviceMinimumConsumption,
    };
    const plan = computeProductionPlan({
      targets: calculationTargets,
      supplies: calculationSupplies,
      infiniteItemIds: calculationInfiniteItemIds,
      recipeChoices: new Map(Object.entries(calculationRecipeChoices)),
      sourceConfig: calculationSourceConfig,
      useModules,
    }, index);

    setCalculation({
      targets: calculationTargets,
      supplies: calculationSupplies,
      infiniteItemIds: calculationInfiniteItemIds,
      recipeChoices: calculationRecipeChoices,
      sourceConfig: calculationSourceConfig,
      useModules,
      plan,
    });

    // 工序图默认全部展开
    // AI-CORRECTION 2026-10-26：主链保持展开，新计算的所有支线默认收起。
    // AI-REMOVED 2026-10-26:
    // Reason: 新计算不再强制展开支线。Trigger: 用户选择支线默认收起。
    // Evidence: 图构建器根据具体支线路径生成展开能力。
    // Replacement: 下方空展开列表。Risk: Low。Human Review: Required
    // Original code: const allExpanded = collectAllProcessExpandableItemIds(plan);
    runInAction(() => {
      store.session = { ...store.session, processExpandedItems: [] };
    });
  }, [
    activeScreen,
    calculation,
    hydrated,
    newSessionRequested,
    index,
    infiniteItemIds,
    recipeChoices,
    recommendedModulesReady,
    sourceConfig.acidPolicy,
    sourceConfig.includeDeviceMinimumConsumption,
    sourceConfig.sewagePolicy,
    sourceConfig.waterPolicy,
    sourceConfig.waterPurifierPolicy,
    store,
    supplies,
    targets,
    useModules,
  ]);

  const requestItemSelection = async (onSelect: (itemId: string) => void) => {
    const itemId = await appHost.encyclopediaPicker.pickItem({
      includeInactiveActivityItems: showAllActivityContent,
      title: t("encyclopediaPicker.title.item"),
    });

    if (itemId !== null) {
      onSelect(itemId);
    }
  };

  const addTarget = () => {
    void requestItemSelection((itemId) => {
      updateDemandInput(() => {
        store.targets = [...store.targets, createPort(itemId, computeItemDefaultPerMinute(itemId, index))];
      });
    });
  };

  const addSupply = () => {
    void requestItemSelection((itemId) => {
      updateDemandInput(() => {
        store.supplies = [...store.supplies, createPort(itemId, computeItemDefaultPerMinute(itemId, index))];
      });
    });
  };

  const updateTarget = (id: string, patch: Partial<ProductionPlanningPort>) => {
    updateDemandInput(() => {
      store.targets = updatePort(store.targets, id, patch);
    });
  };

  const updateSupply = (id: string, patch: Partial<ProductionPlanningPort>) => {
    updateDemandInput(() => {
      store.supplies = updatePort(store.supplies, id, patch);
    });
  };

  const toggleSupplyInfinite = (id: string, isInfinite: boolean) => {
    const supply = store.supplies.find((line) => line.id === id);
    if (supply === undefined) {
      return;
    }

    updateSupply(id, { isInfinite });
  };

  const selectRecipe = (itemId: string, recipeId: string | null) => {
    const candidateId = recipeId === null
      ? null
      : normalizeProductionPlanningCandidateChoiceId(recipeId);
    const nextRecipeChoices = updateRecipeChoices(store.recipeChoices, itemId, candidateId);
    runInAction(() => {
      store.recipeChoices = nextRecipeChoices;
    });
    setCalculation((current) => {
      if (current === null) {
        return null;
      }

      const nextPlan = computeProductionPlan({
        targets: current.targets,
        supplies: current.supplies,
        infiniteItemIds: current.infiniteItemIds,
        recipeChoices: new Map(Object.entries(nextRecipeChoices)),
        sourceConfig: current.sourceConfig,
        useModules: current.useModules,
      }, index);

      return {
        ...current,
        recipeChoices: nextRecipeChoices,
        plan: nextPlan,
      };
    });
  };

  const requestRecipeSelection = async (itemId: string, recipes: readonly RecipeDefinition[]) => {
    const selectedRecipeId = await appHost.recipePicker.pickRecipe({
      includeInactiveActivityRecipes: showAllActivityContent,
      title: `${t("productionPlanning.chooseRecipe")} · ${resolveProductionPlanningItemName(itemId, index, t)}`,
      recipes,
    });

    if (selectedRecipeId !== null) {
      selectRecipe(itemId, createProductionPlanningRecipeCandidateId(selectedRecipeId));
    }
  };

  // AI-REMOVED 2026-10-26:
  // Reason: setCalculation updater 中写入 MobX 会在 React 渲染期间触发跨组件更新，且两条原料操作重复求解逻辑。
  // Trigger: 工序图设置/移除原料时出现 Cannot update a component while rendering a different component。
  // Evidence: 三屏开发验证 server.log；原 updater 内部调用 runInAction 更新 store.session。
  // Replacement: updateCalculatedSupplies 在事件阶段统一求解并提交原料和展开状态。
  // Risk: Low；求解输入仍来自当前 calculation 快照。Human Review: Required
  // Original code:
//   const handleCoverDemand = (itemId: string) => {
//     const demandPerMinute = calculation?.plan.itemTotals.find((t) => t.itemId === itemId)?.demandPerMinute ?? 0;
//     if (demandPerMinute <= 0) {
//       return;
//     }
//
//     const nextSupplies = [...store.supplies, createPort(itemId, demandPerMinute)];
//     runInAction(() => {
//       store.supplies = nextSupplies;
//     });
//     setCalculation((current) => {
//       if (current === null) {
//         return null;
//       }
//
//       const nextPlan = computeProductionPlan({
//         targets: current.targets,
//         supplies: nextSupplies,
//         infiniteItemIds: current.infiniteItemIds,
//         recipeChoices: new Map(Object.entries(current.recipeChoices)),
//         sourceConfig: current.sourceConfig,
//         useModules: current.useModules,
//       }, index);
//
//       // 工序图重新收集可展开项（外部供给的物品不再展开）
//       const nextExpandedItems = collectAllProcessExpandableItemIds(nextPlan);
//       runInAction(() => {
//         store.session = { ...store.session, processExpandedItems: nextExpandedItems };
//       });
//
//       return {
//         ...current,
//         supplies: nextSupplies,
//         plan: nextPlan,
//       };
//     });
//   };
//
//   const handleRemoveExternalSupply = (itemId: string) => {
//     const nextSupplies = store.supplies.filter((s) => s.itemId !== itemId);
//     runInAction(() => {
//       store.supplies = nextSupplies;
//     });
//     setCalculation((current) => {
//       if (current === null) {
//         return null;
//       }
//
//       const nextPlan = computeProductionPlan({
//         targets: current.targets,
//         supplies: nextSupplies,
//         infiniteItemIds: current.infiniteItemIds,
//         recipeChoices: new Map(Object.entries(current.recipeChoices)),
//         sourceConfig: current.sourceConfig,
//         useModules: current.useModules,
//       }, index);
//
//       // 工序图重新收集可展开项（移除外部供给后可能恢复展开）
//       const nextExpandedItems = collectAllProcessExpandableItemIds(nextPlan);
//       runInAction(() => {
//         store.session = { ...store.session, processExpandedItems: nextExpandedItems };
//       });
//
//       return {
//         ...current,
//         supplies: nextSupplies,
//         plan: nextPlan,
//       };
//     });
//   };
//
  const updateCalculatedSupplies = (nextSupplies: ProductionPlanningPort[]) => {
    const nextCalculation = calculation === null ? null : {
      ...calculation,
      supplies: nextSupplies,
      plan: computeProductionPlan({
        targets: calculation.targets,
        supplies: nextSupplies,
        infiniteItemIds: calculation.infiniteItemIds,
        recipeChoices: new Map(Object.entries(calculation.recipeChoices)),
        sourceConfig: calculation.sourceConfig,
        useModules: calculation.useModules,
      }, index),
    };
    // AI-CORRECTION 2026-10-26：原料与工序图展开状态在事件阶段一起提交，React updater 保持无副作用。
    runInAction(() => {
      store.supplies = nextSupplies;
      if (nextCalculation !== null) {
        store.session = { ...store.session,
          processExpandedItems: [] };
      }
    });
    setCalculation(nextCalculation);
  };

  const handleCoverDemand = (itemId: string) => {
    const demandPerMinute = calculation?.plan.itemTotals.find((total) => total.itemId === itemId)?.demandPerMinute ?? 0;
    if (demandPerMinute <= 0) return;
    updateCalculatedSupplies([...store.supplies, createPort(itemId, demandPerMinute)]);
  };

  const handleRemoveExternalSupply = (itemId: string) => {
    updateCalculatedSupplies(store.supplies.filter((supply) => supply.itemId !== itemId));
  };

  const updateSourceConfig = (patch: Partial<ProductionPlanningSourceConfig>) => {
    updateDemandInput(() => {
      store.sourceConfig = { ...store.sourceConfig, ...patch };
    });
  };

  const calculate = () => {
    if (useModules && !recommendedModulesReady) {
      return;
    }
    const calculationTargets = targets.map(clonePort);
    const calculationSupplies = supplies.map(clonePort);
    const calculationInfiniteItemIds = new Set(infiniteItemIds);
    const calculationRecipeChoices = { ...recipeChoices };
    const calculationSourceConfig: ProductionPlanningSourceConfig = {
      waterPolicy: sourceConfig.waterPolicy,
      acidPolicy: sourceConfig.acidPolicy,
      sewagePolicy: sourceConfig.sewagePolicy,
      waterPurifierPolicy: sourceConfig.waterPurifierPolicy,
      includeDeviceMinimumConsumption: sourceConfig.includeDeviceMinimumConsumption,
    };
    const plan = computeProductionPlan({
      targets: calculationTargets,
      supplies: calculationSupplies,
      infiniteItemIds: calculationInfiniteItemIds,
      recipeChoices: new Map(Object.entries(calculationRecipeChoices)),
      sourceConfig: calculationSourceConfig,
      useModules,
    }, index);

    setCalculation({
      targets: calculationTargets,
      supplies: calculationSupplies,
      infiniteItemIds: calculationInfiniteItemIds,
      recipeChoices: calculationRecipeChoices,
      sourceConfig: calculationSourceConfig,
      useModules,
      plan,
    });
    runInAction(() => {
      store.viewMode = "process";
      store.session = {
        ...store.session,
        processExpandedItems: [],
      };
    });
    setActiveScreen("result");
  };

  const handleSwipePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!isTouch || event.pointerType !== "touch" || shouldIgnoreProductionPlanningSwipeStart(event.target)) {
      return;
    }

    swipeStateRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
    };
  };

  const handleSwipePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const state = swipeStateRef.current;
    swipeStateRef.current = null;

    if (!isTouch || event.pointerId !== state?.pointerId) {
      return;
    }

    const deltaX = event.clientX - state.startX;
    const deltaY = event.clientY - state.startY;
    if (Math.abs(deltaX) < 64 || Math.abs(deltaX) < Math.abs(deltaY) * 1.25) {
      return;
    }

    if (deltaX < 0 && activeScreen === "input" && store.targets.length > 0) {
      calculate();
    } else if (deltaX > 0 && activeScreen === "result") {
      setActiveScreen("input");
    }
  };

  const handleSwipePointerCancel = () => {
    swipeStateRef.current = null;
  };

  // 2026-11-25：所有无法进入自动规划的原因都走同一通道：界面只说结论，细节写日志。
  const openAutomaticPlanning = () => {
    if (calculation === null) return;
    const context = {
      targets: calculation.targets.map((target) => `${target.itemId} ${target.perMinute}/min`),
      useModules: calculation.useModules,
    };
    const blocked = resolveProductionPlanningEdaBlockReason({ plan: calculation.plan, index, translate: t });
    if (blocked !== null) {
      logger.warn("自动规划产线被拒绝：方案含 EDA 不支持的内容", { reason: blocked, ...context });
      setEdaNoticeVisible(true);
      return;
    }
    const document = appHost.workspace.editor?.document.getSnapshot();
    if (document === undefined) {
      logger.warn("自动规划产线被拒绝：没有打开的蓝图文档", context);
      setEdaNoticeVisible(true);
      return;
    }
    let plan: ReturnType<typeof createBlueprintPlannerPlan>;
    try {
      plan = createBlueprintPlannerPlan({
        request: { targets: calculation.targets, supplies: calculation.supplies,
          infiniteItemIds: calculation.infiniteItemIds, recipeChoices: new Map(Object.entries(calculation.recipeChoices)),
          sourceConfig: calculation.sourceConfig, useModules: calculation.useModules },
        index, sourceBaseId: document.baseId, name: "",
        registryNames: appHost.workspace.registry.customContent.names,
        activeActivityIds: resolveEffectiveActivityIds({ selectedActivityIds }),
      });
    } catch (error) {
      logger.error("自动规划产线失败：方案导出抛错", { error, ...context });
      setEdaNoticeVisible(true);
      return;
    }
    void appHost.blueprintPlannerDialog.open(plan).then(() => {
      if (appHost.workspace.editor?.document.getSnapshot()?.baseId !== document.baseId) return;
      if (appHost.blueprintPlannerDialog.dialogState.visible) {
        appHost.internalActions.closeDialog("toolbox");
      } else {
        logger.error("自动规划产线失败：规划窗口未打开", context);
        setEdaNoticeVisible(true);
      }
    }, (error: unknown) => {
      if (appHost.workspace.editor?.document.getSnapshot()?.baseId !== document.baseId) return;
      logger.error("自动规划产线失败：规划器拒绝任务", { error, ...context });
      setEdaNoticeVisible(true);
    });
  };

  const convertToModule = () => {
    if (calculation === null) {
      return;
    }

    const nextModule = createProductionPlanningModule({
      index,
      plan: calculation.plan,
      targets: calculation.targets,
      translate: t,
    });
    onOpenGeneratedModuleEditor(nextModule);
    // AI-REMOVED 2026-09-01:
    // Reason: 产线规划生成的模块必须先作为草稿进入编辑器，用户确认保存后才写入模块库。
    // Trigger: 用户反馈“转为模块”会静默创建未命名模块，仍需手动查找并编辑。
    // Evidence: 当前路径直接 push customModules 后只切换 tab，没有向模块编辑器传递新模块。
    // Replacement: onOpenGeneratedModuleEditor(nextModule)
    // Risk: Low；取消编辑将不再残留未命名模块。
    // Human Review: Required
    //
    // Original code:
    // runInAction(() => {
    //   appHost.internalState.workbench.toolbox.moduleBalancing.customModules.push(nextModule);
    // });
    appHost.internalActions.setDialogTab("toolbox", "module-balancing");
    appHost.internalActions.setToolboxBottomDockCollapsed(false);
  };

  const panelClassName = [
    "production-planning-panel",
    activeScreen === "result" ? "is-result-screen" : "is-input-screen",
    isTouch ? "is-touch" : "",
  ].filter(Boolean).join(" ");

  if ((!store.hydrated && readOrangeCloudAccount().canSync) || store.readError) return (
    <section aria-live="polite" role={store.readError ? "alert" : "status"}>
      {store.readError ? <><p>{store.readError}</p><button type="button" onClick={() => setReload(value => value + 1)}>{t("syncInitialSync.retry")}</button></>
        : t("workbench.history.loading")}
    </section>
  );
  return (
    <div
      className={cm(styles, panelClassName)}
      onPointerDown={handleSwipePointerDown}
      onPointerUp={handleSwipePointerUp}
      onPointerCancel={handleSwipePointerCancel}
    >
      <div className={cm(styles, "production-planning-toolbar")}>
        <div className={cm(styles, "production-planning-toolbar-views")}>
          {activeScreen === "result" && <>
            <button type="button" className={cm(styles, "production-planning-back-button")}
              onClick={() => setActiveScreen("input")}>
              <LucideArrowLeft /><span>{t("productionPlanning.modify")}</span>
            </button>
            <SegmentedControl<ProductionPlanningDisplayMode>
              label={t("productionPlanning.displayMode")} value={displayMode}
              options={[
                { value: "item", label: t("productionPlanning.modeItem"), icon: <LucideBox /> },
                { value: "device", label: t("productionPlanning.modeDevice"), icon: <LucideFactory /> },
              ]} onChange={value => { runInAction(() => { store.displayMode = value; }); }} />
            <SegmentedControl<ProductionPlanningViewMode>
              label={t("productionPlanning.viewMode")} value={viewMode}
              options={[
                { value: "tree", label: t("productionPlanning.viewTree"), icon: <LucideListTree /> },
                { value: "flow", label: t("productionPlanning.viewFlow"), icon: <LucideWorkflow /> },
                { value: "process", label: t("productionPlanning.viewProcess"), icon: <LucideGitBranch /> },
              ]} onChange={value => { runInAction(() => { store.viewMode = value; }); }} />
          </>}
        </div>
        <div className={cm(styles, "production-planning-toolbar-controls")}>
          {activeScreen === "input" ? <>
            <label className={cm(styles, "production-planning-module-toggle")}>
              <input type="checkbox" role="switch" checked={useModules}
                onChange={event => { runInAction(() => { store.useModules = event.currentTarget.checked; }); }} />
              <span className={cm(styles, "production-planning-switch-track")} aria-hidden="true">
                <span className={cm(styles, "production-planning-switch-thumb")} />
              </span>
              <span>{t("productionPlanning.useModules")}</span>
            </label>
            <button type="button" className={cm(styles, "production-planning-primary-button")}
              disabled={!hydrated || newSessionRequested || targets.length === 0 || (useModules && !recommendedModulesReady)}
              onClick={calculate}>
              <LucideCalculator /><span>{t("productionPlanning.calculate")}</span>
            </button>
          </> : <>
            <button type="button"
              className={cm(styles, "production-planning-icon-text-button production-planning-convert-module-button")}
              disabled={calculation === null || calculation.plan.cycleIssues.length > 0} onClick={convertToModule}>
              <LucideBoxes /><span>{t("productionPlanning.convertToModule")}</span>
            </button>
            <button type="button"
              className={cm(styles, "production-planning-primary-button production-planning-auto-plan-button")}
              disabled={calculation === null || calculation.useModules || calculation.plan.recipeTotals.some(entry => entry.module !== null)
                || calculation.plan.cycleIssues.length > 0
                || appHost.workspace.blueprintPlanner === null || appHost.blueprintPlannerDialog.taskLocked}
              onClick={openAutomaticPlanning}>
              <LucideFactory /><span>{t("eda.planThisLine")}</span>
            </button>
          </>}
        </div>
      </div>
      <div className={cm(styles, "production-planning-stage")}>
        <section className={cm(styles, "production-planning-screen production-planning-input-screen")}>
          <div className={cm(styles, "production-planning-config")}>
            <LineSection
              icon={<LucideTarget />}
              title={t("productionPlanning.targets")}
              addLabel={t("productionPlanning.addTarget")}
              lines={targets}
              index={index}
              onAdd={addTarget}
              onPickItem={(id) => {
                void requestItemSelection((itemId) => updateTarget(id, { itemId }));
              }}
              onRemove={(id) => {
                updateDemandInput(() => {
                  store.targets = store.targets.filter((line) => line.id !== id);
                });
              }}
              onUpdateRate={(id, perMinute) => updateTarget(id, { perMinute })}
              t={t}
            />
            <LineSection
              icon={<LucidePackagePlus />}
              title={t("productionPlanning.supplies")}
              addLabel={t("productionPlanning.addSupply")}
              lines={supplies}
              index={index}
              onAdd={addSupply}
              onPickItem={(id) => {
                void requestItemSelection((itemId) => updateSupply(id, {
                  itemId,
                  // AI-REMOVED 2026-10-03:
                  // Reason: 自然资源与其他原料统一允许手动无限外供，切换物品应保留供给模式。
                  // Trigger: 用户要求所有自然资源可点击无限供给。
                  // Evidence: 原料切换回调会将自然资源的 isInfinite 强制重置为 false。
                  // Replacement: updateSupply 保留当前原料行的 isInfinite。
                  // Risk: Low；仅改变产线规划的显式外供。Human Review: Required
                  // Original code:
                  // ...(index.naturalResourceItemIds.has(itemId) ? { isInfinite: false } : {}),
                }));
              }}
              onRemove={(id) => {
                updateDemandInput(() => {
                  store.supplies = store.supplies.filter((line) => line.id !== id);
                });
              }}
              onUpdateRate={(id, perMinute) => updateSupply(id, { perMinute })}
              onToggleInfinite={toggleSupplyInfinite}
              canToggleInfinite
              emptyContent={<RawMaterialGuide index={index} t={t} />}
              t={t}
            />
            <SourcePolicyPanel
              index={index}
              sourceConfig={sourceConfig}
              onUpdate={updateSourceConfig}
              t={t}
            />
          </div>
          {/* AI-REMOVED 2026-10-26:
          Reason: 输入页底栏由两页共用顶栏替代，避免功能入口分散。
          Trigger: 用户要求模块 Switch 与计算按钮上移到树表工具所在顶栏。
          Evidence: 原 input-footer 仅在输入页底部显示。
          Replacement: ProductionPlanningPanel 共享 production-planning-toolbar。
          Risk: Low；输入与计算逻辑保持复用。Human Review: Required
          Original code:
          <div className={cm(styles, "production-planning-input-footer")}>
            <label className={cm(styles, "production-planning-module-toggle")}>
              <input
                type="checkbox"
                checked={useModules}
                onChange={(event) => {
                  runInAction(() => {
                    store.useModules = event.currentTarget.checked;
                  });
                }}
              />
              <span>{t("productionPlanning.useModules")}</span>
            </label>
            <button
              type="button"
              className={cm(styles, "production-planning-primary-button")}
              disabled={targets.length === 0 || (useModules && !recommendedModulesReady)}
              onClick={calculate}
            >
              <LucideCalculator />
              <span>{t("productionPlanning.calculate")}</span>
            </button>
          </div>
          */}
        </section>

        <section className={cm(styles, "production-planning-screen production-planning-workspace")}>


          <div className={cm(styles, "production-planning-main", calculation !== null && calculation.plan.cycleIssues.length > 0 ? "has-cycle-errors" : "")}>
            {calculation !== null && calculation.plan.cycleIssues.length > 0 && (
              <ul className={cm(styles, "production-planning-cycle-errors")} role="alert">
                {calculation.plan.cycleIssues.map((issue, issueIndex) => <li key={issueIndex}>
                  {formatPlannerCycleIssue(issue, itemId => resolveProductionPlanningItemName(itemId, index, t), {
                    cycle: t("productionPlanning.invalidCycle"), missing: t("productionPlanning.cycleShortfall"),
                  })}
                </li>)}
              </ul>
            )}
            <div className={cm(styles, "production-planning-graph", viewMode === "tree" ? "is-tree-view" : viewMode === "flow" ? "is-flow-view" : "is-process-view")}>
              {calculation === null ? (
                <div className={cm(styles, "production-planning-empty")}>{t("productionPlanning.noResult")}</div>
              ) : (
                <PlanGraph
                  displayMode={displayMode}
                  invertWheelZoom={appHost.internalState.settings.invertWheelZoom}
                  flowViewport={session.flowViewport}
                  processViewport={session.processViewport}
                  viewMode={viewMode}
                  plan={calculation.plan}
                  index={index}
                  useModules={calculation.useModules}
                  recipeChoices={resultRecipeChoiceMap}
                  externalItemIds={new Set(calculation.supplies.map((supply) => supply.itemId))}
                  treeScrollTop={session.treeScrollTop}
                  processExpandedItems={session.processExpandedItems}
                  isTouch={isTouch}
                  onFlowViewportChange={setFlowViewport}
                  onSelectRecipe={selectRecipe}
                  onRequestRecipeSelection={requestRecipeSelection}
                  onCoverDemand={handleCoverDemand}
                  onRemoveExternalSupply={handleRemoveExternalSupply}
                  onTreeScrollTopChange={setTreeScrollTop}
                  onToggleProcessBranch={toggleProcessBranch}
                  onProcessViewportChange={setProcessViewport}
                  t={t}
                />
              )}
            </div>
          </div>
        </section>
      </div>
      {edaNoticeVisible ? (
        <ProductionPlanningUnsupportedNotice
          onClose={() => setEdaNoticeVisible(false)}
          t={t}
        />
      ) : null}
    </div>
  );
});

// AI-REMOVED 2026-10-26:
// Reason: 抽象流程图和文字标签无法说明实际按钮位置。
// Trigger: 用户要求用接近真实界面的示意图帮助发现“设为原料”。
// Evidence: 用户提供树表右侧详情截图并指出用户找不到按钮。
// Replacement: RawMaterialGuide 的树表详情与工序图浮层示意。
// Risk: Low；仅调整原料空状态引导。Human Review: Required
// Original code:
// function RawMaterialGuide({ t }: { t: (key: string) => string }) {
//   return (
//     <div className={cm(styles, "production-planning-material-guide")}>
//       <div className={cm(styles, "production-planning-material-illustration")} aria-hidden="true">
//         <span><LucideBox /></span><i /><span><LucidePackagePlus /></span><i /><span><LucideFactory /></span>
//       </div>
//       <p>{t("productionPlanning.materialGuide")}</p>
//       <div className={cm(styles, "production-planning-material-guide-paths")}>
//         <span><LucideListTree />{t("productionPlanning.viewTree")}<strong><LucideRepeat />{t("productionPlanning.coverDemand")}</strong></span>
//         <span><LucideGitBranch />{t("productionPlanning.viewProcess")}<strong><LucideRepeat />{t("productionPlanning.coverDemand")}</strong></span>
//       </div>
//       <p>{t("productionPlanning.materialGuideResult")}</p>
//     </div>
//   );
// }
function RawMaterialGuide({ index, t }: { index: ProductionPlanningIndex; t: (key: string) => string }) {
  const itemIcon = resolveProductionPlanningItemIconSrc("item_gas_xiranite", index);
  const machineIcon = resolveProductionPlanningEntityIconSrc("transmuter_2_gastrans", index);
  const itemName = t("registry.item.item_gas_xiranite.name");
  const machineName = t("registry.entity.transmuter_2_gastrans.name");
  return (
    <div className={cm(styles, "production-planning-material-guide")}>
      <p>{t("productionPlanning.materialGuide")}</p>
      <div className={cm(styles, "production-planning-material-guide-paths")}>
        <figure>
          <figcaption><LucideListTree aria-hidden="true" />{t("productionPlanning.viewTree")}<span>{t("productionPlanning.materialGuideTreeLocation")}</span></figcaption>
          <div className={cm(styles, "production-planning-material-illustration is-tree-example")}
            role="img" aria-label={`${t("productionPlanning.viewTree")} · ${t("productionPlanning.materialGuideTreeLocation")}`}>
            <div className={cm(styles, "production-planning-guide-tree")} aria-hidden="true">
              <LucideListTree /><i /><i /><i />
            </div>
            <div className={cm(styles, "production-planning-guide-detail")} aria-hidden="true">
              <div className={cm(styles, "production-planning-guide-detail-header")}>
                <img src={itemIcon} alt="" /><strong>{itemName}</strong>
                <span className={cm(styles, "production-planning-guide-action")}><LucideRepeat />{t("productionPlanning.coverDemand")}</span>
              </div>
              <div className={cm(styles, "production-planning-guide-recipe")}><img src={machineIcon} alt="" /><span>{machineName}</span><span>⌄</span></div>
              <div className={cm(styles, "production-planning-guide-formula")}><i /><span>→</span><img src={itemIcon} alt="" /><i /></div>
            </div>
          </div>
        </figure>
        <figure>
          <figcaption><LucideGitBranch aria-hidden="true" />{t("productionPlanning.viewProcess")}<span>{t("productionPlanning.materialGuideProcessLocation")}</span></figcaption>
          <div className={cm(styles, "production-planning-material-illustration is-process-example")}
            role="img" aria-label={`${t("productionPlanning.viewProcess")} · ${t("productionPlanning.materialGuideProcessLocation")}`}>
            <div className={cm(styles, "production-planning-guide-nodes")} aria-hidden="true"><span /><i /><span /></div>
            <div className={cm(styles, "production-planning-guide-popup")} aria-hidden="true">
              <strong><img src={itemIcon} alt="" />{itemName}</strong>
              <div className={cm(styles, "production-planning-guide-popup-actions")}>
                <span className={cm(styles, "production-planning-guide-action")}><LucideRepeat />{t("productionPlanning.coverDemand")}</span>
                <span className={cm(styles, "production-planning-guide-choice")}><LucideListTree />{t("productionPlanning.chooseRecipe")}</span>
              </div>
              <div className={cm(styles, "production-planning-guide-formula")}><i /><span>→</span><img src={itemIcon} alt="" /><i /></div>
            </div>
          </div>
        </figure>
      </div>
      <p>{t("productionPlanning.materialGuideResult")}</p>
    </div>
  );
}

function LineSection({
  icon,
  title,
  addLabel,
  lines,
  index,
  onAdd,
  onPickItem,
  onRemove,
  onUpdateRate,
  onToggleInfinite,
  canToggleInfinite = false,
  emptyContent,
  t,
}: {
  icon: ReactNode;
  title: string;
  addLabel: string;
  lines: readonly ProductionPlanningPort[];
  index: ProductionPlanningIndex;
  onAdd: () => void;
  onPickItem: (id: string) => void;
  onRemove: (id: string) => void;
  onUpdateRate: (id: string, perMinute: number) => void;
  onToggleInfinite?: (id: string, isInfinite: boolean) => void;
  canToggleInfinite?: boolean;
  emptyContent?: ReactNode;
  t: (key: string) => string;
}) {
  return (
    <section className={cm(styles, "production-planning-config-section",
      lines.length === 0 && emptyContent != null ? "has-empty-guide" : "")}>
      <div className={cm(styles, "production-planning-section-header")}>
        <h3>{icon}<span>{title}</span></h3>
        <button type="button" className={cm(styles, "production-planning-icon-text-button")} onClick={onAdd}>
          <LucidePlus />
          <span>{addLabel}</span>
        </button>
      </div>
      <div className={cm(styles, "production-planning-line-list")}>
        {lines.length === 0 ? (
          emptyContent ?? <p className={cm(styles, "production-planning-muted")}>{t("productionPlanning.emptyLines")}</p>
        ) : lines.map((line) => (
          <PortEditorRow
            key={line.id}
            line={line}
            index={index}
            onPickItem={() => onPickItem(line.id)}
            onRemove={() => onRemove(line.id)}
            onUpdateRate={(perMinute) => onUpdateRate(line.id, perMinute)}
            onToggleInfinite={onToggleInfinite === undefined ? undefined : (isInfinite) => onToggleInfinite(line.id, isInfinite)}
            canToggleInfinite={canToggleInfinite}
            t={t}
          />
        ))}
      </div>
    </section>
  );
}

function PortEditorRow({
  line,
  index,
  onPickItem,
  onRemove,
  onUpdateRate,
  onToggleInfinite,
  canToggleInfinite = false,
  t,
}: {
  line: ProductionPlanningPort;
  index: ProductionPlanningIndex;
  onPickItem: () => void;
  onRemove: () => void;
  onUpdateRate: (perMinute: number) => void;
  onToggleInfinite?: (isInfinite: boolean) => void;
  canToggleInfinite?: boolean;
  t: (key: string) => string;
}) {
  // AI-REMOVED 2026-10-03:
  // Reason: 原料无限外供的可用性不再依赖自然资源分类。
  // Trigger: 用户要求所有自然资源可点击无限供给。
  // Evidence: 此变量只用于禁止自然资源显示与切换无限供给。
  // Replacement: 下方 isInfinite 与按钮直接读取供给状态及回调。
  // Risk: Low；自然资源分类仍用于自动配方选择。Human Review: Required
  // Original code:
  // const isNaturalResource = index.naturalResourceItemIds.has(line.itemId);
  const isInfinite = canToggleInfinite && line.isInfinite === true;
  const rowClassName = [
    "production-planning-line-row",
    canToggleInfinite ? "has-infinite-toggle" : "",
  ].filter(Boolean).join(" ");

  return (
    <div className={cm(styles, rowClassName)}>
      <button
        type="button"
        className={cm(styles, "production-planning-item-picker-button")}
        onClick={onPickItem}
      >
        <img alt="" src={resolveProductionPlanningItemIconSrc(line.itemId, index)} />
        <span>{resolveProductionPlanningItemName(line.itemId, index, t)}</span>
      </button>
      <label className={cm(styles, "production-planning-rate-input")}>
        <span>{t("productionPlanning.perMinute")}</span>
        {isInfinite ? (
          <input
            type="text"
            value="∞"
            disabled
            readOnly
          />
        ) : (
          <NumberInput
            min={0}
            emptyFallback={0}
            value={line.perMinute}
            onCommit={(next) => onUpdateRate(next)}
          />
        )}
      </label>
      {canToggleInfinite && (
        <button
          type="button"
          className={cm(styles, [
            "production-planning-icon-button production-planning-infinite-toggle",
            isInfinite ? "is-active" : "",
          ].filter(Boolean).join(" "))}
          aria-label={t("productionPlanning.infinite")}
          aria-pressed={isInfinite}
          title={t("productionPlanning.infinite")}
          disabled={onToggleInfinite === undefined}
          onClick={() => onToggleInfinite?.(!isInfinite)}
        >
          <LucideInfinity />
        </button>
      )}
      <button
        type="button"
        className={cm(styles, "production-planning-icon-button")}
        aria-label={t("productionPlanning.remove")}
        title={t("productionPlanning.remove")}
        onClick={onRemove}
      >
        <LucideTrash2 />
      </button>
    </div>
  );
}

function SourcePolicyPanel({
  index,
  sourceConfig,
  onUpdate,
  t,
}: {
  index: ProductionPlanningIndex;
  sourceConfig: ProductionPlanningSourceConfig;
  onUpdate: (patch: Partial<ProductionPlanningSourceConfig>) => void;
  t: (key: string) => string;
}) {
  const resourceListId = useId();
  const [expandedCategories, setExpandedCategories] = useState<readonly string[]>([]);

  return (
    <section className={cm(styles, "production-planning-config-section")}>
      <div className={cm(styles, "production-planning-section-header")}>
        <h3><LucideInfinity /><span>{t("productionPlanning.sourcePolicy")}</span></h3>
      </div>
      <div className={cm(styles, "production-planning-source-policy")}>
        {/* AI-REMOVED 2026-10-19:
          Reason: 原料标题与图标是兄弟节点，卡片边框只包住标题。
          Trigger: 用户反馈自然资源图标跑到卡片外，并要求同样展示农作物。
          Evidence: SourcePolicyPanel 原结构中 icons 不在 source-pill 内。
          Replacement: 下方共用的分类卡片，标题和图标均为卡片子节点。
          Risk: Low。Human Review: Required
          Original code:
          <div className={cm(styles, "production-planning-source-pill")}>
            <LucideBoxes />
            <span>{t("productionPlanning.naturalResources")}</span>
          </div>
          <div className={cm(styles, "production-planning-natural-resource-icons")}>
            {Array.from(index.naturalResourceItemIds).map((itemId) => (
              <img
                key={itemId}
                alt=""
                src={resolveProductionPlanningItemIconSrc(itemId, index)}
                title={resolveProductionPlanningItemName(itemId, index, t)}
              />
            ))}
          </div>
        */}
        {/* AI-REMOVED 2026-10-26:
          Reason: 分类图标常驻占据来源策略区域，辅助信息需要按需展开。
          Trigger: 用户确认自然资源和农作物默认收起，保留数量及查看入口。
          Evidence: 旧分类卡片直接渲染全部图片，没有展开状态或交互入口。
          Replacement: 下方带 aria-expanded 的分类按钮和按需渲染的图标列表。
          Risk: Low；仅改变信息展示，不修改来源策略。Human Review: Required
          Original code:
        {[
          { label: "productionPlanning.naturalResources", items: index.naturalResourceItemIds, icon: <LucideBoxes /> },
          { label: "productionPlanning.crops", items: index.cropItemIds, icon: <LucideSprout /> },
        ].map(({ label, items, icon }) => (
          <div key={label} role="group" aria-label={t(label)} className={cm(styles, "production-planning-source-pill")}>
            <div className={cm(styles, "production-planning-resource-label")}>
              {icon}<span>{t(label)}</span>
            </div>
            <div className={cm(styles, "production-planning-natural-resource-icons")}>
              {Array.from(items).map((itemId) => (
                <img key={itemId} alt={resolveProductionPlanningItemName(itemId, index, t)}
                  src={resolveProductionPlanningItemIconSrc(itemId, index)}
                  title={resolveProductionPlanningItemName(itemId, index, t)} />
              ))}
            </div>
          </div>
        ))}
        */}
        {[
          { label: "productionPlanning.naturalResources", items: index.naturalResourceItemIds, icon: <LucideBoxes /> },
          { label: "productionPlanning.crops", items: index.cropItemIds, icon: <LucideSprout /> },
        ].map(({ label, items, icon }) => {
          const expanded = items.size > 0 && expandedCategories.includes(label);
          const contentId = `${resourceListId}-${label}`;
          return (
            <div key={label} role="group" aria-label={t(label)} className={cm(styles, "production-planning-source-pill")}>
              <button
                type="button"
                className={cm(styles, "production-planning-resource-label")}
                aria-expanded={expanded}
                aria-controls={contentId}
                disabled={items.size === 0}
                onClick={() => setExpandedCategories(current => current.includes(label)
                  ? current.filter(category => category !== label)
                  : [...current, label])}
              >
                <span className={cm(styles, "production-planning-resource-category")}>
                  <span aria-hidden="true">{icon}</span>
                  <span className={cm(styles, "production-planning-resource-summary")}>
                    <span>{t(label)}</span>
                    <span className={cm(styles, "production-planning-resource-count")}>
                      {t("productionPlanning.itemCount").replace("{count}", String(items.size))}
                    </span>
                  </span>
                </span>
                <span className={cm(styles, "production-planning-resource-disclosure")}>
                  <span>{t(expanded ? "productionPlanning.collapseItems" : "productionPlanning.viewItems")}</span>
                  {expanded ? <LucideChevronDown aria-hidden="true" /> : <LucideChevronRight aria-hidden="true" />}
                </span>
              </button>
              <div id={contentId} hidden={!expanded} className={cm(styles, "production-planning-natural-resource-icons")}>
                {expanded && Array.from(items).map((itemId) => (
                  <img key={itemId} alt={resolveProductionPlanningItemName(itemId, index, t)}
                    src={resolveProductionPlanningItemIconSrc(itemId, index)}
                    title={resolveProductionPlanningItemName(itemId, index, t)} />
                ))}
              </div>
            </div>
          );
        })}
        <ByproductPolicyToggle
          itemId="item_liquid_water"
          index={index}
          policy={sourceConfig.waterPolicy}
          optionA="use-byproduct"
          optionALabel={t("productionPlanning.byproductUse")}
          optionB="dump-byproduct"
          optionBLabel={t("productionPlanning.byproductDump")}
          onChange={(policy) => onUpdate({ waterPolicy: policy })}
          t={t}
        />
        <ByproductPolicyToggle
          itemId="item_liquid_acid"
          index={index}
          policy={sourceConfig.acidPolicy}
          optionA="use-byproduct"
          optionALabel={t("productionPlanning.byproductUse")}
          optionB="dump-byproduct"
          optionBLabel={t("productionPlanning.byproductDump")}
          onChange={(policy) => onUpdate({ acidPolicy: policy })}
          t={t}
        />
        <SewagePolicyToggle
          index={index}
          policy={sourceConfig.sewagePolicy}
          onChange={(policy) => onUpdate({ sewagePolicy: policy })}
          t={t}
        />
        <WaterPurifierPolicyToggle
          index={index}
          policy={sourceConfig.waterPurifierPolicy}
          onChange={(policy) => onUpdate({ waterPurifierPolicy: policy })}
          t={t}
        />
        {/*
        AI-REMOVED 2026-07-22:
        Reason: 原生 checkbox 滑块与同一区域现有的二选一分段控件交互不一致。
        Trigger: 用户明确指出该 switch 与其他 switch 不是同一种交互逻辑。
        Evidence: SourcePolicyPanel 中水、酸、污水及净水节点策略均使用 production-planning-two-option-toggle。
        Replacement: DeviceMinimumConsumptionToggle
        Risk: Low；配置字段及默认值不变，仅统一交互形式。
        Human Review: Required

        AI-CORRECTION 2026-07-27: 设备最低消耗改为三态模式（不计算/小数计算/取整计算），
        配置字段保持 includeDeviceMinimumConsumption，但类型从 boolean 升级为 mode string。

        Original code:
        <label className={cm(styles, "production-planning-switch-row")}>
          <span>{t("productionPlanning.deviceMinimumConsumption")}</span>
          <input
            type="checkbox"
            role="switch"
            checked={sourceConfig.includeDeviceMinimumConsumption}
            onChange={(event) => onUpdate({ includeDeviceMinimumConsumption: event.target.checked })}
          />
          <span className={cm(styles, "production-planning-switch-track")} aria-hidden="true">
            <span className={cm(styles, "production-planning-switch-thumb")} />
          </span>
        </label>
        */}
        <DeviceMinimumConsumptionToggle
          mode={sourceConfig.includeDeviceMinimumConsumption}
          onChange={(mode) => onUpdate({ includeDeviceMinimumConsumption: mode })}
          t={t}
        />
      </div>
    </section>
  );
}

function ByproductPolicyToggle({
  itemId,
  index,
  policy,
  optionA,
  optionALabel,
  optionB,
  optionBLabel,
  onChange,
  t: _t,
}: {
  itemId: string;
  index: ProductionPlanningIndex;
  policy: ProductionPlanningByproductPolicy;
  optionA: ProductionPlanningByproductPolicy;
  optionALabel: string;
  optionB: ProductionPlanningByproductPolicy;
  optionBLabel: string;
  onChange: (policy: ProductionPlanningByproductPolicy) => void;
  t: (key: string) => string;
}) {
  return (
    <div className={cm(styles, "production-planning-special-source")}>
      <div className={cm(styles, "production-planning-special-source-label")}>
        <img alt="" src={resolveProductionPlanningItemIconSrc(itemId, index)} />
        <span>{resolveProductionPlanningItemName(itemId, index, _t)}</span>
      </div>
      <div className={cm(styles, "production-planning-two-option-toggle")}>
        <button
          type="button"
          className={cm(styles, policy === optionA ? "is-active" : "")}
          onClick={() => onChange(optionA)}
        >
          {optionALabel}
        </button>
        <button
          type="button"
          className={cm(styles, policy === optionB ? "is-active" : "")}
          onClick={() => onChange(optionB)}
        >
          {optionBLabel}
        </button>
      </div>
    </div>
  );
}

function SewagePolicyToggle({
  index,
  policy,
  onChange,
  t: _t,
}: {
  index: ProductionPlanningIndex;
  policy: ProductionPlanningSewagePolicy;
  onChange: (policy: ProductionPlanningSewagePolicy) => void;
  t: (key: string) => string;
}) {
  return (
    <div className={cm(styles, "production-planning-special-source")}>
      <div className={cm(styles, "production-planning-special-source-label")}>
        <img alt="" src={resolveProductionPlanningItemIconSrc("item_liquid_sewage", index)} />
        <span>{resolveProductionPlanningItemName("item_liquid_sewage", index, _t)}</span>
      </div>
      <div className={cm(styles, "production-planning-two-option-toggle")}>
        <button
          type="button"
          className={cm(styles, policy === "external-supply" ? "is-active" : "")}
          onClick={() => onChange("external-supply")}
        >
          {_t("productionPlanning.externalSupply")}
        </button>
        <button
          type="button"
          className={cm(styles, policy === "self-produce" ? "is-active" : "")}
          onClick={() => onChange("self-produce")}
        >
          {_t("productionPlanning.selfProduce")}
        </button>
      </div>
    </div>
  );
}

function WaterPurifierPolicyToggle({
  index,
  policy,
  onChange,
  t,
}: {
  index: ProductionPlanningIndex;
  policy: ProductionPlanningWaterPurifierPolicy;
  onChange: (policy: ProductionPlanningWaterPurifierPolicy) => void;
  t: (key: string) => string;
}) {
  return (
    <div className={cm(styles, "production-planning-special-source")}>
      <div className={cm(styles, "production-planning-special-source-label")}>
        <img alt="" src={resolveProductionPlanningEntityIconSrc("water_purifier_node_1", index)} />
        <span>{t("productionPlanning.waterPurifierNode")}</span>
      </div>
      <div className={cm(styles, "production-planning-two-option-toggle")}>
        <button
          type="button"
          className={cm(styles, policy === "disabled" ? "is-active" : "")}
          onClick={() => onChange("disabled")}
        >
          {t("productionPlanning.waterPurifierDisabled")}
        </button>
        <button
          type="button"
          className={cm(styles, policy === "use-when-available" ? "is-active" : "")}
          onClick={() => onChange("use-when-available")}
        >
          {t("productionPlanning.waterPurifierUseWhenAvailable")}
        </button>
      </div>
    </div>
  );
}

function DeviceMinimumConsumptionToggle({
  mode,
  onChange,
  t,
}: {
  mode: ProductionPlanningDeviceMinimumConsumptionMode;
  onChange: (mode: ProductionPlanningDeviceMinimumConsumptionMode) => void;
  t: (key: string) => string;
}) {
  return (
    <div className={cm(styles, "production-planning-special-source")}>
      <div className={cm(styles, "production-planning-special-source-label")}>
        <LucideFactory />
        <span>{t("productionPlanning.deviceMinimumConsumption")}</span>
      </div>
      <div className={cm(styles, "production-planning-two-option-toggle")}>
        <button
          type="button"
          className={cm(styles, mode === "none" ? "is-active" : "")}
          aria-pressed={mode === "none"}
          onClick={() => onChange("none")}
        >
          {t("productionPlanning.deviceMinimumConsumptionDisabled")}
        </button>
        <button
          type="button"
          className={cm(styles, mode === "fractional" ? "is-active" : "")}
          aria-pressed={mode === "fractional"}
          onClick={() => onChange("fractional")}
        >
          {t("productionPlanning.deviceMinimumConsumptionEnabled")}
        </button>
        <button
          type="button"
          className={cm(styles, mode === "ceil" ? "is-active" : "")}
          aria-pressed={mode === "ceil"}
          onClick={() => onChange("ceil")}
        >
          {t("productionPlanning.deviceMinimumConsumptionRoundedUp")}
        </button>
      </div>
    </div>
  );
}

function SegmentedControl<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: Array<{ value: T; label: string; icon: ReactNode }>;
  onChange: (value: T) => void;
}) {
  return (
    <div className={cm(styles, "production-planning-segmented")} aria-label={label}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={cm(styles, value === option.value ? "is-active" : "")}
          onClick={() => onChange(option.value)}
        >
          {option.icon}
          <span>{option.label}</span>
        </button>
      ))}
    </div>
  );
}

function PlanGraph({
  displayMode,
  invertWheelZoom,
  flowViewport,
  processViewport,
  viewMode,
  plan,
  index,
  useModules,
  recipeChoices,
  externalItemIds,
  treeScrollTop,
  processExpandedItems,
  isTouch,
  onFlowViewportChange,
  onSelectRecipe,
  onRequestRecipeSelection,
  onCoverDemand,
  onRemoveExternalSupply,
  onTreeScrollTopChange,
  onToggleProcessBranch,
  onProcessViewportChange,
  t,
}: {
  displayMode: ProductionPlanningDisplayMode;
  invertWheelZoom: boolean;
  flowViewport: PlannerFlowViewportState;
  processViewport: PlannerFlowViewportState;
  viewMode: ProductionPlanningViewMode;
  plan: ProductionPlanningResult;
  index: ProductionPlanningIndex;
  useModules: boolean;
  recipeChoices: ReadonlyMap<string, string>;
  externalItemIds: ReadonlySet<string>;
  treeScrollTop: number;
  processExpandedItems: readonly string[];
  isTouch: boolean;
  onFlowViewportChange: (viewport: PlannerFlowViewportState) => void;
  onSelectRecipe: (itemId: string, recipeId: string | null) => void;
  onRequestRecipeSelection: (itemId: string, recipes: readonly RecipeDefinition[]) => void;
  onCoverDemand: (itemId: string) => void;
  onRemoveExternalSupply: (itemId: string) => void;
  onTreeScrollTopChange: (scrollTop: number) => void;
  onToggleProcessBranch: (branchId: string) => void;
  onProcessViewportChange: (viewport: PlannerFlowViewportState) => void;
  t: (key: string) => string;
}) {
  if (viewMode === "process") {
    const expandedSet = new Set(processExpandedItems);
    return (
      <ProcessGraphView
        plan={plan}
        invertWheelZoom={invertWheelZoom}
        index={index}
        recipeChoices={recipeChoices}
        externalItemIds={externalItemIds}
        expandedBranchIds={expandedSet}
        displayMode={displayMode}
        initialViewport={processViewport}
        onToggleBranch={onToggleProcessBranch}
        onCoverDemand={onCoverDemand}
        onRemoveExternalSupply={onRemoveExternalSupply}
        onRequestRecipeSelection={onRequestRecipeSelection}
        onViewportChange={onProcessViewportChange}
        t={t}
      />
    );
  }

  if (viewMode === "flow") {
    return (
      <FlowGraph
        displayMode={displayMode}
        invertWheelZoom={invertWheelZoom}
        flowViewport={flowViewport}
        plan={plan}
        index={index}
        recipeChoices={recipeChoices}
        onFlowViewportChange={onFlowViewportChange}
        onSelectRecipe={onSelectRecipe}
        onRequestRecipeSelection={onRequestRecipeSelection}
        t={t}
      />
    );
  }

  return (
    <ProductionPlanningTreeTable
      displayMode={displayMode}
      plan={plan}
      index={index}
      useModules={useModules}
      recipeChoices={recipeChoices}
      treeScrollTop={treeScrollTop}
      isTouch={isTouch}
      onSelectRecipe={onSelectRecipe}
      onRequestRecipeSelection={onRequestRecipeSelection}
      onCoverDemand={onCoverDemand}
      onRemoveExternalSupply={onRemoveExternalSupply}
      onTreeScrollTopChange={onTreeScrollTopChange}
      t={t}
    />
  );
}


// AI-REMOVED 2026-10-03:
// Reason: 产线规划和环境供料复用同一树表及配方交互。
// Trigger: 用户要求统一 UI，禁止重复实现。
// Evidence: 原组件包含通用折叠、选择与详情布局。
// Replacement: production-planning-tree-table.tsx
// Risk: 两个入口均需验证节点选择和配方切换。
// Human Review: Required
// Original code:
// function ProductionPlanningTreeTable({
//   displayMode,
//   plan,
//   index,
//   useModules,
//   recipeChoices,
//   treeScrollTop,
//   isTouch,
//   onSelectRecipe,
//   onRequestRecipeSelection,
//   onCoverDemand,
//   onRemoveExternalSupply,
//   onTreeScrollTopChange,
//   t,
// }: {
//   displayMode: ProductionPlanningDisplayMode;
//   plan: ProductionPlanningResult;
//   index: ProductionPlanningIndex;
//   useModules: boolean;
//   recipeChoices: ReadonlyMap<string, string>;
//   treeScrollTop: number;
//   isTouch: boolean;
//   onSelectRecipe: (itemId: string, recipeId: string | null) => void;
//   onRequestRecipeSelection: (itemId: string, recipes: readonly RecipeDefinition[]) => void;
//   onCoverDemand: (itemId: string) => void;
//   onRemoveExternalSupply: (itemId: string) => void;
//   onTreeScrollTopChange: (scrollTop: number) => void;
//   t: (key: string) => string;
// }) {
//   const rows = useMemo(() => buildProductionPlanningTreeRows(plan, displayMode), [displayMode, plan]);
//   const rowById = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows]);
//   const treePaneRef = useRef<HTMLDivElement | null>(null);
//   const rowElementRefs = useRef(new Map<string, HTMLTableRowElement>());
//   const [selectedRowId, setSelectedRowId] = useState<string | null>(null);
//   const [collapsedRowIds, setCollapsedRowIds] = useState<Set<string>>(() => new Set());
//   // 筛掉已不存在于当前树中的折叠行 ID
//   const collapsibleRowIds = useMemo(
//     () => new Set(rows.filter((row) => row.childIds.length > 0).map((row) => row.id)),
//     [rows],
//   );
//   const effectiveCollapsedRowIds = useMemo(() => {
//     if (collapsedRowIds.size === 0) return collapsedRowIds;
//     const next = new Set<string>();
//     for (const rowId of collapsedRowIds) {
//       if (collapsibleRowIds.has(rowId)) next.add(rowId);
//     }
//     return next;
//   }, [collapsedRowIds, collapsibleRowIds]);
//   const visibleRows = useMemo(
//     () => filterVisibleProductionPlanningTreeRows(rows, rowById, effectiveCollapsedRowIds),
//     [effectiveCollapsedRowIds, rowById, rows],
//   );
//   const visibleRowIds = useMemo(() => new Set(visibleRows.map((row) => row.id)), [visibleRows]);
//   // 确保选中行始终在可见范围内；不可见时回退到首行
//   const selectedRow = useMemo(() => {
//     if (selectedRowId !== null) {
//       const row = rowById.get(selectedRowId);
//       if (row !== undefined && visibleRowIds.has(selectedRowId)) return row;
//     }
//     return visibleRows[0] ?? null;
//   }, [selectedRowId, rowById, visibleRowIds, visibleRows]);
//
//   useLayoutEffect(() => {
//     const element = treePaneRef.current;
//     if (element === null) {
//       return;
//     }
//
//     const maxScrollTop = Math.max(0, element.scrollHeight - element.clientHeight);
//     element.scrollTop = Math.min(treeScrollTop, maxScrollTop);
//   }, [treeScrollTop, visibleRows]);
//
//   const selectRow = (rowId: string) => {
//     setSelectedRowId(rowId);
//     requestAnimationFrame(() => {
//       rowElementRefs.current.get(rowId)?.scrollIntoView({ block: "nearest" });
//     });
//   };
//
//   const toggleRowCollapsed = (rowId: string) => {
//     const row = rowById.get(rowId);
//     if (row === undefined || row.childIds.length === 0) {
//       return;
//     }
//
//     const nextCollapsed = !collapsedRowIds.has(rowId);
//     setCollapsedRowIds((current) => {
//       const next = new Set(current);
//       if (next.has(rowId)) {
//         next.delete(rowId);
//       } else {
//         next.add(rowId);
//       }
//       return next;
//     });
//
//     if (
//       nextCollapsed
//       && selectedRowId !== null
//       && selectedRowId !== rowId
//       && isProductionPlanningTreeDescendant(rowById, rowId, selectedRowId)
//     ) {
//       setSelectedRowId(rowId);
//     }
//   };
//
//   if (rows.length === 0) {
//     return <div className={cm(styles, "production-planning-empty")}>{t("productionPlanning.noRecipes")}</div>;
//   }
//
//   const layoutClassName = [
//     "production-planning-tree-table-layout",
//     displayMode === "device" ? "is-device-mode" : "is-item-mode",
//   ].join(" ");
//
//   return (
//     <div className={cm(styles, layoutClassName)}>
//       <div
//         className={cm(styles, "production-planning-tree-table-pane")}
//         onScroll={(event) => onTreeScrollTopChange(event.currentTarget.scrollTop)}
//         ref={treePaneRef}
//       >
//         <table className={cm(styles, "production-planning-tree-table")}>
//           <colgroup>
//             <col className={cm(styles, "production-planning-tree-table-node-col")} />
//             <col className={cm(styles, "production-planning-tree-table-rate-col")} />
//           </colgroup>
//           <thead>
//             <tr>
//               <th>{t("productionPlanning.node")}</th>
//               <th>{t("productionPlanning.rate")}</th>
//             </tr>
//           </thead>
//           <tbody>
//             {visibleRows.map((row) => (
//               <ProductionPlanningTreeTableRow
//                 key={row.id}
//                 row={row}
//                 index={index}
//                 useModules={useModules}
//                 displayMode={displayMode}
//                 collapsed={collapsedRowIds.has(row.id)}
//                 selected={selectedRow?.id === row.id}
//                 onSelect={() => selectRow(row.id)}
//                 onToggleCollapsed={() => toggleRowCollapsed(row.id)}
//                 setRowElement={(element) => {
//                   if (element === null) {
//                     rowElementRefs.current.delete(row.id);
//                   } else {
//                     rowElementRefs.current.set(row.id, element);
//                   }
//                 }}
//                 t={t}
//               />
//             ))}
//           </tbody>
//         </table>
//       </div>
//       <aside className={cm(styles, "production-planning-tree-detail")}>
//         {selectedRow !== null && (
//           <ProductionPlanningTreeDetail
//             row={selectedRow}
//             rowById={rowById}
//             index={index}
//             useModules={useModules}
//             displayMode={displayMode}
//             recipeChoices={recipeChoices}
//             isTouch={isTouch}
//             onSelectRow={selectRow}
//             onSelectRecipe={onSelectRecipe}
//             onRequestRecipeSelection={onRequestRecipeSelection}
//             onCoverDemand={onCoverDemand}
//             onRemoveExternalSupply={onRemoveExternalSupply}
//             t={t}
//           />
//         )}
//       </aside>
//     </div>
//   );
// }
//
function ProductionPlanningTreeTable({
  displayMode,
  plan,
  index,
  useModules,
  recipeChoices,
  treeScrollTop,
  isTouch,
  onSelectRecipe,
  onRequestRecipeSelection,
  onCoverDemand,
  onRemoveExternalSupply,
  onTreeScrollTopChange,
  t,
}: {
  displayMode: ProductionPlanningDisplayMode;
  plan: ProductionPlanningResult;
  index: ProductionPlanningIndex;
  useModules: boolean;
  recipeChoices: ReadonlyMap<string, string>;
  treeScrollTop: number;
  isTouch: boolean;
  onSelectRecipe: (itemId: string, recipeId: string | null) => void;
  onRequestRecipeSelection: (itemId: string, recipes: readonly RecipeDefinition[]) => void;
  onCoverDemand: (itemId: string) => void;
  onRemoveExternalSupply: (itemId: string) => void;
  onTreeScrollTopChange: (scrollTop: number) => void;
  t: (key: string) => string;
}) {
  const rows = useMemo(() => buildProductionPlanningTreeRows(plan, displayMode), [displayMode, plan]);
  return <ProductionPlanningTreeTableView rows={rows} styles={styles}
    className={displayMode === "device" ? "is-device-mode" : "is-item-mode"}
    treeScrollTop={treeScrollTop} onTreeScrollTopChange={onTreeScrollTopChange} t={t}
    renderIdentity={row => <>
            {row.isSharedDemandReference || row.isPlantCycleReference ? (
              <div className={cm(styles, "production-planning-recipe-identity")}>
                <img alt="" src={resolveProductionPlanningItemIconSrc(row.targetItemId, index)} />
                <div>
                  <strong>{resolveProductionPlanningItemName(row.targetItemId, index, t)}</strong>
                  <span>
                    {row.isDeviceMinimumConsumption
                      ? `${t("productionPlanning.minimumConsumption")} · ${t("productionPlanning.sharedDemand")}`
                      : t(row.isPlantCycleReference ? "productionPlanning.plantCycle" : "productionPlanning.sharedDemand")}
                  </span>
                </div>
              </div>
            ) : isProductionPlanningDeviceMinimumConsumptionRecipeId(row.recipeId) ? (
              <div className={cm(styles, "production-planning-recipe-identity")}>
                <img alt="" src={resolveProductionPlanningItemIconSrc(row.targetItemId, index)} />
                <div>
                  <strong>{resolveProductionPlanningItemName(row.targetItemId, index, t)}</strong>
                  <span>{t("productionPlanning.deviceMinimumConsumptionNode")}</span>
                </div>
              </div>
            ) : (
              <RecipeIdentity
                recipeNode={row.recipeNode}
                targetItemId={row.targetItemId}
                displayMode={displayMode}
                isDeviceMinimumConsumption={row.isDeviceMinimumConsumption}
                index={index}
                t={t}
              />
            )}
            <span className={cm(styles, "production-planning-tree-table-chips")}>
            {row.isShared && (
              <span className={cm(styles, "production-planning-tree-table-chip")}>
                {t("productionPlanning.shared")}
              </span>
            )}
            {ProductionPlanningTreeRowChip({ row, index, useModules, t })}
            </span>
    </>}
    renderRate={row => <ProductionPlanningTreeRowRate row={row} index={index} t={t} />}
    renderDetail={(row, rowById, selectRow) => <ProductionPlanningTreeDetail row={row} rowById={rowById}
      index={index} useModules={useModules} displayMode={displayMode} recipeChoices={recipeChoices}
      isTouch={isTouch} onSelectRow={selectRow} onSelectRecipe={onSelectRecipe}
      onRequestRecipeSelection={onRequestRecipeSelection} onCoverDemand={onCoverDemand}
      onRemoveExternalSupply={onRemoveExternalSupply} t={t} />} />;
}

function ProductionPlanningTreeRowChip({
  row,
  index: _index,
  useModules,
  t,
}: {
  row: ProductionPlanningTreeRow;
  index: ProductionPlanningIndex;
  useModules: boolean;
  t: (key: string) => string;
}): ReactNode {
  if (row.isPlantCycle && !row.isPlantCycleReference) {
    return <span className={cm(styles, "production-planning-tree-table-chip")}>
      {t("productionPlanning.plantCycle")}
    </span>;
  }

  if (useModules && row.recipeNode.module !== null) {
    return (
      <span className={cm(styles, "production-planning-tree-table-chip")}>
        {t("productionPlanning.modules")}
      </span>
    );
  }

  if (!row.isByproduct) {
    return null;
  }

  return (
    <span className={cm(styles, "production-planning-tree-table-chip")}>
      {t("productionPlanning.byproduct")}
    </span>
  );
}


// AI-REMOVED 2026-10-03:
// Reason: 产线规划和环境供料复用同一树表及配方交互。
// Trigger: 用户要求统一 UI，禁止重复实现。
// Evidence: 原组件包含通用折叠、选择与详情布局。
// Replacement: production-planning-tree-table.tsx
// Risk: 两个入口均需验证节点选择和配方切换。
// Human Review: Required
// Original code:
// function ProductionPlanningTreeTableRow({
//   row,
//   index,
//   useModules,
//   displayMode,
//   collapsed,
//   selected,
//   onSelect,
//   onToggleCollapsed,
//   setRowElement,
//   t,
// }: {
//   row: ProductionPlanningTreeRow;
//   index: ProductionPlanningIndex;
//   useModules: boolean;
//   displayMode: ProductionPlanningDisplayMode;
//   collapsed: boolean;
//   selected: boolean;
//   onSelect: () => void;
//   onToggleCollapsed: () => void;
//   setRowElement: (element: HTMLTableRowElement | null) => void;
//   t: (key: string) => string;
// }) {
//   const className = [
//     "production-planning-tree-table-row",
//     row.isShared ? "is-shared" : "",
//     selected ? "is-active" : "",
//   ].filter(Boolean).join(" ");
//
//   const hasChildren = row.childIds.length > 0;
//   const toggleLabel = collapsed ? t("action.expand") : t("action.collapse");
//
//   return (
//     <tr className={cm(styles, className)} ref={setRowElement}>
//       <td>
//         <div
//           className={cm(styles, "production-planning-tree-table-node-cell")}
//           style={{ "--tree-depth": row.depth } as CSSProperties}
//         >
//           {hasChildren ? (
//             <button
//               type="button"
//               className={cm(styles, "production-planning-tree-table-branch-button")}
//               aria-expanded={!collapsed}
//               aria-label={toggleLabel}
//               title={toggleLabel}
//               onClick={onToggleCollapsed}
//             >
//               <span className={cm(styles, "production-planning-tree-table-branch")} aria-hidden="true">
//                 {collapsed ? "+" : "-"}
//               </span>
//             </button>
//           ) : (
//             <span className={cm(styles, "production-planning-tree-table-branch-spacer")} aria-hidden="true">
//               <span className={cm(styles, "production-planning-tree-table-branch is-leaf")} />
//             </span>
//           )}
//           <button
//             type="button"
//             className={cm(styles, "production-planning-tree-table-node-button")}
//             aria-pressed={selected}
//             onClick={onSelect}
//           >
//             {row.isSharedDemandReference ? (
//               <div className={cm(styles, "production-planning-recipe-identity")}>
//                 <img alt="" src={resolveProductionPlanningItemIconSrc(row.targetItemId, index)} />
//                 <div>
//                   <strong>{resolveProductionPlanningItemName(row.targetItemId, index, t)}</strong>
//                   <span>
//                     {row.isDeviceMinimumConsumption
//                       ? `${t("productionPlanning.minimumConsumption")} · ${t("productionPlanning.sharedDemand")}`
//                       : t("productionPlanning.sharedDemand")}
//                   </span>
//                 </div>
//               </div>
//             ) : isProductionPlanningDeviceMinimumConsumptionRecipeId(row.recipeId) ? (
//               <div className={cm(styles, "production-planning-recipe-identity")}>
//                 <img alt="" src={resolveProductionPlanningItemIconSrc(row.targetItemId, index)} />
//                 <div>
//                   <strong>{resolveProductionPlanningItemName(row.targetItemId, index, t)}</strong>
//                   <span>{t("productionPlanning.deviceMinimumConsumptionNode")}</span>
//                 </div>
//               </div>
//             ) : (
//               <RecipeIdentity
//                 recipeNode={row.recipeNode}
//                 targetItemId={row.targetItemId}
//                 displayMode={displayMode}
//                 isDeviceMinimumConsumption={row.isDeviceMinimumConsumption}
//                 index={index}
//                 t={t}
//               />
//             )}
//             {row.isShared && (
//               <span className={cm(styles, "production-planning-tree-table-chip")}>
//                 {t("productionPlanning.shared")}
//               </span>
//             )}
//             {ProductionPlanningTreeRowChip({ row, index, useModules, t })}
//           </button>
//         </div>
//       </td>
//       <td>
//         <ProductionPlanningTreeRowRate row={row} index={index} t={t} />
//       </td>
//     </tr>
//   );
// }

/*
AI-REMOVED 2026-05-22:
Reason: 设备树节点现在定义为“设备 + 目标产物”pair，RecipeIdentity 已显示目标产物；继续追加输出物品 chip 会造成产物重复显示，并让设备模式误读成物品节点。
Trigger: 用户指出设备模式不应继续出现物品 node。
Evidence: ProductionPlanningTreeTableRow 在设备模式下只渲染 RecipeIdentity，速率列和详情仍展示产物流量与端口信息。
Replacement: RecipeIdentity targetItemId subtitle + ProductionPlanningTreeRowRate
Risk: Low；删除的是重复摘要 UI，不改变树结构和计算数据。
Human Review: Required

Original code:
function renderFoldedOutputItems(
  row: ProductionPlanningTreeRecipeRow,
  index: ProductionPlanningIndex,
  t: (key: string) => string,
): ReactNode {
  const outputs = row.total?.outputs ?? row.recipeNode.outputs;
  if (outputs.length === 0) {
    return null;
  }

  return (
    <span className={cm(styles, "production-planning-tree-table-folded-items")}>
      {outputs.map((port) => (
        <span key={port.itemId} className={cm(styles, "production-planning-tree-table-folded-item-chip")}>
          <img alt="" src={resolveProductionPlanningItemIconSrc(port.itemId, index)} />
          <span>{resolveProductionPlanningItemName(port.itemId, index, t)}</span>
          <span>{formatProductionFlow(port.perMinute)}/min</span>
        </span>
      ))}
    </span>
  );
}
*/


// AI-REMOVED 2026-10-03:
// Reason: 产线规划和环境供料复用同一树表及配方交互。
// Trigger: 用户要求统一 UI，禁止重复实现。
// Evidence: 原组件包含通用折叠、选择与详情布局。
// Replacement: production-planning-tree-table.tsx
// Risk: 两个入口均需验证节点选择和配方切换。
// Human Review: Required
// Original code:
// function filterVisibleProductionPlanningTreeRows(
//   rows: readonly ProductionPlanningTreeRow[],
//   rowById: ReadonlyMap<string, ProductionPlanningTreeRow>,
//   collapsedRowIds: ReadonlySet<string>,
// ): ProductionPlanningTreeRow[] {
//   if (collapsedRowIds.size === 0) {
//     return [...rows];
//   }
//
//   const hiddenRowIds = new Set<string>();
//   for (const row of rows) {
//     if (hiddenRowIds.has(row.id) || !collapsedRowIds.has(row.id)) {
//       continue;
//     }
//
//     collectProductionPlanningTreeDescendantIds(rowById, row.id, hiddenRowIds);
//   }
//
//   return rows.filter((row) => !hiddenRowIds.has(row.id));
// }
//
// function collectProductionPlanningTreeDescendantIds(
//   rowById: ReadonlyMap<string, ProductionPlanningTreeRow>,
//   rowId: string,
//   result: Set<string>,
// ): void {
//   const row = rowById.get(rowId);
//   if (row === undefined) {
//     return;
//   }
//
//   for (const childId of row.childIds) {
//     const childRow = rowById.get(childId);
//     if (childRow === undefined || childRow.parentIds.length !== 1 || result.has(childId)) {
//       continue;
//     }
//
//     result.add(childId);
//     collectProductionPlanningTreeDescendantIds(rowById, childId, result);
//   }
// }
//
// function isProductionPlanningTreeDescendant(
//   rowById: ReadonlyMap<string, ProductionPlanningTreeRow>,
//   ancestorRowId: string,
//   candidateRowId: string,
// ): boolean {
//   const descendantRowIds = new Set<string>();
//   collectProductionPlanningTreeDescendantIds(rowById, ancestorRowId, descendantRowIds);
//   return descendantRowIds.has(candidateRowId);
// }
//
function ProductionPlanningTreeRowRate({
  row,
  index,
  t,
}: {
  row: ProductionPlanningTreeRow;
  index: ProductionPlanningIndex;
  t: (key: string) => string;
}) {
  if (row.isSharedDemandReference || row.isPlantCycleReference || isProductionPlanningDeviceMinimumConsumptionRecipeId(row.recipeId)) {
    const consumedPerMinute = row.isSharedDemandReference || row.isPlantCycleReference
      ? row.consumedPerMinute
      : row.recipeNode.inputs.find((input) => input.itemId === row.targetItemId)?.perMinute ?? 0;
    return (
      <div className={cm(styles, "production-planning-tree-table-rate")}>
        <span className={cm(styles, "production-planning-tree-rate-piece")}>
          <span>{t("productionPlanning.consumed")}</span>
          <strong>{formatProductionFlow(consumedPerMinute)}/min</strong>
        </span>
        <span className={cm(styles, "production-planning-tree-rate-separator")}>·</span>
        <ProductionPlanningLogisticsRate flowPerMinute={consumedPerMinute} itemId={row.targetItemId} index={index} t={t} />
      </div>
    );
  }

  if (isProductionPlanningExternalSupplyRecipeId(row.recipeId)) {
    const outputFlow = resolveProductionPlanningRecipeDisplayFlow(row);
    const logisticsItemId = resolveProductionPlanningRecipeDisplayItemId(row);

    return (
      <div className={cm(styles, "production-planning-tree-table-rate")}>
        <span className={cm(styles, "production-planning-tree-rate-piece")}>
          <strong>{formatProductionFlow(outputFlow)}/min</strong>
        </span>
        {logisticsItemId !== null && (
          <>
            <span className={cm(styles, "production-planning-tree-rate-separator")}>·</span>
            <ProductionPlanningLogisticsRate flowPerMinute={outputFlow} itemId={logisticsItemId} index={index} t={t} />
          </>
        )}
      </div>
    );
  }

  const module = row.recipeNode.module;
  const recipe = module === null ? index.recipeById.get(row.recipeId) : undefined;
  const machineId = recipe?.machineId
    ?? row.recipeNode.recipeId
    ?? row.recipeNode.candidateId;
  const outputFlow = resolveProductionPlanningRecipeDisplayFlow(row);
  const logisticsItemId = resolveProductionPlanningRecipeDisplayItemId(row);
  const productionUnitName = module?.name
    ?? (recipe === undefined ? row.recipeId : t(index.entityById.get(machineId)?.nameKey ?? recipe.nameKey));
  const productionUnitIconSrcs = module === null
    ? [resolveProductionPlanningEntityIconSrc(machineId, index)]
    : resolveProductionPlanningModuleIconSrcs(module, index);
  // 2026-11-25：区域环境占位只表示转化关系，不显示台数。
  const unit = row.total ?? row.recipeNode;

  return (
    <div className={cm(styles, "production-planning-tree-table-rate")}>
      {unit.environmentRange === null && (
        <>
          <span className={cm(styles, "production-planning-tree-rate-piece")} title={productionUnitName}>
            <strong>{formatProductionDeviceCount(unit.deviceCount)}</strong>
            <CompositeItemIcon iconSrcs={productionUnitIconSrcs} size={18} />
          </span>
          <span className={cm(styles, "production-planning-tree-rate-separator")}>·</span>
        </>
      )}
      <span className={cm(styles, "production-planning-tree-rate-piece")}>
        <strong>{formatProductionFlow(outputFlow)}/min</strong>
      </span>
      {logisticsItemId !== null && (
        <>
          <span className={cm(styles, "production-planning-tree-rate-separator")}>·</span>
          <ProductionPlanningLogisticsRate flowPerMinute={outputFlow} itemId={logisticsItemId} index={index} t={t} />
        </>
      )}
    </div>
  );
}

function ProductionPlanningLogisticsRate({
  flowPerMinute,
  itemId,
  index,
  t,
}: {
  flowPerMinute: number;
  itemId: string;
  index: ProductionPlanningIndex;
  t: (key: string) => string;
}) {
  const logisticsKind = resolveProductionPlanningLogisticsKind(itemId, index);
  const count = Math.ceil(flowPerMinute / resolveProductionPlanningLogisticsThroughput(logisticsKind));
  const entityId = index.registryQueries.resolveLogisticsDefinitionId(
    logisticsKind,
    "straight",
  );
  const entity = index.entityById.get(entityId);

  return (
    <span
      className={cm(styles, "production-planning-tree-rate-piece")}
      title={entity === undefined ? entityId : t(entity.nameKey)}
    >
      <strong>{formatProductionDeviceCount(count)}</strong>
      <img alt="" src={resolveProductionPlanningEntityIconSrc(entityId, index)} />
    </span>
  );
}

function ProductionPlanningTreeDetail({
  row,
  rowById,
  index,
  useModules,
  displayMode,
  recipeChoices,
  isTouch,
  onSelectRow,
  onSelectRecipe,
  onRequestRecipeSelection,
  onCoverDemand,
  onRemoveExternalSupply,
  t,
}: {
  row: ProductionPlanningTreeRow;
  rowById: ReadonlyMap<string, ProductionPlanningTreeRow>;
  index: ProductionPlanningIndex;
  useModules: boolean;
  displayMode: ProductionPlanningDisplayMode;
  recipeChoices: ReadonlyMap<string, string>;
  isTouch: boolean;
  onSelectRow: (rowId: string) => void;
  onSelectRecipe: (itemId: string, recipeId: string | null) => void;
  onRequestRecipeSelection: (itemId: string, recipes: readonly RecipeDefinition[]) => void;
  onCoverDemand: (itemId: string) => void;
  onRemoveExternalSupply: (itemId: string) => void;
  t: (key: string) => string;
}) {
  const isStandaloneDeviceMinimumConsumption = isProductionPlanningDeviceMinimumConsumptionRecipeId(row.recipeId);
  const detailRef = useRef<HTMLElement | null>(null);
  const [detailWidth, setDetailWidth] = useState(0);
  const actionContainerRef = useRef<HTMLDivElement | null>(null);
  const actionLabelRef = useRef<HTMLSpanElement | null>(null);
  const [actionLayout, setActionLayout] = useState({ fullWidth: 0, compact: false });

  useLayoutEffect(() => {
    const element = detailRef.current;
    if (element === null) {
      return;
    }

    const measure = () => {
      const width = Math.floor(element.getBoundingClientRect().width || element.clientWidth);
      setDetailWidth((current) => current === width ? current : width);
      const container = actionContainerRef.current;
      const label = actionLabelRef.current;
      const button = container?.querySelector("button");
      const icon = button?.querySelector("svg");
      if (container && label && button && icon) {
        const css = getComputedStyle(button);
        const fullWidth = Math.ceil(label.scrollWidth + icon.getBoundingClientRect().width
          + parseFloat(css.columnGap || "0") + parseFloat(css.paddingLeft || "0")
          + parseFloat(css.paddingRight || "0") + parseFloat(css.borderLeftWidth || "0")
          + parseFloat(css.borderRightWidth || "0"));
        const compact = container.clientWidth < fullWidth;
        setActionLayout((current) => current.fullWidth === fullWidth && current.compact === compact
          ? current : { fullWidth, compact });
      }
    };

    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }

    const resizeObserver = new ResizeObserver(measure);
    resizeObserver.observe(element);
    if (actionContainerRef.current) resizeObserver.observe(actionContainerRef.current);
    if (actionLabelRef.current) resizeObserver.observe(actionLabelRef.current);
    return () => resizeObserver.disconnect();
  }, [isStandaloneDeviceMinimumConsumption, row.isSharedDemandReference, row.isPlantCycleReference, row.recipeId, t]);

  if (row.isSharedDemandReference || row.isPlantCycleReference) {
    return (
      <ProductionPlanningSharedDemandDetail
        row={row}
        rowById={rowById}
        index={index}
        onSelectRow={onSelectRow}
        t={t}
      />
    );
  }

  if (isStandaloneDeviceMinimumConsumption) {
    return (
      <ProductionPlanningDeviceMinimumConsumptionDetail
        row={row}
        rowById={rowById}
        index={index}
        onSelectRow={onSelectRow}
        t={t}
      />
    );
  }

  const module = row.recipeNode.module;
  const recipe = module === null && row.recipeNode.recipeId !== null
    ? index.recipeById.get(row.recipeNode.recipeId)
    : undefined;
  const machine = recipe === undefined ? null : index.entityById.get(recipe.machineId) ?? null;
  const isExternal = isProductionPlanningExternalSupplyRecipeId(row.recipeId);
  const productName = row.targetItemId.length > 0
    ? resolveProductionPlanningItemName(row.targetItemId, index, t)
    : isExternal
      ? ""
      : module !== null
        ? module.name
        : recipe === undefined ? row.recipeId : resolveProductionPlanningRecipeName(recipe, index, t);
  const machineName = isExternal
    ? t("productionPlanning.externalSupply")
    : module !== null
      ? module.name
      : machine === null ? row.recipeNode.recipeId ?? row.recipeNode.candidateId : t(machine.nameKey);
  const title = displayMode === "item" ? productName : machineName;
  const moduleSourceName = module === null
    ? null
    : t(
      module.sourceType === "custom-module"
        ? "moduleBalancing.customModules"
        : "moduleBalancing.recommendedModules",
    );
  const normalSubtitle = displayMode === "item"
    ? (isExternal
      ? t("productionPlanning.externalSupply")
      : `${moduleSourceName === null ? "" : `${moduleSourceName} · `}由 ${machineName} 产出`)
    : (isExternal
      ? `${t("productionPlanning.produced")} ${productName}`
      : `${moduleSourceName === null ? "" : `${moduleSourceName} · `}产出 ${productName}`);
  const subtitle = row.isDeviceMinimumConsumption
    ? `${t("productionPlanning.minimumConsumption")} · ${normalSubtitle}`
    : normalSubtitle;
  const iconSrcs = displayMode === "item" && row.targetItemId.length > 0
    ? [resolveProductionPlanningItemIconSrc(row.targetItemId, index)]
    : isExternal
      ? [resolveProductionPlanningExternalSupplyIconSrc()]
      : module !== null
        ? resolveProductionPlanningModuleIconSrcs(module, index)
        : machine === null
          ? [createEntityIconAssetUrl(undefined)]
          : [resolveProductionPlanningEntityIconSrc(machine.id, index)];
  const availableRecipes = row.targetItemId.length > 0
    ? (index.recipesByOutputItem.get(row.targetItemId) ?? [])
      .filter((candidate) => !isWaterPurifierNodeRecipe(candidate))
    : [];
  const availableCandidates = row.targetItemId.length > 0
    ? (index.candidatesByOutputItem.get(row.targetItemId) ?? []).filter((candidate) => (
      candidate.sourceType === "system-recipe" || useModules
    ))
    : [];
  const detailClassName = [
    "production-planning-tree-detail-stack",
    detailWidth < 340 ? "is-compact" : "",
    detailWidth < 260 ? "is-tight" : "",
  ].filter(Boolean).join(" ");
  const externalSupplyActionLabel = isExternal
    ? t("productionPlanning.removeExternalSupply")
    : t("productionPlanning.coverDemand");

  return (
    <article ref={detailRef} className={cm(styles, detailClassName)}>
      <div className={cm(styles, "production-planning-recipe-header")}>
        <CompositeItemIcon iconSrcs={iconSrcs} size={24} />
        <div>
          <h4>{title}</h4>
          <span>{subtitle}</span>
        </div>
        <div
          ref={actionContainerRef}
          className={cm(styles, "production-planning-supply-action-container", actionLayout.compact ? "is-icon-only" : "")}
          style={actionLayout.fullWidth > 0 ? { flexBasis: actionLayout.fullWidth } : undefined}
        >
          <button
            type="button"
            className={cm(styles, "production-planning-icon-text-button production-planning-external-supply-action")}
            aria-label={externalSupplyActionLabel}
            title={externalSupplyActionLabel}
            onClick={() => isExternal ? onRemoveExternalSupply(row.targetItemId) : onCoverDemand(row.targetItemId)}
          >
            <LucideRepeat />
            <span ref={actionLabelRef}>{externalSupplyActionLabel}</span>
          </button>
        </div>
      </div>
      <RecipeChoiceControls styles={styles}
        itemId={row.targetItemId}
        recipes={availableRecipes}
        candidates={availableCandidates}
        index={index}
        selectedRecipeId={row.targetItemId.length > 0 ? recipeChoices.get(row.targetItemId) ?? null : null}
        onRequestRecipeSelection={onRequestRecipeSelection}
        onSelectRecipe={onSelectRecipe}
        t={t}
      />
      {row.recipeNode.probabilityGroup !== null
        ? row.recipeNode.probabilityGroup.branches.map((branch) => (
          <RecipeDisplay key={branch.recipeId} recipeId={branch.recipeId} index={index} isTouch={isTouch} t={t} />
        ))
        : recipe !== undefined && (
          <RecipeDisplay recipeId={recipe.id} index={index} isTouch={isTouch} t={t} />
        )}
      <div className={cm(styles, "production-planning-recipe-ports")}>
        <PortChipList title={t("productionPlanning.requiredInputs")} ports={row.recipeNode.inputs} index={index} t={t} />
        <PortChipList title={t("productionPlanning.totalOutputs")} ports={row.recipeNode.outputs} index={index} t={t} />
      </div>
      <ProductionPlanningTreeRelations
        groups={[
          {
            label: t("productionPlanning.inputSources"),
            rowIds: row.childIds,
          },
          {
            label: t("productionPlanning.outputTargets"),
            rowIds: [...row.parentIds, ...row.demandReferenceIds],
          },
        ]}
        rowById={rowById}
        index={index}
        onSelectRow={onSelectRow}
        t={t}
      />
    </article>
  );
}

function ProductionPlanningSharedDemandDetail({
  row,
  rowById,
  index,
  onSelectRow,
  t,
}: {
  row: ProductionPlanningTreeRow;
  rowById: ReadonlyMap<string, ProductionPlanningTreeRow>;
  index: ProductionPlanningIndex;
  onSelectRow: (rowId: string) => void;
  t: (key: string) => string;
}) {
  const subtitle = row.isDeviceMinimumConsumption
    ? `${t("productionPlanning.minimumConsumption")} · ${t("productionPlanning.sharedDemand")}`
    : t(row.isPlantCycleReference ? "productionPlanning.plantCycle" : "productionPlanning.sharedDemand");

  return (
    <article className={cm(styles, "production-planning-tree-detail-stack")}>
      <div className={cm(styles, "production-planning-recipe-header")}>
        <img alt="" src={resolveProductionPlanningItemIconSrc(row.targetItemId, index)} />
        <div>
          <h4>{resolveProductionPlanningItemName(row.targetItemId, index, t)}</h4>
          <span>{subtitle}</span>
        </div>
      </div>
      <div className={cm(styles, "production-planning-recipe-ports")}>
        <PortChipList title={t("productionPlanning.consumed")} ports={row.recipeNode.inputs} index={index} t={t} />
      </div>
      <ProductionPlanningTreeRelations
        groups={[
          {
            label: t("productionPlanning.inputSources"),
            rowIds: row.sourceRowId === null ? [] : [row.sourceRowId],
          },
          {
            label: t("productionPlanning.outputTargets"),
            rowIds: row.parentIds,
          },
        ]}
        rowById={rowById}
        index={index}
        onSelectRow={onSelectRow}
        t={t}
      />
    </article>
  );
}

function ProductionPlanningDeviceMinimumConsumptionDetail({
  row,
  rowById,
  index,
  onSelectRow,
  t,
}: {
  row: ProductionPlanningTreeRow;
  rowById: ReadonlyMap<string, ProductionPlanningTreeRow>;
  index: ProductionPlanningIndex;
  onSelectRow: (rowId: string) => void;
  t: (key: string) => string;
}) {
  const hostRecipeId = resolveProductionPlanningDeviceMinimumConsumptionHostRecipeId(row.recipeId);
  const hostRecipe = hostRecipeId === null ? undefined : index.recipeById.get(hostRecipeId);
  const hostMachine = hostRecipe === undefined ? undefined : index.entityById.get(hostRecipe.machineId);
  const machineName = hostMachine === undefined ? hostRecipeId : t(hostMachine.nameKey);

  return (
    <article className={cm(styles, "production-planning-tree-detail-stack")}>
      <div className={cm(styles, "production-planning-recipe-header")}>
        <img alt="" src={resolveProductionPlanningItemIconSrc(row.targetItemId, index)} />
        <div>
          <h4>{resolveProductionPlanningItemName(row.targetItemId, index, t)}</h4>
          <span>
            {t("productionPlanning.deviceMinimumConsumptionNode")}
            {machineName === null ? "" : ` · ${machineName}`}
          </span>
        </div>
      </div>
      <div className={cm(styles, "production-planning-recipe-ports")}>
        <PortChipList title={t("productionPlanning.consumed")} ports={row.recipeNode.inputs} index={index} t={t} />
      </div>
      <ProductionPlanningTreeRelations
        groups={[
          {
            label: t("productionPlanning.inputSources"),
            rowIds: row.childIds,
          },
          {
            label: t("productionPlanning.outputTargets"),
            rowIds: row.parentIds,
          },
        ]}
        rowById={rowById}
        index={index}
        onSelectRow={onSelectRow}
        t={t}
      />
    </article>
  );
}


// AI-REMOVED 2026-10-03:
// Reason: 产线规划和环境供料复用同一树表及配方交互。
// Trigger: 用户要求统一 UI，禁止重复实现。
// Evidence: 原组件包含通用折叠、选择与详情布局。
// Replacement: recipe-choice-controls.tsx
// Risk: 两个入口均需验证节点选择和配方切换。
// Human Review: Required
// Original code:
// function RecipeChoiceControls({
//   itemId,
//   recipes,
//   candidates,
//   index,
//   selectedRecipeId,
//   onRequestRecipeSelection,
//   onSelectRecipe,
//   t,
// }: {
//   itemId: string;
//   recipes: readonly RecipeDefinition[];
//   candidates: readonly ProductionPlanningCandidate[];
//   index: ProductionPlanningIndex;
//   selectedRecipeId: string | null;
//   onRequestRecipeSelection: (itemId: string, recipes: readonly RecipeDefinition[]) => void;
//   onSelectRecipe: (itemId: string, recipeId: string | null) => void;
//   t: (key: string) => string;
// }) {
//   if (itemId.length === 0 || candidates.length <= 1) {
//     return null;
//   }
//
//   const normalizedSelectedCandidateId = selectedRecipeId === null
//     ? null
//     : normalizeProductionPlanningCandidateChoiceId(selectedRecipeId);
//   const selectedCandidate = normalizedSelectedCandidateId === null
//     ? null
//     : candidates.find((candidate) => candidate.id === normalizedSelectedCandidateId) ?? null;
//   const label = selectedCandidate === null
//     ? t("productionPlanning.autoRecipe")
//     : resolveProductionPlanningCandidateName(selectedCandidate, index, t);
//
//   return (
//     <div className={cm(styles, "production-planning-recipe-choice")}>
//       <div className={cm(styles, "production-planning-recipe-choice-summary")}>
//         <span>{t("productionPlanning.productionCandidate")}</span>
//         <strong>{label}</strong>
//       </div>
//       <select
//         className={cm(styles, "production-planning-recipe-choice-candidate")}
//         aria-label={t("productionPlanning.productionCandidate")}
//         value={selectedCandidate?.id ?? ""}
//         onChange={(event) => onSelectRecipe(itemId, event.currentTarget.value || null)}
//       >
//         <option value="">{t("productionPlanning.autoRecipe")}</option>
//         {candidates.map((candidate) => (
//           <option key={candidate.id} value={candidate.id}>
//             {resolveProductionPlanningCandidateName(candidate, index, t)}
//           </option>
//         ))}
//       </select>
//       <button
//         type="button"
//         className={cm(styles, "production-planning-icon-text-button production-planning-recipe-choice-compact-auto")}
//         aria-pressed={selectedCandidate === null}
//         onClick={() => onSelectRecipe(itemId, null)}
//       >
//         <LucideRepeat />
//         <span>{t("productionPlanning.autoRecipe")}</span>
//       </button>
//       {recipes.length > 1 && (
//         <button
//           type="button"
//           className={cm(styles, "production-planning-icon-text-button production-planning-recipe-choice-select")}
//           onClick={() => onRequestRecipeSelection(itemId, recipes)}
//         >
//           <LucideListTree />
//           <span>{t("productionPlanning.chooseRecipe")}</span>
//         </button>
//       )}
//     </div>
//   );
// }

// AI-REMOVED 2026-08-29:
// Reason: 生产候选统一下拉框已经直接提供“自动”选项，原宽屏专用自动按钮与其重复。
// Trigger: 模块与系统配方需要进入同一个手动候选控件。
// Evidence: RecipeChoiceControls 现通过 production-planning-recipe-choice-candidate 展示自动、系统配方与模块。
// Replacement: RecipeChoiceControls 内的 candidate select 与紧凑自动按钮。
// Risk: Low；宽屏减少一个重复按钮，自动选择能力仍保留。
// Human Review: Required
//
// Original code:
// {selectedRecipeId !== null && (
//   <button
//     type="button"
//     className={cm(styles, "production-planning-icon-text-button production-planning-recipe-choice-wide-auto")}
//     onClick={() => onSelectRecipe(itemId, null)}
//   >
//     <LucideRepeat />
//     <span>{t("productionPlanning.autoRecipe")}</span>
//   </button>
// )}

// AI-REMOVED 2026-05-24:
// Reason: ledger 树不再生成 item row，旧 item 详情和内嵌 select 无法从当前树表进入。
// Trigger: 用户要求清理旧 item 死路线，配方选择改接现有 RecipePickerDialog。
// Evidence: 碳块目标验收中详情面板进入的是 recipe + targetItemId 行，DOM 中没有旧 select。
// Replacement: ProductionPlanningTreeDetail + RecipeChoiceControls
// Risk: Medium；旧 item 指标卡片不再显示，当前 ledger 详情仍保留端口、关系、配方公式和外部供给按钮。
// Human Review: Required
//
// Original code:
// if (row.kind === "recipe") {
//   ...
// }
//
// const recipes = index.recipesByOutputItem.get(row.itemId) ?? [];
// const total = row.total;
// const producerRow = row.producerIds
//   .map((rowId) => rowById.get(rowId) ?? null)
//   .find((candidate): candidate is ProductionPlanningTreeRecipeRow => candidate?.kind === "recipe") ?? null;
// const demandPerMinute = total?.demandPerMinute ?? row.node.demandPerMinute;
// const suppliedPerMinute = total?.suppliedPerMinute ?? row.node.suppliedPerMinute;
// const producedPerMinute = total?.producedPerMinute ?? row.node.producedPerMinute;
// const unresolvedPerMinute = total?.unresolvedPerMinute ?? row.node.unresolvedPerMinute;
//
// return (
//   <article className={cm(styles, "production-planning-item-detail")}>
//     <div className={cm(styles, "production-planning-item-detail-header")}>
//       <ItemIdentity itemId={row.itemId} index={index} t={t} />
//       <NodeStatus node={row.node} t={t} />
//     </div>
//     <div className={cm(styles, "production-planning-node-metrics")}>
//       <Metric label={t("productionPlanning.demand")} value={formatProductionFlow(demandPerMinute)} />
//       <Metric label={t("productionPlanning.supply")} value={formatProductionFlow(suppliedPerMinute)} tone={suppliedPerMinute > 0 ? "good" : undefined} />
//       <Metric label={t("productionPlanning.produced")} value={formatProductionFlow(producedPerMinute)} />
//       <Metric label={t("productionPlanning.missing")} value={formatProductionFlow(unresolvedPerMinute)} tone={unresolvedPerMinute > 0 ? "bad" : undefined} />
//     </div>
//     ...
//   </article>
// );

function ProductionPlanningTreeRelations({
  groups,
  rowById,
  index,
  onSelectRow,
  t,
}: {
  groups: readonly { readonly label: string; readonly rowIds: readonly string[] }[];
  rowById: ReadonlyMap<string, ProductionPlanningTreeRow>;
  index: ProductionPlanningIndex;
  onSelectRow: (rowId: string) => void;
  t: (key: string) => string;
}) {
  const visibleGroups = groups
    .map((group) => ({
      ...group,
      rows: uniqueProductionPlanningTreeRowIds(group.rowIds)
        .map((rowId) => rowById.get(rowId) ?? null)
        .filter((relatedRow): relatedRow is ProductionPlanningTreeRow => relatedRow !== null),
    }))
    .filter((group) => group.rows.length > 0);

  if (visibleGroups.length === 0) {
    return null;
  }

  return (
    <div className={cm(styles, "production-planning-tree-relations")}>
      {visibleGroups.map((group) => (
        <div key={group.label} className={cm(styles, "production-planning-tree-relation-group")}>
          <span>{group.label}</span>
          <div>
            {group.rows.map((relatedRow) => (
              <button
                key={relatedRow.id}
                type="button"
                className={cm(styles, "production-planning-tree-relation-button")}
                title={resolveProductionPlanningTreeRowTitle(relatedRow, index, t)}
                onClick={() => onSelectRow(relatedRow.id)}
              >
                <ProductionPlanningTreeRelationIdentity row={relatedRow} index={index} t={t} />
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function ProductionPlanningTreeRelationIdentity({
  row,
  index,
  t,
}: {
  row: ProductionPlanningTreeRow;
  index: ProductionPlanningIndex;
  t: (key: string) => string;
}) {
  if (row.isSharedDemandReference || row.isPlantCycleReference) {
    return (
      <>
        <img alt="" src={resolveProductionPlanningItemIconSrc(row.targetItemId, index)} />
        <span>
          {resolveProductionPlanningItemName(row.targetItemId, index, t)}
          {` · ${row.isDeviceMinimumConsumption ? `${t("productionPlanning.minimumConsumption")} · ` : ""}${t(row.isPlantCycleReference ? "productionPlanning.plantCycle" : "productionPlanning.sharedDemand")}`}
        </span>
      </>
    );
  }

  if (isProductionPlanningDeviceMinimumConsumptionRecipeId(row.recipeId)) {
    return (
      <>
        <img alt="" src={resolveProductionPlanningItemIconSrc(row.targetItemId, index)} />
        <span>
          {t("productionPlanning.deviceMinimumConsumptionNode")}
          {` · ${resolveProductionPlanningItemName(row.targetItemId, index, t)}`}
        </span>
      </>
    );
  }

  const recipe = index.recipeById.get(row.recipeId);
  const machine = recipe === undefined ? null : index.entityById.get(recipe.machineId) ?? null;
  const isExternal = isProductionPlanningExternalSupplyRecipeId(row.recipeId);
  const machineId = isExternal ? EXTERNAL_SUPPLY_ENTITY_ID : (recipe?.machineId ?? "");
  const machineName = isExternal
    ? t("productionPlanning.externalSupply")
    : machine === null ? row.recipeId : t(machine.nameKey);
  const iconSrc = isExternal
    ? resolveProductionPlanningExternalSupplyIconSrc()
    : machineId.length > 0
      ? resolveProductionPlanningEntityIconSrc(machineId, index)
      : createEntityIconAssetUrl(undefined);

  return (
    <>
      <img alt="" src={iconSrc} />
      <span>
        {row.isDeviceMinimumConsumption ? `${t("productionPlanning.minimumConsumption")} · ` : ""}
        {machineName}
        {row.targetItemId.length > 0 ? ` · ${resolveProductionPlanningItemName(row.targetItemId, index, t)}` : ""}
      </span>
    </>
  );
}

function RecipeIdentity({
  recipeNode,
  targetItemId,
  displayMode,
  isDeviceMinimumConsumption = false,
  index,
  t,
}: {
  recipeNode: ProductionPlanningRecipeNode;
  targetItemId?: string;
  displayMode: ProductionPlanningDisplayMode;
  isDeviceMinimumConsumption?: boolean;
  index: ProductionPlanningIndex;
  t: (key: string) => string;
}) {
  const module = recipeNode.module;
  const recipe = module === null && recipeNode.recipeId !== null
    ? index.recipeById.get(recipeNode.recipeId)
    : undefined;
  // 2026-11-25：环境占位配方不在 recipeById 中，设备必须从区域附属设备解析。
  const machine = (recipeNode.environmentRange === null
    ? null
    : index.entityById.get(recipeNode.environmentRange.deviceId))
    ?? (recipe === undefined ? null : index.entityById.get(recipe.machineId) ?? null);
  const productItemId = targetItemId ?? recipeNode.targetItemId;
  const isExternal = isProductionPlanningExternalSupplyRecipeId(recipeNode.recipeId ?? "");

  const productName = productItemId.length > 0
    ? resolveProductionPlanningItemName(productItemId, index, t)
    : module !== null
      ? module.name
      : recipe === undefined
        ? recipeNode.recipeId ?? recipeNode.candidateId
        : resolveProductionPlanningRecipeName(recipe, index, t);
  const machineName = isExternal
    ? t("productionPlanning.externalSupply")
    : module !== null
      ? module.name
      : machine === null ? recipeNode.recipeId ?? recipeNode.candidateId : t(machine.nameKey);
  const title = displayMode === "item" ? productName : machineName;
  const normalSubtitle = displayMode === "item" ? machineName : productName;
  const subtitle = isDeviceMinimumConsumption
    ? `${t("productionPlanning.minimumConsumption")} · ${normalSubtitle}`
    : normalSubtitle;
  const iconSrcs = (() => {
    if (displayMode === "item" && productItemId.length > 0) {
      return [resolveProductionPlanningItemIconSrc(productItemId, index)];
    }
    if (isExternal) {
      return [resolveProductionPlanningExternalSupplyIconSrc()];
    }
    if (module !== null) {
      return resolveProductionPlanningModuleIconSrcs(module, index);
    }
    return recipe === undefined && machine === null
      ? [createEntityIconAssetUrl(undefined)]
      : [resolveProductionPlanningEntityIconSrc(machine?.id ?? recipe!.machineId, index)];
  })();

  return (
    <div className={cm(styles, "production-planning-recipe-identity")}>
      <CompositeItemIcon iconSrcs={iconSrcs} size={26} />
      <div>
        <strong>{title}</strong>
        <span>{subtitle}</span>
      </div>
    </div>
  );
}

// AI-REMOVED 2026-09-01:
// Reason: 产线规划模块图标已统一为物品图标数组，文件内单值解析会造成多处实现漂移。
// Trigger: 用户要求模块使用 1～4 个物品组合图标。
// Evidence: production-planning-model.ts 现统一导出 resolveProductionPlanningModuleIconSrcs。
// Replacement: resolveProductionPlanningModuleIconSrcs
// Risk: Low
// Human Review: Required
//
// Original code:
// function resolveProductionPlanningModuleIconSrc(
//   iconId: string,
//   index: ProductionPlanningIndex,
// ): string {
//   if (index.entityById.has(iconId)) {
//     return resolveProductionPlanningEntityIconSrc(iconId, index);
//   }
//
//   return resolveProductionPlanningItemIconSrc(iconId, index);
// }

type MutableProductionPlanningTreeRow = {
  id: string;
  depth: number;
  order: number;
  parentIds: Set<string>;
  childIds: Set<string>;
  demandReferenceIds: Set<string>;
  recipeId: string;
  targetItemId: string;
  recipeNode: ProductionPlanningRecipeNode;
  recipeNodes: ProductionPlanningRecipeNode[];
  total: ProductionPlanningResult["recipeTotals"][number] | null;
  inputItemIds: Set<string>;
  outputItemIds: Set<string>;
  isByproduct: boolean;
  isShared: boolean;
  isSharedDemandReference: boolean;
  isPlantCycle: boolean;
  isPlantCycleReference: boolean;
  isDeviceMinimumConsumption: boolean;
  consumedPerMinute: number;
  sourceRowId: string | null;
};

// AI-REMOVED 2026-05-24:
// Reason: mutable 树表中间态与最终态同步收敛为 ledger row，不再维护 item/recipe union。
// Trigger: 用户要求清理旧 item 死路线并移除节点分类。
// Evidence: ledger 构建器只创建 recipe row；MutableProductionPlanningTreeItemRow 无创建入口。
// Replacement: MutableProductionPlanningTreeRow
// Risk: Medium；需要类型检查覆盖全部 row.kind 分支清理。
// Human Review: Required
//
// Original code:
// type MutableProductionPlanningTreeRow = MutableProductionPlanningTreeItemRow | MutableProductionPlanningTreeRecipeRow;
//
// type MutableProductionPlanningTreeRowBase = {
//   id: string;
//   depth: number;
//   order: number;
//   parentIds: Set<string>;
//   childIds: Set<string>;
// };
//
// type MutableProductionPlanningTreeItemRow = MutableProductionPlanningTreeRowBase & {
//   kind: "item";
//   itemId: string;
//   node: ProductionPlanningItemNode;
//   nodes: ProductionPlanningItemNode[];
//   total: ProductionPlanningResult["itemTotals"][number] | null;
//   producerIds: Set<string>;
//   consumerIds: Set<string>;
//   isByproduct: boolean;
// };
//
// type MutableProductionPlanningTreeRecipeRow = MutableProductionPlanningTreeRowBase & {
//   kind: "recipe";
//   recipeId: string;
//   targetItemId: string;
//   recipeNode: ProductionPlanningRecipeNode;
//   recipeNodes: ProductionPlanningRecipeNode[];
//   total: ProductionPlanningResult["recipeTotals"][number] | null;
//   inputItemIds: Set<string>;
//   outputItemIds: Set<string>;
//   isByproduct: boolean;
// };

// AI-CORRECTION 2026-05-21: buildProductionPlanningTreeRows 现在按 displayMode 分发到两套独立逻辑；
// 物品模式折叠 recipe 行（只保留 item 行），设备模式折叠中间 item 行（只保留 recipe + raw item 行）。
// AI-CORRECTION 2026-05-22: 设备模式也折叠 item 行；树节点定义为“配方设备 + 目标产物”的 unique pair。
// AI-CORRECTION 2026-05-22: 物品/设备模式现在共享同一套 unique pair 树；displayMode 只影响树表外显身份。
// AI-CORRECTION 2026-07-23: 共享供给保持唯一真实节点并在原消费位置生成叶子引用；
// 非共享设备最低消耗则直接复用真实供给节点，只增加最低消耗身份。
export function buildProductionPlanningTreeRows(
  plan: ProductionPlanningResult,
  _displayMode: ProductionPlanningDisplayMode,
): ProductionPlanningTreeRow[] {
  // AI-CORRECTION 2026-05-22:
  // 树表改为先建立物品流 ledger 视图，再生成 pair 行；多输出、共享来源和处置配方不再复用递归 recipe 行的整包 outputs。
  // AI-REMOVED 2026-05-22:
  // Reason: 旧构建器把同一 recipe 的全部 outputs 塞入当前 target pair，导致多输出配方副产物标记污染目标行。
  // Trigger: 用户指出“一个配方出两个物品应该生成两个设备×物品 pair，标记不应打错”。
  // Evidence: 赫铜装备原件链路中“混合池×壤晶废液”被“惰性壤晶废液”的副产物状态污染。
  // Replacement: buildLedgerProductionPlanningTreeRows
  // Risk: Medium；树表结构来源从递归 recipeNode 改为 ledger 关系，流程图仍保留旧路径。
  // Human Review: Required
  //
  // Original code:
  // return buildDeviceProductPairTreeRows(plan);
  return buildLedgerProductionPlanningTreeRows(plan);
}

function buildLedgerProductionPlanningTreeRows(plan: ProductionPlanningResult): ProductionPlanningTreeRow[] {
  const recipeTotals = new Map(plan.recipeTotals.map((total) => [
    total.recipeId ?? total.candidateId,
    total,
  ]));
  const rowById = new Map<string, MutableProductionPlanningTreeRow>();
  const producerRowIdsByItem = new Map<string, Set<string>>();
  const surplusProducerRowIdsByItem = new Map<string, Set<string>>();
  const plantCycleSourceRowIds = new Set<string>();
  const byproductRowIds = new Set<string>();
  let nextOrder = 0;

  const addRowIdByItem = (target: Map<string, Set<string>>, itemId: string, rowId: string) => {
    const existing = target.get(itemId);
    if (existing === undefined) {
      target.set(itemId, new Set([rowId]));
      return;
    }
    existing.add(rowId);
  };

  const ensureRecipeRow = (
    recipeId: string,
    targetItemId: string,
    recipeNode: ProductionPlanningRecipeNode | null,
    rowIdOverride?: string,
  ): MutableProductionPlanningTreeRow => {
    const rowId = rowIdOverride ?? buildProductionPlanningTreeDeviceProductRowId(recipeId, targetItemId);
    const existing = rowById.get(rowId);
    const total = recipeTotals.get(recipeId) ?? null;
    const targetRecipeNode = recipeNode === null
      ? createProductionPlanningSummaryNode(recipeId, total, null, targetItemId)
      : createProductionPlanningTreeTargetedRecipeNode(recipeNode, targetItemId);

    if (existing !== undefined) {
      existing.total = total;
      if (recipeNode === null && existing.recipeNodes.length > 0) {
        if (targetItemId.length > 0) {
          existing.outputItemIds.add(targetItemId);
        }
        return existing;
      }
      if (!existing.recipeNodes.some((candidate) => candidate.id === targetRecipeNode.id)) {
        existing.recipeNodes.push(targetRecipeNode);
        existing.recipeNode = mergeProductionPlanningSummaryNodes(existing.recipeNode, targetRecipeNode);
      }
      if (targetItemId.length > 0) {
        existing.outputItemIds.add(targetItemId);
      }
      for (const input of resolveProductionPlanningRecipeInputPorts(targetRecipeNode)) {
        existing.inputItemIds.add(input.itemId);
      }
      return existing;
    }

    const recipeRow: MutableProductionPlanningTreeRow = {
      id: rowId,
      depth: 0,
      order: nextOrder,
      parentIds: new Set(),
      childIds: new Set(),
      demandReferenceIds: new Set(),
      recipeId,
      targetItemId,
      recipeNode: targetRecipeNode,
      recipeNodes: [targetRecipeNode],
      total,
      inputItemIds: new Set(resolveProductionPlanningRecipeInputPorts(targetRecipeNode).map((input) => input.itemId)),
      outputItemIds: targetItemId.length > 0 ? new Set([targetItemId]) : new Set(),
      isByproduct: false,
      isShared: false,
      isSharedDemandReference: false,
      isPlantCycle: false,
      isPlantCycleReference: false,
      isDeviceMinimumConsumption: false,
      consumedPerMinute: 0,
      sourceRowId: null,
    };
    nextOrder += 1;
    rowById.set(rowId, recipeRow);
    return recipeRow;
  };

  const ensureExternalSupplyRow = (node: ProductionPlanningItemNode): MutableProductionPlanningTreeRow | null => {
    const perMinute = resolveProductionPlanningExternalSupplyPerMinute(node);
    if (perMinute <= PRODUCTION_PLANNING_EPSILON) {
      return null;
    }

    const recipeNode = createProductionPlanningExternalSupplyRecipeNode(node, perMinute);
    return ensureRecipeRow(recipeNode.recipeId ?? recipeNode.candidateId, recipeNode.targetItemId, recipeNode);
  };

  const registerRecipeOutputs = (recipeNode: ProductionPlanningRecipeNode) => {
    for (const output of recipeNode.outputs) {
      if (output.perMinute <= PRODUCTION_PLANNING_EPSILON) {
        continue;
      }
      const row = ensureRecipeRow(recipeNode.recipeId ?? recipeNode.candidateId, output.itemId, recipeNode);
      if (!isProductionPlanningDisposalRecipeId(row.recipeId) && !isProductionPlanningExternalSupplyRecipeId(row.recipeId)) {
        addRowIdByItem(producerRowIdsByItem, output.itemId, row.id);
        if (output.itemId !== recipeNode.targetItemId) {
          addRowIdByItem(surplusProducerRowIdsByItem, output.itemId, row.id);
          if (plan.byproductItemIds.has(output.itemId)) {
            byproductRowIds.add(row.id);
          }
        }
      }
    }
  };

  const collectRowsFromItemNode = (node: ProductionPlanningItemNode): void => {
    // AI-REMOVED 2026-05-22:
    // Reason: 外部供给不是联产 surplus 来源，不能进入 producerRowIdsByItem，否则后续 supply.surplus 边会误连外部源。
    // Trigger: ledger 树需要区分 finite/infinite external supply 与 reusable byproduct output。
    // Evidence: connectItemSources 已对 node.supply.manual / node.supply.infinite 直接创建外部供给边；surplus 来源只应来自生产配方输出。
    // Replacement: ensureExternalSupplyRow(node)
    // Risk: Low；外部供给仍会在直接供给关系中显示，只是不再作为副产物来源。
    // Human Review: Required
    //
    // Original code:
    // const externalRow = ensureExternalSupplyRow(node);
    // if (externalRow !== null) {
    //   addProducerRowId(node.itemId, externalRow.id);
    // }
    ensureExternalSupplyRow(node);

    if (node.recipeNode === null) {
      return;
    }

    registerRecipeOutputs(node.recipeNode);
    for (const child of node.recipeNode.inputItems) {
      collectRowsFromItemNode(child);
    }
    for (const child of node.recipeNode.deviceMinimumConsumptionItems) {
      collectRowsFromItemNode(child);
    }
  };

  for (const root of plan.roots) {
    collectRowsFromItemNode(root);
  }

  for (const total of plan.recipeTotals) {
    const targetItemIds = total.outputs.length > 0
      ? total.outputs.map((output) => output.itemId)
      : total.inputs.slice(0, 1).map((input) => input.itemId);

    for (const targetItemId of targetItemIds) {
      const row = ensureRecipeRow(total.recipeId ?? total.candidateId, targetItemId, null);
      for (const input of total.inputs) {
        row.inputItemIds.add(input.itemId);
      }
      row.outputItemIds.add(targetItemId);
      if (
        total.outputs.some((output) => output.itemId === targetItemId)
        && !isProductionPlanningDisposalRecipeId(total.recipeId ?? total.candidateId)
      ) {
        addRowIdByItem(producerRowIdsByItem, targetItemId, row.id);
      }
    }
  }

  const addProducerEdges = (
    parentRow: MutableProductionPlanningTreeRow,
    itemId: string,
    producerRowIdsByItemMap: ReadonlyMap<string, ReadonlySet<string>>,
  ) => {
    const producerRowIds = producerRowIdsByItemMap.get(itemId);
    if (producerRowIds === undefined) {
      return;
    }

    for (const producerRowId of producerRowIds) {
      addProductionPlanningTreeEdge(rowById, parentRow.id, producerRowId);
    }
  };

  const connectItemSources = (
    node: ProductionPlanningItemNode,
    parentRow: MutableProductionPlanningTreeRow,
  ): void => {
    parentRow.inputItemIds.add(node.itemId);

    const externalRow = ensureExternalSupplyRow(node);
    if (externalRow !== null) {
      addProductionPlanningTreeEdge(rowById, parentRow.id, externalRow.id);
    }

    if (node.supply.surplus > PRODUCTION_PLANNING_EPSILON) {
      addProducerEdges(parentRow, node.itemId, surplusProducerRowIdsByItem);
    }

    if (node.isCycleSource && !node.blockedByCycle && node.supply.cycle <= PRODUCTION_PLANNING_EPSILON) {
      addProducerEdges(parentRow, node.itemId, producerRowIdsByItem);
      for (const rowId of producerRowIdsByItem.get(node.itemId) ?? []) {
        plantCycleSourceRowIds.add(rowId);
      }
    }

    if (node.recipeNode !== null) {
      const childRow = ensureRecipeRow(
        node.recipeNode.recipeId ?? node.recipeNode.candidateId,
        node.recipeNode.targetItemId,
        node.recipeNode,
      );
      addProductionPlanningTreeEdge(rowById, parentRow.id, childRow.id);
      connectRecipeInputs(node.recipeNode);
    }
  };

  function connectRecipeInputs(recipeNode: ProductionPlanningRecipeNode): void {
    const parentRow = ensureRecipeRow(
      recipeNode.recipeId ?? recipeNode.candidateId,
      recipeNode.targetItemId,
      recipeNode,
    );
    for (const child of recipeNode.inputItems) {
      connectItemSources(child, parentRow);
    }
    for (const [index, input] of recipeNode.deviceMinimumConsumptionInputs.entries()) {
      const consumptionItem = recipeNode.deviceMinimumConsumptionItems[index];
      if (consumptionItem === undefined) {
        continue;
      }

      const consumptionNode = createProductionPlanningTreeDeviceMinimumConsumptionRecipeNode(recipeNode, input);
      const consumptionRow = ensureRecipeRow(
        consumptionNode.recipeId ?? consumptionNode.candidateId,
        input.itemId,
        consumptionNode,
        `${parentRow.id}:device-minimum-consumption:${input.itemId}`,
      );
      addProductionPlanningTreeEdge(rowById, parentRow.id, consumptionRow.id);
      if (
        consumptionItem.isCycleSource
        && consumptionItem.itemId === recipeNode.targetItemId
      ) {
        addProductionPlanningTreeEdge(rowById, consumptionRow.id, parentRow.id);
      } else {
        connectItemSources(consumptionItem, consumptionRow);
      }
    }
  }

  for (const root of plan.roots) {
    if (root.recipeNode !== null) {
      connectRecipeInputs(root.recipeNode);
    } else {
      ensureExternalSupplyRow(root);
    }
  }

  markLedgerByproductRows(rowById, byproductRowIds);
  connectDisposalRowsToByproductSources(rowById, surplusProducerRowIdsByItem, plan, nextOrder);
  connectWaterPurifierRowToSewageSources(rowById, surplusProducerRowIdsByItem, plan);
  const rootSourceRowIds = new Set<string>();
  for (const root of plan.roots) {
    if (resolveProductionPlanningExternalSupplyPerMinute(root) > PRODUCTION_PLANNING_EPSILON) {
      rootSourceRowIds.add(buildProductionPlanningTreeDeviceProductRowId(
        buildProductionPlanningExternalSupplyRecipeId(root.itemId),
        root.itemId,
      ));
    }
    if (root.recipeNode !== null) {
      rootSourceRowIds.add(buildProductionPlanningTreeDeviceProductRowId(
        root.recipeNode.recipeId ?? root.recipeNode.candidateId,
        root.recipeNode.targetItemId,
      ));
    }
  }
  normalizeProductionPlanningTreePlantCycles(rowById, rootSourceRowIds, plantCycleSourceRowIds);
  normalizeProductionPlanningTreeDemandRows(rowById, rootSourceRowIds);

  const rootRowIds = new Set(
    Array.from(rowById.values())
      .filter((row) => row.parentIds.size !== 1)
      .map((row) => row.id),
  );

  return finalizeProductionPlanningTreeRows(rowById, rootRowIds);
}

/** 先把自持循环投影为有限树；循环外入口保留真实节点，内部闭合边用循环引用表达。 */
function normalizeProductionPlanningTreePlantCycles(
  rowById: Map<string, MutableProductionPlanningTreeRow>,
  rootSourceRowIds: ReadonlySet<string>,
  plantCycleSourceRowIds: ReadonlySet<string>,
): void {
  const collectReachable = (startId: string, direction: "parentIds" | "childIds"): Set<string> => {
    const result = new Set<string>();
    const pending = [startId];
    while (pending.length > 0) {
      const id = pending.pop()!;
      if (result.has(id)) continue;
      result.add(id);
      for (const nextId of rowById.get(id)?.[direction] ?? []) pending.push(nextId);
    }
    return result;
  };
  const processed = new Set<string>();
  let nextOrder = Math.max(0, ...Array.from(rowById.values()).map((row) => row.order + 1));
  // 在修改连边前找齐循环分量，避免前一个循环的投影影响后续识别。
  const components: Set<string>[] = [];
  for (const sourceId of plantCycleSourceRowIds) {
    if (processed.has(sourceId)) continue;
    const descendants = collectReachable(sourceId, "childIds");
    const ancestors = collectReachable(sourceId, "parentIds");
    const component = new Set(Array.from(descendants).filter((id) => ancestors.has(id)));
    if (component.size < 2) continue;
    for (const id of component) processed.add(id);
    components.push(component);
  }

  for (const component of components) {
    const rows = Array.from(component, (id) => rowById.get(id)!).sort(compareMutableProductionPlanningTreeRows);
    const entryIds = new Set(rows.filter((row) => rootSourceRowIds.has(row.id)
      || Array.from(row.parentIds).some((id) => !component.has(id))).map((row) => row.id));
    const visited = new Set<string>();
    const visit = (row: MutableProductionPlanningTreeRow): void => {
      if (visited.has(row.id)) return;
      visited.add(row.id);
      row.isPlantCycle = true;
      for (const childId of Array.from(row.childIds)) {
        if (!component.has(childId)) continue;
        const child = rowById.get(childId)!;
        if (!entryIds.has(childId) && !visited.has(childId)) {
          visit(child);
          continue;
        }
        const reference = createProductionPlanningTreeDemandReferenceRow({
          parentRow: row, sourceRow: child,
          consumedPerMinute: resolveProductionPlanningTreeRowConsumedPerMinute(row, child.targetItemId),
          isDeviceMinimumConsumption: false, isPlantCycleReference: true, order: nextOrder++,
        });
        removeProductionPlanningTreeEdge(rowById, row.id, child.id);
        rowById.set(reference.id, reference);
        addProductionPlanningTreeEdge(rowById, row.id, reference.id);
        child.demandReferenceIds.add(reference.id);
      }
    };
    for (const row of rows) if (entryIds.has(row.id)) visit(row);
    for (const row of rows) visit(row);
  }
}

function normalizeProductionPlanningTreeDemandRows(
  rowById: Map<string, MutableProductionPlanningTreeRow>,
  rootSourceRowIds: ReadonlySet<string>,
): void {
  let nextOrder = Math.max(0, ...Array.from(rowById.values()).map((row) => row.order + 1));
  const minimumRowsReplacedBySharedReferences = new Set<string>();
  const sharedSourceRows = Array.from(rowById.values()).filter((row) => {
    if (isProductionPlanningDeviceMinimumConsumptionRecipeId(row.recipeId)) {
      return false;
    }

    const hasSelfMinimumConsumption = Array.from(row.parentIds).some((parentId) => {
      const parent = rowById.get(parentId);
      return parent !== undefined
        && isProductionPlanningDeviceMinimumConsumptionRecipeId(parent.recipeId)
        && parent.parentIds.has(row.id);
    });
    return row.parentIds.size > 1
      || (rootSourceRowIds.has(row.id) && row.parentIds.size > 0)
      || hasSelfMinimumConsumption;
  });

  for (const sourceRow of sharedSourceRows) {
    sourceRow.isShared = true;
    for (const parentId of Array.from(sourceRow.parentIds)) {
      const parentRow = rowById.get(parentId);
      if (parentRow === undefined) {
        continue;
      }

      const isMinimumConsumption = isProductionPlanningDeviceMinimumConsumptionRecipeId(parentRow.recipeId);
      const demandParentIds = isMinimumConsumption ? Array.from(parentRow.parentIds) : [parentRow.id];
      const consumedPerMinute = resolveProductionPlanningTreeRowConsumedPerMinute(
        parentRow,
        sourceRow.targetItemId,
      );

      removeProductionPlanningTreeEdge(rowById, parentRow.id, sourceRow.id);
      for (const demandParentId of demandParentIds) {
        const demandParent = rowById.get(demandParentId);
        if (demandParent === undefined) {
          continue;
        }

        const referenceRow = createProductionPlanningTreeDemandReferenceRow({
          parentRow: demandParent,
          sourceRow,
          consumedPerMinute,
          isDeviceMinimumConsumption: isMinimumConsumption,
          order: nextOrder,
        });
        nextOrder += 1;
        rowById.set(referenceRow.id, referenceRow);
        addProductionPlanningTreeEdge(rowById, demandParent.id, referenceRow.id);
        sourceRow.demandReferenceIds.add(referenceRow.id);
      }

      if (isMinimumConsumption) {
        minimumRowsReplacedBySharedReferences.add(parentRow.id);
      }
    }
  }

  for (const minimumRow of Array.from(rowById.values())) {
    if (!isProductionPlanningDeviceMinimumConsumptionRecipeId(minimumRow.recipeId)) {
      continue;
    }

    const hostParentIds = Array.from(minimumRow.parentIds);
    const sourceChildIds = Array.from(minimumRow.childIds);
    if (
      sourceChildIds.length === 0
      && !minimumRowsReplacedBySharedReferences.has(minimumRow.id)
    ) {
      continue;
    }

    for (const hostParentId of hostParentIds) {
      removeProductionPlanningTreeEdge(rowById, hostParentId, minimumRow.id);
    }

    for (const sourceChildId of sourceChildIds) {
      const sourceRow = rowById.get(sourceChildId);
      if (sourceRow === undefined) {
        continue;
      }

      removeProductionPlanningTreeEdge(rowById, minimumRow.id, sourceRow.id);
      sourceRow.isDeviceMinimumConsumption = true;
      sourceRow.consumedPerMinute = resolveProductionPlanningTreeRowConsumedPerMinute(
        minimumRow,
        sourceRow.targetItemId,
      );
      for (const hostParentId of hostParentIds) {
        addProductionPlanningTreeEdge(rowById, hostParentId, sourceRow.id);
      }
    }

    if (sourceChildIds.length > 0 || minimumRowsReplacedBySharedReferences.has(minimumRow.id)) {
      rowById.delete(minimumRow.id);
    }
  }
}

// AI-REMOVED 2026-10-16:
// Reason: 需求引用扩展为共享与植物循环两种语义，统一构建器以避免重复树行和配方节点逻辑。
// Trigger: 单线植物回流被错误标记为共享需求。
// Evidence: 原构建器固定 isSharedDemandReference=true，无法表达循环内部引用。
// Replacement: createProductionPlanningTreeDemandReferenceRow / createProductionPlanningTreeDemandRecipeNode
// Risk: Low；引用流量与来源导航保持原语义。
// Human Review: Required
//
// Original code:
// function createProductionPlanningTreeSharedDemandReferenceRow({
//   parentRow,
//   sourceRow,
//   consumedPerMinute,
//   isDeviceMinimumConsumption,
//   order,
// }: {
//   parentRow: MutableProductionPlanningTreeRow;
//   sourceRow: MutableProductionPlanningTreeRow;
//   consumedPerMinute: number;
//   isDeviceMinimumConsumption: boolean;
//   order: number;
// }): MutableProductionPlanningTreeRow {
//   const recipeId = `${SHARED_DEMAND_RECIPE_ID_PREFIX}${sourceRow.recipeId}`;
//   const rowId = `${parentRow.id}:${recipeId}:target:${sourceRow.targetItemId}:${isDeviceMinimumConsumption ? "minimum" : "input"}`;
//   const recipeNode = createProductionPlanningTreeSharedDemandRecipeNode(
//     rowId,
//     recipeId,
//     sourceRow.targetItemId,
//     consumedPerMinute,
//   );
//   // AI-REMOVED 2026-08-29:
//   // Reason: 编辑目标匹配到错误的 recipeId 字段并生成了无效调用语法，且此作用域不存在 total。
//   // Trigger: 将模块汇总节点的 recipeId 改为可空真实配方 ID。
//   // Evidence: TypeScript 调用参数位置不能使用 recipeId: total.recipeId。
//   // Replacement: 上方位置参数 recipeId；真正的汇总节点赋值位于 createProductionPlanningTreeSyntheticRecipeNode。
//   // Risk: Low
//   // Human Review: Required
//   //
//   // Original code:
//   // recipeId: total.recipeId,
//
//   return {
//     id: rowId,
//     depth: 0,
//     order,
//     parentIds: new Set(),
//     childIds: new Set(),
//     demandReferenceIds: new Set(),
//     recipeId,
//     targetItemId: sourceRow.targetItemId,
//     recipeNode,
//     recipeNodes: [recipeNode],
//     total: null,
//     inputItemIds: new Set([sourceRow.targetItemId]),
//     outputItemIds: new Set(),
//     isByproduct: false,
//     isShared: false,
//     isSharedDemandReference: true,
//     isDeviceMinimumConsumption,
//     consumedPerMinute,
//     sourceRowId: sourceRow.id,
//   };
// }
//
// function createProductionPlanningTreeSharedDemandRecipeNode(
//   rowId: string,
//   recipeId: string,
//   itemId: string,
//   consumedPerMinute: number,
// ): ProductionPlanningRecipeNode {
//   return {
//     id: `${rowId}:recipe-node`,
//     kind: "recipe",
//     candidateId: recipeId,
//     candidateSourceType: "system-recipe",
//     module: null,
//     recipeId,
//     targetItemId: itemId,
//     durationSeconds: 0,
//     cyclesPerMinute: 0,
//     deviceCount: 0,
//     inputs: [{
//       id: `${rowId}:input:${itemId}`,
//       itemId,
//       perMinute: consumedPerMinute,
//     }],
//     deviceMinimumConsumptionInputs: [],
//     outputs: [],
//     inputItems: [],
//     deviceMinimumConsumptionItems: [],
//   };
// }

function createProductionPlanningTreeDemandReferenceRow({
  parentRow,
  sourceRow,
  consumedPerMinute,
  isDeviceMinimumConsumption,
  isPlantCycleReference = false,
  order,
}: {
  parentRow: MutableProductionPlanningTreeRow;
  sourceRow: MutableProductionPlanningTreeRow;
  consumedPerMinute: number;
  isDeviceMinimumConsumption: boolean;
  isPlantCycleReference?: boolean;
  order: number;
}): MutableProductionPlanningTreeRow {
  const recipeId = `${isPlantCycleReference ? "plant-cycle:" : SHARED_DEMAND_RECIPE_ID_PREFIX}${sourceRow.recipeId}`;
  const rowId = `${parentRow.id}:${recipeId}:target:${sourceRow.targetItemId}:${isDeviceMinimumConsumption ? "minimum" : "input"}`;
  const recipeNode = createProductionPlanningTreeDemandRecipeNode(
    rowId,
    recipeId,
    sourceRow.targetItemId,
    consumedPerMinute,
  );
  // AI-REMOVED 2026-08-29:
  // Reason: 编辑目标匹配到错误的 recipeId 字段并生成了无效调用语法，且此作用域不存在 total。
  // Trigger: 将模块汇总节点的 recipeId 改为可空真实配方 ID。
  // Evidence: TypeScript 调用参数位置不能使用 recipeId: total.recipeId。
  // Replacement: 上方位置参数 recipeId；真正的汇总节点赋值位于 createProductionPlanningTreeSyntheticRecipeNode。
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // recipeId: total.recipeId,

  return {
    id: rowId,
    depth: 0,
    order,
    parentIds: new Set(),
    childIds: new Set(),
    demandReferenceIds: new Set(),
    recipeId,
    targetItemId: sourceRow.targetItemId,
    recipeNode,
    recipeNodes: [recipeNode],
    total: null,
    inputItemIds: new Set([sourceRow.targetItemId]),
    outputItemIds: new Set(),
    isByproduct: false,
    isShared: false,
    isSharedDemandReference: !isPlantCycleReference,
    isPlantCycle: isPlantCycleReference,
    isPlantCycleReference,
    isDeviceMinimumConsumption,
    consumedPerMinute,
    sourceRowId: sourceRow.id,
  };
}

function createProductionPlanningTreeDemandRecipeNode(
  rowId: string,
  recipeId: string,
  itemId: string,
  consumedPerMinute: number,
): ProductionPlanningRecipeNode {
  return {
    id: `${rowId}:recipe-node`,
    kind: "recipe",
    candidateId: recipeId,
    candidateSourceType: "system-recipe",
    module: null,
    recipeId,
    probabilityGroup: null,
    environmentRange: null,
    targetItemId: itemId,
    durationSeconds: 0,
    cyclesPerMinute: 0,
    deviceCount: 0,
    inputs: [{
      id: `${rowId}:input:${itemId}`,
      itemId,
      perMinute: consumedPerMinute,
    }],
    deviceMinimumConsumptionInputs: [],
    outputs: [],
    inputItems: [],
    deviceMinimumConsumptionItems: [],
  };
}

function resolveProductionPlanningTreeRowConsumedPerMinute(
  row: MutableProductionPlanningTreeRow,
  itemId: string,
): number {
  return resolveProductionPlanningRecipeInputPorts(row.recipeNode)
    .find((input) => input.itemId === itemId)?.perMinute
    ?? row.recipeNode.inputs.find((input) => input.itemId === itemId)?.perMinute
    ?? row.total?.inputs.find((input) => input.itemId === itemId)?.perMinute
    ?? 0;
}

function createProductionPlanningTreeTargetedRecipeNode(
  recipeNode: ProductionPlanningRecipeNode,
  targetItemId: string,
): ProductionPlanningRecipeNode {
  if (recipeNode.targetItemId === targetItemId) {
    return recipeNode;
  }

  return {
    ...recipeNode,
    id: `${recipeNode.id}:target:${targetItemId}`,
    targetItemId,
  };
}

function markLedgerByproductRows(
  rowById: ReadonlyMap<string, MutableProductionPlanningTreeRow>,
  byproductRowIds: ReadonlySet<string>,
): void {
  for (const row of rowById.values()) {
    row.isByproduct = byproductRowIds.has(row.id) || isProductionPlanningDisposalRecipeId(row.recipeId);
  }
}

function connectDisposalRowsToByproductSources(
  rowById: Map<string, MutableProductionPlanningTreeRow>,
  producerRowIdsByItem: ReadonlyMap<string, ReadonlySet<string>>,
  plan: ProductionPlanningResult,
  nextOrderStart: number,
): void {
  let nextOrder = nextOrderStart;

  for (const row of Array.from(rowById.values())) {
    if (!isProductionPlanningDisposalRecipeId(row.recipeId)) {
      continue;
    }

    const itemId = row.targetItemId || row.recipeNode.inputs[0]?.itemId || row.total?.inputs[0]?.itemId || "";
    if (itemId.length === 0 || !plan.byproductItemIds.has(itemId)) {
      continue;
    }

    const producerRowIds = producerRowIdsByItem.get(itemId);
    if (producerRowIds === undefined) {
      continue;
    }

    for (const producerRowId of producerRowIds) {
      const producerRow = rowById.get(producerRowId);
      if (producerRow === undefined || producerRow.id === row.id) {
        continue;
      }

      if (producerRow.parentIds.size === 0) {
        addProductionPlanningTreeEdge(rowById, row.id, producerRow.id);
        producerRow.isByproduct = true;
        continue;
      }

      const cloneRowId = buildProductionPlanningTreeDisposalSourceRowId(row.id, producerRow.id);
      if (rowById.has(cloneRowId)) {
        addProductionPlanningTreeEdge(rowById, row.id, cloneRowId);
        continue;
      }

      const cloneRow: MutableProductionPlanningTreeRow = {
        id: cloneRowId,
        depth: 0,
        order: nextOrder,
        parentIds: new Set(),
        childIds: new Set(),
        demandReferenceIds: new Set(),
        recipeId: producerRow.recipeId,
        targetItemId: producerRow.targetItemId,
        recipeNode: producerRow.recipeNode,
        recipeNodes: [...producerRow.recipeNodes],
        total: producerRow.total,
        inputItemIds: new Set(producerRow.inputItemIds),
        outputItemIds: new Set([producerRow.targetItemId]),
        isByproduct: true,
        isShared: false,
        isSharedDemandReference: false,
        isPlantCycle: false,
        isPlantCycleReference: false,
        isDeviceMinimumConsumption: false,
        consumedPerMinute: 0,
        sourceRowId: null,
      };
      nextOrder += 1;
      rowById.set(cloneRowId, cloneRow);
      addProductionPlanningTreeEdge(rowById, row.id, cloneRow.id);
    }
  }
}

function connectWaterPurifierRowToSewageSources(
  rowById: Map<string, MutableProductionPlanningTreeRow>,
  producerRowIdsByItem: ReadonlyMap<string, ReadonlySet<string>>,
  plan: ProductionPlanningResult,
): void {
  const sewageItemId = "item_liquid_sewage";
  // 只要仍有污水需要处置，就维持“废水处理机 -> 污水来源”的现有树关系。
  if (plan.byproductItemIds.has(sewageItemId)) {
    return;
  }

  const waterPurifierRow = Array.from(rowById.values()).find((row) => (
    row.recipeId === WATER_PURIFIER_BYPRODUCT_RECIPE_ID
    && row.recipeNode.inputs.some((input) => (
      input.itemId === sewageItemId && input.perMinute > PRODUCTION_PLANNING_EPSILON
    ))
  ));
  const producerRowIds = producerRowIdsByItem.get(sewageItemId);
  if (waterPurifierRow === undefined || producerRowIds === undefined) {
    return;
  }

  let nextOrder = Math.max(0, ...Array.from(rowById.values()).map((row) => row.order + 1));
  for (const producerRowId of producerRowIds) {
    const producerRow = rowById.get(producerRowId);
    if (producerRow === undefined || producerRow.id === waterPurifierRow.id) {
      continue;
    }

    if (producerRow.parentIds.size === 0) {
      addProductionPlanningTreeEdge(rowById, waterPurifierRow.id, producerRow.id);
      continue;
    }

    const cloneRowId = buildProductionPlanningTreeWaterPurifierSourceRowId(
      waterPurifierRow.id,
      producerRow.id,
    );
    if (rowById.has(cloneRowId)) {
      addProductionPlanningTreeEdge(rowById, waterPurifierRow.id, cloneRowId);
      continue;
    }

    const cloneRow: MutableProductionPlanningTreeRow = {
      id: cloneRowId,
      depth: 0,
      order: nextOrder,
      parentIds: new Set(),
      childIds: new Set(),
      demandReferenceIds: new Set(),
      recipeId: producerRow.recipeId,
      targetItemId: producerRow.targetItemId,
      recipeNode: producerRow.recipeNode,
      recipeNodes: [...producerRow.recipeNodes],
      total: producerRow.total,
      inputItemIds: new Set(producerRow.inputItemIds),
      outputItemIds: new Set(producerRow.outputItemIds),
      isByproduct: producerRow.isByproduct,
      isShared: false,
      isSharedDemandReference: false,
      isPlantCycle: false,
      isPlantCycleReference: false,
      isDeviceMinimumConsumption: false,
      consumedPerMinute: 0,
      sourceRowId: null,
    };
    nextOrder += 1;
    rowById.set(cloneRowId, cloneRow);
    addProductionPlanningTreeEdge(rowById, waterPurifierRow.id, cloneRow.id);
  }
}

function isProductionPlanningDisposalRecipeId(recipeId: string): boolean {
  return recipeId.startsWith("r_dumper_void_") || recipeId.startsWith("r_chrono_wastewater_treatment");
}

function buildProductionPlanningTreeDisposalSourceRowId(disposalRowId: string, producerRowId: string): string {
  return `disposal-source:${disposalRowId}:${producerRowId}`;
}

function buildProductionPlanningTreeWaterPurifierSourceRowId(
  waterPurifierRowId: string,
  producerRowId: string,
): string {
  return `water-purifier-source:${waterPurifierRowId}:${producerRowId}`;
}

// AI-REMOVED 2026-05-23:
// Reason: ledger 树构建器(buildLedgerProductionPlanningTreeRows)已接管全部树表行生成
// Trigger: 清理死代码（kind=item 遗留来源）
// Replacement: buildLedgerProductionPlanningTreeRows
// Risk: Low
// Human Review: Not Required


// AI-REMOVED 2026-05-24:
// Reason: 详情面板关系改用 childIds/parentIds，不再需要 jumpMap 单值映射
// Trigger: 用户指出 jumpMap 是单值映射，表达不了多来源
// Evidence: ProductionPlanningTreeDetail 中的 resolveRelatedRowIds 已替换为 row.childIds / row.parentIds
// Replacement: row.childIds / row.parentIds
// Risk: Low
// Human Review: Not Required
//
// Original code:
// type ProductionPlanningTreeJumpMap = ReadonlyMap<string, string>;
//
// function buildProductionPlanningTreeJumpMap(
//   plan: ProductionPlanningResult,
//   _displayMode: ProductionPlanningDisplayMode,
// ): ProductionPlanningTreeJumpMap {
//   const map = new Map<string, string>();
//   const mapExternalSupply = (node: ProductionPlanningItemNode): void => {
//     if (resolveProductionPlanningExternalSupplyPerMinute(node) <= PRODUCTION_PLANNING_EPSILON || node.recipeNode !== null) {
//       return;
//     }
//     map.set(
//       buildProductionPlanningTreeItemJumpKey(node.itemId),
//       buildProductionPlanningTreeDeviceProductRowId(buildProductionPlanningExternalSupplyRecipeId(node.itemId), node.itemId),
//     );
//   };
//   const walkRecipes = (recipeNode: ProductionPlanningRecipeNode): void => {
//     for (const output of recipeNode.outputs) {
//       map.set(
//         buildProductionPlanningTreeItemJumpKey(output.itemId),
//         buildProductionPlanningTreeDeviceProductRowId(recipeNode.recipeId, output.itemId),
//       );
//     }
//     for (const child of recipeNode.inputItems) {
//       if (child.recipeNode !== null) {
//         map.set(
//           buildProductionPlanningTreeItemJumpKey(child.itemId),
//           buildProductionPlanningTreeDeviceProductRowId(child.recipeNode.recipeId, child.recipeNode.targetItemId),
//         );
//         walkRecipes(child.recipeNode);
//       } else {
//         mapExternalSupply(child);
//       }
//     }
//   };
//   for (const root of plan.roots) {
//     if (root.recipeNode !== null) {
//       walkRecipes(root.recipeNode);
//     } else {
//       mapExternalSupply(root);
//     }
//   }
//   return map;
// }

function finalizeProductionPlanningTreeRows(
  rowById: ReadonlyMap<string, MutableProductionPlanningTreeRow>,
  rootRowIds: ReadonlySet<string>,
): ProductionPlanningTreeRow[] {
  const result: ProductionPlanningTreeRow[] = [];
  const emittedRowIds = new Set<string>();
  const orderedRows = Array.from(rowById.values()).sort(compareMutableProductionPlanningTreeRows);

  const emitRow = (row: MutableProductionPlanningTreeRow, depth: number) => {
    if (emittedRowIds.has(row.id)) {
      return;
    }

    emittedRowIds.add(row.id);
    result.push(finalizeProductionPlanningTreeRow(row, depth, rowById));

    const childRows = Array.from(row.childIds)
      .map((childId) => rowById.get(childId) ?? null)
      .filter((childRow): childRow is MutableProductionPlanningTreeRow => childRow !== null && childRow.parentIds.size === 1)
      .sort(compareMutableProductionPlanningTreeRows);
    for (const childRow of childRows) {
      emitRow(childRow, depth + 1);
    }
  };

  for (const row of orderedRows) {
    if (rootRowIds.has(row.id)) {
      emitRow(row, 0);
    }
  }

  for (const row of orderedRows) {
    emitRow(row, 0);
  }

  return result;
}

function resolveProductionPlanningRecipeDisplayFlow(row: ProductionPlanningTreeRow): number {
  const itemId = resolveProductionPlanningRecipeDisplayItemId(row);
  if (itemId !== null) {
    const outputPort = row.total?.outputs.find((port) => port.itemId === itemId)
      ?? row.recipeNode.outputs.find((port) => port.itemId === itemId);
    if (outputPort !== undefined) {
      return outputPort.perMinute;
    }
  }

  return row.total?.outputs[0]?.perMinute
    ?? row.recipeNode.outputs[0]?.perMinute
    ?? row.total?.inputs[0]?.perMinute
    ?? row.recipeNode.inputs[0]?.perMinute
    ?? row.total?.cyclesPerMinute
    ?? row.recipeNode.cyclesPerMinute;
}

function resolveProductionPlanningRecipeDisplayItemId(row: ProductionPlanningTreeRow): string | null {
  if (
    row.recipeNode.targetItemId.length > 0
    && (row.outputItemIds.includes(row.recipeNode.targetItemId)
      || row.total?.outputs.some((port) => port.itemId === row.recipeNode.targetItemId)
      || row.recipeNode.outputs.some((port) => port.itemId === row.recipeNode.targetItemId))
  ) {
    return row.recipeNode.targetItemId;
  }

  return row.outputItemIds[0]
    ?? row.total?.outputs[0]?.itemId
    ?? row.recipeNode.outputs[0]?.itemId
    ?? row.total?.inputs[0]?.itemId
    ?? row.recipeNode.inputs[0]?.itemId
    ?? null;
}

function resolveProductionPlanningLogisticsKind(
  itemId: string,
  index: ProductionPlanningIndex,
): LogisticsKind {
  const tags = index.itemById.get(itemId)?.tags ?? [];
  return tags.includes("liquid") || tags.includes("gas")
    ? LOGISTICS_KIND.pipe
    : LOGISTICS_KIND.belt;
}

function resolveProductionPlanningLogisticsThroughput(kind: LogisticsKind): number {
  const secondsPerCell = kind === LOGISTICS_KIND.pipe
    ? PIPE_TRANSPORT_DURATION_SECONDS
    : BELT_TRANSPORT_DURATION_SECONDS;
  // AI-CORRECTION 2026-07-30: 回滚 — 单件配方下 itemsPerCycle 恢复为 1。
  const itemsPerCycle = 1;
  return (60 * itemsPerCycle) / secondsPerCell;
}

/*
AI-REMOVED 2026-07-23:
Reason: 仅用周期倒数计算吞吐会在管道改为 1 秒双件配方后错误显示为 60/min。
Trigger: 用户确认管道最高速度为 2/s，生产规划中的物流需求必须继续按 120/min 计算。
Evidence: PIPE_TRANSPORT_DURATION_SECONDS=1，管道高优先级配方每周期运输 2 件。
Replacement: resolveProductionPlanningLogisticsThroughput 按物流类型乘以 itemsPerCycle。
Risk: Low；只修正规划界面的管道吞吐展示与数量估算。
Human Review: Required
// AI-CORRECTION 2026-07-30: 回滚 — 恢复 PIPE_TRANSPORT_DURATION_SECONDS=0.5 + 单件配方。
// itemsPerCycle 恢复为 1，吞吐 = 60 * 1 / 0.5 = 120/min。

Original code:
return 60 / secondsPerCell;
*/

/*
AI-REMOVED 2026-05-21:
Reason: 速率列改为可读的设备数、主产量和物流需求三段式展示，旧字符串把配方循环次数显示成 `/min`，容易被误解为物品产量。
Trigger: 用户要求速率列显示为 `设备数[设备图标] · 产量/min · 物流数[传送带/管道图标]`，界面单位只保留 `/min`。
Evidence: ProductionPlanningTreeRowRate 现在直接渲染结构化 JSX，并按主产物速率计算向上取整的物流数量。
Replacement: ProductionPlanningTreeRowRate / resolveProductionPlanningRecipeDisplayFlow / ProductionPlanningLogisticsRate
Risk: Low；仅改变表格展示，不改变求解结果。
Human Review: Required

Original code:
function formatProductionPlanningTreeRowRate(row: ProductionPlanningTreeRow): string {
  if (row.kind === "item") {
    return `${formatProductionFlow(row.total?.demandPerMinute ?? row.node.demandPerMinute)}/min`;
  }

  return `${formatProductionDeviceCount(row.total?.deviceCount ?? row.recipeNode.deviceCount)} · ${formatProductionFlow(row.total?.cyclesPerMinute ?? row.recipeNode.cyclesPerMinute)}/min`;
}
*/

function finalizeProductionPlanningTreeRow(
  row: MutableProductionPlanningTreeRow,
  depth: number,
  rowById: ReadonlyMap<string, MutableProductionPlanningTreeRow>,
): ProductionPlanningTreeRow {
  const parentIds = sortProductionPlanningTreeRowIds(row.parentIds, rowById);
  const childIds = sortProductionPlanningTreeRowIds(row.childIds, rowById);

  return {
    id: row.id,
    depth,
    parentIds,
    childIds,
    demandReferenceIds: sortProductionPlanningTreeRowIds(row.demandReferenceIds, rowById),
    recipeId: row.recipeId,
    targetItemId: row.targetItemId,
    recipeNode: row.recipeNode,
    recipeNodes: row.recipeNodes,
    total: row.total,
    inputItemIds: sortProductionPlanningTreeItemIds(row.inputItemIds, rowById),
    outputItemIds: sortProductionPlanningTreeItemIds(row.outputItemIds, rowById),
    isByproduct: row.isByproduct,
    isShared: row.isShared,
    isSharedDemandReference: row.isSharedDemandReference,
    isPlantCycle: row.isPlantCycle,
    isPlantCycleReference: row.isPlantCycleReference,
    isDeviceMinimumConsumption: row.isDeviceMinimumConsumption,
    consumedPerMinute: row.consumedPerMinute,
    sourceRowId: row.sourceRowId,
  };
}

function addProductionPlanningTreeEdge(
  rowById: ReadonlyMap<string, MutableProductionPlanningTreeRow>,
  parentId: string,
  childId: string,
): void {
  if (parentId === childId) {
    return;
  }

  const parent = rowById.get(parentId);
  const child = rowById.get(childId);
  if (parent === undefined || child === undefined) {
    return;
  }

  parent.childIds.add(childId);
  child.parentIds.add(parentId);
}

function removeProductionPlanningTreeEdge(
  rowById: ReadonlyMap<string, MutableProductionPlanningTreeRow>,
  parentId: string,
  childId: string,
): void {
  rowById.get(parentId)?.childIds.delete(childId);
  rowById.get(childId)?.parentIds.delete(parentId);
}

// AI-REMOVED 2026-05-24:
// Reason: buildProductionPlanningTreeJumpMap 已删除，无调用方
// Trigger: 详情面板关系改用 childIds/parentIds
// Replacement: None
// Risk: Low
// Human Review: Not Required
//
// Original code:
// function buildProductionPlanningTreeItemJumpKey(itemId: string): string {
//   return `item:${itemId}`;
// }

// AI-REMOVED 2026-05-23:
// Reason: 函数定义后从未被调用
// Trigger: ESLint @typescript-eslint/no-unused-vars
// Evidence: grep 全仓库无调用点
// Replacement: None
// Risk: Low — 仅用于构建 rowId，无副作用
// Human Review: Not Required
//
// function buildProductionPlanningTreeRecipeRowId(recipeId: string): string {
//   return `recipe:${recipeId}`;
// }

function buildProductionPlanningTreeDeviceProductRowId(recipeId: string, targetItemId: string): string {
  return `recipe:${recipeId}:target:${targetItemId}`;
}

// AI-REMOVED 2026-05-23:
// Reason: ledger 树构建器(buildLedgerProductionPlanningTreeRows)已接管全部树表行生成
// Trigger: 清理死代码（kind=item 遗留来源）
// Replacement: buildLedgerProductionPlanningTreeRows
// Risk: Low
// Human Review: Not Required

function compareMutableProductionPlanningTreeRows(
  left: MutableProductionPlanningTreeRow,
  right: MutableProductionPlanningTreeRow,
): number {
  return left.order - right.order;
}

function sortProductionPlanningTreeRowIds(
  rowIds: ReadonlySet<string>,
  rowById: ReadonlyMap<string, MutableProductionPlanningTreeRow>,
): string[] {
  return Array.from(rowIds).sort((left, right) => {
    const leftRow = rowById.get(left);
    const rightRow = rowById.get(right);
    return (leftRow?.order ?? Number.MAX_SAFE_INTEGER) - (rightRow?.order ?? Number.MAX_SAFE_INTEGER);
  });
}

function sortProductionPlanningTreeItemIds(
  itemIds: ReadonlySet<string>,
  _rowById: ReadonlyMap<string, MutableProductionPlanningTreeRow>,
): string[] {
  return Array.from(itemIds).sort((left, right) => left.localeCompare(right));
}

function uniqueProductionPlanningTreeRowIds(rowIds: readonly string[]): string[] {
  return Array.from(new Set(rowIds));
}

function resolveProductionPlanningTreeRowTitle(
  row: ProductionPlanningTreeRow,
  index: ProductionPlanningIndex,
  t: (key: string) => string,
): string {
  if (row.isSharedDemandReference || row.isPlantCycleReference) {
    const itemName = resolveProductionPlanningItemName(row.targetItemId, index, t);
    const demandLabel = row.isDeviceMinimumConsumption
      ? `${t("productionPlanning.minimumConsumption")} · ${t("productionPlanning.sharedDemand")}`
      : t(row.isPlantCycleReference ? "productionPlanning.plantCycle" : "productionPlanning.sharedDemand");
    return `${itemName} · ${demandLabel}`;
  }

  const isExternal = isProductionPlanningExternalSupplyRecipeId(row.recipeId);
  if (isProductionPlanningDeviceMinimumConsumptionRecipeId(row.recipeId)) {
    return `${t("productionPlanning.deviceMinimumConsumptionNode")} · ${resolveProductionPlanningItemName(row.targetItemId, index, t)}`;
  }
  const recipe = index.recipeById.get(row.recipeId);
  const machine = recipe === undefined ? null : index.entityById.get(recipe.machineId) ?? null;
  const title = isExternal
    ? t("productionPlanning.externalSupply")
    : machine === null ? row.recipeId : t(machine.nameKey);
  const productName = row.targetItemId.length > 0 ? resolveProductionPlanningItemName(row.targetItemId, index, t) : null;
  const normalTitle = productName === null ? title : `${title} · ${productName}`;
  return row.isDeviceMinimumConsumption
    ? `${t("productionPlanning.minimumConsumption")} · ${normalTitle}`
    : normalTitle;
}

function FlowGraph({
  displayMode,
  invertWheelZoom,
  flowViewport,
  plan,
  index,
  recipeChoices: _recipeChoices,
  onFlowViewportChange,
  onSelectRecipe: _onSelectRecipe,
  onRequestRecipeSelection: _onRequestRecipeSelection,
  t,
}: {
  displayMode: ProductionPlanningDisplayMode;
  invertWheelZoom: boolean;
  flowViewport: PlannerFlowViewportState;
  plan: ProductionPlanningResult;
  index: ProductionPlanningIndex;
  recipeChoices: ReadonlyMap<string, string>;
  onFlowViewportChange: (viewport: PlannerFlowViewportState) => void;
  onSelectRecipe: (itemId: string, recipeId: string | null) => void;
  onRequestRecipeSelection: (itemId: string, recipes: readonly RecipeDefinition[]) => void;
  t: (key: string) => string;
}) {
  if (plan.roots.length === 0) {
    return <div className={cm(styles, "production-planning-empty")}>{t("productionPlanning.noRecipes")}</div>;
  }

  return (
    <ProductionFlowGraph
      displayMode={displayMode}
      invertWheelZoom={invertWheelZoom}
      initialViewport={flowViewport}
      plan={plan}
      index={index}
      onViewportChange={onFlowViewportChange}
      t={t}
    />
  );
}

// AI-REMOVED 2026-05-19:
// Reason: 产线规划的 flow 模式需要升级为真实画布流程图，旧实现只是顺序卡片列表，不满足“真正流程图”的需求。
// Trigger: 用户要求参考 factoriolab 的 Sankey 布局，并用 DOM 实现节点/连线画布。
// Evidence: 旧实现只渲染 production-planning-flow-step 网格卡片，没有节点坐标、边路径、回环或多输入多输出布局能力。
// Replacement: src/app/shell/production-planning/flow/production-flow-graph.tsx
// Risk: Low；tree 模式仍保留原 ItemTreeNode / RecipeCard，flow 模式由新组件接管。
// Human Review: Required
//
// Original code:
// function FlowCard({
//   indexInFlow,
//   children,
// }: {
//   indexInFlow: number;
//   children: ReactNode;
// }) {
//   return (
//     <div className={cm(styles, "production-planning-flow-step")}>
//       <div className={cm(styles, "production-planning-flow-index")}>{indexInFlow + 1}</div>
//       {children}
//     </div>
//   );
// }

// AI-REMOVED 2026-05-24:
// Reason: RecipeCard 只挂在旧 item 详情的 producerRow 展示中；ledger 详情已直接展示当前 row 的配方公式和端口。
// Trigger: 清理旧 item 死路线后 ESLint 确认 RecipeCard 不再有调用点。
// Evidence: rg "<RecipeCard|function RecipeCard" 仅剩函数定义；当前详情使用 ProductionPlanningTreeDetail 内联配方展示。
// Replacement: ProductionPlanningTreeDetail ledger detail body
// Risk: Low；展示信息仍保留在 ledger 详情中。
// Human Review: Required
//
// Original code:
// function RecipeCard({
//   recipeNode,
//   index,
//   t,
// }: {
//   recipeNode: ProductionPlanningRecipeNode;
//   index: ProductionPlanningIndex;
//   t: (key: string) => string;
// }) {
//   const recipe = index.recipeById.get(recipeNode.recipeId);
//   const machine = recipe === undefined ? null : index.entityById.get(recipe.machineId) ?? null;
//   const isExternal = isProductionPlanningExternalSupplyRecipeId(recipeNode.recipeId);
//
//   const title = isExternal
//     ? t("productionPlanning.externalSupply")
//     : recipe === undefined
//       ? recipeNode.recipeId
//       : resolveProductionPlanningRecipeName(recipe, index, t);
//   const subtitle = isExternal && recipeNode.targetItemId.length > 0
//     ? `${t("productionPlanning.produced")} ${resolveProductionPlanningItemName(recipeNode.targetItemId, index, t)}`
//     : machine === null ? recipeNode.recipeId : t(machine.nameKey);
//   const iconSrc = isExternal
//     ? resolveProductionPlanningExternalSupplyIconSrc()
//     : recipe === undefined
//       ? "/device-icons/item_port_grinder_1.webp"
//       : resolveProductionPlanningEntityIconSrc(recipe.machineId);
//
//   return (
//     <article className={cm(styles, "production-planning-recipe-node")}>
//       <div className={cm(styles, "production-planning-recipe-header")}>
//         <img alt="" src={iconSrc} />
//         <div>
//           <h4>{title}</h4>
//           <span>{subtitle}</span>
//         </div>
//       </div>
//       <div className={cm(styles, "production-planning-recipe-meta")}>
//         <Metric icon={<LucideClock3 />} label={t("productionPlanning.duration")} value={`${formatProductionFlow(recipeNode.durationSeconds)}s`} />
//         <Metric icon={<LucideFactory />} label={t("productionPlanning.devices")} value={formatProductionDeviceCount(recipeNode.deviceCount)} />
//         <Metric icon={<LucideGauge />} label={t("productionPlanning.cycles")} value={`${formatProductionFlow(recipeNode.cyclesPerMinute)}/min`} />
//       </div>
//       {recipe !== undefined && (
//         <div className={cm(styles, "production-planning-recipe-formula")}>
//           {recipe.inputs.map((input, i) => (
//             <span key={`in-${input.itemId}`} className={cm(styles, "production-planning-recipe-formula-item")}>
//               {i > 0 && <span className={cm(styles, "production-planning-recipe-formula-plus")}>+</span>}
//               <span className={cm(styles, "production-planning-recipe-formula-icon")}>
//                 <img alt="" src={resolveProductionPlanningItemIconSrc(input.itemId, index)} />
//                 <span>{input.amount}</span>
//               </span>
//             </span>
//           ))}
//           <span className={cm(styles, "production-planning-recipe-formula-arrow")}>
//             <span>▶▶</span>
//             <span>{recipeNode.durationSeconds}{t("productionPlanning.second_short")}</span>
//           </span>
//           {recipe.outputs.map((output) => (
//             <span key={`out-${output.itemId}`} className={cm(styles, "production-planning-recipe-formula-item")}>
//               <span className={cm(styles, "production-planning-recipe-formula-icon")}>
//                 <img alt="" src={resolveProductionPlanningItemIconSrc(output.itemId, index)} />
//                 <span>{output.amount}</span>
//               </span>
//             </span>
//           ))}
//         </div>
//       )}
//       <div className={cm(styles, "production-planning-recipe-ports")}>
//         <PortChipList title={t("productionPlanning.inputs")} ports={recipeNode.inputs} index={index} t={t} />
//         <PortChipList title={t("productionPlanning.outputs")} ports={recipeNode.outputs} index={index} t={t} />
//       </div>
//     </article>
//   );
// }

function resolveProductionPlanningExternalSupplyPerMinute(node: ProductionPlanningItemNode): number {
  return node.supply.manual + node.supply.infinite + node.supply.cycle;
}

function buildProductionPlanningExternalSupplyRecipeId(itemId: string): string {
  return `${EXTERNAL_SUPPLY_RECIPE_ID_PREFIX}${itemId}`;
}

function isProductionPlanningExternalSupplyRecipeId(recipeId: string): boolean {
  return recipeId.startsWith(EXTERNAL_SUPPLY_RECIPE_ID_PREFIX);
}

function createProductionPlanningExternalSupplyRecipeNode(
  node: ProductionPlanningItemNode,
  perMinute: number,
): ProductionPlanningRecipeNode {
  return {
    id: `${EXTERNAL_SUPPLY_RECIPE_ID_PREFIX}${node.id}`,
    kind: "recipe",
    candidateId: buildProductionPlanningExternalSupplyRecipeId(node.itemId),
    candidateSourceType: "system-recipe",
    module: null,
    recipeId: buildProductionPlanningExternalSupplyRecipeId(node.itemId),
    probabilityGroup: null,
    environmentRange: null,
    targetItemId: node.itemId,
    durationSeconds: 0,
    cyclesPerMinute: 0,
    deviceCount: 0,
    inputs: [],
    deviceMinimumConsumptionInputs: [],
    outputs: [{ id: `${node.id}-external-supply-out-${node.itemId}`, itemId: node.itemId, perMinute }],
    inputItems: [],
    deviceMinimumConsumptionItems: [],
  };
}

function createProductionPlanningTreeDeviceMinimumConsumptionRecipeNode(
  hostRecipeNode: ProductionPlanningRecipeNode,
  input: ProductionPlanningPort,
): ProductionPlanningRecipeNode {
  const recipeId = buildProductionPlanningDeviceMinimumConsumptionRecipeId(
    hostRecipeNode.recipeId ?? hostRecipeNode.candidateId,
  );
  return {
    id: `${recipeId}:${hostRecipeNode.id}:${input.itemId}`,
    kind: "recipe",
    candidateId: recipeId,
    candidateSourceType: "system-recipe",
    module: null,
    recipeId,
    probabilityGroup: null,
    environmentRange: null,
    targetItemId: input.itemId,
    durationSeconds: 0,
    cyclesPerMinute: 0,
    deviceCount: 0,
    inputs: [clonePort(input)],
    deviceMinimumConsumptionInputs: [],
    outputs: [],
    inputItems: [],
    deviceMinimumConsumptionItems: [],
  };
}



function resolveProductionPlanningExternalSupplyIconSrc(): string {
  // 2026-11-25：资源文件名保留旧设备 ID 前缀，不能直接用当前 definition ID 拼接。
  return createPublicAssetUrl("3d-top-view/sprites/item_port_sp_hub_1.webp");
}

// AI-REMOVED 2026-05-24:
// Reason: ledger 树不再生成 item row，NodeStatus、RecipeSelect、ItemIdentity 只服务旧 item 详情分支。
// Trigger: 用户要求清理旧 item 死路线，配方选择改为详情按钮 + RecipePickerDialog。
// Evidence: 当前 buildLedgerProductionPlanningTreeRows 无 item row 创建入口；碳块验收中旧 select 不可达。
// Replacement: RecipeChoiceControls + RecipeIdentity
// Risk: Low；保留配方公式、端口和关系展示，旧 item 指标卡片不再作为可达 UI。
// Human Review: Required
//
// Original code:
// function NodeStatus({
//   node,
//   t,
// }: {
//   node: ProductionPlanningItemNode;
//   t: (key: string) => string;
// }) {
//   if (node.unresolvedPerMinute > 0) {
//     return (
//       <span className={cm(styles, "production-planning-status is-bad")}>
//         {node.blockedByCycle ? t("productionPlanning.blockedCycle") : t("productionPlanning.unresolved")}
//       </span>
//     );
//   }
//
//   if (node.isCycleSource) {
//     return <span className={cm(styles, "production-planning-status is-cycle")}>{t("productionPlanning.cycleSource")}</span>;
//   }
//
//   if (node.isInfiniteSource) {
//     return <span className={cm(styles, "production-planning-status is-good")}>{t("productionPlanning.infiniteSource")}</span>;
//   }
//
//   if (node.suppliedPerMinute > 0 && node.producedPerMinute <= 0) {
//     return <span className={cm(styles, "production-planning-status is-good")}>{t("productionPlanning.supplied")}</span>;
//   }
//
//   return null;
// }
//
// function RecipeSelect({
//   itemId,
//   recipes,
//   index,
//   selectedRecipeId,
//   onSelectRecipe,
//   t,
// }: {
//   itemId: string;
//   recipes: readonly RecipeDefinition[];
//   index: ProductionPlanningIndex;
//   selectedRecipeId: string | null;
//   onSelectRecipe: (itemId: string, recipeId: string | null) => void;
//   t: (key: string) => string;
// }) {
//   return (
//     <label className={cm(styles, "production-planning-recipe-select")}>
//       <span>{t("productionPlanning.recipe")}</span>
//       <select
//         value={selectedRecipeId ?? ""}
//         onChange={(event) => onSelectRecipe(itemId, event.currentTarget.value.length === 0 ? null : event.currentTarget.value)}
//       >
//         <option value="">{t("productionPlanning.autoRecipe")}</option>
//         {recipes.map((recipe) => (
//           <option key={recipe.id} value={recipe.id}>
//             {resolveProductionPlanningRecipeName(recipe, index, t)}
//             {isRecipeExcludedFromProductionPlanningAuto(recipe) ? ` · ${t("productionPlanning.manualOnly")}` : ""}
//           </option>
//         ))}
//       </select>
//     </label>
//   );
// }
//
// function ItemIdentity({
//   itemId,
//   index,
//   t,
// }: {
//   itemId: string;
//   index: ProductionPlanningIndex;
//   t: (key: string) => string;
// }) {
//   return (
//     <div className={cm(styles, "production-planning-item-identity")}>
//       <img alt="" src={resolveProductionPlanningItemIconSrc(itemId, index)} />
//       <strong>{resolveProductionPlanningItemName(itemId, index, t)}</strong>
//     </div>
//   );
// }

// AI-REMOVED 2026-05-24:
// Reason: Metric 仅被旧 item 详情指标卡和 RecipeCard 使用；两者均随 item 死路线归档。
// Trigger: 清理旧 item 死路线后 ESLint 确认 Metric 无调用点。
// Evidence: rg "<Metric|function Metric" 仅剩注释和函数定义。
// Replacement: ProductionPlanningTreeRowRate / PortChipList / ledger detail fields
// Risk: Low；当前树表速率列和详情端口继续展示关键数值。
// Human Review: Required
//
// Original code:
// function Metric({
//   icon,
//   label,
//   value,
//   tone,
// }: {
//   icon?: ReactNode;
//   label: string;
//   value: string;
//   tone?: "good" | "bad";
// }) {
//   return (
//     <span className={cm(styles, ["production-planning-metric", tone === "good" ? "is-good" : "", tone === "bad" ? "is-bad" : ""].filter(Boolean).join(" "))}>
//       {icon}
//       <span>{label}</span>
//       <strong>{value}</strong>
//     </span>
//   );
// }

function PortChipList({
  title,
  ports,
  index,
  t,
}: {
  title: string;
  ports: readonly ProductionPlanningPort[];
  index: ProductionPlanningIndex;
  t: (key: string) => string;
}) {
  return (
    <div className={cm(styles, "production-planning-port-chip-list")}>
      <span>{title}</span>
      <div>
        {ports.length === 0 ? (
          <span className={cm(styles, "production-planning-muted")}>{t("productionPlanning.none")}</span>
        ) : ports.map((port) => (
          <span key={`${port.id}-${port.itemId}`} className={cm(styles, "production-planning-port-chip")}>
            <img alt="" src={resolveProductionPlanningItemIconSrc(port.itemId, index)} />
            <span>{resolveProductionPlanningItemName(port.itemId, index, t)}</span>
            <strong>{formatProductionFlow(port.perMinute)}/min</strong>
          </span>
        ))}
      </div>
    </div>
  );
}

function hasInactiveProductionPlanningContent(
  store: ProductionPlanningInputStore,
  registry: AppHost["workspace"]["registry"],
  activeActivityIds: readonly string[],
): boolean {
  const itemById = new Map(registry.itemDefinitions.map((item) => [item.id, item]));
  const recipeById = new Map(registry.recipeDefinitions.map((recipe) => [recipe.id, recipe]));
  const hasInactivePortItem = [...store.targets, ...store.supplies].some((port) => {
    const item = itemById.get(port.itemId);
    return item !== undefined && !isItemAvailableByActivity(item, activeActivityIds);
  });

  if (hasInactivePortItem) {
    return true;
  }

  return Object.values(store.recipeChoices).some((candidateId) => {
    if (candidateId.startsWith("module:")) {
      return false;
    }
    const recipeId = candidateId.startsWith("recipe:")
      ? candidateId.slice("recipe:".length)
      : candidateId.startsWith("probability:")
        ? candidateId.slice("probability:".length)
        : candidateId;
    const recipe = recipeById.get(recipeId);
    return recipe !== undefined && !isRecipeAvailableByActivity(recipe, activeActivityIds);
  });
}

function createPort(itemId: string, perMinute: number): ProductionPlanningPort {
  return {
    id: createProductionPlanningId("port"),
    itemId,
    perMinute,
  };
}

function clonePort(port: ProductionPlanningPort): ProductionPlanningPort {
  return {
    id: port.id,
    itemId: port.itemId,
    perMinute: port.perMinute,
    ...(port.isInfinite === true ? { isInfinite: true } : {}),
  };
}

function updateRecipeChoices(
  current: Readonly<Record<string, string>>,
  itemId: string,
  recipeId: string | null,
): Record<string, string> {
  const next = { ...current };
  if (recipeId === null) {
    delete next[itemId];
  } else {
    next[itemId] = recipeId;
  }
  return next;
}

function updatePort(
  ports: readonly ProductionPlanningPort[],
  id: string,
  patch: Partial<ProductionPlanningPort>,
): ProductionPlanningPort[] {
  return ports.map((port) => port.id === id ? { ...port, ...patch } : port);
}

function _normalizeFlowInput(value: string): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function shouldIgnoreProductionPlanningSwipeStart(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return true;
  }

  // 2026-05-20 订正：流程图画布内触控拖拽用于平移/缩放，不应被误判为切屏滑动手势
  if (target.closest("[class*='production-flow-canvas']") !== null) {
    return true;
  }

  // 2026-07-25 订正：工序图画布同样需要平移/缩放，豁免滑动手势
  if (target.closest("[class*='process-graph-canvas']") !== null) {
    return true;
  }

  return target.closest("button, input, select, textarea, [role='button'], [role='tab']") !== null;
}

// AI-REMOVED 2026-10-29:
// Reason: 输入与结果共享的操作造成旧结果与模块配置不一致，主操作也未占据右上角。
// Trigger: 用户确认计算前后两态及统一操作栏尺寸。
// Evidence: 旧顶栏无条件渲染 Switch 和计算按钮，自动规划之后仍有两组视图控件。
// Replacement: ProductionPlanningPanel 顶栏左右分组及两态条件渲染。
// Risk: 需验证短屏与触控布局。Human Review: Required
// Original code:
//       <div className={cm(styles, "production-planning-toolbar")}>
//         {activeScreen === "result" && <button
//           type="button"
//           className={cm(styles, "production-planning-back-button")}
//           onClick={() => setActiveScreen("input")}
//         >
//           <LucideArrowLeft />
//           <span>{t("productionPlanning.modify")}</span>
//         </button>}
//         <div className={cm(styles, "production-planning-toolbar-controls")}>
//           <label className={cm(styles, "production-planning-module-toggle")}>
//             <input
//               type="checkbox"
//               role="switch"
//               checked={useModules}
//               onChange={(event) => {
//                 runInAction(() => {
//                   store.useModules = event.currentTarget.checked;
//                 });
//               }}
//             />
//             <span className={cm(styles, "production-planning-switch-track")} aria-hidden="true">
//               <span className={cm(styles, "production-planning-switch-thumb")} />
//             </span>
//             <span>{t("productionPlanning.useModules")}</span>
//           </label>
//           <button
//             type="button"
//             className={cm(styles, "production-planning-primary-button")}
//             disabled={targets.length === 0 || (useModules && !recommendedModulesReady)}
//             onClick={calculate}
//           >
//             <LucideCalculator />
//             <span>{t("productionPlanning.calculate")}</span>
//           </button>
//           {activeScreen === "result" && <>
//             <button
//               type="button"
//               className={cm(styles, "production-planning-icon-text-button production-planning-convert-module-button")}
//               disabled={calculation === null}
//               onClick={convertToModule}
//             >
//               <LucideBoxes />
//               <span>{t("productionPlanning.convertToModule")}</span>
//             </button>
//               {/*
//               AI-REMOVED 2026-10-14:
//               Reason: 自动规划产线（EDA）转为正式功能，不再保留实验性启用开关。
//               Trigger: 用户要求 EDA 默认可用且不再需要开启。
//               Evidence: 设置注册、控制器持久化和三处入口均依赖同一实验性开关。
//               Replacement: EDA 入口直接显示，BlueprintPlannerDialogController 不再持有启用状态。
//               Risk: Low；规划任务与业务可用性校验保持原行为。
//               Human Review: Required
//
//               Original code:
//                             {appHost.blueprintPlannerDialog.enabled ? <button type="button"
//                               className={cm(styles, "production-planning-icon-text-button")}
//                               disabled={useModules || calculation === null || calculation.plan.recipeTotals.some((entry) => entry.module !== null)
//                                 || appHost.workspace.blueprintPlanner === null || appHost.blueprintPlannerDialog.taskLocked}
//                               onClick={openAutomaticPlanning}>
//                               <LucideFactory /><span>{t("eda.planThisLine")}</span>
//                             </button> : null}
//               */}
//             <button type="button"
//               className={cm(styles, "production-planning-primary-button production-planning-auto-plan-button")}
//               disabled={useModules || calculation === null || calculation.plan.recipeTotals.some((entry) => entry.module !== null)
//                 || appHost.workspace.blueprintPlanner === null || appHost.blueprintPlannerDialog.taskLocked}
//               onClick={openAutomaticPlanning}>
//               <LucideFactory /><span>{t("eda.planThisLine")}</span>
//             </button>
//             <SegmentedControl<ProductionPlanningDisplayMode>
//               label={t("productionPlanning.displayMode")}
//               value={displayMode}
//               options={[
//                 { value: "item", label: t("productionPlanning.modeItem"), icon: <LucideBox /> },
//                 { value: "device", label: t("productionPlanning.modeDevice"), icon: <LucideFactory /> },
//               ]}
//               onChange={(v) => {
//                 runInAction(() => {
//                   store.displayMode = v;
//                 });
//               }}
//             />
//             <SegmentedControl<ProductionPlanningViewMode>
//               label={t("productionPlanning.viewMode")}
//               value={viewMode}
//               options={[
//                 { value: "tree", label: t("productionPlanning.viewTree"), icon: <LucideListTree /> },
//                 { value: "flow", label: t("productionPlanning.viewFlow"), icon: <LucideWorkflow /> },
//                 { value: "process", label: t("productionPlanning.viewProcess"), icon: <LucideGitBranch /> },
//               ]}
//               onChange={(v) => {
//                 runInAction(() => {
//                   store.viewMode = v;
//                 });
//               }}
//             />
//           </>}
//         </div>
//       </div>

// AI-REMOVED 2026-11-26:
// Reason: ST3-RQ-002 规划工序基于配方净物料配平，同一候选归并，台数仅属于可计数工序。
// Trigger: 阵列四层必成、双口独立和跨读者单一配方来源的已确认需求。
// Evidence: 此文件的原有声明或消费者引用已迁入下述实现，回归清单见 ST3-RQ-002 执行日志。
// Replacement: production-planning-model.ts 的候选构建、求解与按候选汇总
// Risk: 恢复历史逻辑会同时启用两条业务路径。
// Human Review: Required
//
// Original code:
//     ?? row.recipeNode.environmentRange?.deviceId
//
//   const showsDeviceUnit = row.recipeNode.environmentRange === null;
//
//       {showsDeviceUnit && (
//
//             <strong>{formatProductionDeviceCount(row.total?.deviceCount ?? row.recipeNode.deviceCount)}</strong>
//
//   const machine = (row.recipeNode.environmentRange === null
//     ? null
//     : index.entityById.get(row.recipeNode.environmentRange.deviceId))
//     ?? (recipe === undefined ? null : index.entityById.get(recipe.machineId) ?? null);
//
//       ? createProductionPlanningTreeSyntheticRecipeNode(recipeId, total, null, targetItemId)
//
//         existing.recipeNode = mergeProductionPlanningTreeRecipeNodes(existing.recipeNode, targetRecipeNode);
//
// function createProductionPlanningTreeSyntheticRecipeNode(
//   recipeId: string,
//   total: ProductionPlanningResult["recipeTotals"][number] | null,
//   fallback: ProductionPlanningRecipeNode | null,
//   targetItemId: string = fallback?.targetItemId ?? total?.outputs[0]?.itemId ?? total?.inputs[0]?.itemId ?? "",
// ): ProductionPlanningRecipeNode {
//   if (total === null) {
//     return fallback ?? {
//       id: `total:${recipeId}`,
//       kind: "recipe",
//       candidateId: recipeId,
//       candidateSourceType: "system-recipe",
//       module: null,
//       recipeId,
//       probabilityGroup: null,
//       environmentRange: null,
//       targetItemId,
//       durationSeconds: 0,
//       cyclesPerMinute: 0,
//       deviceCount: 0,
//       inputs: [],
//       deviceMinimumConsumptionInputs: [],
//       outputs: [],
//       inputItems: [],
//       deviceMinimumConsumptionItems: [],
//     };
//   }
//
//   return {
//     id: fallback?.id ?? `total:${recipeId}`,
//     kind: "recipe",
//     candidateId: total.candidateId,
//     candidateSourceType: total.candidateSourceType,
//     module: total.module,
//     recipeId: total.recipeId,
//     probabilityGroup: total.probabilityGroup,
//     environmentRange: total.environmentRange,
//     targetItemId,
//     durationSeconds: total.durationSeconds,
//     cyclesPerMinute: total.cyclesPerMinute,
//     deviceCount: total.deviceCount,
//     inputs: total.inputs.map(clonePort),
//     deviceMinimumConsumptionInputs: total.deviceMinimumConsumptionInputs.map(clonePort),
//     outputs: total.outputs.map(clonePort),
//     inputItems: fallback?.inputItems ?? [],
//     deviceMinimumConsumptionItems: fallback?.deviceMinimumConsumptionItems ?? [],
//   };
// }
//
// function mergeProductionPlanningTreeRecipeNodes(
//   left: ProductionPlanningRecipeNode,
//   right: ProductionPlanningRecipeNode,
// ): ProductionPlanningRecipeNode {
//   return {
//     id: left.id,
//     kind: "recipe",
//     candidateId: left.candidateId,
//     candidateSourceType: left.candidateSourceType,
//     module: left.module,
//     recipeId: left.recipeId,
//     probabilityGroup: left.probabilityGroup,
//     environmentRange: left.environmentRange,
//     targetItemId: left.targetItemId,
//     durationSeconds: left.durationSeconds || right.durationSeconds,
//     cyclesPerMinute: left.cyclesPerMinute + right.cyclesPerMinute,
//     deviceCount: left.deviceCount + right.deviceCount,
//     inputs: mergeProductionPlanningTreePorts(left.inputs, right.inputs),
//     deviceMinimumConsumptionInputs: mergeProductionPlanningTreePorts(
//       left.deviceMinimumConsumptionInputs,
//       right.deviceMinimumConsumptionInputs,
//     ),
//     outputs: mergeProductionPlanningTreePorts(left.outputs, right.outputs),
//     inputItems: left.inputItems,
//     deviceMinimumConsumptionItems: left.deviceMinimumConsumptionItems,
//   };
// }
//
// function mergeProductionPlanningTreePorts(
//   left: readonly ProductionPlanningPort[],
//   right: readonly ProductionPlanningPort[],
// ): ProductionPlanningPort[] {
//   const result = new Map<string, ProductionPlanningPort>();
//   for (const port of [...left, ...right]) {
//     const existing = result.get(port.itemId);
//     if (existing === undefined) {
//       result.set(port.itemId, clonePort(port));
//       continue;
//     }
//
//     result.set(port.itemId, {
//       ...existing,
//       perMinute: existing.perMinute + port.perMinute,
//     });
//   }
//   return Array.from(result.values());
// }
//
