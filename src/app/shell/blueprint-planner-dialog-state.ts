import { normalizePlannerProductionDimensionOptions } from "@/shared/planner-production-dimensions";
import { PlannerWizardState } from "./blueprint-planner-wizard-state";
import { BlueprintPlannerManualState } from "./blueprint-planner-manual-state";
import type { SceneSessionFactories } from "@/domain/document/scene-session";
import { DEFAULT_BLUEPRINT_OPTIMIZATIONS, hasPlannerStarted, isBlueprintRecognitionRequest, normalizePlannerTaskTitle } from "@/shared/planner-task";
import { makeAutoObservable, observable, runInAction, toJS } from "mobx";
import type { RegistryContract } from "@/domain/registry/registry-contract";
// AI-REMOVED 2026-12-02: PlannerItemRules 在组件中报告满边供料冲突。Trigger: ST3-RQ-015。
// Evidence: 保留用户选定满边模式。Replacement: blueprint-planner-dialog 的 invalidWarehouseSupply。
// Risk: Low。Human Review: Required。Original code:
// import { collectPlannerItemBoundaries, normalizePlannerProductionInput, PlannerItemRules, projectPlannerItemPolicies } from "@/shared/planner-item-policy";
import { collectPlannerItemBoundaries, normalizePlannerProductionInput, projectPlannerItemPolicies } from "@/shared/planner-item-policy";
import { PlannerSupplyRules } from "@/shared/planner-supply";
import { isRegionalBaseId } from "@/shared/simulation-engine";
import type { BlueprintPlannerBlueprintBoundary, BlueprintPlannerContract, BlueprintPlannerItemPolicy, BlueprintPlannerOptions, BlueprintPlannerProductionPlan, BlueprintPlannerRequest, BlueprintPlannerSupplyPolicy, BlueprintPlannerTaskRequest } from "@/domain/blueprint-planner";
// AI-REMOVED 2026-10-14:
// Reason: 自动规划产线（EDA）转为正式功能，不再保留实验性启用开关。
// Trigger: 用户要求 EDA 默认可用且不再需要开启。
// Evidence: 设置注册、控制器持久化和三处入口均依赖同一实验性开关。
// Replacement: EDA 入口直接显示，BlueprintPlannerDialogController 不再持有启用状态。
// Risk: Low；规划任务与业务可用性校验保持原行为。
// Human Review: Required
//
// Original code:
// import { readFromLocalStorage, saveToLocalStorage } from "@/shared/storage";
// import { runStorageEffect } from "@/shared/storage/storage-failure";

import { createDefaultDialogStateForKey } from "../state";
import type { BlueprintDocument } from "@/domain/document/blueprint-document";

// AI-REMOVED 2026-10-14:
// Reason: 自动规划产线（EDA）转为正式功能，不再保留实验性启用开关。
// Trigger: 用户要求 EDA 默认可用且不再需要开启。
// Evidence: 设置注册、控制器持久化和三处入口均依赖同一实验性开关。
// Replacement: EDA 入口直接显示，BlueprintPlannerDialogController 不再持有启用状态。
// Risk: Low；规划任务与业务可用性校验保持原行为。
// Human Review: Required
//
// Original code:
// const ENABLED_KEY = "industrial-planner.experimental.eda";

// AI-REMOVED 2026-10-06:
// Reason: 新任务不再持久化或继承全局规划选项。
// Trigger: 用户要求新任务恢复默认选项。
// Evidence: 原控制器读取并继承上次保存值。
// Replacement: createDefaultPlannerOptions
// Risk: Low；旧任务仍通过 selectTask 恢复自己的参数。
// Human Review: Required
// Original code:
// const OPTIONS_KEY = "industrial-planner.eda.options";

export const RECOMMENDED_EVALUATIONS_PER_ROUND = 50_000_000;

function createDefaultPlannerOptions(): BlueprintPlannerOptions {
  return {
    warehousePortPlacement: "continuous", solidSupply: "warehouse", fluidSupply: "conduit", warehouseBus: "straight",
    solidOutput: "auto", byproducts: "destroy", plantStartup: "preload", converterStartup: "reject", evaluationsPerRound: 5_000_000, concurrency: "auto", gpu: true,
    itemPolicies: [], blueprintOptimizations: { ...DEFAULT_BLUEPRINT_OPTIMIZATIONS },
  };
}

