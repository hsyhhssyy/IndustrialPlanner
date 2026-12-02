import { makeAutoObservable } from "mobx";
import { createDefaultPlannerSessionState, type PlannerSessionState } from "@/shared/storage/planner-storage";
import type {
  ProductionPlanningDisplayMode,
  ProductionPlanningViewMode,
  ProductionPlanningPort,
  ProductionPlanningSourceConfig,
} from "./production-planning-model";

/**
 * 规划器输入状态（MobX 可观察）。
 * 仅包含需要持久化的输入字段，不包含计算结果。
 */
export class ProductionPlanningInputStore {
  targets: ProductionPlanningPort[] = [];
  supplies: ProductionPlanningPort[] = [];
  displayMode: ProductionPlanningDisplayMode = "item";
  viewMode: ProductionPlanningViewMode = "tree";
  useModules = false;
  /** 2026-08-29：字段名沿用持久化键，值现为带命名空间的生产候选 ID。 */
  recipeChoices: Record<string, string> = {};
  sourceConfig: ProductionPlanningSourceConfig = {
    waterPolicy: "use-byproduct",
    acidPolicy: "use-byproduct",
    sewagePolicy: "external-supply",
    waterPurifierPolicy: "disabled",
    includeDeviceMinimumConsumption: "fractional",
  };
  session: PlannerSessionState = createDefaultPlannerSessionState();

  /** 已从 IndexedDB 完成 hydration，在此之前 reaction 不写入 */
  hydrated = false;
  readError: string | null = null;

  constructor() {
    makeAutoObservable(this, {}, { autoBind: true });
  }

  reset(): void {
    this.targets = [];
    this.supplies = [];
    this.displayMode = "item";
    this.viewMode = "tree";
    this.useModules = false;
    this.recipeChoices = {};
    this.sourceConfig = {
      waterPolicy: "use-byproduct",
      acidPolicy: "use-byproduct",
      sewagePolicy: "external-supply",
      waterPurifierPolicy: "disabled",
      includeDeviceMinimumConsumption: "fractional",
    };
    this.session = createDefaultPlannerSessionState();
  }

  /** 新建仅重置任务内容，沿用已恢复的配方偏好、来源策略与显示设置。 */
  // AI-CORRECTION 2026-10-30：新建会清空全部目标，因此同步清空配方偏好；来源策略与显示设置保留。
  startNewSession(): void {
    this.targets = [];
    this.recipeChoices = {};
    this.supplies = [];
    this.session = createDefaultPlannerSessionState();
  }
}
