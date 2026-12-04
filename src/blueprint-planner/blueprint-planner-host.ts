import { straightenVerifiedDelivery } from "./delivery-straightening";
import { normalizePlannerProductionDimensionOptions } from "@/shared/planner-production-dimensions";
import { hasPlannerAxisConstraints } from "@/shared/planner-dimension-limits";
import { validateBlueprintPlannerDimensionOptions } from "@/shared/planner-dimension-limits";
import { resolvePlannerDimensionConstraint } from "@/shared/planner-dimension-limits";
// AI-REMOVED 2026-11-29:
// Reason: 设备组跨度移出公共尺寸调度。
// Trigger: 普通自动规划和高级自动规划共用生产准备、尺寸分片及组合调度。
// Evidence: 原路径读取摆位状态或单独推导人工准备游标。
// Replacement: 保留绝对边界尺寸、逐口长度和物理存取边。
// Risk: 旧算法计算缓存需要迁移。Human Review: Required。
// Original code:
// import { manualFrameSpans, manualBoundaryMinimumLengths, manualPositionOutlineConstraint, plannerWarehouseSides } from "./manual-frame";
import { manualBoundaryMinimumLengths, manualPositionOutlineConstraint, plannerWarehouseSides } from "./manual-frame";
// AI-REMOVED 2026-10-09:
// Reason: 迁移只在页面启动执行，运行期通过刷新重建工作台。
// Trigger: 用户要求迁移仅做 JSON 转换，移除仿真验收与运行态恢复。
// Evidence: REQ-041 启动、输入采纳与任务恢复调用链。
// Replacement: 启动迁移不再比较算法版本
// Risk: 运行中接收旧数据将刷新页面，仿真保持停止。
// Human Review: Required
// Original code:
// import { BLUEPRINT_RECOGNITION_VERSION } from "./blueprint-recognition-task";
import { adoptIncomingDataAndReload } from "@/shared/data-migration";
import { assertPlannerTaskCycles } from "@/shared/planner-cycle";
import { migrateTaskBlueprintSchemas } from "./task-migration";
import { clonePlannerTask } from "./task-memory";
import { EDA_MIGRATION_VERSION } from "./data-migration";
import { createStableJsonHash } from "@/shared/storage/hash-utils";
import { DEFAULT_BLUEPRINT_OPTIMIZATIONS, hasPlannerStarted, isBlueprintRecognitionRequest, normalizePlannerTaskTitle } from "@/shared/planner-task";
import { createRecognitionTaskFile, parseRecognitionTaskFile, validateRecognitionBoundaries,
  type BlueprintRecognitionTask } from "./blueprint-recognition-task";
import { invalidBlueprintWarehouseSupplies, normalizePlannerProductionInput } from "@/shared/planner-item-policy";
// AI-REMOVED 2026-11-29:
// Reason: 仓库口具体模式已纳入组合身份。
// Trigger: ST3-RQ-004 确定性分支统一调度。
// Evidence: 同步选中、分支额度和尝试续算由任务级账本唯一登记。
// Replacement: deterministic-branch-output.ts
// Risk: 搜索运行顺序和检查点身份变化。
// Human Review: Required
// Original code:
// import { warehouseMaximumRequest, warehousePortProfile, warehouseCountRequest } from "./warehouse-port-schedule";
import { warehouseMaximumRequest, warehousePortProfile } from "./warehouse-port-schedule";
import { PlannerBoundary } from "./boundary";
import { manualLayoutSpace, manualPreparationKey } from "./manual-constraints";
import { plannerOutputModeKey, restorePlannerOutputRequest } from "./output-policy";
import { observable, runInAction } from "mobx";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import type { BlueprintPlannerContract, BlueprintPlannerProgress, BlueprintPlannerRequest, BlueprintPlannerTaskFile } from "@/domain/blueprint-planner";
import { createUuid } from "@/domain/shared/uuid";
    // AI-REMOVED 2026-09-30: 浏览器蓝图库只在保存时加载，避免无头入口依赖浏览器环境。
    // Trigger: Node 客户端启动。Evidence: 同步存储依赖 import.meta.env。
    // Replacement: save 内动态 import。Risk: Low。Human Review: Required
    // Original code:
    // import { createBlueprintFolder, listBlueprintDirectory, saveBlueprintDocument } from "@/shared/storage/blueprint-storage";
import { edaTaskStorage } from "@/shared/storage/eda-task-storage";
import { assertDataMigrationIdle, hasDataMigrationController } from "@/shared/data-migration";
import { reportStorageFailure } from "@/shared/storage/storage-failure";
import { PlannerWorkerClient } from "./worker-client";
import type { PlannerCandidate } from "./candidate";
import { PlannerCandidateError, PlanningBudgetExhausted, PlannerWorkerUnavailableError } from "./model";
import { createPlannerFailureSummary, recordPlannerSearch, recordPlannerVerification,
  type PlannerFailureReason, type PlannerSearchOutcome, type PlannerVerificationOutcome } from "./failure-summary";
import type { PlannerSearchStatistics } from "./search-types";
import { comparePlannerRanks } from "./quality";
import { assertPlannerResultMatchesCandidate, assertPlannerWarehousePorts, assertPlannerCandidateBounds, meetsOperatingLimits, meetsProductionTargets, plannerOutputPerMinute, meetsReactorProduction, resolvePlannerVerificationEngine } from "./verification";
import { PlannerSearchPortfolio } from "./search-portfolio";
// AI-REMOVED 2026-11-29:
// Reason: 输出组合由已登记的确定性身份解析。
// Trigger: ST3-RQ-004 确定性分支统一调度。
// Evidence: 同步选中、分支额度和尝试续算由任务级账本唯一登记。
// Replacement: deterministic-branch-output.ts
// Risk: 搜索运行顺序和检查点身份变化。
// Human Review: Required
// Original code:
// import { PlannerRandom, plannerRandomSeed, createPlannerRandomSeed } from "./search-random";
import { plannerRandomSeed, createPlannerRandomSeed } from "./search-random";
// AI-REMOVED 2026-10-29:
// Reason: 拓扑从批内随机策略提升为独立调度单元。
// Trigger: 每种尺寸×设备×拓扑独享 X 次。
// Evidence: 原策略按尺寸随机抽取拓扑，无法保证逐组合预算。
// Replacement: search-unit.ts
// Risk: 组合增加会延长完整轮转。
// Human Review: Required
// Original code:
// import { nextPlannerStrategy } from "./strategy-schedule";
// AI-REMOVED 2026-11-29:
// Reason: 旧尺寸与单元游标不再分配派发。
// Trigger: ST3-RQ-004 确定性分支统一调度。
// Evidence: 同步选中、分支额度和尝试续算由任务级账本唯一登记。
// Replacement: deterministic-branch-scheduler.ts 和 deterministic-branch-output.ts
// Risk: 搜索运行顺序和检查点身份变化。
// Human Review: Required
// Original code:
// import { createPlannerUnitCatalog, plannerUnitQuota, plannerUnitStrategy, plannerUnitsCompatible, type PlannerUnitCatalog } from "./search-unit";
import { createPlannerUnitCatalog, plannerUnitsCompatible, type PlannerUnitCatalog } from "./search-unit";
import { PlannerDeterministicBranchScheduler, type PlannerBranchLease } from "./deterministic-branch-scheduler";
import { resolvePlannerBranchOutputRequest } from "./deterministic-branch-output";
import { breadthOutlineKey, fixedOutlineMinimum, plannerDeviceArea, PLANNER_MAX_SIDE } from "./search-outline";
// AI-REMOVED 2026-11-29:
// Reason: 固定尺寸清单仅声明候选外框。
// Trigger: ST3-RQ-004 确定性分支统一调度。
// Evidence: 同步选中、分支额度和尝试续算由任务级账本唯一登记。
// Replacement: deterministic-branch-scheduler.ts
// Risk: 搜索运行顺序和检查点身份变化。
// Human Review: Required
// Original code:
// import { findNextPlannerDimensionIndex, minimumPlannerExactBaseArea, plannerDimensionIdentity, partitionPlannerDimensions, plannerDimensionUnitCursor, PLANNER_SHARD_COUNT, PLANNER_DIMENSION_ATTEMPTS } from "./dimension-schedule";
import { minimumPlannerExactBaseArea, partitionPlannerDimensions, plannerDimensionIdentity, PLANNER_SHARD_COUNT, PLANNER_DIMENSION_ATTEMPTS, type PlannerDimensionSchedule } from "./dimension-schedule";
import { initialPlannerArea, plannerAttemptBudget } from "./search-policy";
import { prepareProductionDevices } from "./production-preparation";
import { PlannerPlacement } from "./placement";
import { resolveSearchProfile } from "./search-profile";
import { resolvePlannerAttempt } from "./search-portfolio";
// AI-REMOVED 2026-11-11:
// Reason: 生产任务统一通过支持人工准备的网络入口创建。
// Trigger: REQ-047 人工固定与拓扑冻结。
// Evidence: 调度准备与候选均调用 createManualProductionNetwork。
// Replacement: ./manual-layout createManualProductionNetwork
// Risk: Low。Human Review: Required。
// Original code:
// import { createProductionNetwork } from "./production-network";
import { createManualProductionNetwork, prepareManualLayout, verifyManualPreparation } from "./manual-layout";
import { applyReactorProductionLayout, createReactorProductionDomain } from "./reactor-production";
import { isRoutingReactor } from "./reactor-routing";
import { assertManualLayoutReady } from "./manual-constraints";
import { emptyPlannerCheckpoint, parsePlannerTaskFile, PLANNER_ALGORITHM_VERSION, validatePlannerTaskOptions, validateTaskRequest, type PlannerCheckpoint, type PlannerParallelCheckpoint, type PlannerShardCheckpoint } from "./task-checkpoint";
import { restorePlannerTaskFile } from "./task-migration";
import { plannerRequestKey, restorePlannerSeed, withPlannerExecutionOptions } from "./search-seed";
import { inspectBlueprintBoundaries, blueprintBoundaryKey, assertBlueprintRecognition, assertBlueprintSteadyState } from "./blueprint-analysis";
import { blueprintRecognitionScene } from "./blueprint-scene";
import { identifyBlueprintNetwork } from "./blueprint-network";
import { assertBlueprintPreserved } from "./blueprint-constraints";
import { withBlueprintConverterStartup } from "./blueprint-startup";
import { excludeDisconnectedBlueprintPipes, withBlueprintDisconnectionWarning } from "./blueprint-disconnections";
import { PlannerGpuLayoutPool } from "./gpu-layout-pool";
import { browserPlannerResources, observePlannerPressure, plannerConcurrencyLimit, PlannerAutomaticConcurrency, PlannerConcurrencyMemory,
  type PlannerResourceHints, type PlannerConcurrencySample } from "./automatic-concurrency";

interface PlannerTask {
  file: BlueprintPlannerTaskFile & { request: BlueprintPlannerRequest; checkpoint: PlannerCheckpoint };
  originTaskId: string;
  portfolio: PlannerSearchPortfolio;
  portfolios: Map<number, PlannerSearchPortfolio>;
  scheduler?: PlannerDeterministicBranchScheduler;
  liveEvaluations: Map<number, number>;
  activeShards: Set<number>;
// AI-REMOVED 2026-10-10:
// Reason: 唯一尺寸归属与分片租约已经保证互斥，无需临时尺寸占用表。
// Trigger: 用户要求固定尺寸唯一归属 32 分片、跨领取轮转和验收后统一切换。
// Evidence: 旧调度每次临时选尺寸，旧任务回写可能覆盖新游标。
// Replacement: 本文件新尺寸调度
// Risk: 调度顺序与历史任务恢复语义变化；由分片及 Host 回归覆盖。
// Human Review: Required
// Original code:
//   activeShapes: Set<string>;

  abort: AbortController;
  resumedAt: number | null;
  roundStartedEvaluations: number;
  remaining: number;
  running: Promise<void> | null;
}

/** 元数据写入也使用同一队列；延迟恢复的任务无须为改名加载搜索运行时。 */
type PersistablePlannerTask = PlannerTask | BlueprintRecognitionTask | { file: BlueprintPlannerTaskFile };

export interface BlueprintPlannerHost extends BlueprintPlannerContract {
  dispose(): void;
// AI-REMOVED 2026-10-09:
// Reason: 迁移只在页面启动执行，运行期通过刷新重建工作台。
// Trigger: 用户要求迁移仅做 JSON 转换，移除仿真验收与运行态恢复。
// Evidence: REQ-041 启动、输入采纳与任务恢复调用链。
// Replacement: whenSettled；运行期迁移已删除
// Risk: 运行中接收旧数据将刷新页面，仿真保持停止。
// Human Review: Required
// Original code:
//   pauseForMigration(): Promise<void>;
//   reloadAfterMigration(): Promise<void>;
  whenSettled(): Promise<void>;
}

/** 浏览器与无头客户端只替换 IO，任务状态机、检查点与验收共用。 */
export interface PlannerHostOptions {
  readonly resourceHints?: PlannerResourceHints;
  readonly worker?: Pick<PlannerWorkerClient, "build" | "dispose">;
  readonly workerFactory?: () => Pick<PlannerWorkerClient, "build" | "dispose">;
  /** 内部对照入口；不新增产品设置。默认自动并发下增加一个硬件 GPU 通道。 */
  // 订正 2026-10-07：产品已拆分 gpu 选项；此内部入口仅可禁用 GPU，不再依赖 CPU 自动并发。
  readonly gpuLayout?: boolean;
  readonly gpuWorkerFactory?: () => Pick<PlannerWorkerClient, "build" | "dispose" | "gpuAvailable">;
  readonly storage?: (Pick<typeof edaTaskStorage, "load" | "save" | "delete">
    & Partial<Pick<typeof edaTaskStorage, "loadQuarantined" | "saveQuarantined">>) | null;
  readonly roundLimit?: () => number;
  readonly shardSelection?: { readonly count: number; readonly start: number; readonly end: number };
}

export function createBlueprintPlannerHost(workspace: WorkspaceContract, options: PlannerHostOptions = {}): BlueprintPlannerHost {
  const rank = (candidate: PlannerCandidate) => ({ area: candidate.metrics.area,
    outputStashCount: candidate.search.quality?.outputStashCount,
    secondary: candidate.search.quality?.secondary ?? candidate.metrics.score });
  const candidateSearchTarget = (candidate: PlannerCandidate) => JSON.stringify({
    blueprintId: candidate.execution.blueprint.blueprintId, ...rank(candidate) });
  const state = observable<{ activeTaskId: string | null; revision: number }>({ activeTaskId: null, revision: 0 });
// AI-REMOVED 2026-10-09:
// Reason: 迁移只在页面启动执行，运行期通过刷新重建工作台。
// Trigger: 用户要求迁移仅做 JSON 转换，移除仿真验收与运行态恢复。
// Evidence: REQ-041 启动、输入采纳与任务恢复调用链。
// Replacement: reportStorageFailure；存储失败不再反馈全局迁移
// Risk: 运行中接收旧数据将刷新页面，仿真保持停止。
// Human Review: Required
// Original code:
//   const migrationWriteErrors = new Map<string, unknown>();
  const tasks = new Map<string, PlannerTask>();
  // 识别使用阶段检查点，不实例化尚未存在的搜索计划或种子池。
  const recognitionTasks = new Map<string, BlueprintRecognitionTask>();
  // 无法恢复的记录独立保留原文，禁止生命周期自动保存覆盖它们。
  const blockedTasks = new Map<string, { file: BlueprintPlannerTaskFile; progress: BlueprintPlannerProgress }>();
  const deferredTasks = new Map<string, { file: BlueprintPlannerTaskFile; progress: BlueprintPlannerProgress; originTaskId: string }>();
  let deferredOperation: Promise<void> | null = null;
  let restoringTask: { id: string; abort: AbortController } | null = null;
  const retainedProgress = (file: BlueprintPlannerTaskFile, error: unknown, taskId = file?.taskId): BlueprintPlannerProgress => {
    const id = taskId;
    const count = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : 0;
    const evaluatedProposals = count(file?.progress?.evaluatedProposals);
    const history = file?.progress?.areaHistory;
    const schedule = file?.algorithmVersion === PLANNER_ALGORITHM_VERSION
      ? (file.checkpoint as PlannerCheckpoint | undefined)?.parallel?.dimensionSchedule : undefined;
    const initialArea = file?.progress?.initialArea ?? (schedule?.generation === 0 ? schedule.targetArea : undefined);
    return { ...file?.progress, taskId: id, status: "failed", phase: "preparing",
      startedAt: Number.isFinite(file?.progress?.startedAt) ? file.progress.startedAt : 0,
      elapsedMs: Number.isFinite(file?.progress?.elapsedMs) && file.progress.elapsedMs >= 0 ? file.progress.elapsedMs : 0,
      estimatedProgress: null, candidateCount: count(file?.progress?.candidateCount), evaluatedProposals,
      roundEvaluatedProposals: count(file?.progress?.roundEvaluatedProposals),
      validatedCandidateCount: count(file?.progress?.validatedCandidateCount), activeWorkerCount: 0, bestArea: null,
      initialArea: Number.isSafeInteger(initialArea) && initialArea! > 0 ? initialArea : undefined,
      // 原文可包含损坏字段；展示历史必须能被图表安全读取，导出仍保留完整原文。
      areaHistory: Array.isArray(history) && history.every(point => point && Number.isSafeInteger(point.evaluatedProposals)
        && point.evaluatedProposals >= 0 && point.evaluatedProposals <= evaluatedProposals
        && Number.isSafeInteger(point.bestArea) && point.bestArea > 0) ? structuredClone(history) : [],
      message: `任务无法继续，原始记录已保留，可导出或删除。${errorMessage(error)}` };
  };
  const retainBlocked = (file: BlueprintPlannerTaskFile, error: unknown, taskId = file?.taskId) => {
    blockedTasks.set(taskId, { file: structuredClone(file), progress: retainedProgress(file, error, taskId) });
  };
  const deferredResultChecks = new WeakMap<BlueprintPlannerTaskFile, boolean>();
  const canExposeDeferredResult = (file: BlueprintPlannerTaskFile): boolean => {
    // AI-REMOVED 2026-11-21: Reason: 损坏request可能为null，探测也必须位于容错边界内。
    // Trigger: 坏记录启动即failed，破坏既有waiting/继续才阻断契约。
    // Replacement: 下方try内检查。Risk: Low；原件保持导出。Human Review: Required。
    // Original code:
    // if (isBlueprintRecognitionRequest(file.request) || file.request.blueprintSource) return true;
    const cached = deferredResultChecks.get(file);
    if (cached !== undefined) return cached;
    let valid = false;
    try {
      if (isBlueprintRecognitionRequest(file.request) || file.request.blueprintSource) return true;
      const point = file.checkpoint as PlannerCheckpoint;
      if (file.algorithmVersion === PLANNER_ALGORITHM_VERSION && point.best && point.result) {
        assertPlannerCandidateBounds(workspace.registry, point.best.candidate);
        assertPlannerWarehousePorts(workspace.registry, file.request, point.best.candidate);
        assertPlannerResultMatchesCandidate(point.best.candidate, point.result);
        valid = meetsReactorProduction(workspace.registry, point.best.candidate, point.best.report);
      }
    } catch { /* 原文可继续导出；不能将未恢复的旧成果展示为当前可用结果。 */ }
    deferredResultChecks.set(file, valid);
    return valid;
  };
  const deferTask = (file: BlueprintPlannerTaskFile, originTaskId = (file.algorithmVersion === PLANNER_ALGORITHM_VERSION
    ? (file.checkpoint as PlannerCheckpoint)?.parallel?.originTaskId : undefined) ?? file.taskId) => {
    const next = { file: structuredClone(file), originTaskId, progress: { ...retainedProgress(file, ""),
      status: "waiting", planningStarted: hasPlannerStarted(file.progress), bestArea: canExposeDeferredResult(file) ? file.progress?.bestArea ?? null : null,
      message: "任务已读取，继续计算时恢复。" } as BlueprintPlannerProgress };
    const existing = deferredTasks.get(file.taskId);
    // 保留待写队列持有的记录引用，连续配置修改只保存最新输入。
    if (existing) Object.assign(existing, next); else deferredTasks.set(file.taskId, next);
  };
  const concurrencyMemory = new PlannerConcurrencyMemory();
  let gpuPool: PlannerGpuLayoutPool | null = null;
  const worker = options.worker ?? new PlannerWorkerClient(false, () => gpuPool, workspace.registry);
  const workers = new Map<number, Pick<PlannerWorkerClient, "build" | "dispose">>();
  const workerFor = (index: number) => {
    const existing = workers.get(index);
    if (existing) return existing;
    // 2026-10-07：普通通道全部保留 CPU；GPU 通道独立领取同一队列的分片。
    // AI-CORRECTION 2026-10-14：普通通道也可把已有数值批次交给共享 GPU；完整规则与布线仍由本通道执行。
    const created = index === 0 ? worker : options.workerFactory?.() ?? new PlannerWorkerClient(false, () => gpuPool, workspace.registry);
    workers.set(index, created);
    return created;
  };
  const storage = options.storage === undefined ? edaTaskStorage : options.storage;
  let disposed = false, loaded = storage === null;
  const restorationAbort = new AbortController();
  let latestId: string | undefined;
  let writes: Promise<void> = Promise.resolve();
  const pendingWrites = new Set<PersistablePlannerTask>();
  const immediateWrites = new Set<PersistablePlannerTask>();
  let writing = false;
  let lastWriteAt = -Infinity;
  let flushWrite: (() => void) | null = null;
  let notificationTimer: ReturnType<typeof setTimeout> | null = null;
  let lastNotificationAt = -Infinity;
  // 导入包含异步持久化；从准入到提交占用入口，避免导入期间启动计算。
  let importing = false;
  const notify = (immediate = true) => {
    if (disposed) return;
    if (!immediate && performance.now() - lastNotificationAt < 250) {
      notificationTimer ??= setTimeout(() => { notificationTimer = null; notify(); },
        Math.max(0, 250 - (performance.now() - lastNotificationAt)));
      return;
    }
    if (notificationTimer !== null) { clearTimeout(notificationTimer); notificationTimer = null; }
    lastNotificationAt = performance.now();
    runInAction(() => { state.revision++; });
  };
  const elapsed = (task: PlannerTask | BlueprintRecognitionTask) => task.file.progress.elapsedMs + (task.resumedAt === null ? 0 : performance.now() - task.resumedAt);
  // 只保存已完成的搜索阶段；运行中的计数没有可恢复的退火状态，刷新后必须从安全边界重做。
// AI-REMOVED 2026-10-07:
// Reason: 持久化队列同时保存识别阶段和搜索检查点。
// Trigger: 用户要求识别任务可恢复、自动识别出口与预览联动。
// Evidence: 原实现只在识别成功后建任务，边界必须全部手动补齐。
// Replacement: src/blueprint-planner/blueprint-planner-host.ts snapshot
// Risk: 已保存规划任务保留原有格式和验收；Human Review: Required
// Original code:
//   const snapshot = (task: PlannerTask): BlueprintPlannerTaskFile => structuredClone({ ...task.file,
//     progress: { ...task.file.progress, elapsedMs: elapsed(task), evaluatedProposals: task.file.checkpoint.evaluations,
//       candidateCount: task.file.checkpoint.attempt,
//       roundEvaluatedProposals: Math.max(0, task.file.checkpoint.evaluations - task.roundStartedEvaluations), activeWorkerCount: 0 },
//     checkpoint: { ...task.file.checkpoint, portfolio: task.portfolio.snapshot() } });
  const snapshot = (task: PersistablePlannerTask): BlueprintPlannerTaskFile => {
    if (!("resumedAt" in task)) return structuredClone(task.file);
    if (!("portfolio" in task)) return structuredClone({ ...task.file,
      progress: { ...task.file.progress, elapsedMs: elapsed(task), activeWorkerCount: 0 } });
    return structuredClone({ ...task.file,
      progress: { ...task.file.progress, elapsedMs: elapsed(task), evaluatedProposals: task.file.checkpoint.evaluations,
        candidateCount: task.file.checkpoint.attempt,
        roundEvaluatedProposals: Math.max(0, task.file.checkpoint.evaluations - task.roundStartedEvaluations), activeWorkerCount: 0 },
      checkpoint: { ...task.file.checkpoint, portfolio: task.portfolio.snapshot() } });
  };
  const persist = (task: PersistablePlannerTask, immediate = false) => {
    if (storage === null) return;
    // AI-REMOVED 2026-10-03:
    // Reason: 写入较慢时，Promise 链会无限保留每个批次的完整 32 分片快照。
    // Trigger: 用户报告 12 和 8 并发快速 OOM。
    // Evidence: checkpoint-memory.test.ts 阻塞首次写入后，32 个真实 Worker 批次仍逐次深拷贝任务。
    // Replacement: 下方待写任务集合与单写入循环；取出任务时才复制最新已提交状态。
    // Risk: 中间检查点合并；最终结算仍等待全部待写任务。Human Review: Required
    // Original code:
    // const file = snapshot(task);
    // writes = writes.then(() => storage.save(file)).catch(error => reportStorageFailure("eda-task", error));
    pendingWrites.add(task);
    if (immediate) immediateWrites.add(task);
    // 运行时只保留最新引用，两秒内合并检查点；收尾与关闭立即唤醒，仍等待最终写入。
    // 识别阶段只在边界、输入和出口确认时提交，立即落盘；搜索批次仍合并写入。
    // AI-CORRECTION 2026-10-11：零提案的启动状态立即提交，避免首次启动标记被搜索批次的两秒合并延迟。
    // AI-CORRECTION 2026-10-11：只立即提交首次启动标记；其余零提案检查点仍合并，保留存储调度间隔。
    if (disposed || !("portfolio" in task) || task.file.progress.status !== "running" || immediate) flushWrite?.();
    if (writing) return;
    writing = true;
    writes = Promise.resolve().then(async () => {
      try {
        while (pendingWrites.size > 0) {
          const delay = 2000 - (performance.now() - lastWriteAt);
          if (!disposed && delay > 0 && [...pendingWrites].every(value => "portfolio" in value && value.file.progress.status === "running" && !immediateWrites.has(value))) {
            await new Promise<void>(resolve => {
              const timer = setTimeout(() => { flushWrite = null; resolve(); }, delay);
              flushWrite = () => { clearTimeout(timer); flushWrite = null; resolve(); };
            });
          }
          const next = pendingWrites.values().next().value!;
          pendingWrites.delete(next);
          immediateWrites.delete(next);
          lastWriteAt = performance.now();
          // 等待期间只保留任务引用；写入中的独立快照不会随继续搜索而变化。
          try { await storage.save(snapshot(next)); }
          catch (error) { reportStorageFailure("eda-task", error); }
        }
      } finally { writing = false; }
    });
  };
  const publish = (task: PlannerTask | BlueprintRecognitionTask, patch: Partial<BlueprintPlannerProgress>, immediate = true) => {
    if (!("portfolio" in task) && patch.message !== undefined) patch = { ...patch,
      message: withBlueprintDisconnectionWarning(workspace.registry, task.file.request.input, patch.message) };
    const spent = elapsed(task);
    if (task.resumedAt !== null) task.resumedAt = performance.now();
    task.file = { ...task.file, progress: { ...task.file.progress, ...patch, elapsedMs: spent } };
    notify(immediate);
  };
  const assertReady = () => {
    assertDataMigrationIdle();
    if (disposed) throw new Error("规划器已关闭。");
    if (!loaded) throw new Error("正在读取历史计算任务，请稍候。");
  };
  // 草稿只封装输入与空检查点；下载不触发计算，也不写入任务历史。
  const createTaskFile = (request: BlueprintPlannerRequest, taskId = createUuid(), randomSeed = request.options.randomSeed ?? createPlannerRandomSeed()):
    BlueprintPlannerTaskFile & { request: BlueprintPlannerRequest; checkpoint: PlannerCheckpoint } => ({
    formatVersion: 1, algorithmVersion: PLANNER_ALGORITHM_VERSION, taskId,
    request: structuredClone({ ...request, options: { ...(request.blueprintSource ? request.options : normalizePlannerProductionDimensionOptions(request.options)),
      ...(request.options.randomSeed === undefined ? {} : { randomSeed }) } }),
    checkpoint: { ...emptyPlannerCheckpoint(), randomSeed }, progress: { taskId, status: "waiting",
      phase: "preparing", planningStarted: false, startedAt: Date.now(), elapsedMs: 0, estimatedProgress: null, candidateCount: 0,
      evaluatedProposals: 0, roundEvaluatedProposals: 0,
      validatedCandidateCount: 0, bestArea: null, areaHistory: [], message: null, initialArea: request.options.initialArea },
  });
  const createBlueprintPlanningFile = (request: BlueprintPlannerRequest, baseline: NonNullable<PlannerCheckpoint["blueprintBaseline"]>,
    source: Pick<BlueprintPlannerTaskFile, "progress" | "title">, randomSeed?: number) => {
    const { progress, title } = source;
    const candidate = baseline.candidate, execution = candidate.execution, report = baseline.report;
    assertPlannerCandidateBounds(workspace.registry, candidate);
    const file = { ...createTaskFile(request, progress.taskId, randomSeed), title };
    const requiresTankConstruction = request.options.converterStartup === "tank" && Boolean(execution.scene.scheduledSlots?.length);
    const network = restorePlannerSeed(workspace.registry, request, candidate.seed!).network;
    const boundary = new PlannerBoundary(workspace.registry, network, candidate.metrics);
    const invalidPorts = request.options.warehousePortPlacement !== "any"
      && boundary.resolve(network.nodes.map(node => ({ ...node.entity.position, rotation: node.entity.rotation }))).violations > 0;
    const best = requiresTankConstruction || invalidPorts ? null : structuredClone(baseline);
    // 保底结果也作为独立交付副本；保存到自动规划不能改写原蓝图库记录。
    // 订正 2026-10-09：借一次补料识别的携罐任务只有产率参考，先完成实体启动罐再进入最佳结果。
    if (best) best.candidate.execution.blueprint.blueprintId = createUuid();
    return parsePlannerTaskFile({ ...file, checkpoint: { ...file.checkpoint, blueprintBaseline: baseline, best,
      portfolio: new PlannerSearchPortfolio(request, best?.candidate.seed).snapshot(),
      result: best ? { taskId: progress.taskId, blueprint: best.candidate.execution.blueprint, folderId: null,
        metrics: candidate.metrics, connections: [], measuredOutputs: request.plan.targets, warmupSeconds: execution.warmupSeconds,
        observationSeconds: report.observationSeconds, elapsedMs: progress.elapsedMs } : null },
      progress: { ...file.progress, startedAt: progress.startedAt, elapsedMs: progress.elapsedMs,
        message: withBlueprintDisconnectionWarning(workspace.registry, request.blueprintSource!, requiresTankConstruction
          ? "蓝图产率已识别，开始优化后将构建自启动供气。" : "蓝图识别完成，可以开始优化。"),
        bestArea: best ? candidate.metrics.area : null,
        initialArea: best ? candidate.metrics.area : initialPlannerArea(plannerDeviceArea(workspace.registry, candidate.seed!.network.nodes)),
        areaHistory: best ? [{ evaluatedProposals: 0, bestArea: candidate.metrics.area }] : [] } }, workspace.registry);
  };
  const requireTask = (id: string) => {
    assertReady();
    const blocked = blockedTasks.get(id);
    if (blocked) throw new Error(blocked.progress.message!);
    const task = tasks.get(id);
    if (!task) throw new Error("计算任务不存在。");
    return task;
  };
  const materialize = (file: ReturnType<typeof parsePlannerTaskFile>): PlannerTask => {
    const parsed = { ...file, progress: { ...file.progress, planningStarted: hasPlannerStarted(file.progress) } };
    const portfolio = new PlannerSearchPortfolio(parsed.request);
    portfolio.restore(parsed.checkpoint.portfolio);
    const portfolios = new Map<number, PlannerSearchPortfolio>();
    for (const shard of parsed.checkpoint.parallel?.shards ?? []) {
      const pool = new PlannerSearchPortfolio(parsed.request);
      pool.restore(shard.portfolio);
      portfolios.set(shard.index, pool);
    }
    return { file: parsed, originTaskId: parsed.checkpoint.parallel?.originTaskId ?? parsed.taskId,
      portfolio, portfolios, liveEvaluations: new Map(), activeShards: new Set(), abort: new AbortController(),
      resumedAt: null, roundStartedEvaluations: parsed.checkpoint.evaluations - parsed.progress.roundEvaluatedProposals, remaining: 0, running: null };
  };
  const restore = async (file: BlueprintPlannerTaskFile, signal = restorationAbort.signal): Promise<PlannerTask> => {
    const parsed = await restorePlannerTaskFile(file, workspace.registry, async execution => {
      restorationAbort.signal.throwIfAborted();
      if (workspace.simulation === null) throw new Error("仿真服务不可用，无法验收旧最优蓝图。");
      const report = await workspace.simulation.actions.runBlueprint(execution, AbortSignal.any([restorationAbort.signal, signal]));
      signal.throwIfAborted();
      restorationAbort.signal.throwIfAborted();
      return report;
    });
    restorationAbort.signal.throwIfAborted();
    return materialize(parsed);
  };
  const restoreDeferred = async (id: string): Promise<PlannerTask> => {
    assertReady();
    const deferred = deferredTasks.get(id);
    if (!deferred) return requireTask(id);
    if (state.activeTaskId !== null || importing) throw new Error("已有任务正在计算、保存或导入。");
    const abort = new AbortController();
    restoringTask = { id, abort };
    runInAction(() => { state.activeTaskId = id; });
    deferred.progress = { ...deferred.progress, status: "running", roundEvaluatedProposals: 0, message: "正在恢复计算任务" };
    notify();
    try {
      const task = await restore(deferred.file, abort.signal);
      task.originTaskId = task.file.checkpoint.parallel?.originTaskId ?? deferred.originTaskId;
      abort.signal.throwIfAborted();
      await storage?.save(snapshot(task));
      abort.signal.throwIfAborted();
      restorationAbort.signal.throwIfAborted();
      tasks.set(id, task);
      deferredTasks.delete(id);
      return task;
    } catch (error) {
      deferred.progress = { ...deferred.progress, status: abort.signal.aborted ? "waiting" : "failed",
        message: abort.signal.aborted ? "恢复已暂停，原始任务已保留。" : `无法继续计算，原始任务已保留。${errorMessage(error)}` };
      throw error;
    } finally {
      restoringTask = null;
      runInAction(() => { state.activeTaskId = null; });
      notify();
    }
  };
  const settle = async (task: PlannerTask) => {
    publish(task, { estimatedProgress: null, activeWorkerCount: 0 });
    task.resumedAt = null;
    persist(task);
    await writes;
    task.running = null;
    if (state.activeTaskId === task.file.taskId) runInAction(() => { state.activeTaskId = null; });
    notify();
  };
  const check = (task: PlannerTask) => {
    if (disposed || task.abort.signal.aborted) throw new DOMException("计算已暂停", "AbortError");
    // AI-REMOVED 2026-09-30:
    // Reason: 改为提案预算与真实累计计数，预览保留任务窗口。
    // Trigger: 用户批准本轮接口与交互调整。
    // Evidence: 原实现使用时间截止或关闭任务面板。
    // Replacement: src/blueprint-planner/blueprint-planner-host.ts
    // Risk: Low。Human Review: Required
    // Original code:
    //     if (performance.now() >= task.deadline) throw new PlanningBudgetExhausted();

  };

  const prepareParallel = (task: PlannerTask, concurrency: number | "auto"): PlannerParallelCheckpoint => {
    const point = task.file.checkpoint;
    const requested = options.shardSelection;
    point.randomSeed ??= task.file.request.options.randomSeed ?? plannerRandomSeed(`${task.originTaskId}/${PLANNER_ALGORITHM_VERSION}`);
    // AI-REMOVED 2026-10-02:
    // Reason: Worker 数曾决定分片数，增减并发会重排同一搜索任务。
    // Trigger: 用户要求多 Worker 唯一批次与暂停后尺寸访问记录连续。
    // Evidence: 原 count 随 concurrency 增长，prepareParallel 会重建分片序列。
    // Replacement: 浏览器固定 32 个虚拟分片，Worker 仅是可调整的执行容量。
    // Risk: 检查点增加空分片；Human Review: Required。
    // Original code:
    // const count = requested?.count ?? Math.max(point.parallel?.count ?? 0, concurrency);
    const count = PLANNER_SHARD_COUNT;
    if (requested && requested.count !== count) throw new Error("尺寸调度固定使用 32 个分片。");
    if (concurrency !== "auto" && (!Number.isSafeInteger(concurrency) || concurrency < 1 || concurrency > 32)) {
      throw new Error("并发计算数必须介于 1 到 32。");
    }
    if (!Number.isSafeInteger(count) || count < 1 || count > 32
      || (requested && (!Number.isSafeInteger(requested.start)
        || !Number.isSafeInteger(requested.end) || requested.start < 0 || requested.end > count
        || requested.start >= requested.end))) throw new Error("分片范围无效。");
    if (point.parallel && point.parallel.count !== count
      && (count < point.parallel.count || point.parallel.ownedShards.length !== point.parallel.count)) {
      throw new Error("已分片任务不能改变总分片数，请先合并全部分片。");
    }
    // AI-CORRECTION 2026-11-29：恢复已有独立范围时继续使用保存的所有权；显式范围只可从已有范围细分。
    const previousOwned = point.parallel?.count === count ? point.parallel.ownedShards : undefined;
    const ownedShards = requested ? Array.from({ length: requested.end - requested.start }, (_, offset) => requested.start + offset)
      : previousOwned ?? Array.from({ length: count }, (_, index) => index);
    if (previousOwned && ownedShards.some(index => !previousOwned.includes(index))) throw new Error("不能扩大离线分片范围，请先合并各分片任务。");
    const splitting = ownedShards.length < (previousOwned?.length ?? count);
    const creditOwner = point.unspentEvaluationsOwner ?? point.parallel?.ownedShards[0] ?? ownedShards[0]!;
    if (!ownedShards.includes(creditOwner)) point.unspentEvaluations = 0;
    point.unspentEvaluationsOwner = ownedShards[0];
    task.file = { ...task.file, request: { ...task.file.request,
      options: { ...task.file.request.options, concurrency } } };
    if (point.parallel && point.parallel.count !== count) {
      const previous = point.parallel;
      const baseVariant = Math.max(...previous.shards.map(shard => shard.nextVariant));
      // AI-REMOVED 2026-10-02:
      // Reason: 新虚拟分片不预复制当前最佳种子。
      // Trigger: 固定分片数后的检查点体积控制。
      // Evidence: 运行时可从 point.best 按需引入种子。
      // Replacement: run 中分片领任务时的按需 remember；Risk: Low；Human Review: Required。
      // Original code:
      // const initialPortfolio = new PlannerSearchPortfolio(task.file.request, point.best?.candidate.seed).snapshot();
      point.parallel = { count, originTaskId: task.originTaskId, baseAttempt: point.attempt, baseVariant, nextShard: previous.nextShard % count,
        baseEvaluations: point.evaluations, baseValidatedCandidates: task.file.progress.validatedCandidateCount,
        requestKey: plannerRequestKey(task.file.request), ownedShards,
        shards: Array.from({ length: count }, (_, index) => ({ index, nextVariant: baseVariant + index,
          attempts: 0, evaluations: 0, validatedCandidates: 0,
          // AI-REMOVED 2026-10-02:
          // Reason: 新虚拟分片无需预复制大蓝图种子，执行时才从当前最佳引入。
          // Trigger: 固定 32 分片时避免持久化 32 份相同布局。
          // Evidence: 旧扩容将 initialPortfolio 深拷贝到每个新分片。
          // Replacement: 空种子池与运行时按需 remember；Risk: Low；Human Review: Required。
          // Original code:
          // portfolio: structuredClone(previous.shards[index]?.portfolio ?? initialPortfolio),
          portfolio: structuredClone(previous.shards[index]?.portfolio ?? { pools: [] }),
          pendingCandidate: previous.shards[index]?.pendingCandidate ?? null,
          // AI-REMOVED 2026-10-02:
          // Reason: 扩大总分片数时，旧尝试计数已归入 baseAttempt，旧尺寸访问次数不能归给新分片。
          // Trigger: 从较小总分片数的协作任务导入浏览器固定 32 分片。
          // Evidence: 检查点要求每分片尺寸访问总数不超过该分片的新尝试次数。
          // Replacement: 新分片从空尺寸访问记录开始；Risk: 转换前的尺寸频次不参与之后排序；Human Review: Required。
          // Original code:
          // shapeVisits: structuredClone(previous.shards[index]?.shapeVisits ?? {})
          shapeVisits: {} })) };
      task.portfolios.clear();
    }
    if (!point.parallel) {
      const initialPortfolio = task.portfolio.snapshot();
      point.parallel = { count, originTaskId: task.originTaskId, baseAttempt: point.attempt, baseVariant: 0, nextShard: 0,
        baseEvaluations: point.evaluations, baseValidatedCandidates: task.file.progress.validatedCandidateCount,
        requestKey: plannerRequestKey(task.file.request), ownedShards,
        shards: Array.from({ length: count }, (_, index) => ({ index, nextVariant: index,
          attempts: 0, evaluations: 0, validatedCandidates: 0,
          // AI-REMOVED 2026-10-02:
          // Reason: 仅实际领取任务的分片需要持有种子布局。
          // Trigger: 浏览器固定 32 虚拟分片；Evidence: 原代码逐分片复制同一种子。
          // Replacement: 首分片保留原种子，其余按需引入；Risk: Low；Human Review: Required。
          // Original code:
          // portfolio: structuredClone(initialPortfolio),
          portfolio: index === 0 ? structuredClone(initialPortfolio) : { pools: [] },
          pendingCandidate: index === 0 ? point.pendingCandidate : null, shapeVisits: {} })) };
      point.pendingCandidate = null;
    } else point.parallel.ownedShards = ownedShards;
    if (splitting) {
      point.parallel.branchFork ??= { sequence: point.branches?.sequence ?? 0,
        fingerprint: createStableJsonHash([point.branches, point.branchOrigins, point.branchVersions]) };
      if (point.branches) {
        const ownCombinations = new Set(point.branches.selections.filter(({ selection }) => ownedShards.includes(selection.owner))
          .map(({ selection }) => selection.combinationId));
        point.branches.selected = point.branches.selected.filter(id => ownCombinations.has(id));
      }
    }
    for (const shard of point.parallel.shards) if (!task.portfolios.has(shard.index)) {
      const portfolio = new PlannerSearchPortfolio(task.file.request);
      portfolio.restore(shard.portfolio);
      task.portfolios.set(shard.index, portfolio);
    }
    const workerCount = Math.min(concurrency === "auto" ? 1 : concurrency, ownedShards.length);
    for (const [index, current] of workers) if (index >= workerCount) {
      current.dispose();
      workers.delete(index);
    }
    return point.parallel;
  };

  async function run(task: PlannerTask): Promise<void> {
    const point = task.file.checkpoint;
    const parallel = point.parallel!;
    const deterministic = task.file.request.options.deterministicSearch === true;
    // AI-REMOVED 2026-11-13:
    // Reason: 停止判断统一支持首解与面积阈值，原专用函数被替代。
    // Trigger: REQ-047 面积严格小于指定阈值后停止。
    // Evidence: 搜索派发、取消和尾额结算必须使用同一终止条件。
    // Replacement: 下方 areaTargetReached 与 terminationReached。
    // Risk: Low；正式验收之后才触发。Human Review: Required。
    // Original code:
    // const firstSolutionReached = () => task.file.request.options.stopAfterFirstSolution === true && point.best !== null;
    const areaTargetReached = () => point.best !== null && task.file.request.options.stopAreaBelow !== undefined
      && point.best.candidate.metrics.area < task.file.request.options.stopAreaBelow;
    const terminationReached = () => point.best !== null && (task.file.request.options.stopAfterFirstSolution === true || areaTargetReached());
    const failures = point.failureSummary ??= createPlannerFailureSummary(PLANNER_ALGORITHM_VERSION, point.attempt, point.evaluations);
    let scheduler: PlannerDeterministicBranchScheduler;
    const budgetAtStart = point.unspentEvaluations ?? task.remaining;
    let searchAbort = new AbortController();
    const cancelSearch = () => searchAbort.abort();
    task.abort.signal.addEventListener("abort", cancelSearch);
    // AI-REMOVED 2026-10-07:
    // Reason: 导入重新分配蓝图 ID 时也须更新当前搜索目标引用，复用同一目标编码。
    // Trigger: 全局重调度检查点的导出、导入连续性。
    // Evidence: importTask 原有蓝图 ID 重分配行为。
    // Replacement: Host 级 rank / candidateSearchTarget；Risk: Low；Human Review: Required。
    // Original code:
    // const rank = (candidate: PlannerCandidate) => ({ area: candidate.metrics.area,
    //   outputStashCount: candidate.search.quality?.outputStashCount,
    //   secondary: candidate.search.quality?.secondary ?? candidate.metrics.score });
    const canImprove = (candidate: PlannerCandidate) => point.best === null
      || comparePlannerRanks(rank(candidate), rank(point.best.candidate)) < 0;
    const searchTarget = () => point.best ? candidateSearchTarget(point.best.candidate) : undefined;
    const idleStatus = () => point.result !== null && point.savedBlueprintId === point.result.blueprint.blueprintId ? "completed" as const : "waiting" as const;
    let lastFailure = "尚未找到通过验证的布局";
    let interruption: unknown = null;
    let preparationComplete = false, executionUnavailable = false;
// AI-REMOVED 2026-10-06:
// Reason: 串行 Promise 链改为共享资源额度内的验证队列。
// Trigger: 用户要求吸收 CPU 并发优化。
// Evidence: 原搜索与串行验证独立占用资源，验证积压无法并行消化。
// Replacement: verificationQueue / verificationActive / settleVerifications
// Risk: 取消时必须保留未验证候选并等待全部在途操作。
// Human Review: Required
// Original code:
//     let verificationTail: Promise<void> = Promise.resolve();
    const verificationQueue: Array<{ shard: PlannerShardCheckpoint; portfolio: PlannerSearchPortfolio }> = [];
    const verificationActive = new Map<Promise<void>, number>();
    const searchStarted = new Map<number, number>();
    let searchBusyMs = 0, verificationBusyMs = 0, completedVerifications = 0;
    let maximum = 1, target = 1, verificationTarget = 1;
    let pendingVerifications = 0;
    const verifying = new Set<number>();
    let wake: (() => void) | null = null;
    let stopMonitoring = () => {};
    const active = new Map<number, Promise<void>>();
    let gpuWorker: Pick<PlannerWorkerClient, "build" | "dispose" | "gpuAvailable"> | null = null;
    let gpuShard: number | null = null, gpuLaneEvaluations = 0;
    const cpuActiveCount = () => active.size - Number(active.has(-1));
    const live = (phase?: BlueprintPlannerProgress["phase"], message?: string) => {
      const inFlight = [...task.liveEvaluations.values()].reduce((sum, value) => sum + value, 0);
      const total = point.evaluations + inFlight;
      const round = total - task.roundStartedEvaluations;
      publish(task, { evaluatedProposals: total, roundEvaluatedProposals: round, activeWorkerCount: task.activeShards.size,
        candidateCount: point.attempt + task.activeShards.size,
        estimatedProgress: Math.min(1, round / task.remaining),
        ...(phase ? { phase } : {}), ...(message ? { message } : {}) }, false);
    };
    const verify = async (shard: PlannerShardCheckpoint, portfolio: PlannerSearchPortfolio) => {
      let candidate = shard.pendingCandidate;
      // AI-REMOVED 2026-11-29:
      // Reason: 验收独立于搜索目录代际。Trigger: ST3-RQ-004 晚到验收归原选中。
      // Evidence: 历史候选保存原选中及验收 ID，仍使用任务的取消信号。
      // Replacement: 下方 branch 和 task.abort.signal。Risk: Low。Human Review: Required。
      // Original code:
      // const generation = parallel.dimensionSchedule;
      // const signal = searchAbort.signal;
      const branch = shard.pendingBranch;
      const signal = task.abort.signal;
      const clearCandidate = () => { shard.pendingCandidate = null; delete shard.pendingBranch; };
      if (candidate === null || signal.aborted) return;
      // 旧目标下已完成的候选仅在仍可能改善全局结果时启动验收；已启动的验收正常结算。
      if (!canImprove(candidate)) { clearCandidate(); persist(task); return; }
      const verificationStarted = performance.now();
      let verificationOutcome: PlannerVerificationOutcome = "verificationError";
      let verificationReason: PlannerFailureReason | undefined;
      let verificationMessage = "";
      let verificationCompleted = false;
      try {
        assertPlannerCandidateBounds(workspace.registry, candidate);
        assertPlannerWarehousePorts(workspace.registry, task.file.request, candidate);
        check(task);
        const simulation = workspace.simulation;
        if (simulation === null) { verificationCompleted = true; throw new Error("仿真服务不可用。"); }
        publish(task, { phase: "verification", message: "正在验证产量与循环运行" }, false);
        let report = await simulation.actions.runBlueprint({ ...candidate.execution,
          engine: resolvePlannerVerificationEngine(workspace.registry, candidate.execution.blueprint.baseId) }, signal);
        if (signal.aborted || report.status === "cancelled") {
          verificationOutcome = "verificationCancelled";
          return;
        }
        if (report.status === "timeout") {
          verificationOutcome = "verificationTimeout";
          throw new PlanningBudgetExhausted("产量验证超时，检查点已保留");
        }
        clearCandidate();
        const reactorProductionMet = meetsReactorProduction(workspace.registry, candidate, report);
        if (!meetsProductionTargets(task.file.request, report) || !meetsOperatingLimits(candidate.supplyAudit, report) || !reactorProductionMet) {
          lastFailure = report.diagnostics.find(entry => entry.severity === "error")?.message
            ?? (reactorProductionMet ? "布局实际产量未达到目标" : "反应池通道或净供排未达到稳态目标");
          // AI-CORRECTION 2026-11-29：已取消报告在清理候选之前处理，后续保留原领取继续验收。
          verificationOutcome = report.status === "failed" ? "verificationError" : "verificationFailed";
          if (verificationOutcome === "verificationFailed") verificationReason = !meetsProductionTargets(task.file.request, report)
            ? "verification-output" : "verification-operating";
          verificationMessage = lastFailure;
          persist(task);
          return;
        }
        if (task.file.request.blueprintSource) {
          try {
            assertBlueprintPreserved(workspace.registry, task.file.request, point.blueprintBaseline!.candidate.seed!, candidate.execution.blueprint, candidate.seed);
            assertBlueprintRecognition(workspace.registry, { ...task.file.request.blueprintSource, blueprint: candidate.execution.blueprint }, report);
            assertBlueprintSteadyState(workspace.registry, report, candidate.execution.probes);
          } catch (error) {
            lastFailure = errorMessage(error); verificationOutcome = "verificationFailed";
            verificationReason = "verification-constraints"; verificationMessage = lastFailure;
            persist(task); return;
          }
        }
        const verifiedCandidate = candidate;
        // 可选重验期间的持久化快照仍保留可恢复的成功候选。
        shard.pendingCandidate = verifiedCandidate;
        shard.pendingBranch = branch;
        const interrupted = () => signal.aborted;
        ({ candidate, report } = await straightenVerifiedDelivery(workspace.registry, task.file.request, { candidate, report },
          improved => simulation.actions.runBlueprint({ ...improved.execution,
            engine: resolvePlannerVerificationEngine(workspace.registry, improved.execution.blueprint.baseId) }, signal),
          interrupted, point.blueprintBaseline?.candidate.seed));
        if (interrupted()) {
          shard.pendingCandidate = verifiedCandidate;
          verificationOutcome = "verificationCancelled";
          return;
        }
        clearCandidate();
        verificationCompleted = true;
        verificationOutcome = "verified";
        portfolio.remember(candidate.seed);
        shard.portfolio = portfolio.snapshot();
        shard.validatedCandidates++;
        publish(task, { validatedCandidateCount: task.file.progress.validatedCandidateCount + 1, phase: "optimization" }, false);
        const oldArea = point.best?.candidate.metrics.area ?? null;
        // AI-REMOVED 2026-10-07:
        // Reason: 验收与迟到候选筛选统一使用正式排名，避免两处规则漂移。
        // Trigger: 用户要求每次已验证改进立即全局重调度。
        // Evidence: 旧实现仅替换 point.best，其他分片仍继续旧搜索。
        // Replacement: 本函数的 canImprove / rank；Risk: Low；Human Review: Required。
        // Original code:
        // if (point.best === null || comparePlannerRanks({ area: candidate.metrics.area,
        //   outputStashCount: candidate.search.quality?.outputStashCount,
        //   secondary: candidate.search.quality?.secondary ?? candidate.metrics.score },
        // { area: point.best.candidate.metrics.area,
        //   outputStashCount: point.best.candidate.search.quality?.outputStashCount,
        //   secondary: point.best.candidate.search.quality?.secondary ?? point.best.candidate.metrics.score }) < 0) {
        if (canImprove(candidate)) {
          point.best = { candidate, report };
          scheduler.resetProposalCoverage();
          // 立即停止旧目标派发，Worker 协作取消后结算实际提案；不取消任务或其他候选的在途验收。
          // AI-CORRECTION 2026-10-26：显式首解停止由 Host 执行；普通模式仍按 beta1 严格缩面积。
          if (terminationReached()) {
            cancelSearch();
            // AI-REMOVED 2026-11-29:
            // Reason: 已验收结果决定后续面积目标，单个成果的尺寸下界不能替换公共生产目录基准。
            // Trigger: 普通自动规划和高级自动规划共用生产准备、尺寸分片及组合调度。
            // Evidence: 原路径读取摆位状态或单独推导人工准备游标。
            // Replacement: 保持当前调度的最小宽高。
            // Risk: 旧算法计算缓存需要迁移。Human Review: Required。
            // Original code:
            //             rebuildDimensions(candidate.metrics.area, candidate.seed
            //               ? fixedOutlineMinimum(workspace.registry, candidate.seed.network.nodes, task.file.request.manualLayout) : parallel.dimensionSchedule!.minimum);
            rebuildDimensions(candidate.metrics.area, parallel.dimensionSchedule!.minimum);
          } else if (oldArea === null || candidate.metrics.area < oldArea) {
            cancelSearch();
            // AI-REMOVED 2026-11-29:
            // Reason: 缩小目标只中止搜索，候选验收独立归因。
            // Trigger: ST3-RQ-004 确定性分支统一调度。
            // Evidence: 同步选中、分支额度和尝试续算由任务级账本唯一登记。
            // Replacement: verify 与任务中止信号
            // Risk: 搜索运行顺序和检查点身份变化。
            // Human Review: Required
            // Original code:
            // for (const { shard: queued } of verificationQueue.splice(0)) {
            //   pendingVerifications--; verifying.delete(queued.index);
            // }
            // 已派发和待验收的候选仍按原选择记录结算。
            // AI-REMOVED 2026-11-29:
            // Reason: 已验收结果决定后续面积目标，单个成果的尺寸下界不能替换公共生产目录基准。
            // Trigger: 普通自动规划和高级自动规划共用生产准备、尺寸分片及组合调度。
            // Evidence: 原路径读取摆位状态或单独推导人工准备游标。
            // Replacement: 保持当前调度的最小宽高。
            // Risk: 旧算法计算缓存需要迁移。Human Review: Required。
            // Original code:
            //             rebuildDimensions(candidate.metrics.area, candidate.seed
            //               ? fixedOutlineMinimum(workspace.registry, candidate.seed.network.nodes, task.file.request.manualLayout) : parallel.dimensionSchedule!.minimum);
            rebuildDimensions(candidate.metrics.area, parallel.dimensionSchedule!.minimum);
            searchAbort = new AbortController();
          }
          wake?.();
          point.result = { taskId: task.file.taskId, blueprint: candidate.execution.blueprint, folderId: null,
            manualTransform: candidate.manualTransform, metrics: candidate.metrics, connections: candidate.connections,
            measuredOutputs: report.probes.filter(probe => task.file.request.plan.targets.some(target => target.itemId === probe.id))
              .map(probe => ({ itemId: probe.id, perMinute: plannerOutputPerMinute(task.file.request, report, probe.id) })),
            warmupSeconds: candidate.execution.warmupSeconds, observationSeconds: report.observationSeconds, elapsedMs: elapsed(task) };
          publish(task, { bestArea: candidate.metrics.area,
            areaHistory: oldArea === null || candidate.metrics.area < oldArea
              ? [...task.file.progress.areaHistory ?? [], { evaluatedProposals: point.evaluations, bestArea: candidate.metrics.area }]
              : task.file.progress.areaHistory });
        }
        persist(task);
      } catch (error) {
        if (signal.aborted) {
          verificationOutcome = "verificationCancelled";
        } else if (error instanceof PlanningBudgetExhausted) verificationOutcome = "verificationTimeout";
        verificationMessage = errorMessage(error);
        if (verificationCompleted) throw error;
        // 2026-11-14：候选几何或运行验收故障只淘汰该候选；结果发布和持久化异常继续向外报告。
        if (!signal.aborted && !(error instanceof PlanningBudgetExhausted)) clearCandidate();
        lastFailure = verificationMessage;
      } finally {
        if (verificationOutcome === "verificationError") verificationReason = "runtime-error";
        if (verificationOutcome === "verificationTimeout") verificationReason = "timeout";
        if (!branch || scheduler.recordVerification(branch.sequence, verificationOutcome, branch.verificationId)) {
          recordPlannerVerification(failures, shard.index, verificationOutcome, performance.now() - verificationStarted,
            candidate.search, verificationReason, verificationMessage);
        }
        persist(task);
      }
    };
// AI-REMOVED 2026-10-06:
// Reason: 候选验证需要有界并行，且与搜索共用 CPU 额度。
// Trigger: 用户要求吸收 CPU 并发优化。
// Evidence: 原搜索与串行验证独立占用资源，验证积压无法并行消化。
// Replacement: queueVerification / startVerifications / settleVerifications
// Risk: 取消时必须保留未验证候选并等待全部在途操作。
// Human Review: Required
// Original code:
//     const queueVerification = (shard: PlannerShardCheckpoint, portfolio: PlannerSearchPortfolio) => {
//       pendingVerifications++;
//       verifying.add(shard.index);
//       const pending = verificationTail.then(() => verify(shard, portfolio)).catch(error => {
//         if (interruption === null) interruption = error;
//         task.abort.abort();
//       }).finally(() => { pendingVerifications--; verifying.delete(shard.index); wake?.(); });
//       verificationTail = pending.catch(() => undefined);
//       return pending;
//     };
    const queueVerification = (shard: PlannerShardCheckpoint, portfolio: PlannerSearchPortfolio) => {
      if (verifying.has(shard.index)) return;
      pendingVerifications++;
      verifying.add(shard.index);
      verificationQueue.push({ shard, portfolio });
    };
    const startVerifications = () => {
      // 验证先领取已释放的 CPU 额度；搜索和验证的在途数量之和不超过同一个上限。
      while (!task.abort.signal.aborted && verificationQueue.length > 0
        && verificationActive.size < verificationTarget && cpuActiveCount() + verificationActive.size < maximum) {
        const { shard, portfolio } = verificationQueue.shift()!;
        const started = performance.now();
        // AI-REMOVED 2026-11-29: Reason: 保留旧代已开始的验收。Trigger: ST3-RQ-004 晚到验收归因。
        // Evidence: 验收检查和落盘以原选中 ID 绑定。Replacement: 下方 task.abort.signal。
        // Risk: Low。Human Review: Required。Original code:
        // const generation = parallel.dimensionSchedule;
        // const signal = searchAbort.signal;
        const running = verify(shard, portfolio).then(() => {
          if (!task.abort.signal.aborted) completedVerifications++;
        }).catch(error => {
          if (task.abort.signal.aborted) return;
          if (interruption === null) interruption = error;
          task.abort.abort();
        }).finally(() => {
          verificationBusyMs += performance.now() - started;
          verificationActive.delete(running);
          pendingVerifications--; verifying.delete(shard.index); wake?.();
        });
        verificationActive.set(running, started);
      }
    };
    const settleVerifications = async () => {
      // 未开始的验证保留 shard.pendingCandidate，继续任务时重新领取；绝不在取消后继续启动 Worker。
      for (const { shard } of verificationQueue.splice(0)) { pendingVerifications--; verifying.delete(shard.index); }
      await Promise.all(verificationActive.keys());
    };
    const owned = parallel.ownedShards;
    // AI-REMOVED 2026-10-02:
    // Reason: 预先平分到分片会让空闲 Worker 无法领取其他尺寸的剩余预算。
    // Trigger: 用户要求尺寸广度和动态并发批次。
    // Evidence: 原 quotas 每轮固定，快分片无法帮助慢分片。
    // Replacement: 下方 available 与 claim 的全局提案预留；Risk: 调度次序改变；Human Review: Required。
    // Original code:
    // const quotas = owned.map((_, index) => Math.floor(task.remaining / owned.length) + Number(index < task.remaining % owned.length));
    let available = task.remaining;
    // AI-REMOVED 2026-11-29: Reason: 正常初排拒绝无法证明整个合法目录不能搜索。
    // Trigger: ST3-RQ-004 组合可在后续覆盖尝试新轨迹。Evidence: 一个组合可在理想随机源下有多个轨迹。
    // Replacement: 执行通道故障暂停和手工边界不可适配校验。Risk: 用户可暂停未产生实际提案的任务。
    // Human Review: Required。Original code:
    // const zeroAttempts = new Map<number, number>();
    let preflightExhausted = false;
    // 一个反馈短轮可容纳不同组合与分片；累计已结算但未推进搜索的批次。
    // AI-REMOVED 2026-11-30:
    // Reason: 反馈短轮只用于发布评分，不能作为初排已覆盖的证据。
    // Trigger: 连续 32 个零提案后，第 33 个合法组合实际产生提案。
    // Evidence: Host 复现测试验证未领取的新组合仍可启动搜索。
    // Replacement: PlannerDeterministicBranchScheduler 的实际组合覆盖。
    // Risk: 合法目录很大时，完成一次全覆盖仍可能耗时。Human Review: Required。
    // Original code:
    // let zeroProposalBatches = 0;
    const deferredSelections = new Set<number>();
    let dispatchDeferred = false;
    let selectionsWithoutLease = 0;
    const boundaryMinimum = manualBoundaryMinimumLengths(workspace.registry, task.file.request.manualLayout, task.file.request.options.warehouseBus);
    // AI-REMOVED 2026-11-29:
    // Reason: 逐口长度已按世界物理边计算，再旋转一次会错误排除合法框。
    // Trigger: 普通自动规划和高级自动规划共用生产准备、尺寸分片及组合调度。
    // Evidence: 原路径读取摆位状态或单独推导人工准备游标。
    // Replacement: 下方直接匹配世界宽高。
    // Risk: 旧算法计算缓存需要迁移。Human Review: Required。
    // Original code:
    //     const boundaryFits = (dimension: { readonly width: number; readonly height: number; readonly baseSide?: number }) => {
    //       if (!boundaryMinimum) return true;
    //       const manual = task.file.request.manualLayout!;
    //       const fixed = task.file.request.blueprintSource ? dimension.baseSide ?? (manual.orientation === "fixed" && manual.boundary.rotation !== null
    //         ? (2 + manual.boundary.rotation / 90) % 4 : undefined) : 2;
    //       return (fixed === undefined ? [0, 1] : [fixed]).some(side => {
    //         const base = side % 2 === 0 ? dimension.width : dimension.height;
    //         const depth = side % 2 === 0 ? dimension.height : dimension.width;
    //         return base >= boundaryMinimum.base && depth >= Math.max(boundaryMinimum.left, boundaryMinimum.right);
    //       });
    //     };
    // 一条通道在任何评估前用尽执行时限时，本轮让其他通道继续；下轮仍可重新启用。
    const unavailableLanes = new Map<number, boolean>();
    const leased = new Set<number>();
// AI-REMOVED 2026-10-10:
// Reason: 尺寸分配在代际创建时一次完成，停止按在途计数临时挑选或重复尺寸。
// Trigger: 用户要求固定尺寸唯一归属 32 分片、跨领取轮转和验收后统一切换。
// Evidence: 旧调度每次临时选尺寸，旧任务回写可能覆盖新游标。
// Replacement: 本文件新尺寸调度
// Risk: 调度顺序与历史任务恢复语义变化；由分片及 Host 回归覆盖。
// Human Review: Required
// Original code:
//     const outlineCache = new Map<string, ReturnType<typeof breadthOutlines>>();
//     const minimumCache = new Map<string, ReturnType<typeof fixedOutlineMinimum>>();
//     const widthVisits = new Map<string, number>();
//     const widthEvaluations = new Map<string, number>();
//     const synchronizeSearch = () => {
//       const target = searchTarget();
//       if (target !== undefined) {
//         for (const index of owned) {
//           const shard = parallel.shards[index]!;
//           if (shard.searchTarget === target) continue;
//           const portfolio = task.portfolios.get(index)!;
//           portfolio.restart(point.best!.candidate.seed);
//           shard.portfolio = portfolio.snapshot();
//           // AI-REMOVED 2026-10-10:
//           // Reason: 新最优清空访问历史使固定顺序前缀反复抢占预算。
//           // Trigger: 用户要求两种任务均匀分配尺寸搜索机会。
//           // Evidence: 产线 1M 最后阶段仅访问 66 个可选宽度中的前 12 个。
//           // Replacement: 保留原尺寸记录，按输出模式和宽度累计轮换。
//           // Risk: 调度次序改变；Human Review: Required。
//           // Original code:
//           // shard.shapeVisits = {};
//           shard.searchTarget = target;
//         }
//         task.portfolio.restart(point.best!.candidate.seed);
//       }
//       outlineCache.clear(); minimumCache.clear();
//       widthVisits.clear(); widthEvaluations.clear();
//       // 面积下降时高度随前沿变化；同一宽度的历史机会仍有效，离线分片记录也参与排序。
//       for (const shard of parallel.shards) for (const [key, visits] of Object.entries(shard.shapeVisits)) {
//         const widthKey = key.slice(0, key.lastIndexOf("/"));
//         widthVisits.set(widthKey, (widthVisits.get(widthKey) ?? 0) + visits);
//       }
//       for (const shard of parallel.shards) for (const [key, used] of Object.entries(shard.shapeEvaluations ?? {})) {
//         const widthKey = key.slice(0, key.lastIndexOf("/"));
//         widthEvaluations.set(widthKey, (widthEvaluations.get(widthKey) ?? 0) + used);
//       }
//       zeroAttempts = 0;
//       persist(task);
//     };
//     // 连续切片保留在同一 Worker；至多八片、停滞两片即让出，之后继续全局尺寸广度。
//     // 2026-10-10：普通产线和原图优化共用续搜调度；只重置切片额度，不重置链。
//     // AI-CORRECTION 2026-10-10：八个短片合为一次 40k 连续搜索；之后必须重新参与公平尺寸分配。
//     // AI-REMOVED 2026-10-10:
//     // Reason: 同 Worker 的连续切片绕过最少访问排序。
//     // Trigger: 用户要求两种任务均匀分配尺寸搜索机会。
//     // Evidence: 产线 1M 最后阶段仅访问 66 个可选宽度中的前 12 个。
//     // Replacement: 每次公平领取完整 40k 连续额度，由 Worker 在批次内保留搜索链。
//     // Risk: 调度次序改变；Human Review: Required。
//     // Original code:
//     // const continuations = new Map<ReturnType<typeof workerFor>, {
//     //   selection: ReturnType<PlannerSearchPortfolio["next"]>; outline: { readonly width: number; readonly height: number };
//     //   target: string | undefined; sessionKey: string; slices: number; stagnant: number; cost: number;
//     // }>();
    let warehousePorts: ReturnType<typeof warehousePortProfile> | undefined;
    let deviceArea = parallel.dimensionSchedule?.deviceArea;
    let unitCatalog: PlannerUnitCatalog | undefined = parallel.dimensionSchedule?.units;
    let boundaryLength = parallel.dimensionSchedule?.boundaryLength;
    const configureScheduler = (schedule: PlannerDimensionSchedule) => {
      if (!schedule.units) throw new Error("确定性分支缺少参数目录。");
      const configuration = { units: schedule.units, shards: parallel.shards, owned,
        baseQuota: schedule.attemptsPerTask, randomSeed: point.randomSeed!, generation: schedule.generation };
        // AI-REMOVED 2026-11-29:
        // Reason: 摆位是否开启不参与分支策略和调度身份。
        // Trigger: 普通自动规划和高级自动规划共用生产准备、尺寸分片及组合调度。
        // Evidence: 原路径读取摆位状态或单独推导人工准备游标。
        // Replacement: 统一由分支执行访次派生局部姿态。
        // Risk: 旧算法计算缓存需要迁移。Human Review: Required。
        // Original code:
        //         acceptsDimension: boundaryFits, manualPreparationVariants: task.file.request.manualLayout?.enabled };
      task.scheduler ??= new PlannerDeterministicBranchScheduler({ ...configuration, checkpoint: point.branches,
        onChange: () => { if (!disposed && tasks.get(task.file.taskId) === task) persist(task); } });
      scheduler = task.scheduler;
      if (scheduler.checkpoint.generation !== schedule.generation) scheduler.reconfigure(configuration);
      point.branches = scheduler.checkpoint;
    };
    const rebuildDimensions = (targetArea: number, minimum: { width: number; height: number }, inclusive = false) => {
      const knownSeed = point.best?.candidate.seed;
      if (unitCatalog) unitCatalog = { ...unitCatalog, reference: knownSeed ? {
        id: createStableJsonHash({ nodes: knownSeed.network.nodes, wires: knownSeed.wires, slotLinks: knownSeed.network.slotLinks, initialSlots: knownSeed.network.initialSlots }),
        seed: knownSeed,
      } : undefined };
      const limits = resolvePlannerDimensionConstraint(workspace.registry, task.file.request);
      // AI-REMOVED 2026-11-29:
      // Reason: 摆放既有设备不应裁剪公共外框目录。
      // Trigger: 普通自动规划和高级自动规划共用生产准备、尺寸分片及组合调度。
      // Evidence: 原路径读取摆位状态或单独推导人工准备游标。
      // Replacement: 候选在收到固定外框后校验组跨度。
      // Risk: 旧算法计算缓存需要迁移。Human Review: Required。
      // Original code:
      //       const manualSpans = manualFrameSpans(workspace.registry, task.file.request.manualLayout);
      const manualPosition = manualPositionOutlineConstraint(workspace.registry, task.file.request.manualLayout);
      const warehouseSides = plannerWarehouseSides(task.file.request);
      const dimensions = partitionPlannerDimensions(targetArea, minimum, warehousePorts, inclusive, boundaryLength, limits, manualPosition, warehouseSides, boundaryMinimum);
      parallel.dimensionSchedule = { generation: (parallel.dimensionSchedule?.generation ?? -1) + 1,
        targetArea, warehousePorts, warehouseSides, deviceArea, boundaryLength, boundaryMinimum, inclusive, limits, manualPosition, minimum: { ...minimum }, units: unitCatalog,
        attemptsPerTask: deviceArea === undefined ? PLANNER_DIMENSION_ATTEMPTS : plannerAttemptBudget(deviceArea) };
      for (const shard of parallel.shards) {
        shard.dimensions = dimensions[shard.index]!;
        shard.dimensionCursor = 0;
        // AI-REMOVED 2026-11-29:
        // Reason: 改变目标重建调度目录，保留已产生的独立验收。
        // Trigger: ST3-RQ-004 确定性分支统一调度。
        // Evidence: 同步选中、分支额度和尝试续算由任务级账本唯一登记。
        // Replacement: 任务级分支账本和 shard.pendingBranch
        // Risk: 搜索运行顺序和检查点身份变化。
        // Human Review: Required
        // Original code:
        // shard.unitStates = {};
        // shard.pendingCandidate = null;
        // 已结算的候选随原选中记录验收。
        if (owned.includes(shard.index)) {
          const portfolio = task.portfolios.get(shard.index)!;
          portfolio.restart(point.best?.candidate.seed);
          shard.portfolio = portfolio.snapshot();
          shard.searchTarget = searchTarget();
        }
      }
      task.portfolio.restart(point.best?.candidate.seed);
      parallel.nextShard = 0;
      configureScheduler(parallel.dimensionSchedule);
      preflightExhausted = false;
      deferredSelections.clear();
      selectionsWithoutLease = 0;
      if (task.file.progress.initialArea === undefined && !point.best) publish(task, { initialArea: targetArea });
    };
    // AI-REMOVED 2026-10-15:
    // Reason: 首次规划与恢复最优成果重复计算清单，缺失种子的旧成果漏算辅助设备及入口。
    // Trigger: 用户要求算法更新丢弃所有计算状态，必须从输入统一重建。
    // Evidence: 旧 best 分支仅 createProductionNetwork，未调用 prepareProductionDevices。
    // Replacement: 下方 initializeDimensions 共用设备准备与面积策略。
    // Risk: 调度重建会重新准备一次设备；Human Review: Required
    // Original code:
    //     const initializeDimensions = async () => {
    //       if (task.file.request.options.warehousePortPlacement === "full-side" && !warehousePorts) {
    //         const request = warehouseMaximumRequest(task.file.request);
    //         if (request.blueprintSource) {
    //           const seed = point.blueprintBaseline?.candidate.seed;
    //           if (!seed) throw new Error("蓝图任务缺少原图设备清单。");
    //           warehousePorts = warehousePortProfile(workspace.registry, task.file.request, restorePlannerSeed(workspace.registry, request, seed).network);
    //         } else {
    //           const network = createProductionNetwork(workspace.registry, request);
    //           const profile = resolveSearchProfile({ areaWeight: 0.4, congestionWeight: 2, fluidGroupSize: 2 });
    //           const placement = new PlannerPlacement(workspace.registry, PLANNER_MAX_SIDE - 2, 1, 1, profile.initialClearance, 1);
    //           placement.maximumX = PLANNER_MAX_SIDE;
    //           await prepareProductionDevices(workspace.registry, network, placement, 0, profile,
    //             { strategy: "compact", stashPackingVariant: 0, conduitTopology: "shared" }, () => check(task));
    //           warehousePorts = warehousePortProfile(workspace.registry, task.file.request, network);
    //         }
    //       }
    //       if (parallel.dimensionSchedule && JSON.stringify(parallel.dimensionSchedule.warehousePorts) !== JSON.stringify(warehousePorts)) {
    //         throw new Error("检查点仓库口数量与当前产物规则不一致。");
    //       }
    //       if (parallel.dimensionSchedule && (!point.best
    //         || parallel.dimensionSchedule.targetArea === point.best.candidate.metrics.area)) {
    //         if (point.best) for (const index of owned) {
    //           const shard = parallel.shards[index]!;
    //           if (shard.searchTarget === searchTarget()) continue;
    //           const portfolio = task.portfolios.get(index)!;
    //           portfolio.restart(point.best.candidate.seed);
    //           shard.portfolio = portfolio.snapshot();
    //           shard.searchTarget = searchTarget();
    //         }
    //         return;
    //       }
    //       const best = point.best?.candidate;
    //       if (best) {
    //         const nodes = best.seed?.network.nodes ?? createProductionNetwork(workspace.registry, task.file.request).nodes;
    //         deviceArea ??= plannerDeviceArea(workspace.registry, nodes);
    //         rebuildDimensions(best.metrics.area, fixedOutlineMinimum(workspace.registry, nodes));
    //       } else {
    //         if (task.file.request.blueprintSource && point.blueprintBaseline?.candidate.seed) {
    //           const nodes = point.blueprintBaseline.candidate.seed.network.nodes;
    //           // AI-REMOVED 2026-10-13:
    //           // Reason: 首次曲线基准与尺寸调度必须共用设备占地求和，避免两处口径漂移。
    //           // Trigger: 用户授权新增 initialArea 并修复无合规结果时的曲线起点。
    //           // Evidence: 原求和仅在调度初始化内部，无法复用于蓝图识别后的进度。
    //           // Replacement: search-outline.ts plannerDeviceArea。
    //           // Risk: Low；仍使用同一设备清单及 Registry footprint。Human Review: Required
    //           // Original code:
    //           // const bodyArea = nodes.reduce((sum, node) => {
    //           //   const definition = workspace.registry.queries.findEntityDefinition(node.entity.definitionId)!;
    //           //   return sum + definition.footprint.width * definition.footprint.height;
    //           // }, 0);
    //           const bodyArea = plannerDeviceArea(workspace.registry, nodes);
    //           deviceArea = bodyArea;
    //           rebuildDimensions(initialPlannerArea(bodyArea), fixedOutlineMinimum(workspace.registry, nodes), true);
    //           persist(task);
    //           return;
    //         }
    //         const { request, variant } = resolvePlannerAttempt(task.file.request, 0);
    //         const network = createProductionNetwork(workspace.registry, request);
    //         const profile = resolveSearchProfile({ areaWeight: 0.4, congestionWeight: 2, fluidGroupSize: 2 });
    //         const placement = new PlannerPlacement(workspace.registry, PLANNER_MAX_SIDE - 2, 1, 1, profile.initialClearance, 1);
    //         placement.maximumX = PLANNER_MAX_SIDE;
    //         // 先复用设备准备阶段补齐已确定的辅助设施；未知线路和按最终布局补放的桩不虚构数量。
    //         await prepareProductionDevices(workspace.registry, network, placement, variant, profile,
    //           { strategy: "compact", stashPackingVariant: 0, conduitTopology: "shared" }, () => check(task));
    //         // AI-REMOVED 2026-10-13:
    //         // Reason: 产线与蓝图共用面积基准的设备占地求和。
    //         // Trigger: initialArea 与实际尺寸调度保持一致。
    //         // Evidence: 此处与蓝图初始化采用同一 footprint 求和公式。
    //         // Replacement: search-outline.ts plannerDeviceArea。
    //         // Risk: Low；设备准备仍在求和之前完成。Human Review: Required
    //         // Original code:
    //         // const bodyArea = network.nodes.reduce((sum, node) => sum + node.definition.footprint.width * node.definition.footprint.height, 0);
    //         const bodyArea = plannerDeviceArea(workspace.registry, network.nodes);
    //         deviceArea = bodyArea;
    //         if (request.options.warehouseBus === "straight") {
    //           const ports = warehousePortProfile(workspace.registry, request, network);
    //           boundaryLength = ports.pickupLength + ports.fixedStorageCount * ports.storageLength;
    //         }
    //         rebuildDimensions(initialPlannerArea(bodyArea), fixedOutlineMinimum(workspace.registry, network.nodes), true);
    //       }
    //       persist(task);
    //     };
    const initializeDimensions = async () => {
// AI-REMOVED 2026-11-07:
// Reason: 将任务迁移统一到单一入口，消除启动后才修补状态的路径。
// Trigger: 用户要求版本检查、迁移结果立即落盘后才启动任务。
// Evidence: auto 种子在 initializeDimensions 重建后未通过输出规则校验。
// Replacement: src/blueprint-planner/task-migration.ts restorePlannerTaskFile
// Risk: Low；保留原始任务，迁移或保存失败禁止计算。
// Human Review: Required
// Original code:
//       if (point.best?.report.analysis && !point.best.candidate.seed && !task.file.request.blueprintSource) {
//         const seed = reconstructVerifiedPlannerSeed(workspace.registry, task.file.request, point.best.candidate, point.best.report);
//         point.best = { ...point.best, candidate: { ...point.best.candidate, seed } };
//       }
      const schedule = parallel.dimensionSchedule;
      if (schedule?.units && (!point.best || schedule.targetArea === point.best.candidate.metrics.area)) {
        warehousePorts = schedule.warehousePorts;
        configureScheduler(schedule);
        if (point.best) for (const index of owned) {
          const shard = parallel.shards[index]!;
          if (shard.searchTarget === searchTarget()) continue;
          const portfolio = task.portfolios.get(index)!;
          portfolio.restart(point.best.candidate.seed);
          shard.portfolio = portfolio.snapshot();
          shard.searchTarget = searchTarget();
        }
        return;
      }
      const request = task.file.request.options.warehousePortPlacement === "full-side"
        ? warehouseMaximumRequest(task.file.request) : resolvePlannerAttempt(task.file.request, 0).request;
      const catalogRequest = (input: BlueprintPlannerRequest) => input.manualLayout
        ? { ...input, manualLayout: { ...input.manualLayout, placements: [] } } : input;
      const prepare = async (base: ReturnType<typeof createManualProductionNetwork>, catalogFallback = false) => {
        // 调度台账需要完整设备清单。坐标只供候选使用，避免几何布置改变计划设备与辅助设施的计数。
        // AI-CORRECTION 2026-12-03：在抹除坐标前确定生产实例及其保护身份。
        const network = { ...base, request: catalogRequest(base.request) };
        const profile = resolveSearchProfile({ areaWeight: 0.4, congestionWeight: 2, fluidGroupSize: 2 });
        const placement = new PlannerPlacement(workspace.registry, PLANNER_MAX_SIDE - 2, 1, 1, profile.initialClearance, 1);
        placement.maximumX = PLANNER_MAX_SIDE;
        await prepareProductionDevices(workspace.registry, network, placement, 0, profile,
          { strategy: "compact", stashPackingVariant: 0, conduitTopology: "shared" }, () => check(task), undefined, catalogFallback);
        return network;
      };
      let network;
      let reactorProduction;
      let preferredNetwork;
      let immutableNodes;
      if (request.blueprintSource) {
        const seed = point.blueprintBaseline?.candidate.seed;
        if (!seed) throw new Error("蓝图任务缺少原图设备清单。");
        network = restorePlannerSeed(workspace.registry, request, seed).network;
      } else {
        // 初始面积、单尺寸预算及边界长度共用补齐辅助设施后的设备清单；旧成果不需要保留计算种子。
        const base = createManualProductionNetwork(workspace.registry, request);
        const domain = createReactorProductionDomain(workspace.registry, base);
        if (domain.count !== "1") {
          reactorProduction = domain;
          const fixed = new Set(domain.protectedIds);
          immutableNodes = base.nodes.filter(node => !isRoutingReactor(node) || fixed.has(node.entity.id));
          if (domain.preferred) {
            const grouped = createManualProductionNetwork(workspace.registry, request);
            applyReactorProductionLayout(workspace.registry, grouped, domain.preferred);
            try { preferredNetwork = await prepare(grouped); }
            catch (error) { if (!(error instanceof PlannerCandidateError)) throw error; }
          }
        }
        const ungrouped = () => createManualProductionNetwork(workspace.registry, catalogRequest(request));
        try { network = await prepare(reactorProduction ? base : ungrouped()); }
        catch (error) {
          if (!reactorProduction || !(error instanceof PlannerCandidateError)) throw error;
          network = preferredNetwork ?? await prepare(ungrouped(), true);
        }
      }
      deviceArea = plannerDeviceArea(workspace.registry, (preferredNetwork ?? network).nodes);
      unitCatalog = await createPlannerUnitCatalog(workspace.registry, task.file.request, network, () => check(task), reactorProduction);
      const maximumRequest = warehouseMaximumRequest(task.file.request);
      let maximumNetwork = preferredNetwork ?? network;
      if (!request.blueprintSource && request.options.warehouseBus === "straight"
        && JSON.stringify(maximumRequest.options) !== JSON.stringify(request.options)) {
        const maximum = createManualProductionNetwork(workspace.registry, reactorProduction ? maximumRequest : catalogRequest(maximumRequest));
        if (maximumNetwork.reactorProductionLayout) applyReactorProductionLayout(workspace.registry, maximum, maximumNetwork.reactorProductionLayout);
        try { maximumNetwork = await prepare(maximum); }
        catch (error) {
          if (!reactorProduction || !(error instanceof PlannerCandidateError)) throw error;
          const terminalBase = createManualProductionNetwork(workspace.registry, catalogRequest(maximumRequest));
          maximumNetwork = await prepare(terminalBase, true);
        }
      }
      deviceArea = Math.max(deviceArea, plannerDeviceArea(workspace.registry, maximumNetwork.nodes));
      // 整边口位按跨设备汇总的固体净流计数，仍须使用真实整边长度。
      const ports = warehousePortProfile(workspace.registry, task.file.request, maximumNetwork);
      warehousePorts = request.options.warehousePortPlacement === "full-side" ? ports : undefined;
      // 非整边分组的共享入口由各候选验证，不能拿单次准备的入口长度裁剪其他分组。
      boundaryLength = !reactorProduction && request.options.warehouseBus === "straight"
        ? ports.pickupLength + ports.fixedStorageCount * ports.storageLength : 0;
      // AI-REMOVED 2026-10-16:
      // Reason: 线性面积不再以仓库口长度平方放大；必需边长仍由 boundaryLength 约束。
      // Trigger: 用户要求统一三倍起点，灼铜块为 795。
      // Evidence: 旧任务 265 格设备占地，530 上限的 20M 对照无解。
      // Replacement: search-policy.ts initialPlannerArea(deviceArea)。
      // Risk: 初始面积仍可能不足以布线。Human Review: Required
      // Original code:
      // const initialSpan = request.options.warehouseBus === "straight"
      //   ? boundaryLength + ports.automatic.reduce((sum, entry) => sum + entry.count * ports.storageLength, 0) : 0;
      // AI-REMOVED 2026-11-29:
      // Reason: 摆位与相对边距不应提高默认起始面积。
      // Trigger: 普通自动规划和高级自动规划共用生产准备、尺寸分片及组合调度。
      // Evidence: 原路径读取摆位状态或单独推导人工准备游标。
      // Replacement: 按共同设备清单与显式绝对尺寸推导起始面积。
      // Risk: 旧算法计算缓存需要迁移。Human Review: Required。
      // Original code:
      //       const minimum = fixedOutlineMinimum(workspace.registry, network.nodes, task.file.request.manualLayout);
      //       const limits = resolvePlannerDimensionConstraint(workspace.registry, task.file.request);
      //       const minimumArea = !limits || !hasPlannerAxisConstraints(limits) ? minimum.width * minimum.height
      //         : minimumPlannerExactBaseArea(minimum, limits, manualFrameSpans(workspace.registry, task.file.request.manualLayout),
      //           manualPositionOutlineConstraint(workspace.registry, task.file.request.manualLayout));
      //       if (!Number.isFinite(minimumArea)) throw new Error("两轴尺寸无法满足当前设备跨度与边长上限。");
      // 不同池型和辅助设施的尺寸由各自的候选准备验证，公共下界只使用不可缩减的实体。
      const minimum = fixedOutlineMinimum(workspace.registry, immutableNodes ?? network.nodes);
      const limits = resolvePlannerDimensionConstraint(workspace.registry, task.file.request);
      const position = manualPositionOutlineConstraint(workspace.registry, task.file.request.manualLayout);
      const minimumArea = position || hasPlannerAxisConstraints(limits)
        ? minimumPlannerExactBaseArea(minimum, limits, position) : minimum.width * minimum.height;
      if (!Number.isFinite(minimumArea)) throw new Error("两轴尺寸无法满足当前设备下界与边长限制。");
      rebuildDimensions(point.best?.candidate.metrics.area ?? task.file.request.options.initialArea
        ?? Math.max(initialPlannerArea(deviceArea), minimumArea), minimum, point.best === null);
      persist(task);
    };
// AI-REMOVED 2026-10-10:
// Reason: 每次领取只执行一个固定尺寸，提交后推进游标；取消的旧代不再更新新游标。
// Trigger: 用户要求固定尺寸唯一归属 32 分片、跨领取轮转和验收后统一切换。
// Evidence: 旧调度每次临时选尺寸，旧任务回写可能覆盖新游标。
// Replacement: 本文件新尺寸调度
// Risk: 调度顺序与历史任务恢复语义变化；由分片及 Host 回归覆盖。
// Human Review: Required
// Original code:
//     // AI-REMOVED 2026-11-29:
    // Reason: 搜索以任务级选中记录和组合游标领取；按原选中归账。
    // Trigger: ST3-RQ-004 确定性分支统一调度。
    // Evidence: 同步选中、分支额度和尝试续算由任务级账本唯一登记。
    // Replacement: 本函数新的确定性分支派发
    // Risk: 搜索运行顺序和检查点身份变化。
    // Human Review: Required
    // Original code:
    // const lane = async (shard: PlannerShardCheckpoint, quota: number, laneWorker: ReturnType<typeof workerFor>) => {
    // //       const portfolio = task.portfolios.get(shard.index)!;
    // //       const signal = searchAbort.signal;
    // //       // AI-REMOVED 2026-10-02:
    // //       // Reason: 零提案失败应按整轮统计，不能每个短批重置。
    // //       // Trigger: 尺寸广度批次可能因固定设施不合而零提案跳过。
    // //       // Evidence: 原局部 zeroAttempts 只在一个长期占用分片内累计。
    // //       // Replacement: run 级 zeroAttempts；Risk: Low；Human Review: Required。
    // //       // Original code:
    // //       // let remaining = quota, zeroAttempts = 0;
    // //       let remaining = quota;
    // //       while (remaining > 0 || shard.pendingCandidate !== null) {
    // //         check(task);
    // //         if (shard.pendingCandidate === null) {
    // //           // AI-REMOVED 2026-10-07:
    // //           // Reason: 只初始化空池使已有旧种子的分片永远不采用新最优。
    // //           // Trigger: 288 最优仅存在于一个分片，且从未用于 19×15 续搜。
    // //           // Evidence: 用户任务的分片池和尺寸访问记录。
    // //           // Replacement: synchronizeSearch；Risk: 改进时重新分配搜索机会；Human Review: Required。
    // //           // Original code:
    // //           // if (shard.portfolio.pools.length === 0 && point.best?.candidate.seed) portfolio.remember(point.best.candidate.seed);
    // //           const before = portfolio.snapshot();
    // //           // AI-REMOVED 2026-10-10:
    // //           // Reason: 删除绕过公平队列的 Worker 私有续跑优先权。
    // //           // Trigger: 用户要求两种任务均匀分配尺寸搜索机会。
    // //           // Evidence: 产线 1M 最后阶段仅访问 66 个可选宽度中的前 12 个。
    // //           // Replacement: 下方统一 portfolio.next 与 selectBreadthOutline。
    // //           // Risk: 调度次序改变；Human Review: Required。
    // //           // Original code:
    // //           // const previous = continuations.get(laneWorker);
    // //           // const continuation = previous && previous.target === searchTarget() && previous.slices < 8 && previous.stagnant < 2
    // //           //   && !task.activeShapes.has(breadthOutlineKey(plannerOutputModeKey(previous.selection.request.options), previous.outline)) ? previous : undefined;
    // //           // continuations.delete(laneWorker);
    // //           const selection = portfolio.next(shard.nextVariant, true, point.best ? rank(point.best.candidate) : undefined);
    // //           const sessionKey = `${task.file.taskId}/${shard.index}/${shard.nextVariant}`;
    // //           const sharedArea = point.best?.candidate.metrics.area;
    // //           const maximumArea = sharedArea === undefined ? selection.maximumArea
    // //             : Math.min(selection.maximumArea ?? sharedArea, sharedArea);
    // //           let shapeKey: string | undefined;
    // //           let reserved = 0;
    // //           let targetOutline: { readonly width: number; readonly height: number } | undefined;
    // //           const requestKey = plannerRequestKey(selection.request);
    // //           const bestSeed = point.best?.candidate.seed;
    // //           const source = selection.seed ?? (bestSeed?.requestKey === requestKey ? bestSeed : undefined);
    // //           if (maximumArea !== undefined) {
    // //             let minimum = minimumCache.get(requestKey);
    // //             if (!minimum) {
    // //               minimum = fixedOutlineMinimum(workspace.registry,
    // //                 source?.network.nodes ?? createProductionNetwork(workspace.registry, selection.request).nodes);
    // //               minimumCache.set(requestKey, minimum);
    // //             }
    // //             const cacheKey = `${maximumArea}/${minimum.width}/${minimum.height}`;
    // //             let shapes = outlineCache.get(cacheKey);
    // //             if (!shapes) { shapes = breadthOutlines(maximumArea, minimum); outlineCache.set(cacheKey, shapes); }
    // //             const mode = plannerOutputModeKey(selection.request.options);
    // //             const visits = (key: string) => widthVisits.get(key.slice(0, key.lastIndexOf("/"))) ?? 0;
    // //             const evaluations = (key: string) => widthEvaluations.get(key.slice(0, key.lastIndexOf("/"))) ?? 0;
    // //             // AI-REMOVED 2026-10-02:
    // //             // Reason: 尺寸领取规则移至纯函数，供真实调度与回归测试共用。
    // //             // Trigger: 多 Worker 防重复与可验证的跨客户端分片归属。
    // //             // Evidence: 内联选择无法独立验证同尺寸占用和最少访问策略。
    // //             // Replacement: selectBreadthOutline；Risk: Low；Human Review: Required。
    // //             // Original code:
    // //             // const ownedShapes = owned.length === parallel.count ? shapes
    // //             //   : shapes.filter(shape => shape.width % parallel.count === shard.index);
    // //             // const choices = ownedShapes.length ? ownedShapes : shapes;
    // //             // const unoccupied = choices.filter(shape => !task.activeShapes.has(`${mode}/${shape.width}/${shape.height}`));
    // //             // const candidates = unoccupied.length ? unoccupied : choices;
    // //             // targetOutline = candidates.reduce<typeof targetOutline>((best, shape) => {
    // //             //   const key = `${mode}/${shape.width}/${shape.height}`;
    // //             //   return !best || visits(key) < visits(`${mode}/${best.width}/${best.height}`) ? shape : best;
    // //             // }, undefined);
    // //             targetOutline = selectBreadthOutline(shapes, mode, evaluations, task.activeShapes,
    // //               owned.length === parallel.count ? undefined : { count: parallel.count, index: shard.index }, visits);
    // //             if (targetOutline) {
    // //               shapeKey = breadthOutlineKey(mode, targetOutline);
    // //               task.activeShapes.add(shapeKey);
    // //               // 在途预算也参与排序；不同高度但同宽度的候选不能重复领取同一份欠账。
    // //               reserved = remaining;
    // //               const widthKey = shapeKey.slice(0, shapeKey.lastIndexOf("/"));
    // //               widthEvaluations.set(widthKey, (widthEvaluations.get(widthKey) ?? 0) + reserved);
    // //             }
    // //           }
    // //           let observed = 0;
    // //           task.activeShards.add(shard.index);
    // //           live(undefined, `正在搜索第 ${point.attempt + task.activeShards.size} 个布局`);
    // //           const commit = (used: number, candidate: PlannerCandidate | null) => {
    // //             if (!Number.isSafeInteger(used) || used < observed || used > remaining) throw new Error("Worker 尝试计数无效。");
    // //             shard.attempts++;
    // //             shard.nextVariant += parallel.count;
    // //             shard.evaluations += used;
    // //             if (shapeKey) {
    // //               // 取消和初排拒绝也消耗一次派发机会，避免新最优使已派发的前缀重新抢占。
    // //               shard.shapeVisits[shapeKey] = (shard.shapeVisits[shapeKey] ?? 0) + 1;
    // //               const widthKey = shapeKey.slice(0, shapeKey.lastIndexOf("/"));
    // //               widthVisits.set(widthKey, (widthVisits.get(widthKey) ?? 0) + 1);
    // //               const charged = shard.shapeEvaluations ??= {};
    // //               charged[shapeKey] = (charged[shapeKey] ?? 0) + used;
    // //               widthEvaluations.set(widthKey, (widthEvaluations.get(widthKey) ?? 0) + used - reserved);
    // //               reserved = 0;
    // //             }
    // //             shard.portfolio = portfolio.snapshot();
    // //             shard.pendingCandidate = candidate;
    // //             point.attempt++;
    // //             point.evaluations += used;
    // //             if (shard.index === gpuShard) gpuLaneEvaluations += used;
    // //             remaining -= used;
    // //             if (!signal.aborted) zeroAttempts = used === 0 ? zeroAttempts + 1 : 0;
    // //             task.liveEvaluations.delete(shard.index);
    // //             task.activeShards.delete(shard.index);
    // //             live();
    // //             persist(task);
    // //           };
    // //           try {
    // //             const candidate = await laneWorker.build(selection.request, selection.variant, null, remaining,
    // //               signal, (phase, message, count) => {
    // //                 if (!Number.isSafeInteger(count) || count < observed || count > remaining) throw new Error("Worker 尝试计数无效。");
    // //                 observed = count;
    // //                 task.liveEvaluations.set(shard.index, count);
    // //                 live(phase, message);
    // //               }, selection.seed, selection.continuationStep, maximumArea, targetOutline, point.blueprintBaseline?.candidate.seed, sessionKey);
    // //             commit(candidate.search.evaluations, canImprove(candidate) ? candidate : null);
    // //           } catch (error) {
    // //             if (signal.aborted) {
    // //               // 包含零提案的取消也推进已派发序号，避免全局改进或恢复后重复随机轨迹。
    // //               commit(error instanceof PlannerCandidateError ? error.search?.evaluations ?? observed : observed, null);
    // //               break;
    // //             } else if (error instanceof PlannerCandidateError) {
    // //               const used = error.search?.evaluations ?? observed;
    // //               // AI-CORRECTION 2026-10-02: 显式尺寸不合时跳过该批；连续零提案仍停止以免无限循环。
    // //               // AI-REMOVED 2026-10-03:
    // //               // Reason: 一次初排失败不能代表所有摆位失败。
    // //               // Trigger: 环境设施位置与数量参与搜索。Evidence: eda2 的首轮固定坐标越界。
    // //               // Replacement: commit 后继续领取其他变体，保留连续零提案的上限。
    // //               // Risk: 不可行输入最多检查 64 次初排；Human Review: Required。
    // //               // Original code:
    // //               // if (used === 0 && !targetOutline) throw new Error(`当前布局无法启动搜索：${error.message}`);
    // //               commit(used, null);
    // //               // AI-REMOVED 2026-10-10:
    // //               // Reason: 失败批次不能自行预订下一次尺寸机会。
    // //               // Trigger: 用户要求两种任务均匀分配尺寸搜索机会。
    // //               // Evidence: 产线 1M 最后阶段仅访问 66 个可选宽度中的前 12 个。
    // //               // Replacement: 40k 连续批次完成后统一按宽度历史重新领取。
    // //               // Risk: 调度次序改变；Human Review: Required。
    // //               // Original code:
    // //               // if (targetOutline && !error.search?.preparationRejected
    // //               //   && error.search?.layoutBestCost !== undefined && used > 1) {
    // //               //   const cost = error.search.layoutBestCost;
    // //               //   continuations.set(laneWorker, { selection, outline: targetOutline, target: searchTarget(), sessionKey,
    // //               //     slices: (continuation?.slices ?? 0) + 1, cost,
    // //               //     stagnant: cost < (continuation?.cost ?? error.search.layoutInitialCost ?? Infinity) ? 0 : (continuation?.stagnant ?? 0) + 1 });
    // //               // }
    // //               lastFailure = error.message;
    // //             // AI-REMOVED 2026-10-07:
    // //             // Reason: 全局重调度需要独立取消，零提案也必须推进已派发序号。
    // //             // Trigger: 用户要求新最优出现后立即取消旧批次并重新搜索。
    // //             // Evidence: 原逻辑仅检查任务暂停，且零提案恢复旧序号。
    // //             // Replacement: 上方 signal.aborted 分支；Risk: 取消批次计入布局次数；Human Review: Required。
    // //             // Original code:
    // //             // } else if (task.abort.signal.aborted) {
    // //             //   if (observed > 0) commit(observed, null);
    // //             //   else { portfolio.restore(before); task.liveEvaluations.delete(shard.index); task.activeShards.delete(shard.index); }
    // //             //   break;
    // //             } else {
    // //               portfolio.restore(before);
    // //               task.liveEvaluations.delete(shard.index);
    // //               task.activeShards.delete(shard.index);
    // //               throw error;
    // //             }
    // //           } finally {
    // //             if (shapeKey) {
    // //               task.activeShapes.delete(shapeKey);
    // //               const widthKey = shapeKey.slice(0, shapeKey.lastIndexOf("/"));
    // //               widthEvaluations.set(widthKey, (widthEvaluations.get(widthKey) ?? 0) - reserved);
    // //             }
    // //           }
    // //           // AI-CORRECTION 2026-10-02: 广度轮换可能遇到多个固定设施无法容纳的盒子，按整轮计数。
    // //           if (zeroAttempts >= 64) throw new Error(`连续 64 次初排未能启动搜索：${lastFailure ?? "未找到合法布局"}`);
    // //         }
    // //         // AI-REMOVED 2026-10-03:
    // //         // Reason: 已结束计算的 Worker 不应占着通道等待串行仿真。
    // //         // Trigger: 自动并发 0/1 抖动。Evidence: Windows 验证队列积压时所有通道空闲。
    // //         // Replacement: verifying 分片集合与 claim 背压，末尾统一等待 verificationTail。
    // //         // Risk: 取消必须同时结算验证与搜索。Human Review: Required
    // //         // Original code:
    // //         // if (shard.pendingCandidate !== null) await queueVerification(shard, portfolio);
    // //         if (shard.pendingCandidate !== null) void queueVerification(shard, portfolio);
    // //         await new Promise<void>(resolve => setTimeout(resolve, 0));
    // //         break;
    // //       }
    // //       return quota - remaining;
    // //     };
    // const lane = async (shard: PlannerShardCheckpoint, quota: number, laneWorker: ReturnType<typeof workerFor>, commitAfter?: Promise<void>, laneIndex = 0) => {
    //   const portfolio = task.portfolios.get(shard.index)!;
    //   if (shard.pendingCandidate !== null) { if (commitAfter) await commitAfter; queueVerification(shard, portfolio); return 0; }
    //   check(task);
    //   const schedule = parallel.dimensionSchedule!;
    //   const signal = searchAbort.signal;
    //   const cursor = shard.dimensionCursor!;
    //   const dimension = shard.dimensions![cursor]!;
    //   const { width, height } = dimension;
    //   const targetOutline = { width, height, warehouseSide: dimension.warehouseSide, storageCount: dimension.storageCount,
    //     ...(dimension.baseSide === undefined ? {} : { baseSide: dimension.baseSide }) };
    //   const before = portfolio.snapshot();
    //   const strategyKey = plannerDimensionIdentity(dimension);
    //   const unit = (shard.unitStates ??= {})[strategyKey] ??= { cursor: 0, used: 0 };
    //   unit.strategy ??= plannerUnitStrategy(schedule.units!, strategyKey,
    //     plannerDimensionUnitCursor(parallel.shards, shard.index, dimension, unit.cursor), point.randomSeed!);
    //   const recoveredFaults = failures.shards[shard.index]?.counts.error ?? 0;
    //   const random = { strategy: { ...unit.strategy,
    //     // 2026-11-14：局部故障后的冷重建使用新轨迹；原组合、根种子及剩余预算不变。
    //     layoutSeed: plannerRandomSeed(`${unit.strategy.layoutSeed}/${unit.used}${recoveredFaults ? `/recovery/${recoveredFaults}` : ""}`) } };
    //   // 尺寸轮转与拓扑轮转独立；分片编号不能把输出方式永久锁在同一个变体。
    //   // 订正 2026-10-11：整边模式先由分片确定口数，同口数内轮转产物组合，避免组合数量影响调度概率。
    //   // AI-CORRECTION 2026-10-11：尺寸内独立抽样组合，冷启动与删减各自随机打乱后轮转；nextVariant 仅为派发身份。
    //   const reference = schedule.units?.reference;
    //   const referenceSeed = reference && random.strategy.unitReference === reference.id ? reference.seed : undefined;
    //   const assigned = referenceSeed ? restorePlannerOutputRequest(task.file.request, referenceSeed.network.request.options)
    //     : schedule.warehousePorts && dimension.storageCount !== undefined
    //     ? warehouseCountRequest(task.file.request, schedule.warehousePorts, dimension.storageCount,
    //       new PlannerRandom(plannerRandomSeed(`output-unit/${random.strategy.outputSeed}`))) : resolvePlannerAttempt(task.file.request, random.strategy.outputSeed).request;
    //   const selection = portfolio.next(shard.attempts, true, point.best ? rank(point.best.candidate) : undefined, assigned, random.strategy);
    //   const variant = shard.nextVariant;
    //   // AI-REMOVED 2026-10-14:
    //   // Reason: 单批结束后 variant 递增，旧会话身份永不再次领取，缓存四份完整搜索只能增加驻留。
    //   // Trigger: Windows 高并发内存优化。
    //   // Evidence: lane.commit 更新 nextVariant；本调度不发同身份的后续切片。
    //   // Replacement: 下方 build 不请求跨批会话；显式切片调用者继续使用 PlannerSearchSessions。
    //   // Risk: Low；搜索日程与本批计数不变。
    //   // Human Review: Required
    //   // Original code:
    //   // const sessionKey = `${task.file.taskId}/${schedule.generation}/${shard.index}/${variant}`;
    //   const shapeKey = schedule.warehousePorts ? `warehouse/${schedule.generation}/${dimension.storageCount}/${dimension.warehouseSide}`
    //     : breadthOutlineKey(plannerOutputModeKey(selection.request.options), targetOutline);
    //   let observed = 0, used = 0;
    //   const batchStarted = performance.now();
    //   let recorded = false, workerCompleted = false, invalidProgress = false;
    //   task.activeShards.add(shard.index);
    //   live(undefined, `正在搜索第 ${point.attempt + task.activeShards.size} 个布局`);
    //   const commit = (count: number, candidate: PlannerCandidate | null, outcome: PlannerSearchOutcome,
    //     statistics?: PlannerSearchStatistics, message?: string, partialSeed?: PlannerCandidate["seed"]) => {
    //     if (!Number.isSafeInteger(count) || count < observed || count > quota) throw new Error("Worker 尝试计数无效。");
    //     recordPlannerSearch(failures, shard.index, outcome, count, performance.now() - batchStarted, targetOutline, statistics, message);
    //     // 批次摘要已归入唯一统计块，待验收和最优候选不重复持久化，避免按分片复制诊断样本。
    //     if (candidate) candidate.search.summary = undefined;
    //     recorded = true;
    //     used = count;
    //     shard.attempts++;
    //     shard.nextVariant += parallel.count;
    //     unit.used += count;
    //     const continuation = candidate?.seed ?? partialSeed;
    //     if (continuation?.unitKey === unit.strategy?.unitKey) unit.seed = continuation;
    //     if (unit.used > schedule.attemptsPerTask) throw new Error("搜索组合超过 X 次预算。");
    //     shard.evaluations += used;
    //     shard.shapeVisits[shapeKey] = (shard.shapeVisits[shapeKey] ?? 0) + 1;
    //     const charged = shard.shapeEvaluations ??= {};
    //     charged[shapeKey] = (charged[shapeKey] ?? 0) + used;
    //     point.attempt++;
    //     point.evaluations += used;
    //     if (shard.index === gpuShard) gpuLaneEvaluations += used;
    //     // 旧代只结算实际消耗；取消或暂停均不能提前跳过未完成的尺寸。
    //     if ((!signal.aborted || unit.used === schedule.attemptsPerTask) && parallel.dimensionSchedule === schedule) {
    //       // AI-CORRECTION 2026-10-29：提前交付候选只暂停该组合；验证后继续剩余额度，完成 X 才轮换。
    //       if (unit.used === schedule.attemptsPerTask || statistics?.preparationRejected || outcome === "failed" && used === 0) {
    //         // AI-CORRECTION 2026-11-21：早于statistics创建的正常几何拒绝也完成本单元，避免unfinished优先反复领取同框。
    //         unit.cursor++; unit.used = 0; Reflect.deleteProperty(unit, "strategy"); Reflect.deleteProperty(unit, "seed");
    //         shard.dimensionCursor = (cursor + 1) % shard.dimensions!.length;
    //       }
    //       shard.portfolio = portfolio.snapshot();
    //       shard.pendingCandidate = candidate;
    //       if (outcome === "error" || outcome === "timeout") {
    //         zeroAttempts.delete(shard.index);
    //         // 无进度故障让出当前尺寸，但保留该组合的游标与未完成预算，后续仍可重建。
    //         if (used === 0) shard.dimensionCursor = (cursor + 1) % shard.dimensions!.length;
    //       } else if (used === 0) zeroAttempts.set(shard.index, (zeroAttempts.get(shard.index) ?? 0) + 1);
    //       else { zeroAttempts.clear(); preflightExhausted = false; }
    //     } else if (parallel.dimensionSchedule === schedule) portfolio.restore(before);
    //     task.liveEvaluations.delete(shard.index);
    //     task.activeShards.delete(shard.index);
    //     live();
    //     persist(task);
    //   };
    //   try {
    //     const candidate = await laneWorker.build(selection.request, variant, null, quota, signal, (phase, message, count) => {
    //       if (!Number.isSafeInteger(count) || count < observed || count > quota) {
    //         invalidProgress = true;
    //         throw new Error("Worker 尝试计数无效。");
    //       }
    //       observed = count;
    //       task.liveEvaluations.set(shard.index, count);
    //       live(phase, message);
    //     }, unit.seed ?? referenceSeed ?? (plannerUnitsCompatible(selection.seed?.unitKey, random.strategy.unitKey) ? selection.seed : undefined),
    //     referenceSeed ? unit.used : plannerUnitsCompatible(selection.seed?.unitKey, random.strategy.unitKey) ? selection.continuationStep : undefined,
    //     schedule.targetArea - Number(!schedule.inclusive), targetOutline,
    //     point.blueprintBaseline?.candidate.seed, `${task.file.taskId}/${schedule.generation}/${shard.index}/${random.strategy.unitKey}`, random.strategy);
    //     workerCompleted = true;
    //     if (commitAfter) await commitAfter;
    //     commit(candidate.search.evaluations, !signal.aborted && canImprove(candidate) ? candidate : null,
    //       signal.aborted ? task.abort.signal.aborted ? "cancelled" : "superseded" : "candidate", candidate.search, undefined, candidate.seed);
    //   } catch (error) {
    //     if (commitAfter) await commitAfter;
    //     // 2026-11-14：只隔离 Worker 执行边界的故障；Host 结算和进度协议损坏仍须向外报告。
    //     if (recorded || workerCompleted || invalidProgress) throw error;
    //     if (signal.aborted) commit(error instanceof PlannerCandidateError ? error.search?.evaluations ?? observed : observed, null,
    //       task.abort.signal.aborted ? "cancelled" : "superseded", error instanceof PlannerCandidateError ? error.search : undefined, undefined,
    //       error instanceof PlannerCandidateError ? error.partialSeed : undefined);
    //     else if (error instanceof PlannerCandidateError) {
    //       commit(error.search?.evaluations ?? observed, null, "failed", error.search, error.message, error.partialSeed);
    //       lastFailure = error.message;
    //     } else {
    //       // 运行错误不改变原有提案结算规则；partial 标记此处仅有进度回报，不能视为完整搜索失败。
    //       // AI-CORRECTION 2026-11-14：普通异常同样进入唯一结算路径，保留实际消耗并继续其他候选。
    //       if (parallel.dimensionSchedule === schedule) portfolio.restore(before);
    //       commit(observed, null, error instanceof PlanningBudgetExhausted ? "timeout" : "error", undefined, errorMessage(error));
    //       if (error instanceof PlannerWorkerUnavailableError || error instanceof PlanningBudgetExhausted && observed === 0) {
    //         unavailableLanes.set(laneIndex, error instanceof PlannerWorkerUnavailableError);
    //       }
    //     }
    //   } finally {
    //     task.liveEvaluations.delete(shard.index);
    //     task.activeShards.delete(shard.index);
    //   }
    //   // 至少让全部合法尺寸轮转一次，再判断初排连续失败，避免 64 次把长队列截断。
    //   // AI-CORRECTION 2026-11-13：异步快速失败不能代替其他分片的轮转；每个所属分片都完成失败轮次后才终止。
    //   const nonempty = parallel.shards.filter(entry => owned.includes(entry.index) && entry.dimensions?.some(boundaryFits));
    //   const searchableCounts = nonempty.map(entry => boundaryMinimum ? entry.dimensions!.filter(boundaryFits).length : entry.dimensions!.length);
    //   const cycle = nonempty.length * Math.max(0, ...searchableCounts);
    //   if ([...zeroAttempts.values()].reduce((sum, count) => sum + count, 0) >= Math.max(64, cycle * 4)
    //     && nonempty.every((entry, index) => (zeroAttempts.get(entry.index) ?? 0) >= searchableCounts[index]! * 4)) {
    //     if (point.best) preflightExhausted = true;
    //     else throw new Error(`连续初排未能启动搜索：${lastFailure}`);
    //   }
    //   if (shard.pendingCandidate !== null) queueVerification(shard, portfolio);
    //   await new Promise<void>(resolve => setTimeout(resolve, 0));
    //   return used;
    // };
    const lane = async (shard: PlannerShardCheckpoint, lease: PlannerBranchLease, laneWorker: ReturnType<typeof workerFor>, commitAfter?: Promise<void>, laneIndex = 0) => {
      const portfolio = task.portfolios.get(shard.index)!;
      check(task);
      const schedule = parallel.dimensionSchedule!;
      const signal = searchAbort.signal;
      const { selection: branch, quota } = lease;
      const { width, height, warehouseSide, storageCount, baseSide } = branch.dimension;
      const targetOutline = { width, height, warehouseSide, storageCount,
        ...(baseSide === undefined ? {} : { baseSide }) };
      const before = portfolio.snapshot();
      // 每次冷重建从组合的已提交位置派生。故障后可更换轨迹，组合身份和剩余额度保持原值。
      const recoveredFaults = failures.shards[shard.index]?.counts.error ?? 0;
      const strategy = { ...branch.strategy, layoutSeed: plannerRandomSeed(
        `${branch.strategy.layoutSeed}/${lease.cursor}${recoveredFaults ? `/recovery/${recoveredFaults}` : ""}`) };
      const reference = schedule.units?.reference;
      const referenceSeed = reference && strategy.unitReference === reference.id ? reference.seed : undefined;
      const assigned = referenceSeed ? restorePlannerOutputRequest(task.file.request, referenceSeed.network.request.options)
        : resolvePlannerBranchOutputRequest(schedule.units!, task.file.request, branch.dimension, strategy);
      const selection = portfolio.next(shard.attempts, true, point.best ? rank(point.best.candidate) : undefined, assigned, strategy);
      const variant = shard.nextVariant;
      const shapeKey = schedule.warehousePorts ? `warehouse/${schedule.generation}/${storageCount}/${warehouseSide}`
        : breadthOutlineKey(plannerOutputModeKey(selection.request.options), targetOutline);
      let observed = 0, used = 0;
      const batchStarted = performance.now();
      let recorded = false, workerCompleted = false, invalidProgress = false;
      task.activeShards.add(shard.index);
      live(undefined, `正在搜索第 ${point.attempt + task.activeShards.size} 个布局`);
      const commit = (count: number, candidate: PlannerCandidate | null, outcome: PlannerSearchOutcome,
        statistics?: PlannerSearchStatistics, message?: string, partialSeed?: PlannerCandidate["seed"]) => {
        if (!Number.isSafeInteger(count) || count < observed || count > quota) throw new Error("Worker 尝试计数无效。");
        const continuation = candidate?.seed ?? partialSeed;
        if (!scheduler.settle(lease, { used: count, outcome, statistics,
          seed: continuation?.unitKey === strategy.unitKey ? continuation : undefined,
          complete: outcome === "failed" && (count === 0 || statistics?.preparationRejected === true)
            || outcome === "candidate" && count === 0 })) return;
        point.branches = scheduler.checkpoint;
        recordPlannerSearch(failures, shard.index, outcome, count, performance.now() - batchStarted, targetOutline, statistics, message);
        // 批次摘要已归入唯一统计块，待验收和最优候选不重复持久化，避免按分片复制诊断样本。
        if (candidate) candidate.search.summary = undefined;
        recorded = true;
        used = count;
        shard.attempts++;
        shard.nextVariant += parallel.count;
        shard.evaluations += used;
        shard.shapeVisits[shapeKey] = (shard.shapeVisits[shapeKey] ?? 0) + 1;
        const charged = shard.shapeEvaluations ??= {};
        charged[shapeKey] = (charged[shapeKey] ?? 0) + used;
        point.attempt++;
        point.evaluations += used;
        point.unspentEvaluations = budgetAtStart - (point.evaluations - task.roundStartedEvaluations);
        if (laneIndex === -1) gpuLaneEvaluations += used;
        if (parallel.dimensionSchedule === schedule) {
          if (!signal.aborted) shard.portfolio = portfolio.snapshot();
          else portfolio.restore(before);
          if ((outcome === "error" || outcome === "timeout") && used === 0) deferredSelections.add(branch.sequence);
          // 零提案的正常初排失败只结束本次选择。合法组合下次覆盖时仍可尝试新轨迹。
          // 真实尝试和新外框证明都推进了搜索。旧代结算只归还实际用量。
          // AI-CORRECTION 2026-11-30：真证明缩小待试域，保留其余外框已有的软失败实绩。
          if (!schedule.units?.reactorProduction && !signal.aborted && outcome === "failed" && used === 0 && statistics?.outlineInfeasible
            && plannerDimensionIdentity(statistics.outline) === plannerDimensionIdentity(branch.dimension)) {
            scheduler.rejectOutline(branch.sequence);
          }
        }
        if (candidate) {
          shard.pendingCandidate = candidate;
          shard.pendingBranch = { sequence: branch.sequence, verificationId: variant };
        }
        task.liveEvaluations.delete(shard.index);
        task.activeShards.delete(shard.index);
        live();
        persist(task);
      };
      try {
        // AI-REMOVED 2026-11-29:
        // Reason: 搜索池的兼容网表和自由设备应随种子继续使用。
        // Trigger: 同一自动规划保留已有兼容续算种子。
        // Evidence: 旧续算路径丢弃刚体种子中的兼容网表和自由设备。
        // Replacement: 候选按种子中的姿态访次只调整刚体。
        // Risk: 刚体变换后必须重新校验旧线路。Human Review: Required。
        // Original code:
        // 组姿态由选中记录确定；只有该切片的续算种子可以沿用其组姿态。
        //         const portfolioSeed = !selection.seed?.network.manualTransform
        //           && plannerUnitsCompatible(selection.seed?.unitKey, strategy.unitKey) ? selection.seed : undefined;
        const portfolioSeed = plannerUnitsCompatible(selection.seed?.unitKey, strategy.unitKey) ? selection.seed : undefined;
        const candidate = await laneWorker.build(selection.request, variant, null, quota, signal, (phase, message, count) => {
          if (!Number.isSafeInteger(count) || count < observed || count > quota) {
            invalidProgress = true;
            throw new Error("Worker 尝试计数无效。");
          }
          observed = count;
          task.liveEvaluations.set(shard.index, count);
          live(phase, message);
        }, lease.seed ?? referenceSeed ?? portfolioSeed,
        lease.seed || referenceSeed ? lease.cursor : portfolioSeed ? selection.continuationStep : undefined,
        schedule.targetArea - Number(!schedule.inclusive), targetOutline,
        point.blueprintBaseline?.candidate.seed, `${task.file.taskId}/${schedule.generation}/${shard.index}/${strategy.unitKey}`, strategy);
        workerCompleted = true;
        if (commitAfter) await commitAfter;
        commit(candidate.search.evaluations, canImprove(candidate) ? candidate : null,
          signal.aborted ? task.abort.signal.aborted ? "cancelled" : "superseded" : "candidate", candidate.search, undefined, candidate.seed);
      } catch (error) {
        if (commitAfter) await commitAfter;
        // 2026-11-14：只隔离 Worker 执行边界的故障；Host 结算和进度协议损坏仍须向外报告。
        if (recorded || workerCompleted || invalidProgress) throw error;
        if (signal.aborted) commit(error instanceof PlannerCandidateError ? error.search?.evaluations ?? observed : observed, null,
          task.abort.signal.aborted ? "cancelled" : "superseded", error instanceof PlannerCandidateError ? error.search : undefined, undefined,
          error instanceof PlannerCandidateError ? error.partialSeed : undefined);
        else if (error instanceof PlannerCandidateError) {
          commit(error.search?.evaluations ?? observed, null, "failed", error.search, error.message, error.partialSeed);
          lastFailure = error.message;
        } else {
          // 运行错误只结算已知消耗。零进度故障本轮让出，同组合的后续选择仍等它交回游标。
          if (parallel.dimensionSchedule === schedule) portfolio.restore(before);
          commit(observed, null, error instanceof PlanningBudgetExhausted ? "timeout" : "error", undefined, errorMessage(error));
          if (error instanceof PlannerWorkerUnavailableError || error instanceof PlanningBudgetExhausted && observed === 0) {
            unavailableLanes.set(laneIndex, error instanceof PlannerWorkerUnavailableError);
          }
        }
      } finally {
        task.liveEvaluations.delete(shard.index);
        task.activeShards.delete(shard.index);
      }
      if (shard.pendingCandidate !== null) queueVerification(shard, portfolio);
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      return used;
    };
    try {
      await verifyManualPreparation(workspace.registry, task.file.request, task.abort.signal);
      await initializeDimensions();
      task.scheduler?.resetProposalCoverage();
      preparationComplete = true;
      for (const index of owned) {
        const shard = parallel.shards[index]!;
        if (shard.pendingCandidate !== null) queueVerification(shard, task.portfolios.get(index)!);
      }
      const concurrency = task.file.request.options.concurrency ?? 1;
      if (task.file.request.options.gpu === true && owned.length > 1 && options.gpuLayout !== false && (options.gpuWorkerFactory
        || (!options.worker && !options.workerFactory && typeof navigator !== "undefined" && "gpu" in navigator))) {
        if (!options.gpuWorkerFactory) gpuPool = new PlannerGpuLayoutPool();
        gpuWorker = options.gpuWorkerFactory?.() ?? new PlannerWorkerClient(true, () => gpuPool, workspace.registry);
      }
      maximum = Math.min(owned.length, concurrency === "auto"
        ? plannerConcurrencyLimit(options.resourceHints ?? browserPlannerResources()) : concurrency);
      const capacityKey = `${maximum}/${plannerRequestKey(task.file.request)}`;
      const started = performance.now();
      const controller = concurrency === "auto" ? new PlannerAutomaticConcurrency(maximum, started, point.evaluations,
        concurrencyMemory.read(`search/${capacityKey}`, started)) : null;
      const verificationController = concurrency === "auto" ? new PlannerAutomaticConcurrency(maximum, started, 0,
        concurrencyMemory.read(`verification/${capacityKey}`, started)) : null;
      target = controller?.target ?? maximum;
      verificationTarget = verificationController?.target ?? maximum;
      // AI-REMOVED 2026-10-03: wake 移至验证队列同级，允许验证完成唤醒派发。
      // Trigger: 验证与搜索解耦。Evidence: queueVerification.finally。Replacement: run 局部 wake。
      // Risk: Low。Human Review: Required
      // let wake: (() => void) | null = null;
      const retire = () => {
        for (const [index, current] of workers) if (index > 0 && !active.has(index)
          && (index >= target || workers.size + verificationActive.size > maximum)) {
          current.dispose(); workers.delete(index);
        }
      };
      if (controller) {
        let expected = performance.now() + 1000;
        let pressure: PlannerConcurrencySample["pressure"];
        const stopPressure = observePlannerPressure(value => { pressure = value; });
        const timer = setInterval(() => {
          const at = performance.now();
          const lagMs = typeof document !== "undefined" && document.visibilityState !== "visible" ? 0 : Math.max(0, at - expected);
          expected = at + 1000;
          target = controller.observe({ at, lagMs, pressure, pendingVerifications,
            activeWorkers: task.activeShards.size - Number(gpuShard !== null && task.activeShards.has(gpuShard)),
            // GPU 代理次数不得诱导 CPU 缩容；只测 CPU 分片自己的评价与忙碌时间。
            // AI-CORRECTION 2026-10-14：普通分片数值步骤可共享 GPU；以本池端到端进展选档，仍排除独立通道的进展。
            evaluations: point.evaluations - gpuLaneEvaluations + [...task.liveEvaluations.values()].reduce((sum, value) => sum + value, 0)
              - (gpuShard === null ? 0 : task.liveEvaluations.get(gpuShard) ?? 0),
            busyMs: searchBusyMs + [...searchStarted.values()].reduce((sum, value) => sum + at - value, 0) });
          verificationTarget = verificationController!.observe({ at, lagMs, pressure, pendingVerifications,
            activeWorkers: verificationActive.size, evaluations: completedVerifications,
            busyMs: verificationBusyMs + [...verificationActive.values()].reduce((sum, value) => sum + at - value, 0) });
          retire(); wake?.();
        }, 1000);
        stopMonitoring = () => { clearInterval(timer); stopPressure(); };
      }
      // AI-REMOVED 2026-11-29:
      // Reason: CPU 和 GPU 领取任务级组合记录，任务尾额可执行切片。
      // Trigger: ST3-RQ-004 确定性分支统一调度。
      // Evidence: 同步选中、分支额度和尝试续算由任务级账本唯一登记。
      // Replacement: 本函数新的 claim 与统一组合账本
      // Risk: 搜索运行顺序和检查点身份变化。
      // Human Review: Required
      // Original code:
      // const claim = () => {
      //   // 队列有界，背压只暂停新批次；不把串行验收误报为整机 CPU 满载。
      //   // 订正 2026-10-06：验证已可并行；高水位跟随共享上限，两个阶段分别测量吞吐。
      //   if (preflightExhausted || searchAbort.signal.aborted || pendingVerifications >= Math.max(2, maximum)) return null;
      //   const order = Array.from({ length: parallel.count }, (_, step) => (parallel.nextShard + step) % parallel.count);
      //   if (parallel.dimensionSchedule?.warehousePorts) order.sort((a, b) => {
      //     const visits = (index: number) => {
      //       const shard = parallel.shards[index]!, dimension = shard.dimensions?.[shard.dimensionCursor ?? 0];
      //       return dimension ? shard.shapeVisits[`warehouse/${parallel.dimensionSchedule!.generation}/${dimension.storageCount}/${dimension.warehouseSide}`] ?? 0 : Infinity;
      //     };
      //     return visits(a) - visits(b);
      //   });
      //   const unfinished = (index: number) => {
      //     const shard = parallel.shards[index]!, dimension = shard.dimensions?.[shard.dimensionCursor ?? 0];
      //     const key = dimension && plannerDimensionIdentity(dimension);
      //     return key !== undefined && shard.unitStates?.[key]?.strategy !== undefined;
      //   };
      //   // 验证候选或暂停后，优先补完已领取单元的 X，避免提前返回把调度量重新切碎。
      //   order.sort((a, b) => Number(unfinished(b)) - Number(unfinished(a)));
      //   for (const index of order) {
      //     if (!owned.includes(index) || leased.has(index) || verifying.has(index)) continue;
      //     const shard = parallel.shards[index]!;
      //     if (shard.pendingCandidate === null && (available <= 0 || !shard.dimensions?.length)) continue;
      //     if (shard.pendingCandidate === null && shard.dimensions?.length && !boundaryFits(shard.dimensions[shard.dimensionCursor ?? 0]!)) {
      //       const next = findNextPlannerDimensionIndex(shard.dimensions, shard.dimensionCursor ?? 0, boundaryFits);
      //       if (next === undefined) continue;
      //       shard.dimensionCursor = next;
      //     }
      //     // 同一搜索阶段的额度和冷却周期不随硬件变化。
      //     // 尾部预算分给尚空闲的执行通道，避免不足一批时被首个 Worker 独占。
      //     // AI-CORRECTION 2026-10-10：只对已有最优均分，每份至少 5k（不足则取剩余额度）；冷启动仍按 20k 领批。
      //     // AI-CORRECTION 2026-10-29：仅派发完整单元剩余额度；不足 X 的尾额保存，续算补足后领取。
      // // AI-REMOVED 2026-10-10:
      // // Reason: 单次领取统一最多 X 次，不再按首解阶段或剩余通道动态放大。
      // // Trigger: 用户要求固定尺寸唯一归属 32 分片、跨领取轮转和验收后统一切换。
      // // Evidence: 旧调度每次临时选尺寸，旧任务回写可能覆盖新游标。
      // // Replacement: 本文件新尺寸调度
      // // Risk: 调度顺序与历史任务恢复语义变化；由分片及 Host 回归覆盖。
      // // Human Review: Required
      // // Original code:
      // //           const freeLanes = Math.max(1, target + Number(!!gpuWorker?.gpuAvailable && !!point.best) - active.size);
      // //           const quota = shard.pendingCandidate !== null ? 0 : Math.min(available, point.best
      // //             ? Math.min(40_000, Math.max(5_000, Math.ceil(available / freeLanes))) : 20_000);
      //     const dimension = shard.dimensions?.[shard.dimensionCursor ?? 0];
      //     const key = dimension && plannerDimensionIdentity(dimension);
      //     const quota = shard.pendingCandidate !== null ? 0 : plannerUnitQuota(available,
      //       parallel.dimensionSchedule!.attemptsPerTask, key ? shard.unitStates?.[key]?.used ?? 0 : 0);
      //     if (quota === 0 && shard.pendingCandidate === null) continue;
      //     available -= quota;
      //     leased.add(index);
      //     parallel.nextShard = (index + 1) % parallel.count;
      //     return { shard, quota };
      //   }
      //   return null;
      // };
      const claim = () => {
        // 队列有界，背压只暂停新批次；不把串行验收误报为整机 CPU 满载。
        // 订正 2026-10-06：验证已可并行；高水位跟随共享上限，两个阶段分别测量吞吐。
        if (preflightExhausted || scheduler.exhaustedBySoftFailures || available <= 0 || searchAbort.signal.aborted
          || pendingVerifications >= Math.max(2, maximum)) return undefined;
        const order = Array.from({ length: parallel.count }, (_, step) => (parallel.nextShard + step) % parallel.count)
          .filter(owner => owned.includes(owner) && !leased.has(owner) && !verifying.has(owner)
            && parallel.shards[owner]!.pendingCandidate === null && scheduler.hasEligibleOwner(owner));
        if (order.length === 0) return undefined;
        const acquire = (owner: number) => {
          const lease = scheduler.claim(owner, available, deferredSelections, true);
          if (!lease) return undefined;
          available -= lease.quota;
          leased.add(owner);
          parallel.nextShard = (owner + 1) % parallel.count;
          selectionsWithoutLease = 0;
          return { shard: parallel.shards[owner]!, lease };
        };
        for (const owner of order) {
          const job = acquire(owner);
          if (job) return job;
        }
        // 尾额不足时保存任务预算。已开跑的选择仍可使用小尾额续算。
        // AI-CORRECTION 2026-11-30：有超额记录时继续登记目录尚未覆盖的组合，首发仍须领取完整核定额。
        // Original code: if (available < parallel.dimensionSchedule!.attemptsPerTask
        //   || order.some(owner => scheduler.hasPending(owner, deferredSelections))) return undefined;
        if (available < scheduler.minimumSelectionQuota) return undefined;
        // 每次同步最多登记一个短轮；小额跳过让出事件循环后继续，不把它当作预算耗尽。
        const scanLimit = scheduler.checkpoint.roundSize;
        if (deferredSelections.size > 0 && selectionsWithoutLease >= scanLimit) return undefined;
        for (let scanned = 0; scanned < scanLimit; scanned++) {
          if (!scheduler.hasUnscheduledCombinations) return undefined;
          const branch = scheduler.select();
          if (!branch) return undefined;
          point.branches = scheduler.checkpoint;
          selectionsWithoutLease++;
          persist(task);
          if (branch.quota > 0 && order.includes(branch.owner)) {
            const job = acquire(branch.owner);
            if (job) return job;
            // AI-REMOVED 2026-11-30:
            // Reason: 单笔核定额度超出可用预算只阻止该记录首次领取。
            // Trigger: 已登记 10000 的 A 挡住待登记 5000 的 B。
            // Evidence: Host 探针在 5000 可用时零次派发。
            // Replacement: 上方判定当前目录是否仍有可登记组合。
            // Risk: 预算受限时登记更多记录以满足公平覆盖。Human Review: Required。
            // Original code:
            // if (branch.quota > available && scheduler.hasPending(branch.owner, deferredSelections)) return undefined;
          }
        }
        dispatchDeferred = deferredSelections.size === 0;
        return undefined;
      };
      // 同一批预算、分片租约与验证队列由主线程统一管理；缩容只阻止后续领批。
      while (!task.abort.signal.aborted && !terminationReached()) {
        // 所有旧批次结算后才清空尺寸访问与更新种子，迟到回调不能写进新目标的记录。
        // AI-CORRECTION 2026-10-10：仅更新种子和尺寸缓存，宽度访问历史保留，包含已取消批次。
// AI-REMOVED 2026-10-10:
// Reason: Dense 通过时同步作废并重建，空闲 Worker 无需等待全部旧搜索返回。
// Trigger: 用户要求固定尺寸唯一归属 32 分片、跨领取轮转和验收后统一切换。
// Evidence: 旧调度每次临时选尺寸，旧任务回写可能覆盖新游标。
// Replacement: 本文件新尺寸调度
// Risk: 调度顺序与历史任务恢复语义变化；由分片及 Host 回归覆盖。
// Human Review: Required
// Original code:
//         if (searchAbort.signal.aborted && active.size === 0) {
//           synchronizeSearch();
//           searchAbort = new AbortController();
//         }

        if (deterministic) {
          // 2026-10-26：保留显式确定性执行选项；默认异步调度沿用 beta1。
          while (!task.abort.signal.aborted && !terminationReached() && verificationQueue.length > 0) {
            const { shard, portfolio } = verificationQueue.shift()!;
            try { await verify(shard, portfolio); }
            finally { pendingVerifications--; verifying.delete(shard.index); }
          }
          if (terminationReached()) break;
        } else startVerifications();
        retire();
        dispatchDeferred = false;
        let committed = Promise.resolve();
        // 初排构造主要是 CPU 工作；已有可用种子后，GPU 专注不同尺寸上的独立续搜。
        for (const index of [...(gpuWorker?.gpuAvailable && point.best ? [-1] : []), ...Array.from({ length: target }, (_, index) => index)]) {
          if (index >= 0 && cpuActiveCount() + verificationActive.size >= maximum) break;
          if (active.has(index) || unavailableLanes.has(index)) continue;
          const job = claim();
          if (!job) break;
          if (index === -1) gpuShard = job.shard.index;
          else searchStarted.set(index, performance.now());
          const commitAfter = deterministic ? committed : undefined;
          let releaseCommit: (() => void) | undefined;
          if (deterministic) committed = new Promise<void>(resolve => { releaseCommit = resolve; });
          // AI-REMOVED 2026-10-07:
          // Reason: 结算必须与 commit 同步，否则异步唤醒间隙会污染 CPU 吞吐样本。
          // Trigger: GPU 独立通道；Evidence: lane 内 commit 后仍有 await。
          // Replacement: commit 中累计 gpuLaneEvaluations；Risk: Low；Human Review: Required
          // Original code: const initialEvaluations = job.shard.evaluations;
          const running = lane(job.shard, job.lease, index === -1 ? gpuWorker! : workerFor(index), commitAfter, index).then(used => {
            // 2026-10-02：await 期间其他 Worker 会领取额度；必须在 await 返回后读取最新 available。
            available += job.lease.quota - used;
          }).catch(error => {
            if (interruption === null) interruption = error;
            task.abort.abort();
          }).finally(() => {
            releaseCommit?.();
            if (index === -1) gpuShard = null;
            else searchBusyMs += performance.now() - searchStarted.get(index)!;
            searchStarted.delete(index);
            leased.delete(job.shard.index); active.delete(index); retire(); wake?.();
          });
          active.set(index, running);
        }
        if (dispatchDeferred) {
          await new Promise<void>(resolve => setTimeout(resolve, 0));
          continue;
        }
        if (active.size === 0 && pendingVerifications === 0) {
          const noBoundaryFrame = boundaryMinimum && !parallel.shards.some(shard => shard.dimensions?.length);
          if (noBoundaryFrame) {
            lastFailure = "当前候选外框无法容纳已指定同边的存取口完整占地";
            if (point.best) preflightExhausted = true;
            else throw new Error(`连续初排未能启动搜索：${lastFailure}`);
          }
          if (task.scheduler?.exhaustedByOutlineProofs) preflightExhausted = true;
          // 2026-11-14：全部可派发通道均在零进度时限下退出后才暂停；不取消仍在执行的健康通道。
          if (available > 0 && unavailableLanes.size > 0) {
            executionUnavailable = [...unavailableLanes.values()].some(Boolean);
            task.abort.abort();
          }
          break;
        }
        if (deterministic) await Promise.allSettled(active.values());
        else await new Promise<void>(resolve => { wake = resolve; });
        wake = null;
      }
      await Promise.allSettled(active.values());
      await settleVerifications();
      if (controller && verificationController) {
        concurrencyMemory.remember(`search/${capacityKey}`, controller.confirmedTarget, performance.now());
        concurrencyMemory.remember(`verification/${capacityKey}`, verificationController.confirmedTarget, performance.now());
      }
      target = 1; retire();
      // AI-REMOVED 2026-10-03:
      // Reason: 固定 Promise 池无法在本轮运行中增减执行容量，也不能重新唤醒提前退出的空闲通道。
      // Trigger: 用户授权自动 CPU 并发。
      // Evidence: 原 workerCount 只在启动时读取，退出的循环不会在其他批次退还额度时恢复。
      // Replacement: 上方动态派发循环，复用 claim、lane 和分片租约。
      // Risk: 暂停、验证等待和计数守恒须回归验证。
      // Human Review: Required
      // Original code:
      //       const outcomes = await Promise.allSettled(Array.from({ length: workerCount }, (_, workerIndex) => (async () => {
      //         // AI-REMOVED 2026-10-02:
      //         // Reason: 固定分片循环会阻止空闲 Worker 领取其他尺寸批次。
      //         // Trigger: 用户要求多 Worker 在长宽比例广度上协同搜索。
      //         // Evidence: 原循环把单个 Worker 固定到 owned 的模数子集。
      //         // Replacement: claim 按全局剩余提案与空闲虚拟分片动态领取；Risk: 调度顺序改变；Human Review: Required。
      //         // Original code:
      //         // for (let offset = workerIndex; offset < owned.length; offset += workerCount) {
      //         //   await lane(parallel.shards[owned[offset]!]!, quotas[offset]!, laneWorker);
      //         // }
      //         while (true) {
      //           const job = claim();
      //           if (job === null) break;
      //           try {
      //             const used = await lane(job.shard, job.quota, workerFor(workerIndex));
      //             // 2026-10-02：await 期间其他 Worker 会领取额度；必须在 await 返回后读取最新 available。
      //             available += job.quota - used;
      //           }
      //           finally { leased.delete(job.shard.index); }
      //         }
      //       })().catch(error => { if (interruption === null) interruption = error; task.abort.abort(); throw error; })));
      //       void outcomes;
      if (interruption !== null && !(interruption instanceof DOMException && interruption.name === "AbortError")) throw interruption;
      publish(task, { status: idleStatus(), message: executionUnavailable ? "执行通道暂不可用，已暂停；检查点和剩余预算已保留，可以继续。"
        : task.abort.signal.aborted ? "计算已暂停，可以继续。"
        : areaTargetReached() ? `已找到面积小于 ${task.file.request.options.stopAreaBelow} 的合格布局，计算已停止。`
        : terminationReached() ? "已找到首个合格布局，计算已停止。"
        : preflightExhausted ? (point.best ? "当前候选尺寸无法继续启动搜索；已保留最佳成果和未消费预算，可调整规则或继续尝试。"
          : "当前候选尺寸无法继续启动搜索；已保留未消费预算，可调整规则后继续。")
        // AI-CORRECTION 2026-11-30：准备阶段可以在安装任务调度器之前结束，只有已安装时才比较无进展批次。
        // Original code: : zeroProposalBatches >= scheduler.checkpoint.roundSize
        // AI-CORRECTION 2026-11-30：在已有调度器上检查实际结算的组合覆盖。
        : task.scheduler?.exhaustedBySoftFailures
          ? "当前可派发的搜索组合均已尝试，本轮未继续产生提案；已保留检查点和剩余预算，可以继续计算。"
        : available > 0 ? `本轮剩余 ${available} 次尝试预算已保留，可以继续计算。`
          : point.best ? "本轮计算完成，可以预览、保存蓝图或继续计算。" : `本轮计算结束；${lastFailure}。可以继续计算。` });
    } catch (error) {
      // 2026-11-14：已完成请求准备后的共享运行故障按系统暂停处理，不能误报产线不合理。
      publish(task, { status: preparationComplete || error instanceof PlanningBudgetExhausted || error instanceof DOMException && error.name === "AbortError"
        ? idleStatus() : "failed", message: error instanceof PlanningBudgetExhausted
        ? "计算中断，检查点已保留，可以继续计算。" : preparationComplete
          ? `执行故障，已暂停并保留检查点：${errorMessage(error)}` : errorMessage(error) });
    } finally {
      stopMonitoring();
      if (active.size > 0 || pendingVerifications > 0) task.abort.abort();
      await Promise.allSettled(active.values());
      await settleVerifications();
      task.scheduler?.releaseOutstandingLeases();
      // 继续操作仍采用调用方给出的新轮预算；只累计不足 X 而未能派发的尾额，避免暂停后重复追加整轮额度。
      // AI-REMOVED 2026-11-29:
      // Reason: 未完成整轮和已授权切片的预算只扣除实际尝试。
      // Trigger: ST3-RQ-004 确定性分支统一调度。
      // Evidence: 同步选中、分支额度和尝试续算由任务级账本唯一登记。
      // Replacement: 本函数统一的额度结算
      // Risk: 搜索运行顺序和检查点身份变化。
      // Human Review: Required
      // Original code:
      // point.unspentEvaluations = executionUnavailable || available < (parallel.dimensionSchedule?.attemptsPerTask ?? PLANNER_DIMENSION_ATTEMPTS)
      //   || !task.abort.signal.aborted && !terminationReached() && interruption === null ? available : 0;
      point.unspentEvaluations = budgetAtStart - (point.evaluations - task.roundStartedEvaluations);
      point.unspentEvaluationsOwner = parallel.ownedShards[0];
      gpuWorker?.dispose();
      gpuPool?.dispose(); gpuPool = null;
      for (const [index, current] of workers) if (index > 0) { current.dispose(); workers.delete(index); }
      task.abort.signal.removeEventListener("abort", cancelSearch);
      await settle(task);
    }
  }

  // AI-REMOVED 2026-10-01:
  // Reason: 单 Worker 顺序状态机改由统一分片执行器承担，避免浏览器和无头端计数与验收规则分叉。
  // Trigger: 用户授权并发分片、协作计算和刷新检查点。
  // Evidence: 旧 run 每轮只 await 一个 worker.build，无法同时运行 X 个分片；中途快照包含不可恢复的实时计数。
  // Replacement: 本文件上方 run 与 prepareParallel。
  // Risk: 多分片调度和验收队列需要回归验证。
  // Human Review: Required
  //
  // Original code:
  //   async function run(task: PlannerTask): Promise<void> {
  //     const point = task.file.checkpoint;
  //     const idleStatus = () => point.result !== null && point.savedBlueprintId === point.result.blueprint.blueprintId ? "completed" as const : "waiting" as const;
  //     let lastFailure = "尚未找到通过验证的布局";
  //     try {
  //       while (task.remaining > 0 || point.pendingCandidate !== null) {
  //         check(task);
  //         const allowance = task.remaining;
  //         let accounted = point.pendingCandidate !== null;
  //         let observed = 0;
  //         const account = (count: number) => {
  //           if (!Number.isSafeInteger(count) || count < observed || count > allowance) throw new Error("Worker 提案计数无效。");
  //           const delta = count - observed;
  //           point.evaluations += delta; task.remaining -= delta; observed = count;
  //           const round = point.evaluations - task.roundStartedEvaluations;
  //           publish(task, { evaluatedProposals: point.evaluations, roundEvaluatedProposals: round,
  //             estimatedProgress: Math.min(1, round / task.file.request.options.evaluationsPerRound) });
  //         };
  //         try {
  //           if (point.pendingCandidate === null) {
  //             const attempt = point.attempt++;
  //             const selection = task.portfolio.next(attempt);
  //             publish(task, { candidateCount: point.attempt, message: `正在搜索第 ${point.attempt} 个布局` });
  //             point.pendingCandidate = await worker.build(selection.request, selection.variant,
  //               null, allowance, task.abort.signal,
  //               (phase, message, evaluations) => { account(evaluations); publish(task, { phase, message }); },
  //               selection.seed, selection.continuationStep, selection.maximumArea);
  //             const used = point.pendingCandidate.search.evaluations;
  //             account(used);
  //             accounted = true;
  //             persist(task);
  //           }
  //           check(task);
  //           const candidate = point.pendingCandidate;
  //           const simulation = workspace.simulation;
  //           if (simulation === null) throw new Error("仿真服务不可用。");
  //           publish(task, { phase: "verification", message: "正在验证产量与循环运行" });
  //           const report = await simulation.actions.runBlueprint(candidate.execution, task.abort.signal);
  //           if (task.abort.signal.aborted) break;
  //           if (report.status === "timeout") { lastFailure = "产量验证超时，检查点已保留"; break; }
  //           point.pendingCandidate = null;
  //           if (!meetsProductionTargets(task.file.request, report) || !meetsOperatingLimits(candidate.supplyAudit, report)) {
  //             lastFailure = report.diagnostics.find(entry => entry.severity === "error")?.message ?? "布局实际产量未达到目标";
  //             persist(task);
  //             continue;
  //           }
  //           task.portfolio.remember(candidate.seed);
  //           publish(task, { validatedCandidateCount: task.file.progress.validatedCandidateCount + 1, phase: "optimization" });
  //           // AI-REMOVED 2026-09-30:
  //           // Reason: 同面积优先减少输出箱，不能直接跳到物流成本。Trigger: 多线合箱需求。
  //           // Evidence: 原选优不区分箱数。Replacement: comparePlannerRanks。
  //           // Risk: 同面积结果可能改变。Human Review: Required。
  //           // Original code:
  //           // if (point.best === null || candidate.metrics.area < point.best.candidate.metrics.area
  //           //   || (candidate.metrics.area === point.best.candidate.metrics.area
  //           //     && (candidate.search.quality?.secondary ?? candidate.metrics.score)
  //           //       < (point.best.candidate.search.quality?.secondary ?? point.best.candidate.metrics.score))) {
  //           if (point.best === null || comparePlannerRanks({ area: candidate.metrics.area,
  //             outputStashCount: candidate.search.quality?.outputStashCount, secondary: candidate.search.quality?.secondary ?? candidate.metrics.score },
  //           { area: point.best.candidate.metrics.area, outputStashCount: point.best.candidate.search.quality?.outputStashCount,
  //             secondary: point.best.candidate.search.quality?.secondary ?? point.best.candidate.metrics.score }) < 0) {
  //             point.best = { candidate, report };
  //             point.result = { taskId: task.file.taskId, blueprint: candidate.execution.blueprint, folderId: null,
  //               metrics: candidate.metrics, connections: candidate.connections,
  //               measuredOutputs: report.probes.filter(probe => task.file.request.plan.targets.some(target => target.itemId === probe.id))
  //                 .map(probe => ({ itemId: probe.id, perMinute: probe.perMinute })),
  //               warmupSeconds: candidate.execution.warmupSeconds, observationSeconds: report.observationSeconds, elapsedMs: elapsed(task) };
  //             publish(task, { bestArea: candidate.metrics.area });
  //           }
  //           persist(task);
  //         } catch (error) {
  //           if (!accounted) {
  //             const used = error instanceof PlannerCandidateError ? error.search?.evaluations ?? observed : observed;
  //             account(used);
  //             if (used === 0 && error instanceof PlannerCandidateError) throw new Error(`当前布局无法启动搜索：${error.message}`);
  //           }
  //           if (!(error instanceof PlannerCandidateError)) throw error;
  //           lastFailure = error.message;
  //           persist(task);
  //         }
  //         await new Promise<void>(resolve => setTimeout(resolve, 0));
  //       }
  //       publish(task, { status: idleStatus(), message: task.abort.signal.aborted ? "计算已暂停，可以继续。"
  //         : point.best ? "本轮计算完成，可以预览、保存蓝图或继续计算。" : `本轮计算结束；${lastFailure}。可以继续计算。` });
  //     } catch (error) {
  //       publish(task, { status: task.abort.signal.aborted || error instanceof PlanningBudgetExhausted ? idleStatus() : "failed",
  //         message: task.abort.signal.aborted ? "计算已暂停，可以继续。" : error instanceof PlanningBudgetExhausted
  //           ? "计算中断，检查点已保留，可以继续计算。" : errorMessage(error) });
  //     } finally { settle(task); }
  //   }
  function launch(task: PlannerTask, evaluations: number, concurrency: number | "auto" = task.file.request.options.concurrency ?? 1,
    gpu = task.file.request.options.gpu ?? task.file.request.options.concurrency === "auto"): void {
    if (state.activeTaskId !== null || importing) throw new Error("已有任务正在计算、保存或导入。");
    if (!task.file.request.blueprintSource) assertPlannerTaskCycles(workspace.registry, task.file.request.plan);
    // AI-REMOVED 2026-09-30:
    // Reason: 改为提案预算与真实累计计数，预览保留任务窗口。
    // Trigger: 用户批准本轮接口与交互调整。
    // Evidence: 原实现使用时间截止或关闭任务面板。
    // Replacement: src/blueprint-planner/blueprint-planner-host.ts
    // Risk: Low。Human Review: Required
    // Original code:
    //     if (!Number.isFinite(budgetMs) || budgetMs <= 0) throw new Error("计算时间必须大于零。");

    // AI-CORRECTION 2026-10-26：保留任意整数尾额入口，保证累计预算精确结算。
    if (!Number.isSafeInteger(evaluations) || evaluations <= 0) throw new Error("尝试次数必须为正安全整数。");
    if (workspace.simulation === null) throw new Error("仿真服务不可用。");
    if (typeof gpu !== "boolean") throw new Error("GPU 辅助计算选项必须为布尔值。");
    assertManualLayoutReady(workspace.registry, task.file.request);
    validatePlannerTaskOptions({ ...task.file.request.options, evaluationsPerRound: evaluations, concurrency, gpu });
    prepareParallel(task, concurrency);
    const budget = evaluations + (task.file.checkpoint.unspentEvaluations ?? 0);
    if (!Number.isSafeInteger(budget)) throw new Error("累计剩余预算超过安全整数范围。");
    task.file = { ...task.file, request: { ...task.file.request, options: { ...task.file.request.options, evaluationsPerRound: evaluations, gpu } } };
    task.abort = new AbortController();
    task.roundStartedEvaluations = task.file.checkpoint.evaluations;
    // AI-CORRECTION 2026-11-29：外部调用上限同时覆盖本轮新增和上轮结转；超出本轮上限的尾额继续保存。
    task.remaining = Math.min(budget, options.roundLimit?.() ?? budget);
    task.file.checkpoint.unspentEvaluations = budget;
    task.file.checkpoint.roundEvaluationBudget = task.remaining;
    if (!Number.isSafeInteger(task.remaining) || task.remaining <= 0) throw new Error("剩余尝试次数无效。");
    task.resumedAt = performance.now();
    workspace.simulation.actions.stop();
    latestId = task.file.taskId;
    runInAction(() => { state.activeTaskId = task.file.taskId; });
    const firstPlanningStart = !hasPlannerStarted(task.file.progress);
    publish(task, { status: "running", planningStarted: true, message: "正在计算", estimatedProgress: 0, activeWorkerCount: 0,
      evaluatedProposals: task.file.checkpoint.evaluations, roundEvaluatedProposals: 0 });
    persist(task, firstPlanningStart);
    task.running = Promise.resolve().then(() => run(task));
  }

  async function save(task: PlannerTask): Promise<void> {
    if (state.activeTaskId !== null || task.running !== null || importing) throw new Error("请等待当前计算、保存或导入结束。");
    const result = task.file.checkpoint.result;
    if (result === null || result.blueprint.blueprintId === task.file.checkpoint.savedBlueprintId) throw new Error("当前没有可保存的新结果。");
    runInAction(() => { state.activeTaskId = task.file.taskId; });
    publish(task, { status: "saving", phase: "saving", message: "正在保存蓝图" });
    try {
      const { createBlueprintFolder, listBlueprintDirectory, saveBlueprintDocument } = await import("@/shared/storage/blueprint-storage");
      const directory = await listBlueprintDirectory();
      const folder = directory.folders.find(entry => entry.name === "自动规划") ?? await createBlueprintFolder({ name: "自动规划" });
      if (folder === null) throw new Error("无法创建自动规划文件夹。");
      const saved = await saveBlueprintDocument(result.blueprint, { parentFolderId: folder.folderId });
      if (saved === null) throw new Error("蓝图保存失败，请重试。");
      task.file.checkpoint.result = { ...result, folderId: folder.folderId };
      task.file.checkpoint.savedBlueprintId = result.blueprint.blueprintId;
      publish(task, { status: "completed", message: "蓝图已保存到用户蓝图/自动规划" });
    } catch (error) {
      publish(task, { status: "save-failed", message: errorMessage(error) });
      throw error;
    } finally { await settle(task); }
  }

  const recognitionRuntime = (file: ReturnType<typeof parseRecognitionTaskFile>): BlueprintRecognitionTask => ({
    file, abort: new AbortController(), resumedAt: null, running: null,
  });
  const inspectReport = async (input: import("@/domain/blueprint-planner").BlueprintPlannerBlueprintInput, signal?: AbortSignal) => {
    if (!workspace.simulation) throw new Error("仿真服务不可用。");
    input = excludeDisconnectedBlueprintPipes(workspace.registry, input).input;
    if (!input.blueprint.entityOrder.length) throw new Error("排除内部断连管道后没有可识别的设备。");
    return workspace.simulation.actions.runBlueprint({ blueprint: input.blueprint, activeActivityIds: input.activeActivityIds,
      engine: resolvePlannerVerificationEngine(workspace.registry, input.blueprint.baseId),
      scene: { externalEntities: [], externalSlotLinks: [], initialSlots: [], powerMode: "infinite" }, probes: [],
      warmupSeconds: 0, observationSeconds: 0.5, inventorySampleCount: 2, maxWallTimeMs: 30_000, collectAnalysis: true },
      AbortSignal.any([restorationAbort.signal, ...signal ? [signal] : []]));
  };
  async function runRecognition(task: BlueprintRecognitionTask, inspectOnly: boolean, signal?: AbortSignal): Promise<void> {
    assertReady();
    if (state.activeTaskId !== null || importing || task.running !== null) throw new Error("已有任务正在计算、保存或导入。");
    task.abort = new AbortController();
    const combined = AbortSignal.any([restorationAbort.signal, task.abort.signal, ...signal ? [signal] : []]);
    const id = task.file.taskId;
    task.resumedAt = performance.now(); latestId = id;
    runInAction(() => { state.activeTaskId = id; });
    publish(task, { status: "running", message: "正在检查蓝图边界。" });
    persist(task);
    const operation = async () => {
      try {
        combined.throwIfAborted();
        let request = task.file.request;
        const initial = await inspectReport(request.input, combined);
        combined.throwIfAborted();
        if (!initial.analysis || initial.status !== "completed") throw new Error(initial.diagnostics[0]?.message ?? "无法解析蓝图。");
        const detected = inspectBlueprintBoundaries(workspace.registry, request.input.blueprint, initial.analysis, request.input.activeActivityIds);
        if (request.detectedBoundaries !== null && JSON.stringify(detected) !== JSON.stringify(request.detectedBoundaries)) {
          throw new Error("原图的边界或固定物品与任务不一致，请重新创建识别任务。");
        }
        if (request.detectedBoundaries === null) {
          const configured = new Map(request.input.boundaries.map(boundary => [blueprintBoundaryKey(boundary), boundary]));
          if ([...configured.keys()].some(key => !detected.some(boundary => blueprintBoundaryKey(boundary) === key))) throw new Error("任务包含原图中不存在的边界。");
          request = { ...request, detectedBoundaries: detected,
            input: { ...request.input, boundaries: detected.map(boundary => boundary.itemId !== null ? boundary
              : { ...boundary, itemId: configured.get(blueprintBoundaryKey(boundary))?.itemId ?? null }) } };
          task.file = { ...task.file, request, checkpoint: { ...task.file.checkpoint, step: "inputs" } };
          parseRecognitionTaskFile(snapshot(task), workspace.registry);
          persist(task); await writes; combined.throwIfAborted(); notify();
        }
        if (inspectOnly) {
          publish(task, { status: "waiting", message: "边界检查完成，可以确认输入并识别蓝图。" });
          return;
        }
        const unknownInputs = request.input.boundaries.filter(boundary => boundary.direction === "input" && !boundary.itemId);
        if (unknownInputs.length) throw new Error(`请补全输入物品：${unknownInputs.map(boundary => boundary.entityId).join("、")}。`);
        if (!request.input.boundaries.length) throw new Error("蓝图没有可识别的外部边界。");
        const outputsResolved = task.file.checkpoint.step === "verification";
        if (!outputsResolved) task.file.checkpoint.step = "outputs";
        publish(task, { message: outputsResolved ? "正在恢复产率验证。" : "正在自动识别出口物品。" }); persist(task); await writes; combined.throwIfAborted();
        let boundaries = outputsResolved ? [...request.input.boundaries] : inspectBlueprintBoundaries(workspace.registry, request.input.blueprint, initial.analysis,
          request.input.activeActivityIds, request.input.boundaries);
        // 静态传播不足时先观察真实生产；最终产率仍由完整持续收货场景验证。
        if (boundaries.some(boundary => boundary.direction === "output" && !boundary.itemId)) {
          const discoveryInput = { ...request.input, boundaries };
          const discovery = withBlueprintConverterStartup(workspace.registry, discoveryInput, request.options, initial.analysis,
            blueprintRecognitionScene(workspace.registry, discoveryInput, request.input.blueprint, 30, true));
          const observed = await workspace.simulation!.actions.runBlueprint(discovery, combined);
          combined.throwIfAborted();
          if (observed.status !== "completed" || !observed.analysis) throw new Error("出口发现未完成，请继续识别。");
          boundaries = inspectBlueprintBoundaries(workspace.registry, request.input.blueprint, observed.analysis,
            request.input.activeActivityIds, boundaries);
        }
        const unresolved = boundaries.filter(boundary => !boundary.itemId);
        if (unresolved.length) throw new Error(`无法确定出口物品：${unresolved.map(boundary => {
          const entity = request.input.blueprint.entities[boundary.entityId]!;
          return `${entity.id} (${entity.position.x}, ${entity.position.y})`;
        }).join("、")}。请检查上游配方、供料或混带。`);
        request = { ...request, input: { ...request.input, boundaries } };
        task.file = { ...task.file, request, checkpoint: { ...task.file.checkpoint, step: "verification" } };
        publish(task, { message: "正在验证持续净产率。" }); persist(task); await writes; combined.throwIfAborted();
        const execution = withBlueprintConverterStartup(workspace.registry, request.input, request.options, initial.analysis,
          blueprintRecognitionScene(workspace.registry, structuredClone(request.input)));
        const report = await workspace.simulation!.actions.runBlueprint(execution, combined);
        combined.throwIfAborted();
        const identified = identifyBlueprintNetwork(workspace.registry, request.input, request.options, execution, report);
        // AI-REMOVED 2026-10-11:
        // Reason: 识别成功与首次规划前修改摆放规则必须共用基线和保底结果构建。
        // Trigger: 用户要求识别后摆放规则可编辑，首次开始规划时锁定。
        // Evidence: 原构建内嵌于识别流程，选项变化后种子指纹和保底规则会失效。
        // Replacement: 本文件 createBlueprintPlanningFile。
        // Risk: 规则改变后不合规保底结果被撤下，原图与产率报告保留。Human Review: Required
        // Original code:
        // assertPlannerCandidateBounds(workspace.registry, identified.candidate);
        // const file = createTaskFile(identified.request, id), baseline = { candidate: identified.candidate, report };
        // const requiresTankConstruction = request.options.converterStartup === "tank" && Boolean(execution.scene.scheduledSlots?.length);
        // const baselineNetwork = restorePlannerSeed(workspace.registry, identified.request, identified.candidate.seed!).network;
        // const boundary = new PlannerBoundary(workspace.registry, baselineNetwork, identified.candidate.metrics);
        // const invalidPorts = identified.request.options.warehousePortPlacement !== "any" && boundary.resolve(baselineNetwork.nodes.map(node => ({ ...node.entity.position, rotation: node.entity.rotation }))).violations > 0;
        // const best = requiresTankConstruction || invalidPorts ? null : structuredClone(baseline);
        // // 保底结果也作为独立交付副本；保存到自动规划不能改写原蓝图库记录。
        // // 订正 2026-10-09：借一次补料识别的携罐任务只有产率参考，先完成实体启动罐再进入最佳结果。
        // if (best) best.candidate.execution.blueprint.blueprintId = createUuid();
        // const planning = materialize({ ...file, checkpoint: { ...emptyPlannerCheckpoint(), blueprintBaseline: baseline, best,
        //   portfolio: new PlannerSearchPortfolio(identified.request, best?.candidate.seed).snapshot(),
        //   result: best ? { taskId: id, blueprint: best.candidate.execution.blueprint, folderId: null, metrics: identified.candidate.metrics, connections: [],
        //     measuredOutputs: identified.request.plan.targets, warmupSeconds: execution.warmupSeconds,
        //     observationSeconds: report.observationSeconds, elapsedMs: elapsed(task) } : null },
        //   progress: { ...file.progress, startedAt: task.file.progress.startedAt, elapsedMs: elapsed(task),
        //     message: withBlueprintDisconnectionWarning(workspace.registry, request.input, requiresTankConstruction
        //       ? "蓝图产率已识别，开始优化后将构建自启动供气。" : "蓝图识别完成，可以开始优化。"), bestArea: best ? identified.candidate.metrics.area : null,
        //     areaHistory: best ? [{ evaluatedProposals: 0, bestArea: identified.candidate.metrics.area }] : [] } });
        const planning = materialize(createBlueprintPlanningFile(identified.request, { candidate: identified.candidate, report },
          { progress: { ...task.file.progress, elapsedMs: elapsed(task) }, title: task.file.title }, task.file.checkpoint.randomSeed));
        await writes; combined.throwIfAborted();
        // 识别期间可编辑标题；阶段切换采纳最后一次元数据，避免异步验产覆盖改名。
        planning.file = { ...planning.file, title: task.file.title };
        pendingWrites.delete(task); recognitionTasks.delete(id); tasks.set(id, planning);
        persist(planning); await writes; notify();
      } catch (error) {
        publish(task, { status: combined.aborted ? "cancelled" : "failed", message: combined.aborted
          ? "识别已暂停，原图和已完成阶段已保留，可以继续识别。" : errorMessage(error) });
        throw error;
      } finally {
        if (recognitionTasks.has(id)) {
          publish(task, { estimatedProgress: null, activeWorkerCount: 0 });
          task.resumedAt = null; persist(task); await writes;
        }
        task.running = null;
        if (state.activeTaskId === id) runInAction(() => { state.activeTaskId = null; });
        notify();
      }
    };
    task.running = Promise.resolve().then(operation);
    return task.running;
  }

// AI-REMOVED 2026-10-09:
// Reason: 迁移只在页面启动执行，运行期通过刷新重建工作台。
// Trigger: 用户要求迁移仅做 JSON 转换，移除仿真验收与运行态恢复。
// Evidence: REQ-041 启动、输入采纳与任务恢复调用链。
// Replacement: reportStorageFailure
// Risk: 运行中接收旧数据将刷新页面，仿真保持停止。
// Human Review: Required
// Original code:
//   let taskLoadError: unknown = null;
  const loadStoredTasks = () => storage === null ? Promise.resolve() : storage.load().then(async files => {
    if (disposed) return;
    for (const record of await storage.loadQuarantined?.() ?? []) {
      if (disposed) return;
      let file = record.sourceValue as BlueprintPlannerTaskFile;
      if (typeof record.sourceValue === "string") {
        try { file = JSON.parse(record.sourceValue) as BlueprintPlannerTaskFile; }
        catch { /* 非法 JSON 原文仍可导出，不能因展示失败阻止其他任务加载。 */ }
      }
      retainBlocked(file, record.message, record.taskId);
      latestId = record.taskId;
    }
    for (const file of files) {
      try {
        if (file.request && isBlueprintRecognitionRequest(file.request)) {
          const task = recognitionRuntime(parseRecognitionTaskFile(file, workspace.registry));
          if (task.file.progress.status === "running") task.file = { ...task.file,
            progress: { ...task.file.progress, status: "waiting",
              message: withBlueprintDisconnectionWarning(workspace.registry, task.file.request.input, "识别任务已恢复，可以继续识别。") } };
          recognitionTasks.set(file.taskId, task); latestId = file.taskId;
          if (JSON.stringify(task.file) !== JSON.stringify(file)) persist(task);
          continue;
        }
// AI-REMOVED 2026-10-09:
// Reason: 迁移只在页面启动执行，运行期通过刷新重建工作台。
// Trigger: 用户要求迁移仅做 JSON 转换，移除仿真验收与运行态恢复。
// Evidence: REQ-041 启动、输入采纳与任务恢复调用链。
// Replacement: deferTask；用户操作时 restoreDeferred
// Risk: 运行中接收旧数据将刷新页面，仿真保持停止。
// Human Review: Required
// Original code:
//         const task = hasDataMigrationController() ? materialize(parsePlannerTaskFile(file, workspace.registry)) : await restore(file);
//         if (["running", "saving"].includes(task.file.progress.status)) task.file = { ...task.file,
//           progress: { ...task.file.progress, status: "waiting", message: "计算已恢复，可以继续。", estimatedProgress: null } };
//         tasks.set(file.taskId, task);
//         latestId = file.taskId;
//         if (file.algorithmVersion !== task.file.algorithmVersion) persist(task);
        deferTask(file);
        latestId = file.taskId;
      // AI-REMOVED 2026-09-30:
      // Reason: 任务不兼容不是数据库故障。Trigger: 旧算法任务触发全局红条。
      // Evidence: eda-task-restore 日志。Replacement: retainBlocked。
      // Risk: Low。Human Review: Required
      // Original code:
      // } catch (error) { reportStorageFailure("eda-task-restore", error); }
      } catch (error) { if (disposed) return; retainBlocked(file, error); latestId = file.taskId; }
    }
  }).catch(error => { reportStorageFailure("eda-task-load", error); }).finally(() => { loaded = true; notify(); });
  const ready = loadStoredTasks();

// AI-REMOVED 2026-10-09:
// Reason: 迁移只在页面启动执行，运行期通过刷新重建工作台。
// Trigger: 用户要求迁移仅做 JSON 转换，移除仿真验收与运行态恢复。
// Evidence: REQ-041 启动、输入采纳与任务恢复调用链。
// Replacement: 下方 importTaskFile：读取 JSON、独立编号和持久化，恢复延后
// Risk: 运行中接收旧数据将刷新页面，仿真保持停止。
// Human Review: Required
// Original code:
//   const importTaskFile = async (file: BlueprintPlannerTaskFile, duringMigration = false): Promise<string> => {
//         if (state.activeTaskId !== null || importing) throw new Error("已有任务正在计算、保存或导入。");
//         importing = true;
//         try {
//           await ready;
//           if (!duringMigration) assertReady();
//           const original = file;
//           let task: PlannerTask | BlueprintRecognitionTask;
//           try { file = migrateTaskBlueprintSchemas(original);
//             task = file?.request && isBlueprintRecognitionRequest(file.request)
//             ? recognitionRuntime(parseRecognitionTaskFile(file, workspace.registry)) : await restore(file); } catch (error) {
//             if (disposed) throw error;
//             if (!original || typeof original !== "object" || typeof original.taskId !== "string" || !original.taskId) throw error;
//             const id = createUuid();
//             const retained = { ...structuredClone(original), taskId: id };
//             // 独立导入的编号须同步内部引用，否则原文导出后仍会因编号不匹配而无法重试恢复。
//             if (retained.progress && typeof retained.progress === "object" && !Array.isArray(retained.progress)) {
//               retained.progress = { ...retained.progress, taskId: id };
//             }
//             const point = retained.checkpoint;
//             if (point && typeof point === "object" && "result" in point && point.result
//               && typeof point.result === "object" && !Array.isArray(point.result)) Object.assign(point.result, { taskId: id });
//             if (storage?.saveQuarantined) await storage.saveQuarantined({ taskId: id, sourceKey: id, sourceValue: retained,
//               message: errorMessage(error), migrationVersion: EDA_MIGRATION_VERSION });
//             else await storage?.save(retained);
//             retainBlocked(retained, error);
//             latestId = id;
//             notify();
//             return id;
//           }
//           // 导入始终创建独立任务，不能覆盖正在计算的同名任务或本机历史。
//           // AI-CORRECTION 2026-10-05：活动任务存在时禁止导入；导入提交前也禁止启动、续算和保存。
//           const id = createUuid();
//           if (!("portfolio" in task)) {
//             task.file = { ...task.file, taskId: id, progress: { ...task.file.progress, taskId: id, status: "waiting",
//               message: withBlueprintDisconnectionWarning(workspace.registry, task.file.request.input, "识别任务已导入，可以继续识别。"), estimatedProgress: null } };
//             await storage?.save(snapshot(task)); recognitionTasks.set(id, task); latestId = id; notify(); return id;
//           }
//           task.file = { ...task.file, taskId: id, progress: { ...task.file.progress, taskId: id, status: "waiting",
//             message: file.algorithmVersion === task.file.algorithmVersion ? "任务已导入，可以继续计算。" : task.file.progress.message, estimatedProgress: null } };
//           const result = task.file.checkpoint.result;
//           const blueprint = task.file.checkpoint.best?.candidate.execution.blueprint;
//           if (blueprint) {
//             const best = task.file.checkpoint.best!.candidate;
//             const previousTarget = candidateSearchTarget(best);
//             blueprint.blueprintId = createUuid();
//             const target = candidateSearchTarget(best);
//             // 导入创建独立身份，但对应当前最优的已完成搜索机会仍然有效。
//             for (const shard of task.file.checkpoint.parallel?.shards ?? []) {
//               if (shard.searchTarget === previousTarget) shard.searchTarget = target;
//             }
//           }
//           const pendingBlueprint = task.file.checkpoint.pendingCandidate?.execution.blueprint;
//           if (pendingBlueprint && pendingBlueprint !== blueprint) pendingBlueprint.blueprintId = createUuid();
//           if (result !== null) task.file.checkpoint.result = { ...result, taskId: id, folderId: null,
//             blueprint: { ...result.blueprint, blueprintId: blueprint!.blueprintId } };
//           task.file.checkpoint.savedBlueprintId = null;
//           await storage?.save(snapshot(task));
//           tasks.set(id, task);
//           latestId = id;
//           notify();
//           return id;
//         } finally { importing = false; }
//   };
//
//   const taskNeedsMigration = (file: BlueprintPlannerTaskFile): boolean => {
//     try {
//       return file.algorithmVersion !== (isBlueprintRecognitionRequest(file.request) ? BLUEPRINT_RECOGNITION_VERSION : PLANNER_ALGORITHM_VERSION)
//         || createStableJsonHash(file) !== createStableJsonHash(migrateTaskBlueprintSchemas(file));
//     } catch {
//       // 无法预检的输入交给 importTaskFile 保留原件；预检异常不能冻结已打开的仿真工作台。
//       return false;
//     }
//   };
  const importTaskFile = async (source: BlueprintPlannerTaskFile): Promise<string> => {
    await ready; assertReady();
    if (state.activeTaskId !== null || importing) throw new Error("已有任务正在计算、保存或导入。");
    if (!source || source.formatVersion !== 1 || !source.taskId) throw new Error("任务文件格式无效。");
    importing = true;
    try {
      const id = createUuid();
      const input = clonePlannerTask(source, workspace.registry);
// AI-REMOVED 2026-11-07:
// Reason: 将任务迁移统一到单一入口，消除启动后才修补状态的路径。
// Trigger: 用户要求版本检查、迁移结果立即落盘后才启动任务。
// Evidence: auto 种子在 initializeDimensions 重建后未通过输出规则校验。
// Replacement: src/blueprint-planner/task-migration.ts migrateTaskBlueprintSchemas
// Risk: Low；保留原始任务，迁移或保存失败禁止计算。
// Human Review: Required
// Original code:
//       Object.assign(input, { title: normalizePlannerTaskTitle(input.title) });
      let file: BlueprintPlannerTaskFile = { ...input, taskId: id,
        progress: { ...source.progress, taskId: id, status: "waiting" as const, activeWorkerCount: 0 } };
      const point = file.checkpoint as PlannerCheckpoint;
      // 2026-10-15：旧版计算字段保持不透明，导入不能先按当前分片或候选结构访问再等待重置。
      const currentAlgorithm = file.algorithmVersion === PLANNER_ALGORITHM_VERSION;
      // 无种子的旧草稿也在改名之前固定原身份；下载再导入不会把本机新 ID 混入随机流。
      if (currentAlgorithm && point && point.randomSeed === undefined) point.randomSeed = plannerRandomSeed(`${point.parallel?.originTaskId ?? source.taskId}/${PLANNER_ALGORITHM_VERSION}`);
      if (file.request && typeof file.request === "object" && isBlueprintRecognitionRequest(file.request)
        && point && point.randomSeed === undefined) point.randomSeed = plannerRandomSeed(`${source.taskId}/${file.algorithmVersion}`);
      if (point?.result) point.result = { ...point.result, taskId: id, folderId: null };
      if (point && "savedBlueprintId" in point) point.savedBlueprintId = null;
      const best = point?.best?.candidate;
      if (best) {
        const previousTarget = candidateSearchTarget(best);
        best.execution.blueprint.blueprintId = createUuid();
        const target = candidateSearchTarget(best);
        for (const shard of currentAlgorithm ? point.parallel?.shards ?? [] : []) if (shard.searchTarget === previousTarget) shard.searchTarget = target;
        if (point.result) point.result = { ...point.result, blueprint: { ...point.result.blueprint,
          blueprintId: best.execution.blueprint.blueprintId } };
      }
      if (currentAlgorithm && point?.pendingCandidate) point.pendingCandidate.execution.blueprint.blueprintId = createUuid();
      if (currentAlgorithm) for (const shard of point?.parallel?.shards ?? []) {
        if (shard.pendingCandidate) shard.pendingCandidate.execution.blueprint.blueprintId = createUuid();
      }
      let requiresMigration = false;
      try {
        requiresMigration = createStableJsonHash(file) !== createStableJsonHash(migrateTaskBlueprintSchemas(file));
      } catch (error) {
        if (storage?.saveQuarantined) await storage.saveQuarantined({ taskId: id, sourceKey: id, sourceValue: file,
          message: errorMessage(error), migrationVersion: EDA_MIGRATION_VERSION });
        else await storage?.save(file);
        retainBlocked(file, error); latestId = id; notify(); return id;
      }
      const saveInput = async () => { await storage?.save(file); };
      if (requiresMigration && hasDataMigrationController()) {
        await adoptIncomingDataAndReload([{ label: "计算任务", run: saveInput }]);
        return id;
      }
      if (requiresMigration) file = migrateTaskBlueprintSchemas(file);
      await saveInput();
      if (isBlueprintRecognitionRequest(file.request)) {
        recognitionTasks.set(id, recognitionRuntime(parseRecognitionTaskFile(file, workspace.registry)));
      } else deferTask(file, (currentAlgorithm ? (file.checkpoint as PlannerCheckpoint)?.parallel?.originTaskId : undefined) ?? source.taskId);
      latestId = id; notify();
      return id;
    } finally { importing = false; }
  };

  const host: BlueprintPlannerHost = {
// AI-REMOVED 2026-10-09:
// Reason: 迁移只在页面启动执行，运行期通过刷新重建工作台。
// Trigger: 用户要求迁移仅做 JSON 转换，移除仿真验收与运行态恢复。
// Evidence: REQ-041 启动、输入采纳与任务恢复调用链。
// Replacement: whenSettled；不再装配迁移生命周期
// Risk: 运行中接收旧数据将刷新页面，仿真保持停止。
// Human Review: Required
// Original code:
//     async pauseForMigration() {
//       await ready;
//       if (taskLoadError !== null) throw taskLoadError;
//       const active = [...tasks.values(), ...recognitionTasks.values()];
//       for (const task of active) task.abort.abort();
//       await Promise.all(active.map(task => task.running?.catch(error => {
//         if (!task.abort.signal.aborted) throw error;
//       })));
//       flushWrite?.();
//       await writes;
//       if (migrationWriteErrors.size > 0) throw migrationWriteErrors.values().next().value;
//     },
//     async reloadAfterMigration() {
//       tasks.clear(); recognitionTasks.clear(); blockedTasks.clear();
//       loaded = false;
//       await loadStoredTasks();
//       if (taskLoadError !== null) throw taskLoadError;
//       flushWrite?.();
//       await writes;
//       if (migrationWriteErrors.size > 0) throw migrationWriteErrors.values().next().value;
//     },
    async whenSettled() {
      await ready;
      await deferredOperation;
      await Promise.all([...tasks.values(), ...recognitionTasks.values()].map(task => task.running));
      flushWrite?.();
      await writes;
    },
    state,
    actions: {
// AI-REMOVED 2026-10-07:
// Reason: 识别在现有任务内执行，并自动推断出口、保留暂停或失败状态。
// Trigger: 用户要求识别任务可恢复、自动识别出口与预览联动。
// Evidence: 原实现只在识别成功后建任务，边界必须全部手动补齐。
// Replacement: src/blueprint-planner/blueprint-planner-host.ts runRecognition
// Risk: 已保存规划任务保留原有格式和验收；Human Review: Required
// Original code:
//       async inspectBlueprint(blueprint, activeActivityIds, signal) {
//         await ready; assertReady();
//         if (state.activeTaskId !== null || importing) throw new Error("已有任务正在计算、保存或导入。");
//         signal?.throwIfAborted();
//         try {
//           if (!workspace.simulation) throw new Error("仿真服务不可用。");
//           const report = await workspace.simulation.actions.runBlueprint({ blueprint, activeActivityIds,
//             engine: { kind: "dense-v2", ticksPerSecond: 2 },
//             scene: { externalEntities: [], externalSlotLinks: [], initialSlots: [], powerMode: "infinite" }, probes: [],
//             warmupSeconds: 0, observationSeconds: 0.5, inventorySampleCount: 2, maxWallTimeMs: 30_000, collectAnalysis: true },
//           AbortSignal.any([restorationAbort.signal, ...signal ? [signal] : []]));
//           if (!report.analysis) throw new Error(report.diagnostics[0]?.message ?? "无法解析蓝图。");
//           return inspectBlueprintBoundaries(workspace.registry, blueprint, report.analysis, activeActivityIds);
//         } finally { signal?.throwIfAborted(); }
//       },
//       async identifyBlueprint(input, inputOptions, signal) {
//         input = structuredClone(input); inputOptions = structuredClone(inputOptions);
//         const boundaries = await host.actions.inspectBlueprint(input.blueprint, input.activeActivityIds, signal);
//         if (boundaries.length !== input.boundaries.length || boundaries.some(boundary => {
//           const configured = input.boundaries.find(entry => blueprintBoundaryKey(entry) === blueprintBoundaryKey(boundary));
//           return !configured?.itemId || boundary.itemId !== null && boundary.itemId !== configured.itemId || configured.kind !== boundary.kind;
//         })) throw new Error("请补全所有边界物品，并保留蓝图中已有的物品配置。");
//         assertReady();
//         if (state.activeTaskId !== null || importing) throw new Error("已有任务正在计算、保存或导入。");
//         importing = true;
//         try {
//           if (!workspace.simulation) throw new Error("仿真服务不可用。");
//           const execution = blueprintRecognitionScene(workspace.registry, structuredClone(input));
//           const report = await workspace.simulation.actions.runBlueprint(execution,
//             AbortSignal.any([restorationAbort.signal, ...signal ? [signal] : []]));
//           const identified = identifyBlueprintNetwork(workspace.registry, input, inputOptions, execution, report);
//           assertPlannerCandidateBounds(workspace.registry, identified.candidate);
//           const file = createTaskFile(identified.request), id = file.taskId;
//           const baseline = { candidate: identified.candidate, report };
//           const best = structuredClone(baseline);
//           // 保底结果也作为独立交付副本；保存到自动规划不能改写原蓝图库记录。
//           best.candidate.execution.blueprint.blueprintId = createUuid();
//           const task = materialize({ ...file, checkpoint: { ...emptyPlannerCheckpoint(), blueprintBaseline: baseline, best,
//             portfolio: new PlannerSearchPortfolio(identified.request, identified.candidate.seed).snapshot(),
//             result: { taskId: id, blueprint: best.candidate.execution.blueprint, folderId: null, metrics: identified.candidate.metrics, connections: [],
//               measuredOutputs: identified.request.plan.targets, warmupSeconds: execution.warmupSeconds,
//               observationSeconds: report.observationSeconds, elapsedMs: report.elapsedMs } },
//             progress: { ...file.progress, message: "蓝图识别完成，可以开始优化。", bestArea: identified.candidate.metrics.area,
//               areaHistory: [{ evaluatedProposals: 0, bestArea: identified.candidate.metrics.area }] } });
//           tasks.set(id, task); latestId = id; persist(task); await writes; notify();
//           return id;
//         } finally { importing = false; }
//       },
      async inspectBlueprint(blueprint, activeActivityIds, signal) {
        await ready; assertReady();
        if (state.activeTaskId !== null || importing) throw new Error("已有任务正在计算、保存或导入。");
        const report = await inspectReport({ blueprint, boundaries: [], activeActivityIds }, signal);
        signal?.throwIfAborted();
        if (!report.analysis) throw new Error(report.diagnostics[0]?.message ?? "无法解析蓝图。");
        return inspectBlueprintBoundaries(workspace.registry, blueprint, report.analysis, activeActivityIds);
      },
      async createBlueprintTask(input, inputOptions) {
        await ready; assertReady();
        if (state.activeTaskId !== null || importing) throw new Error("已有任务正在计算、保存或导入。");
        const id = createUuid(), task = recognitionRuntime(createRecognitionTaskFile(workspace.registry, id, input,
          { ...inputOptions, blueprintOptimizations: inputOptions.blueprintOptimizations ?? { ...DEFAULT_BLUEPRINT_OPTIMIZATIONS } }));
        recognitionTasks.set(id, task); latestId = id; persist(task); await writes; notify();
        // 后台边界检查的异常已进入任务进度；任务编号不依赖检查成功。
        void runRecognition(task, true).catch(() => {});
        return id;
      },
      async prepareManualLayout(request, signal) {
        await ready; assertReady();
        return prepareManualLayout(workspace.registry, request, signal);
      },
      async createProductionTask(request) {
        await ready; assertReady();
        if (state.activeTaskId !== null || importing) throw new Error("请先暂停当前任务并等待结束。");
        if (request.blueprintSource) throw new Error("原蓝图请通过蓝图识别创建任务。");
        // 与导出草稿共用输入格式；配置阶段不运行搜索或可施工性验收。
        const file = createTaskFile(request);
        deferTask(file); latestId = file.taskId;
        persist(deferredTasks.get(file.taskId)!, true); notify(); await writes;
        return file.taskId;
      },
      async updateProductionTask(id, request) {
        await ready; assertReady();
        if (state.activeTaskId !== null || importing) throw new Error("请先暂停当前任务并等待结束。");
        const task = tasks.get(id) ?? deferredTasks.get(id);
        if (!task || isBlueprintRecognitionRequest(task.file.request) || task.file.request.blueprintSource || request.blueprintSource) {
          throw new Error("产线计算任务不存在。");
        }
        if (hasPlannerStarted(task.file.progress)) throw new Error("首次开始规划后不能修改产线输入。");
        const seed = (task.file.checkpoint as PlannerCheckpoint).randomSeed;
        if (request.options.randomSeed !== undefined && request.options.randomSeed !== task.file.request.options.randomSeed) {
          throw new Error("修改随机种子请复制任务。");
        }
        const file = createTaskFile(request, id, seed);
        if (JSON.stringify(file.request) === JSON.stringify(task.file.request)) return;
        const sameRequestKey = plannerRequestKey(file.request) === plannerRequestKey(task.file.request);
        let sameConstraints = sameRequestKey;
        if (!sameConstraints) {
          try {
            sameConstraints = plannerRequestKey(normalizePlannerProductionInput(workspace.registry, file.request))
              === plannerRequestKey(normalizePlannerProductionInput(workspace.registry, task.file.request));
          } catch {
            // 无法可靠比较的草稿沿用失效流程，不能假定旧成果兼容。
          }
        }
        if (sameConstraints) {
          // 计算预算与加速设置不改变布局约束，保留复制任务继承的成果和搜索输入。
          // AI-CORRECTION 2026-11-19：仅默认表示不同也保留成果，但不重写种子所绑定的原始约束。
          const nextRequest = sameRequestKey ? file.request : withPlannerExecutionOptions(task.file.request, file.request.options);
          if (JSON.stringify(nextRequest) === JSON.stringify(task.file.request)) return;
          task.file = { ...task.file, request: nextRequest };
          persist(task, true); notify(); await writes;
          return;
        }
        // 修改未启动输入时丢弃旧输入对应的派生结果，保留任务身份、标题与随机种子。
        const updated = { ...file, title: task.file.title, progress: { ...file.progress, startedAt: task.file.progress.startedAt } };
        pendingWrites.delete(task); immediateWrites.delete(task); tasks.delete(id);
        deferTask(updated);
        persist(deferredTasks.get(id)!, true); notify(); await writes;
      },
      async updateBlueprintBoundaries(id, boundaries) {
        assertReady();
        const task = recognitionTasks.get(id);
        if (!task) throw new Error("蓝图识别任务不存在。");
        if (state.activeTaskId !== null || importing || task.running) throw new Error("请先暂停当前任务并等待结束。");
        const request = task.file.request;
        if (!request.detectedBoundaries) throw new Error("请先完成边界检查。");
        validateRecognitionBoundaries(workspace.registry, request.input, boundaries);
        const fixed = new Map(request.detectedBoundaries.map(boundary => [blueprintBoundaryKey(boundary), boundary]));
        if (fixed.size !== boundaries.length || boundaries.some(boundary => {
          const original = fixed.get(blueprintBoundaryKey(boundary));
          return !original || original.kind !== boundary.kind || original.itemId !== null && original.itemId !== boundary.itemId;
        })) throw new Error("不能改变原图固定的边界或物品。");
        const inputs = boundaries.map(boundary => boundary.direction === "input" ? boundary
          : { ...boundary, itemId: fixed.get(blueprintBoundaryKey(boundary))!.itemId });
        task.file = { ...task.file, request: { ...request, input: { ...request.input, boundaries: structuredClone(inputs) } }, checkpoint: { ...task.file.checkpoint, step: "inputs" } };
        publish(task, { status: "waiting", message: "输入配置已保存，可以继续识别。" }); persist(task); await writes;
      },
      async updateBlueprintOptions(id, inputOptions) {
        await ready; assertReady();
        validateBlueprintPlannerDimensionOptions(inputOptions);
        if (state.activeTaskId !== null || importing) throw new Error("请先暂停当前任务并等待结束。");
        validatePlannerTaskOptions(inputOptions);
        if (!recognitionTasks.has(id)) {
          const task = await restoreDeferred(id);
          if (state.activeTaskId !== null || importing || task.running) throw new Error("请先暂停当前任务并等待结束。");
          const request = task.file.request;
          if (!request.blueprintSource) throw new Error("蓝图识别任务不存在。");
          if (hasPlannerStarted(task.file.progress)) throw new Error("首次开始规划后不能修改摆放规则。");
          const next = { ...request, options: { ...request.options,
            blueprintOptimizations: inputOptions.blueprintOptimizations,
            warehousePortPlacement: inputOptions.warehousePortPlacement, warehouseBus: inputOptions.warehouseBus,
            evaluationsPerRound: inputOptions.evaluationsPerRound, concurrency: inputOptions.concurrency, gpu: inputOptions.gpu } };
          if (plannerRequestKey(next) !== plannerRequestKey({ ...request, options: inputOptions })) {
            throw new Error("蓝图识别后不能修改供料、输出或启动条件，请从原蓝图新建识别任务。");
          }
          validateTaskRequest(workspace.registry, next);
          if (plannerRequestKey(next) !== plannerRequestKey(request)) {
            const baseline = task.file.checkpoint.blueprintBaseline!;
            const identified = identifyBlueprintNetwork(workspace.registry, request.blueprintSource, next.options,
              baseline.candidate.execution, baseline.report);
            const replacement = materialize(createBlueprintPlanningFile(identified.request,
              { candidate: identified.candidate, report: baseline.report }, task.file, task.file.checkpoint.randomSeed));
            pendingWrites.delete(task); tasks.set(id, replacement);
            persist(replacement); await writes; notify();
          } else {
            task.file = { ...task.file, request: structuredClone(next) };
            persist(task); await writes; notify();
          }
          return;
        }
        const task = recognitionTasks.get(id);
        if (!task) throw new Error("蓝图识别任务不存在。");
        if (state.activeTaskId !== null || importing || task.running) throw new Error("请先暂停当前任务并等待结束。");
        validatePlannerTaskOptions(inputOptions);
        const request = task.file.request;
        task.file = { ...task.file, request: { ...request, options: structuredClone(inputOptions) },
          checkpoint: { ...task.file.checkpoint, step: request.detectedBoundaries ? "inputs" : "inspection" } };
        publish(task, { status: "waiting", message: "摆放配置已保存，可以继续识别。" }); persist(task); await writes;
      },
      async identifyBlueprint(id, signal) {
        await ready; assertReady();
        const task = recognitionTasks.get(id);
        if (!task) throw new Error("蓝图识别任务不存在。");
        if (invalidBlueprintWarehouseSupplies(workspace.registry, task.file.request.input, task.file.request.options).length) {
          throw new Error("连续且占据一边要求所有固体入口使用仓库取货口。");
        }
        await runRecognition(task, false, signal);
      },
      start(request) {
        assertReady();
        if (request.blueprintSource) throw new Error("请先识别蓝图，再继续已建立基线的任务。");
        validateTaskRequest(workspace.registry, request);
        assertPlannerTaskCycles(workspace.registry, request.plan);
        if (state.activeTaskId !== null || importing) throw new Error("已有任务正在计算、保存或导入。");
        const id = createUuid();
        // AI-REMOVED 2026-10-04:
        // Reason: 启动与草稿导出共用任务文件封装，避免格式和初始计数分叉。
        // Trigger: 用户要求任务创建后无需成功启动即可下载。
        // Evidence: 原任务文件仅在 start 内构造；导入已支持空检查点。
        // Replacement: 本文件 createTaskFile。
        // Risk: Low。Human Review: Required
        // Original code:
        // const task = materialize({ formatVersion: 1, algorithmVersion: PLANNER_ALGORITHM_VERSION, taskId: id,
        //   request: structuredClone(request), checkpoint: emptyPlannerCheckpoint(), progress: { taskId: id, status: "waiting",
        //     phase: "preparing", startedAt: Date.now(), elapsedMs: 0, estimatedProgress: null, candidateCount: 0,
        //     evaluatedProposals: 0, roundEvaluatedProposals: 0,
        //     validatedCandidateCount: 0, bestArea: null, areaHistory: [], message: null } });
        const task = materialize(parsePlannerTaskFile(createTaskFile(request, id), workspace.registry));
        tasks.set(id, task);
        launch(task, request.options.evaluationsPerRound);
        return id;
      },
      continuePlanning(id, evaluations, concurrency, gpu) {
        assertReady();
        if (state.activeTaskId !== null || importing) throw new Error("已有任务正在计算、保存或导入。");
        if (deferredTasks.has(id)) {
          // 2026-10-29：未启动任务先检查原始方案；错误循环直接返回，不能等异步恢复后才失败。
          const request = deferredTasks.get(id)!.file.request;
          if (request && typeof request === "object" && !isBlueprintRecognitionRequest(request) && !request.blueprintSource) {
            let readable = false;
            try { validateTaskRequest(workspace.registry, request); readable = true; }
            catch {
              // 2026-10-29：原始历史可能损坏；复用既有异步恢复记录错误，不能让前置循环检查破坏原文保留流程。
            }
            if (readable) assertPlannerTaskCycles(workspace.registry, request.plan);
          }
          deferredOperation = restoreDeferred(id).then(task => launch(task, evaluations, concurrency, gpu)).catch(error => {
            const task = tasks.get(id);
            if (task) publish(task, { status: "failed", message: errorMessage(error) });
          }).finally(() => { deferredOperation = null; });
          return;
        }
        launch(requireTask(id), evaluations, concurrency, gpu);
      },
      cancel(id) {
        if (restoringTask?.id === id) { restoringTask.abort.abort(); return; }
        if (deferredTasks.has(id)) return;
        const task = recognitionTasks.get(id) ?? requireTask(id);
        if (task.file.progress.status === "running") task.abort.abort();
      },
      save: async id => save(await restoreDeferred(id)),
      retrySave: async id => save(await restoreDeferred(id)),
      async deleteTask(id) {
        assertReady();
        const task = blockedTasks.has(id) || deferredTasks.has(id) ? null : recognitionTasks.get(id) ?? requireTask(id);
        if (state.activeTaskId === id || task?.running != null) throw new Error("请先暂停任务并等待计算结束。");
        if (task && "portfolio" in task) {
          task.scheduler?.dispose();
          delete task.scheduler;
        }
        await writes;
        await storage?.delete(id);
        tasks.delete(id);
        recognitionTasks.delete(id);
        blockedTasks.delete(id);
        deferredTasks.delete(id);
        notify();
      },
// AI-REMOVED 2026-10-08:
// Reason: 收敛全局迁移入口，避免重复调度及旧缓存覆盖。
// Trigger: REQ-041 用户授权统一迁移。
// Evidence: 启动、导入和保存调用链审查。
// Replacement: importTaskFile 与 migrateIncomingData
// Risk: 需回归迁移失败与恢复。
// Human Review: Required
// Original code:
// // AI-REMOVED 2026-10-09:
// Reason: 迁移只在页面启动执行，运行期通过刷新重建工作台。
// Trigger: 用户要求迁移仅做 JSON 转换，移除仿真验收与运行态恢复。
// Evidence: REQ-041 启动、输入采纳与任务恢复调用链。
// Replacement: importTaskFile 延迟恢复
// Risk: 运行中接收旧数据将刷新页面，仿真保持停止。
// Human Review: Required
// Original code:
//       async importTask(file) {
// //         if (state.activeTaskId !== null || importing) throw new Error("已有任务正在计算、保存或导入。");
// //         importing = true;
// //         try {
// //           await ready;
// //           assertReady();
// //           let task: PlannerTask | BlueprintRecognitionTask;
// //           try { task = file?.request && isBlueprintRecognitionRequest(file.request)
// //             ? recognitionRuntime(parseRecognitionTaskFile(file, workspace.registry)) : await restore(file); } catch (error) {
// //             if (disposed) throw error;
// //             if (!file || typeof file !== "object" || typeof file.taskId !== "string" || !file.taskId) throw error;
// //             const id = createUuid();
// //             const retained = { ...structuredClone(file), taskId: id };
// //             // 独立导入的编号须同步内部引用，否则原文导出后仍会因编号不匹配而无法重试恢复。
// //             if (retained.progress && typeof retained.progress === "object" && !Array.isArray(retained.progress)) {
// //               retained.progress = { ...retained.progress, taskId: id };
// //             }
// //             const point = retained.checkpoint;
// //             if (point && typeof point === "object" && "result" in point && point.result
// //               && typeof point.result === "object" && !Array.isArray(point.result)) Object.assign(point.result, { taskId: id });
// //             await storage?.save(retained);
// //             retainBlocked(retained, error);
// //             latestId = id;
// //             notify();
// //             return id;
// //           }
// //           // 导入始终创建独立任务，不能覆盖正在计算的同名任务或本机历史。
// //           // AI-CORRECTION 2026-10-05：活动任务存在时禁止导入；导入提交前也禁止启动、续算和保存。
// //           const id = createUuid();
// //           if (!("portfolio" in task)) {
// //             task.file = { ...task.file, taskId: id, progress: { ...task.file.progress, taskId: id, status: "waiting",
// //               message: withBlueprintDisconnectionWarning(workspace.registry, task.file.request.input, "识别任务已导入，可以继续识别。"), estimatedProgress: null } };
// //             await storage?.save(snapshot(task)); recognitionTasks.set(id, task); latestId = id; notify(); return id;
// //           }
// //           task.file = { ...task.file, taskId: id, progress: { ...task.file.progress, taskId: id, status: "waiting",
// //             message: file.algorithmVersion === task.file.algorithmVersion ? "任务已导入，可以继续计算。" : task.file.progress.message, estimatedProgress: null } };
// //           const result = task.file.checkpoint.result;
// //           const blueprint = task.file.checkpoint.best?.candidate.execution.blueprint;
// //           if (blueprint) {
// //             const best = task.file.checkpoint.best!.candidate;
// //             const previousTarget = candidateSearchTarget(best);
// //             blueprint.blueprintId = createUuid();
// //             const target = candidateSearchTarget(best);
// //             // 导入创建独立身份，但对应当前最优的已完成搜索机会仍然有效。
// //             for (const shard of task.file.checkpoint.parallel?.shards ?? []) {
// //               if (shard.searchTarget === previousTarget) shard.searchTarget = target;
// //             }
// //           }
// //           const pendingBlueprint = task.file.checkpoint.pendingCandidate?.execution.blueprint;
// //           if (pendingBlueprint && pendingBlueprint !== blueprint) pendingBlueprint.blueprintId = createUuid();
// //           if (result !== null) task.file.checkpoint.result = { ...result, taskId: id, folderId: null,
// //             blueprint: { ...result.blueprint, blueprintId: blueprint!.blueprintId } };
// //           task.file.checkpoint.savedBlueprintId = null;
// //           await storage?.save(snapshot(task));
// //           tasks.set(id, task);
// //           latestId = id;
// //           notify();
// //           return id;
// //         } finally { importing = false; }
// //       },
//       async importTask(file) {
//         if (!hasDataMigrationController() || !taskNeedsMigration(file)) return await importTaskFile(file);
//         assertReady();
//         let id = "";
//         await migrateIncomingData([{ label: "计算任务", run: async () => { id = await importTaskFile(file, true); } }]);
//         return id;
//       },
      importTask: importTaskFile,
      async renameTask(id, value) {
        await ready; assertReady();
        if (importing || restoringTask?.id === id) throw new Error("正在导入或恢复任务，请稍后修改标题。");
        const task = tasks.get(id) ?? recognitionTasks.get(id) ?? deferredTasks.get(id);
        if (!task) throw new Error("任务不存在或原始记录不可修改。");
        const title = normalizePlannerTaskTitle(value);
        if (task.file.title === title) return;
        task.file = { ...task.file, title };
        persist(task, true); notify();
        await writes;
      },
      async duplicateTask(id) {
        await ready; assertReady();
        if (state.activeTaskId !== null || importing) throw new Error("请先暂停当前任务并等待结束。");
        const configuration = deferredTasks.get(id);
        const point = configuration?.file.checkpoint as PlannerCheckpoint | undefined;
        if (configuration && configuration.file.algorithmVersion === PLANNER_ALGORITHM_VERSION
          && !isBlueprintRecognitionRequest(configuration.file.request) && !configuration.file.request.blueprintSource) {
          const request = configuration.file.request, manual = request.manualLayout;
          const position = manual?.boundary?.position;
          if (manual?.enabled && position !== null && position !== undefined
            && manual.orientation === "free") {
            // AI-CORRECTION 2026-11-21：fixed/null现按南侧正常执行；只有free遗留定位属于需确认的旧输入。
            // 旧版曾静默停用这些定位值；只复制完整输入供重新确认，不认证或继承其旧成果。
            validateTaskRequest(workspace.registry, request, !hasPlannerStarted(configuration.file.progress));
            if (position.left !== null && position.right !== null
              && (!Number.isSafeInteger(position.right - position.left) || position.right <= position.left)) {
              throw new Error("固定双侧必须按左、右顺序形成正宽度。");
            }
            const taskId = createUuid(), generated = createTaskFile(request, taskId, createPlannerRandomSeed());
            const message = "已复制配置，请确认绝对定位设置后重新规划。";
            const file = { ...generated, title: configuration.file.title, progress: { ...generated.progress, message } };
            deferTask(file); latestId = taskId;
            const copied = deferredTasks.get(taskId)!;
            copied.progress = { ...copied.progress, message };
            persist(copied, true); notify(); await writes;
            return taskId;
          }
        }
        if (configuration && configuration.file.algorithmVersion === PLANNER_ALGORITHM_VERSION
          && !isBlueprintRecognitionRequest(configuration.file.request) && !configuration.file.request.blueprintSource
          && !hasPlannerStarted(configuration.file.progress) && point?.best === null && point.result === null) {
          const taskId = createUuid(), randomSeed = createPlannerRandomSeed(point.randomSeed);
          const file = { ...createTaskFile(configuration.file.request, taskId, randomSeed), title: configuration.file.title };
          deferTask(file); latestId = taskId;
          persist(deferredTasks.get(taskId)!, true); notify(); await writes;
          return taskId;
        }
        const source = recognitionTasks.get(id) ?? await restoreDeferred(id);
        assertReady();
        if (state.activeTaskId !== null || importing || source.running) throw new Error("请先暂停当前任务并等待结束。");
        importing = true;
        try {
          const taskId = createUuid(), randomSeed = createPlannerRandomSeed(source.file.checkpoint.randomSeed);
          if (!("portfolio" in source)) {
            const file = parseRecognitionTaskFile({ ...structuredClone(source.file), taskId,
              checkpoint: { ...source.file.checkpoint, randomSeed },
              progress: { ...source.file.progress, taskId, status: "waiting", startedAt: Date.now(), elapsedMs: 0,
                estimatedProgress: null, activeWorkerCount: 0, message: "任务已复制，可以继续识别。" } }, workspace.registry);
            await storage?.save(file); assertReady();
            recognitionTasks.set(taskId, recognitionRuntime(file));
          } else {
            const file = createTaskFile(source.file.request, taskId, randomSeed);
            const best = structuredClone(source.file.checkpoint.best);
            const baseline = structuredClone(source.file.checkpoint.blueprintBaseline);
            if (best) best.candidate.execution.blueprint.blueprintId = createUuid();
            const candidate = best?.candidate, report = best?.report;
            const copied = parsePlannerTaskFile({ ...file, title: source.file.title, checkpoint: { ...file.checkpoint, best, blueprintBaseline: baseline,
              portfolio: new PlannerSearchPortfolio(file.request, candidate?.seed).snapshot(),
              result: candidate && report ? { taskId, blueprint: candidate.execution.blueprint, folderId: null,
                manualTransform: candidate.manualTransform, metrics: candidate.metrics, connections: candidate.connections,
                measuredOutputs: report.probes.filter(probe => file.request.plan.targets.some(target => target.itemId === probe.id))
                  .map(probe => ({ itemId: probe.id, perMinute: plannerOutputPerMinute(file.request, report, probe.id) })),
                warmupSeconds: candidate.execution.warmupSeconds, observationSeconds: report.observationSeconds, elapsedMs: 0 } : null },
              progress: { ...file.progress, initialArea: candidate?.metrics.area, bestArea: candidate?.metrics.area ?? null,
                areaHistory: candidate ? [{ evaluatedProposals: 0, bestArea: candidate.metrics.area }] : [],
                message: candidate ? "已继承最小结果，可以开始新的探索。" : "任务已复制，可以开始规划。" } }, workspace.registry);
            await storage?.save(copied); assertReady();
            tasks.set(taskId, materialize(copied));
          }
          latestId = taskId; notify(); return taskId;
        } finally { importing = false; }
      },
    },
    queries: {
      getManualLayoutSpace: manualLayoutSpace,
      getManualPreparationKey: manualPreparationKey,
      getTaskTitle: id => {
        const title = (tasks.get(id) ?? recognitionTasks.get(id) ?? deferredTasks.get(id) ?? blockedTasks.get(id))?.file.title;
        return typeof title === "string" ? title : null;
      },
      listTasks: () => [...[...tasks.values(), ...recognitionTasks.values()].map(task => ({ ...task.file.progress, elapsedMs: elapsed(task) })),
        ...[...blockedTasks.values(), ...deferredTasks.values()].map(task => ({ ...task.progress }))].sort((a, b) => b.startedAt - a.startedAt),
      getTask: (id = state.activeTaskId ?? latestId) => {
        const task = id === undefined ? undefined : tasks.get(id) ?? recognitionTasks.get(id);
        return task ? { ...task.file.progress, elapsedMs: elapsed(task) }
          : id !== undefined && (blockedTasks.has(id) || deferredTasks.has(id))
            ? { ...(blockedTasks.get(id) ?? deferredTasks.get(id))!.progress } : null;
      },
      getRandomSeed: id => {
        const file = (tasks.get(id) ?? recognitionTasks.get(id) ?? deferredTasks.get(id))?.file;
        if (!file || file.algorithmVersion !== PLANNER_ALGORITHM_VERSION
          && !(file.request && typeof file.request === "object" && isBlueprintRecognitionRequest(file.request))) return null;
        const seed = (file.checkpoint as { randomSeed?: number } | undefined)?.randomSeed;
        return Number.isInteger(seed) && seed! > 0 && seed! <= 0xffffffff ? seed! : null;
      },
      getLastRequest: (id = state.activeTaskId ?? latestId) => {
        const task = id === undefined ? undefined : tasks.get(id) ?? recognitionTasks.get(id);
        return task ? structuredClone(task.file.request) : id !== undefined ? structuredClone(deferredTasks.get(id)?.file.request ?? null) : null;
      },
      // AI-REMOVED 2026-11-21: Reason: 未恢复的旧最佳成果不可当作固定南向结果展示。Trigger: 新布局坐标约定。
      // Replacement: 下方同源best/result验收后公开。Risk: 原图保持旧行为，旧生产原件可导出。Human Review: Required。
      // Original code:
      //       getResult: id => structuredClone(tasks.get(id)?.file.checkpoint.result
      //         ?? (deferredTasks.get(id)?.file.checkpoint as PlannerCheckpoint | undefined)?.result ?? null),
      getResult: id => {
        const task = tasks.get(id);
        if (task) return structuredClone(task.file.checkpoint.result);
        const file = deferredTasks.get(id)?.file;
        return file && canExposeDeferredResult(file) ? structuredClone((file.checkpoint as PlannerCheckpoint)?.result ?? null) : null;
      },
      exportTask: id => {
        assertReady();
        return blockedTasks.has(id) || deferredTasks.has(id)
          ? structuredClone((blockedTasks.get(id) ?? deferredTasks.get(id))!.file) : snapshot(recognitionTasks.get(id) ?? requireTask(id));
      },
      exportDraft: request => {
        assertReady();
        return createTaskFile(request);
      },
    },
    dispose() {
      disposed = true;
      if (notificationTimer !== null) { clearTimeout(notificationTimer); notificationTimer = null; }
      restorationAbort.abort();
      for (const task of [...tasks.values(), ...recognitionTasks.values()]) {
        task.abort.abort();
        if ("portfolio" in task) task.scheduler?.dispose();
        persist(task);
      }
      for (const current of new Set([worker, ...workers.values()])) current.dispose();
      if (workspace.blueprintPlanner === host) workspace.blueprintPlanner = null;
    },
  };
  workspace.blueprintPlanner = host;
  return host;
}

function errorMessage(error: unknown): string { return error instanceof Error ? error.message : String(error); }

// AI-REMOVED 2026-09-30:
// Reason: 单一内存任务替换为跨浏览器与无头客户端共用的持久化多任务状态机。
// Trigger: 用户授权任务历史、导出续算和独立预览。
// Evidence: 原 Host 仅持有一个 task，getResult 仅保存后返回。
// Replacement: 本文件 createBlueprintPlannerHost 与 task-checkpoint.ts。
// Risk: 检查点仅兼容明确声明的算法版本；中断时未完成搜索可能重做。
// Human Review: Required
// Original code:
// import { observable, runInAction } from "mobx";
// import type { WorkspaceContract } from "@/domain/document/workspace-contract";
// import type {
//   BlueprintPlannerContract, BlueprintPlannerProgress, BlueprintPlannerRequest, BlueprintPlannerResult,
// } from "@/domain/blueprint-planner";
// import { createUuid } from "@/domain/shared/uuid";
// import type { SimulationBlueprintRunReport } from "@/domain/simulation";
// import { createBlueprintFolder, listBlueprintDirectory, saveBlueprintDocument } from "@/shared/storage/blueprint-storage";
// import type { PlannerCandidate } from "./candidate";
// import { PlannerWorkerClient } from "./worker-client";
// import { PlannerCandidateError, PlanningBudgetExhausted } from "./model";
// import { meetsOperatingLimits, meetsProductionTargets } from "./verification";
// import { validatePlannerRequest } from "./production-network";
// import { PlannerSearchPortfolio } from "./search-portfolio";
//
// interface PlannerTask {
//   readonly id: string;
//   readonly request: BlueprintPlannerRequest;
//   readonly abort: AbortController;
//   readonly startedAt: number;
//   resumedAt: number | null;
//   spentMs: number;
//   progress: BlueprintPlannerProgress;
//   deadline: number;
//   budgetMs: number;
//   evaluationsPerRound: number;
//   attempt: number;
//   best: { candidate: PlannerCandidate; report: SimulationBlueprintRunReport } | null;
//   savedCandidate: PlannerCandidate | null;
//   result: BlueprintPlannerResult | null;
//   saving: Promise<void> | null;
//   pendingCandidate: PlannerCandidate | null;
//   readonly portfolio: PlannerSearchPortfolio;
// }
//
// // AI-REMOVED 2026-09-16:
// // Reason: 超时类型由 Worker 客户端与 Host 共用。
// // Trigger: 用户要求规划在 Worker 执行，并提供可重复的 Vitest 规划入口。
// // Evidence: 原 Host 直接调用 createPlannerCandidate；验证判定需要由生产与批量入口共用。
// // Replacement: ./model.ts
// // Risk: Low
// // Human Review: Required
// // Original code:
// // class PlanningBudgetExhausted extends Error {}
//
// export interface BlueprintPlannerHost extends BlueprintPlannerContract { dispose(): void; }
//
// export function createBlueprintPlannerHost(workspace: WorkspaceContract): BlueprintPlannerHost {
//   const state = observable<{ activeTaskId: string | null; revision: number }>({ activeTaskId: null, revision: 0 });
//   let task: PlannerTask | null = null;
//   let disposed = false;
//   const candidateWorker = new PlannerWorkerClient();
//   const elapsed = (current: PlannerTask) => current.spentMs + (current.resumedAt === null ? 0 : performance.now() - current.resumedAt);
//   const publish = (current: PlannerTask, patch: Partial<BlueprintPlannerProgress>) => {
//     if (patch.status !== undefined) {
//       const active = patch.status === "running" || patch.status === "saving";
//       if (!active && current.resumedAt !== null) { current.spentMs = elapsed(current); current.resumedAt = null; }
//       if (active && current.resumedAt === null) current.resumedAt = performance.now();
//     }
//     current.progress = { ...current.progress, ...patch, elapsedMs: elapsed(current) };
//     if (task === current) runInAction(() => { state.revision++; });
//   };
//   const finishActive = (current: PlannerTask) => {
//     if (task === current) runInAction(() => { state.activeTaskId = null; state.revision++; });
//   };
//   const checkBudget = (current: PlannerTask) => {
//     if (current.abort.signal.aborted || disposed) throw new DOMException("规划已取消", "AbortError");
//     if (performance.now() >= current.deadline) throw new PlanningBudgetExhausted();
//   };
//
//   async function save(current: PlannerTask): Promise<void> {
//     if (current.best === null || current.abort.signal.aborted) return;
//     publish(current, { status: "saving", phase: "saving", message: "正在保存蓝图", estimatedProgress: 0.99 });
//     try {
//       const directory = await listBlueprintDirectory();
//       const folder = directory.folders.find((entry) => entry.name === "自动规划") ?? await createBlueprintFolder({ name: "自动规划" });
//       if (folder === null) throw new Error("无法创建自动规划文件夹。");
//       const { candidate, report } = current.best;
//       const measuredOutputs = report.probes.filter(probe => current.request.plan.targets.some(target => target.itemId === probe.id))
//         .map((probe) => ({ itemId: probe.id, perMinute: probe.perMinute }));
//       const saved = await saveBlueprintDocument(candidate.execution.blueprint, { parentFolderId: folder.folderId });
//       if (saved === null) throw new Error("蓝图保存失败，请重试保存。");
//       current.result = {
//         taskId: current.id, blueprint: candidate.execution.blueprint, folderId: folder.folderId,
//         metrics: candidate.metrics, connections: candidate.connections, measuredOutputs,
//         warmupSeconds: candidate.execution.warmupSeconds, observationSeconds: report.observationSeconds,
//         elapsedMs: elapsed(current),
//       };
//       current.savedCandidate = candidate;
//       publish(current, { status: "completed", message: "规划完毕，蓝图已保存到用户蓝图/自动规划", estimatedProgress: 1 });
//     } catch (error) {
//       publish(current, { status: "save-failed", message: errorMessage(error), estimatedProgress: null });
//     } finally {
//       finishActive(current);
//     }
//   }
//
//   async function run(current: PlannerTask): Promise<void> {
//     let lastFailure = "尚未找到通过验证的布局";
//     try {
//       while (!current.abort.signal.aborted && !disposed) {
//         checkBudget(current);
//         const attempt = current.attempt++;
//         publish(current, { candidateCount: current.attempt, message: `正在搜索第 ${current.attempt} 个布局` });
//         try {
//           const search = current.portfolio.next(attempt);
//           const candidate = current.pendingCandidate ?? await candidateWorker.build(search.request, search.variant,
//             Math.max(1, current.deadline - performance.now()), current.evaluationsPerRound, current.abort.signal,
//             (phase, message) => publish(current, { phase, message, estimatedProgress: Math.min(0.95, 1 - Math.max(0, current.deadline - performance.now()) / current.budgetMs) }),
//             search.seed, search.continuationStep, search.maximumArea);
//           checkBudget(current);
//           const simulation = workspace.simulation;
//           if (simulation === null) throw new Error("仿真服务不可用。");
//           publish(current, { phase: "verification", message: "正在验证产量与循环运行" });
//           const report = await simulation.actions.runBlueprint({ ...candidate.execution, maxWallTimeMs: Math.max(1, current.deadline - performance.now()) }, current.abort.signal);
//           if (current.abort.signal.aborted) break;
//           if (!meetsProductionTargets(current.request, report) || !meetsOperatingLimits(candidate.supplyAudit, report)) {
//             current.pendingCandidate = report.status === "timeout" ? candidate : null;
//             lastFailure = report.diagnostics.find((entry) => entry.severity === "error")?.message
//               ?? (report.status === "timeout" ? "本轮验证达到时间预算" : "本轮布局的实际产量未达到目标");
//             continue;
//           }
//           current.pendingCandidate = null;
//           current.portfolio.remember(candidate.seed);
//           publish(current, { validatedCandidateCount: current.progress.validatedCandidateCount + 1, phase: "optimization", message: "已找到可用产线，正在比较更紧凑的布局" });
//           if (current.best === null || candidate.metrics.area < current.best.candidate.metrics.area
//             || (candidate.metrics.area === current.best.candidate.metrics.area
//               && (candidate.search.quality?.secondary ?? candidate.metrics.score)
//                 < (current.best.candidate.search.quality?.secondary ?? current.best.candidate.metrics.score))) {
//             current.best = { candidate, report };
//             publish(current, { bestArea: candidate.metrics.area });
//           }
//         } catch (error) {
//           if (!(error instanceof PlannerCandidateError) || current.abort.signal.aborted) throw error;
//           lastFailure = errorMessage(error);
//           publish(current, { message: lastFailure });
//         }
//         await new Promise<void>((resolve) => setTimeout(resolve, 0));
//       }
//     } catch (error) {
//       if (!(error instanceof PlanningBudgetExhausted) && !current.abort.signal.aborted) {
//         publish(current, { status: "failed", message: errorMessage(error), estimatedProgress: null });
//         finishActive(current);
//         return;
//       }
//     }
//     if (current.abort.signal.aborted || disposed) {
//       publish(current, { status: "cancelled", message: "规划已取消", estimatedProgress: null });
//       finishActive(current);
//     // AI-REMOVED 2026-09-22:
//     // Reason: 找到候选后自动保存会终止交互，用户无法在同一任务上手动追加无限轮计算。
//     // Trigger: 用户要求结果生成后手动保存，保存后按钮禁用，同时仍可继续规划下一轮。
//     // Evidence: 原分支直接调用 save(current)，save 成功后发布 completed；UI 只能显示“重新规划”。
//     // Replacement: 下方按“是否有未保存最佳候选”发布 waiting/completed，保存仅由 actions.save 触发。
//     // Risk: 结果现在必须由用户主动保存；关闭对话框不会自动落盘。
//     // Human Review: Required
//     //
//     // Original code:
//     // } else if (current.best !== null) {
//     //   current.saving = save(current);
//     //   await current.saving;
//     //   current.saving = null;
//     // } else {
//     //   publish(current, { status: "waiting", message: `本轮时间已用完；${lastFailure}。可以继续规划。`, estimatedProgress: null });
//     // }
//     } else if (current.best !== null && current.best.candidate !== current.savedCandidate) {
//       publish(current, { status: "waiting", message: "本轮规划完成；已找到新的最优结果，可以保存蓝图或继续规划。", estimatedProgress: null });
//       finishActive(current);
//     } else if (current.best !== null) {
//       publish(current, { status: "completed", message: "本轮规划完成；当前最优蓝图已保存，可以继续规划。", estimatedProgress: null });
//       finishActive(current);
//     } else {
//       publish(current, { status: "waiting", message: `本轮时间已用完；${lastFailure}。可以继续规划。`, estimatedProgress: null });
//       finishActive(current);
//     }
//   }
//
// AI-REMOVED 2026-10-08:
// Reason: 移动函数时误匹配归档文本而重复插入活动代码。
// Trigger: ESLint / TypeScript 语法错误。
// Evidence: 文件尾部归档中出现第二份 importTaskFile。
// Replacement: 上方唯一活动实现。
// Risk: Low
// Human Review: Required
// Original code:
// //   const importTaskFile = async (file: BlueprintPlannerTaskFile, duringMigration = false): Promise<string> => {
//         if (state.activeTaskId !== null || importing) throw new Error("已有任务正在计算、保存或导入。");
//         importing = true;
//         try {
//           await ready;
//           if (!duringMigration) assertReady();
//           file = migrateTaskBlueprintSchemas(file);
//           let task: PlannerTask | BlueprintRecognitionTask;
//           try { task = file?.request && isBlueprintRecognitionRequest(file.request)
//             ? recognitionRuntime(parseRecognitionTaskFile(file, workspace.registry)) : await restore(file); } catch (error) {
//             if (disposed) throw error;
//             if (!file || typeof file !== "object" || typeof file.taskId !== "string" || !file.taskId) throw error;
//             const id = createUuid();
//             const retained = { ...structuredClone(file), taskId: id };
//             // 独立导入的编号须同步内部引用，否则原文导出后仍会因编号不匹配而无法重试恢复。
//             if (retained.progress && typeof retained.progress === "object" && !Array.isArray(retained.progress)) {
//               retained.progress = { ...retained.progress, taskId: id };
//             }
//             const point = retained.checkpoint;
//             if (point && typeof point === "object" && "result" in point && point.result
//               && typeof point.result === "object" && !Array.isArray(point.result)) Object.assign(point.result, { taskId: id });
//             await storage?.save(retained);
//             retainBlocked(retained, error);
//             latestId = id;
//             notify();
//             return id;
//           }
//           // 导入始终创建独立任务，不能覆盖正在计算的同名任务或本机历史。
//           // AI-CORRECTION 2026-10-05：活动任务存在时禁止导入；导入提交前也禁止启动、续算和保存。
//           const id = createUuid();
//           if (!("portfolio" in task)) {
//             task.file = { ...task.file, taskId: id, progress: { ...task.file.progress, taskId: id, status: "waiting",
//               message: withBlueprintDisconnectionWarning(workspace.registry, task.file.request.input, "识别任务已导入，可以继续识别。"), estimatedProgress: null } };
//             await storage?.save(snapshot(task)); recognitionTasks.set(id, task); latestId = id; notify(); return id;
//           }
//           task.file = { ...task.file, taskId: id, progress: { ...task.file.progress, taskId: id, status: "waiting",
//             message: file.algorithmVersion === task.file.algorithmVersion ? "任务已导入，可以继续计算。" : task.file.progress.message, estimatedProgress: null } };
//           const result = task.file.checkpoint.result;
//           const blueprint = task.file.checkpoint.best?.candidate.execution.blueprint;
//           if (blueprint) {
//             const best = task.file.checkpoint.best!.candidate;
//             const previousTarget = candidateSearchTarget(best);
//             blueprint.blueprintId = createUuid();
//             const target = candidateSearchTarget(best);
//             // 导入创建独立身份，但对应当前最优的已完成搜索机会仍然有效。
//             for (const shard of task.file.checkpoint.parallel?.shards ?? []) {
//               if (shard.searchTarget === previousTarget) shard.searchTarget = target;
//             }
//           }
//           const pendingBlueprint = task.file.checkpoint.pendingCandidate?.execution.blueprint;
//           if (pendingBlueprint && pendingBlueprint !== blueprint) pendingBlueprint.blueprintId = createUuid();
//           if (result !== null) task.file.checkpoint.result = { ...result, taskId: id, folderId: null,
//             blueprint: { ...result.blueprint, blueprintId: blueprint!.blueprintId } };
//           task.file.checkpoint.savedBlueprintId = null;
//           await storage?.save(snapshot(task));
//           tasks.set(id, task);
//           latestId = id;
//           notify();
//           return id;
//         } finally { importing = false; }
//   };
//
//   const taskNeedsMigration = (file: BlueprintPlannerTaskFile): boolean =>
//     file.algorithmVersion !== (isBlueprintRecognitionRequest(file.request) ? BLUEPRINT_RECOGNITION_VERSION : PLANNER_ALGORITHM_VERSION)
//     || createStableJsonHash(file) !== createStableJsonHash(migrateTaskBlueprintSchemas(file));
//
//   const host: BlueprintPlannerHost = {
//   const host: BlueprintPlannerHost = {
//     state,
//     actions: {
//       start(request) {
//         if (disposed) throw new Error("规划器已关闭。");
//         if (state.activeTaskId !== null) throw new Error("已有规划任务，请先取消或等待完成。");
//         validatePlannerRequest(workspace.registry, request);
//         if (workspace.simulation === null) throw new Error("仿真服务不可用。");
//         const snapshot = structuredClone(request);
//         workspace.simulation.actions.stop();
//         const id = createUuid(), startedAt = Date.now();
//         const current: PlannerTask = {
//           id, request: snapshot, abort: new AbortController(), startedAt, resumedAt: performance.now(), spentMs: 0,
//           deadline: performance.now() + snapshot.options.budgetMs, budgetMs: snapshot.options.budgetMs,
//           evaluationsPerRound: snapshot.options.evaluationsPerRound,
//           attempt: 0, best: null, savedCandidate: null, result: null, saving: null, pendingCandidate: null,
//           portfolio: new PlannerSearchPortfolio(snapshot),
//           progress: { taskId: id, status: "running", phase: "preparing", startedAt, elapsedMs: 0, estimatedProgress: 0,
//             candidateCount: 0, validatedCandidateCount: 0, bestArea: null, message: null },
//         };
//         task = current;
//         runInAction(() => { state.activeTaskId = id; state.revision++; });
//         void run(current);
//         return id;
//       },
//       continuePlanning(taskId, additionalBudgetMs, evaluationsPerRound) {
//         if (task?.id !== taskId || !["waiting", "completed"].includes(task.progress.status)) throw new Error("任务当前不能继续。");
//         if (!Number.isFinite(additionalBudgetMs) || additionalBudgetMs <= 0) throw new Error("追加时间必须大于零。");
//         if (!Number.isSafeInteger(evaluationsPerRound) || evaluationsPerRound < 1_000
//           || evaluationsPerRound % 1_000 !== 0) throw new Error("每轮计算次数必须是大于零的 1000 整数倍。");
//         const current = task;
//         current.budgetMs = additionalBudgetMs;
//         current.evaluationsPerRound = evaluationsPerRound;
//         current.deadline = performance.now() + current.budgetMs;
//         runInAction(() => { state.activeTaskId = current.id; state.revision++; });
//         publish(current, { status: "running", message: "继续搜索布局", estimatedProgress: 0 });
//         void run(current);
//       },
//       async save(taskId) {
//         if (task?.id !== taskId || task.progress.status !== "waiting" || task.best === null
//           || task.best.candidate === task.savedCandidate) throw new Error("当前没有可保存的新结果。");
//         const current = task;
//         runInAction(() => { state.activeTaskId = current.id; state.revision++; });
//         current.saving ??= save(current);
//         try { await current.saving; } finally { current.saving = null; }
//       },
//       cancel(taskId) {
//         if (task?.id !== taskId || !["running", "waiting"].includes(task.progress.status)) return;
//         task.abort.abort();
//         publish(task, { status: "cancelled", message: "规划已取消", estimatedProgress: null });
//         finishActive(task);
//       },
//       async retrySave(taskId) {
//         if (task?.id !== taskId || task.progress.status !== "save-failed") throw new Error("任务当前不能重试保存。");
//         const current = task;
//         runInAction(() => { state.activeTaskId = current.id; state.revision++; });
//         current.saving ??= save(current);
//         try { await current.saving; } finally { current.saving = null; }
//       },
//     },
//     queries: {
//       getTask: () => task === null ? null : { ...task.progress, elapsedMs: elapsed(task) },
//       getLastRequest: () => task === null ? null : structuredClone(task.request),
//       getResult: (taskId) => task?.id === taskId && task.result !== null ? structuredClone(task.result) : null,
//     },
//     dispose() {
//       disposed = true;
//       candidateWorker.dispose();
//       task?.abort.abort();
//       if (workspace.blueprintPlanner === host) workspace.blueprintPlanner = null;
//     },
//   };
//   workspace.blueprintPlanner = host;
//   return host;
// }
//
// // AI-REMOVED 2026-09-16:
// // Reason: 生产任务与批量测试必须使用同一可用性门槛。
// // Trigger: 用户要求规划在 Worker 执行，并提供可重复的 Vitest 规划入口。
// // Evidence: 原 Host 直接调用 createPlannerCandidate；验证判定需要由生产与批量入口共用。
// // Replacement: ./verification.ts
// // Risk: Low
// // Human Review: Required
// // Original code:
// // function meetsProductionTargets(request: BlueprintPlannerRequest, report: SimulationBlueprintRunReport): boolean {
// //   if (report.status !== "completed" || report.observationSeconds <= 0
// //     || report.diagnostics.some((entry) => entry.severity === "error")
// //     || report.deviceStatuses.some((entry) => entry.status === "not-in-power-net" || entry.status === "no-power")) return false;
// //   return request.plan.targets.every((target) => (report.probes.find((probe) => probe.id === target.itemId)?.perMinute ?? 0) + 1e-6 >= target.perMinute * 0.98);
// // }
//
// function errorMessage(error: unknown): string { return error instanceof Error ? error.message : String(error); }

// AI-REMOVED 2026-10-26:
// Reason: 用户要求恢复 beta1/2 搜索内核，撤回其后搜索实现；保留业务正确性修复与公开任务接口。
// Trigger: 多版本对照后用户明确要求回退算法并使用 2S 渐增至 3S 初始面积。
// Evidence: .temp/eda/all-items/comparisons/default-area-20261026T015057315Z.json；回退前 SHA256 435e705b21ca97adebf7e4d35cc5f4c848ce4768f5fc475b67087aabec2e2542。
// Replacement: src/blueprint-planner/blueprint-planner-host.ts 上方 beta1/2 活动实现
// Risk: 搜索策略、检查点及后续局部修复能力变化；原始未提交内容完整保留。
// Human Review: Required
// Original code (src/blueprint-planner/blueprint-planner-host.ts):
// // AI-REMOVED 2026-10-09:
// // Reason: 迁移只在页面启动执行，运行期通过刷新重建工作台。
// // Trigger: 用户要求迁移仅做 JSON 转换，移除仿真验收与运行态恢复。
// // Evidence: REQ-041 启动、输入采纳与任务恢复调用链。
// // Replacement: 启动迁移不再比较算法版本
// // Risk: 运行中接收旧数据将刷新页面，仿真保持停止。
// // Human Review: Required
// // Original code:
// // import { BLUEPRINT_RECOGNITION_VERSION } from "./blueprint-recognition-task";
// import { adoptIncomingDataAndReload } from "@/shared/data-migration";
// import { migrateTaskBlueprintSchemas } from "./task-blueprint-migration";
// import { clonePlannerTask } from "./task-memory";
// import { EDA_MIGRATION_VERSION } from "./data-migration";
// import { createStableJsonHash } from "@/shared/storage/hash-utils";
// import { DEFAULT_BLUEPRINT_OPTIMIZATIONS, hasPlannerStarted, isBlueprintRecognitionRequest } from "@/shared/planner-task";
// import { createRecognitionTaskFile, parseRecognitionTaskFile, validateRecognitionBoundaries,
//   type BlueprintRecognitionTask } from "./blueprint-recognition-task";
// import { invalidBlueprintWarehouseSupplies } from "@/shared/planner-item-policy";
// import { warehouseMaximumRequest, warehousePortProfile, warehouseCountRequest } from "./warehouse-port-schedule";
// import { PlannerBoundary } from "./boundary";
// import { plannerOutputModeKey } from "./output-policy";
// import { observable, runInAction } from "mobx";
// import type { WorkspaceContract } from "@/domain/document/workspace-contract";
// import type { BlueprintPlannerContract, BlueprintPlannerProgress, BlueprintPlannerRequest, BlueprintPlannerTaskFile } from "@/domain/blueprint-planner";
// import { createUuid } from "@/domain/shared/uuid";
//     // AI-REMOVED 2026-09-30: 浏览器蓝图库只在保存时加载，避免无头入口依赖浏览器环境。
//     // Trigger: Node 客户端启动。Evidence: 同步存储依赖 import.meta.env。
//     // Replacement: save 内动态 import。Risk: Low。Human Review: Required
//     // Original code:
//     // import { createBlueprintFolder, listBlueprintDirectory, saveBlueprintDocument } from "@/shared/storage/blueprint-storage";
// import { edaTaskStorage } from "@/shared/storage/eda-task-storage";
// import { assertDataMigrationIdle, hasDataMigrationController } from "@/shared/data-migration";
// import { reportStorageFailure } from "@/shared/storage/storage-failure";
// import { PlannerWorkerClient } from "./worker-client";
// import type { PlannerCandidate } from "./candidate";
// import { PlannerCandidateError, PlanningBudgetExhausted } from "./model";
// import { createPlannerFailureSummary, recordPlannerSearch, recordPlannerVerification,
//   type PlannerFailureReason, type PlannerSearchOutcome, type PlannerVerificationOutcome } from "./failure-summary";
// import type { PlannerSearchStatistics } from "./search-types";
// import { comparePlannerRanks } from "./quality";
// import { assertPlannerWarehousePorts, assertPlannerCandidateBounds, meetsOperatingLimits, meetsProductionTargets, plannerOutputPerMinute } from "./verification";
// import { PlannerPartialPortfolio, PlannerSearchPortfolio } from "./search-portfolio";
// import { PlannerRandom, plannerRandomSeed, createPlannerRandomSeed } from "./search-random";
// import { nextPlannerStrategy } from "./strategy-schedule";
// import { breadthOutlineKey, fixedOutlineMinimum, plannerDeviceArea, PLANNER_MAX_SIDE } from "./search-outline";
// import { partitionPlannerDimensions, PLANNER_SHARD_COUNT, PLANNER_DIMENSION_ATTEMPTS } from "./dimension-schedule";
// import { initialPlannerArea, plannerAttemptBudget, plannerRepeatedQuota, PLANNER_REPEATED_SEARCH_FRACTION } from "./search-policy";
// import { repeatedPlannerRequest, extractRepeatedPlannerSeed } from "./repeated-plan";
// import { prepareProductionDevices } from "./production-preparation";
// import { PlannerPlacement } from "./placement";
// import { resolveSearchProfile } from "./search-profile";
// import { resolvePlannerAttempt } from "./search-portfolio";
// import { createProductionNetwork } from "./production-network";
// import { emptyPlannerCheckpoint, parsePlannerTaskFile, restorePlannerTaskFile, PLANNER_ALGORITHM_VERSION, validatePlannerTaskOptions, validateTaskRequest, type PlannerCheckpoint, type PlannerParallelCheckpoint, type PlannerShardCheckpoint } from "./task-checkpoint";
// import { plannerRequestKey, restorePlannerSeed } from "./search-seed";
// import { inspectBlueprintBoundaries, blueprintBoundaryKey, assertBlueprintRecognition, assertBlueprintSteadyState } from "./blueprint-analysis";
// import { blueprintRecognitionScene } from "./blueprint-scene";
// import { identifyBlueprintNetwork } from "./blueprint-network";
// import { assertBlueprintPreserved } from "./blueprint-constraints";
// import { withBlueprintConverterStartup } from "./blueprint-startup";
// import { excludeDisconnectedBlueprintPipes, withBlueprintDisconnectionWarning } from "./blueprint-disconnections";
// import { PlannerGpuLayoutPool } from "./gpu-layout-pool";
// import { browserPlannerResources, observePlannerPressure, plannerConcurrencyLimit, PlannerAutomaticConcurrency, PlannerConcurrencyMemory,
//   type PlannerResourceHints, type PlannerConcurrencySample } from "./automatic-concurrency";
//
// interface PlannerTask {
//   file: BlueprintPlannerTaskFile & { request: BlueprintPlannerRequest; checkpoint: PlannerCheckpoint };
//   originTaskId: string;
//   portfolio: PlannerSearchPortfolio;
//   portfolios: Map<number, PlannerSearchPortfolio>;
//   partialPortfolio?: PlannerPartialPortfolio;
//   liveEvaluations: Map<number, number>;
//   activeShards: Set<number>;
// // AI-REMOVED 2026-10-10:
// // Reason: 唯一尺寸归属与分片租约已经保证互斥，无需临时尺寸占用表。
// // Trigger: 用户要求固定尺寸唯一归属 32 分片、跨领取轮转和验收后统一切换。
// // Evidence: 旧调度每次临时选尺寸，旧任务回写可能覆盖新游标。
// // Replacement: 本文件新尺寸调度
// // Risk: 调度顺序与历史任务恢复语义变化；由分片及 Host 回归覆盖。
// // Human Review: Required
// // Original code:
// //   activeShapes: Set<string>;
//
//   abort: AbortController;
//   resumedAt: number | null;
//   roundStartedEvaluations: number;
//   remaining: number;
//   running: Promise<void> | null;
// }
//
// export interface BlueprintPlannerHost extends BlueprintPlannerContract {
//   dispose(): void;
// // AI-REMOVED 2026-10-09:
// // Reason: 迁移只在页面启动执行，运行期通过刷新重建工作台。
// // Trigger: 用户要求迁移仅做 JSON 转换，移除仿真验收与运行态恢复。
// // Evidence: REQ-041 启动、输入采纳与任务恢复调用链。
// // Replacement: whenSettled；运行期迁移已删除
// // Risk: 运行中接收旧数据将刷新页面，仿真保持停止。
// // Human Review: Required
// // Original code:
// //   pauseForMigration(): Promise<void>;
// //   reloadAfterMigration(): Promise<void>;
//   whenSettled(): Promise<void>;
// }
//
// /** 浏览器与无头客户端只替换 IO，任务状态机、检查点与验收共用。 */
// export interface PlannerHostOptions {
//   readonly resourceHints?: PlannerResourceHints;
//   readonly worker?: Pick<PlannerWorkerClient, "build" | "dispose">;
//   readonly workerFactory?: () => Pick<PlannerWorkerClient, "build" | "dispose">;
//   /** 内部对照入口；不新增产品设置。默认自动并发下增加一个硬件 GPU 通道。 */
//   // 订正 2026-10-07：产品已拆分 gpu 选项；此内部入口仅可禁用 GPU，不再依赖 CPU 自动并发。
//   readonly gpuLayout?: boolean;
//   readonly gpuWorkerFactory?: () => Pick<PlannerWorkerClient, "build" | "dispose" | "gpuAvailable">;
//   readonly storage?: (Pick<typeof edaTaskStorage, "load" | "save" | "delete">
//     & Partial<Pick<typeof edaTaskStorage, "loadQuarantined" | "saveQuarantined">>) | null;
//   readonly roundLimit?: () => number;
//   readonly shardSelection?: { readonly count: number; readonly start: number; readonly end: number };
// }
//
// export function createBlueprintPlannerHost(workspace: WorkspaceContract, options: PlannerHostOptions = {}): BlueprintPlannerHost {
//   const rank = (candidate: PlannerCandidate) => ({ ...candidate.search.quality, area: candidate.metrics.area,
//     outputStashCount: candidate.search.quality?.outputStashCount,
//     secondary: candidate.search.quality?.secondary ?? candidate.metrics.score });
//   const candidateSearchTarget = (candidate: PlannerCandidate) => JSON.stringify({
//     blueprintId: candidate.execution.blueprint.blueprintId, ...rank(candidate) });
//   const state = observable<{ activeTaskId: string | null; revision: number }>({ activeTaskId: null, revision: 0 });
// // AI-REMOVED 2026-10-09:
// // Reason: 迁移只在页面启动执行，运行期通过刷新重建工作台。
// // Trigger: 用户要求迁移仅做 JSON 转换，移除仿真验收与运行态恢复。
// // Evidence: REQ-041 启动、输入采纳与任务恢复调用链。
// // Replacement: reportStorageFailure；存储失败不再反馈全局迁移
// // Risk: 运行中接收旧数据将刷新页面，仿真保持停止。
// // Human Review: Required
// // Original code:
// //   const migrationWriteErrors = new Map<string, unknown>();
//   const tasks = new Map<string, PlannerTask>();
//   // 识别使用阶段检查点，不实例化尚未存在的搜索计划或种子池。
//   const recognitionTasks = new Map<string, BlueprintRecognitionTask>();
//   // 无法恢复的记录独立保留原文，禁止生命周期自动保存覆盖它们。
//   const blockedTasks = new Map<string, { file: BlueprintPlannerTaskFile; progress: BlueprintPlannerProgress }>();
//   const deferredTasks = new Map<string, { file: BlueprintPlannerTaskFile; progress: BlueprintPlannerProgress; originTaskId: string }>();
//   let deferredOperation: Promise<void> | null = null;
//   let restoringTask: { id: string; abort: AbortController } | null = null;
//   const retainedProgress = (file: BlueprintPlannerTaskFile, error: unknown, taskId = file?.taskId): BlueprintPlannerProgress => {
//     const id = taskId;
//     const count = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0 ? Number(value) : 0;
//     const evaluatedProposals = count(file?.progress?.evaluatedProposals);
//     const history = file?.progress?.areaHistory;
//     const schedule = file?.algorithmVersion === PLANNER_ALGORITHM_VERSION
//       ? (file.checkpoint as PlannerCheckpoint | undefined)?.parallel?.dimensionSchedule : undefined;
//     const initialArea = file?.progress?.initialArea ?? (schedule?.generation === 0 ? schedule.targetArea : undefined);
//     return { ...file?.progress, taskId: id, status: "failed", phase: "preparing",
//       startedAt: Number.isFinite(file?.progress?.startedAt) ? file.progress.startedAt : 0,
//       elapsedMs: Number.isFinite(file?.progress?.elapsedMs) && file.progress.elapsedMs >= 0 ? file.progress.elapsedMs : 0,
//       estimatedProgress: null, candidateCount: count(file?.progress?.candidateCount), evaluatedProposals,
//       roundEvaluatedProposals: count(file?.progress?.roundEvaluatedProposals),
//       validatedCandidateCount: count(file?.progress?.validatedCandidateCount), activeWorkerCount: 0, bestArea: null,
//       initialArea: Number.isSafeInteger(initialArea) && initialArea! > 0 ? initialArea : undefined,
//       // 原文可包含损坏字段；展示历史必须能被图表安全读取，导出仍保留完整原文。
//       areaHistory: Array.isArray(history) && history.every(point => point && Number.isSafeInteger(point.evaluatedProposals)
//         && point.evaluatedProposals >= 0 && point.evaluatedProposals <= evaluatedProposals
//         && Number.isSafeInteger(point.bestArea) && point.bestArea > 0) ? structuredClone(history) : [],
//       message: `任务无法继续，原始记录已保留，可导出或删除。${errorMessage(error)}` };
//   };
//   const retainBlocked = (file: BlueprintPlannerTaskFile, error: unknown, taskId = file?.taskId) => {
//     blockedTasks.set(taskId, { file: structuredClone(file), progress: retainedProgress(file, error, taskId) });
//   };
//   const deferTask = (file: BlueprintPlannerTaskFile, originTaskId = (file.algorithmVersion === PLANNER_ALGORITHM_VERSION
//     ? (file.checkpoint as PlannerCheckpoint)?.parallel?.originTaskId : undefined) ?? file.taskId) => {
//     deferredTasks.set(file.taskId, { file: structuredClone(file), originTaskId, progress: { ...retainedProgress(file, ""),
//       status: "waiting", planningStarted: hasPlannerStarted(file.progress), bestArea: file.progress?.bestArea ?? null,
//       message: "任务已读取，继续计算时恢复。" } });
//   };
//   const concurrencyMemory = new PlannerConcurrencyMemory();
//   let gpuPool: PlannerGpuLayoutPool | null = null;
//   const worker = options.worker ?? new PlannerWorkerClient(false, () => gpuPool);
//   const workers = new Map<number, Pick<PlannerWorkerClient, "build" | "dispose">>();
//   const workerFor = (index: number) => {
//     const existing = workers.get(index);
//     if (existing) return existing;
//     // 2026-10-07：普通通道全部保留 CPU；GPU 通道独立领取同一队列的分片。
//     // AI-CORRECTION 2026-10-14：普通通道也可把已有数值批次交给共享 GPU；完整规则与布线仍由本通道执行。
//     const created = index === 0 ? worker : options.workerFactory?.() ?? new PlannerWorkerClient(false, () => gpuPool);
//     workers.set(index, created);
//     return created;
//   };
//   const storage = options.storage === undefined ? edaTaskStorage : options.storage;
//   let disposed = false, loaded = storage === null;
//   const restorationAbort = new AbortController();
//   let latestId: string | undefined;
//   let writes: Promise<void> = Promise.resolve();
//   const pendingWrites = new Set<PlannerTask | BlueprintRecognitionTask>();
//   const immediateWrites = new Set<PlannerTask | BlueprintRecognitionTask>();
//   let writing = false;
//   let lastWriteAt = -Infinity;
//   let flushWrite: (() => void) | null = null;
//   let notificationTimer: ReturnType<typeof setTimeout> | null = null;
//   let lastNotificationAt = -Infinity;
//   // 导入包含异步持久化；从准入到提交占用入口，避免导入期间启动计算。
//   let importing = false;
//   const notify = (immediate = true) => {
//     if (disposed) return;
//     if (!immediate && performance.now() - lastNotificationAt < 250) {
//       notificationTimer ??= setTimeout(() => { notificationTimer = null; notify(); },
//         Math.max(0, 250 - (performance.now() - lastNotificationAt)));
//       return;
//     }
//     if (notificationTimer !== null) { clearTimeout(notificationTimer); notificationTimer = null; }
//     lastNotificationAt = performance.now();
//     runInAction(() => { state.revision++; });
//   };
//   const elapsed = (task: PlannerTask | BlueprintRecognitionTask) => task.file.progress.elapsedMs + (task.resumedAt === null ? 0 : performance.now() - task.resumedAt);
//   // 只保存已完成的搜索阶段；运行中的计数没有可恢复的退火状态，刷新后必须从安全边界重做。
// // AI-REMOVED 2026-10-07:
// // Reason: 持久化队列同时保存识别阶段和搜索检查点。
// // Trigger: 用户要求识别任务可恢复、自动识别出口与预览联动。
// // Evidence: 原实现只在识别成功后建任务，边界必须全部手动补齐。
// // Replacement: src/blueprint-planner/blueprint-planner-host.ts snapshot
// // Risk: 已保存规划任务保留原有格式和验收；Human Review: Required
// // Original code:
// //   const snapshot = (task: PlannerTask): BlueprintPlannerTaskFile => structuredClone({ ...task.file,
// //     progress: { ...task.file.progress, elapsedMs: elapsed(task), evaluatedProposals: task.file.checkpoint.evaluations,
// //       candidateCount: task.file.checkpoint.attempt,
// //       roundEvaluatedProposals: Math.max(0, task.file.checkpoint.evaluations - task.roundStartedEvaluations), activeWorkerCount: 0 },
// //     checkpoint: { ...task.file.checkpoint, portfolio: task.portfolio.snapshot() } });
//   const snapshot = (task: PlannerTask | BlueprintRecognitionTask): BlueprintPlannerTaskFile => {
//     if (!("portfolio" in task)) return structuredClone({ ...task.file,
//       progress: { ...task.file.progress, elapsedMs: elapsed(task), activeWorkerCount: 0 } });
//     return structuredClone({ ...task.file,
//       progress: { ...task.file.progress, elapsedMs: elapsed(task), evaluatedProposals: task.file.checkpoint.evaluations,
//         candidateCount: task.file.checkpoint.attempt,
//         roundEvaluatedProposals: Math.max(0, task.file.checkpoint.evaluations - task.roundStartedEvaluations), activeWorkerCount: 0 },
//       checkpoint: { ...task.file.checkpoint, portfolio: task.portfolio.snapshot() } });
//   };
//   const persist = (task: PlannerTask | BlueprintRecognitionTask, immediate = false) => {
//     if (storage === null) return;
//     // AI-REMOVED 2026-10-03:
//     // Reason: 写入较慢时，Promise 链会无限保留每个批次的完整 32 分片快照。
//     // Trigger: 用户报告 12 和 8 并发快速 OOM。
//     // Evidence: checkpoint-memory.test.ts 阻塞首次写入后，32 个真实 Worker 批次仍逐次深拷贝任务。
//     // Replacement: 下方待写任务集合与单写入循环；取出任务时才复制最新已提交状态。
//     // Risk: 中间检查点合并；最终结算仍等待全部待写任务。Human Review: Required
//     // Original code:
//     // const file = snapshot(task);
//     // writes = writes.then(() => storage.save(file)).catch(error => reportStorageFailure("eda-task", error));
//     pendingWrites.add(task);
//     if (immediate) immediateWrites.add(task);
//     // 运行时只保留最新引用，两秒内合并检查点；收尾与关闭立即唤醒，仍等待最终写入。
//     // 识别阶段只在边界、输入和出口确认时提交，立即落盘；搜索批次仍合并写入。
//     // AI-CORRECTION 2026-10-11：零提案的启动状态立即提交，避免首次启动标记被搜索批次的两秒合并延迟。
//     // AI-CORRECTION 2026-10-11：只立即提交首次启动标记；其余零提案检查点仍合并，保留存储调度间隔。
//     if (disposed || !("portfolio" in task) || task.file.progress.status !== "running" || immediate) flushWrite?.();
//     if (writing) return;
//     writing = true;
//     writes = Promise.resolve().then(async () => {
//       try {
//         while (pendingWrites.size > 0) {
//           const delay = 2000 - (performance.now() - lastWriteAt);
//           if (!disposed && delay > 0 && [...pendingWrites].every(value => "portfolio" in value && value.file.progress.status === "running" && !immediateWrites.has(value))) {
//             await new Promise<void>(resolve => {
//               const timer = setTimeout(() => { flushWrite = null; resolve(); }, delay);
//               flushWrite = () => { clearTimeout(timer); flushWrite = null; resolve(); };
//             });
//           }
//           const next = pendingWrites.values().next().value!;
//           pendingWrites.delete(next);
//           immediateWrites.delete(next);
//           lastWriteAt = performance.now();
//           // 等待期间只保留任务引用；写入中的独立快照不会随继续搜索而变化。
//           try { await storage.save(snapshot(next)); }
//           catch (error) { reportStorageFailure("eda-task", error); }
//         }
//       } finally { writing = false; }
//     });
//   };
//   const publish = (task: PlannerTask | BlueprintRecognitionTask, patch: Partial<BlueprintPlannerProgress>, immediate = true) => {
//     if (!("portfolio" in task) && patch.message !== undefined) patch = { ...patch,
//       message: withBlueprintDisconnectionWarning(workspace.registry, task.file.request.input, patch.message) };
//     const spent = elapsed(task);
//     if (task.resumedAt !== null) task.resumedAt = performance.now();
//     task.file = { ...task.file, progress: { ...task.file.progress, ...patch, elapsedMs: spent } };
//     notify(immediate);
//   };
//   const assertReady = () => {
//     assertDataMigrationIdle();
//     if (disposed) throw new Error("规划器已关闭。");
//     if (!loaded) throw new Error("正在读取历史计算任务，请稍候。");
//   };
//   // 草稿只封装输入与空检查点；下载不触发计算，也不写入任务历史。
//   const createTaskFile = (request: BlueprintPlannerRequest, taskId = createUuid(), randomSeed = request.options.randomSeed ?? createPlannerRandomSeed()):
//     BlueprintPlannerTaskFile & { request: BlueprintPlannerRequest; checkpoint: PlannerCheckpoint } => ({
//     formatVersion: 1, algorithmVersion: PLANNER_ALGORITHM_VERSION, taskId,
//     request: structuredClone({ ...request, options: { ...request.options,
//       ...(request.options.randomSeed === undefined ? {} : { randomSeed }) } }),
//     checkpoint: { ...emptyPlannerCheckpoint(), randomSeed }, progress: { taskId, status: "waiting",
//       phase: "preparing", planningStarted: false, startedAt: Date.now(), elapsedMs: 0, estimatedProgress: null, candidateCount: 0,
//       evaluatedProposals: 0, roundEvaluatedProposals: 0,
//       validatedCandidateCount: 0, bestArea: null, areaHistory: [], message: null, initialArea: request.options.initialArea },
//   });
//   const createBlueprintPlanningFile = (request: BlueprintPlannerRequest, baseline: NonNullable<PlannerCheckpoint["blueprintBaseline"]>,
//     progress: BlueprintPlannerProgress, randomSeed?: number) => {
//     const candidate = baseline.candidate, execution = candidate.execution, report = baseline.report;
//     assertPlannerCandidateBounds(workspace.registry, candidate);
//     const file = createTaskFile(request, progress.taskId, randomSeed);
//     const requiresTankConstruction = request.options.converterStartup === "tank" && Boolean(execution.scene.scheduledSlots?.length);
//     const network = restorePlannerSeed(workspace.registry, request, candidate.seed!).network;
//     const boundary = new PlannerBoundary(workspace.registry, network, candidate.metrics);
//     const invalidPorts = request.options.warehousePortPlacement !== "any"
//       && boundary.resolve(network.nodes.map(node => ({ ...node.entity.position, rotation: node.entity.rotation }))).violations > 0;
//     const best = requiresTankConstruction || invalidPorts ? null : structuredClone(baseline);
//     // 保底结果也作为独立交付副本；保存到自动规划不能改写原蓝图库记录。
//     // 订正 2026-10-09：借一次补料识别的携罐任务只有产率参考，先完成实体启动罐再进入最佳结果。
//     if (best) best.candidate.execution.blueprint.blueprintId = createUuid();
//     return parsePlannerTaskFile({ ...file, checkpoint: { ...file.checkpoint, blueprintBaseline: baseline, best,
//       portfolio: new PlannerSearchPortfolio(request, best?.candidate.seed).snapshot(),
//       result: best ? { taskId: progress.taskId, blueprint: best.candidate.execution.blueprint, folderId: null,
//         metrics: candidate.metrics, connections: [], measuredOutputs: request.plan.targets, warmupSeconds: execution.warmupSeconds,
//         observationSeconds: report.observationSeconds, elapsedMs: progress.elapsedMs } : null },
//       progress: { ...file.progress, startedAt: progress.startedAt, elapsedMs: progress.elapsedMs,
//         message: withBlueprintDisconnectionWarning(workspace.registry, request.blueprintSource!, requiresTankConstruction
//           ? "蓝图产率已识别，开始优化后将构建自启动供气。" : "蓝图识别完成，可以开始优化。"),
//         bestArea: best ? candidate.metrics.area : null,
//         initialArea: best ? candidate.metrics.area : initialPlannerArea(plannerDeviceArea(workspace.registry, candidate.seed!.network.nodes)),
//         areaHistory: best ? [{ evaluatedProposals: 0, bestArea: candidate.metrics.area }] : [] } }, workspace.registry);
//   };
//   const requireTask = (id: string) => {
//     assertReady();
//     const blocked = blockedTasks.get(id);
//     if (blocked) throw new Error(blocked.progress.message!);
//     const task = tasks.get(id);
//     if (!task) throw new Error("计算任务不存在。");
//     return task;
//   };
//   const materialize = (file: ReturnType<typeof parsePlannerTaskFile>): PlannerTask => {
//     const parsed = { ...file, progress: { ...file.progress, planningStarted: hasPlannerStarted(file.progress) } };
//     const portfolio = new PlannerSearchPortfolio(parsed.request);
//     portfolio.restore(parsed.checkpoint.portfolio);
//     const portfolios = new Map<number, PlannerSearchPortfolio>();
//     for (const shard of parsed.checkpoint.parallel?.shards ?? []) {
//       const pool = new PlannerSearchPortfolio(parsed.request);
//       pool.restore(shard.portfolio);
//       portfolios.set(shard.index, pool);
//     }
//     return { file: parsed, originTaskId: parsed.checkpoint.parallel?.originTaskId ?? parsed.taskId,
//       portfolio, portfolios, liveEvaluations: new Map(), activeShards: new Set(), abort: new AbortController(),
//       resumedAt: null, roundStartedEvaluations: parsed.checkpoint.evaluations - parsed.progress.roundEvaluatedProposals, remaining: 0, running: null };
//   };
//   const restore = async (file: BlueprintPlannerTaskFile, signal = restorationAbort.signal): Promise<PlannerTask> => {
//     const parsed = await restorePlannerTaskFile(file, workspace.registry, async execution => {
//       restorationAbort.signal.throwIfAborted();
//       if (workspace.simulation === null) throw new Error("仿真服务不可用，无法验收旧最优蓝图。");
//       const report = await workspace.simulation.actions.runBlueprint(execution, AbortSignal.any([restorationAbort.signal, signal]));
//       signal.throwIfAborted();
//       restorationAbort.signal.throwIfAborted();
//       return report;
//     });
//     restorationAbort.signal.throwIfAborted();
//     return materialize(parsed);
//   };
//   const restoreDeferred = async (id: string): Promise<PlannerTask> => {
//     assertReady();
//     const deferred = deferredTasks.get(id);
//     if (!deferred) return requireTask(id);
//     if (state.activeTaskId !== null || importing) throw new Error("已有任务正在计算、保存或导入。");
//     const abort = new AbortController();
//     restoringTask = { id, abort };
//     runInAction(() => { state.activeTaskId = id; });
//     deferred.progress = { ...deferred.progress, status: "running", roundEvaluatedProposals: 0, message: "正在恢复计算任务" };
//     notify();
//     try {
//       const task = await restore(deferred.file, abort.signal);
//       task.originTaskId = deferred.originTaskId;
//       abort.signal.throwIfAborted();
//       await storage?.save(snapshot(task));
//       tasks.set(id, task);
//       deferredTasks.delete(id);
//       return task;
//     } catch (error) {
//       deferred.progress = { ...deferred.progress, status: abort.signal.aborted ? "waiting" : "failed",
//         message: abort.signal.aborted ? "恢复已暂停，原始任务已保留。" : `无法继续计算，原始任务已保留。${errorMessage(error)}` };
//       throw error;
//     } finally {
//       restoringTask = null;
//       runInAction(() => { state.activeTaskId = null; });
//       notify();
//     }
//   };
//   const settle = async (task: PlannerTask) => {
//     publish(task, { estimatedProgress: null, activeWorkerCount: 0 });
//     task.resumedAt = null;
//     persist(task);
//     await writes;
//     task.running = null;
//     if (state.activeTaskId === task.file.taskId) runInAction(() => { state.activeTaskId = null; });
//     notify();
//   };
//   const check = (task: PlannerTask) => {
//     if (disposed || task.abort.signal.aborted) throw new DOMException("计算已暂停", "AbortError");
//     // AI-REMOVED 2026-09-30:
//     // Reason: 改为提案预算与真实累计计数，预览保留任务窗口。
//     // Trigger: 用户批准本轮接口与交互调整。
//     // Evidence: 原实现使用时间截止或关闭任务面板。
//     // Replacement: src/blueprint-planner/blueprint-planner-host.ts
//     // Risk: Low。Human Review: Required
//     // Original code:
//     //     if (performance.now() >= task.deadline) throw new PlanningBudgetExhausted();
//
//   };
//
//   const prepareParallel = (task: PlannerTask, concurrency: number | "auto"): PlannerParallelCheckpoint => {
//     const point = task.file.checkpoint;
//     const requested = options.shardSelection;
//     point.randomSeed ??= task.file.request.options.randomSeed ?? plannerRandomSeed(`${task.originTaskId}/${PLANNER_ALGORITHM_VERSION}`);
//     // AI-REMOVED 2026-10-02:
//     // Reason: Worker 数曾决定分片数，增减并发会重排同一搜索任务。
//     // Trigger: 用户要求多 Worker 唯一批次与暂停后尺寸访问记录连续。
//     // Evidence: 原 count 随 concurrency 增长，prepareParallel 会重建分片序列。
//     // Replacement: 浏览器固定 32 个虚拟分片，Worker 仅是可调整的执行容量。
//     // Risk: 检查点增加空分片；Human Review: Required。
//     // Original code:
//     // const count = requested?.count ?? Math.max(point.parallel?.count ?? 0, concurrency);
//     const count = PLANNER_SHARD_COUNT;
//     if (requested && requested.count !== count) throw new Error("尺寸调度固定使用 32 个分片。");
//     if (concurrency !== "auto" && (!Number.isSafeInteger(concurrency) || concurrency < 1 || concurrency > 32)) {
//       throw new Error("并发计算数必须介于 1 到 32。");
//     }
//     if (!Number.isSafeInteger(count) || count < 1 || count > 32
//       || (requested && (!Number.isSafeInteger(requested.start)
//         || !Number.isSafeInteger(requested.end) || requested.start < 0 || requested.end > count
//         || requested.start >= requested.end))) throw new Error("分片范围无效。");
//     if (point.parallel && point.parallel.count !== count
//       && (count < point.parallel.count || point.parallel.ownedShards.length !== point.parallel.count)) {
//       throw new Error("已分片任务不能改变总分片数，请先合并全部分片。");
//     }
//     const ownedShards = Array.from({ length: requested ? requested.end - requested.start : count },
//       (_, offset) => (requested?.start ?? 0) + offset);
//     task.file = { ...task.file, request: { ...task.file.request,
//       options: { ...task.file.request.options, concurrency } } };
//     if (point.parallel && point.parallel.count !== count) {
//       const previous = point.parallel;
//       const baseVariant = Math.max(...previous.shards.map(shard => shard.nextVariant));
//       // AI-REMOVED 2026-10-02:
//       // Reason: 新虚拟分片不预复制当前最佳种子。
//       // Trigger: 固定分片数后的检查点体积控制。
//       // Evidence: 运行时可从 point.best 按需引入种子。
//       // Replacement: run 中分片领任务时的按需 remember；Risk: Low；Human Review: Required。
//       // Original code:
//       // const initialPortfolio = new PlannerSearchPortfolio(task.file.request, point.best?.candidate.seed).snapshot();
//       point.parallel = { count, originTaskId: task.originTaskId, baseAttempt: point.attempt, baseVariant, nextShard: previous.nextShard % count,
//         baseEvaluations: point.evaluations, baseValidatedCandidates: task.file.progress.validatedCandidateCount,
//         requestKey: plannerRequestKey(task.file.request), ownedShards,
//         shards: Array.from({ length: count }, (_, index) => ({ index, nextVariant: baseVariant + index,
//           attempts: 0, evaluations: 0, validatedCandidates: 0,
//           // AI-REMOVED 2026-10-02:
//           // Reason: 新虚拟分片无需预复制大蓝图种子，执行时才从当前最佳引入。
//           // Trigger: 固定 32 分片时避免持久化 32 份相同布局。
//           // Evidence: 旧扩容将 initialPortfolio 深拷贝到每个新分片。
//           // Replacement: 空种子池与运行时按需 remember；Risk: Low；Human Review: Required。
//           // Original code:
//           // portfolio: structuredClone(previous.shards[index]?.portfolio ?? initialPortfolio),
//           portfolio: structuredClone(previous.shards[index]?.portfolio ?? { pools: [] }),
//           pendingCandidate: previous.shards[index]?.pendingCandidate ?? null,
//           // AI-REMOVED 2026-10-02:
//           // Reason: 扩大总分片数时，旧尝试计数已归入 baseAttempt，旧尺寸访问次数不能归给新分片。
//           // Trigger: 从较小总分片数的协作任务导入浏览器固定 32 分片。
//           // Evidence: 检查点要求每分片尺寸访问总数不超过该分片的新尝试次数。
//           // Replacement: 新分片从空尺寸访问记录开始；Risk: 转换前的尺寸频次不参与之后排序；Human Review: Required。
//           // Original code:
//           // shapeVisits: structuredClone(previous.shards[index]?.shapeVisits ?? {})
//           shapeVisits: {} })) };
//       task.portfolios.clear();
//     }
//     if (!point.parallel) {
//       const initialPortfolio = task.portfolio.snapshot();
//       point.parallel = { count, originTaskId: task.originTaskId, baseAttempt: point.attempt, baseVariant: 0, nextShard: 0,
//         baseEvaluations: point.evaluations, baseValidatedCandidates: task.file.progress.validatedCandidateCount,
//         requestKey: plannerRequestKey(task.file.request), ownedShards,
//         shards: Array.from({ length: count }, (_, index) => ({ index, nextVariant: index,
//           attempts: 0, evaluations: 0, validatedCandidates: 0,
//           // AI-REMOVED 2026-10-02:
//           // Reason: 仅实际领取任务的分片需要持有种子布局。
//           // Trigger: 浏览器固定 32 虚拟分片；Evidence: 原代码逐分片复制同一种子。
//           // Replacement: 首分片保留原种子，其余按需引入；Risk: Low；Human Review: Required。
//           // Original code:
//           // portfolio: structuredClone(initialPortfolio),
//           portfolio: index === 0 ? structuredClone(initialPortfolio) : { pools: [] },
//           pendingCandidate: index === 0 ? point.pendingCandidate : null, shapeVisits: {} })) };
//       point.pendingCandidate = null;
//     } else point.parallel.ownedShards = ownedShards;
//     for (const shard of point.parallel.shards) if (!task.portfolios.has(shard.index)) {
//       const portfolio = new PlannerSearchPortfolio(task.file.request);
//       portfolio.restore(shard.portfolio);
//       task.portfolios.set(shard.index, portfolio);
//     }
//     const workerCount = Math.min(concurrency === "auto" ? 1 : concurrency, ownedShards.length);
//     for (const [index, current] of workers) if (index >= workerCount) {
//       current.dispose();
//       workers.delete(index);
//     }
//     return point.parallel;
//   };
//
//   async function run(task: PlannerTask): Promise<void> {
//     const point = task.file.checkpoint;
//     const parallel = point.parallel!;
//     const deterministic = task.file.request.options.deterministicSearch === true;
//     const firstSolutionReached = () => task.file.request.options.stopAfterFirstSolution === true && point.best !== null;
//     const failures = point.failureSummary ??= createPlannerFailureSummary(PLANNER_ALGORITHM_VERSION, point.attempt, point.evaluations);
//     let searchAbort = new AbortController();
//     const cancelSearch = () => searchAbort.abort();
//     task.abort.signal.addEventListener("abort", cancelSearch);
//     // AI-REMOVED 2026-10-07:
//     // Reason: 导入重新分配蓝图 ID 时也须更新当前搜索目标引用，复用同一目标编码。
//     // Trigger: 全局重调度检查点的导出、导入连续性。
//     // Evidence: importTask 原有蓝图 ID 重分配行为。
//     // Replacement: Host 级 rank / candidateSearchTarget；Risk: Low；Human Review: Required。
//     // Original code:
//     // const rank = (candidate: PlannerCandidate) => ({ area: candidate.metrics.area,
//     //   outputStashCount: candidate.search.quality?.outputStashCount,
//     //   secondary: candidate.search.quality?.secondary ?? candidate.metrics.score });
//     const canImprove = (candidate: PlannerCandidate) => point.best === null
//       || comparePlannerRanks(rank(candidate), rank(point.best.candidate)) < 0;
//     const searchTarget = () => point.best ? candidateSearchTarget(point.best.candidate) : undefined;
//     const idleStatus = () => point.result !== null && point.savedBlueprintId === point.result.blueprint.blueprintId ? "completed" as const : "waiting" as const;
//     let lastFailure = "尚未找到通过验证的布局";
//     let interruption: unknown = null;
// // AI-REMOVED 2026-10-06:
// // Reason: 串行 Promise 链改为共享资源额度内的验证队列。
// // Trigger: 用户要求吸收 CPU 并发优化。
// // Evidence: 原搜索与串行验证独立占用资源，验证积压无法并行消化。
// // Replacement: verificationQueue / verificationActive / settleVerifications
// // Risk: 取消时必须保留未验证候选并等待全部在途操作。
// // Human Review: Required
// // Original code:
// //     let verificationTail: Promise<void> = Promise.resolve();
//     const verificationQueue: Array<{ shard: PlannerShardCheckpoint; portfolio: PlannerSearchPortfolio }> = [];
//     const verificationActive = new Map<Promise<void>, number>();
//     const searchStarted = new Map<number, number>();
//     let searchBusyMs = 0, verificationBusyMs = 0, completedVerifications = 0;
//     let maximum = 1, target = 1, verificationTarget = 1;
//     let pendingVerifications = 0;
//     const verifying = new Set<number>();
//     let wake: (() => void) | null = null;
//     let stopMonitoring = () => {};
//     const active = new Map<number, Promise<void>>();
//     let gpuWorker: Pick<PlannerWorkerClient, "build" | "dispose" | "gpuAvailable"> | null = null;
//     let gpuShard: number | null = null, gpuLaneEvaluations = 0;
//     const cpuActiveCount = () => active.size - Number(active.has(-1));
//     const live = (phase?: BlueprintPlannerProgress["phase"], message?: string) => {
//       const inFlight = [...task.liveEvaluations.values()].reduce((sum, value) => sum + value, 0);
//       const total = point.evaluations + inFlight;
//       const round = total - task.roundStartedEvaluations;
//       publish(task, { evaluatedProposals: total, roundEvaluatedProposals: round, activeWorkerCount: task.activeShards.size,
//         candidateCount: point.attempt + task.activeShards.size,
//         estimatedProgress: Math.min(1, round / task.file.request.options.evaluationsPerRound),
//         ...(phase ? { phase } : {}), ...(message ? { message } : {}) }, false);
//     };
//     const verify = async (shard: PlannerShardCheckpoint, portfolio: PlannerSearchPortfolio) => {
//       const candidate = shard.pendingCandidate;
//       const generation = parallel.dimensionSchedule;
//       const signal = searchAbort.signal;
//       if (candidate === null || signal.aborted) return;
//       // 旧目标下已完成的候选仅在仍可能改善全局结果时启动验收；已启动的验收正常结算。
//       if (!canImprove(candidate)) { shard.pendingCandidate = null; persist(task); return; }
//       const verificationStarted = performance.now();
//       let verificationOutcome: PlannerVerificationOutcome = "verificationError";
//       let verificationReason: PlannerFailureReason | undefined;
//       let verificationMessage = "";
//       try {
//         assertPlannerCandidateBounds(workspace.registry, candidate);
//         assertPlannerWarehousePorts(workspace.registry, task.file.request, candidate);
//         check(task);
//         const simulation = workspace.simulation;
//         if (simulation === null) throw new Error("仿真服务不可用。");
//         publish(task, { phase: "verification", message: "正在验证产量与循环运行" }, false);
//         const report = await simulation.actions.runBlueprint({ ...candidate.execution,
//           engine: { kind: "dense-v2", ticksPerSecond: 2 } }, signal);
//         if (signal.aborted || generation !== parallel.dimensionSchedule || task.abort.signal.aborted) {
//           verificationOutcome = task.abort.signal.aborted ? "verificationCancelled" : "verificationSuperseded";
//           return;
//         }
//         if (report.status === "timeout") {
//           verificationOutcome = "verificationTimeout";
//           throw new PlanningBudgetExhausted("产量验证超时，检查点已保留");
//         }
//         shard.pendingCandidate = null;
//         if (!meetsProductionTargets(task.file.request, report) || !meetsOperatingLimits(candidate.supplyAudit, report)) {
//           lastFailure = report.diagnostics.find(entry => entry.severity === "error")?.message ?? "布局实际产量未达到目标";
//           verificationOutcome = report.status === "failed" ? "verificationError"
//             : report.status === "cancelled" ? "verificationCancelled" : "verificationFailed";
//           if (verificationOutcome === "verificationFailed") verificationReason = !meetsProductionTargets(task.file.request, report)
//             ? "verification-output" : "verification-operating";
//           verificationMessage = lastFailure;
//           persist(task);
//           return;
//         }
//         if (task.file.request.blueprintSource) {
//           try {
//             assertBlueprintPreserved(workspace.registry, task.file.request, point.blueprintBaseline!.candidate.seed!, candidate.execution.blueprint, candidate.seed);
//             assertBlueprintRecognition(workspace.registry, { ...task.file.request.blueprintSource, blueprint: candidate.execution.blueprint }, report);
//             assertBlueprintSteadyState(workspace.registry, report, candidate.execution.probes);
//           } catch (error) {
//             lastFailure = errorMessage(error); verificationOutcome = "verificationFailed";
//             verificationReason = "verification-constraints"; verificationMessage = lastFailure;
//             persist(task); return;
//           }
//         }
//         verificationOutcome = "verified";
//         portfolio.remember(candidate.seed);
//         shard.portfolio = portfolio.snapshot();
//         shard.validatedCandidates++;
//         publish(task, { validatedCandidateCount: task.file.progress.validatedCandidateCount + 1, phase: "optimization" }, false);
//         const oldArea = point.best?.candidate.metrics.area ?? null;
//         // AI-REMOVED 2026-10-07:
//         // Reason: 验收与迟到候选筛选统一使用正式排名，避免两处规则漂移。
//         // Trigger: 用户要求每次已验证改进立即全局重调度。
//         // Evidence: 旧实现仅替换 point.best，其他分片仍继续旧搜索。
//         // Replacement: 本函数的 canImprove / rank；Risk: Low；Human Review: Required。
//         // Original code:
//         // if (point.best === null || comparePlannerRanks({ area: candidate.metrics.area,
//         //   outputStashCount: candidate.search.quality?.outputStashCount,
//         //   secondary: candidate.search.quality?.secondary ?? candidate.metrics.score },
//         // { area: point.best.candidate.metrics.area,
//         //   outputStashCount: point.best.candidate.search.quality?.outputStashCount,
//         //   secondary: point.best.candidate.search.quality?.secondary ?? point.best.candidate.metrics.score }) < 0) {
//         if (canImprove(candidate)) {
//           point.best = { candidate, report };
//           // 立即停止旧目标派发，Worker 协作取消后结算实际提案；不取消任务或其他候选的在途验收。
//           // 2026-10-17：首解停止在 Host 内完成，防止页面轮询间隙开始压缩搜索。
//           // AI-CORRECTION 2026-10-17：启用首解停止时，其余在途验收不再采纳；仅结算消耗，不重建优化代。
//           // AI-CORRECTION 2026-10-17：首解停止也保存匹配最优面积的下一代尺寸；只准备续算状态，不派发优化任务。
//           if (firstSolutionReached()) {
//             cancelSearch();
//             rebuildDimensions(candidate.metrics.area, candidate.seed
//               ? fixedOutlineMinimum(workspace.registry, candidate.seed.network.nodes) : parallel.dimensionSchedule!.minimum, true);
//           }
//           else if (oldArea === null || candidate.metrics.area < oldArea) {
//             cancelSearch();
//             for (const { shard: queued } of verificationQueue.splice(0)) {
//               pendingVerifications--; verifying.delete(queued.index);
//             }
//             rebuildDimensions(candidate.metrics.area, candidate.seed
//               ? fixedOutlineMinimum(workspace.registry, candidate.seed.network.nodes) : parallel.dimensionSchedule!.minimum, true);
//             searchAbort = new AbortController();
//           }
//           wake?.();
//           point.result = { taskId: task.file.taskId, blueprint: candidate.execution.blueprint, folderId: null,
//             metrics: candidate.metrics, connections: candidate.connections,
//             measuredOutputs: report.probes.filter(probe => task.file.request.plan.targets.some(target => target.itemId === probe.id))
//               .map(probe => ({ itemId: probe.id, perMinute: plannerOutputPerMinute(task.file.request, report, probe.id) })),
//             warmupSeconds: candidate.execution.warmupSeconds, observationSeconds: report.observationSeconds, elapsedMs: elapsed(task) };
//           publish(task, { bestArea: candidate.metrics.area,
//             areaHistory: oldArea === null || candidate.metrics.area < oldArea
//               ? [...task.file.progress.areaHistory ?? [], { evaluatedProposals: point.evaluations, bestArea: candidate.metrics.area }]
//               : task.file.progress.areaHistory });
//         }
//         persist(task);
//       } catch (error) {
//         if (signal.aborted || task.abort.signal.aborted || generation !== parallel.dimensionSchedule) {
//           verificationOutcome = task.abort.signal.aborted ? "verificationCancelled" : "verificationSuperseded";
//         } else if (error instanceof PlanningBudgetExhausted) verificationOutcome = "verificationTimeout";
//         verificationMessage = errorMessage(error);
//         throw error;
//       } finally {
//         if (verificationOutcome === "verificationError") verificationReason = "runtime-error";
//         if (verificationOutcome === "verificationTimeout") verificationReason = "timeout";
//         recordPlannerVerification(failures, shard.index, verificationOutcome, performance.now() - verificationStarted,
//           candidate.search, verificationReason, verificationMessage);
//         persist(task);
//       }
//     };
// // AI-REMOVED 2026-10-06:
// // Reason: 候选验证需要有界并行，且与搜索共用 CPU 额度。
// // Trigger: 用户要求吸收 CPU 并发优化。
// // Evidence: 原搜索与串行验证独立占用资源，验证积压无法并行消化。
// // Replacement: queueVerification / startVerifications / settleVerifications
// // Risk: 取消时必须保留未验证候选并等待全部在途操作。
// // Human Review: Required
// // Original code:
// //     const queueVerification = (shard: PlannerShardCheckpoint, portfolio: PlannerSearchPortfolio) => {
// //       pendingVerifications++;
// //       verifying.add(shard.index);
// //       const pending = verificationTail.then(() => verify(shard, portfolio)).catch(error => {
// //         if (interruption === null) interruption = error;
// //         task.abort.abort();
// //       }).finally(() => { pendingVerifications--; verifying.delete(shard.index); wake?.(); });
// //       verificationTail = pending.catch(() => undefined);
// //       return pending;
// //     };
//     const queueVerification = (shard: PlannerShardCheckpoint, portfolio: PlannerSearchPortfolio) => {
//       pendingVerifications++;
//       verifying.add(shard.index);
//       verificationQueue.push({ shard, portfolio });
//     };
//     const startVerifications = () => {
//       // 验证先领取已释放的 CPU 额度；搜索和验证的在途数量之和不超过同一个上限。
//       while (!task.abort.signal.aborted && verificationQueue.length > 0
//         && verificationActive.size < verificationTarget && cpuActiveCount() + verificationActive.size < maximum) {
//         const { shard, portfolio } = verificationQueue.shift()!;
//         const started = performance.now();
//         const generation = parallel.dimensionSchedule;
//         const signal = searchAbort.signal;
//         const running = verify(shard, portfolio).then(() => {
//           if (!task.abort.signal.aborted) completedVerifications++;
//         }).catch(error => {
//           if (signal.aborted || generation !== parallel.dimensionSchedule) return;
//           if (interruption === null) interruption = error;
//           task.abort.abort();
//         }).finally(() => {
//           verificationBusyMs += performance.now() - started;
//           verificationActive.delete(running);
//           pendingVerifications--; verifying.delete(shard.index); wake?.();
//         });
//         verificationActive.set(running, started);
//       }
//     };
//     const settleVerifications = async () => {
//       // 未开始的验证保留 shard.pendingCandidate，继续任务时重新领取；绝不在取消后继续启动 Worker。
//       for (const { shard } of verificationQueue.splice(0)) { pendingVerifications--; verifying.delete(shard.index); }
//       await Promise.all(verificationActive.keys());
//     };
//     const owned = parallel.ownedShards;
//     // AI-REMOVED 2026-10-02:
//     // Reason: 预先平分到分片会让空闲 Worker 无法领取其他尺寸的剩余预算。
//     // Trigger: 用户要求尺寸广度和动态并发批次。
//     // Evidence: 原 quotas 每轮固定，快分片无法帮助慢分片。
//     // Replacement: 下方 available 与 claim 的全局提案预留；Risk: 调度次序改变；Human Review: Required。
//     // Original code:
//     // const quotas = owned.map((_, index) => Math.floor(task.remaining / owned.length) + Number(index < task.remaining % owned.length));
//     let available = task.remaining, zeroAttempts = 0;
//     const leased = new Set<number>();
// // AI-REMOVED 2026-10-10:
// // Reason: 尺寸分配在代际创建时一次完成，停止按在途计数临时挑选或重复尺寸。
// // Trigger: 用户要求固定尺寸唯一归属 32 分片、跨领取轮转和验收后统一切换。
// // Evidence: 旧调度每次临时选尺寸，旧任务回写可能覆盖新游标。
// // Replacement: 本文件新尺寸调度
// // Risk: 调度顺序与历史任务恢复语义变化；由分片及 Host 回归覆盖。
// // Human Review: Required
// // Original code:
// //     const outlineCache = new Map<string, ReturnType<typeof breadthOutlines>>();
// //     const minimumCache = new Map<string, ReturnType<typeof fixedOutlineMinimum>>();
// //     const widthVisits = new Map<string, number>();
// //     const widthEvaluations = new Map<string, number>();
// //     const synchronizeSearch = () => {
// //       const target = searchTarget();
// //       if (target !== undefined) {
// //         for (const index of owned) {
// //           const shard = parallel.shards[index]!;
// //           if (shard.searchTarget === target) continue;
// //           const portfolio = task.portfolios.get(index)!;
// //           portfolio.restart(point.best!.candidate.seed);
// //           shard.portfolio = portfolio.snapshot();
// //           // AI-REMOVED 2026-10-10:
// //           // Reason: 新最优清空访问历史使固定顺序前缀反复抢占预算。
// //           // Trigger: 用户要求两种任务均匀分配尺寸搜索机会。
// //           // Evidence: 产线 1M 最后阶段仅访问 66 个可选宽度中的前 12 个。
// //           // Replacement: 保留原尺寸记录，按输出模式和宽度累计轮换。
// //           // Risk: 调度次序改变；Human Review: Required。
// //           // Original code:
// //           // shard.shapeVisits = {};
// //           shard.searchTarget = target;
// //         }
// //         task.portfolio.restart(point.best!.candidate.seed);
// //       }
// //       outlineCache.clear(); minimumCache.clear();
// //       widthVisits.clear(); widthEvaluations.clear();
// //       // 面积下降时高度随前沿变化；同一宽度的历史机会仍有效，离线分片记录也参与排序。
// //       for (const shard of parallel.shards) for (const [key, visits] of Object.entries(shard.shapeVisits)) {
// //         const widthKey = key.slice(0, key.lastIndexOf("/"));
// //         widthVisits.set(widthKey, (widthVisits.get(widthKey) ?? 0) + visits);
// //       }
// //       for (const shard of parallel.shards) for (const [key, used] of Object.entries(shard.shapeEvaluations ?? {})) {
// //         const widthKey = key.slice(0, key.lastIndexOf("/"));
// //         widthEvaluations.set(widthKey, (widthEvaluations.get(widthKey) ?? 0) + used);
// //       }
// //       zeroAttempts = 0;
// //       persist(task);
// //     };
// //     // 连续切片保留在同一 Worker；至多八片、停滞两片即让出，之后继续全局尺寸广度。
// //     // 2026-10-10：普通产线和原图优化共用续搜调度；只重置切片额度，不重置链。
// //     // AI-CORRECTION 2026-10-10：八个短片合为一次 40k 连续搜索；之后必须重新参与公平尺寸分配。
// //     // AI-REMOVED 2026-10-10:
// //     // Reason: 同 Worker 的连续切片绕过最少访问排序。
// //     // Trigger: 用户要求两种任务均匀分配尺寸搜索机会。
// //     // Evidence: 产线 1M 最后阶段仅访问 66 个可选宽度中的前 12 个。
// //     // Replacement: 每次公平领取完整 40k 连续额度，由 Worker 在批次内保留搜索链。
// //     // Risk: 调度次序改变；Human Review: Required。
// //     // Original code:
// //     // const continuations = new Map<ReturnType<typeof workerFor>, {
// //     //   selection: ReturnType<PlannerSearchPortfolio["next"]>; outline: { readonly width: number; readonly height: number };
// //     //   target: string | undefined; sessionKey: string; slices: number; stagnant: number; cost: number;
// //     // }>();
//     let warehousePorts: ReturnType<typeof warehousePortProfile> | undefined;
//     let deviceArea = parallel.dimensionSchedule?.deviceArea;
//     let boundaryLength = parallel.dimensionSchedule?.boundaryLength;
//     let continuationRepeatedUnits = parallel.dimensionSchedule?.continuationRepeatedUnits;
//     let repeatedBaseline: { candidate: PlannerCandidate; seed: ReturnType<typeof extractRepeatedPlannerSeed> } | undefined;
//     const continuationReservations = new Map<number, { repeated: boolean; quota: number }>();
//     // 2026-10-17：成果后的面积前沿包含当前面积，允许减少源汇设施和线路；首解原始面积不变。
//     const rebuildDimensions = (targetArea: number, minimum: { width: number; height: number }, inclusive = false) => {
//       const repeatedUnits = !point.best && !warehousePorts ? repeatedPlannerRequest(task.file.request, { width: 70, height: 70 })?.count : undefined;
//       const dimensions = partitionPlannerDimensions(targetArea, minimum, warehousePorts, inclusive, boundaryLength, repeatedUnits);
//       parallel.dimensionSchedule = { generation: (parallel.dimensionSchedule?.generation ?? -1) + 1,
//         targetArea, warehousePorts, deviceArea, repeatedUnits, continuationRepeatedUnits, boundaryLength, inclusive, minimum: { ...minimum },
//         attemptsPerTask: deviceArea === undefined ? PLANNER_DIMENSION_ATTEMPTS : plannerAttemptBudget(deviceArea, repeatedUnits) };
//       const repeatedDimensions = point.best && continuationRepeatedUnits && PLANNER_REPEATED_SEARCH_FRACTION > 0
//         ? partitionPlannerDimensions(targetArea, minimum, undefined, false, 0, continuationRepeatedUnits) : undefined;
//       parallel.repeatedSchedule = repeatedDimensions ? { generation: parallel.dimensionSchedule.generation,
//         targetArea, minimum: { ...minimum }, deviceArea, repeatedUnits: continuationRepeatedUnits, inclusive: false,
//         attemptsPerTask: deviceArea === undefined ? PLANNER_DIMENSION_ATTEMPTS : plannerAttemptBudget(deviceArea, continuationRepeatedUnits) } : undefined;
//       for (const shard of parallel.shards) {
//         shard.dimensions = dimensions[shard.index]!;
//         shard.dimensionCursor = 0;
//         shard.pendingCandidate = null;
//         if (repeatedDimensions) shard.repeated = { attempts: shard.repeated?.attempts ?? 0,
//           evaluations: shard.repeated?.evaluations ?? 0, strategyStates: shard.repeated?.strategyStates ?? {},
//           dimensions: repeatedDimensions[shard.index]!, dimensionCursor: 0 };
//         else if (shard.repeated) { shard.repeated.dimensions = []; shard.repeated.dimensionCursor = 0; }
//         if (owned.includes(shard.index)) {
//           const portfolio = task.portfolios.get(shard.index)!;
//           portfolio.restart(point.best?.candidate.seed);
//           shard.portfolio = portfolio.snapshot();
//           shard.searchTarget = searchTarget();
//         }
//       }
//       task.portfolio.restart(point.best?.candidate.seed);
//       parallel.nextShard = 0;
//       parallel.nextRepeatedShard = 0;
//       zeroAttempts = 0;
//       if (task.file.progress.initialArea === undefined && point.evaluations === 0) publish(task, { initialArea: targetArea });
//     };
//     // AI-REMOVED 2026-10-15:
//     // Reason: 首次规划与恢复最优成果重复计算清单，缺失种子的旧成果漏算辅助设备及入口。
//     // Trigger: 用户要求算法更新丢弃所有计算状态，必须从输入统一重建。
//     // Evidence: 旧 best 分支仅 createProductionNetwork，未调用 prepareProductionDevices。
//     // Replacement: 下方 initializeDimensions 共用设备准备与面积策略。
//     // Risk: 调度重建会重新准备一次设备；Human Review: Required
//     // Original code:
//     //     const initializeDimensions = async () => {
//     //       if (task.file.request.options.warehousePortPlacement === "full-side" && !warehousePorts) {
//     //         const request = warehouseMaximumRequest(task.file.request);
//     //         if (request.blueprintSource) {
//     //           const seed = point.blueprintBaseline?.candidate.seed;
//     //           if (!seed) throw new Error("蓝图任务缺少原图设备清单。");
//     //           warehousePorts = warehousePortProfile(workspace.registry, task.file.request, restorePlannerSeed(workspace.registry, request, seed).network);
//     //         } else {
//     //           const network = createProductionNetwork(workspace.registry, request);
//     //           const profile = resolveSearchProfile({ areaWeight: 0.4, congestionWeight: 2, fluidGroupSize: 2 });
//     //           const placement = new PlannerPlacement(workspace.registry, PLANNER_MAX_SIDE - 2, 1, 1, profile.initialClearance, 1);
//     //           placement.maximumX = PLANNER_MAX_SIDE;
//     //           await prepareProductionDevices(workspace.registry, network, placement, 0, profile,
//     //             { strategy: "compact", stashPackingVariant: 0, conduitTopology: "shared" }, () => check(task));
//     //           warehousePorts = warehousePortProfile(workspace.registry, task.file.request, network);
//     //         }
//     //       }
//     //       if (parallel.dimensionSchedule && JSON.stringify(parallel.dimensionSchedule.warehousePorts) !== JSON.stringify(warehousePorts)) {
//     //         throw new Error("检查点仓库口数量与当前产物规则不一致。");
//     //       }
//     //       if (parallel.dimensionSchedule && (!point.best
//     //         || parallel.dimensionSchedule.targetArea === point.best.candidate.metrics.area)) {
//     //         if (point.best) for (const index of owned) {
//     //           const shard = parallel.shards[index]!;
//     //           if (shard.searchTarget === searchTarget()) continue;
//     //           const portfolio = task.portfolios.get(index)!;
//     //           portfolio.restart(point.best.candidate.seed);
//     //           shard.portfolio = portfolio.snapshot();
//     //           shard.searchTarget = searchTarget();
//     //         }
//     //         return;
//     //       }
//     //       const best = point.best?.candidate;
//     //       if (best) {
//     //         const nodes = best.seed?.network.nodes ?? createProductionNetwork(workspace.registry, task.file.request).nodes;
//     //         deviceArea ??= plannerDeviceArea(workspace.registry, nodes);
//     //         rebuildDimensions(best.metrics.area, fixedOutlineMinimum(workspace.registry, nodes));
//     //       } else {
//     //         if (task.file.request.blueprintSource && point.blueprintBaseline?.candidate.seed) {
//     //           const nodes = point.blueprintBaseline.candidate.seed.network.nodes;
//     //           // AI-REMOVED 2026-10-13:
//     //           // Reason: 首次曲线基准与尺寸调度必须共用设备占地求和，避免两处口径漂移。
//     //           // Trigger: 用户授权新增 initialArea 并修复无合规结果时的曲线起点。
//     //           // Evidence: 原求和仅在调度初始化内部，无法复用于蓝图识别后的进度。
//     //           // Replacement: search-outline.ts plannerDeviceArea。
//     //           // Risk: Low；仍使用同一设备清单及 Registry footprint。Human Review: Required
//     //           // Original code:
//     //           // const bodyArea = nodes.reduce((sum, node) => {
//     //           //   const definition = workspace.registry.queries.findEntityDefinition(node.entity.definitionId)!;
//     //           //   return sum + definition.footprint.width * definition.footprint.height;
//     //           // }, 0);
//     //           const bodyArea = plannerDeviceArea(workspace.registry, nodes);
//     //           deviceArea = bodyArea;
//     //           rebuildDimensions(initialPlannerArea(bodyArea), fixedOutlineMinimum(workspace.registry, nodes), true);
//     //           persist(task);
//     //           return;
//     //         }
//     //         const { request, variant } = resolvePlannerAttempt(task.file.request, 0);
//     //         const network = createProductionNetwork(workspace.registry, request);
//     //         const profile = resolveSearchProfile({ areaWeight: 0.4, congestionWeight: 2, fluidGroupSize: 2 });
//     //         const placement = new PlannerPlacement(workspace.registry, PLANNER_MAX_SIDE - 2, 1, 1, profile.initialClearance, 1);
//     //         placement.maximumX = PLANNER_MAX_SIDE;
//     //         // 先复用设备准备阶段补齐已确定的辅助设施；未知线路和按最终布局补放的桩不虚构数量。
//     //         await prepareProductionDevices(workspace.registry, network, placement, variant, profile,
//     //           { strategy: "compact", stashPackingVariant: 0, conduitTopology: "shared" }, () => check(task));
//     //         // AI-REMOVED 2026-10-13:
//     //         // Reason: 产线与蓝图共用面积基准的设备占地求和。
//     //         // Trigger: initialArea 与实际尺寸调度保持一致。
//     //         // Evidence: 此处与蓝图初始化采用同一 footprint 求和公式。
//     //         // Replacement: search-outline.ts plannerDeviceArea。
//     //         // Risk: Low；设备准备仍在求和之前完成。Human Review: Required
//     //         // Original code:
//     //         // const bodyArea = network.nodes.reduce((sum, node) => sum + node.definition.footprint.width * node.definition.footprint.height, 0);
//     //         const bodyArea = plannerDeviceArea(workspace.registry, network.nodes);
//     //         deviceArea = bodyArea;
//     //         if (request.options.warehouseBus === "straight") {
//     //           const ports = warehousePortProfile(workspace.registry, request, network);
//     //           boundaryLength = ports.pickupLength + ports.fixedStorageCount * ports.storageLength;
//     //         }
//     //         rebuildDimensions(initialPlannerArea(bodyArea), fixedOutlineMinimum(workspace.registry, network.nodes), true);
//     //       }
//     //       persist(task);
//     //     };
//     const initializeDimensions = async () => {
//       const schedule = parallel.dimensionSchedule;
//       if (schedule && (!point.best || schedule.targetArea === point.best.candidate.metrics.area)) {
//         warehousePorts = schedule.warehousePorts;
//         if (point.best) for (const index of owned) {
//           const shard = parallel.shards[index]!;
//           if (shard.searchTarget === searchTarget()) continue;
//           const portfolio = task.portfolios.get(index)!;
//           portfolio.restart(point.best.candidate.seed);
//           shard.portfolio = portfolio.snapshot();
//           shard.searchTarget = searchTarget();
//         }
//         return;
//       }
//       const request = task.file.request.options.warehousePortPlacement === "full-side"
//         ? warehouseMaximumRequest(task.file.request) : resolvePlannerAttempt(task.file.request, 0).request;
//       const prepare = async (input: BlueprintPlannerRequest) => {
//         const network = createProductionNetwork(workspace.registry, input);
//         const profile = resolveSearchProfile({ areaWeight: 0.4, congestionWeight: 2, fluidGroupSize: 2 });
//         const placement = new PlannerPlacement(workspace.registry, PLANNER_MAX_SIDE - 2, 1, 1, profile.initialClearance, 1);
//         placement.maximumX = PLANNER_MAX_SIDE;
//         await prepareProductionDevices(workspace.registry, network, placement, 0, profile,
//           { strategy: "compact", stashPackingVariant: 0, conduitTopology: "shared" }, () => check(task));
//         return network;
//       };
//       let network;
//       if (request.blueprintSource) {
//         const seed = point.blueprintBaseline?.candidate.seed;
//         if (!seed) throw new Error("蓝图任务缺少原图设备清单。");
//         network = restorePlannerSeed(workspace.registry, request, seed).network;
//       } else {
//         // 初始面积、单尺寸预算及边界长度共用补齐辅助设施后的设备清单；旧成果不需要保留计算种子。
//         network = await prepare(request);
//       }
//       deviceArea = plannerDeviceArea(workspace.registry, network.nodes);
//       const maximumRequest = warehouseMaximumRequest(task.file.request);
//       const maximumNetwork = !request.blueprintSource && request.options.warehouseBus === "straight"
//         && JSON.stringify(maximumRequest.options) !== JSON.stringify(request.options) ? await prepare(maximumRequest) : network;
//       deviceArea = Math.max(deviceArea, plannerDeviceArea(workspace.registry, maximumNetwork.nodes));
//       const ports = warehousePortProfile(workspace.registry, task.file.request, maximumNetwork);
//       warehousePorts = request.options.warehousePortPlacement === "full-side" ? ports : undefined;
//       continuationRepeatedUnits = !warehousePorts && !network.nodes.some(node => node.external
//         || ["loader_1", "unloader_1"].includes(node.entity.definitionId))
//         ? repeatedPlannerRequest(request, { width: PLANNER_MAX_SIDE, height: PLANNER_MAX_SIDE })?.count : undefined;
//       boundaryLength = request.options.warehouseBus === "straight" ? ports.pickupLength + ports.fixedStorageCount * ports.storageLength : 0;
//       // AI-REMOVED 2026-10-16:
//       // Reason: 线性面积不再以仓库口长度平方放大；必需边长仍由 boundaryLength 约束。
//       // Trigger: 用户要求统一三倍起点，灼铜块为 795。
//       // Evidence: 旧任务 265 格设备占地，530 上限的 20M 对照无解。
//       // Replacement: search-policy.ts initialPlannerArea(deviceArea)。
//       // Risk: 初始面积仍可能不足以布线。Human Review: Required
//       // Original code:
//       // const initialSpan = request.options.warehouseBus === "straight"
//       //   ? boundaryLength + ports.automatic.reduce((sum, entry) => sum + entry.count * ports.storageLength, 0) : 0;
//       rebuildDimensions(point.best?.candidate.metrics.area ?? task.file.request.options.initialArea ?? initialPlannerArea(deviceArea),
//         fixedOutlineMinimum(workspace.registry, network.nodes), true);
//       persist(task);
//     };
// // AI-REMOVED 2026-10-10:
// // Reason: 每次领取只执行一个固定尺寸，提交后推进游标；取消的旧代不再更新新游标。
// // Trigger: 用户要求固定尺寸唯一归属 32 分片、跨领取轮转和验收后统一切换。
// // Evidence: 旧调度每次临时选尺寸，旧任务回写可能覆盖新游标。
// // Replacement: 本文件新尺寸调度
// // Risk: 调度顺序与历史任务恢复语义变化；由分片及 Host 回归覆盖。
// // Human Review: Required
// // Original code:
// //     const lane = async (shard: PlannerShardCheckpoint, quota: number, laneWorker: ReturnType<typeof workerFor>) => {
// //       const portfolio = task.portfolios.get(shard.index)!;
// //       const signal = searchAbort.signal;
// //       // AI-REMOVED 2026-10-02:
// //       // Reason: 零提案失败应按整轮统计，不能每个短批重置。
// //       // Trigger: 尺寸广度批次可能因固定设施不合而零提案跳过。
// //       // Evidence: 原局部 zeroAttempts 只在一个长期占用分片内累计。
// //       // Replacement: run 级 zeroAttempts；Risk: Low；Human Review: Required。
// //       // Original code:
// //       // let remaining = quota, zeroAttempts = 0;
// //       let remaining = quota;
// //       while (remaining > 0 || shard.pendingCandidate !== null) {
// //         check(task);
// //         if (shard.pendingCandidate === null) {
// //           // AI-REMOVED 2026-10-07:
// //           // Reason: 只初始化空池使已有旧种子的分片永远不采用新最优。
// //           // Trigger: 288 最优仅存在于一个分片，且从未用于 19×15 续搜。
// //           // Evidence: 用户任务的分片池和尺寸访问记录。
// //           // Replacement: synchronizeSearch；Risk: 改进时重新分配搜索机会；Human Review: Required。
// //           // Original code:
// //           // if (shard.portfolio.pools.length === 0 && point.best?.candidate.seed) portfolio.remember(point.best.candidate.seed);
// //           const before = portfolio.snapshot();
// //           // AI-REMOVED 2026-10-10:
// //           // Reason: 删除绕过公平队列的 Worker 私有续跑优先权。
// //           // Trigger: 用户要求两种任务均匀分配尺寸搜索机会。
// //           // Evidence: 产线 1M 最后阶段仅访问 66 个可选宽度中的前 12 个。
// //           // Replacement: 下方统一 portfolio.next 与 selectBreadthOutline。
// //           // Risk: 调度次序改变；Human Review: Required。
// //           // Original code:
// //           // const previous = continuations.get(laneWorker);
// //           // const continuation = previous && previous.target === searchTarget() && previous.slices < 8 && previous.stagnant < 2
// //           //   && !task.activeShapes.has(breadthOutlineKey(plannerOutputModeKey(previous.selection.request.options), previous.outline)) ? previous : undefined;
// //           // continuations.delete(laneWorker);
// //           const selection = portfolio.next(shard.nextVariant, true, point.best ? rank(point.best.candidate) : undefined);
// //           const sessionKey = `${task.file.taskId}/${shard.index}/${shard.nextVariant}`;
// //           const sharedArea = point.best?.candidate.metrics.area;
// //           const maximumArea = sharedArea === undefined ? selection.maximumArea
// //             : Math.min(selection.maximumArea ?? sharedArea, sharedArea);
// //           let shapeKey: string | undefined;
// //           let reserved = 0;
// //           let targetOutline: { readonly width: number; readonly height: number } | undefined;
// //           const requestKey = plannerRequestKey(selection.request);
// //           const bestSeed = point.best?.candidate.seed;
// //           const source = selection.seed ?? (bestSeed?.requestKey === requestKey ? bestSeed : undefined);
// //           if (maximumArea !== undefined) {
// //             let minimum = minimumCache.get(requestKey);
// //             if (!minimum) {
// //               minimum = fixedOutlineMinimum(workspace.registry,
// //                 source?.network.nodes ?? createProductionNetwork(workspace.registry, selection.request).nodes);
// //               minimumCache.set(requestKey, minimum);
// //             }
// //             const cacheKey = `${maximumArea}/${minimum.width}/${minimum.height}`;
// //             let shapes = outlineCache.get(cacheKey);
// //             if (!shapes) { shapes = breadthOutlines(maximumArea, minimum); outlineCache.set(cacheKey, shapes); }
// //             const mode = plannerOutputModeKey(selection.request.options);
// //             const visits = (key: string) => widthVisits.get(key.slice(0, key.lastIndexOf("/"))) ?? 0;
// //             const evaluations = (key: string) => widthEvaluations.get(key.slice(0, key.lastIndexOf("/"))) ?? 0;
// //             // AI-REMOVED 2026-10-02:
// //             // Reason: 尺寸领取规则移至纯函数，供真实调度与回归测试共用。
// //             // Trigger: 多 Worker 防重复与可验证的跨客户端分片归属。
// //             // Evidence: 内联选择无法独立验证同尺寸占用和最少访问策略。
// //             // Replacement: selectBreadthOutline；Risk: Low；Human Review: Required。
// //             // Original code:
// //             // const ownedShapes = owned.length === parallel.count ? shapes
// //             //   : shapes.filter(shape => shape.width % parallel.count === shard.index);
// //             // const choices = ownedShapes.length ? ownedShapes : shapes;
// //             // const unoccupied = choices.filter(shape => !task.activeShapes.has(`${mode}/${shape.width}/${shape.height}`));
// //             // const candidates = unoccupied.length ? unoccupied : choices;
// //             // targetOutline = candidates.reduce<typeof targetOutline>((best, shape) => {
// //             //   const key = `${mode}/${shape.width}/${shape.height}`;
// //             //   return !best || visits(key) < visits(`${mode}/${best.width}/${best.height}`) ? shape : best;
// //             // }, undefined);
// //             targetOutline = selectBreadthOutline(shapes, mode, evaluations, task.activeShapes,
// //               owned.length === parallel.count ? undefined : { count: parallel.count, index: shard.index }, visits);
// //             if (targetOutline) {
// //               shapeKey = breadthOutlineKey(mode, targetOutline);
// //               task.activeShapes.add(shapeKey);
// //               // 在途预算也参与排序；不同高度但同宽度的候选不能重复领取同一份欠账。
// //               reserved = remaining;
// //               const widthKey = shapeKey.slice(0, shapeKey.lastIndexOf("/"));
// //               widthEvaluations.set(widthKey, (widthEvaluations.get(widthKey) ?? 0) + reserved);
// //             }
// //           }
// //           let observed = 0;
// //           task.activeShards.add(shard.index);
// //           live(undefined, `正在搜索第 ${point.attempt + task.activeShards.size} 个布局`);
// //           const commit = (used: number, candidate: PlannerCandidate | null) => {
// //             if (!Number.isSafeInteger(used) || used < observed || used > remaining) throw new Error("Worker 尝试计数无效。");
// //             shard.attempts++;
// //             shard.nextVariant += parallel.count;
// //             shard.evaluations += used;
// //             if (shapeKey) {
// //               // 取消和初排拒绝也消耗一次派发机会，避免新最优使已派发的前缀重新抢占。
// //               shard.shapeVisits[shapeKey] = (shard.shapeVisits[shapeKey] ?? 0) + 1;
// //               const widthKey = shapeKey.slice(0, shapeKey.lastIndexOf("/"));
// //               widthVisits.set(widthKey, (widthVisits.get(widthKey) ?? 0) + 1);
// //               const charged = shard.shapeEvaluations ??= {};
// //               charged[shapeKey] = (charged[shapeKey] ?? 0) + used;
// //               widthEvaluations.set(widthKey, (widthEvaluations.get(widthKey) ?? 0) + used - reserved);
// //               reserved = 0;
// //             }
// //             shard.portfolio = portfolio.snapshot();
// //             shard.pendingCandidate = candidate;
// //             point.attempt++;
// //             point.evaluations += used;
// //             if (shard.index === gpuShard) gpuLaneEvaluations += used;
// //             remaining -= used;
// //             if (!signal.aborted) zeroAttempts = used === 0 ? zeroAttempts + 1 : 0;
// //             task.liveEvaluations.delete(shard.index);
// //             task.activeShards.delete(shard.index);
// //             live();
// //             persist(task);
// //           };
// //           try {
// //             const candidate = await laneWorker.build(selection.request, selection.variant, null, remaining,
// //               signal, (phase, message, count) => {
// //                 if (!Number.isSafeInteger(count) || count < observed || count > remaining) throw new Error("Worker 尝试计数无效。");
// //                 observed = count;
// //                 task.liveEvaluations.set(shard.index, count);
// //                 live(phase, message);
// //               }, selection.seed, selection.continuationStep, maximumArea, targetOutline, point.blueprintBaseline?.candidate.seed, sessionKey);
// //             commit(candidate.search.evaluations, canImprove(candidate) ? candidate : null);
// //           } catch (error) {
// //             if (signal.aborted) {
// //               // 包含零提案的取消也推进已派发序号，避免全局改进或恢复后重复随机轨迹。
// //               commit(error instanceof PlannerCandidateError ? error.search?.evaluations ?? observed : observed, null);
// //               break;
// //             } else if (error instanceof PlannerCandidateError) {
// //               const used = error.search?.evaluations ?? observed;
// //               // AI-CORRECTION 2026-10-02: 显式尺寸不合时跳过该批；连续零提案仍停止以免无限循环。
// //               // AI-REMOVED 2026-10-03:
// //               // Reason: 一次初排失败不能代表所有摆位失败。
// //               // Trigger: 环境设施位置与数量参与搜索。Evidence: eda2 的首轮固定坐标越界。
// //               // Replacement: commit 后继续领取其他变体，保留连续零提案的上限。
// //               // Risk: 不可行输入最多检查 64 次初排；Human Review: Required。
// //               // Original code:
// //               // if (used === 0 && !targetOutline) throw new Error(`当前布局无法启动搜索：${error.message}`);
// //               commit(used, null);
// //               // AI-REMOVED 2026-10-10:
// //               // Reason: 失败批次不能自行预订下一次尺寸机会。
// //               // Trigger: 用户要求两种任务均匀分配尺寸搜索机会。
// //               // Evidence: 产线 1M 最后阶段仅访问 66 个可选宽度中的前 12 个。
// //               // Replacement: 40k 连续批次完成后统一按宽度历史重新领取。
// //               // Risk: 调度次序改变；Human Review: Required。
// //               // Original code:
// //               // if (targetOutline && !error.search?.preparationRejected
// //               //   && error.search?.layoutBestCost !== undefined && used > 1) {
// //               //   const cost = error.search.layoutBestCost;
// //               //   continuations.set(laneWorker, { selection, outline: targetOutline, target: searchTarget(), sessionKey,
// //               //     slices: (continuation?.slices ?? 0) + 1, cost,
// //               //     stagnant: cost < (continuation?.cost ?? error.search.layoutInitialCost ?? Infinity) ? 0 : (continuation?.stagnant ?? 0) + 1 });
// //               // }
// //               lastFailure = error.message;
// //             // AI-REMOVED 2026-10-07:
// //             // Reason: 全局重调度需要独立取消，零提案也必须推进已派发序号。
// //             // Trigger: 用户要求新最优出现后立即取消旧批次并重新搜索。
// //             // Evidence: 原逻辑仅检查任务暂停，且零提案恢复旧序号。
// //             // Replacement: 上方 signal.aborted 分支；Risk: 取消批次计入布局次数；Human Review: Required。
// //             // Original code:
// //             // } else if (task.abort.signal.aborted) {
// //             //   if (observed > 0) commit(observed, null);
// //             //   else { portfolio.restore(before); task.liveEvaluations.delete(shard.index); task.activeShards.delete(shard.index); }
// //             //   break;
// //             } else {
// //               portfolio.restore(before);
// //               task.liveEvaluations.delete(shard.index);
// //               task.activeShards.delete(shard.index);
// //               throw error;
// //             }
// //           } finally {
// //             if (shapeKey) {
// //               task.activeShapes.delete(shapeKey);
// //               const widthKey = shapeKey.slice(0, shapeKey.lastIndexOf("/"));
// //               widthEvaluations.set(widthKey, (widthEvaluations.get(widthKey) ?? 0) - reserved);
// //             }
// //           }
// //           // AI-CORRECTION 2026-10-02: 广度轮换可能遇到多个固定设施无法容纳的盒子，按整轮计数。
// //           if (zeroAttempts >= 64) throw new Error(`连续 64 次初排未能启动搜索：${lastFailure ?? "未找到合法布局"}`);
// //         }
// //         // AI-REMOVED 2026-10-03:
// //         // Reason: 已结束计算的 Worker 不应占着通道等待串行仿真。
// //         // Trigger: 自动并发 0/1 抖动。Evidence: Windows 验证队列积压时所有通道空闲。
// //         // Replacement: verifying 分片集合与 claim 背压，末尾统一等待 verificationTail。
// //         // Risk: 取消必须同时结算验证与搜索。Human Review: Required
// //         // Original code:
// //         // if (shard.pendingCandidate !== null) await queueVerification(shard, portfolio);
// //         if (shard.pendingCandidate !== null) void queueVerification(shard, portfolio);
// //         await new Promise<void>(resolve => setTimeout(resolve, 0));
// //         break;
// //       }
// //       return quota - remaining;
// //     };
//     const lane = async (shard: PlannerShardCheckpoint, quota: number, laneWorker: ReturnType<typeof workerFor>,
//       repeatedContinuation: boolean, continuation: boolean, commitAfter?: Promise<void>) => {
//       const portfolio = task.portfolios.get(shard.index)!;
//       if (shard.pendingCandidate !== null) { if (commitAfter) await commitAfter; queueVerification(shard, portfolio); return 0; }
//       check(task);
//       const generation = parallel.dimensionSchedule!;
//       const schedule = repeatedContinuation ? parallel.repeatedSchedule! : generation;
//       const signal = searchAbort.signal;
//       const dimensionState = repeatedContinuation ? shard.repeated! : shard;
//       const cursor = dimensionState.dimensionCursor!;
//       const dimension = dimensionState.dimensions![cursor]!;
//       const { width, height } = dimension;
//       const targetOutline = { width, height, warehouseSide: dimension.warehouseSide, storageCount: dimension.storageCount };
//       const before = portfolio.snapshot();
//       const strategyKey = `${width}/${height}/${dimension.warehouseSide ?? "any"}/${dimension.storageCount ?? "any"}`;
//       const random = nextPlannerStrategy(point.randomSeed!, repeatedContinuation ? `repeated/${strategyKey}` : strategyKey,
//         (repeatedContinuation ? shard.repeated!.strategyStates : shard.strategyStates)?.[strategyKey]);
//       // 尺寸轮转与拓扑轮转独立；分片编号不能把输出方式永久锁在同一个变体。
//       // 订正 2026-10-11：整边模式先由分片确定口数，同口数内轮转产物组合，避免组合数量影响调度概率。
//       // AI-CORRECTION 2026-10-11：尺寸内独立抽样组合，冷启动与删减各自随机打乱后轮转；nextVariant 仅为派发身份。
//       const assigned = schedule.warehousePorts && dimension.storageCount !== undefined
//         ? warehouseCountRequest(task.file.request, schedule.warehousePorts, dimension.storageCount,
//           new PlannerRandom(random.strategy.outputSeed)) : undefined;
//       const firstSolution = !point.best && !task.file.request.blueprintSource;
//       if (firstSolution && random.strategy.restart && schedule.repeatedUnits && schedule.deviceArea !== undefined) {
//         quota = Math.min(quota, plannerAttemptBudget(schedule.deviceArea));
//       }
//       const selection = repeatedContinuation
//         ? { request: resolvePlannerAttempt(task.file.request, 0).request, seed: undefined, continuationStep: undefined }
//         : portfolio.next(shard.attempts, true, point.best ? rank(point.best.candidate) : undefined, assigned, random.strategy, firstSolution);
//       const partialPortfolio = !task.file.request.blueprintSource ? task.partialPortfolio ??= new PlannerPartialPortfolio() : undefined;
//       if (repeatedContinuation && repeatedBaseline?.candidate !== point.best!.candidate) {
//         repeatedBaseline = { candidate: point.best!.candidate,
//           seed: extractRepeatedPlannerSeed(workspace.registry, selection.request, point.best!.candidate.seed) };
//       }
//       // 2026-10-20：缩面积产生的部分布局也能跨批次累积；成果种子作为回退，独立重启继续绕过临时池。
//       const guidedSeed = repeatedContinuation ? undefined : partialPortfolio?.next(selection.request, targetOutline, random.strategy,
//         point.best ? point.best.candidate.metrics.area - 1 : undefined) ?? selection.seed;
//       const repetition = repeatedContinuation || firstSolution && !guidedSeed && !random.strategy.restart
//         ? repeatedPlannerRequest(selection.request, targetOutline) : null;
//       const repeatedSeed = repetition && !random.strategy.restart
//         ? partialPortfolio?.next(repetition.request, repetition, random.strategy) ?? (repeatedContinuation ? repeatedBaseline?.seed : undefined) : undefined;
//       const variant = shard.nextVariant;
//       // AI-REMOVED 2026-10-14:
//       // Reason: 单批结束后 variant 递增，旧会话身份永不再次领取，缓存四份完整搜索只能增加驻留。
//       // Trigger: Windows 高并发内存优化。
//       // Evidence: lane.commit 更新 nextVariant；本调度不发同身份的后续切片。
//       // Replacement: 下方 build 不请求跨批会话；显式切片调用者继续使用 PlannerSearchSessions。
//       // Risk: Low；搜索日程与本批计数不变。
//       // Human Review: Required
//       // Original code:
//       // const sessionKey = `${task.file.taskId}/${schedule.generation}/${shard.index}/${variant}`;
//       const shapeKey = schedule.warehousePorts ? `warehouse/${schedule.generation}/${dimension.storageCount}/${dimension.warehouseSide}`
//         : breadthOutlineKey(plannerOutputModeKey(selection.request.options), targetOutline);
//       let observed = 0, used = 0;
//       const batchStarted = performance.now();
//       let recorded = false;
//       task.activeShards.add(shard.index);
//       live(undefined, `正在搜索第 ${point.attempt + task.activeShards.size} 个布局`);
//       const commit = (count: number, candidate: PlannerCandidate | null, outcome: PlannerSearchOutcome,
//         statistics?: PlannerSearchStatistics, message?: string) => {
//         if (!Number.isSafeInteger(count) || count < observed || count > quota) throw new Error("Worker 尝试计数无效。");
//         recordPlannerSearch(failures, shard.index, outcome, count, performance.now() - batchStarted, targetOutline, statistics, message);
//         // 批次摘要已归入唯一统计块，待验收和最优候选不重复持久化，避免按分片复制诊断样本。
//         if (candidate) candidate.search.summary = undefined;
//         recorded = true;
//         used = count;
//         shard.attempts++;
//         shard.nextVariant += parallel.count;
//         if (repeatedContinuation) {
//           shard.repeated!.strategyStates[strategyKey] = random.state;
//           shard.repeated!.attempts++;
//           shard.repeated!.evaluations += used;
//         } else (shard.strategyStates ??= {})[strategyKey] = random.state;
//         if (continuation) shard.continuationEvaluations = (shard.continuationEvaluations ?? 0) + used;
//         continuationReservations.delete(shard.index);
//         shard.evaluations += used;
//         shard.shapeVisits[shapeKey] = (shard.shapeVisits[shapeKey] ?? 0) + 1;
//         const charged = shard.shapeEvaluations ??= {};
//         charged[shapeKey] = (charged[shapeKey] ?? 0) + used;
//         point.attempt++;
//         point.evaluations += used;
//         if (shard.index === gpuShard) gpuLaneEvaluations += used;
//         // 旧代只结算实际消耗；取消或暂停均不能提前跳过未完成的尺寸。
//         if (!signal.aborted && parallel.dimensionSchedule === generation) {
//           if (repeatedContinuation) shard.repeated!.dimensionCursor = (cursor + 1) % shard.repeated!.dimensions.length;
//           else shard.dimensionCursor = (cursor + 1) % shard.dimensions!.length;
//           shard.portfolio = portfolio.snapshot();
//           shard.pendingCandidate = candidate;
//           zeroAttempts = used === 0 ? zeroAttempts + 1 : 0;
//         } else if (parallel.dimensionSchedule === generation) portfolio.restore(before);
//         task.liveEvaluations.delete(shard.index);
//         task.activeShards.delete(shard.index);
//         live();
//         persist(task);
//       };
//       try {
//         const candidate = await laneWorker.build(selection.request, variant, null, quota, signal, (phase, message, count) => {
//           if (!Number.isSafeInteger(count) || count < observed || count > quota) throw new Error("Worker 尝试计数无效。");
//           observed = count;
//           task.liveEvaluations.set(shard.index, count);
//           live(phase, message);
//         }, guidedSeed, selection.continuationStep, schedule.targetArea - Number(!schedule.inclusive), targetOutline,
//         point.blueprintBaseline?.candidate.seed, undefined, random.strategy, firstSolution, repeatedSeed, repeatedContinuation);
//         // 同批搜索并行计算，成功与失败均按派发顺序采纳；下一批才读取更新后的指导池。
//         if (commitAfter) await commitAfter;
//         commit(candidate.search.evaluations, !signal.aborted && canImprove(candidate) ? candidate : null,
//           signal.aborted ? task.abort.signal.aborted ? "cancelled" : "superseded" : "candidate", candidate.search);
//       } catch (error) {
//         if (commitAfter) await commitAfter;
//         if (recorded) throw error;
//         if (signal.aborted) commit(error instanceof PlannerCandidateError ? error.search?.evaluations ?? observed : observed, null,
//           task.abort.signal.aborted ? "cancelled" : "superseded", error instanceof PlannerCandidateError ? error.search : undefined);
//         else if (error instanceof PlannerCandidateError) {
//           if (!point.best || repeatedContinuation || error.partialSeed
//             && error.partialSeed.width * error.partialSeed.height < point.best.candidate.metrics.area) partialPortfolio?.remember(error.partialSeed);
//           commit(error.search?.evaluations ?? observed, null, "failed", error.search, error.message);
//           lastFailure = error.message;
//         } else {
//           // 运行错误不改变原有提案结算规则；partial 标记此处仅有进度回报，不能视为完整搜索失败。
//           recordPlannerSearch(failures, shard.index, error instanceof PlanningBudgetExhausted ? "timeout" : "error",
//             observed, performance.now() - batchStarted, targetOutline, undefined, errorMessage(error));
//           if (parallel.dimensionSchedule === generation) portfolio.restore(before);
//           throw error;
//         }
//       } finally {
//         continuationReservations.delete(shard.index);
//         task.liveEvaluations.delete(shard.index);
//         task.activeShards.delete(shard.index);
//       }
//       // 至少让全部合法尺寸轮转一次，再判断初排连续失败，避免 64 次把长队列截断。
//       const nonempty = parallel.shards.filter(entry => owned.includes(entry.index) && entry.dimensions?.length);
//       const cycle = nonempty.length * Math.max(0, ...nonempty.map(entry => entry.dimensions!.length));
//       if (zeroAttempts >= Math.max(64, cycle * 4)) throw new Error(`连续初排未能启动搜索：${lastFailure}`);
//       if (shard.pendingCandidate !== null) queueVerification(shard, portfolio);
//       await new Promise<void>(resolve => setTimeout(resolve, 0));
//       return used;
//     };
//     try {
//       await initializeDimensions();
//       const concurrency = task.file.request.options.concurrency ?? 1;
//       if (task.file.request.options.gpu === true && owned.length > 1 && options.gpuLayout !== false && (options.gpuWorkerFactory
//         || (!options.worker && !options.workerFactory && typeof navigator !== "undefined" && "gpu" in navigator))) {
//         if (!options.gpuWorkerFactory) gpuPool = new PlannerGpuLayoutPool();
//         gpuWorker = options.gpuWorkerFactory?.() ?? new PlannerWorkerClient(true, () => gpuPool);
//       }
//       maximum = Math.min(owned.length, concurrency === "auto"
//         ? plannerConcurrencyLimit(options.resourceHints ?? browserPlannerResources()) : concurrency);
//       const capacityKey = `${maximum}/${plannerRequestKey(task.file.request)}`;
//       const started = performance.now();
//       const controller = concurrency === "auto" ? new PlannerAutomaticConcurrency(maximum, started, point.evaluations,
//         concurrencyMemory.read(`search/${capacityKey}`, started)) : null;
//       const verificationController = concurrency === "auto" ? new PlannerAutomaticConcurrency(maximum, started, 0,
//         concurrencyMemory.read(`verification/${capacityKey}`, started)) : null;
//       target = controller?.target ?? maximum;
//       verificationTarget = verificationController?.target ?? maximum;
//       // AI-REMOVED 2026-10-03: wake 移至验证队列同级，允许验证完成唤醒派发。
//       // Trigger: 验证与搜索解耦。Evidence: queueVerification.finally。Replacement: run 局部 wake。
//       // Risk: Low。Human Review: Required
//       // let wake: (() => void) | null = null;
//       const retire = () => {
//         for (const [index, current] of workers) if (index > 0 && !active.has(index)
//           && (index >= target || workers.size + verificationActive.size > maximum)) {
//           current.dispose(); workers.delete(index);
//         }
//       };
//       if (controller) {
//         let expected = performance.now() + 1000;
//         let pressure: PlannerConcurrencySample["pressure"];
//         const stopPressure = observePlannerPressure(value => { pressure = value; });
//         const timer = setInterval(() => {
//           const at = performance.now();
//           const lagMs = typeof document !== "undefined" && document.visibilityState !== "visible" ? 0 : Math.max(0, at - expected);
//           expected = at + 1000;
//           target = controller.observe({ at, lagMs, pressure, pendingVerifications,
//             activeWorkers: task.activeShards.size - Number(gpuShard !== null && task.activeShards.has(gpuShard)),
//             // GPU 代理次数不得诱导 CPU 缩容；只测 CPU 分片自己的评价与忙碌时间。
//             // AI-CORRECTION 2026-10-14：普通分片数值步骤可共享 GPU；以本池端到端进展选档，仍排除独立通道的进展。
//             evaluations: point.evaluations - gpuLaneEvaluations + [...task.liveEvaluations.values()].reduce((sum, value) => sum + value, 0)
//               - (gpuShard === null ? 0 : task.liveEvaluations.get(gpuShard) ?? 0),
//             busyMs: searchBusyMs + [...searchStarted.values()].reduce((sum, value) => sum + at - value, 0) });
//           verificationTarget = verificationController!.observe({ at, lagMs, pressure, pendingVerifications,
//             activeWorkers: verificationActive.size, evaluations: completedVerifications,
//             busyMs: verificationBusyMs + [...verificationActive.values()].reduce((sum, value) => sum + at - value, 0) });
//           retire(); wake?.();
//         }, 1000);
//         stopMonitoring = () => { clearInterval(timer); stopPressure(); };
//       }
//       const claim = () => {
//         // 队列有界，背压只暂停新批次；不把串行验收误报为整机 CPU 满载。
//         // 订正 2026-10-06：验证已可并行；高水位跟随共享上限，两个阶段分别测量吞吐。
//         if (searchAbort.signal.aborted || pendingVerifications >= Math.max(2, maximum)) return null;
//         const continued = owned.reduce((sum, index) => sum + (parallel.shards[index]!.continuationEvaluations ?? 0), 0);
//         const repeatedUsed = owned.reduce((sum, index) => sum + (parallel.shards[index]!.repeated?.evaluations ?? 0), 0);
//         const reservations = [...continuationReservations.values()];
//         const full = continued - repeatedUsed + reservations.filter(entry => !entry.repeated).reduce((sum, entry) => sum + entry.quota, 0);
//         const repeated = repeatedUsed + reservations.filter(entry => entry.repeated).reduce((sum, entry) => sum + entry.quota, 0);
//         const repeatedQuota = point.best && parallel.repeatedSchedule ? plannerRepeatedQuota(full, repeated, available) : 0;
//         for (const repeatedContinuation of repeatedQuota > 0 ? [true, false] : [false]) {
//           const next = repeatedContinuation ? parallel.nextRepeatedShard ?? 0 : parallel.nextShard;
//           const order = Array.from({ length: parallel.count }, (_, step) => (next + step) % parallel.count);
//           if (!repeatedContinuation && parallel.dimensionSchedule?.warehousePorts) order.sort((a, b) => {
//             const visits = (index: number) => {
//               const shard = parallel.shards[index]!, dimension = shard.dimensions?.[shard.dimensionCursor ?? 0];
//               return dimension ? shard.shapeVisits[`warehouse/${parallel.dimensionSchedule!.generation}/${dimension.storageCount}/${dimension.warehouseSide}`] ?? 0 : Infinity;
//             };
//             return visits(a) - visits(b);
//           });
//           for (const index of order) {
//             if (!owned.includes(index) || leased.has(index) || verifying.has(index)) continue;
//             const shard = parallel.shards[index]!;
//             if (repeatedContinuation && shard.pendingCandidate !== null) continue;
//             const schedule = repeatedContinuation ? parallel.repeatedSchedule! : parallel.dimensionSchedule!;
//             const dimensionState = repeatedContinuation ? shard.repeated : shard;
//             if (shard.pendingCandidate === null && (available <= 0 || !dimensionState?.dimensions?.length)) continue;
//             // 同一搜索阶段的额度和冷却周期不随硬件变化。
//             // 尾部预算分给尚空闲的执行通道，避免不足一批时被首个 Worker 独占。
//             // AI-CORRECTION 2026-10-10：只对已有最优均分，每份至少 5k（不足则取剩余额度）；冷启动仍按 20k 领批。
//   // AI-REMOVED 2026-10-10:
//   // Reason: 单次领取统一最多 X 次，不再按首解阶段或剩余通道动态放大。
//   // Trigger: 用户要求固定尺寸唯一归属 32 分片、跨领取轮转和验收后统一切换。
//   // Evidence: 旧调度每次临时选尺寸，旧任务回写可能覆盖新游标。
//   // Replacement: 本文件新尺寸调度
//   // Risk: 调度顺序与历史任务恢复语义变化；由分片及 Host 回归覆盖。
//   // Human Review: Required
//   // Original code:
//   //           const freeLanes = Math.max(1, target + Number(!!gpuWorker?.gpuAvailable && !!point.best) - active.size);
//   //           const quota = shard.pendingCandidate !== null ? 0 : Math.min(available, point.best
//   //             ? Math.min(40_000, Math.max(5_000, Math.ceil(available / freeLanes))) : 20_000);
//             // AI-CORRECTION 2026-10-20：单批加深后，小回合按并发上限限制领取量，避免先领的批次耗尽全部额度。
//             // 以整轮预算计算固定上限，保留至少一个基础批次的深度；不随尾部余额递减成大量微批次。
//             const quota = shard.pendingCandidate !== null ? 0 : Math.min(available, schedule.attemptsPerTask,
//               Math.max(PLANNER_DIMENSION_ATTEMPTS, Math.floor(task.remaining / maximum)),
//               repeatedContinuation ? repeatedQuota : Infinity);
//             available -= quota;
//             const continuation = point.best !== null && quota > 0;
//             if (continuation) continuationReservations.set(index, { repeated: repeatedContinuation, quota });
//             leased.add(index);
//             if (repeatedContinuation) parallel.nextRepeatedShard = (index + 1) % parallel.count;
//             else parallel.nextShard = (index + 1) % parallel.count;
//             return { shard, quota, repeatedContinuation, continuation };
//           }
//         }
//         return null;
//       };
//       // 同一批预算、分片租约与验证队列由主线程统一管理；缩容只阻止后续领批。
//       while (!task.abort.signal.aborted && !firstSolutionReached()) {
//         // 所有旧批次结算后才清空尺寸访问与更新种子，迟到回调不能写进新目标的记录。
//         // AI-CORRECTION 2026-10-10：仅更新种子和尺寸缓存，宽度访问历史保留，包含已取消批次。
// // AI-REMOVED 2026-10-10:
// // Reason: Dense 通过时同步作废并重建，空闲 Worker 无需等待全部旧搜索返回。
// // Trigger: 用户要求固定尺寸唯一归属 32 分片、跨领取轮转和验收后统一切换。
// // Evidence: 旧调度每次临时选尺寸，旧任务回写可能覆盖新游标。
// // Replacement: 本文件新尺寸调度
// // Risk: 调度顺序与历史任务恢复语义变化；由分片及 Host 回归覆盖。
// // Human Review: Required
// // Original code:
// //         if (searchAbort.signal.aborted && active.size === 0) {
// //           synchronizeSearch();
// //           searchAbort = new AbortController();
// //         }
//
//         if (deterministic) {
//           // 整批结算后按派发顺序验收，首解不会由机器上的完成先后决定。
//           while (!task.abort.signal.aborted && !firstSolutionReached() && verificationQueue.length > 0) {
//             const { shard, portfolio } = verificationQueue.shift()!;
//             try { await verify(shard, portfolio); }
//             finally { pendingVerifications--; verifying.delete(shard.index); }
//           }
//           if (firstSolutionReached()) break;
//         } else startVerifications();
//         retire();
//         let committed = Promise.resolve();
//         // 初排构造主要是 CPU 工作；已有可用种子后，GPU 专注不同尺寸上的独立续搜。
//         for (const index of [...(gpuWorker?.gpuAvailable && point.best ? [-1] : []), ...Array.from({ length: target }, (_, index) => index)]) {
//           if (index >= 0 && cpuActiveCount() + verificationActive.size >= maximum) break;
//           if (active.has(index)) continue;
//           const job = claim();
//           if (job === null) break;
//           if (index === -1) gpuShard = job.shard.index;
//           else searchStarted.set(index, performance.now());
//           const commitAfter = deterministic ? committed : undefined;
//           let releaseCommit = () => {};
//           if (deterministic) committed = new Promise<void>(resolve => { releaseCommit = resolve; });
//           // AI-REMOVED 2026-10-07:
//           // Reason: 结算必须与 commit 同步，否则异步唤醒间隙会污染 CPU 吞吐样本。
//           // Trigger: GPU 独立通道；Evidence: lane 内 commit 后仍有 await。
//           // Replacement: commit 中累计 gpuLaneEvaluations；Risk: Low；Human Review: Required
//           // Original code: const initialEvaluations = job.shard.evaluations;
//           const running = lane(job.shard, job.quota, index === -1 ? gpuWorker! : workerFor(index),
//             job.repeatedContinuation, job.continuation, commitAfter).then(used => {
//             // 2026-10-02：await 期间其他 Worker 会领取额度；必须在 await 返回后读取最新 available。
//             available += job.quota - used;
//           }).catch(error => {
//             if (interruption === null) interruption = error;
//             task.abort.abort();
//           }).finally(() => {
//             releaseCommit();
//             if (index === -1) gpuShard = null;
//             else searchBusyMs += performance.now() - searchStarted.get(index)!;
//             searchStarted.delete(index);
//             leased.delete(job.shard.index); active.delete(index); retire(); wake?.();
//           });
//           active.set(index, running);
//         }
//         if (active.size === 0 && pendingVerifications === 0) break;
//         if (deterministic) await Promise.allSettled(active.values());
//         else await new Promise<void>(resolve => { wake = resolve; });
//         wake = null;
//       }
//       await Promise.allSettled(active.values());
//       await settleVerifications();
//       if (controller && verificationController) {
//         concurrencyMemory.remember(`search/${capacityKey}`, controller.confirmedTarget, performance.now());
//         concurrencyMemory.remember(`verification/${capacityKey}`, verificationController.confirmedTarget, performance.now());
//       }
//       target = 1; retire();
//       // AI-REMOVED 2026-10-03:
//       // Reason: 固定 Promise 池无法在本轮运行中增减执行容量，也不能重新唤醒提前退出的空闲通道。
//       // Trigger: 用户授权自动 CPU 并发。
//       // Evidence: 原 workerCount 只在启动时读取，退出的循环不会在其他批次退还额度时恢复。
//       // Replacement: 上方动态派发循环，复用 claim、lane 和分片租约。
//       // Risk: 暂停、验证等待和计数守恒须回归验证。
//       // Human Review: Required
//       // Original code:
//       //       const outcomes = await Promise.allSettled(Array.from({ length: workerCount }, (_, workerIndex) => (async () => {
//       //         // AI-REMOVED 2026-10-02:
//       //         // Reason: 固定分片循环会阻止空闲 Worker 领取其他尺寸批次。
//       //         // Trigger: 用户要求多 Worker 在长宽比例广度上协同搜索。
//       //         // Evidence: 原循环把单个 Worker 固定到 owned 的模数子集。
//       //         // Replacement: claim 按全局剩余提案与空闲虚拟分片动态领取；Risk: 调度顺序改变；Human Review: Required。
//       //         // Original code:
//       //         // for (let offset = workerIndex; offset < owned.length; offset += workerCount) {
//       //         //   await lane(parallel.shards[owned[offset]!]!, quotas[offset]!, laneWorker);
//       //         // }
//       //         while (true) {
//       //           const job = claim();
//       //           if (job === null) break;
//       //           try {
//       //             const used = await lane(job.shard, job.quota, workerFor(workerIndex));
//       //             // 2026-10-02：await 期间其他 Worker 会领取额度；必须在 await 返回后读取最新 available。
//       //             available += job.quota - used;
//       //           }
//       //           finally { leased.delete(job.shard.index); }
//       //         }
//       //       })().catch(error => { if (interruption === null) interruption = error; task.abort.abort(); throw error; })));
//       //       void outcomes;
//       if (interruption !== null && !(interruption instanceof DOMException && interruption.name === "AbortError")) throw interruption;
//       publish(task, { status: idleStatus(), message: task.abort.signal.aborted ? "计算已暂停，可以继续。"
//         : point.best ? "本轮计算完成，可以预览、保存蓝图或继续计算。" : `本轮计算结束；${lastFailure}。可以继续计算。` });
//     } catch (error) {
//       publish(task, { status: error instanceof PlanningBudgetExhausted || error instanceof DOMException && error.name === "AbortError"
//         ? idleStatus() : "failed", message: error instanceof PlanningBudgetExhausted
//         ? "计算中断，检查点已保留，可以继续计算。" : errorMessage(error) });
//     } finally {
//       stopMonitoring();
//       if (active.size > 0 || pendingVerifications > 0) task.abort.abort();
//       await Promise.allSettled(active.values());
//       await settleVerifications();
//       gpuWorker?.dispose();
//       gpuPool?.dispose(); gpuPool = null;
//       for (const [index, current] of workers) if (index > 0) { current.dispose(); workers.delete(index); }
//       task.abort.signal.removeEventListener("abort", cancelSearch);
//       await settle(task);
//     }
//   }
//
//   // AI-REMOVED 2026-10-01:
//   // Reason: 单 Worker 顺序状态机改由统一分片执行器承担，避免浏览器和无头端计数与验收规则分叉。
//   // Trigger: 用户授权并发分片、协作计算和刷新检查点。
//   // Evidence: 旧 run 每轮只 await 一个 worker.build，无法同时运行 X 个分片；中途快照包含不可恢复的实时计数。
//   // Replacement: 本文件上方 run 与 prepareParallel。
//   // Risk: 多分片调度和验收队列需要回归验证。
//   // Human Review: Required
//   //
//   // Original code:
//   //   async function run(task: PlannerTask): Promise<void> {
//   //     const point = task.file.checkpoint;
//   //     const idleStatus = () => point.result !== null && point.savedBlueprintId === point.result.blueprint.blueprintId ? "completed" as const : "waiting" as const;
//   //     let lastFailure = "尚未找到通过验证的布局";
//   //     try {
//   //       while (task.remaining > 0 || point.pendingCandidate !== null) {
//   //         check(task);
//   //         const allowance = task.remaining;
//   //         let accounted = point.pendingCandidate !== null;
//   //         let observed = 0;
//   //         const account = (count: number) => {
//   //           if (!Number.isSafeInteger(count) || count < observed || count > allowance) throw new Error("Worker 提案计数无效。");
//   //           const delta = count - observed;
//   //           point.evaluations += delta; task.remaining -= delta; observed = count;
//   //           const round = point.evaluations - task.roundStartedEvaluations;
//   //           publish(task, { evaluatedProposals: point.evaluations, roundEvaluatedProposals: round,
//   //             estimatedProgress: Math.min(1, round / task.file.request.options.evaluationsPerRound) });
//   //         };
//   //         try {
//   //           if (point.pendingCandidate === null) {
//   //             const attempt = point.attempt++;
//   //             const selection = task.portfolio.next(attempt);
//   //             publish(task, { candidateCount: point.attempt, message: `正在搜索第 ${point.attempt} 个布局` });
//   //             point.pendingCandidate = await worker.build(selection.request, selection.variant,
//   //               null, allowance, task.abort.signal,
//   //               (phase, message, evaluations) => { account(evaluations); publish(task, { phase, message }); },
//   //               selection.seed, selection.continuationStep, selection.maximumArea);
//   //             const used = point.pendingCandidate.search.evaluations;
//   //             account(used);
//   //             accounted = true;
//   //             persist(task);
//   //           }
//   //           check(task);
//   //           const candidate = point.pendingCandidate;
//   //           const simulation = workspace.simulation;
//   //           if (simulation === null) throw new Error("仿真服务不可用。");
//   //           publish(task, { phase: "verification", message: "正在验证产量与循环运行" });
//   //           const report = await simulation.actions.runBlueprint(candidate.execution, task.abort.signal);
//   //           if (task.abort.signal.aborted) break;
//   //           if (report.status === "timeout") { lastFailure = "产量验证超时，检查点已保留"; break; }
//   //           point.pendingCandidate = null;
//   //           if (!meetsProductionTargets(task.file.request, report) || !meetsOperatingLimits(candidate.supplyAudit, report)) {
//   //             lastFailure = report.diagnostics.find(entry => entry.severity === "error")?.message ?? "布局实际产量未达到目标";
//   //             persist(task);
//   //             continue;
//   //           }
//   //           task.portfolio.remember(candidate.seed);
//   //           publish(task, { validatedCandidateCount: task.file.progress.validatedCandidateCount + 1, phase: "optimization" });
//   //           // AI-REMOVED 2026-09-30:
//   //           // Reason: 同面积优先减少输出箱，不能直接跳到物流成本。Trigger: 多线合箱需求。
//   //           // Evidence: 原选优不区分箱数。Replacement: comparePlannerRanks。
//   //           // Risk: 同面积结果可能改变。Human Review: Required。
//   //           // Original code:
//   //           // if (point.best === null || candidate.metrics.area < point.best.candidate.metrics.area
//   //           //   || (candidate.metrics.area === point.best.candidate.metrics.area
//   //           //     && (candidate.search.quality?.secondary ?? candidate.metrics.score)
//   //           //       < (point.best.candidate.search.quality?.secondary ?? point.best.candidate.metrics.score))) {
//   //           if (point.best === null || comparePlannerRanks({ area: candidate.metrics.area,
//   //             outputStashCount: candidate.search.quality?.outputStashCount, secondary: candidate.search.quality?.secondary ?? candidate.metrics.score },
//   //           { area: point.best.candidate.metrics.area, outputStashCount: point.best.candidate.search.quality?.outputStashCount,
//   //             secondary: point.best.candidate.search.quality?.secondary ?? point.best.candidate.metrics.score }) < 0) {
//   //             point.best = { candidate, report };
//   //             point.result = { taskId: task.file.taskId, blueprint: candidate.execution.blueprint, folderId: null,
//   //               metrics: candidate.metrics, connections: candidate.connections,
//   //               measuredOutputs: report.probes.filter(probe => task.file.request.plan.targets.some(target => target.itemId === probe.id))
//   //                 .map(probe => ({ itemId: probe.id, perMinute: probe.perMinute })),
//   //               warmupSeconds: candidate.execution.warmupSeconds, observationSeconds: report.observationSeconds, elapsedMs: elapsed(task) };
//   //             publish(task, { bestArea: candidate.metrics.area });
//   //           }
//   //           persist(task);
//   //         } catch (error) {
//   //           if (!accounted) {
//   //             const used = error instanceof PlannerCandidateError ? error.search?.evaluations ?? observed : observed;
//   //             account(used);
//   //             if (used === 0 && error instanceof PlannerCandidateError) throw new Error(`当前布局无法启动搜索：${error.message}`);
//   //           }
//   //           if (!(error instanceof PlannerCandidateError)) throw error;
//   //           lastFailure = error.message;
//   //           persist(task);
//   //         }
//   //         await new Promise<void>(resolve => setTimeout(resolve, 0));
//   //       }
//   //       publish(task, { status: idleStatus(), message: task.abort.signal.aborted ? "计算已暂停，可以继续。"
//   //         : point.best ? "本轮计算完成，可以预览、保存蓝图或继续计算。" : `本轮计算结束；${lastFailure}。可以继续计算。` });
//   //     } catch (error) {
//   //       publish(task, { status: task.abort.signal.aborted || error instanceof PlanningBudgetExhausted ? idleStatus() : "failed",
//   //         message: task.abort.signal.aborted ? "计算已暂停，可以继续。" : error instanceof PlanningBudgetExhausted
//   //           ? "计算中断，检查点已保留，可以继续计算。" : errorMessage(error) });
//   //     } finally { settle(task); }
//   //   }
//   function launch(task: PlannerTask, evaluations: number, concurrency: number | "auto" = task.file.request.options.concurrency ?? 1,
//     gpu = task.file.request.options.gpu ?? task.file.request.options.concurrency === "auto"): void {
//     if (state.activeTaskId !== null || importing) throw new Error("已有任务正在计算、保存或导入。");
//     // AI-REMOVED 2026-09-30:
//     // Reason: 改为提案预算与真实累计计数，预览保留任务窗口。
//     // Trigger: 用户批准本轮接口与交互调整。
//     // Evidence: 原实现使用时间截止或关闭任务面板。
//     // Replacement: src/blueprint-planner/blueprint-planner-host.ts
//     // Risk: Low。Human Review: Required
//     // Original code:
//     //     if (!Number.isFinite(budgetMs) || budgetMs <= 0) throw new Error("计算时间必须大于零。");
//
//     // AI-REMOVED 2026-10-21:
//     // Reason: 首解在任意整数次数结算，整万入口会丢弃累计预算的尾数。
//     // Trigger: 用户要求无论 20M 是否找到首解，均完整搜索至累计 50M。
//     // Evidence: v52 针剂只结算 49,991,359 次，剩余 8641 次被调用方取整丢弃。
//     // Replacement: 下方正安全整数校验；各 Worker 仍领取剩余预算内的额度。
//     // Risk: 小于默认单批额度的尾批必须完整结算。Human Review: Required
//     // Original code:
//     // if (!Number.isSafeInteger(evaluations) || evaluations < 10_000 || evaluations % 10_000 !== 0) throw new Error("尝试次数必须为不少于一万的整万数。");
//     if (!Number.isSafeInteger(evaluations) || evaluations <= 0) throw new Error("尝试次数必须为正安全整数。");
//     if (workspace.simulation === null) throw new Error("仿真服务不可用。");
//     if (typeof gpu !== "boolean") throw new Error("GPU 辅助计算选项必须为布尔值。");
//     validatePlannerTaskOptions({ ...task.file.request.options, evaluationsPerRound: evaluations, concurrency, gpu });
//     prepareParallel(task, concurrency);
//     task.file = { ...task.file, request: { ...task.file.request, options: { ...task.file.request.options, evaluationsPerRound: evaluations, gpu } } };
//     task.abort = new AbortController();
//     task.roundStartedEvaluations = task.file.checkpoint.evaluations;
//     task.remaining = Math.min(evaluations, options.roundLimit?.() ?? evaluations);
//     if (!Number.isSafeInteger(task.remaining) || task.remaining <= 0) throw new Error("剩余尝试次数无效。");
//     task.resumedAt = performance.now();
//     workspace.simulation.actions.stop();
//     latestId = task.file.taskId;
//     runInAction(() => { state.activeTaskId = task.file.taskId; });
//     const firstPlanningStart = !hasPlannerStarted(task.file.progress);
//     publish(task, { status: "running", planningStarted: true, message: "正在计算", estimatedProgress: 0, activeWorkerCount: 0,
//       evaluatedProposals: task.file.checkpoint.evaluations, roundEvaluatedProposals: 0 });
//     persist(task, firstPlanningStart);
//     task.running = Promise.resolve().then(() => run(task));
//   }
//
//   async function save(task: PlannerTask): Promise<void> {
//     if (state.activeTaskId !== null || task.running !== null || importing) throw new Error("请等待当前计算、保存或导入结束。");
//     const result = task.file.checkpoint.result;
//     if (result === null || result.blueprint.blueprintId === task.file.checkpoint.savedBlueprintId) throw new Error("当前没有可保存的新结果。");
//     runInAction(() => { state.activeTaskId = task.file.taskId; });
//     publish(task, { status: "saving", phase: "saving", message: "正在保存蓝图" });
//     try {
//       const { createBlueprintFolder, listBlueprintDirectory, saveBlueprintDocument } = await import("@/shared/storage/blueprint-storage");
//       const directory = await listBlueprintDirectory();
//       const folder = directory.folders.find(entry => entry.name === "自动规划") ?? await createBlueprintFolder({ name: "自动规划" });
//       if (folder === null) throw new Error("无法创建自动规划文件夹。");
//       const saved = await saveBlueprintDocument(result.blueprint, { parentFolderId: folder.folderId });
//       if (saved === null) throw new Error("蓝图保存失败，请重试。");
//       task.file.checkpoint.result = { ...result, folderId: folder.folderId };
//       task.file.checkpoint.savedBlueprintId = result.blueprint.blueprintId;
//       publish(task, { status: "completed", message: "蓝图已保存到用户蓝图/自动规划" });
//     } catch (error) {
//       publish(task, { status: "save-failed", message: errorMessage(error) });
//       throw error;
//     } finally { await settle(task); }
//   }
//
//   const recognitionRuntime = (file: ReturnType<typeof parseRecognitionTaskFile>): BlueprintRecognitionTask => ({
//     file, abort: new AbortController(), resumedAt: null, running: null,
//   });
//   const inspectReport = async (input: import("@/domain/blueprint-planner").BlueprintPlannerBlueprintInput, signal?: AbortSignal) => {
//     if (!workspace.simulation) throw new Error("仿真服务不可用。");
//     input = excludeDisconnectedBlueprintPipes(workspace.registry, input).input;
//     if (!input.blueprint.entityOrder.length) throw new Error("排除内部断连管道后没有可识别的设备。");
//     return workspace.simulation.actions.runBlueprint({ blueprint: input.blueprint, activeActivityIds: input.activeActivityIds,
//       engine: { kind: "dense-v2", ticksPerSecond: 2 },
//       scene: { externalEntities: [], externalSlotLinks: [], initialSlots: [], powerMode: "infinite" }, probes: [],
//       warmupSeconds: 0, observationSeconds: 0.5, inventorySampleCount: 2, maxWallTimeMs: 30_000, collectAnalysis: true },
//       AbortSignal.any([restorationAbort.signal, ...signal ? [signal] : []]));
//   };
//   async function runRecognition(task: BlueprintRecognitionTask, inspectOnly: boolean, signal?: AbortSignal): Promise<void> {
//     assertReady();
//     if (state.activeTaskId !== null || importing || task.running !== null) throw new Error("已有任务正在计算、保存或导入。");
//     task.abort = new AbortController();
//     const combined = AbortSignal.any([restorationAbort.signal, task.abort.signal, ...signal ? [signal] : []]);
//     const id = task.file.taskId;
//     task.resumedAt = performance.now(); latestId = id;
//     runInAction(() => { state.activeTaskId = id; });
//     publish(task, { status: "running", message: "正在检查蓝图边界。" });
//     persist(task);
//     const operation = async () => {
//       try {
//         combined.throwIfAborted();
//         let request = task.file.request;
//         const initial = await inspectReport(request.input, combined);
//         combined.throwIfAborted();
//         if (!initial.analysis || initial.status !== "completed") throw new Error(initial.diagnostics[0]?.message ?? "无法解析蓝图。");
//         const detected = inspectBlueprintBoundaries(workspace.registry, request.input.blueprint, initial.analysis, request.input.activeActivityIds);
//         if (request.detectedBoundaries !== null && JSON.stringify(detected) !== JSON.stringify(request.detectedBoundaries)) {
//           throw new Error("原图的边界或固定物品与任务不一致，请重新创建识别任务。");
//         }
//         if (request.detectedBoundaries === null) {
//           const configured = new Map(request.input.boundaries.map(boundary => [blueprintBoundaryKey(boundary), boundary]));
//           if ([...configured.keys()].some(key => !detected.some(boundary => blueprintBoundaryKey(boundary) === key))) throw new Error("任务包含原图中不存在的边界。");
//           request = { ...request, detectedBoundaries: detected,
//             input: { ...request.input, boundaries: detected.map(boundary => boundary.itemId !== null ? boundary
//               : { ...boundary, itemId: configured.get(blueprintBoundaryKey(boundary))?.itemId ?? null }) } };
//           task.file = { ...task.file, request, checkpoint: { ...task.file.checkpoint, step: "inputs" } };
//           parseRecognitionTaskFile(snapshot(task), workspace.registry);
//           persist(task); await writes; combined.throwIfAborted(); notify();
//         }
//         if (inspectOnly) {
//           publish(task, { status: "waiting", message: "边界检查完成，可以确认输入并识别蓝图。" });
//           return;
//         }
//         const unknownInputs = request.input.boundaries.filter(boundary => boundary.direction === "input" && !boundary.itemId);
//         if (unknownInputs.length) throw new Error(`请补全输入物品：${unknownInputs.map(boundary => boundary.entityId).join("、")}。`);
//         if (!request.input.boundaries.length) throw new Error("蓝图没有可识别的外部边界。");
//         const outputsResolved = task.file.checkpoint.step === "verification";
//         if (!outputsResolved) task.file.checkpoint.step = "outputs";
//         publish(task, { message: outputsResolved ? "正在恢复产率验证。" : "正在自动识别出口物品。" }); persist(task); await writes; combined.throwIfAborted();
//         let boundaries = outputsResolved ? [...request.input.boundaries] : inspectBlueprintBoundaries(workspace.registry, request.input.blueprint, initial.analysis,
//           request.input.activeActivityIds, request.input.boundaries);
//         // 静态传播不足时先观察真实生产；最终产率仍由完整持续收货场景验证。
//         if (boundaries.some(boundary => boundary.direction === "output" && !boundary.itemId)) {
//           const discoveryInput = { ...request.input, boundaries };
//           const discovery = withBlueprintConverterStartup(workspace.registry, discoveryInput, request.options, initial.analysis,
//             blueprintRecognitionScene(workspace.registry, discoveryInput, request.input.blueprint, 30, true));
//           const observed = await workspace.simulation!.actions.runBlueprint(discovery, combined);
//           combined.throwIfAborted();
//           if (observed.status !== "completed" || !observed.analysis) throw new Error("出口发现未完成，请继续识别。");
//           boundaries = inspectBlueprintBoundaries(workspace.registry, request.input.blueprint, observed.analysis,
//             request.input.activeActivityIds, boundaries);
//         }
//         const unresolved = boundaries.filter(boundary => !boundary.itemId);
//         if (unresolved.length) throw new Error(`无法确定出口物品：${unresolved.map(boundary => {
//           const entity = request.input.blueprint.entities[boundary.entityId]!;
//           return `${entity.id} (${entity.position.x}, ${entity.position.y})`;
//         }).join("、")}。请检查上游配方、供料或混带。`);
//         request = { ...request, input: { ...request.input, boundaries } };
//         task.file = { ...task.file, request, checkpoint: { ...task.file.checkpoint, step: "verification" } };
//         publish(task, { message: "正在验证持续净产率。" }); persist(task); await writes; combined.throwIfAborted();
//         const execution = withBlueprintConverterStartup(workspace.registry, request.input, request.options, initial.analysis,
//           blueprintRecognitionScene(workspace.registry, structuredClone(request.input)));
//         const report = await workspace.simulation!.actions.runBlueprint(execution, combined);
//         combined.throwIfAborted();
//         const identified = identifyBlueprintNetwork(workspace.registry, request.input, request.options, execution, report);
//         // AI-REMOVED 2026-10-11:
//         // Reason: 识别成功与首次规划前修改摆放规则必须共用基线和保底结果构建。
//         // Trigger: 用户要求识别后摆放规则可编辑，首次开始规划时锁定。
//         // Evidence: 原构建内嵌于识别流程，选项变化后种子指纹和保底规则会失效。
//         // Replacement: 本文件 createBlueprintPlanningFile。
//         // Risk: 规则改变后不合规保底结果被撤下，原图与产率报告保留。Human Review: Required
//         // Original code:
//         // assertPlannerCandidateBounds(workspace.registry, identified.candidate);
//         // const file = createTaskFile(identified.request, id), baseline = { candidate: identified.candidate, report };
//         // const requiresTankConstruction = request.options.converterStartup === "tank" && Boolean(execution.scene.scheduledSlots?.length);
//         // const baselineNetwork = restorePlannerSeed(workspace.registry, identified.request, identified.candidate.seed!).network;
//         // const boundary = new PlannerBoundary(workspace.registry, baselineNetwork, identified.candidate.metrics);
//         // const invalidPorts = identified.request.options.warehousePortPlacement !== "any" && boundary.resolve(baselineNetwork.nodes.map(node => ({ ...node.entity.position, rotation: node.entity.rotation }))).violations > 0;
//         // const best = requiresTankConstruction || invalidPorts ? null : structuredClone(baseline);
//         // // 保底结果也作为独立交付副本；保存到自动规划不能改写原蓝图库记录。
//         // // 订正 2026-10-09：借一次补料识别的携罐任务只有产率参考，先完成实体启动罐再进入最佳结果。
//         // if (best) best.candidate.execution.blueprint.blueprintId = createUuid();
//         // const planning = materialize({ ...file, checkpoint: { ...emptyPlannerCheckpoint(), blueprintBaseline: baseline, best,
//         //   portfolio: new PlannerSearchPortfolio(identified.request, best?.candidate.seed).snapshot(),
//         //   result: best ? { taskId: id, blueprint: best.candidate.execution.blueprint, folderId: null, metrics: identified.candidate.metrics, connections: [],
//         //     measuredOutputs: identified.request.plan.targets, warmupSeconds: execution.warmupSeconds,
//         //     observationSeconds: report.observationSeconds, elapsedMs: elapsed(task) } : null },
//         //   progress: { ...file.progress, startedAt: task.file.progress.startedAt, elapsedMs: elapsed(task),
//         //     message: withBlueprintDisconnectionWarning(workspace.registry, request.input, requiresTankConstruction
//         //       ? "蓝图产率已识别，开始优化后将构建自启动供气。" : "蓝图识别完成，可以开始优化。"), bestArea: best ? identified.candidate.metrics.area : null,
//         //     areaHistory: best ? [{ evaluatedProposals: 0, bestArea: identified.candidate.metrics.area }] : [] } });
//         const planning = materialize(createBlueprintPlanningFile(identified.request, { candidate: identified.candidate, report },
//           { ...task.file.progress, elapsedMs: elapsed(task) }, task.file.checkpoint.randomSeed));
//         await writes; combined.throwIfAborted();
//         pendingWrites.delete(task); recognitionTasks.delete(id); tasks.set(id, planning);
//         persist(planning); await writes; notify();
//       } catch (error) {
//         publish(task, { status: combined.aborted ? "cancelled" : "failed", message: combined.aborted
//           ? "识别已暂停，原图和已完成阶段已保留，可以继续识别。" : errorMessage(error) });
//         throw error;
//       } finally {
//         if (recognitionTasks.has(id)) {
//           publish(task, { estimatedProgress: null, activeWorkerCount: 0 });
//           task.resumedAt = null; persist(task); await writes;
//         }
//         task.running = null;
//         if (state.activeTaskId === id) runInAction(() => { state.activeTaskId = null; });
//         notify();
//       }
//     };
//     task.running = Promise.resolve().then(operation);
//     return task.running;
//   }
//
// // AI-REMOVED 2026-10-09:
// // Reason: 迁移只在页面启动执行，运行期通过刷新重建工作台。
// // Trigger: 用户要求迁移仅做 JSON 转换，移除仿真验收与运行态恢复。
// // Evidence: REQ-041 启动、输入采纳与任务恢复调用链。
// // Replacement: reportStorageFailure
// // Risk: 运行中接收旧数据将刷新页面，仿真保持停止。
// // Human Review: Required
// // Original code:
// //   let taskLoadError: unknown = null;
//   const loadStoredTasks = () => storage === null ? Promise.resolve() : storage.load().then(async files => {
//     if (disposed) return;
//     for (const record of await storage.loadQuarantined?.() ?? []) {
//       if (disposed) return;
//       let file = record.sourceValue as BlueprintPlannerTaskFile;
//       if (typeof record.sourceValue === "string") {
//         try { file = JSON.parse(record.sourceValue) as BlueprintPlannerTaskFile; }
//         catch { /* 非法 JSON 原文仍可导出，不能因展示失败阻止其他任务加载。 */ }
//       }
//       retainBlocked(file, record.message, record.taskId);
//       latestId = record.taskId;
//     }
//     for (const file of files) {
//       try {
//         if (file.request && isBlueprintRecognitionRequest(file.request)) {
//           const task = recognitionRuntime(parseRecognitionTaskFile(file, workspace.registry));
//           if (task.file.progress.status === "running") task.file = { ...task.file,
//             progress: { ...task.file.progress, status: "waiting",
//               message: withBlueprintDisconnectionWarning(workspace.registry, task.file.request.input, "识别任务已恢复，可以继续识别。") } };
//           recognitionTasks.set(file.taskId, task); latestId = file.taskId;
//           if (JSON.stringify(task.file) !== JSON.stringify(file)) persist(task);
//           continue;
//         }
// // AI-REMOVED 2026-10-09:
// // Reason: 迁移只在页面启动执行，运行期通过刷新重建工作台。
// // Trigger: 用户要求迁移仅做 JSON 转换，移除仿真验收与运行态恢复。
// // Evidence: REQ-041 启动、输入采纳与任务恢复调用链。
// // Replacement: deferTask；用户操作时 restoreDeferred
// // Risk: 运行中接收旧数据将刷新页面，仿真保持停止。
// // Human Review: Required
// // Original code:
// //         const task = hasDataMigrationController() ? materialize(parsePlannerTaskFile(file, workspace.registry)) : await restore(file);
// //         if (["running", "saving"].includes(task.file.progress.status)) task.file = { ...task.file,
// //           progress: { ...task.file.progress, status: "waiting", message: "计算已恢复，可以继续。", estimatedProgress: null } };
// //         tasks.set(file.taskId, task);
// //         latestId = file.taskId;
// //         if (file.algorithmVersion !== task.file.algorithmVersion) persist(task);
//         deferTask(file);
//         latestId = file.taskId;
//       // AI-REMOVED 2026-09-30:
//       // Reason: 任务不兼容不是数据库故障。Trigger: 旧算法任务触发全局红条。
//       // Evidence: eda-task-restore 日志。Replacement: retainBlocked。
//       // Risk: Low。Human Review: Required
//       // Original code:
//       // } catch (error) { reportStorageFailure("eda-task-restore", error); }
//       } catch (error) { if (disposed) return; retainBlocked(file, error); latestId = file.taskId; }
//     }
//   }).catch(error => { reportStorageFailure("eda-task-load", error); }).finally(() => { loaded = true; notify(); });
//   const ready = loadStoredTasks();
//
// // AI-REMOVED 2026-10-09:
// // Reason: 迁移只在页面启动执行，运行期通过刷新重建工作台。
// // Trigger: 用户要求迁移仅做 JSON 转换，移除仿真验收与运行态恢复。
// // Evidence: REQ-041 启动、输入采纳与任务恢复调用链。
// // Replacement: 下方 importTaskFile：读取 JSON、独立编号和持久化，恢复延后
// // Risk: 运行中接收旧数据将刷新页面，仿真保持停止。
// // Human Review: Required
// // Original code:
// //   const importTaskFile = async (file: BlueprintPlannerTaskFile, duringMigration = false): Promise<string> => {
// //         if (state.activeTaskId !== null || importing) throw new Error("已有任务正在计算、保存或导入。");
// //         importing = true;
// //         try {
// //           await ready;
// //           if (!duringMigration) assertReady();
// //           const original = file;
// //           let task: PlannerTask | BlueprintRecognitionTask;
// //           try { file = migrateTaskBlueprintSchemas(original);
// //             task = file?.request && isBlueprintRecognitionRequest(file.request)
// //             ? recognitionRuntime(parseRecognitionTaskFile(file, workspace.registry)) : await restore(file); } catch (error) {
// //             if (disposed) throw error;
// //             if (!original || typeof original !== "object" || typeof original.taskId !== "string" || !original.taskId) throw error;
// //             const id = createUuid();
// //             const retained = { ...structuredClone(original), taskId: id };
// //             // 独立导入的编号须同步内部引用，否则原文导出后仍会因编号不匹配而无法重试恢复。
// //             if (retained.progress && typeof retained.progress === "object" && !Array.isArray(retained.progress)) {
// //               retained.progress = { ...retained.progress, taskId: id };
// //             }
// //             const point = retained.checkpoint;
// //             if (point && typeof point === "object" && "result" in point && point.result
// //               && typeof point.result === "object" && !Array.isArray(point.result)) Object.assign(point.result, { taskId: id });
// //             if (storage?.saveQuarantined) await storage.saveQuarantined({ taskId: id, sourceKey: id, sourceValue: retained,
// //               message: errorMessage(error), migrationVersion: EDA_MIGRATION_VERSION });
// //             else await storage?.save(retained);
// //             retainBlocked(retained, error);
// //             latestId = id;
// //             notify();
// //             return id;
// //           }
// //           // 导入始终创建独立任务，不能覆盖正在计算的同名任务或本机历史。
// //           // AI-CORRECTION 2026-10-05：活动任务存在时禁止导入；导入提交前也禁止启动、续算和保存。
// //           const id = createUuid();
// //           if (!("portfolio" in task)) {
// //             task.file = { ...task.file, taskId: id, progress: { ...task.file.progress, taskId: id, status: "waiting",
// //               message: withBlueprintDisconnectionWarning(workspace.registry, task.file.request.input, "识别任务已导入，可以继续识别。"), estimatedProgress: null } };
// //             await storage?.save(snapshot(task)); recognitionTasks.set(id, task); latestId = id; notify(); return id;
// //           }
// //           task.file = { ...task.file, taskId: id, progress: { ...task.file.progress, taskId: id, status: "waiting",
// //             message: file.algorithmVersion === task.file.algorithmVersion ? "任务已导入，可以继续计算。" : task.file.progress.message, estimatedProgress: null } };
// //           const result = task.file.checkpoint.result;
// //           const blueprint = task.file.checkpoint.best?.candidate.execution.blueprint;
// //           if (blueprint) {
// //             const best = task.file.checkpoint.best!.candidate;
// //             const previousTarget = candidateSearchTarget(best);
// //             blueprint.blueprintId = createUuid();
// //             const target = candidateSearchTarget(best);
// //             // 导入创建独立身份，但对应当前最优的已完成搜索机会仍然有效。
// //             for (const shard of task.file.checkpoint.parallel?.shards ?? []) {
// //               if (shard.searchTarget === previousTarget) shard.searchTarget = target;
// //             }
// //           }
// //           const pendingBlueprint = task.file.checkpoint.pendingCandidate?.execution.blueprint;
// //           if (pendingBlueprint && pendingBlueprint !== blueprint) pendingBlueprint.blueprintId = createUuid();
// //           if (result !== null) task.file.checkpoint.result = { ...result, taskId: id, folderId: null,
// //             blueprint: { ...result.blueprint, blueprintId: blueprint!.blueprintId } };
// //           task.file.checkpoint.savedBlueprintId = null;
// //           await storage?.save(snapshot(task));
// //           tasks.set(id, task);
// //           latestId = id;
// //           notify();
// //           return id;
// //         } finally { importing = false; }
// //   };
// //
// //   const taskNeedsMigration = (file: BlueprintPlannerTaskFile): boolean => {
// //     try {
// //       return file.algorithmVersion !== (isBlueprintRecognitionRequest(file.request) ? BLUEPRINT_RECOGNITION_VERSION : PLANNER_ALGORITHM_VERSION)
// //         || createStableJsonHash(file) !== createStableJsonHash(migrateTaskBlueprintSchemas(file));
// //     } catch {
// //       // 无法预检的输入交给 importTaskFile 保留原件；预检异常不能冻结已打开的仿真工作台。
// //       return false;
// //     }
// //   };
//   const importTaskFile = async (source: BlueprintPlannerTaskFile): Promise<string> => {
//     await ready; assertReady();
//     if (state.activeTaskId !== null || importing) throw new Error("已有任务正在计算、保存或导入。");
//     if (!source || source.formatVersion !== 1 || !source.taskId) throw new Error("任务文件格式无效。");
//     importing = true;
//     try {
//       const id = createUuid();
//       const input = clonePlannerTask(source, workspace.registry);
//       let file: BlueprintPlannerTaskFile = { ...input, taskId: id,
//         progress: { ...source.progress, taskId: id, status: "waiting" as const, activeWorkerCount: 0 } };
//       const point = file.checkpoint as PlannerCheckpoint;
//       // 2026-10-15：旧版计算字段保持不透明，导入不能先按当前分片或候选结构访问再等待重置。
//       const currentAlgorithm = file.algorithmVersion === PLANNER_ALGORITHM_VERSION;
//       // 无种子的旧草稿也在改名之前固定原身份；下载再导入不会把本机新 ID 混入随机流。
//       if (currentAlgorithm && point && point.randomSeed === undefined) point.randomSeed = plannerRandomSeed(`${point.parallel?.originTaskId ?? source.taskId}/${PLANNER_ALGORITHM_VERSION}`);
//       if (file.request && typeof file.request === "object" && isBlueprintRecognitionRequest(file.request)
//         && point && point.randomSeed === undefined) point.randomSeed = plannerRandomSeed(`${source.taskId}/${file.algorithmVersion}`);
//       if (point?.result) point.result = { ...point.result, taskId: id, folderId: null };
//       if (point && "savedBlueprintId" in point) point.savedBlueprintId = null;
//       const best = point?.best?.candidate;
//       if (best) {
//         const previousTarget = candidateSearchTarget(best);
//         best.execution.blueprint.blueprintId = createUuid();
//         const target = candidateSearchTarget(best);
//         for (const shard of currentAlgorithm ? point.parallel?.shards ?? [] : []) if (shard.searchTarget === previousTarget) shard.searchTarget = target;
//         if (point.result) point.result = { ...point.result, blueprint: { ...point.result.blueprint,
//           blueprintId: best.execution.blueprint.blueprintId } };
//       }
//       if (currentAlgorithm && point?.pendingCandidate) point.pendingCandidate.execution.blueprint.blueprintId = createUuid();
//       let requiresMigration = false;
//       try {
//         requiresMigration = createStableJsonHash(file) !== createStableJsonHash(migrateTaskBlueprintSchemas(file));
//       } catch (error) {
//         if (storage?.saveQuarantined) await storage.saveQuarantined({ taskId: id, sourceKey: id, sourceValue: file,
//           message: errorMessage(error), migrationVersion: EDA_MIGRATION_VERSION });
//         else await storage?.save(file);
//         retainBlocked(file, error); latestId = id; notify(); return id;
//       }
//       const saveInput = async () => { await storage?.save(file); };
//       if (requiresMigration && hasDataMigrationController()) {
//         await adoptIncomingDataAndReload([{ label: "计算任务", run: saveInput }]);
//         return id;
//       }
//       if (requiresMigration) file = migrateTaskBlueprintSchemas(file);
//       await saveInput();
//       if (isBlueprintRecognitionRequest(file.request)) {
//         recognitionTasks.set(id, recognitionRuntime(parseRecognitionTaskFile(file, workspace.registry)));
//       } else deferTask(file, (currentAlgorithm ? (file.checkpoint as PlannerCheckpoint)?.parallel?.originTaskId : undefined) ?? source.taskId);
//       latestId = id; notify();
//       return id;
//     } finally { importing = false; }
//   };
//
//   const host: BlueprintPlannerHost = {
// // AI-REMOVED 2026-10-09:
// // Reason: 迁移只在页面启动执行，运行期通过刷新重建工作台。
// // Trigger: 用户要求迁移仅做 JSON 转换，移除仿真验收与运行态恢复。
// // Evidence: REQ-041 启动、输入采纳与任务恢复调用链。
// // Replacement: whenSettled；不再装配迁移生命周期
// // Risk: 运行中接收旧数据将刷新页面，仿真保持停止。
// // Human Review: Required
// // Original code:
// //     async pauseForMigration() {
// //       await ready;
// //       if (taskLoadError !== null) throw taskLoadError;
// //       const active = [...tasks.values(), ...recognitionTasks.values()];
// //       for (const task of active) task.abort.abort();
// //       await Promise.all(active.map(task => task.running?.catch(error => {
// //         if (!task.abort.signal.aborted) throw error;
// //       })));
// //       flushWrite?.();
// //       await writes;
// //       if (migrationWriteErrors.size > 0) throw migrationWriteErrors.values().next().value;
// //     },
// //     async reloadAfterMigration() {
// //       tasks.clear(); recognitionTasks.clear(); blockedTasks.clear();
// //       loaded = false;
// //       await loadStoredTasks();
// //       if (taskLoadError !== null) throw taskLoadError;
// //       flushWrite?.();
// //       await writes;
// //       if (migrationWriteErrors.size > 0) throw migrationWriteErrors.values().next().value;
// //     },
//     async whenSettled() {
//       await ready;
//       await deferredOperation;
//       await Promise.all([...tasks.values(), ...recognitionTasks.values()].map(task => task.running));
//       flushWrite?.();
//       await writes;
//     },
//     state,
//     actions: {
// // AI-REMOVED 2026-10-07:
// // Reason: 识别在现有任务内执行，并自动推断出口、保留暂停或失败状态。
// // Trigger: 用户要求识别任务可恢复、自动识别出口与预览联动。
// // Evidence: 原实现只在识别成功后建任务，边界必须全部手动补齐。
// // Replacement: src/blueprint-planner/blueprint-planner-host.ts runRecognition
// // Risk: 已保存规划任务保留原有格式和验收；Human Review: Required
// // Original code:
// //       async inspectBlueprint(blueprint, activeActivityIds, signal) {
// //         await ready; assertReady();
// //         if (state.activeTaskId !== null || importing) throw new Error("已有任务正在计算、保存或导入。");
// //         signal?.throwIfAborted();
// //         try {
// //           if (!workspace.simulation) throw new Error("仿真服务不可用。");
// //           const report = await workspace.simulation.actions.runBlueprint({ blueprint, activeActivityIds,
// //             engine: { kind: "dense-v2", ticksPerSecond: 2 },
// //             scene: { externalEntities: [], externalSlotLinks: [], initialSlots: [], powerMode: "infinite" }, probes: [],
// //             warmupSeconds: 0, observationSeconds: 0.5, inventorySampleCount: 2, maxWallTimeMs: 30_000, collectAnalysis: true },
// //           AbortSignal.any([restorationAbort.signal, ...signal ? [signal] : []]));
// //           if (!report.analysis) throw new Error(report.diagnostics[0]?.message ?? "无法解析蓝图。");
// //           return inspectBlueprintBoundaries(workspace.registry, blueprint, report.analysis, activeActivityIds);
// //         } finally { signal?.throwIfAborted(); }
// //       },
// //       async identifyBlueprint(input, inputOptions, signal) {
// //         input = structuredClone(input); inputOptions = structuredClone(inputOptions);
// //         const boundaries = await host.actions.inspectBlueprint(input.blueprint, input.activeActivityIds, signal);
// //         if (boundaries.length !== input.boundaries.length || boundaries.some(boundary => {
// //           const configured = input.boundaries.find(entry => blueprintBoundaryKey(entry) === blueprintBoundaryKey(boundary));
// //           return !configured?.itemId || boundary.itemId !== null && boundary.itemId !== configured.itemId || configured.kind !== boundary.kind;
// //         })) throw new Error("请补全所有边界物品，并保留蓝图中已有的物品配置。");
// //         assertReady();
// //         if (state.activeTaskId !== null || importing) throw new Error("已有任务正在计算、保存或导入。");
// //         importing = true;
// //         try {
// //           if (!workspace.simulation) throw new Error("仿真服务不可用。");
// //           const execution = blueprintRecognitionScene(workspace.registry, structuredClone(input));
// //           const report = await workspace.simulation.actions.runBlueprint(execution,
// //             AbortSignal.any([restorationAbort.signal, ...signal ? [signal] : []]));
// //           const identified = identifyBlueprintNetwork(workspace.registry, input, inputOptions, execution, report);
// //           assertPlannerCandidateBounds(workspace.registry, identified.candidate);
// //           const file = createTaskFile(identified.request), id = file.taskId;
// //           const baseline = { candidate: identified.candidate, report };
// //           const best = structuredClone(baseline);
// //           // 保底结果也作为独立交付副本；保存到自动规划不能改写原蓝图库记录。
// //           best.candidate.execution.blueprint.blueprintId = createUuid();
// //           const task = materialize({ ...file, checkpoint: { ...emptyPlannerCheckpoint(), blueprintBaseline: baseline, best,
// //             portfolio: new PlannerSearchPortfolio(identified.request, identified.candidate.seed).snapshot(),
// //             result: { taskId: id, blueprint: best.candidate.execution.blueprint, folderId: null, metrics: identified.candidate.metrics, connections: [],
// //               measuredOutputs: identified.request.plan.targets, warmupSeconds: execution.warmupSeconds,
// //               observationSeconds: report.observationSeconds, elapsedMs: report.elapsedMs } },
// //             progress: { ...file.progress, message: "蓝图识别完成，可以开始优化。", bestArea: identified.candidate.metrics.area,
// //               areaHistory: [{ evaluatedProposals: 0, bestArea: identified.candidate.metrics.area }] } });
// //           tasks.set(id, task); latestId = id; persist(task); await writes; notify();
// //           return id;
// //         } finally { importing = false; }
// //       },
//       async inspectBlueprint(blueprint, activeActivityIds, signal) {
//         await ready; assertReady();
//         if (state.activeTaskId !== null || importing) throw new Error("已有任务正在计算、保存或导入。");
//         const report = await inspectReport({ blueprint, boundaries: [], activeActivityIds }, signal);
//         signal?.throwIfAborted();
//         if (!report.analysis) throw new Error(report.diagnostics[0]?.message ?? "无法解析蓝图。");
//         return inspectBlueprintBoundaries(workspace.registry, blueprint, report.analysis, activeActivityIds);
//       },
//       async createBlueprintTask(input, inputOptions) {
//         await ready; assertReady();
//         if (state.activeTaskId !== null || importing) throw new Error("已有任务正在计算、保存或导入。");
//         const id = createUuid(), task = recognitionRuntime(createRecognitionTaskFile(workspace.registry, id, input,
//           { ...inputOptions, blueprintOptimizations: inputOptions.blueprintOptimizations ?? { ...DEFAULT_BLUEPRINT_OPTIMIZATIONS } }));
//         recognitionTasks.set(id, task); latestId = id; persist(task); await writes; notify();
//         // 后台边界检查的异常已进入任务进度；任务编号不依赖检查成功。
//         void runRecognition(task, true).catch(() => {});
//         return id;
//       },
//       async updateBlueprintBoundaries(id, boundaries) {
//         assertReady();
//         const task = recognitionTasks.get(id);
//         if (!task) throw new Error("蓝图识别任务不存在。");
//         if (state.activeTaskId !== null || importing || task.running) throw new Error("请先暂停当前任务并等待结束。");
//         const request = task.file.request;
//         if (!request.detectedBoundaries) throw new Error("请先完成边界检查。");
//         validateRecognitionBoundaries(workspace.registry, request.input, boundaries);
//         const fixed = new Map(request.detectedBoundaries.map(boundary => [blueprintBoundaryKey(boundary), boundary]));
//         if (fixed.size !== boundaries.length || boundaries.some(boundary => {
//           const original = fixed.get(blueprintBoundaryKey(boundary));
//           return !original || original.kind !== boundary.kind || original.itemId !== null && original.itemId !== boundary.itemId;
//         })) throw new Error("不能改变原图固定的边界或物品。");
//         const inputs = boundaries.map(boundary => boundary.direction === "input" ? boundary
//           : { ...boundary, itemId: fixed.get(blueprintBoundaryKey(boundary))!.itemId });
//         task.file = { ...task.file, request: { ...request, input: { ...request.input, boundaries: structuredClone(inputs) } }, checkpoint: { ...task.file.checkpoint, step: "inputs" } };
//         publish(task, { status: "waiting", message: "输入配置已保存，可以继续识别。" }); persist(task); await writes;
//       },
//       async updateBlueprintOptions(id, inputOptions) {
//         await ready; assertReady();
//         if (state.activeTaskId !== null || importing) throw new Error("请先暂停当前任务并等待结束。");
//         validatePlannerTaskOptions(inputOptions);
//         if (!recognitionTasks.has(id)) {
//           const task = await restoreDeferred(id);
//           if (state.activeTaskId !== null || importing || task.running) throw new Error("请先暂停当前任务并等待结束。");
//           const request = task.file.request;
//           if (!request.blueprintSource) throw new Error("蓝图识别任务不存在。");
//           if (hasPlannerStarted(task.file.progress)) throw new Error("首次开始规划后不能修改摆放规则。");
//           const next = { ...request, options: { ...request.options,
//             blueprintOptimizations: inputOptions.blueprintOptimizations,
//             warehousePortPlacement: inputOptions.warehousePortPlacement, warehouseBus: inputOptions.warehouseBus,
//             evaluationsPerRound: inputOptions.evaluationsPerRound, concurrency: inputOptions.concurrency, gpu: inputOptions.gpu } };
//           if (plannerRequestKey(next) !== plannerRequestKey({ ...request, options: inputOptions })) {
//             throw new Error("蓝图识别后不能修改供料、输出或启动条件，请从原蓝图新建识别任务。");
//           }
//           validateTaskRequest(workspace.registry, next);
//           if (plannerRequestKey(next) !== plannerRequestKey(request)) {
//             const baseline = task.file.checkpoint.blueprintBaseline!;
//             const identified = identifyBlueprintNetwork(workspace.registry, request.blueprintSource, next.options,
//               baseline.candidate.execution, baseline.report);
//             const replacement = materialize(createBlueprintPlanningFile(identified.request,
//               { candidate: identified.candidate, report: baseline.report }, task.file.progress, task.file.checkpoint.randomSeed));
//             pendingWrites.delete(task); tasks.set(id, replacement);
//             persist(replacement); await writes; notify();
//           } else {
//             task.file = { ...task.file, request: structuredClone(next) };
//             persist(task); await writes; notify();
//           }
//           return;
//         }
//         const task = recognitionTasks.get(id);
//         if (!task) throw new Error("蓝图识别任务不存在。");
//         if (state.activeTaskId !== null || importing || task.running) throw new Error("请先暂停当前任务并等待结束。");
//         validatePlannerTaskOptions(inputOptions);
//         const request = task.file.request;
//         task.file = { ...task.file, request: { ...request, options: structuredClone(inputOptions) },
//           checkpoint: { ...task.file.checkpoint, step: request.detectedBoundaries ? "inputs" : "inspection" } };
//         publish(task, { status: "waiting", message: "摆放配置已保存，可以继续识别。" }); persist(task); await writes;
//       },
//       async identifyBlueprint(id, signal) {
//         await ready; assertReady();
//         const task = recognitionTasks.get(id);
//         if (!task) throw new Error("蓝图识别任务不存在。");
//         if (invalidBlueprintWarehouseSupplies(workspace.registry, task.file.request.input, task.file.request.options).length) {
//           throw new Error("连续且占据一边要求所有固体入口使用仓库取货口。");
//         }
//         await runRecognition(task, false, signal);
//       },
//       start(request) {
//         assertReady();
//         if (request.blueprintSource) throw new Error("请先识别蓝图，再继续已建立基线的任务。");
//         validateTaskRequest(workspace.registry, request);
//         if (state.activeTaskId !== null || importing) throw new Error("已有任务正在计算、保存或导入。");
//         const id = createUuid();
//         // AI-REMOVED 2026-10-04:
//         // Reason: 启动与草稿导出共用任务文件封装，避免格式和初始计数分叉。
//         // Trigger: 用户要求任务创建后无需成功启动即可下载。
//         // Evidence: 原任务文件仅在 start 内构造；导入已支持空检查点。
//         // Replacement: 本文件 createTaskFile。
//         // Risk: Low。Human Review: Required
//         // Original code:
//         // const task = materialize({ formatVersion: 1, algorithmVersion: PLANNER_ALGORITHM_VERSION, taskId: id,
//         //   request: structuredClone(request), checkpoint: emptyPlannerCheckpoint(), progress: { taskId: id, status: "waiting",
//         //     phase: "preparing", startedAt: Date.now(), elapsedMs: 0, estimatedProgress: null, candidateCount: 0,
//         //     evaluatedProposals: 0, roundEvaluatedProposals: 0,
//         //     validatedCandidateCount: 0, bestArea: null, areaHistory: [], message: null } });
//         const task = materialize(parsePlannerTaskFile(createTaskFile(request, id), workspace.registry));
//         tasks.set(id, task);
//         launch(task, request.options.evaluationsPerRound);
//         return id;
//       },
//       continuePlanning(id, evaluations, concurrency, gpu) {
//         assertReady();
//         if (state.activeTaskId !== null || importing) throw new Error("已有任务正在计算、保存或导入。");
//         if (deferredTasks.has(id)) {
//           deferredOperation = restoreDeferred(id).then(task => launch(task, evaluations, concurrency, gpu)).catch(error => {
//             const task = tasks.get(id);
//             if (task) publish(task, { status: "failed", message: errorMessage(error) });
//           }).finally(() => { deferredOperation = null; });
//           return;
//         }
//         launch(requireTask(id), evaluations, concurrency, gpu);
//       },
//       cancel(id) {
//         if (restoringTask?.id === id) { restoringTask.abort.abort(); return; }
//         if (deferredTasks.has(id)) return;
//         const task = recognitionTasks.get(id) ?? requireTask(id);
//         if (task.file.progress.status === "running") task.abort.abort();
//       },
//       save: async id => save(await restoreDeferred(id)),
//       retrySave: async id => save(await restoreDeferred(id)),
//       async deleteTask(id) {
//         assertReady();
//         const task = blockedTasks.has(id) || deferredTasks.has(id) ? null : recognitionTasks.get(id) ?? requireTask(id);
//         if (state.activeTaskId === id || task?.running != null) throw new Error("请先暂停任务并等待计算结束。");
//         await writes;
//         await storage?.delete(id);
//         tasks.delete(id);
//         recognitionTasks.delete(id);
//         blockedTasks.delete(id);
//         deferredTasks.delete(id);
//         notify();
//       },
// // AI-REMOVED 2026-10-08:
// // Reason: 收敛全局迁移入口，避免重复调度及旧缓存覆盖。
// // Trigger: REQ-041 用户授权统一迁移。
// // Evidence: 启动、导入和保存调用链审查。
// // Replacement: importTaskFile 与 migrateIncomingData
// // Risk: 需回归迁移失败与恢复。
// // Human Review: Required
// // Original code:
// // // AI-REMOVED 2026-10-09:
// // Reason: 迁移只在页面启动执行，运行期通过刷新重建工作台。
// // Trigger: 用户要求迁移仅做 JSON 转换，移除仿真验收与运行态恢复。
// // Evidence: REQ-041 启动、输入采纳与任务恢复调用链。
// // Replacement: importTaskFile 延迟恢复
// // Risk: 运行中接收旧数据将刷新页面，仿真保持停止。
// // Human Review: Required
// // Original code:
// //       async importTask(file) {
// // //         if (state.activeTaskId !== null || importing) throw new Error("已有任务正在计算、保存或导入。");
// // //         importing = true;
// // //         try {
// // //           await ready;
// // //           assertReady();
// // //           let task: PlannerTask | BlueprintRecognitionTask;
// // //           try { task = file?.request && isBlueprintRecognitionRequest(file.request)
// // //             ? recognitionRuntime(parseRecognitionTaskFile(file, workspace.registry)) : await restore(file); } catch (error) {
// // //             if (disposed) throw error;
// // //             if (!file || typeof file !== "object" || typeof file.taskId !== "string" || !file.taskId) throw error;
// // //             const id = createUuid();
// // //             const retained = { ...structuredClone(file), taskId: id };
// // //             // 独立导入的编号须同步内部引用，否则原文导出后仍会因编号不匹配而无法重试恢复。
// // //             if (retained.progress && typeof retained.progress === "object" && !Array.isArray(retained.progress)) {
// // //               retained.progress = { ...retained.progress, taskId: id };
// // //             }
// // //             const point = retained.checkpoint;
// // //             if (point && typeof point === "object" && "result" in point && point.result
// // //               && typeof point.result === "object" && !Array.isArray(point.result)) Object.assign(point.result, { taskId: id });
// // //             await storage?.save(retained);
// // //             retainBlocked(retained, error);
// // //             latestId = id;
// // //             notify();
// // //             return id;
// // //           }
// // //           // 导入始终创建独立任务，不能覆盖正在计算的同名任务或本机历史。
// // //           // AI-CORRECTION 2026-10-05：活动任务存在时禁止导入；导入提交前也禁止启动、续算和保存。
// // //           const id = createUuid();
// // //           if (!("portfolio" in task)) {
// // //             task.file = { ...task.file, taskId: id, progress: { ...task.file.progress, taskId: id, status: "waiting",
// // //               message: withBlueprintDisconnectionWarning(workspace.registry, task.file.request.input, "识别任务已导入，可以继续识别。"), estimatedProgress: null } };
// // //             await storage?.save(snapshot(task)); recognitionTasks.set(id, task); latestId = id; notify(); return id;
// // //           }
// // //           task.file = { ...task.file, taskId: id, progress: { ...task.file.progress, taskId: id, status: "waiting",
// // //             message: file.algorithmVersion === task.file.algorithmVersion ? "任务已导入，可以继续计算。" : task.file.progress.message, estimatedProgress: null } };
// // //           const result = task.file.checkpoint.result;
// // //           const blueprint = task.file.checkpoint.best?.candidate.execution.blueprint;
// // //           if (blueprint) {
// // //             const best = task.file.checkpoint.best!.candidate;
// // //             const previousTarget = candidateSearchTarget(best);
// // //             blueprint.blueprintId = createUuid();
// // //             const target = candidateSearchTarget(best);
// // //             // 导入创建独立身份，但对应当前最优的已完成搜索机会仍然有效。
// // //             for (const shard of task.file.checkpoint.parallel?.shards ?? []) {
// // //               if (shard.searchTarget === previousTarget) shard.searchTarget = target;
// // //             }
// // //           }
// // //           const pendingBlueprint = task.file.checkpoint.pendingCandidate?.execution.blueprint;
// // //           if (pendingBlueprint && pendingBlueprint !== blueprint) pendingBlueprint.blueprintId = createUuid();
// // //           if (result !== null) task.file.checkpoint.result = { ...result, taskId: id, folderId: null,
// // //             blueprint: { ...result.blueprint, blueprintId: blueprint!.blueprintId } };
// // //           task.file.checkpoint.savedBlueprintId = null;
// // //           await storage?.save(snapshot(task));
// // //           tasks.set(id, task);
// // //           latestId = id;
// // //           notify();
// // //           return id;
// // //         } finally { importing = false; }
// // //       },
// //       async importTask(file) {
// //         if (!hasDataMigrationController() || !taskNeedsMigration(file)) return await importTaskFile(file);
// //         assertReady();
// //         let id = "";
// //         await migrateIncomingData([{ label: "计算任务", run: async () => { id = await importTaskFile(file, true); } }]);
// //         return id;
// //       },
//       importTask: importTaskFile,
//       async duplicateTask(id) {
//         await ready; assertReady();
//         if (state.activeTaskId !== null || importing) throw new Error("请先暂停当前任务并等待结束。");
//         const source = recognitionTasks.get(id) ?? await restoreDeferred(id);
//         assertReady();
//         if (state.activeTaskId !== null || importing || source.running) throw new Error("请先暂停当前任务并等待结束。");
//         importing = true;
//         try {
//           const taskId = createUuid(), randomSeed = createPlannerRandomSeed(source.file.checkpoint.randomSeed);
//           if (!("portfolio" in source)) {
//             const file = parseRecognitionTaskFile({ ...structuredClone(source.file), taskId,
//               checkpoint: { ...source.file.checkpoint, randomSeed },
//               progress: { ...source.file.progress, taskId, status: "waiting", startedAt: Date.now(), elapsedMs: 0,
//                 estimatedProgress: null, activeWorkerCount: 0, message: "任务已复制，可以继续识别。" } }, workspace.registry);
//             await storage?.save(file); assertReady();
//             recognitionTasks.set(taskId, recognitionRuntime(file));
//           } else {
//             const file = createTaskFile(source.file.request, taskId, randomSeed);
//             const best = structuredClone(source.file.checkpoint.best);
//             const baseline = structuredClone(source.file.checkpoint.blueprintBaseline);
//             if (best) best.candidate.execution.blueprint.blueprintId = createUuid();
//             const candidate = best?.candidate, report = best?.report;
//             const copied = parsePlannerTaskFile({ ...file, checkpoint: { ...file.checkpoint, best, blueprintBaseline: baseline,
//               portfolio: new PlannerSearchPortfolio(file.request, candidate?.seed).snapshot(),
//               result: candidate && report ? { taskId, blueprint: candidate.execution.blueprint, folderId: null,
//                 metrics: candidate.metrics, connections: candidate.connections,
//                 measuredOutputs: report.probes.filter(probe => file.request.plan.targets.some(target => target.itemId === probe.id))
//                   .map(probe => ({ itemId: probe.id, perMinute: plannerOutputPerMinute(file.request, report, probe.id) })),
//                 warmupSeconds: candidate.execution.warmupSeconds, observationSeconds: report.observationSeconds, elapsedMs: 0 } : null },
//               progress: { ...file.progress, initialArea: candidate?.metrics.area, bestArea: candidate?.metrics.area ?? null,
//                 areaHistory: candidate ? [{ evaluatedProposals: 0, bestArea: candidate.metrics.area }] : [],
//                 message: candidate ? "已继承最小结果，可以开始新的探索。" : "任务已复制，可以开始规划。" } }, workspace.registry);
//             await storage?.save(copied); assertReady();
//             tasks.set(taskId, materialize(copied));
//           }
//           latestId = taskId; notify(); return taskId;
//         } finally { importing = false; }
//       },
//     },
//     queries: {
//       listTasks: () => [...[...tasks.values(), ...recognitionTasks.values()].map(task => ({ ...task.file.progress, elapsedMs: elapsed(task) })),
//         ...[...blockedTasks.values(), ...deferredTasks.values()].map(task => ({ ...task.progress }))].sort((a, b) => b.startedAt - a.startedAt),
//       getTask: (id = state.activeTaskId ?? latestId) => {
//         const task = id === undefined ? undefined : tasks.get(id) ?? recognitionTasks.get(id);
//         return task ? { ...task.file.progress, elapsedMs: elapsed(task) }
//           : id !== undefined && (blockedTasks.has(id) || deferredTasks.has(id))
//             ? { ...(blockedTasks.get(id) ?? deferredTasks.get(id))!.progress } : null;
//       },
//       getRandomSeed: id => {
//         const file = (tasks.get(id) ?? recognitionTasks.get(id) ?? deferredTasks.get(id))?.file;
//         if (!file || file.algorithmVersion !== PLANNER_ALGORITHM_VERSION
//           && !(file.request && typeof file.request === "object" && isBlueprintRecognitionRequest(file.request))) return null;
//         const seed = (file.checkpoint as { randomSeed?: number } | undefined)?.randomSeed;
//         return Number.isInteger(seed) && seed! > 0 && seed! <= 0xffffffff ? seed! : null;
//       },
//       getLastRequest: (id = state.activeTaskId ?? latestId) => {
//         const task = id === undefined ? undefined : tasks.get(id) ?? recognitionTasks.get(id);
//         return task ? structuredClone(task.file.request) : id !== undefined ? structuredClone(deferredTasks.get(id)?.file.request ?? null) : null;
//       },
//       getResult: id => structuredClone(tasks.get(id)?.file.checkpoint.result
//         ?? (deferredTasks.get(id)?.file.checkpoint as PlannerCheckpoint | undefined)?.result ?? null),
//       exportTask: id => {
//         assertReady();
//         return blockedTasks.has(id) || deferredTasks.has(id)
//           ? structuredClone((blockedTasks.get(id) ?? deferredTasks.get(id))!.file) : snapshot(recognitionTasks.get(id) ?? requireTask(id));
//       },
//       exportDraft: request => {
//         assertReady();
//         return createTaskFile(request);
//       },
//     },
//     dispose() {
//       disposed = true;
//       if (notificationTimer !== null) { clearTimeout(notificationTimer); notificationTimer = null; }
//       restorationAbort.abort();
//       for (const task of [...tasks.values(), ...recognitionTasks.values()]) { task.abort.abort(); persist(task); }
//       for (const current of new Set([worker, ...workers.values()])) current.dispose();
//       if (workspace.blueprintPlanner === host) workspace.blueprintPlanner = null;
//     },
//   };
//   workspace.blueprintPlanner = host;
//   return host;
// }
//
// function errorMessage(error: unknown): string { return error instanceof Error ? error.message : String(error); }
//
// // AI-REMOVED 2026-09-30:
// // Reason: 单一内存任务替换为跨浏览器与无头客户端共用的持久化多任务状态机。
// // Trigger: 用户授权任务历史、导出续算和独立预览。
// // Evidence: 原 Host 仅持有一个 task，getResult 仅保存后返回。
// // Replacement: 本文件 createBlueprintPlannerHost 与 task-checkpoint.ts。
// // Risk: 检查点仅兼容明确声明的算法版本；中断时未完成搜索可能重做。
// // Human Review: Required
// // Original code:
// // import { observable, runInAction } from "mobx";
// // import type { WorkspaceContract } from "@/domain/document/workspace-contract";
// // import type {
// //   BlueprintPlannerContract, BlueprintPlannerProgress, BlueprintPlannerRequest, BlueprintPlannerResult,
// // } from "@/domain/blueprint-planner";
// // import { createUuid } from "@/domain/shared/uuid";
// // import type { SimulationBlueprintRunReport } from "@/domain/simulation";
// // import { createBlueprintFolder, listBlueprintDirectory, saveBlueprintDocument } from "@/shared/storage/blueprint-storage";
// // import type { PlannerCandidate } from "./candidate";
// // import { PlannerWorkerClient } from "./worker-client";
// // import { PlannerCandidateError, PlanningBudgetExhausted } from "./model";
// // import { meetsOperatingLimits, meetsProductionTargets } from "./verification";
// // import { validatePlannerRequest } from "./production-network";
// // import { PlannerSearchPortfolio } from "./search-portfolio";
// //
// // interface PlannerTask {
// //   readonly id: string;
// //   readonly request: BlueprintPlannerRequest;
// //   readonly abort: AbortController;
// //   readonly startedAt: number;
// //   resumedAt: number | null;
// //   spentMs: number;
// //   progress: BlueprintPlannerProgress;
// //   deadline: number;
// //   budgetMs: number;
// //   evaluationsPerRound: number;
// //   attempt: number;
// //   best: { candidate: PlannerCandidate; report: SimulationBlueprintRunReport } | null;
// //   savedCandidate: PlannerCandidate | null;
// //   result: BlueprintPlannerResult | null;
// //   saving: Promise<void> | null;
// //   pendingCandidate: PlannerCandidate | null;
// //   readonly portfolio: PlannerSearchPortfolio;
// // }
// //
// // // AI-REMOVED 2026-09-16:
// // // Reason: 超时类型由 Worker 客户端与 Host 共用。
// // // Trigger: 用户要求规划在 Worker 执行，并提供可重复的 Vitest 规划入口。
// // // Evidence: 原 Host 直接调用 createPlannerCandidate；验证判定需要由生产与批量入口共用。
// // // Replacement: ./model.ts
// // // Risk: Low
// // // Human Review: Required
// // // Original code:
// // // class PlanningBudgetExhausted extends Error {}
// //
// // export interface BlueprintPlannerHost extends BlueprintPlannerContract { dispose(): void; }
// //
// // export function createBlueprintPlannerHost(workspace: WorkspaceContract): BlueprintPlannerHost {
// //   const state = observable<{ activeTaskId: string | null; revision: number }>({ activeTaskId: null, revision: 0 });
// //   let task: PlannerTask | null = null;
// //   let disposed = false;
// //   const candidateWorker = new PlannerWorkerClient();
// //   const elapsed = (current: PlannerTask) => current.spentMs + (current.resumedAt === null ? 0 : performance.now() - current.resumedAt);
// //   const publish = (current: PlannerTask, patch: Partial<BlueprintPlannerProgress>) => {
// //     if (patch.status !== undefined) {
// //       const active = patch.status === "running" || patch.status === "saving";
// //       if (!active && current.resumedAt !== null) { current.spentMs = elapsed(current); current.resumedAt = null; }
// //       if (active && current.resumedAt === null) current.resumedAt = performance.now();
// //     }
// //     current.progress = { ...current.progress, ...patch, elapsedMs: elapsed(current) };
// //     if (task === current) runInAction(() => { state.revision++; });
// //   };
// //   const finishActive = (current: PlannerTask) => {
// //     if (task === current) runInAction(() => { state.activeTaskId = null; state.revision++; });
// //   };
// //   const checkBudget = (current: PlannerTask) => {
// //     if (current.abort.signal.aborted || disposed) throw new DOMException("规划已取消", "AbortError");
// //     if (performance.now() >= current.deadline) throw new PlanningBudgetExhausted();
// //   };
// //
// //   async function save(current: PlannerTask): Promise<void> {
// //     if (current.best === null || current.abort.signal.aborted) return;
// //     publish(current, { status: "saving", phase: "saving", message: "正在保存蓝图", estimatedProgress: 0.99 });
// //     try {
// //       const directory = await listBlueprintDirectory();
// //       const folder = directory.folders.find((entry) => entry.name === "自动规划") ?? await createBlueprintFolder({ name: "自动规划" });
// //       if (folder === null) throw new Error("无法创建自动规划文件夹。");
// //       const { candidate, report } = current.best;
// //       const measuredOutputs = report.probes.filter(probe => current.request.plan.targets.some(target => target.itemId === probe.id))
// //         .map((probe) => ({ itemId: probe.id, perMinute: probe.perMinute }));
// //       const saved = await saveBlueprintDocument(candidate.execution.blueprint, { parentFolderId: folder.folderId });
// //       if (saved === null) throw new Error("蓝图保存失败，请重试保存。");
// //       current.result = {
// //         taskId: current.id, blueprint: candidate.execution.blueprint, folderId: folder.folderId,
// //         metrics: candidate.metrics, connections: candidate.connections, measuredOutputs,
// //         warmupSeconds: candidate.execution.warmupSeconds, observationSeconds: report.observationSeconds,
// //         elapsedMs: elapsed(current),
// //       };
// //       current.savedCandidate = candidate;
// //       publish(current, { status: "completed", message: "规划完毕，蓝图已保存到用户蓝图/自动规划", estimatedProgress: 1 });
// //     } catch (error) {
// //       publish(current, { status: "save-failed", message: errorMessage(error), estimatedProgress: null });
// //     } finally {
// //       finishActive(current);
// //     }
// //   }
// //
// //   async function run(current: PlannerTask): Promise<void> {
// //     let lastFailure = "尚未找到通过验证的布局";
// //     try {
// //       while (!current.abort.signal.aborted && !disposed) {
// //         checkBudget(current);
// //         const attempt = current.attempt++;
// //         publish(current, { candidateCount: current.attempt, message: `正在搜索第 ${current.attempt} 个布局` });
// //         try {
// //           const search = current.portfolio.next(attempt);
// //           const candidate = current.pendingCandidate ?? await candidateWorker.build(search.request, search.variant,
// //             Math.max(1, current.deadline - performance.now()), current.evaluationsPerRound, current.abort.signal,
// //             (phase, message) => publish(current, { phase, message, estimatedProgress: Math.min(0.95, 1 - Math.max(0, current.deadline - performance.now()) / current.budgetMs) }),
// //             search.seed, search.continuationStep, search.maximumArea);
// //           checkBudget(current);
// //           const simulation = workspace.simulation;
// //           if (simulation === null) throw new Error("仿真服务不可用。");
// //           publish(current, { phase: "verification", message: "正在验证产量与循环运行" });
// //           const report = await simulation.actions.runBlueprint({ ...candidate.execution, maxWallTimeMs: Math.max(1, current.deadline - performance.now()) }, current.abort.signal);
// //           if (current.abort.signal.aborted) break;
// //           if (!meetsProductionTargets(current.request, report) || !meetsOperatingLimits(candidate.supplyAudit, report)) {
// //             current.pendingCandidate = report.status === "timeout" ? candidate : null;
// //             lastFailure = report.diagnostics.find((entry) => entry.severity === "error")?.message
// //               ?? (report.status === "timeout" ? "本轮验证达到时间预算" : "本轮布局的实际产量未达到目标");
// //             continue;
// //           }
// //           current.pendingCandidate = null;
// //           current.portfolio.remember(candidate.seed);
// //           publish(current, { validatedCandidateCount: current.progress.validatedCandidateCount + 1, phase: "optimization", message: "已找到可用产线，正在比较更紧凑的布局" });
// //           if (current.best === null || candidate.metrics.area < current.best.candidate.metrics.area
// //             || (candidate.metrics.area === current.best.candidate.metrics.area
// //               && (candidate.search.quality?.secondary ?? candidate.metrics.score)
// //                 < (current.best.candidate.search.quality?.secondary ?? current.best.candidate.metrics.score))) {
// //             current.best = { candidate, report };
// //             publish(current, { bestArea: candidate.metrics.area });
// //           }
// //         } catch (error) {
// //           if (!(error instanceof PlannerCandidateError) || current.abort.signal.aborted) throw error;
// //           lastFailure = errorMessage(error);
// //           publish(current, { message: lastFailure });
// //         }
// //         await new Promise<void>((resolve) => setTimeout(resolve, 0));
// //       }
// //     } catch (error) {
// //       if (!(error instanceof PlanningBudgetExhausted) && !current.abort.signal.aborted) {
// //         publish(current, { status: "failed", message: errorMessage(error), estimatedProgress: null });
// //         finishActive(current);
// //         return;
// //       }
// //     }
// //     if (current.abort.signal.aborted || disposed) {
// //       publish(current, { status: "cancelled", message: "规划已取消", estimatedProgress: null });
// //       finishActive(current);
// //     // AI-REMOVED 2026-09-22:
// //     // Reason: 找到候选后自动保存会终止交互，用户无法在同一任务上手动追加无限轮计算。
// //     // Trigger: 用户要求结果生成后手动保存，保存后按钮禁用，同时仍可继续规划下一轮。
// //     // Evidence: 原分支直接调用 save(current)，save 成功后发布 completed；UI 只能显示“重新规划”。
// //     // Replacement: 下方按“是否有未保存最佳候选”发布 waiting/completed，保存仅由 actions.save 触发。
// //     // Risk: 结果现在必须由用户主动保存；关闭对话框不会自动落盘。
// //     // Human Review: Required
// //     //
// //     // Original code:
// //     // } else if (current.best !== null) {
// //     //   current.saving = save(current);
// //     //   await current.saving;
// //     //   current.saving = null;
// //     // } else {
// //     //   publish(current, { status: "waiting", message: `本轮时间已用完；${lastFailure}。可以继续规划。`, estimatedProgress: null });
// //     // }
// //     } else if (current.best !== null && current.best.candidate !== current.savedCandidate) {
// //       publish(current, { status: "waiting", message: "本轮规划完成；已找到新的最优结果，可以保存蓝图或继续规划。", estimatedProgress: null });
// //       finishActive(current);
// //     } else if (current.best !== null) {
// //       publish(current, { status: "completed", message: "本轮规划完成；当前最优蓝图已保存，可以继续规划。", estimatedProgress: null });
// //       finishActive(current);
// //     } else {
// //       publish(current, { status: "waiting", message: `本轮时间已用完；${lastFailure}。可以继续规划。`, estimatedProgress: null });
// //       finishActive(current);
// //     }
// //   }
// //
// // AI-REMOVED 2026-10-08:
// // Reason: 移动函数时误匹配归档文本而重复插入活动代码。
// // Trigger: ESLint / TypeScript 语法错误。
// // Evidence: 文件尾部归档中出现第二份 importTaskFile。
// // Replacement: 上方唯一活动实现。
// // Risk: Low
// // Human Review: Required
// // Original code:
// // //   const importTaskFile = async (file: BlueprintPlannerTaskFile, duringMigration = false): Promise<string> => {
// //         if (state.activeTaskId !== null || importing) throw new Error("已有任务正在计算、保存或导入。");
// //         importing = true;
// //         try {
// //           await ready;
// //           if (!duringMigration) assertReady();
// //           file = migrateTaskBlueprintSchemas(file);
// //           let task: PlannerTask | BlueprintRecognitionTask;
// //           try { task = file?.request && isBlueprintRecognitionRequest(file.request)
// //             ? recognitionRuntime(parseRecognitionTaskFile(file, workspace.registry)) : await restore(file); } catch (error) {
// //             if (disposed) throw error;
// //             if (!file || typeof file !== "object" || typeof file.taskId !== "string" || !file.taskId) throw error;
// //             const id = createUuid();
// //             const retained = { ...structuredClone(file), taskId: id };
// //             // 独立导入的编号须同步内部引用，否则原文导出后仍会因编号不匹配而无法重试恢复。
// //             if (retained.progress && typeof retained.progress === "object" && !Array.isArray(retained.progress)) {
// //               retained.progress = { ...retained.progress, taskId: id };
// //             }
// //             const point = retained.checkpoint;
// //             if (point && typeof point === "object" && "result" in point && point.result
// //               && typeof point.result === "object" && !Array.isArray(point.result)) Object.assign(point.result, { taskId: id });
// //             await storage?.save(retained);
// //             retainBlocked(retained, error);
// //             latestId = id;
// //             notify();
// //             return id;
// //           }
// //           // 导入始终创建独立任务，不能覆盖正在计算的同名任务或本机历史。
// //           // AI-CORRECTION 2026-10-05：活动任务存在时禁止导入；导入提交前也禁止启动、续算和保存。
// //           const id = createUuid();
// //           if (!("portfolio" in task)) {
// //             task.file = { ...task.file, taskId: id, progress: { ...task.file.progress, taskId: id, status: "waiting",
// //               message: withBlueprintDisconnectionWarning(workspace.registry, task.file.request.input, "识别任务已导入，可以继续识别。"), estimatedProgress: null } };
// //             await storage?.save(snapshot(task)); recognitionTasks.set(id, task); latestId = id; notify(); return id;
// //           }
// //           task.file = { ...task.file, taskId: id, progress: { ...task.file.progress, taskId: id, status: "waiting",
// //             message: file.algorithmVersion === task.file.algorithmVersion ? "任务已导入，可以继续计算。" : task.file.progress.message, estimatedProgress: null } };
// //           const result = task.file.checkpoint.result;
// //           const blueprint = task.file.checkpoint.best?.candidate.execution.blueprint;
// //           if (blueprint) {
// //             const best = task.file.checkpoint.best!.candidate;
// //             const previousTarget = candidateSearchTarget(best);
// //             blueprint.blueprintId = createUuid();
// //             const target = candidateSearchTarget(best);
// //             // 导入创建独立身份，但对应当前最优的已完成搜索机会仍然有效。
// //             for (const shard of task.file.checkpoint.parallel?.shards ?? []) {
// //               if (shard.searchTarget === previousTarget) shard.searchTarget = target;
// //             }
// //           }
// //           const pendingBlueprint = task.file.checkpoint.pendingCandidate?.execution.blueprint;
// //           if (pendingBlueprint && pendingBlueprint !== blueprint) pendingBlueprint.blueprintId = createUuid();
// //           if (result !== null) task.file.checkpoint.result = { ...result, taskId: id, folderId: null,
// //             blueprint: { ...result.blueprint, blueprintId: blueprint!.blueprintId } };
// //           task.file.checkpoint.savedBlueprintId = null;
// //           await storage?.save(snapshot(task));
// //           tasks.set(id, task);
// //           latestId = id;
// //           notify();
// //           return id;
// //         } finally { importing = false; }
// //   };
// //
// //   const taskNeedsMigration = (file: BlueprintPlannerTaskFile): boolean =>
// //     file.algorithmVersion !== (isBlueprintRecognitionRequest(file.request) ? BLUEPRINT_RECOGNITION_VERSION : PLANNER_ALGORITHM_VERSION)
// //     || createStableJsonHash(file) !== createStableJsonHash(migrateTaskBlueprintSchemas(file));
// //
// //   const host: BlueprintPlannerHost = {
// //   const host: BlueprintPlannerHost = {
// //     state,
// //     actions: {
// //       start(request) {
// //         if (disposed) throw new Error("规划器已关闭。");
// //         if (state.activeTaskId !== null) throw new Error("已有规划任务，请先取消或等待完成。");
// //         validatePlannerRequest(workspace.registry, request);
// //         if (workspace.simulation === null) throw new Error("仿真服务不可用。");
// //         const snapshot = structuredClone(request);
// //         workspace.simulation.actions.stop();
// //         const id = createUuid(), startedAt = Date.now();
// //         const current: PlannerTask = {
// //           id, request: snapshot, abort: new AbortController(), startedAt, resumedAt: performance.now(), spentMs: 0,
// //           deadline: performance.now() + snapshot.options.budgetMs, budgetMs: snapshot.options.budgetMs,
// //           evaluationsPerRound: snapshot.options.evaluationsPerRound,
// //           attempt: 0, best: null, savedCandidate: null, result: null, saving: null, pendingCandidate: null,
// //           portfolio: new PlannerSearchPortfolio(snapshot),
// //           progress: { taskId: id, status: "running", phase: "preparing", startedAt, elapsedMs: 0, estimatedProgress: 0,
// //             candidateCount: 0, validatedCandidateCount: 0, bestArea: null, message: null },
// //         };
// //         task = current;
// //         runInAction(() => { state.activeTaskId = id; state.revision++; });
// //         void run(current);
// //         return id;
// //       },
// //       continuePlanning(taskId, additionalBudgetMs, evaluationsPerRound) {
// //         if (task?.id !== taskId || !["waiting", "completed"].includes(task.progress.status)) throw new Error("任务当前不能继续。");
// //         if (!Number.isFinite(additionalBudgetMs) || additionalBudgetMs <= 0) throw new Error("追加时间必须大于零。");
// //         if (!Number.isSafeInteger(evaluationsPerRound) || evaluationsPerRound < 1_000
// //           || evaluationsPerRound % 1_000 !== 0) throw new Error("每轮计算次数必须是大于零的 1000 整数倍。");
// //         const current = task;
// //         current.budgetMs = additionalBudgetMs;
// //         current.evaluationsPerRound = evaluationsPerRound;
// //         current.deadline = performance.now() + current.budgetMs;
// //         runInAction(() => { state.activeTaskId = current.id; state.revision++; });
// //         publish(current, { status: "running", message: "继续搜索布局", estimatedProgress: 0 });
// //         void run(current);
// //       },
// //       async save(taskId) {
// //         if (task?.id !== taskId || task.progress.status !== "waiting" || task.best === null
// //           || task.best.candidate === task.savedCandidate) throw new Error("当前没有可保存的新结果。");
// //         const current = task;
// //         runInAction(() => { state.activeTaskId = current.id; state.revision++; });
// //         current.saving ??= save(current);
// //         try { await current.saving; } finally { current.saving = null; }
// //       },
// //       cancel(taskId) {
// //         if (task?.id !== taskId || !["running", "waiting"].includes(task.progress.status)) return;
// //         task.abort.abort();
// //         publish(task, { status: "cancelled", message: "规划已取消", estimatedProgress: null });
// //         finishActive(task);
// //       },
// //       async retrySave(taskId) {
// //         if (task?.id !== taskId || task.progress.status !== "save-failed") throw new Error("任务当前不能重试保存。");
// //         const current = task;
// //         runInAction(() => { state.activeTaskId = current.id; state.revision++; });
// //         current.saving ??= save(current);
// //         try { await current.saving; } finally { current.saving = null; }
// //       },
// //     },
// //     queries: {
// //       getTask: () => task === null ? null : { ...task.progress, elapsedMs: elapsed(task) },
// //       getLastRequest: () => task === null ? null : structuredClone(task.request),
// //       getResult: (taskId) => task?.id === taskId && task.result !== null ? structuredClone(task.result) : null,
// //     },
// //     dispose() {
// //       disposed = true;
// //       candidateWorker.dispose();
// //       task?.abort.abort();
// //       if (workspace.blueprintPlanner === host) workspace.blueprintPlanner = null;
// //     },
// //   };
// //   workspace.blueprintPlanner = host;
// //   return host;
// // }
// //
// // // AI-REMOVED 2026-09-16:
// // // Reason: 生产任务与批量测试必须使用同一可用性门槛。
// // // Trigger: 用户要求规划在 Worker 执行，并提供可重复的 Vitest 规划入口。
// // // Evidence: 原 Host 直接调用 createPlannerCandidate；验证判定需要由生产与批量入口共用。
// // // Replacement: ./verification.ts
// // // Risk: Low
// // // Human Review: Required
// // // Original code:
// // // function meetsProductionTargets(request: BlueprintPlannerRequest, report: SimulationBlueprintRunReport): boolean {
// // //   if (report.status !== "completed" || report.observationSeconds <= 0
// // //     || report.diagnostics.some((entry) => entry.severity === "error")
// // //     || report.deviceStatuses.some((entry) => entry.status === "not-in-power-net" || entry.status === "no-power")) return false;
// // //   return request.plan.targets.every((target) => (report.probes.find((probe) => probe.id === target.itemId)?.perMinute ?? 0) + 1e-6 >= target.perMinute * 0.98);
// // // }
// //
// // function errorMessage(error: unknown): string { return error instanceof Error ? error.message : String(error); }
//