export class BlueprintPlannerDialogController {
  readonly dialogState = createDefaultDialogStateForKey("blueprint-planner");
  readonly wizard = new PlannerWizardState(options => this.updateOptions(options));
  readonly manual: BlueprintPlannerManualState;
  blueprintPlanningEnabled = false;
  // AI-REMOVED 2026-10-14:
  // Reason: 自动规划产线（EDA）转为正式功能，不再保留实验性启用开关。
  // Trigger: 用户要求 EDA 默认可用且不再需要开启。
  // Evidence: 设置注册、控制器持久化和三处入口均依赖同一实验性开关。
  // Replacement: EDA 入口直接显示，BlueprintPlannerDialogController 不再持有启用状态。
  // Risk: Low；规划任务与业务可用性校验保持原行为。
  // Human Review: Required
  //
  // Original code:
  //   enabled = false;

  plan: BlueprintPlannerProductionPlan | null = null;
  blueprintDraft: BlueprintDocument | null = null;
  blueprintRequest: BlueprintPlannerRequest | null = null;
  viewTaskId: string | null = null;
  options: BlueprintPlannerOptions = createDefaultPlannerOptions();
  draftTitle = "";
  draftRevision = 0;
  blueprintCreationError: string | null = null;
  creatingProductionTask = false;
  switchingTask = false;
  configurationError: string | null = null;
  private readonly pendingProductionWrites = new Map<Promise<void>, string>();

  constructor(
    private readonly getPlanner: () => BlueprintPlannerContract | null,
    private readonly registry: RegistryContract,
    private readonly sceneFactories: SceneSessionFactories,
    private readonly canOpenUi: () => boolean = () => true,
    // AI-REMOVED 2026-10-14:
    // Reason: 自动规划产线（EDA）转为正式功能，不再保留实验性启用开关。
    // Trigger: 用户要求 EDA 默认可用且不再需要开启。
    // Evidence: 设置注册、控制器持久化和三处入口均依赖同一实验性开关。
    // Replacement: EDA 入口直接显示，BlueprintPlannerDialogController 不再持有启用状态。
    // Risk: Low；规划任务与业务可用性校验保持原行为。
    // Human Review: Required
    //
    // Original code:
    //     private readonly persistence: "browser" | "memory" = "browser",

  ) {
    this.manual = new BlueprintPlannerManualState(() => this.getPlanner(), reviewFrom => {
      if (reviewFrom) this.wizard.draft.invalidateFrom(reviewFrom);
      this.persistProductionInput();
    },
      () => this.productionInputEditable, registry, sceneFactories, () => this.getRequest(), () => this.options.dimensionLimits);
    // AI-REMOVED 2026-10-14:
    // Reason: 自动规划产线（EDA）转为正式功能，不再保留实验性启用开关。
    // Trigger: 用户要求 EDA 默认可用且不再需要开启。
    // Evidence: 设置注册、控制器持久化和三处入口均依赖同一实验性开关。
    // Replacement: EDA 入口直接显示，BlueprintPlannerDialogController 不再持有启用状态。
    // Risk: Low；规划任务与业务可用性校验保持原行为。
    // Human Review: Required
    //
    // Original code:
    //     this.enabled = persistence === "browser" && readFromLocalStorage<boolean>(ENABLED_KEY) === true;

// AI-REMOVED 2026-10-06:
// Reason: 新任务必须使用统一默认值，取消全局选项恢复。
// Trigger: 用户要求新任务恢复默认选项。
// Evidence: 原控制器读取并继承上次保存值。
// Replacement: createDefaultPlannerOptions
// Risk: Low；旧任务仍通过 selectTask 恢复自己的参数。
// Human Review: Required
// Original code:
//     const saved = readFromLocalStorage<Partial<BlueprintPlannerOptions>>(OPTIONS_KEY);
//     if (saved !== null) {
//       if (saved.converterStartup !== undefined && ["manual", "tank", "reject"].includes(saved.converterStartup)) {
//         this.options = { ...this.options, converterStartup: saved.converterStartup };
//       }
//       for (const key of ["solidSupply", "fluidSupply", "warehouseBus", "solidOutput", "byproducts", "plantStartup"] as const) {
//         const choices = {
//           solidSupply: ["external", "warehouse"], fluidSupply: ["external", "conduit"], warehouseBus: ["straight", "corner", "u-shaped"],
//           solidOutput: ["warehouse", "stash", "auto"], byproducts: ["destroy", "output"], plantStartup: ["preload", "warehouse"],
//         };
//         const value = key === "warehouseBus" && (saved[key] as string) === "free" ? "corner" : saved[key];
//         if (value !== undefined && choices[key].includes(value)) this.options = { ...this.options, [key]: value };
//       }
//       // AI-REMOVED 2026-09-30:
//       // Reason: 改为提案预算与真实累计计数，预览保留任务窗口。
//       // Trigger: 用户批准本轮接口与交互调整。
//       // Evidence: 原实现使用时间截止或关闭任务面板。
//       // Replacement: src/app/shell/blueprint-planner-dialog-state.ts
//       // Risk: Low。Human Review: Required
//       // Original code:
//       //       if (typeof saved.budgetMs === "number" && Number.isFinite(saved.budgetMs) && saved.budgetMs > 0) this.options = { ...this.options, budgetMs: saved.budgetMs };
//
//       if (typeof saved.evaluationsPerRound === "number" && Number.isSafeInteger(saved.evaluationsPerRound)
//         && saved.evaluationsPerRound >= 10_000 && saved.evaluationsPerRound % 10_000 === 0) {
//         this.options = { ...this.options, evaluationsPerRound: saved.evaluationsPerRound };
//       }
//       // AI-REMOVED 2026-10-03:
//       // Reason: 浏览器并发统一自动调节，旧手填值不能限制恢复后的自动模式。
//       // Trigger: 用户授权取消手填并发。Evidence: 默认选项及继续规划改用 auto。
//       // Replacement: options.concurrency = "auto"。Risk: Low。Human Review: Required
//       // Original code:
//       // if (typeof saved.concurrency === "number" && Number.isSafeInteger(saved.concurrency)
//       //   && saved.concurrency >= 1 && saved.concurrency <= 32) this.options = { ...this.options, concurrency: saved.concurrency };
//       // AI-CORRECTION 2026-10-03：复选框关闭保存为 1；旧多 Worker 数字仍迁移为自动。
//       if (saved.concurrency === 1) this.options = { ...this.options, concurrency: 1 };
//     }
    makeAutoObservable<BlueprintPlannerDialogController, "getPlanner" | "registry" | "sceneFactories" | "pendingProductionWrites" | "canOpenUi">(this, {
      sceneFactories: false,
      canOpenUi: false,
      // AI-REMOVED 2026-10-14:
      // Reason: 自动规划产线（EDA）转为正式功能，不再保留实验性启用开关。
      // Trigger: 用户要求 EDA 默认可用且不再需要开启。
      // Evidence: 设置注册、控制器持久化和三处入口均依赖同一实验性开关。
      // Replacement: EDA 入口直接显示，BlueprintPlannerDialogController 不再持有启用状态。
      // Risk: Low；规划任务与业务可用性校验保持原行为。
      // Human Review: Required
      //
      // Original code:
      //       persistence: false,

      plan: observable.ref, blueprintDraft: observable.ref, blueprintRequest: observable.ref, getPlanner: false, registry: false, pendingProductionWrites: false,
    }, { autoBind: true });
  }

  get activeTaskId(): string | null { return this.getPlanner()?.state.activeTaskId ?? null; }
  get taskLocked(): boolean { return this.activeTaskId !== null; }

  get productionInputEditable(): boolean {
    const planner = this.getPlanner();
    void planner?.state.revision;
    const progress = this.viewTaskId === null ? null : planner?.queries.getTask(this.viewTaskId);
    return !this.taskLocked && !this.switchingTask && this.blueprintDraft === null && this.blueprintRequest === null
      && (this.viewTaskId === null || (progress != null && !hasPlannerStarted(progress)));
  }

  private persistProductionInput(): void {
    const planner = this.getPlanner(), id = this.viewTaskId;
    if (!planner || id === null || !this.plan || !this.productionInputEditable) return;
    const write = planner.actions.updateProductionTask(id, this.getRequest());
    this.pendingProductionWrites.set(write, id);
    void write.then(() => {
      if (this.viewTaskId === id) runInAction(() => { this.configurationError = null; });
    }).catch(error => {
      if (this.viewTaskId === id) runInAction(() => { this.configurationError = error instanceof Error ? error.message : String(error); });
    }).finally(() => this.pendingProductionWrites.delete(write));
  }

  async saveProductionTask(request?: BlueprintPlannerRequest): Promise<void> {
    const planner = this.getPlanner(), id = this.viewTaskId;
    if (!planner || id === null || !this.plan || !this.productionInputEditable) return;
    const snapshot = request ?? this.getRequest();
    await Promise.all([...this.pendingProductionWrites].filter(([, taskId]) => taskId === id).map(([write]) => write));
    await planner.actions.updateProductionTask(id, snapshot);
  }

  get taskTitle(): string | null {
    const planner = this.getPlanner();
    void planner?.state.revision;
    return this.viewTaskId === null ? this.draftTitle || null : planner?.queries.getTaskTitle(this.viewTaskId) ?? null;
  }

  async renameTask(value: string): Promise<void> {
    const title = normalizePlannerTaskTitle(value);
    const id = this.viewTaskId;
    if (id === null) { this.draftTitle = title ?? ""; return; }
    const planner = this.getPlanner();
    if (!planner) throw new Error("规划服务尚未就绪。");
    const write = planner.actions.renameTask(id, title ?? "");
    this.pendingProductionWrites.set(write, id);
    try { await write; }
    finally { this.pendingProductionWrites.delete(write); }
  }

  /** 设置控制器负责持久化与实验总开关归零；此处只管理运行时入口和当前视图。 */
  setBlueprintPlanningEnabled(enabled: boolean): void {
    this.blueprintPlanningEnabled = enabled;
    if (!enabled && (this.blueprintDraft !== null || this.blueprintRequest !== null)) {
      this.wizard.showHome();
      this.viewTaskId = null; this.blueprintDraft = null; this.blueprintRequest = null;
      this.plan = null; this.blueprintCreationError = null;
      this.options = createDefaultPlannerOptions();
    }
  }

  isTaskVisible(request: BlueprintPlannerTaskRequest | null | undefined): boolean {
    return this.blueprintPlanningEnabled || !request
      || !isBlueprintRecognitionRequest(request) && !request.blueprintSource;
  }

  // AI-REMOVED 2026-10-14:
  // Reason: 自动规划产线（EDA）转为正式功能，不再保留实验性启用开关。
  // Trigger: 用户要求 EDA 默认可用且不再需要开启。
  // Evidence: 设置注册、控制器持久化和三处入口均依赖同一实验性开关。
  // Replacement: EDA 入口直接显示，BlueprintPlannerDialogController 不再持有启用状态。
  // Risk: Low；规划任务与业务可用性校验保持原行为。
  // Human Review: Required
  //
  // Original code:
  //   setEnabled(enabled: boolean): void {
  //     this.enabled = enabled;
  //     if (this.persistence === "browser") runStorageEffect("planner-enabled", () => saveToLocalStorage(ENABLED_KEY, enabled));
  //     if (!enabled) this.close();
  //   }


  async open(plan?: BlueprintPlannerProductionPlan): Promise<void> {
    if (this.switchingTask || !this.canOpenUi() || (plan && isRegionalBaseId(plan.sourceBaseId))) return;
    const activeTaskId = this.activeTaskId;
    if (plan !== undefined && activeTaskId !== null) {
      await this.selectTask(activeTaskId, this.getPlanner()?.queries.getLastRequest(activeTaskId) ?? undefined);
      if (this.canOpenUi()) runInAction(() => { this.dialogState.visible = true; });
      return;
    }
    if (plan !== undefined) {
      this.manual.load();
      this.wizard.createDraft();
      this.draftTitle = "";
      this.draftRevision++;
      this.blueprintDraft = null; this.blueprintRequest = null;
      this.plan = { ...structuredClone(plan), supplyPolicies: [] }; this.viewTaskId = null;
      this.options = createDefaultPlannerOptions();
      this.blueprintCreationError = null; this.configurationError = null;
      this.dialogState.visible = true; this.creatingProductionTask = true;
      const session = this.draftRevision, planner = this.getPlanner();
      try {
        if (!planner) throw new Error("规划服务尚未就绪。");
        const id = await planner.actions.createProductionTask(this.getRequest());
        if (this.draftRevision !== session || this.viewTaskId !== null) return;
        runInAction(() => { this.viewTaskId = id; this.wizard.attachTask(id); this.creatingProductionTask = false; });
        if (this.draftTitle) await planner.actions.renameTask(id, this.draftTitle);
        await this.saveProductionTask();
      } catch (error) {
        if (this.draftRevision === session) runInAction(() => { this.blueprintCreationError = error instanceof Error ? error.message : String(error); });
      } finally {
        if (this.draftRevision === session) runInAction(() => { this.creatingProductionTask = false; });
      }
      return;
    }
    this.wizard.showHome();
    this.dialogState.visible = true;
  }

// AI-REMOVED 2026-10-07:
// Reason: 打开原图即建立持久任务，识别请求不要求生产计划。
// Trigger: 用户要求识别任务可恢复、自动识别出口与预览联动。
// Evidence: 原实现只在识别成功后建任务，边界必须全部手动补齐。
// Replacement: src/app/shell/blueprint-planner-dialog-state.ts openBlueprint/selectTask
// Risk: 已保存规划任务保留原有格式和验收；Human Review: Required
// Original code:
//   openBlueprint(blueprint: BlueprintDocument): void {
//     if (this.taskLocked) { this.open(); return; }
//     this.options = createDefaultPlannerOptions();
//     this.blueprintDraft = structuredClone(toJS(blueprint));
//     this.blueprintRequest = null; this.plan = null; this.viewTaskId = null;
//     this.dialogState.visible = true;
//   }
//
//   selectTask(taskId: string | null, request?: BlueprintPlannerRequest): void {
//     if (this.taskLocked && taskId !== this.activeTaskId) return;
//     this.viewTaskId = taskId;
//     this.blueprintDraft = null;
//     this.blueprintRequest = request?.blueprintSource ? structuredClone(request) : null;
//     if (taskId === null || !request) this.plan = null;
//     if (request) { this.plan = structuredClone(request.plan); this.options = {
//       ...structuredClone(request.options), converterStartup: request.options.converterStartup ?? "reject", concurrency: request.options.concurrency === 1 ? 1 : "auto",
//       gpu: request.options.gpu ?? request.options.concurrency === "auto",
//     }; }
//   }
//
  openBlueprint(blueprint: BlueprintDocument, activeActivityIds: readonly string[] = [],
    boundaries: readonly BlueprintPlannerBlueprintBoundary[] = []): void {
    if (this.switchingTask || !this.blueprintPlanningEnabled || !this.canOpenUi() || isRegionalBaseId(blueprint.baseId ?? "")) return;
    if (this.taskLocked) { this.open(); return; }
    this.wizard.createDraft();
    this.draftTitle = "";
    this.draftRevision++;
    this.creatingProductionTask = false;
    this.options = createDefaultPlannerOptions();
    this.wizard.draft.loadOptions(this.options, true);
    const draft = structuredClone(toJS(blueprint));
    this.blueprintDraft = draft; this.blueprintCreationError = null;
    this.blueprintRequest = null; this.plan = null; this.viewTaskId = null;
    this.dialogState.visible = true;
    const planner = this.getPlanner();
    if (!planner) { this.blueprintCreationError = "蓝图规划服务不可用。"; return; }
    void planner.actions.createBlueprintTask({ blueprint: draft, boundaries: structuredClone(toJS(boundaries)),
      activeActivityIds }, toJS(this.options)).then(async id => {
      if (this.blueprintDraft === draft && this.viewTaskId === null) {
        const title = this.draftTitle;
        await this.selectTask(id, planner.queries.getLastRequest(id) ?? undefined);
        if (title) await planner.actions.renameTask(id, title);
      }
    }).catch(error => { this.blueprintCreationError = error instanceof Error ? error.message : String(error); });
  }

  /** 复制任务输入，规划选项恢复默认；蓝图从原图重新识别，不继承搜索检查点。 */
  // AI-CORRECTION 2026-10-16：复制由 Planner 创建持久副本，保留约束和最小成果，生成新随机种子并重置搜索进度。
  async duplicateTask(): Promise<void> {
    if (this.taskLocked || this.viewTaskId === null) return;
    // AI-REMOVED 2026-10-16:
    // Reason: 重新打开原图或草稿会丢弃最小成果与原配置。
    // Trigger: 用户要求复制更换随机种子并继承最小结果。
    // Evidence: 原 open/openBlueprint 只复制输入且重置选项。
    // Replacement: BlueprintPlannerAction.duplicateTask。
    // Risk: 复制改为异步持久操作；错误交给界面统一处理。
    // Human Review: Required
    // Original code:
    // const request = this.getPlanner()?.queries.getLastRequest(this.viewTaskId);
    // if (!request) throw new Error("当前任务不可复制。");
    // if (isBlueprintRecognitionRequest(request)) {
    //   const input = request.input;
    //   this.openBlueprint(input.blueprint, input.activeActivityIds, input.boundaries);
    // } else {
    //   const input = request.blueprintSource;
    //   if (input) this.openBlueprint(input.blueprint, input.activeActivityIds, input.boundaries);
    //   else this.open(request.plan);
    // }
    const planner = this.getPlanner();
    if (!planner) throw new Error("规划服务尚未就绪。");
    await this.saveProductionTask();
    const id = await planner.actions.duplicateTask(this.viewTaskId);
    await this.selectTask(id, planner.queries.getLastRequest(id) ?? undefined);
  }

  async selectTask(taskId: string | null, request?: BlueprintPlannerTaskRequest): Promise<void> {
    if (this.switchingTask || !this.canOpenUi()) return;
    if (!this.isTaskVisible(request ?? (taskId === null ? null : this.getPlanner()?.queries.getLastRequest(taskId)))) return;
    if (this.taskLocked && taskId !== this.activeTaskId) return;
    // 先捕获当前快照再禁用编辑；保存失败保留旧会话与历史供修正。
    const save = this.saveProductionTask();
    this.switchingTask = true;
    try {
    await save;
    if (!this.canOpenUi()) return;
    const selectedRequest = taskId === null ? request : this.getPlanner()?.queries.getLastRequest(taskId) ?? request;
    runInAction(() => {
    this.wizard.selectTask(taskId, selectedRequest?.options, !!selectedRequest && (isBlueprintRecognitionRequest(selectedRequest) || !!selectedRequest.blueprintSource));
    this.viewTaskId = taskId; this.blueprintCreationError = null; this.configurationError = null;
    const recognizing = selectedRequest && isBlueprintRecognitionRequest(selectedRequest);
    this.blueprintDraft = recognizing ? structuredClone(selectedRequest.input.blueprint) : null;
    this.blueprintRequest = selectedRequest && !recognizing && selectedRequest.blueprintSource ? structuredClone(selectedRequest) : null;
    this.plan = selectedRequest && !recognizing ? structuredClone(selectedRequest.plan) : null;
    this.manual.load(selectedRequest && !recognizing ? selectedRequest.manualLayout : undefined);
    if (selectedRequest) this.options = {
      ...structuredClone(isBlueprintRecognitionRequest(selectedRequest) || selectedRequest.blueprintSource ? selectedRequest.options : normalizePlannerProductionDimensionOptions(selectedRequest.options)), converterStartup: selectedRequest.options.converterStartup ?? "reject", concurrency: selectedRequest.options.concurrency === 1 ? 1 : "auto",
      gpu: selectedRequest.options.gpu ?? selectedRequest.options.concurrency === "auto",
    };
    });
    } finally { runInAction(() => { this.switchingTask = false; }); }
  }

  close(): void { this.dialogState.visible = false; }
  toggleMaximized(): void { this.dialogState.maximized = !this.dialogState.maximized; }
  setOffset(offsetX: number, offsetY: number): void { this.dialogState.offsetX = offsetX; this.dialogState.offsetY = offsetY; }
  setSize(width: number, height: number): void { this.dialogState.width = width; this.dialogState.height = height; }

  updateOptions(options: Partial<BlueprintPlannerOptions>): void {
    if (this.switchingTask) return;
    const previousDimensions = this.options.dimensionLimits;
    const previousBus = this.options.warehouseBus;
    const changed = Object.keys(options).filter(key => JSON.stringify(options[key as keyof BlueprintPlannerOptions])
      !== JSON.stringify(this.options[key as keyof BlueprintPlannerOptions]));
    this.options = { ...this.options, ...options,
      ...((options.warehousePortPlacement ?? this.options.warehousePortPlacement) === "full-side" ? { warehouseBus: "straight" as const } : {}),
      concurrency: (options.concurrency ?? this.options.concurrency) === 1 ? 1 : "auto" };
    if (!this.blueprintRequest && !this.blueprintDraft) this.options = normalizePlannerProductionDimensionOptions(this.options);
    // AI-CORRECTION 2026-11-21：双轴精确值变化统一更新定位参照，保留设备坐标。
    this.manual.reconcileAxisDimensions(previousDimensions);
    if (previousBus !== this.options.warehouseBus) this.manual.reconcileBusEdges(previousBus);
    if (changed.some(key => !["evaluationsPerRound", "concurrency", "gpu", "stopAreaBelow"].includes(key))) {
      const productionChanged = changed.some(key => ["plantStartup", "converterStartup", "itemPolicies", "solidSupply", "fluidSupply", "solidOutput", "byproducts"].includes(key));
      if (productionChanged) this.reconcileFollowingSettings();
      this.wizard.draft.invalidateFrom(productionChanged || !this.manual.layout?.enabled ? "layout" : "manual");
    }
    this.persistProductionInput();
    // AI-CORRECTION 2026-10-29：未启动时写入当前任务；首次启动后计算设置仍在下一轮开始时提交。
// AI-REMOVED 2026-10-06:
// Reason: 选项归属当前任务，不再持久化为后续新任务的默认值。
// Trigger: 用户要求新任务恢复默认选项。
// Evidence: 原控制器读取并继承上次保存值。
// Replacement: updateOptions 仅更新当前草稿；任务检查点保存已创建任务参数
// Risk: Low；旧任务仍通过 selectTask 恢复自己的参数。
// Human Review: Required
// Original code:
//     runStorageEffect("planner-options", () => saveToLocalStorage(OPTIONS_KEY, toJS(this.options)));
  }

  updateSupplyPolicy(policy: BlueprintPlannerSupplyPolicy): void {
    if (!this.plan || !this.productionInputEditable) return;
    this.plan = { ...this.plan, supplyPolicies: [...(this.plan.supplyPolicies ?? []).filter(entry => entry.itemId !== policy.itemId), policy] };
    this.reconcileFollowingSettings();
    this.wizard.draft.invalidateFrom("layout");
    this.persistProductionInput();
  }

  updateItemPolicy(policy: BlueprintPlannerItemPolicy): void {
    if (!this.plan || !this.productionInputEditable) return;
    this.options = { ...this.options, itemPolicies: [...(this.options.itemPolicies ?? []).filter(entry => entry.itemId !== policy.itemId), policy] };
    this.reconcileFollowingSettings();
    this.wizard.draft.invalidateFrom("layout");
    this.persistProductionInput();
  }

  // AI-REMOVED 2026-11-12:
// Reason: 准备、保存与开算必须读取同一份规范化输入，避免 UI 与控制器生成不同指纹。
// Trigger: REQ-048 准备依赖键与异步采纳闭环。
// Evidence: getConfiguredRequest 原先在组件单独裁剪供给和物料策略。
// Replacement: BlueprintPlannerDialogController.getRequest
// Risk: 需回归策略收敛和草稿保存。
// Human Review: Required
// Original code:
// getRequest(): BlueprintPlannerRequest {
//     if (this.plan === null) throw new Error("请先计算产线规划。");
//     return { ...(this.blueprintRequest ?? {}), plan: structuredClone(this.plan), options: toJS(this.options),
//       manualLayout: this.blueprintRequest ? undefined : this.manual.layout ? structuredClone(this.manual.layout) : undefined };
//   }
getRequest(): BlueprintPlannerRequest {
    if (this.plan === null) throw new Error("请先计算产线规划。");
    const request: BlueprintPlannerRequest = { ...(this.blueprintRequest ?? {}), plan: structuredClone(this.plan), options: toJS(this.options),
      manualLayout: this.blueprintRequest ? undefined : this.manual.layout ? structuredClone(this.manual.layout) : undefined };
    // AI-REMOVED 2026-11-19:
    // Reason: 只保存显式规则破坏新任务输出完整默认值的既有契约，不能作为成果兼容修复。
    // Trigger: 两条既有 App 回归要求完整默认规则，run-CSKTvK。
    // Evidence: blueprint-planner-options.test.tsx:412、542；未修改断言。
    // Replacement: normalizePlannerProductionInput；Planner 比较规范化约束并保留原始种子绑定。
    // Risk: Low；界面既有默认规则保持。Human Review: Required
    // Original code:
    // if (request.blueprintSource) return request;
    // let supply;
    // try {
    //   supply = new PlannerSupplyRules(this.registry, request.plan, request.options.converterStartup).view(
    //     request.manualLayout?.enabled ? request.manualLayout.facilities.flatMap(facility => facility.recipeId ? [facility.recipeId] : []) : []);
    // } catch { return request; }
    // new PlannerItemRules(this.registry, request.options);
    // return { ...request, plan: { ...request.plan,
    //   supplyPolicies: supply.rows.flatMap(row => !row.inherited && row.policy ? [row.policy] : []) },
    //   options: { ...request.options, itemPolicies: projectPlannerItemPolicies(request.options.itemPolicies,
    //     collectPlannerItemBoundaries(this.registry, request.plan, supply)) } };
    // AI-REMOVED 2026-11-19:
    // Reason: 保存时展开默认物流规则会改变旧任务指纹，错误清除兼容的继承成果。
    // Trigger: live 副本仅清空次数后成果丢失，新增组件回归失败。
    // Evidence: req047-live-copy-results-20261119/desktop-1795082210258，面积 60 变为 null。
    // Replacement: projectPlannerItemPolicies，保存与前序选择收敛共用显式策略投影。
    // Risk: Low；读取默认值仍由 PlannerItemRules 负责。Human Review: Required
    // Original code:
    // const rules = new PlannerItemRules(this.registry, request.options);
    // return { ...request, plan: { ...request.plan,
    //   supplyPolicies: supply.rows.flatMap(row => !row.inherited && row.policy ? [row.policy] : []) },
    //   options: { ...request.options, itemPolicies: collectPlannerItemBoundaries(this.registry, request.plan, supply).map(row => ({
    //     itemId: row.itemId, ...(row.supply ? { supply: rules.supply(row.itemId) } : {}),
    //     ...(row.output ? { output: rules.output(row.itemId) } : {}), ...(row.byproducts ? { byproducts: rules.byproducts(row.itemId) } : {}),
    //   })) } };
    return normalizePlannerProductionInput(this.registry, request);
  }

  /** 前序物料选择拥有优先级，失效的后序选项回到缺省值，人工位置交给准备阶段标红。 */
  private reconcileFollowingSettings(): void {
    if (!this.plan || this.blueprintRequest || !this.productionInputEditable) return;
    let view;
    try {
      view = new PlannerSupplyRules(this.registry, this.plan, this.options.converterStartup).view(
        this.manual.layout?.enabled ? this.manual.layout.facilities.flatMap(facility => facility.recipeId ? [facility.recipeId] : []) : []);
    } catch {
      // 无效供料仍由生产步骤报告；没有可靠清单时不能据此删除用户选择。
      return;
    }
    const rows = collectPlannerItemBoundaries(this.registry, this.plan, view);
    // AI-REMOVED 2026-11-19:
    // Reason: 规则收敛与保存需采用相同的显式选择投影，避免默认值在另一入口被物化。
    // Trigger: live 草稿只修改预算即丢失继承成果。
    // Evidence: getRequest 的默认展开改变请求指纹，已有此处过滤逻辑可共享。
    // Replacement: projectPlannerItemPolicies。Risk: Low。Human Review: Required
    // Original code:
    // const policies = this.options.itemPolicies?.flatMap(policy => {
    //   const row = rows.find(row => row.itemId === policy.itemId);
    //   return row ? [{ itemId: policy.itemId, ...(row.supply && policy.supply ? { supply: policy.supply } : {}),
    //     ...(row.output && policy.output ? { output: policy.output } : {}),
    //     ...(row.byproducts && policy.byproducts ? { byproducts: policy.byproducts } : {}) }] : [];
    // });
    const policies = projectPlannerItemPolicies(this.options.itemPolicies, rows);
    if (JSON.stringify(policies) !== JSON.stringify(this.options.itemPolicies)) {
      this.options = { ...this.options, itemPolicies: policies };
      this.wizard.draft.noteReset("eda.itemLogistics");
    }
    // AI-REMOVED 2026-12-02: 物品方式变化后保留显式满边选择，用户可按提示纠正供料。
    // Trigger: ST3-RQ-015 满边要求全部外供固体通过仓库。Evidence: Dialog 验证所有外供行。
    // Replacement: invalidWarehouseSupply。Risk: Low。Human Review: Required。Original code:
    // const rules = new PlannerItemRules(this.registry, this.options);
    // if (rows.some(row => row.supply && rules.requiresWarehouseSupply(row.itemId))) {
    //   this.options = { ...this.options, warehousePortPlacement: createDefaultPlannerOptions().warehousePortPlacement };
    //   this.wizard.draft.noteReset("eda.warehousePortPlacement");
    // }
    const supplyPolicies = this.plan.supplyPolicies?.filter(policy => view.rows.some(row => row.itemId === policy.itemId && !row.inherited));
    if (JSON.stringify(supplyPolicies) !== JSON.stringify(this.plan.supplyPolicies)) {
      this.plan = { ...this.plan, supplyPolicies };
      this.wizard.draft.noteReset("eda.environmentSupply");
    }
  }
}
