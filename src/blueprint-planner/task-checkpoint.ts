import { validateBlueprintPlannerDimensionOptions } from "@/shared/planner-dimension-limits";
import { plannerDimensionIdentity } from "./dimension-schedule";
import { resolvePlannerDimensionConstraint, validatePlannerDimensionOptions } from "@/shared/planner-dimension-limits";
// AI-REMOVED 2026-11-29:
// Reason: 尺寸检查点不再保存或验证设备组跨度。
// Trigger: 普通自动规划和高级自动规划共用生产准备、尺寸分片及组合调度。
// Evidence: 原路径读取摆位状态或单独推导人工准备游标。
// Replacement: 保留绝对边界与物理存取边检查。
// Risk: 旧算法计算缓存需要迁移。Human Review: Required。
// Original code:
// import { manualFrameSpans, manualPositionOutlineConstraint, plannerWarehouseSides } from "./manual-frame";
import { manualBoundaryMinimumLengths, manualPositionOutlineConstraint, plannerWarehouseSides } from "./manual-frame";
import { validateManualLayout } from "./manual-constraints";
import { PlannerItemRules, collectPlannerItemBoundaries, invalidBlueprintWarehouseSupplies } from "@/shared/planner-item-policy";
import { PlannerSupplyRules } from "@/shared/planner-supply";
import { clonePlannerTask } from "./task-memory";
import { normalizePlannerTaskEngineKinds } from "@/shared/planner-task-memory";
import { assertPlannerFailureSummary, type PlannerFailureSummary } from "./failure-summary";
import { restorePlannerOutputRequest, MAX_PLANNER_OUTPUT_MODES, plannerOutputModeKey, resolvePlannerOutputAttempt } from "./output-policy";
import type { BlueprintPlannerRequest, BlueprintPlannerResult, BlueprintPlannerTaskFile, BlueprintPlannerOptions } from "@/domain/blueprint-planner";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import type { SimulationBlueprintRunReport } from "@/domain/simulation";
import { BLUEPRINT_SCHEMA_VERSION } from "@/domain/document/blueprint-document";
import type { PlannerCandidate } from "./candidate";
import { validatePlannerRequest } from "./production-network";
import { PlannerSearchPortfolio, type PlannerPortfolioSnapshot } from "./search-portfolio";
// AI-REMOVED 2026-10-15:
// Reason: 统一重置不再按旧算法识别类型分支；Trigger: 用户要求丢弃计算状态。
// Evidence: restorePlannerTaskFile；Replacement: 下方保留实际使用的导入；Risk: Low；Human Review: Required
// Original code:
// import { hasPlannerStarted, isBlueprintRecognitionRequest } from "@/shared/planner-task";
import { hasPlannerStarted, normalizePlannerTaskTitle } from "@/shared/planner-task";
import { assertPlannerEvaluationBudget } from "./evaluation-budget";
import { plannerRequestKey } from "./search-seed";
// AI-REMOVED 2026-11-07:
// Reason: 迁移和合并实现移至独立入口，删除不再使用的依赖。
// Trigger: 用户要求集中迁移。
// Evidence: 本文件仅保留检查点校验。
// Replacement: task-migration.ts、task-merge.ts
// Risk: Low
// Human Review: Required
// Original code:
// import { comparePlannerRanks } from "./quality";
import { restorePlannerSeed } from "./search-seed";
// AI-REMOVED 2026-11-07:
// Reason: 迁移和合并实现移至独立入口，删除不再使用的依赖。
// Trigger: 用户要求集中迁移。
// Evidence: 本文件仅保留检查点校验。
// Replacement: task-migration.ts、task-merge.ts
// Risk: Low
// Human Review: Required
// Original code:
// import { migratePlannerCandidate } from "./task-migration";
import { assertPlannerWarehousePorts, assertPlannerCandidateBounds, assertPlannerResultMatchesCandidate, meetsReactorProduction } from "./verification";
import { assertBlueprintPreserved } from "./blueprint-constraints";
// AI-REMOVED 2026-11-07:
// Reason: 迁移和合并实现移至独立入口，删除不再使用的依赖。
// Trigger: 用户要求集中迁移。
// Evidence: 本文件仅保留检查点校验。
// Replacement: task-migration.ts、task-merge.ts
// Risk: Low
// Human Review: Required
// Original code:
// import { withBlueprintConverterStartup } from "./blueprint-startup";
import { assertPlannerRandomState } from "./search-random";
import { assertPlannerStrategyStates, type PlannerDimensionRandomState } from "./strategy-schedule";
import { excludeDisconnectedBlueprintPipes } from "./blueprint-disconnections";
// AI-REMOVED 2026-11-07:
// Reason: 迁移和合并实现移至独立入口，删除不再使用的依赖。
// Trigger: 用户要求集中迁移。
// Evidence: 本文件仅保留检查点校验。
// Replacement: task-migration.ts、task-merge.ts
// Risk: Low
// Human Review: Required
// Original code:
// import { assertBlueprintRecognition, assertBlueprintSteadyState } from "./blueprint-analysis";
// AI-REMOVED 2026-11-07:
// Reason: 迁移和合并实现移至独立入口，删除不再使用的依赖。
// Trigger: 用户要求集中迁移。
// Evidence: 本文件仅保留检查点校验。
// Replacement: task-migration.ts、task-merge.ts
// Risk: Low
// Human Review: Required
// Original code:
// import { blueprintRecognitionScene } from "./blueprint-scene";
import { identifyBlueprintNetwork } from "./blueprint-network";
import { assertPlannerDimensionSchedule, plannerDimensionUnitCursor, PLANNER_SHARD_COUNT, type PlannerDimension, type PlannerDimensionSchedule } from "./dimension-schedule";
import { assertPlannerUnitCatalog, plannerUnitStrategy, type PlannerUnitProgress } from "./search-unit";
import { createManualProductionNetwork } from "./manual-layout";
import { createReactorProductionDomain } from "./reactor-production";

// AI-REMOVED 2026-10-02:
// Reason: 多尺寸批次增加持久化访问记录，旧检查点需要显式迁移。
// Trigger: 用户要求长宽比例广度和多 Worker 避免重复搜索。
// Evidence: compact-portfolio-2 分片仅保存 nextVariant 和局部种子池。
// Replacement: compact-breadth-1 与 restorePlannerTaskFile 迁移；Risk: 旧任务无历史尺寸访问记录；Human Review: Required。
// Original code:
// export const PLANNER_ALGORITHM_VERSION = "compact-portfolio-2";
import { PLANNER_ALGORITHM_VERSION } from "./search-policy";
import { assertPlannerBranchCheckpoint, type PlannerBranchCheckpoint } from "./deterministic-branch-scheduler";
import type { PlannerBranchVersion } from "./deterministic-branch-rules";
export { PLANNER_ALGORITHM_VERSION } from "./search-policy";

export interface PlannerShardCheckpoint {
  /** 每个尺寸分别保存组合游标及尚未完成的 X 次批次。 */
  unitStates?: Record<string, PlannerUnitProgress>;
  /** 每个尺寸拥有自己的随机流和覆盖轮转表，随分片导出、合并和恢复。 */
  strategyStates?: Record<string, PlannerDimensionRandomState>;
  index: number;
  nextVariant: number;
  attempts: number;
  evaluations: number;
  validatedCandidates: number;
  portfolio: PlannerPortfolioSnapshot;
  pendingCandidate: PlannerCandidate | null;
  /** 与待验收候选一起提交，跨任务暂停及目标目录变化保留调度归因。 */
  pendingBranch?: { sequence: number; verificationId: number };
  shapeVisits: Record<string, number>;
  /** 各尺寸已结算的真实提案数；旧记录未采集时缺省，不把派发次数冒充提案数。 */
  shapeEvaluations?: Record<string, number>;
  /** 尺寸访问次数所属的全局最优目标；旧任务缺省时在下次运行同步，累计计数保留。 */
  // AI-CORRECTION 2026-10-10：searchTarget 仅标识种子目标；尺寸访问和实际提案历史跨目标保留。
  searchTarget?: string;
  /** 尺寸唯一归属及跨领取轮转位置；旧算法恢复后首次运行生成，不能由访问次数推算。 */
  dimensions?: PlannerDimension[];
  dimensionCursor?: number;
}

export interface PlannerParallelCheckpoint {
  count: number;
  originTaskId: string;
  baseAttempt: number;
  baseVariant?: number;
  baseEvaluations: number;
  baseValidatedCandidates: number;
  ownedShards: number[];
  shards: PlannerShardCheckpoint[];
  requestKey: string;
  nextShard: number;
  dimensionSchedule?: PlannerDimensionSchedule;
  /** 离线范围拆分前的共同分支账本边界。 */
  branchFork?: { sequence: number; fingerprint: string };
}

export interface PlannerBranchOrigin {
  readonly scope: string;
  readonly generation: number;
  readonly sequence: number;
  readonly cycle: number;
  readonly round: number;
  readonly version: number;
}

export interface PlannerCheckpoint {
  /** 未派发的完整批次尾额；继续计算时与新增预算合并。 */
  unspentEvaluations?: number;
  /** 尚未分配的尾额只有一个分片所有者，拆分协作任务时不得复制预算。 */
  unspentEvaluationsOwner?: number;
  /** 最近一轮实际可用的执行额度，含已结转预算并受当轮执行上限约束。 */
  roundEvaluationBudget?: number;
  failureSummary?: PlannerFailureSummary;
  /** 任务级确定性分支账本与离线选中的实际来源。 */
  branches?: PlannerBranchCheckpoint;
  branchOrigins?: Record<string, PlannerBranchOrigin>;
  branchVersions?: Record<string, PlannerBranchVersion[]>;
  /** 首次搜索从任务身份派生并保存；历史任务在下次搜索时初始化。 */
  // AI-CORRECTION 2026-10-16：新任务创建时生成随机种子，复制更换；旧任务缺省仍按原身份初始化，导入保留已有值。
  randomSeed?: number;
  readonly blueprintBaseline?: { readonly candidate: PlannerCandidate; readonly report: SimulationBlueprintRunReport };
  attempt: number;
  evaluations: number;
  portfolio: PlannerPortfolioSnapshot;
  best: { candidate: PlannerCandidate; report: SimulationBlueprintRunReport } | null;
  pendingCandidate: PlannerCandidate | null;
  result: BlueprintPlannerResult | null;
  savedBlueprintId: string | null;
  /** 新规则生效前的历史点数量；此后的曲线才与当前最优结果比较。 */
  legacyHistoryLength?: number;
  parallel?: PlannerParallelCheckpoint;
}

export function emptyPlannerCheckpoint(): PlannerCheckpoint {
  return { attempt: 0, evaluations: 0, portfolio: { pools: [] }, best: null, pendingCandidate: null,
    result: null, savedBlueprintId: null };
}

/** 2026-09-30：仅明确支持的旧算法允许保留输入、重置搜索；不猜测未知版本顺序。 */
// AI-CORRECTION 2026-10-06：保留历史计数和曲线，最优蓝图按盒外存取线规则重算并重新验收，只重建搜索内部状态。
// AI-CORRECTION 2026-10-15：任意非空算法版本变化统一重置计算状态，不判断版本顺序；历史曲线完整保留。
// AI-REMOVED 2026-11-07:
// Reason: 迁移和合并实现移至独立入口，删除不再使用的依赖。
// Trigger: 用户要求集中迁移。
// Evidence: 本文件仅保留检查点校验。
// Replacement: task-migration.ts、task-merge.ts
// Risk: Low
// Human Review: Required
// Original code:
// import { migrateTaskBlueprintSchemas } from "./task-blueprint-migration";

// AI-REMOVED 2026-10-15:
// Reason: 算法更新统一重建，不维护旧搜索状态的版本迁移链。
// Trigger: 用户要求只保留成果和历史统计。
// Evidence: 原入口逐版本转换种子池、分片和原图运行态。
// Replacement: 下方 restorePlannerTaskFile。
// Risk: 未完成搜索丢弃；最优成果需重新验收。
// Human Review: Required
// Original code:
// export async function restorePlannerTaskFile(value: BlueprintPlannerTaskFile, registry: RegistryContract,
//   verify?: (execution: SimulationBlueprintRunRequest) => Promise<SimulationBlueprintRunReport>,
// ): Promise<BlueprintPlannerTaskFile & { request: BlueprintPlannerRequest; checkpoint: PlannerCheckpoint }> {
//   value = migrateTaskBlueprintSchemas(clonePlannerTask(value, registry));
//   const oldSubmissionRules = ["external-boundary-1", "dimension-shards-1", "warehouse-port-shards-1", "seeded-strategies-1"].includes(value.algorithmVersion);
//   if (oldSubmissionRules && !isBlueprintRecognitionRequest(value.request) && value.request.blueprintSource) {
//     const source = value.request.blueprintSource;
//     if (source.boundaries.some(boundary => boundary.kind === "facility" && boundary.direction === "output"
//       && source.blueprint.entities[boundary.entityId]?.definitionId === "storager_1")) {
//       throw new Error("协议储存箱验收规则已更新，请用保留的原蓝图重新识别；旧任务原件不变。");
//     }
//     value = { ...value, algorithmVersion: PLANNER_ALGORITHM_VERSION };
//   }
//   // 仅调度规则升级：保留结果、计数、历史和旧种子池，首次运行时创建尺寸清单。
//   // AI-CORRECTION 2026-10-11：自动提交改变验收语义，旧版本改走下方重建搜索及重新验收流程。
//   // AI-REMOVED 2026-10-11:
//   // Reason: 旧报告依赖排空夹具，不能直接升级算法标识后复用。
//   // Trigger: 协议储存箱改为周期提交。Evidence: 旧场景 externalEntities 包含排空源汇。
//   // Replacement: 下方旧算法迁移；Risk: 原图任务需要重新识别；Human Review: Required。
//   // Original code:
//   // if (["external-boundary-1", "dimension-shards-1", "warehouse-port-shards-1"].includes(value.algorithmVersion)) value = { ...value, algorithmVersion: PLANNER_ALGORITHM_VERSION };
//   if (value?.request && !isBlueprintRecognitionRequest(value.request) && value.request.blueprintSource) {
//     const file = parsePlannerTaskFile(value, registry);
//     if (!verify) return file;
//     const source = file.request.blueprintSource!;
//     const scene = blueprintRecognitionScene(registry, source);
//     const analysis = file.checkpoint.blueprintBaseline!.report.analysis;
//     const execution = analysis ? withBlueprintConverterStartup(registry, source, file.request.options, analysis, scene) : scene;
//     const report = await verify(execution);
//     const baseline = identifyBlueprintNetwork(registry, source, file.request.options, execution, report);
//     const seedContents = (candidate: PlannerCandidate) => JSON.stringify({ ...candidate.seed,
//       network: { ...candidate.seed!.network, request: null } });
//     if (JSON.stringify(baseline.request.plan) !== JSON.stringify(file.request.plan)
//       || seedContents(baseline.candidate) !== seedContents(file.checkpoint.blueprintBaseline!.candidate)) {
//       throw new Error("原图识别基线与任务不一致，请重新识别蓝图。");
//     }
//     const best = file.checkpoint.best;
//     if (best && JSON.stringify(best.candidate.execution.blueprint) !== JSON.stringify(execution.blueprint)) {
//       const base = blueprintRecognitionScene(registry, source, best.candidate.execution.blueprint);
//       const request = { ...base, probes: best.candidate.execution.probes, warmupSeconds: best.candidate.execution.warmupSeconds,
//         scene: { ...base.scene, scheduledSlots: best.candidate.execution.scene.scheduledSlots } };
//       const measured = await verify(request);
//       assertBlueprintRecognition(registry, { ...source, blueprint: request.blueprint }, measured);
//       assertBlueprintSteadyState(registry, measured, request.probes);
//       if (!meetsProductionTargets(file.request, measured) || !meetsOperatingLimits(best.candidate.supplyAudit, measured)) {
//         throw new Error("恢复的最优蓝图未通过原产率及循环供料验收。");
//       }
//     }
//     return file;
//   }
// // AI-REMOVED 2026-10-05:
// // Reason: 存取线改为盒外边界，统一仓库口与外接入口布局。
// // Trigger: 用户确认外部存取线、最多连续面数及外接传送带互斥规则。
// // Evidence: 旧实现固定设施撑大包围盒并进入面积与导出。
// // Replacement: restorePlannerTaskFile：保留输入、重置旧面积与口位状态。
// // Risk: 旧搜索种子失效，按算法版本重置。
// // Human Review: Required
// // Original code:
// //   if (value?.formatVersion === 1 && value.algorithmVersion === "compact-portfolio-2") {
// //     const file = structuredClone(value) as BlueprintPlannerTaskFile & { checkpoint: PlannerCheckpoint };
// //     if (file.checkpoint?.parallel) file.checkpoint.parallel = { ...file.checkpoint.parallel, nextShard: 0,
// //       shards: file.checkpoint.parallel.shards.map(shard => ({ ...shard, shapeVisits: {} })) };
// //     return parsePlannerTaskFile({ ...file, algorithmVersion: PLANNER_ALGORITHM_VERSION }, registry);
// //   }
// //   if (value?.formatVersion !== 1 || value.algorithmVersion !== "compact-portfolio-1") return parsePlannerTaskFile(value, registry);
// //   validateTaskRequest(registry, value.request);
// //   return parsePlannerTaskFile({ ...value, algorithmVersion: PLANNER_ALGORITHM_VERSION,
// //     checkpoint: emptyPlannerCheckpoint(), progress: { taskId: value.taskId, status: "waiting", phase: "preparing",
// //       startedAt: value.progress?.startedAt, elapsedMs: 0, estimatedProgress: null, candidateCount: 0,
// //       evaluatedProposals: 0, roundEvaluatedProposals: 0, validatedCandidateCount: 0, bestArea: null, areaHistory: [],
// //       message: "算法已更新，旧计算进度已重置，请重新开始计算。" } }, registry);
//   if (value?.formatVersion !== 1 || !oldSubmissionRules && !["compact-portfolio-1", "compact-portfolio-2", "compact-breadth-1"].includes(value.algorithmVersion)) {
//     return parsePlannerTaskFile(value, registry);
//   }
//   const file = structuredClone(value) as BlueprintPlannerTaskFile & { request: BlueprintPlannerRequest; checkpoint: PlannerCheckpoint };
//   if ((file.request.options.warehouseBus as string) === "free") Object.assign(file.request.options, { warehouseBus: "corner" });
//   validateTaskRequest(registry, file.request);
//   // AI-REMOVED 2026-10-06:
//   // Reason: 全量重置会丢失仍可用的最优蓝图、累计计算量和历史曲线。
//   // Trigger: 用户要求保留历史计算进度，只重算最后一个面积点。
//   // Evidence: 原恢复分支始终使用 emptyPlannerCheckpoint 并清空 areaHistory。
//   // Replacement: 下方保留历史并重验最优候选的迁移。
//   // Risk: 旧图重新验收增加一次仿真耗时；Human Review: Required
//   // Original code:
//   // return parsePlannerTaskFile({ ...file, algorithmVersion: PLANNER_ALGORITHM_VERSION,
//   //   checkpoint: emptyPlannerCheckpoint(), progress: { taskId: file.taskId, status: "waiting", phase: "preparing",
//   //     startedAt: file.progress?.startedAt, elapsedMs: 0, estimatedProgress: null, candidateCount: 0,
//   //     evaluatedProposals: 0, roundEvaluatedProposals: 0, validatedCandidateCount: 0, bestArea: null, areaHistory: [],
//   //     message: "存取线已改为包围盒外接入，面积规则已更新；旧计算进度已重置，请重新开始计算。" } }, registry);
//   const history = file.progress.areaHistory ?? [];
//   const restored = parsePlannerTaskFile({ ...file, algorithmVersion: PLANNER_ALGORITHM_VERSION,
//     checkpoint: { ...emptyPlannerCheckpoint(), attempt: file.checkpoint?.attempt ?? file.progress.candidateCount,
//       evaluations: file.checkpoint?.evaluations ?? file.progress.evaluatedProposals, legacyHistoryLength: history.length },
//     progress: { ...file.progress, status: "waiting", phase: "preparing", estimatedProgress: null, activeWorkerCount: 0,
//       bestArea: null, areaHistory: history, message: "历史计算进度已保留，可以继续计算。" } }, registry);
//   if (!file.checkpoint?.best) return restored;
//   const candidate = migratePlannerCandidate(registry, file.request, file.checkpoint.best.candidate);
//   if (candidate === null) return { ...restored, progress: { ...restored.progress,
//     message: "历史计算进度和曲线已保留；旧最优蓝图不满足当前边界规则，将继续搜索有效布局。" } };
//   if (!verify) throw new Error("旧最优蓝图需要仿真验收后才能恢复，请通过规划器导入任务。");
//   assertPlannerCandidateBounds(registry, candidate);
//   const report = await verify(candidate.execution);
//   // 超时、取消和服务异常不能判定布局无效，也不能自动覆盖原始任务。
//   if (report.status !== "completed") throw new Error("旧最优蓝图验收未完成，原始计算记录已保留。");
//   if (!meetsProductionTargets(file.request, report) || !meetsOperatingLimits(candidate.supplyAudit, report)) {
//     return { ...restored, progress: { ...restored.progress,
//       message: "历史计算进度和曲线已保留；旧最优蓝图未通过当前产量验收，将继续搜索有效布局。" } };
//   }
//   const portfolio = new PlannerSearchPortfolio(file.request, candidate.seed);
//   const checkpoint: PlannerCheckpoint = { ...restored.checkpoint, best: { candidate, report }, portfolio: portfolio.snapshot(),
//     legacyHistoryLength: Math.max(0, history.length - 1), result: {
//       taskId: file.taskId, blueprint: candidate.execution.blueprint, folderId: null, metrics: candidate.metrics,
//       connections: candidate.connections, measuredOutputs: report.probes.filter(probe => file.request.plan.targets.some(target => target.itemId === probe.id))
//         .map(probe => ({ itemId: probe.id, perMinute: probe.perMinute })), warmupSeconds: candidate.execution.warmupSeconds,
//       observationSeconds: report.observationSeconds, elapsedMs: restored.progress.elapsedMs } };
//   return parsePlannerTaskFile({ ...restored, checkpoint, progress: { ...restored.progress, bestArea: candidate.metrics.area,
//     areaHistory: history.length ? history.map((point, index) => index === history.length - 1 ? { ...point, bestArea: candidate.metrics.area } : point)
//       : [{ evaluatedProposals: checkpoint.evaluations, bestArea: candidate.metrics.area }],
//     message: "历史计算进度和曲线已保留；最后一个面积点已按当前规则重算，最优蓝图可继续优化。" } }, registry);
// }
//

// AI-REMOVED 2026-11-07:
// Reason: 将任务迁移统一到单一入口，消除启动后才修补状态的路径。
// Trigger: 用户要求版本检查、迁移结果立即落盘后才启动任务。
// Evidence: auto 种子在 initializeDimensions 重建后未通过输出规则校验。
// Replacement: src/blueprint-planner/task-migration.ts restorePlannerTaskFile
// Risk: Low；保留原始任务，迁移或保存失败禁止计算。
// Human Review: Required
// Original code:
// /** 算法版本不同只恢复任务事实和成果；任何旧版计算缓存都不能影响新调度。 */
// export async function restorePlannerTaskFile(value: BlueprintPlannerTaskFile, registry: RegistryContract,
//   verify?: (execution: SimulationBlueprintRunRequest) => Promise<SimulationBlueprintRunReport>,
// ): Promise<BlueprintPlannerTaskFile & { request: BlueprintPlannerRequest; checkpoint: PlannerCheckpoint }> {
//   if (value?.formatVersion !== 1 || typeof value.algorithmVersion !== "string" || !value.algorithmVersion) {
//     throw new Error("任务格式或算法版本无效。");
//   }
//   const changed = value.algorithmVersion !== PLANNER_ALGORITHM_VERSION;
//   // 先从旧任务提取稳定成果，完全不读取旧计算缓存；仅在整次恢复成功后持久化新检查点。
//   const previous = changed ? value.checkpoint as PlannerCheckpoint | undefined : undefined;
//   const original = previous?.best?.candidate;
//   const retained = original ? { report: previous!.best!.report, candidate: {
//     outlineOrigin: original.outlineOrigin, execution: original.execution,
//     metrics: original.metrics, connections: original.connections, supplyAudit: original.supplyAudit,
//     search: { seed: 0, evaluationLimit: 0, evaluations: 0, acceptedMoves: 0, routingAttempts: 0,
//       initialWireLength: 0, finalWireLength: 0, outline: { width: original.metrics.width, height: original.metrics.height } },
//   } satisfies PlannerCandidate } : null;
//   const normalized = migrateTaskBlueprintSchemas(changed
//     ? { ...value, checkpoint: { best: retained, savedBlueprintId: previous?.savedBlueprintId ?? null } } : value);
//   if (!changed) {
//     const file = parsePlannerTaskFile(normalized, registry);
//     if (!file.request.blueprintSource || !verify) return file;
//     const source = file.request.blueprintSource;
//     const scene = blueprintRecognitionScene(registry, source);
//     const analysis = file.checkpoint.blueprintBaseline!.report.analysis;
//     const execution = analysis ? withBlueprintConverterStartup(registry, source, file.request.options, analysis, scene) : scene;
//     const report = await verify(execution);
//     const baseline = identifyBlueprintNetwork(registry, source, file.request.options, execution, report);
//     const seedContents = (candidate: PlannerCandidate) => JSON.stringify({ ...candidate.seed,
//       network: { ...candidate.seed!.network, request: null } });
//     if (JSON.stringify(baseline.request.plan) !== JSON.stringify(file.request.plan)
//       || seedContents(baseline.candidate) !== seedContents(file.checkpoint.blueprintBaseline!.candidate)) {
//       throw new Error("原图识别基线与任务不一致，请重新识别蓝图。");
//     }
//     const best = file.checkpoint.best;
//     if (best && JSON.stringify(best.candidate.execution.blueprint) !== JSON.stringify(execution.blueprint)) {
//       const base = blueprintRecognitionScene(registry, source, best.candidate.execution.blueprint);
//       const request = { ...base, probes: best.candidate.execution.probes, warmupSeconds: best.candidate.execution.warmupSeconds,
//         scene: { ...base.scene, scheduledSlots: best.candidate.execution.scene.scheduledSlots } };
//       const measured = await verify(request);
//       assertBlueprintRecognition(registry, { ...source, blueprint: request.blueprint }, measured);
//       assertBlueprintSteadyState(registry, measured, request.probes);
//       if (!meetsProductionTargets(file.request, measured) || !meetsOperatingLimits(best.candidate.supplyAudit, measured)) {
//         throw new Error("恢复的最优蓝图未通过原产率及循环供料验收。");
//       }
//     }
//     return file;
//   }
//   const file = normalized as BlueprintPlannerTaskFile & { request: BlueprintPlannerRequest; checkpoint: PlannerCheckpoint };
//   if ((file.request.options.warehouseBus as string) === "free") Object.assign(file.request.options, { warehouseBus: "corner" });
//   validateTaskRequest(registry, file.request);
//   const history = file.progress.areaHistory ?? [];
//   let checkpoint: PlannerCheckpoint = { ...emptyPlannerCheckpoint(), attempt: file.progress.candidateCount,
//     evaluations: file.progress.evaluatedProposals, legacyHistoryLength: history.length,
//     failureSummary: migratePlannerFailureSummary(previous?.failureSummary, value.algorithmVersion,
//       PLANNER_ALGORITHM_VERSION, file.progress.candidateCount, file.progress.evaluatedProposals) };
//   if (file.request.blueprintSource) {
//     if (!verify) throw new Error("算法更新后需要重新识别原始蓝图，请通过规划器继续任务。");
//     const source = file.request.blueprintSource;
//     let execution = blueprintRecognitionScene(registry, source);
//     let report = await verify(execution);
//     if (report.analysis) {
//       execution = withBlueprintConverterStartup(registry, source, file.request.options, report.analysis, execution);
//       report = await verify(execution);
//     }
//     const baseline = identifyBlueprintNetwork(registry, source, file.request.options, execution, report);
//     if (JSON.stringify(baseline.request.plan) !== JSON.stringify(file.request.plan)) throw new Error("原图产率基线变化，请重新识别蓝图。");
//     checkpoint = { ...checkpoint, blueprintBaseline: { candidate: baseline.candidate, report } };
//   }
//   let message = "算法已更新：历史统计与曲线已保留，搜索状态已重建。";
//   if (file.checkpoint?.best) {
//     if (!verify) throw new Error("旧最优蓝图需要仿真验收后才能恢复，请通过规划器导入任务。");
//     const candidate = migratePlannerCandidate(registry, file.request, file.checkpoint.best.candidate);
//     if (candidate) {
//       assertPlannerCandidateBounds(registry, candidate);
//       const report = await verify(candidate.execution);
//       if (report.status !== "completed") throw new Error("最优蓝图验收未完成，原始任务已保留。");
//       if (meetsProductionTargets(file.request, report) && meetsOperatingLimits(candidate.supplyAudit, report)) {
//         assertPlannerWarehousePorts(registry, file.request, candidate);
//         if (file.request.blueprintSource) {
//           assertBlueprintRecognition(registry, { ...file.request.blueprintSource, blueprint: candidate.execution.blueprint }, report);
//           assertBlueprintSteadyState(registry, report, candidate.execution.probes);
//           assertBlueprintPreserved(registry, file.request, checkpoint.blueprintBaseline!.candidate.seed!, candidate.execution.blueprint);
//         }
//         checkpoint.best = { candidate, report };
//         checkpoint.savedBlueprintId = file.checkpoint.savedBlueprintId;
//         checkpoint.result = { taskId: file.taskId, blueprint: candidate.execution.blueprint, folderId: null,
//           metrics: candidate.metrics, connections: candidate.connections,
//           // 2026-10-16：迁移成果也按净产率交付，避免把同物品外部输入计为新增产出。
//           measuredOutputs: report.probes.filter(probe => file.request.plan.targets.some(target => target.itemId === probe.id))
//             .map(probe => ({ itemId: probe.id, perMinute: plannerOutputPerMinute(file.request, report, probe.id) })), warmupSeconds: candidate.execution.warmupSeconds,
//           observationSeconds: report.observationSeconds, elapsedMs: file.progress.elapsedMs };
//       }
//     }
//     if (!checkpoint.best) message = "历史统计与曲线已保留；旧成果未通过当前验收，将重新寻找有效布局。";
//   }
//   return parsePlannerTaskFile({ ...file, algorithmVersion: PLANNER_ALGORITHM_VERSION, checkpoint,
//     progress: { ...file.progress, status: "waiting", phase: "preparing", estimatedProgress: null, activeWorkerCount: 0,
//       roundEvaluatedProposals: 0, bestArea: checkpoint.best?.candidate.metrics.area ?? null, areaHistory: history, message } }, registry);
// }

/** JSON 边界验证失败时拒绝导入，不能悄悄丢弃检查点后从头计算。 */
export function parsePlannerTaskFile(value: unknown, registry: RegistryContract): BlueprintPlannerTaskFile & { request: BlueprintPlannerRequest; checkpoint: PlannerCheckpoint } {
  try {
    const file = normalizePlannerTaskEngineKinds(clonePlannerTask(value, registry)) as BlueprintPlannerTaskFile & { request: BlueprintPlannerRequest; checkpoint: PlannerCheckpoint };
    if (file?.formatVersion !== 1 || file.algorithmVersion !== PLANNER_ALGORITHM_VERSION) throw new Error("任务格式或算法版本不兼容。");
    if (typeof file.taskId !== "string" || !file.taskId || file.taskId.length > 200) throw new Error("任务编号无效。");
    Object.assign(file, { title: normalizePlannerTaskTitle(file.title) });
    assertJson(file);
    const { request, checkpoint: point, progress } = file;
    // 未启动任务保存的是可继续编辑的草稿，不要求计算次数已经填写。
    const allowZeroBudget = !!progress && !hasPlannerStarted(progress);
    validateTaskRequest(registry, request, allowZeroBudget);
    const outputModes = new Set(Array.from({ length: MAX_PLANNER_OUTPUT_MODES }, (_, variant) =>
      plannerOutputModeKey(resolvePlannerOutputAttempt(request, variant).request.options)));
    const validShapeOutput = (mode: string) => {
      if (outputModes.has(mode)) return true;
      if (!point?.branches) return false;
      try {
        const separator = mode.indexOf(":");
        const solidOutput = separator < 0 ? mode : mode.slice(0, separator);
        if (solidOutput !== "warehouse" && solidOutput !== "stash") return false;
        const outputs: unknown = separator < 0 ? [] : JSON.parse(decodeURIComponent(mode.slice(separator + 1)));
        if (!Array.isArray(outputs)) return false;
        const policies = new Map((request.options.itemPolicies ?? []).map(policy => [policy.itemId, { ...policy }]));
        for (const row of outputs) {
          if (!Array.isArray(row) || row.length !== 2 || typeof row[0] !== "string"
            || !["warehouse", "stash", "external", "conduit"].includes(row[1]) || !policies.has(row[0])) return false;
          policies.set(row[0], { ...policies.get(row[0])!, output: row[1] });
        }
        const resolved = restorePlannerOutputRequest(request, { ...request.options, solidOutput,
          ...(request.options.itemPolicies ? { itemPolicies: [...policies.values()] } : {}) });
        return plannerOutputModeKey(resolved.options) === mode;
      } catch { return false; }
    };
    if (!point || !progress || progress.taskId !== file.taskId) throw new Error("任务缺少检查点或进度。");
    if (point.branches !== undefined) assertPlannerBranchCheckpoint(point.branches);
    if ((point.branches || point.branchOrigins || point.branchVersions) && !point.parallel) throw new Error("分支账本缺少分片归属。");
    if (point.failureSummary !== undefined) assertPlannerFailureSummary(point.failureSummary, file.algorithmVersion);
    if (progress.planningStarted !== undefined && typeof progress.planningStarted !== "boolean") throw new Error("规划启动状态无效。");
    if (progress.initialArea !== undefined && (!Number.isSafeInteger(progress.initialArea) || progress.initialArea <= 0)) {
      throw new Error("初始面积基准无效。");
    }
    if (point.randomSeed !== undefined) assertPlannerRandomState(point.randomSeed);
    if (point.unspentEvaluations !== undefined && (!Number.isSafeInteger(point.unspentEvaluations) || point.unspentEvaluations < 0)) {
      throw new Error("剩余完整批次预算无效。");
    }
    if (point.unspentEvaluationsOwner !== undefined && (!Number.isSafeInteger(point.unspentEvaluationsOwner)
      || point.unspentEvaluationsOwner < 0 || point.unspentEvaluationsOwner >= PLANNER_SHARD_COUNT
      || (point.unspentEvaluations ?? 0) > 0 && !point.parallel?.ownedShards.includes(point.unspentEvaluationsOwner))) {
      throw new Error("剩余预算的分片归属无效。");
    }
    for (const count of [point.attempt, point.evaluations, progress.candidateCount, progress.validatedCandidateCount]) {
      if (!Number.isSafeInteger(count) || count < 0) throw new Error("任务计数无效。");
    }
    // 旧任务未暴露提案进度；以已持久化检查点恢复累计，旧本轮无记录则归零。
    const evaluatedProposals = progress.evaluatedProposals ?? point.evaluations;
    const roundEvaluatedProposals = progress.roundEvaluatedProposals ?? 0;
    const roundEvaluationBudget = point.roundEvaluationBudget ?? request.options.evaluationsPerRound;
    if (!Number.isSafeInteger(roundEvaluationBudget) || roundEvaluationBudget < 0
      || evaluatedProposals !== point.evaluations || !Number.isSafeInteger(roundEvaluatedProposals)
      || roundEvaluatedProposals < 0 || roundEvaluatedProposals > evaluatedProposals
      || roundEvaluatedProposals > roundEvaluationBudget) throw new Error("尝试计数无效。");
    if (!Number.isFinite(progress.elapsedMs) || progress.elapsedMs < 0 || !Number.isFinite(progress.startedAt)
      || point.attempt !== progress.candidateCount || progress.validatedCandidateCount > point.attempt
      || !["running", "waiting", "saving", "completed", "cancelled", "failed", "save-failed"].includes(progress.status)) throw new Error("任务进度无效。");
    if (!Array.isArray(point.portfolio?.pools) || point.portfolio.pools.length > MAX_PLANNER_OUTPUT_MODES) throw new Error("搜索池无效。");
    const portfolio = new PlannerSearchPortfolio(request);
    portfolio.restore(point.portfolio);
// AI-REMOVED 2026-10-03:
// Reason: 自动去向改为逐物品组合，检查点需要保留每种组合。
// Trigger: 用户要求精确配置物品。
// Evidence: 原搜索和恢复只读取全局 solidOutput。
// Replacement: restorePlannerOutputRequest
// Risk: 种子池上限增为 64 种组合。
// Human Review: Required
// Original code:
//     const seedRequest = (mode: BlueprintPlannerRequest["options"]["solidOutput"]) => request.options.solidOutput === "auto"
//       ? { ...request, options: { ...request.options, solidOutput: mode } } : request;

    for (const pool of point.portfolio.pools) for (const entry of pool.entries) {
      validateTaskRequest(registry, entry.seed.network.request, allowZeroBudget);
      restorePlannerSeed(registry, restorePlannerOutputRequest(request, entry.seed.network.request.options), entry.seed);
    }
    if (request.blueprintSource) {
      const baseline = point.blueprintBaseline;
      if (!baseline?.candidate.seed || baseline.report.status !== "completed"
        || JSON.stringify(baseline.candidate.execution.blueprint) !== JSON.stringify(excludeDisconnectedBlueprintPipes(registry, request.blueprintSource).input.blueprint)) throw new Error("蓝图任务缺少原图识别基线。");
      const identified = identifyBlueprintNetwork(registry, request.blueprintSource, request.options, baseline.candidate.execution, baseline.report);
      if (JSON.stringify(identified.request.plan) !== JSON.stringify(request.plan)
        || baseline.candidate.seed.requestKey !== plannerRequestKey(request)) throw new Error("蓝图任务产率基线或输入配置不一致。");
    }
    for (const candidate of [point.blueprintBaseline?.candidate ?? null, point.best?.candidate ?? null, point.pendingCandidate]) {
      if (candidate === null) continue;
      if (!candidate?.execution?.blueprint || candidate.execution.blueprint.schemaVersion !== BLUEPRINT_SCHEMA_VERSION
        || !Array.isArray(candidate.execution.blueprint.entityOrder) || !Array.isArray(candidate.connections)
        || !Array.isArray(candidate.supplyAudit?.operatingLimits) || !Number.isSafeInteger(candidate.search?.evaluations)
        || candidate.search.evaluations < 0 || !Number.isFinite(candidate.metrics?.area) || candidate.metrics.area <= 0) throw new Error("候选蓝图无效。");
      for (const id of candidate.execution.blueprint.entityOrder) {
        const entity = candidate.execution.blueprint.entities[id];
        if (!entity || registry.queries.findEntityDefinition(entity.definitionId) === null
          || !Number.isFinite(entity.position.x) || !Number.isFinite(entity.position.y)) throw new Error("候选蓝图包含无效设备。");
      }
      assertPlannerCandidateBounds(registry, candidate);
      if (candidate !== point.blueprintBaseline?.candidate) assertPlannerWarehousePorts(registry, request, candidate);
      if (candidate.seed) restorePlannerSeed(registry, restorePlannerOutputRequest(request, candidate.seed.network.request.options), candidate.seed);
      if (request.blueprintSource) assertBlueprintPreserved(registry, request, point.blueprintBaseline!.candidate.seed!, candidate.execution.blueprint, candidate.seed);
    }
    if (point.best !== null && (!Array.isArray(point.best.report?.probes) || point.best.report.status !== "completed"
      || !meetsReactorProduction(registry, point.best.candidate, point.best.report))) throw new Error("最优结果缺少有效的验证报告。");
    if (point.result !== null && (point.result.taskId !== file.taskId || !point.best
      || point.result.blueprint.blueprintId !== point.best.candidate.execution.blueprint.blueprintId)) throw new Error("结果与检查点不匹配。");
    if (request.manualLayout?.enabled && point.result && point.best
      && (point.result.manualTransform?.rotation !== point.best.candidate.manualTransform?.rotation
        || point.result.manualTransform?.translation?.x !== point.best.candidate.manualTransform?.translation.x
        || point.result.manualTransform?.translation?.y !== point.best.candidate.manualTransform?.translation.y)) {
      throw new Error("结果的人工整体变换与检查点不一致。");
    }
    if (point.result && point.best) assertPlannerCandidateBounds(registry, { ...point.best.candidate,
      execution: { ...point.best.candidate.execution, blueprint: point.result.blueprint }, metrics: point.result.metrics });
    if (!request.blueprintSource && point.result && point.best) assertPlannerResultMatchesCandidate(point.best.candidate, point.result);
    if (point.savedBlueprintId !== null && typeof point.savedBlueprintId !== "string") throw new Error("保存记录无效。");
    const history = progress.areaHistory ?? [];
    const legacyHistoryLength = point.legacyHistoryLength ?? 0;
    if (!Number.isSafeInteger(legacyHistoryLength) || legacyHistoryLength < 0 || legacyHistoryLength > history.length) throw new Error("历史曲线边界无效。");
    // 2026-10-15：多次算法更新前的曲线可能跨规则上升；历史段只校验数值与累计横轴，新段严格改善。
    if (!Array.isArray(history) || history.some((entry, index) => !Number.isSafeInteger(entry.evaluatedProposals)
      || entry.evaluatedProposals < 0 || entry.evaluatedProposals > point.evaluations
      || !Number.isSafeInteger(entry.bestArea) || entry.bestArea <= 0
      || (index > 0 && (entry.evaluatedProposals < history[index - 1]!.evaluatedProposals
        || (index > legacyHistoryLength && entry.bestArea >= history[index - 1]!.bestArea))))) throw new Error("面积曲线无效。");
    if (history.length > legacyHistoryLength && (point.best === null || history.at(-1)!.bestArea < point.best.candidate.metrics.area)) throw new Error("面积曲线与最优结果不匹配。");
    if (point.parallel) {
      const parallel = point.parallel;
      if (parallel.dimensionSchedule !== undefined) {
        if ((request.options.warehousePortPlacement === "full-side") !== !!parallel.dimensionSchedule.warehousePorts) throw new Error("尺寸调度与取货口规则不一致。");
        if (JSON.stringify(parallel.dimensionSchedule.limits) !== JSON.stringify(resolvePlannerDimensionConstraint(registry, request))) throw new Error("尺寸调度与任务限制不一致。");
        // AI-REMOVED 2026-11-29:
        // Reason: 设备组跨度归候选验证。
        // Trigger: 普通自动规划和高级自动规划共用生产准备、尺寸分片及组合调度。
        // Evidence: 原路径读取摆位状态或单独推导人工准备游标。
        // Replacement: 下方绝对尺寸与显式物理边验证。
        // Risk: 旧算法计算缓存需要迁移。Human Review: Required。
        // Original code:
        //         if (JSON.stringify(parallel.dimensionSchedule.manualSpans) !== JSON.stringify(manualFrameSpans(registry, request.manualLayout))) throw new Error("尺寸调度与人工设备跨度不一致。");
        if (JSON.stringify(parallel.dimensionSchedule.boundaryMinimum) !== JSON.stringify(
          manualBoundaryMinimumLengths(registry, request.manualLayout, request.options.warehouseBus))) throw new Error("尺寸调度与逐物理边存取口约束不一致。");
        if (JSON.stringify(parallel.dimensionSchedule.manualPosition) !== JSON.stringify(manualPositionOutlineConstraint(registry, request.manualLayout))) throw new Error("尺寸调度与人工精确定位不一致。");
        if (parallel.dimensionSchedule.warehouseSides !== undefined && JSON.stringify(parallel.dimensionSchedule.warehouseSides) !== JSON.stringify(plannerWarehouseSides(request))) throw new Error("尺寸调度与物理存取边不一致。");
        // 缺省字段只兼容旧版默认映射；旧调度不可能携带新增的非默认物理边配置。
        if (parallel.dimensionSchedule.warehouseSides === undefined && request.manualLayout?.enabled
          && plannerWarehouseSides(request)!.some((side, index) => side !== [2, 3, 1][index])) {
          throw new Error("非默认人工存取边缺少对应的尺寸调度身份。");
        }
        assertPlannerDimensionSchedule(parallel.dimensionSchedule, parallel.shards);
        if (parallel.count !== PLANNER_SHARD_COUNT || point.best
          && parallel.dimensionSchedule.targetArea !== point.best.candidate.metrics.area) throw new Error("尺寸调度与最优面积不一致。");
      } else if (parallel.shards?.some(shard => shard.dimensions !== undefined || shard.dimensionCursor !== undefined)) {
        throw new Error("分片尺寸缺少调度身份。");
      }
      if (!Number.isSafeInteger(parallel.count) || parallel.count < 1 || parallel.count > 32
        || !Number.isSafeInteger(parallel.nextShard) || parallel.nextShard < 0 || parallel.nextShard >= parallel.count
        || parallel.originTaskId.length < 1 || parallel.requestKey !== plannerRequestKey(request)
        || !Number.isSafeInteger(parallel.baseAttempt) || parallel.baseAttempt < 0
        || (parallel.baseVariant !== undefined && (!Number.isSafeInteger(parallel.baseVariant)
          || parallel.baseVariant < 0))
        || !Number.isSafeInteger(parallel.baseEvaluations) || parallel.baseEvaluations < 0
        || !Number.isSafeInteger(parallel.baseValidatedCandidates) || parallel.baseValidatedCandidates < 0
        || !Array.isArray(parallel.shards) || parallel.shards.length !== parallel.count
        || !Array.isArray(parallel.ownedShards) || parallel.ownedShards.length < 1
        || parallel.ownedShards.some(index => !Number.isSafeInteger(index) || index < 0 || index >= parallel.count)
        || new Set(parallel.ownedShards).size !== parallel.ownedShards.length
        || parallel.shards.some((shard, index) => shard.index !== index
          || !Number.isSafeInteger(shard.nextVariant) || shard.nextVariant < (parallel.baseVariant ?? parallel.baseAttempt) + index
          || (shard.nextVariant - (parallel.baseVariant ?? parallel.baseAttempt) - index) % parallel.count !== 0
          || !Number.isSafeInteger(shard.attempts) || shard.attempts < 0
          || shard.nextVariant !== (parallel.baseVariant ?? parallel.baseAttempt) + index + shard.attempts * parallel.count
          || !Number.isSafeInteger(shard.evaluations) || shard.evaluations < 0
          || !Number.isSafeInteger(shard.validatedCandidates) || shard.validatedCandidates < 0
          || shard.validatedCandidates > shard.attempts
          || !shard.shapeVisits || typeof shard.shapeVisits !== "object" || Array.isArray(shard.shapeVisits)
          || (shard.searchTarget !== undefined && (typeof shard.searchTarget !== "string"
            || shard.searchTarget.length === 0 || shard.searchTarget.length > 1024))
          || Object.entries(shard.shapeVisits).some(([key, visits]) => (request.options.warehousePortPlacement === "full-side"
            ? !/^warehouse\/\d+\/\d+\/[0-3]$/.test(key)
            : (!/^.+\/\d+\/\d+$/.test(key) || !validShapeOutput(key.split("/").slice(0, -2).join("/"))))
            || !Number.isSafeInteger(visits) || visits < 0)
          || Object.values(shard.shapeVisits).reduce((sum, visits) => sum + visits, 0) > shard.attempts
          || (shard.shapeEvaluations !== undefined && (!shard.shapeEvaluations || typeof shard.shapeEvaluations !== "object"
            || Array.isArray(shard.shapeEvaluations)
            || Object.entries(shard.shapeEvaluations).some(([key, used]) => !(shard.shapeVisits[key]! > 0)
              || !Number.isSafeInteger(used) || used < 0)
            || Object.values(shard.shapeEvaluations).reduce((sum, used) => sum + used, 0) > shard.evaluations))
          || !Array.isArray(shard.portfolio?.pools))) throw new Error("分片检查点无效。");
      if (point.attempt !== parallel.baseAttempt + parallel.shards.reduce((sum, shard) => sum + shard.attempts, 0)
        || point.evaluations !== parallel.baseEvaluations + parallel.shards.reduce((sum, shard) => sum + shard.evaluations, 0)
        || progress.validatedCandidateCount !== parallel.baseValidatedCandidates
          + parallel.shards.reduce((sum, shard) => sum + shard.validatedCandidates, 0)
        || point.pendingCandidate !== null) throw new Error("分片汇总计数无效。");
      const branchRecords = new Map(point.branches?.selections.map(record => [record.selection.sequence, record]));
      if (parallel.branchFork && (!Number.isSafeInteger(parallel.branchFork.sequence) || parallel.branchFork.sequence < 0
        || parallel.branchFork.sequence > (point.branches?.sequence ?? 0)
        || typeof parallel.branchFork.fingerprint !== "string" || !parallel.branchFork.fingerprint)) throw new Error("离线分支起点无效。");
      if (point.branches) {
        const branchSchedule = parallel.dimensionSchedule;
        if (!branchSchedule?.units || point.branches.generation !== branchSchedule.generation) {
          throw new Error("分支账本与当前目标目录不一致。");
        }
        const totals = new Map<number, number>();
        for (const { selection, used } of branchRecords.values()) {
          if (selection.owner >= parallel.count) throw new Error("分支选择的归属无效。");
          totals.set(selection.owner, (totals.get(selection.owner) ?? 0) + used);
        }
        for (const [index, used] of totals) {
          if (used > parallel.shards[index]!.evaluations) throw new Error("分支实绩超过分片已结算次数。");
        }
        for (const [id, cursor] of Object.entries(point.branches.combinations)) {
          if (!cursor.seed) continue;
          if (cursor.seed.unitKey !== id && !cursor.seed.unitKey?.startsWith(id + "/reactor-")) {
            throw new Error("分支游标混入另一组合的种子。");
          }
          restorePlannerSeed(registry, restorePlannerOutputRequest(request, cursor.seed.network.request.options), cursor.seed);
        }
      }
      for (const [key, origin] of Object.entries(point.branchOrigins ?? {})) {
        if (!branchRecords.has(Number(key)) || String(Number(key)) !== key || !origin || typeof origin.scope !== "string" || !origin.scope
          || ![origin.generation, origin.sequence, origin.cycle, origin.round, origin.version].every(Number.isSafeInteger)
          || origin.generation < 0 || origin.sequence <= 0 || origin.cycle <= 0 || origin.round <= 0 || origin.version < 0) {
          throw new Error("离线分支选择来源无效。");
        }
      }
      for (const [scope, versions] of Object.entries(point.branchVersions ?? {})) {
        if (!scope || !Array.isArray(versions) || !versions.length || versions.some(version => !version
          || !Number.isSafeInteger(version.round) || version.round < 0 || !Number.isSafeInteger(version.firstSequence)
          || version.firstSequence < 1 || !version.weights || !Array.isArray(version.adjustments))) {
          throw new Error("离线分支反馈版本无效。");
        }
      }
      for (const origin of Object.values(point.branchOrigins ?? {})) {
        if (!point.branchVersions?.[origin.scope]?.some(version => version.round === origin.version)) {
          throw new Error("离线分支选择缺少实际使用的反馈版本。");
        }
      }
      for (const shard of parallel.shards) {
        if (shard.pendingBranch) {
          const { sequence, verificationId } = shard.pendingBranch;
          const first = (parallel.baseVariant ?? parallel.baseAttempt) + shard.index;
          if (!shard.pendingCandidate || branchRecords.get(sequence)?.selection.owner !== shard.index
            || !Number.isSafeInteger(verificationId) || verificationId < first || verificationId >= shard.nextVariant
            || (verificationId - first) % parallel.count !== 0) throw new Error("待验收候选与分支领取不匹配。");
        }
        if (shard.index === 0 && parallel.dimensionSchedule?.units) {
          const units = parallel.dimensionSchedule.units;
          assertPlannerUnitCatalog(units);
          if (!request.blueprintSource) {
            const expected = createReactorProductionDomain(registry, createManualProductionNetwork(registry, request));
            const actual = units.reactorProduction;
            if (JSON.stringify(expected.count === "1" ? undefined : expected) !== JSON.stringify(actual)) {
              throw new Error("反应池分组目录与当前计划或保护身份不一致。");
            }
          }
          const reference = units.reference;
          if (reference) restorePlannerSeed(registry, restorePlannerOutputRequest(request, reference.seed.network.request.options), reference.seed);
        }
        if (shard.unitStates !== undefined) {
          const schedule = parallel.dimensionSchedule;
          if (!shard.unitStates || typeof shard.unitStates !== "object" || Array.isArray(shard.unitStates)
            || Object.keys(shard.unitStates).length > 0 && !schedule?.units) throw new Error("搜索组合检查点无效。");
          const dimensions = new Map(shard.dimensions?.map(dimension =>
            [plannerDimensionIdentity(dimension), dimension]));
          for (const [key, unit] of Object.entries(shard.unitStates)) {
            const dimension = dimensions.get(key);
            if (!dimension || !unit || !Number.isSafeInteger(unit.cursor) || unit.cursor < 0 || unit.cursor > shard.attempts
              || !Number.isSafeInteger(unit.used) || unit.used < 0 || unit.used >= schedule!.attemptsPerTask
              || unit.used > shard.evaluations || unit.used > 0 && !unit.strategy
              || unit.strategy && JSON.stringify(unit.strategy) !== JSON.stringify(plannerUnitStrategy(schedule!.units!, key,
                plannerDimensionUnitCursor(parallel.shards, shard.index, dimension, unit.cursor), point.randomSeed!))) {
              throw new Error("搜索组合游标、策略或已用预算无效。");
            }
            if (unit.seed) {
              if (unit.seed.unitKey !== unit.strategy?.unitKey) throw new Error("搜索组合状态混入另一拓扑。");
              restorePlannerSeed(registry, restorePlannerOutputRequest(request, unit.seed.network.request.options), unit.seed);
            }
          }
        }
        if (shard.strategyStates !== undefined) {
          if (point.randomSeed === undefined) throw new Error("策略检查点缺少任务随机种子。");
          assertPlannerStrategyStates(shard.strategyStates, shard.attempts);
        }
        if (shard.pendingCandidate) {
          assertPlannerCandidateBounds(registry, shard.pendingCandidate);
          assertPlannerWarehousePorts(registry, request, shard.pendingCandidate);
        }
        const pool = new PlannerSearchPortfolio(request);
        pool.restore(shard.portfolio);
        if (shard.pendingCandidate !== null && (!shard.pendingCandidate.execution?.blueprint
          || !Number.isSafeInteger(shard.pendingCandidate.search?.evaluations))) throw new Error("分片候选无效。");
      }
    }
    if (progress.activeWorkerCount !== undefined && (!Number.isSafeInteger(progress.activeWorkerCount)
      || progress.activeWorkerCount < 0 || progress.activeWorkerCount > 32)) throw new Error("并行状态无效。");
    // 只从零提案记录或尚未缩框的第一代调度恢复确定的起点，不以当前最优面积猜测历史起点。
    // AI-CORRECTION 2026-10-13：零提案成功也可能是直接复验，无法证明首次搜索基准；只从第一代调度恢复。
    const initialArea = progress.initialArea ?? (point.parallel?.dimensionSchedule?.generation === 0
      ? point.parallel.dimensionSchedule.targetArea : undefined);
    return { ...file, progress: { ...progress, evaluatedProposals, roundEvaluatedProposals, areaHistory: history,
      ...(initialArea === undefined ? {} : { initialArea }),
      ...(progress.activeWorkerCount === undefined ? {} : { activeWorkerCount: 0 }) } };
  } catch (error) {
    throw new Error(`无法读取计算任务：${error instanceof Error ? error.message : String(error)}`);
  }
}

/** 识别任务尚无生产计划，参数校验与计划校验分开复用。 */
// AI-CORRECTION 2026-10-26：保留现有公开任务选项与任意正整数预算校验，不恢复旧的整千限制。
// AI-CORRECTION 2026-11-19：默认仍要求正安全整数；明确未启动的存档校验可允许表示未填写的 0。
export function validatePlannerTaskOptions(options: BlueprintPlannerOptions, allowZeroBudget = false): void {
  if (!options) throw new Error("计算参数无效。");
  validatePlannerDimensionOptions(options);
  if (options.blueprintOptimizations !== undefined) {
    const value = options.blueprintOptimizations;
    const keys = ["reassignPorts", "reassignConnections", "rebuildLogistics", "mergeBoundaryFacilities"] as const;
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== keys.length
      || keys.some(key => typeof value[key] !== "boolean")) throw new Error("蓝图优化项目必须是四个明确的开关。");
  }
  if (options.warehousePortPlacement !== undefined && !["any", "continuous", "full-side"].includes(options.warehousePortPlacement)) throw new Error("未知取货口摆放规则。");
  if (options.warehousePortPlacement === "full-side" && options.warehouseBus !== "straight") throw new Error("连续且占据一边要求存取线使用一面。");
  if (options.concurrency !== undefined && options.concurrency !== "auto" && (!Number.isSafeInteger(options.concurrency)
    || options.concurrency < 1 || options.concurrency > 32)) throw new Error("并发计算数必须介于 1 到 32。");
  if (options.gpu !== undefined && typeof options.gpu !== "boolean") throw new Error("GPU 辅助计算选项必须为布尔值。");
  if (options.randomSeed !== undefined) assertPlannerRandomState(options.randomSeed);
  if (options.initialArea !== undefined && (!Number.isSafeInteger(options.initialArea)
    || options.initialArea <= 0 || options.initialArea > 4900)) throw new Error("固定初始面积必须是 1 到 4900 的整数。");
  for (const key of ["stopAfterFirstSolution", "deterministicSearch"] as const) {
    if (options[key] !== undefined && typeof options[key] !== "boolean") throw new Error(`搜索执行选项必须为布尔值：${key}`);
  }
  if (options.deterministicSearch && (options.concurrency === undefined || options.concurrency === "auto")) {
    throw new Error("确定性搜索需要明确的并发数。");
  }
  for (const key of ["solidSupply", "fluidSupply", "warehouseBus", "solidOutput", "byproducts", "plantStartup"] as const) {
    const choices = { solidSupply: ["external", "warehouse"], fluidSupply: ["external", "conduit"], warehouseBus: ["straight", "corner", "u-shaped"],
      solidOutput: ["auto", "warehouse", "stash"], byproducts: ["destroy", "output"], plantStartup: ["preload", "warehouse"] };
    if (!choices[key].includes(options[key])) throw new Error(`无效的规划选项：${key}`);
  }
  // AI-REMOVED 2026-10-21:
  // Reason: 续算须保留首解结算后的任意整数尾额，不能在导入时拒绝。
  // Trigger: 用户要求累计预算完整执行。
  // Evidence: v52 针剂剩余 8641 次不符合旧约束。
  // Replacement: 下方正安全整数校验，与 Host 和生产网络一致。
  // Risk: Low。Human Review: Required
  // Original code:
  // if (!Number.isSafeInteger(options.evaluationsPerRound) || options.evaluationsPerRound < 1000 || options.evaluationsPerRound % 1000 !== 0) throw new Error("每轮计算次数必须是大于零的 1000 整数倍。");
  // AI-REMOVED 2026-11-19:
  // Reason: 未启动草稿中的 0 代表暂未填写，不应阻断带成果任务的复制与恢复。
  // Trigger: inherited-zero-budget 复制在 parsePlannerTaskFile 阶段被拦截。
  // Evidence: 真实浏览器显示每轮计算次数必须为正安全整数，任务数量与选中身份均未改变。
  // Replacement: evaluation-budget.ts；默认严格，草稿调用方显式允许 0。
  // Risk: Low；启动与已开算存档仍要求正安全整数。Human Review: Required
  // Original code:
  // if (!Number.isSafeInteger(options.evaluationsPerRound) || options.evaluationsPerRound <= 0) throw new Error("每轮计算次数必须为正安全整数。");
  assertPlannerEvaluationBudget(options.evaluationsPerRound, allowZeroBudget);
  if (options.converterStartup !== undefined && !["manual", "tank", "reject"].includes(options.converterStartup)) throw new Error("未知转化设备启动方式。");
}

export function validateTaskRequest(registry: RegistryContract, request: BlueprintPlannerRequest, allowZeroBudget = false): void {
  validateManualLayout(registry, request);
  const { plan, options } = request;
  const itemRules = new PlannerItemRules(registry, options);
  if (options.warehousePortPlacement === "full-side") {
    if (request.blueprintSource) {
      // AI-REMOVED 2026-10-11:
      // Reason: 统一原图固体入口校验，避免与识别及 UI 重复定义规则。
      // Trigger: 第三档的供料硬约束；Evidence: 相同边界判断出现在识别和任务恢复入口。
      // Replacement: invalidBlueprintWarehouseSupplies；Risk: Low；Human Review: Required。
      // Original code:
      // for (const boundary of request.blueprintSource.boundaries) if (boundary.direction === "input" && boundary.itemId
      //   && itemRules.isSolid(boundary.itemId) && request.blueprintSource.blueprint.entities[boundary.entityId]?.definitionId !== "unloader_1") {
      if (invalidBlueprintWarehouseSupplies(registry, request.blueprintSource, options).length) {
        throw new Error("连续且占据一边要求所有固体入口使用仓库取货口。");
      }
    } else {
      const environment = new PlannerSupplyRules(registry, plan, options.converterStartup).view();
      if (collectPlannerItemBoundaries(registry, plan, environment).some(row => row.supply && itemRules.requiresWarehouseSupply(row.itemId))) {
        throw new Error("连续且占据一边要求所有外供固体使用仓库取货口。");
      }
    }
  }
  if (request.blueprintSource) {
    validateBlueprintPlannerDimensionOptions(options);
    const { blueprint, boundaries, activeActivityIds } = request.blueprintSource;
    if (blueprint.schemaVersion !== BLUEPRINT_SCHEMA_VERSION || !blueprint.entityOrder.length
      || !Array.isArray(boundaries) || !Array.isArray(activeActivityIds)
      || boundaries.some(boundary => !blueprint.entities[boundary.entityId] || !boundary.itemId
        || !registry.queries.findItemDefinition(boundary.itemId) || !["input", "output"].includes(boundary.direction)
        || !["port", "facility"].includes(boundary.kind))) throw new Error("原蓝图或边界配置无效。");
  }
// AI-REMOVED 2026-10-07:
// Reason: 识别和规划任务复用计算参数校验，避免两套规则漂移。
// Trigger: 用户要求识别任务可恢复、自动识别出口与预览联动。
// Evidence: 原实现只在识别成功后建任务，边界必须全部手动补齐。
// Replacement: src/blueprint-planner/task-checkpoint.ts validatePlannerTaskOptions
// Risk: 已保存规划任务保留原有格式和验收；Human Review: Required
// Original code:
//   if (options.concurrency !== undefined && options.concurrency !== "auto" && (!Number.isSafeInteger(options.concurrency)
//     || options.concurrency < 1 || options.concurrency > 32)) throw new Error("并发计算数必须介于 1 到 32。");
//   if (options.gpu !== undefined && typeof options.gpu !== "boolean") throw new Error("GPU 辅助计算选项必须为布尔值。");
//   if (typeof plan.name !== "string" || typeof plan.sourceBaseId !== "string" || typeof plan.containsModules !== "boolean") throw new Error("产线信息无效。");
//   for (const key of ["solidSupply", "fluidSupply", "warehouseBus", "solidOutput", "byproducts", "plantStartup"] as const) {
//     const choices = { solidSupply: ["external", "warehouse"], fluidSupply: ["external", "conduit"], warehouseBus: ["straight", "corner", "u-shaped"],
//       solidOutput: ["auto", "warehouse", "stash"], byproducts: ["destroy", "output"], plantStartup: ["preload", "warehouse"] };
//     if (!choices[key].includes(options[key])) throw new Error(`无效的规划选项：${key}`);
//   }
  validatePlannerTaskOptions(options, allowZeroBudget);
  if (typeof plan.name !== "string" || typeof plan.sourceBaseId !== "string" || typeof plan.containsModules !== "boolean") throw new Error("产线信息无效。");
  for (const list of [plan.targets, plan.externalSupplies, ...plan.recipes.flatMap(recipe => [recipe.inputs, recipe.outputs, recipe.runningInputs])]) {
    if (!Array.isArray(list) || list.some(flow => typeof flow.itemId !== "string" || !Number.isFinite(flow.perMinute) || flow.perMinute < 0)) throw new Error("产线流量无效。");
  }
  for (const list of [plan.infiniteItemIds, plan.byproductItemIds, plan.activeActivityIds]) {
    if (!Array.isArray(list) || list.some(id => typeof id !== "string")) throw new Error("产线标识无效。");
  }
  validatePlannerRequest(registry, request, allowZeroBudget);
}

// AI-REMOVED 2026-11-07:
// Reason: 将任务迁移统一到单一入口，消除启动后才修补状态的路径。
// Trigger: 用户要求版本检查、迁移结果立即落盘后才启动任务。
// Evidence: auto 种子在 initializeDimensions 重建后未通过输出规则校验。
// Replacement: src/blueprint-planner/task-merge.ts mergePlannerTaskFiles
// Risk: Low；保留原始任务，迁移或保存失败禁止计算。
// Human Review: Required
// Original code:
// /** 独立分片的已提交检查点合并；跨机器没有可信的全局事件时钟，只记录合并时的准确总计数。 */
// export async function mergePlannerTaskFiles(values: readonly BlueprintPlannerTaskFile[], registry: RegistryContract): Promise<BlueprintPlannerTaskFile> {
//   if (values.length < 1) throw new Error("至少提供一个分片任务。");
//   const files = [];
//   for (const value of values) files.push(await restorePlannerTaskFile(value, registry));
//   const first = files[0]!;
//   const base = first.checkpoint.parallel;
//   if (!base) throw new Error("任务没有分片检查点。");
//   const selected = new Map<number, PlannerShardCheckpoint>();
//   for (const file of files) {
//     const parallel = file.checkpoint.parallel;
//     if (!parallel || parallel.count !== base.count || parallel.originTaskId !== base.originTaskId
//       || parallel.requestKey !== base.requestKey || parallel.baseAttempt !== base.baseAttempt
//       || parallel.baseVariant !== base.baseVariant
//       || file.checkpoint.randomSeed !== first.checkpoint.randomSeed
//       || parallel.baseEvaluations !== base.baseEvaluations
//       || parallel.baseValidatedCandidates !== base.baseValidatedCandidates) throw new Error("分片任务不是同一计算起点。");
//     for (const index of parallel.ownedShards) {
//       if (selected.has(index)) throw new Error(`分片 ${index} 重复，不能合并。`);
//       selected.set(index, structuredClone(parallel.shards[index]!));
//     }
//   }
//   if (selected.size !== base.count) throw new Error(`分片不完整：已收到 ${selected.size}/${base.count}。`);
//   const shards = Array.from({ length: base.count }, (_, index) => selected.get(index)!);
//   const attempt = base.baseAttempt + shards.reduce((sum, shard) => sum + shard.attempts, 0);
//   const evaluations = base.baseEvaluations + shards.reduce((sum, shard) => sum + shard.evaluations, 0);
//   const ranked = files.filter(file => file.checkpoint.best !== null).sort((a, b) => {
//     const candidateA = a.checkpoint.best!.candidate, candidateB = b.checkpoint.best!.candidate;
//     return comparePlannerRanks({ area: candidateA.metrics.area,
//       outputStashCount: candidateA.search.quality?.outputStashCount,
//       secondary: candidateA.search.quality?.secondary ?? candidateA.metrics.score },
//     { area: candidateB.metrics.area, outputStashCount: candidateB.search.quality?.outputStashCount,
//       secondary: candidateB.search.quality?.secondary ?? candidateB.metrics.score });
//   });
//   const winner = ranked[0];
//   const best = winner?.checkpoint.best ?? null;
//   const result = winner?.checkpoint.result ?? null;
//   // 离线进程可能独立发现不同面积；合并采用胜出目标的唯一分配，异目标游标不能拼接。
//   const schedule = winner?.checkpoint.parallel?.dimensionSchedule
//     ?? (!best || base.dimensionSchedule?.targetArea === best.candidate.metrics.area ? base.dimensionSchedule : undefined);
//   if (schedule) {
//     const dimensions = partitionPlannerDimensions(schedule.targetArea, schedule.minimum, schedule.warehousePorts, schedule.inclusive, schedule.boundaryLength);
//     for (const shard of shards) {
//       const source = files.find(file => file.checkpoint.parallel!.ownedShards.includes(shard.index))!.checkpoint.parallel!;
//       const sameTarget = source.dimensionSchedule?.targetArea === schedule.targetArea
//         && source.dimensionSchedule.minimum.width === schedule.minimum.width
//         && source.dimensionSchedule.minimum.height === schedule.minimum.height
//         && JSON.stringify(source.dimensionSchedule.units) === JSON.stringify(schedule.units);
//       shard.dimensions = dimensions[shard.index]!;
//       if (!sameTarget) { shard.dimensionCursor = 0; shard.pendingCandidate = null; shard.unitStates = {}; }
//     }
//   } else for (const shard of shards) {
//     // 新旧算法混合且胜出目标尚无分配：保留统计，下一次运行统一生成，不能拼接不同目标的清单。
//     Reflect.deleteProperty(shard, "dimensions");
//     Reflect.deleteProperty(shard, "dimensionCursor");
//   }
//   const taskId = base.originTaskId;
//   const initialAreas = new Set(files.flatMap(file => file.progress.initialArea === undefined ? [] : [file.progress.initialArea]));
//   if (initialAreas.size > 1) throw new Error("分片的初始面积基准不一致。");
//   const merged: BlueprintPlannerTaskFile = {
//     ...first, taskId,
//     checkpoint: { ...first.checkpoint, attempt, evaluations, best,
//       unspentEvaluations: files.reduce((sum, file) => sum + (file.checkpoint.unspentEvaluations ?? 0), 0),
//       unspentEvaluationsOwner: shards[0]?.index,
//       failureSummary: mergePlannerFailureSummaries(files.map(file => ({ summary: file.checkpoint.failureSummary,
//         ownedShards: file.checkpoint.parallel!.ownedShards }))),
//       result: result ? { ...result, taskId, folderId: null } : null,
//       savedBlueprintId: null, pendingCandidate: null, legacyHistoryLength: 0,
//       parallel: { ...base, dimensionSchedule: schedule, ownedShards: shards.map(shard => shard.index), shards } } satisfies PlannerCheckpoint,
//     progress: { ...first.progress, taskId, status: "waiting", estimatedProgress: null,
//       planningStarted: files.some(file => hasPlannerStarted(file.progress)),
//       initialArea: initialAreas.values().next().value,
//       elapsedMs: Math.max(...files.map(file => file.progress.elapsedMs)),
//       evaluatedProposals: evaluations, roundEvaluatedProposals: 0, candidateCount: attempt,
//       validatedCandidateCount: base.baseValidatedCandidates + shards.reduce((sum, shard) => sum + shard.validatedCandidates, 0),
//       bestArea: best?.candidate.metrics.area ?? null,
//       areaHistory: best ? [{ evaluatedProposals: evaluations, bestArea: best.candidate.metrics.area }] : [],
//       message: "分片结果已合并，可以继续计算或保存蓝图。" },
//   };
//   return parsePlannerTaskFile(merged, registry);
// }

function assertJson(value: unknown, depth = 0): void {
  if (depth > 100) throw new Error("任务数据嵌套过深。");
  if (typeof value === "number" && !Number.isFinite(value)) throw new Error("任务包含非有限数值。");
  if (value && typeof value === "object") {
    if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype) throw new Error("任务必须是 JSON 数据。");
    for (const entry of Object.values(value)) assertJson(entry, depth + 1);
  }
}

// AI-REMOVED 2026-10-26:
// Reason: 用户要求恢复 beta1/2 搜索内核，撤回其后搜索实现；保留业务正确性修复与公开任务接口。
// Trigger: 多版本对照后用户明确要求回退算法并使用 2S 渐增至 3S 初始面积。
// Evidence: .temp/eda/all-items/comparisons/default-area-20261026T015057315Z.json；回退前 SHA256 9ce1de364e4a193544d37c5fa6b624f627d3f55fe40dcd2c463c9947207aca3d。
// Replacement: src/blueprint-planner/task-checkpoint.ts 上方 beta1/2 活动实现
// Risk: 搜索策略、检查点及后续局部修复能力变化；原始未提交内容完整保留。
// Human Review: Required
// Original code (src/blueprint-planner/task-checkpoint.ts):
// import { PlannerItemRules, collectPlannerItemBoundaries, invalidBlueprintWarehouseSupplies } from "@/shared/planner-item-policy";
// import { PlannerSupplyRules } from "@/shared/planner-supply";
// import { clonePlannerTask } from "./task-memory";
// import { assertPlannerFailureSummary, migratePlannerFailureSummary, mergePlannerFailureSummaries,
//   type PlannerFailureSummary } from "./failure-summary";
// import { restorePlannerOutputRequest, MAX_PLANNER_OUTPUT_MODES, plannerOutputModeKey, resolvePlannerOutputAttempt } from "./output-policy";
// import type { BlueprintPlannerRequest, BlueprintPlannerResult, BlueprintPlannerTaskFile, BlueprintPlannerOptions } from "@/domain/blueprint-planner";
// import type { RegistryContract } from "@/domain/registry/registry-contract";
// import type { SimulationBlueprintRunReport, SimulationBlueprintRunRequest } from "@/domain/simulation";
// import { BLUEPRINT_SCHEMA_VERSION } from "@/domain/document/blueprint-document";
// import type { PlannerCandidate } from "./candidate";
// import { validatePlannerRequest } from "./production-network";
// import { PlannerSearchPortfolio, type PlannerPortfolioSnapshot } from "./search-portfolio";
// // AI-REMOVED 2026-10-15:
// // Reason: 统一重置不再按旧算法识别类型分支；Trigger: 用户要求丢弃计算状态。
// // Evidence: restorePlannerTaskFile；Replacement: 下方保留实际使用的导入；Risk: Low；Human Review: Required
// // Original code:
// // import { hasPlannerStarted, isBlueprintRecognitionRequest } from "@/shared/planner-task";
// import { hasPlannerStarted } from "@/shared/planner-task";
// import { plannerRequestKey } from "./search-seed";
// import { comparePlannerRanks } from "./quality";
// import { restorePlannerSeed } from "./search-seed";
// import { migratePlannerCandidate } from "./task-migration";
// import { assertPlannerWarehousePorts, assertPlannerCandidateBounds, meetsOperatingLimits, meetsProductionTargets, plannerOutputPerMinute } from "./verification";
// import { assertBlueprintPreserved } from "./blueprint-constraints";
// import { withBlueprintConverterStartup } from "./blueprint-startup";
// import { assertPlannerRandomState } from "./search-random";
// import { assertPlannerStrategyStates, type PlannerDimensionRandomState } from "./strategy-schedule";
// import { excludeDisconnectedBlueprintPipes } from "./blueprint-disconnections";
// import { assertBlueprintRecognition, assertBlueprintSteadyState } from "./blueprint-analysis";
// import { blueprintRecognitionScene } from "./blueprint-scene";
// import { identifyBlueprintNetwork } from "./blueprint-network";
// import { assertPlannerDimensionSchedule, partitionPlannerDimensions, PLANNER_SHARD_COUNT,
//   type PlannerDimension, type PlannerDimensionSchedule } from "./dimension-schedule";
// import { repeatedPlannerRequest } from "./repeated-plan";
//
// // AI-REMOVED 2026-10-02:
// // Reason: 多尺寸批次增加持久化访问记录，旧检查点需要显式迁移。
// // Trigger: 用户要求长宽比例广度和多 Worker 避免重复搜索。
// // Evidence: compact-portfolio-2 分片仅保存 nextVariant 和局部种子池。
// // Replacement: compact-breadth-1 与 restorePlannerTaskFile 迁移；Risk: 旧任务无历史尺寸访问记录；Human Review: Required。
// // Original code:
// // export const PLANNER_ALGORITHM_VERSION = "compact-portfolio-2";
// import { PLANNER_ALGORITHM_VERSION } from "./search-policy";
// export { PLANNER_ALGORITHM_VERSION } from "./search-policy";
//
// export interface PlannerShardCheckpoint {
//   /** 仅计取得成果后的实际消耗；子网份额跨暂停、导出与分片合并延续。 */
//   continuationEvaluations?: number;
//   /** 子网使用独立尺寸及随机进度，不能抢占整网游标。 */
//   repeated?: PlannerRepeatedShardCheckpoint;
//   /** 每个尺寸拥有自己的随机流和覆盖轮转表，随分片导出、合并和恢复。 */
//   strategyStates?: Record<string, PlannerDimensionRandomState>;
//   index: number;
//   nextVariant: number;
//   attempts: number;
//   evaluations: number;
//   validatedCandidates: number;
//   portfolio: PlannerPortfolioSnapshot;
//   pendingCandidate: PlannerCandidate | null;
//   shapeVisits: Record<string, number>;
//   /** 各尺寸已结算的真实提案数；旧记录未采集时缺省，不把派发次数冒充提案数。 */
//   shapeEvaluations?: Record<string, number>;
//   /** 尺寸访问次数所属的全局最优目标；旧任务缺省时在下次运行同步，累计计数保留。 */
//   // AI-CORRECTION 2026-10-10：searchTarget 仅标识种子目标；尺寸访问和实际提案历史跨目标保留。
//   searchTarget?: string;
//   /** 尺寸唯一归属及跨领取轮转位置；旧算法恢复后首次运行生成，不能由访问次数推算。 */
//   dimensions?: PlannerDimension[];
//   dimensionCursor?: number;
// }
//
// export interface PlannerRepeatedShardCheckpoint {
//   attempts: number;
//   evaluations: number;
//   dimensions: PlannerDimension[];
//   dimensionCursor: number;
//   strategyStates: Record<string, PlannerDimensionRandomState>;
// }
//
// export interface PlannerParallelCheckpoint {
//   count: number;
//   originTaskId: string;
//   baseAttempt: number;
//   baseVariant?: number;
//   baseEvaluations: number;
//   baseValidatedCandidates: number;
//   ownedShards: number[];
//   shards: PlannerShardCheckpoint[];
//   requestKey: string;
//   nextShard: number;
//   dimensionSchedule?: PlannerDimensionSchedule;
//   repeatedSchedule?: PlannerDimensionSchedule;
//   nextRepeatedShard?: number;
// }
//
// export interface PlannerCheckpoint {
//   failureSummary?: PlannerFailureSummary;
//   /** 首次搜索从任务身份派生并保存；历史任务在下次搜索时初始化。 */
//   // AI-CORRECTION 2026-10-16：新任务创建时生成随机种子，复制更换；旧任务缺省仍按原身份初始化，导入保留已有值。
//   randomSeed?: number;
//   readonly blueprintBaseline?: { readonly candidate: PlannerCandidate; readonly report: SimulationBlueprintRunReport };
//   attempt: number;
//   evaluations: number;
//   portfolio: PlannerPortfolioSnapshot;
//   best: { candidate: PlannerCandidate; report: SimulationBlueprintRunReport } | null;
//   pendingCandidate: PlannerCandidate | null;
//   result: BlueprintPlannerResult | null;
//   savedBlueprintId: string | null;
//   /** 新规则生效前的历史点数量；此后的曲线才与当前最优结果比较。 */
//   legacyHistoryLength?: number;
//   parallel?: PlannerParallelCheckpoint;
// }
//
// export function emptyPlannerCheckpoint(): PlannerCheckpoint {
//   return { attempt: 0, evaluations: 0, portfolio: { pools: [] }, best: null, pendingCandidate: null,
//     result: null, savedBlueprintId: null };
// }
//
// /** 2026-09-30：仅明确支持的旧算法允许保留输入、重置搜索；不猜测未知版本顺序。 */
// // AI-CORRECTION 2026-10-06：保留历史计数和曲线，最优蓝图按盒外存取线规则重算并重新验收，只重建搜索内部状态。
// // AI-CORRECTION 2026-10-15：任意非空算法版本变化统一重置计算状态，不判断版本顺序；历史曲线完整保留。
// import { migrateTaskBlueprintSchemas } from "./task-blueprint-migration";
//
// // AI-REMOVED 2026-10-15:
// // Reason: 算法更新统一重建，不维护旧搜索状态的版本迁移链。
// // Trigger: 用户要求只保留成果和历史统计。
// // Evidence: 原入口逐版本转换种子池、分片和原图运行态。
// // Replacement: 下方 restorePlannerTaskFile。
// // Risk: 未完成搜索丢弃；最优成果需重新验收。
// // Human Review: Required
// // Original code:
// // export async function restorePlannerTaskFile(value: BlueprintPlannerTaskFile, registry: RegistryContract,
// //   verify?: (execution: SimulationBlueprintRunRequest) => Promise<SimulationBlueprintRunReport>,
// // ): Promise<BlueprintPlannerTaskFile & { request: BlueprintPlannerRequest; checkpoint: PlannerCheckpoint }> {
// //   value = migrateTaskBlueprintSchemas(clonePlannerTask(value, registry));
// //   const oldSubmissionRules = ["external-boundary-1", "dimension-shards-1", "warehouse-port-shards-1", "seeded-strategies-1"].includes(value.algorithmVersion);
// //   if (oldSubmissionRules && !isBlueprintRecognitionRequest(value.request) && value.request.blueprintSource) {
// //     const source = value.request.blueprintSource;
// //     if (source.boundaries.some(boundary => boundary.kind === "facility" && boundary.direction === "output"
// //       && source.blueprint.entities[boundary.entityId]?.definitionId === "storager_1")) {
// //       throw new Error("协议储存箱验收规则已更新，请用保留的原蓝图重新识别；旧任务原件不变。");
// //     }
// //     value = { ...value, algorithmVersion: PLANNER_ALGORITHM_VERSION };
// //   }
// //   // 仅调度规则升级：保留结果、计数、历史和旧种子池，首次运行时创建尺寸清单。
// //   // AI-CORRECTION 2026-10-11：自动提交改变验收语义，旧版本改走下方重建搜索及重新验收流程。
// //   // AI-REMOVED 2026-10-11:
// //   // Reason: 旧报告依赖排空夹具，不能直接升级算法标识后复用。
// //   // Trigger: 协议储存箱改为周期提交。Evidence: 旧场景 externalEntities 包含排空源汇。
// //   // Replacement: 下方旧算法迁移；Risk: 原图任务需要重新识别；Human Review: Required。
// //   // Original code:
// //   // if (["external-boundary-1", "dimension-shards-1", "warehouse-port-shards-1"].includes(value.algorithmVersion)) value = { ...value, algorithmVersion: PLANNER_ALGORITHM_VERSION };
// //   if (value?.request && !isBlueprintRecognitionRequest(value.request) && value.request.blueprintSource) {
// //     const file = parsePlannerTaskFile(value, registry);
// //     if (!verify) return file;
// //     const source = file.request.blueprintSource!;
// //     const scene = blueprintRecognitionScene(registry, source);
// //     const analysis = file.checkpoint.blueprintBaseline!.report.analysis;
// //     const execution = analysis ? withBlueprintConverterStartup(registry, source, file.request.options, analysis, scene) : scene;
// //     const report = await verify(execution);
// //     const baseline = identifyBlueprintNetwork(registry, source, file.request.options, execution, report);
// //     const seedContents = (candidate: PlannerCandidate) => JSON.stringify({ ...candidate.seed,
// //       network: { ...candidate.seed!.network, request: null } });
// //     if (JSON.stringify(baseline.request.plan) !== JSON.stringify(file.request.plan)
// //       || seedContents(baseline.candidate) !== seedContents(file.checkpoint.blueprintBaseline!.candidate)) {
// //       throw new Error("原图识别基线与任务不一致，请重新识别蓝图。");
// //     }
// //     const best = file.checkpoint.best;
// //     if (best && JSON.stringify(best.candidate.execution.blueprint) !== JSON.stringify(execution.blueprint)) {
// //       const base = blueprintRecognitionScene(registry, source, best.candidate.execution.blueprint);
// //       const request = { ...base, probes: best.candidate.execution.probes, warmupSeconds: best.candidate.execution.warmupSeconds,
// //         scene: { ...base.scene, scheduledSlots: best.candidate.execution.scene.scheduledSlots } };
// //       const measured = await verify(request);
// //       assertBlueprintRecognition(registry, { ...source, blueprint: request.blueprint }, measured);
// //       assertBlueprintSteadyState(registry, measured, request.probes);
// //       if (!meetsProductionTargets(file.request, measured) || !meetsOperatingLimits(best.candidate.supplyAudit, measured)) {
// //         throw new Error("恢复的最优蓝图未通过原产率及循环供料验收。");
// //       }
// //     }
// //     return file;
// //   }
// // // AI-REMOVED 2026-10-05:
// // // Reason: 存取线改为盒外边界，统一仓库口与外接入口布局。
// // // Trigger: 用户确认外部存取线、最多连续面数及外接传送带互斥规则。
// // // Evidence: 旧实现固定设施撑大包围盒并进入面积与导出。
// // // Replacement: restorePlannerTaskFile：保留输入、重置旧面积与口位状态。
// // // Risk: 旧搜索种子失效，按算法版本重置。
// // // Human Review: Required
// // // Original code:
// // //   if (value?.formatVersion === 1 && value.algorithmVersion === "compact-portfolio-2") {
// // //     const file = structuredClone(value) as BlueprintPlannerTaskFile & { checkpoint: PlannerCheckpoint };
// // //     if (file.checkpoint?.parallel) file.checkpoint.parallel = { ...file.checkpoint.parallel, nextShard: 0,
// // //       shards: file.checkpoint.parallel.shards.map(shard => ({ ...shard, shapeVisits: {} })) };
// // //     return parsePlannerTaskFile({ ...file, algorithmVersion: PLANNER_ALGORITHM_VERSION }, registry);
// // //   }
// // //   if (value?.formatVersion !== 1 || value.algorithmVersion !== "compact-portfolio-1") return parsePlannerTaskFile(value, registry);
// // //   validateTaskRequest(registry, value.request);
// // //   return parsePlannerTaskFile({ ...value, algorithmVersion: PLANNER_ALGORITHM_VERSION,
// // //     checkpoint: emptyPlannerCheckpoint(), progress: { taskId: value.taskId, status: "waiting", phase: "preparing",
// // //       startedAt: value.progress?.startedAt, elapsedMs: 0, estimatedProgress: null, candidateCount: 0,
// // //       evaluatedProposals: 0, roundEvaluatedProposals: 0, validatedCandidateCount: 0, bestArea: null, areaHistory: [],
// // //       message: "算法已更新，旧计算进度已重置，请重新开始计算。" } }, registry);
// //   if (value?.formatVersion !== 1 || !oldSubmissionRules && !["compact-portfolio-1", "compact-portfolio-2", "compact-breadth-1"].includes(value.algorithmVersion)) {
// //     return parsePlannerTaskFile(value, registry);
// //   }
// //   const file = structuredClone(value) as BlueprintPlannerTaskFile & { request: BlueprintPlannerRequest; checkpoint: PlannerCheckpoint };
// //   if ((file.request.options.warehouseBus as string) === "free") Object.assign(file.request.options, { warehouseBus: "corner" });
// //   validateTaskRequest(registry, file.request);
// //   // AI-REMOVED 2026-10-06:
// //   // Reason: 全量重置会丢失仍可用的最优蓝图、累计计算量和历史曲线。
// //   // Trigger: 用户要求保留历史计算进度，只重算最后一个面积点。
// //   // Evidence: 原恢复分支始终使用 emptyPlannerCheckpoint 并清空 areaHistory。
// //   // Replacement: 下方保留历史并重验最优候选的迁移。
// //   // Risk: 旧图重新验收增加一次仿真耗时；Human Review: Required
// //   // Original code:
// //   // return parsePlannerTaskFile({ ...file, algorithmVersion: PLANNER_ALGORITHM_VERSION,
// //   //   checkpoint: emptyPlannerCheckpoint(), progress: { taskId: file.taskId, status: "waiting", phase: "preparing",
// //   //     startedAt: file.progress?.startedAt, elapsedMs: 0, estimatedProgress: null, candidateCount: 0,
// //   //     evaluatedProposals: 0, roundEvaluatedProposals: 0, validatedCandidateCount: 0, bestArea: null, areaHistory: [],
// //   //     message: "存取线已改为包围盒外接入，面积规则已更新；旧计算进度已重置，请重新开始计算。" } }, registry);
// //   const history = file.progress.areaHistory ?? [];
// //   const restored = parsePlannerTaskFile({ ...file, algorithmVersion: PLANNER_ALGORITHM_VERSION,
// //     checkpoint: { ...emptyPlannerCheckpoint(), attempt: file.checkpoint?.attempt ?? file.progress.candidateCount,
// //       evaluations: file.checkpoint?.evaluations ?? file.progress.evaluatedProposals, legacyHistoryLength: history.length },
// //     progress: { ...file.progress, status: "waiting", phase: "preparing", estimatedProgress: null, activeWorkerCount: 0,
// //       bestArea: null, areaHistory: history, message: "历史计算进度已保留，可以继续计算。" } }, registry);
// //   if (!file.checkpoint?.best) return restored;
// //   const candidate = migratePlannerCandidate(registry, file.request, file.checkpoint.best.candidate);
// //   if (candidate === null) return { ...restored, progress: { ...restored.progress,
// //     message: "历史计算进度和曲线已保留；旧最优蓝图不满足当前边界规则，将继续搜索有效布局。" } };
// //   if (!verify) throw new Error("旧最优蓝图需要仿真验收后才能恢复，请通过规划器导入任务。");
// //   assertPlannerCandidateBounds(registry, candidate);
// //   const report = await verify(candidate.execution);
// //   // 超时、取消和服务异常不能判定布局无效，也不能自动覆盖原始任务。
// //   if (report.status !== "completed") throw new Error("旧最优蓝图验收未完成，原始计算记录已保留。");
// //   if (!meetsProductionTargets(file.request, report) || !meetsOperatingLimits(candidate.supplyAudit, report)) {
// //     return { ...restored, progress: { ...restored.progress,
// //       message: "历史计算进度和曲线已保留；旧最优蓝图未通过当前产量验收，将继续搜索有效布局。" } };
// //   }
// //   const portfolio = new PlannerSearchPortfolio(file.request, candidate.seed);
// //   const checkpoint: PlannerCheckpoint = { ...restored.checkpoint, best: { candidate, report }, portfolio: portfolio.snapshot(),
// //     legacyHistoryLength: Math.max(0, history.length - 1), result: {
// //       taskId: file.taskId, blueprint: candidate.execution.blueprint, folderId: null, metrics: candidate.metrics,
// //       connections: candidate.connections, measuredOutputs: report.probes.filter(probe => file.request.plan.targets.some(target => target.itemId === probe.id))
// //         .map(probe => ({ itemId: probe.id, perMinute: probe.perMinute })), warmupSeconds: candidate.execution.warmupSeconds,
// //       observationSeconds: report.observationSeconds, elapsedMs: restored.progress.elapsedMs } };
// //   return parsePlannerTaskFile({ ...restored, checkpoint, progress: { ...restored.progress, bestArea: candidate.metrics.area,
// //     areaHistory: history.length ? history.map((point, index) => index === history.length - 1 ? { ...point, bestArea: candidate.metrics.area } : point)
// //       : [{ evaluatedProposals: checkpoint.evaluations, bestArea: candidate.metrics.area }],
// //     message: "历史计算进度和曲线已保留；最后一个面积点已按当前规则重算，最优蓝图可继续优化。" } }, registry);
// // }
// //
//
// /** 算法版本不同只恢复任务事实和成果；任何旧版计算缓存都不能影响新调度。 */
// export async function restorePlannerTaskFile(value: BlueprintPlannerTaskFile, registry: RegistryContract,
//   verify?: (execution: SimulationBlueprintRunRequest) => Promise<SimulationBlueprintRunReport>,
// ): Promise<BlueprintPlannerTaskFile & { request: BlueprintPlannerRequest; checkpoint: PlannerCheckpoint }> {
//   if (value?.formatVersion !== 1 || typeof value.algorithmVersion !== "string" || !value.algorithmVersion) {
//     throw new Error("任务格式或算法版本无效。");
//   }
//   const changed = value.algorithmVersion !== PLANNER_ALGORITHM_VERSION;
//   // 先从旧任务提取稳定成果，完全不读取旧计算缓存；仅在整次恢复成功后持久化新检查点。
//   const previous = changed ? value.checkpoint as PlannerCheckpoint | undefined : undefined;
//   const original = previous?.best?.candidate;
//   const retained = original ? { report: previous!.best!.report, candidate: {
//     outlineOrigin: original.outlineOrigin, execution: original.execution,
//     metrics: original.metrics, connections: original.connections, supplyAudit: original.supplyAudit,
//     search: { seed: 0, evaluationLimit: 0, evaluations: 0, acceptedMoves: 0, routingAttempts: 0,
//       initialWireLength: 0, finalWireLength: 0, outline: { width: original.metrics.width, height: original.metrics.height } },
//   } satisfies PlannerCandidate } : null;
//   const normalized = migrateTaskBlueprintSchemas(changed
//     ? { ...value, checkpoint: { best: retained, savedBlueprintId: previous?.savedBlueprintId ?? null } } : value);
//   if (!changed) {
//     const file = parsePlannerTaskFile(normalized, registry);
//     if (!file.request.blueprintSource || !verify) return file;
//     const source = file.request.blueprintSource;
//     const scene = blueprintRecognitionScene(registry, source);
//     const analysis = file.checkpoint.blueprintBaseline!.report.analysis;
//     const execution = analysis ? withBlueprintConverterStartup(registry, source, file.request.options, analysis, scene) : scene;
//     const report = await verify(execution);
//     const baseline = identifyBlueprintNetwork(registry, source, file.request.options, execution, report);
//     const seedContents = (candidate: PlannerCandidate) => JSON.stringify({ ...candidate.seed,
//       network: { ...candidate.seed!.network, request: null } });
//     if (JSON.stringify(baseline.request.plan) !== JSON.stringify(file.request.plan)
//       || seedContents(baseline.candidate) !== seedContents(file.checkpoint.blueprintBaseline!.candidate)) {
//       throw new Error("原图识别基线与任务不一致，请重新识别蓝图。");
//     }
//     const best = file.checkpoint.best;
//     if (best && JSON.stringify(best.candidate.execution.blueprint) !== JSON.stringify(execution.blueprint)) {
//       const base = blueprintRecognitionScene(registry, source, best.candidate.execution.blueprint);
//       const request = { ...base, probes: best.candidate.execution.probes, warmupSeconds: best.candidate.execution.warmupSeconds,
//         scene: { ...base.scene, scheduledSlots: best.candidate.execution.scene.scheduledSlots } };
//       const measured = await verify(request);
//       assertBlueprintRecognition(registry, { ...source, blueprint: request.blueprint }, measured);
//       assertBlueprintSteadyState(registry, measured, request.probes);
//       if (!meetsProductionTargets(file.request, measured) || !meetsOperatingLimits(best.candidate.supplyAudit, measured)) {
//         throw new Error("恢复的最优蓝图未通过原产率及循环供料验收。");
//       }
//     }
//     return file;
//   }
//   const file = normalized as BlueprintPlannerTaskFile & { request: BlueprintPlannerRequest; checkpoint: PlannerCheckpoint };
//   if ((file.request.options.warehouseBus as string) === "free") Object.assign(file.request.options, { warehouseBus: "corner" });
//   validateTaskRequest(registry, file.request);
//   const history = file.progress.areaHistory ?? [];
//   let checkpoint: PlannerCheckpoint = { ...emptyPlannerCheckpoint(), attempt: file.progress.candidateCount,
//     evaluations: file.progress.evaluatedProposals, legacyHistoryLength: history.length,
//     failureSummary: migratePlannerFailureSummary(previous?.failureSummary, value.algorithmVersion,
//       PLANNER_ALGORITHM_VERSION, file.progress.candidateCount, file.progress.evaluatedProposals) };
//   if (file.request.blueprintSource) {
//     if (!verify) throw new Error("算法更新后需要重新识别原始蓝图，请通过规划器继续任务。");
//     const source = file.request.blueprintSource;
//     let execution = blueprintRecognitionScene(registry, source);
//     let report = await verify(execution);
//     if (report.analysis) {
//       execution = withBlueprintConverterStartup(registry, source, file.request.options, report.analysis, execution);
//       report = await verify(execution);
//     }
//     const baseline = identifyBlueprintNetwork(registry, source, file.request.options, execution, report);
//     if (JSON.stringify(baseline.request.plan) !== JSON.stringify(file.request.plan)) throw new Error("原图产率基线变化，请重新识别蓝图。");
//     checkpoint = { ...checkpoint, blueprintBaseline: { candidate: baseline.candidate, report } };
//   }
//   let message = "算法已更新：历史统计与曲线已保留，搜索状态已重建。";
//   if (file.checkpoint?.best) {
//     if (!verify) throw new Error("旧最优蓝图需要仿真验收后才能恢复，请通过规划器导入任务。");
//     const candidate = migratePlannerCandidate(registry, file.request, file.checkpoint.best.candidate);
//     if (candidate) {
//       assertPlannerCandidateBounds(registry, candidate);
//       const report = await verify(candidate.execution);
//       if (report.status !== "completed") throw new Error("最优蓝图验收未完成，原始任务已保留。");
//       if (meetsProductionTargets(file.request, report) && meetsOperatingLimits(candidate.supplyAudit, report)) {
//         assertPlannerWarehousePorts(registry, file.request, candidate);
//         if (file.request.blueprintSource) {
//           assertBlueprintRecognition(registry, { ...file.request.blueprintSource, blueprint: candidate.execution.blueprint }, report);
//           assertBlueprintSteadyState(registry, report, candidate.execution.probes);
//           assertBlueprintPreserved(registry, file.request, checkpoint.blueprintBaseline!.candidate.seed!, candidate.execution.blueprint);
//         }
//         checkpoint.best = { candidate, report };
//         checkpoint.savedBlueprintId = file.checkpoint.savedBlueprintId;
//         checkpoint.result = { taskId: file.taskId, blueprint: candidate.execution.blueprint, folderId: null,
//           metrics: candidate.metrics, connections: candidate.connections,
//           // 2026-10-16：迁移成果也按净产率交付，避免把同物品外部输入计为新增产出。
//           measuredOutputs: report.probes.filter(probe => file.request.plan.targets.some(target => target.itemId === probe.id))
//             .map(probe => ({ itemId: probe.id, perMinute: plannerOutputPerMinute(file.request, report, probe.id) })), warmupSeconds: candidate.execution.warmupSeconds,
//           observationSeconds: report.observationSeconds, elapsedMs: file.progress.elapsedMs };
//       }
//     }
//     if (!checkpoint.best) message = "历史统计与曲线已保留；旧成果未通过当前验收，将重新寻找有效布局。";
//   }
//   return parsePlannerTaskFile({ ...file, algorithmVersion: PLANNER_ALGORITHM_VERSION, checkpoint,
//     progress: { ...file.progress, status: "waiting", phase: "preparing", estimatedProgress: null, activeWorkerCount: 0,
//       roundEvaluatedProposals: 0, bestArea: checkpoint.best?.candidate.metrics.area ?? null, areaHistory: history, message } }, registry);
// }
//
// /** JSON 边界验证失败时拒绝导入，不能悄悄丢弃检查点后从头计算。 */
// export function parsePlannerTaskFile(value: unknown, registry: RegistryContract): BlueprintPlannerTaskFile & { request: BlueprintPlannerRequest; checkpoint: PlannerCheckpoint } {
//   try {
//     const file = clonePlannerTask(value, registry) as BlueprintPlannerTaskFile & { request: BlueprintPlannerRequest; checkpoint: PlannerCheckpoint };
//     if (file?.formatVersion !== 1 || file.algorithmVersion !== PLANNER_ALGORITHM_VERSION) throw new Error("任务格式或算法版本不兼容。");
//     if (typeof file.taskId !== "string" || !file.taskId || file.taskId.length > 200) throw new Error("任务编号无效。");
//     assertJson(file);
//     const { request, checkpoint: point, progress } = file;
//     validateTaskRequest(registry, request);
//     const outputModes = new Set(Array.from({ length: MAX_PLANNER_OUTPUT_MODES }, (_, variant) =>
//       plannerOutputModeKey(resolvePlannerOutputAttempt(request, variant).request.options)));
//     if (!point || !progress || progress.taskId !== file.taskId) throw new Error("任务缺少检查点或进度。");
//     if (point.failureSummary !== undefined) assertPlannerFailureSummary(point.failureSummary, file.algorithmVersion);
//     if (progress.planningStarted !== undefined && typeof progress.planningStarted !== "boolean") throw new Error("规划启动状态无效。");
//     if (progress.initialArea !== undefined && (!Number.isSafeInteger(progress.initialArea) || progress.initialArea <= 0)) {
//       throw new Error("初始面积基准无效。");
//     }
//     if (point.randomSeed !== undefined) assertPlannerRandomState(point.randomSeed);
//     for (const count of [point.attempt, point.evaluations, progress.candidateCount, progress.validatedCandidateCount]) {
//       if (!Number.isSafeInteger(count) || count < 0) throw new Error("任务计数无效。");
//     }
//     // 旧任务未暴露提案进度；以已持久化检查点恢复累计，旧本轮无记录则归零。
//     const evaluatedProposals = progress.evaluatedProposals ?? point.evaluations;
//     const roundEvaluatedProposals = progress.roundEvaluatedProposals ?? 0;
//     if (evaluatedProposals !== point.evaluations || !Number.isSafeInteger(roundEvaluatedProposals)
//       || roundEvaluatedProposals < 0 || roundEvaluatedProposals > evaluatedProposals
//       || roundEvaluatedProposals > request.options.evaluationsPerRound) throw new Error("尝试计数无效。");
//     if (!Number.isFinite(progress.elapsedMs) || progress.elapsedMs < 0 || !Number.isFinite(progress.startedAt)
//       || point.attempt !== progress.candidateCount || progress.validatedCandidateCount > point.attempt
//       || !["running", "waiting", "saving", "completed", "cancelled", "failed", "save-failed"].includes(progress.status)) throw new Error("任务进度无效。");
//     if (!Array.isArray(point.portfolio?.pools) || point.portfolio.pools.length > MAX_PLANNER_OUTPUT_MODES) throw new Error("搜索池无效。");
//     const portfolio = new PlannerSearchPortfolio(request);
//     portfolio.restore(point.portfolio);
// // AI-REMOVED 2026-10-03:
// // Reason: 自动去向改为逐物品组合，检查点需要保留每种组合。
// // Trigger: 用户要求精确配置物品。
// // Evidence: 原搜索和恢复只读取全局 solidOutput。
// // Replacement: restorePlannerOutputRequest
// // Risk: 种子池上限增为 64 种组合。
// // Human Review: Required
// // Original code:
// //     const seedRequest = (mode: BlueprintPlannerRequest["options"]["solidOutput"]) => request.options.solidOutput === "auto"
// //       ? { ...request, options: { ...request.options, solidOutput: mode } } : request;
//
//     for (const pool of point.portfolio.pools) for (const entry of pool.entries) {
//       validateTaskRequest(registry, entry.seed.network.request);
//       restorePlannerSeed(registry, restorePlannerOutputRequest(request, entry.seed.network.request.options), entry.seed);
//     }
//     if (request.blueprintSource) {
//       const baseline = point.blueprintBaseline;
//       if (!baseline?.candidate.seed || baseline.report.status !== "completed"
//         || JSON.stringify(baseline.candidate.execution.blueprint) !== JSON.stringify(excludeDisconnectedBlueprintPipes(registry, request.blueprintSource).input.blueprint)) throw new Error("蓝图任务缺少原图识别基线。");
//       const identified = identifyBlueprintNetwork(registry, request.blueprintSource, request.options, baseline.candidate.execution, baseline.report);
//       if (JSON.stringify(identified.request.plan) !== JSON.stringify(request.plan)
//         || baseline.candidate.seed.requestKey !== plannerRequestKey(request)) throw new Error("蓝图任务产率基线或输入配置不一致。");
//     }
//     for (const candidate of [point.blueprintBaseline?.candidate ?? null, point.best?.candidate ?? null, point.pendingCandidate]) {
//       if (candidate === null) continue;
//       if (!candidate?.execution?.blueprint || candidate.execution.blueprint.schemaVersion !== BLUEPRINT_SCHEMA_VERSION
//         || !Array.isArray(candidate.execution.blueprint.entityOrder) || !Array.isArray(candidate.connections)
//         || !Array.isArray(candidate.supplyAudit?.operatingLimits) || !Number.isSafeInteger(candidate.search?.evaluations)
//         || candidate.search.evaluations < 0 || !Number.isFinite(candidate.metrics?.area) || candidate.metrics.area <= 0) throw new Error("候选蓝图无效。");
//       for (const id of candidate.execution.blueprint.entityOrder) {
//         const entity = candidate.execution.blueprint.entities[id];
//         if (!entity || registry.queries.findEntityDefinition(entity.definitionId) === null
//           || !Number.isFinite(entity.position.x) || !Number.isFinite(entity.position.y)) throw new Error("候选蓝图包含无效设备。");
//       }
//       assertPlannerCandidateBounds(registry, candidate);
//       if (candidate !== point.blueprintBaseline?.candidate) assertPlannerWarehousePorts(registry, request, candidate);
//       if (candidate.seed) restorePlannerSeed(registry, restorePlannerOutputRequest(request, candidate.seed.network.request.options), candidate.seed);
//       if (request.blueprintSource) assertBlueprintPreserved(registry, request, point.blueprintBaseline!.candidate.seed!, candidate.execution.blueprint, candidate.seed);
//     }
//     if (point.best !== null && (!Array.isArray(point.best.report?.probes) || point.best.report.status !== "completed")) throw new Error("最优结果缺少验证报告。");
//     if (point.result !== null && (point.result.taskId !== file.taskId || !point.best
//       || point.result.blueprint.blueprintId !== point.best.candidate.execution.blueprint.blueprintId)) throw new Error("结果与检查点不匹配。");
//     if (point.result && point.best) assertPlannerCandidateBounds(registry, { ...point.best.candidate,
//       execution: { ...point.best.candidate.execution, blueprint: point.result.blueprint }, metrics: point.result.metrics });
//     if (point.savedBlueprintId !== null && typeof point.savedBlueprintId !== "string") throw new Error("保存记录无效。");
//     const history = progress.areaHistory ?? [];
//     const legacyHistoryLength = point.legacyHistoryLength ?? 0;
//     if (!Number.isSafeInteger(legacyHistoryLength) || legacyHistoryLength < 0 || legacyHistoryLength > history.length) throw new Error("历史曲线边界无效。");
//     // 2026-10-15：多次算法更新前的曲线可能跨规则上升；历史段只校验数值与累计横轴，新段严格改善。
//     if (!Array.isArray(history) || history.some((entry, index) => !Number.isSafeInteger(entry.evaluatedProposals)
//       || entry.evaluatedProposals < 0 || entry.evaluatedProposals > point.evaluations
//       || !Number.isSafeInteger(entry.bestArea) || entry.bestArea <= 0
//       || (index > 0 && (entry.evaluatedProposals < history[index - 1]!.evaluatedProposals
//         || (index > legacyHistoryLength && entry.bestArea >= history[index - 1]!.bestArea))))) throw new Error("面积曲线无效。");
//     if (history.length > legacyHistoryLength && (point.best === null || history.at(-1)!.bestArea < point.best.candidate.metrics.area)) throw new Error("面积曲线与最优结果不匹配。");
//     if (point.parallel) {
//       const parallel = point.parallel;
//       if (parallel.dimensionSchedule !== undefined) {
//         if ((request.options.warehousePortPlacement === "full-side") !== !!parallel.dimensionSchedule.warehousePorts) throw new Error("尺寸调度与取货口规则不一致。");
//         assertPlannerDimensionSchedule(parallel.dimensionSchedule, parallel.shards);
//         if (parallel.count !== PLANNER_SHARD_COUNT || point.best
//           && parallel.dimensionSchedule.targetArea !== point.best.candidate.metrics.area) throw new Error("尺寸调度与最优面积不一致。");
//       } else if (parallel.shards?.some(shard => shard.dimensions !== undefined || shard.dimensionCursor !== undefined)) {
//         throw new Error("分片尺寸缺少调度身份。");
//       }
//       if (parallel.nextRepeatedShard !== undefined && (!Number.isSafeInteger(parallel.nextRepeatedShard)
//         || parallel.nextRepeatedShard < 0 || parallel.nextRepeatedShard >= PLANNER_SHARD_COUNT)) throw new Error("子网分片游标无效。");
//       if (parallel.repeatedSchedule) {
//         const repeated = parallel.repeatedSchedule, full = parallel.dimensionSchedule;
//         const units = repeatedPlannerRequest(resolvePlannerOutputAttempt(request, 0).request, { width: 70, height: 70 })?.count;
//         if (!point.best || !full || full.warehousePorts || repeated.targetArea !== full.targetArea
//           || repeated.generation !== full.generation || repeated.inclusive !== false || repeated.warehousePorts
//           || (repeated.boundaryLength ?? 0) !== 0 || repeated.deviceArea !== full.deviceArea
//           || repeated.minimum.width !== full.minimum.width || repeated.minimum.height !== full.minimum.height
//           || repeated.repeatedUnits !== units || repeated.repeatedUnits !== full.continuationRepeatedUnits
//           || parallel.nextRepeatedShard === undefined || parallel.shards.some(shard => !shard.repeated)) {
//           throw new Error("子网尺寸调度与当前任务不匹配。");
//         }
//         assertPlannerDimensionSchedule(repeated, parallel.shards.map(shard => shard.repeated!));
//       } else if (parallel.shards.some(shard => shard.repeated && (shard.repeated.dimensions.length || shard.repeated.dimensionCursor !== 0))) {
//         throw new Error("子网尺寸缺少调度身份。");
//       }
//       if (!Number.isSafeInteger(parallel.count) || parallel.count < 1 || parallel.count > 32
//         || !Number.isSafeInteger(parallel.nextShard) || parallel.nextShard < 0 || parallel.nextShard >= parallel.count
//         || parallel.originTaskId.length < 1 || parallel.requestKey !== plannerRequestKey(request)
//         || !Number.isSafeInteger(parallel.baseAttempt) || parallel.baseAttempt < 0
//         || (parallel.baseVariant !== undefined && (!Number.isSafeInteger(parallel.baseVariant)
//           || parallel.baseVariant < 0))
//         || !Number.isSafeInteger(parallel.baseEvaluations) || parallel.baseEvaluations < 0
//         || !Number.isSafeInteger(parallel.baseValidatedCandidates) || parallel.baseValidatedCandidates < 0
//         || !Array.isArray(parallel.shards) || parallel.shards.length !== parallel.count
//         || !Array.isArray(parallel.ownedShards) || parallel.ownedShards.length < 1
//         || parallel.ownedShards.some(index => !Number.isSafeInteger(index) || index < 0 || index >= parallel.count)
//         || new Set(parallel.ownedShards).size !== parallel.ownedShards.length
//         || parallel.shards.some((shard, index) => shard.index !== index
//           || !Number.isSafeInteger(shard.nextVariant) || shard.nextVariant < (parallel.baseVariant ?? parallel.baseAttempt) + index
//           || (shard.nextVariant - (parallel.baseVariant ?? parallel.baseAttempt) - index) % parallel.count !== 0
//           || !Number.isSafeInteger(shard.attempts) || shard.attempts < 0
//           || shard.nextVariant !== (parallel.baseVariant ?? parallel.baseAttempt) + index + shard.attempts * parallel.count
//           || !Number.isSafeInteger(shard.evaluations) || shard.evaluations < 0
//           || !Number.isSafeInteger(shard.validatedCandidates) || shard.validatedCandidates < 0
//           || shard.validatedCandidates > shard.attempts
//           || !shard.shapeVisits || typeof shard.shapeVisits !== "object" || Array.isArray(shard.shapeVisits)
//           || (shard.searchTarget !== undefined && (typeof shard.searchTarget !== "string"
//             || shard.searchTarget.length === 0 || shard.searchTarget.length > 1024))
//           || Object.entries(shard.shapeVisits).some(([key, visits]) => (request.options.warehousePortPlacement === "full-side"
//             ? !/^warehouse\/\d+\/\d+\/[0-3]$/.test(key)
//             : (!/^.+\/\d+\/\d+$/.test(key) || !outputModes.has(key.split("/").slice(0, -2).join("/"))))
//             || !Number.isSafeInteger(visits) || visits < 0)
//           || Object.values(shard.shapeVisits).reduce((sum, visits) => sum + visits, 0) > shard.attempts
//           || (shard.shapeEvaluations !== undefined && (!shard.shapeEvaluations || typeof shard.shapeEvaluations !== "object"
//             || Array.isArray(shard.shapeEvaluations)
//             || Object.entries(shard.shapeEvaluations).some(([key, used]) => !(shard.shapeVisits[key]! > 0)
//               || !Number.isSafeInteger(used) || used < 0)
//             || Object.values(shard.shapeEvaluations).reduce((sum, used) => sum + used, 0) > shard.evaluations))
//           || !Array.isArray(shard.portfolio?.pools))) throw new Error("分片检查点无效。");
//       if (point.attempt !== parallel.baseAttempt + parallel.shards.reduce((sum, shard) => sum + shard.attempts, 0)
//         || point.evaluations !== parallel.baseEvaluations + parallel.shards.reduce((sum, shard) => sum + shard.evaluations, 0)
//         || progress.validatedCandidateCount !== parallel.baseValidatedCandidates
//           + parallel.shards.reduce((sum, shard) => sum + shard.validatedCandidates, 0)
//         || point.pendingCandidate !== null) throw new Error("分片汇总计数无效。");
//       for (const shard of parallel.shards) {
//         const continued = shard.continuationEvaluations ?? 0, repeated = shard.repeated;
//         if (!Number.isSafeInteger(continued) || continued < 0 || continued > shard.evaluations
//           || repeated && (!Number.isSafeInteger(repeated.attempts) || repeated.attempts < 0 || repeated.attempts > shard.attempts
//             || !Number.isSafeInteger(repeated.evaluations) || repeated.evaluations < 0 || repeated.evaluations > continued)) {
//           throw new Error("子网续搜计数无效。");
//         }
//         if (repeated) {
//           if (point.randomSeed === undefined) throw new Error("子网策略检查点缺少任务随机种子。");
//           assertPlannerStrategyStates(repeated.strategyStates, repeated.attempts);
//         }
//         if (shard.strategyStates !== undefined) {
//           if (point.randomSeed === undefined) throw new Error("策略检查点缺少任务随机种子。");
//           assertPlannerStrategyStates(shard.strategyStates, shard.attempts - (repeated?.attempts ?? 0));
//         }
//         if (shard.pendingCandidate) {
//           assertPlannerCandidateBounds(registry, shard.pendingCandidate);
//           assertPlannerWarehousePorts(registry, request, shard.pendingCandidate);
//         }
//         const pool = new PlannerSearchPortfolio(request);
//         pool.restore(shard.portfolio);
//         if (shard.pendingCandidate !== null && (!shard.pendingCandidate.execution?.blueprint
//           || !Number.isSafeInteger(shard.pendingCandidate.search?.evaluations))) throw new Error("分片候选无效。");
//       }
//     }
//     if (progress.activeWorkerCount !== undefined && (!Number.isSafeInteger(progress.activeWorkerCount)
//       || progress.activeWorkerCount < 0 || progress.activeWorkerCount > 32)) throw new Error("并行状态无效。");
//     // 只从零提案记录或尚未缩框的第一代调度恢复确定的起点，不以当前最优面积猜测历史起点。
//     // AI-CORRECTION 2026-10-13：零提案成功也可能是直接复验，无法证明首次搜索基准；只从第一代调度恢复。
//     const initialArea = progress.initialArea ?? (point.parallel?.dimensionSchedule?.generation === 0
//       ? point.parallel.dimensionSchedule.targetArea : undefined);
//     return { ...file, progress: { ...progress, evaluatedProposals, roundEvaluatedProposals, areaHistory: history,
//       ...(initialArea === undefined ? {} : { initialArea }),
//       ...(progress.activeWorkerCount === undefined ? {} : { activeWorkerCount: 0 }) } };
//   } catch (error) {
//     throw new Error(`无法读取计算任务：${error instanceof Error ? error.message : String(error)}`);
//   }
// }
//
// /** 识别任务尚无生产计划，参数校验与计划校验分开复用。 */
// export function validatePlannerTaskOptions(options: BlueprintPlannerOptions): void {
//   if (!options) throw new Error("计算参数无效。");
//   if (options.blueprintOptimizations !== undefined) {
//     const value = options.blueprintOptimizations;
//     const keys = ["reassignPorts", "reassignConnections", "rebuildLogistics", "mergeBoundaryFacilities"] as const;
//     if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== keys.length
//       || keys.some(key => typeof value[key] !== "boolean")) throw new Error("蓝图优化项目必须是四个明确的开关。");
//   }
//   if (options.warehousePortPlacement !== undefined && !["any", "continuous", "full-side"].includes(options.warehousePortPlacement)) throw new Error("未知取货口摆放规则。");
//   if (options.warehousePortPlacement === "full-side" && options.warehouseBus !== "straight") throw new Error("连续且占据一边要求存取线使用一面。");
//   if (options.concurrency !== undefined && options.concurrency !== "auto" && (!Number.isSafeInteger(options.concurrency)
//     || options.concurrency < 1 || options.concurrency > 32)) throw new Error("并发计算数必须介于 1 到 32。");
//   if (options.gpu !== undefined && typeof options.gpu !== "boolean") throw new Error("GPU 辅助计算选项必须为布尔值。");
//   if (options.randomSeed !== undefined) assertPlannerRandomState(options.randomSeed);
//   if (options.initialArea !== undefined && (!Number.isSafeInteger(options.initialArea)
//     || options.initialArea <= 0 || options.initialArea > 4900)) throw new Error("固定初始面积必须是 1 到 4900 的整数。");
//   for (const key of ["stopAfterFirstSolution", "deterministicSearch"] as const) {
//     if (options[key] !== undefined && typeof options[key] !== "boolean") throw new Error(`搜索执行选项必须为布尔值：${key}`);
//   }
//   if (options.deterministicSearch && (options.concurrency === undefined || options.concurrency === "auto")) {
//     throw new Error("确定性搜索需要明确的并发数。");
//   }
//   for (const key of ["solidSupply", "fluidSupply", "warehouseBus", "solidOutput", "byproducts", "plantStartup"] as const) {
//     const choices = { solidSupply: ["external", "warehouse"], fluidSupply: ["external", "conduit"], warehouseBus: ["straight", "corner", "u-shaped"],
//       solidOutput: ["auto", "warehouse", "stash"], byproducts: ["destroy", "output"], plantStartup: ["preload", "warehouse"] };
//     if (!choices[key].includes(options[key])) throw new Error(`无效的规划选项：${key}`);
//   }
//   // AI-REMOVED 2026-10-21:
//   // Reason: 续算须保留首解结算后的任意整数尾额，不能在导入时拒绝。
//   // Trigger: 用户要求累计预算完整执行。
//   // Evidence: v52 针剂剩余 8641 次不符合旧约束。
//   // Replacement: 下方正安全整数校验，与 Host 和生产网络一致。
//   // Risk: Low。Human Review: Required
//   // Original code:
//   // if (!Number.isSafeInteger(options.evaluationsPerRound) || options.evaluationsPerRound < 1000 || options.evaluationsPerRound % 1000 !== 0) throw new Error("每轮计算次数必须是大于零的 1000 整数倍。");
//   if (!Number.isSafeInteger(options.evaluationsPerRound) || options.evaluationsPerRound <= 0) throw new Error("每轮计算次数必须为正安全整数。");
//   if (options.converterStartup !== undefined && !["manual", "tank", "reject"].includes(options.converterStartup)) throw new Error("未知转化设备启动方式。");
// }
//
// export function validateTaskRequest(registry: RegistryContract, request: BlueprintPlannerRequest): void {
//   const { plan, options } = request;
//   const itemRules = new PlannerItemRules(registry, options);
//   if (options.warehousePortPlacement === "full-side") {
//     if (request.blueprintSource) {
//       // AI-REMOVED 2026-10-11:
//       // Reason: 统一原图固体入口校验，避免与识别及 UI 重复定义规则。
//       // Trigger: 第三档的供料硬约束；Evidence: 相同边界判断出现在识别和任务恢复入口。
//       // Replacement: invalidBlueprintWarehouseSupplies；Risk: Low；Human Review: Required。
//       // Original code:
//       // for (const boundary of request.blueprintSource.boundaries) if (boundary.direction === "input" && boundary.itemId
//       //   && itemRules.isSolid(boundary.itemId) && request.blueprintSource.blueprint.entities[boundary.entityId]?.definitionId !== "unloader_1") {
//       if (invalidBlueprintWarehouseSupplies(registry, request.blueprintSource, options).length) {
//         throw new Error("连续且占据一边要求所有固体入口使用仓库取货口。");
//       }
//     } else {
//       const environment = new PlannerSupplyRules(registry, plan, options.converterStartup).view();
//       if (collectPlannerItemBoundaries(registry, plan, environment).some(row => row.supply && itemRules.requiresWarehouseSupply(row.itemId))) {
//         throw new Error("连续且占据一边要求所有外供固体使用仓库取货口。");
//       }
//     }
//   }
//   if (request.blueprintSource) {
//     const { blueprint, boundaries, activeActivityIds } = request.blueprintSource;
//     if (blueprint.schemaVersion !== BLUEPRINT_SCHEMA_VERSION || !blueprint.entityOrder.length
//       || !Array.isArray(boundaries) || !Array.isArray(activeActivityIds)
//       || boundaries.some(boundary => !blueprint.entities[boundary.entityId] || !boundary.itemId
//         || !registry.queries.findItemDefinition(boundary.itemId) || !["input", "output"].includes(boundary.direction)
//         || !["port", "facility"].includes(boundary.kind))) throw new Error("原蓝图或边界配置无效。");
//   }
// // AI-REMOVED 2026-10-07:
// // Reason: 识别和规划任务复用计算参数校验，避免两套规则漂移。
// // Trigger: 用户要求识别任务可恢复、自动识别出口与预览联动。
// // Evidence: 原实现只在识别成功后建任务，边界必须全部手动补齐。
// // Replacement: src/blueprint-planner/task-checkpoint.ts validatePlannerTaskOptions
// // Risk: 已保存规划任务保留原有格式和验收；Human Review: Required
// // Original code:
// //   if (options.concurrency !== undefined && options.concurrency !== "auto" && (!Number.isSafeInteger(options.concurrency)
// //     || options.concurrency < 1 || options.concurrency > 32)) throw new Error("并发计算数必须介于 1 到 32。");
// //   if (options.gpu !== undefined && typeof options.gpu !== "boolean") throw new Error("GPU 辅助计算选项必须为布尔值。");
// //   if (typeof plan.name !== "string" || typeof plan.sourceBaseId !== "string" || typeof plan.containsModules !== "boolean") throw new Error("产线信息无效。");
// //   for (const key of ["solidSupply", "fluidSupply", "warehouseBus", "solidOutput", "byproducts", "plantStartup"] as const) {
// //     const choices = { solidSupply: ["external", "warehouse"], fluidSupply: ["external", "conduit"], warehouseBus: ["straight", "corner", "u-shaped"],
// //       solidOutput: ["auto", "warehouse", "stash"], byproducts: ["destroy", "output"], plantStartup: ["preload", "warehouse"] };
// //     if (!choices[key].includes(options[key])) throw new Error(`无效的规划选项：${key}`);
// //   }
//   validatePlannerTaskOptions(options);
//   if (typeof plan.name !== "string" || typeof plan.sourceBaseId !== "string" || typeof plan.containsModules !== "boolean") throw new Error("产线信息无效。");
//   for (const list of [plan.targets, plan.externalSupplies, ...plan.recipes.flatMap(recipe => [recipe.inputs, recipe.outputs, recipe.runningInputs])]) {
//     if (!Array.isArray(list) || list.some(flow => typeof flow.itemId !== "string" || !Number.isFinite(flow.perMinute) || flow.perMinute < 0)) throw new Error("产线流量无效。");
//   }
//   for (const list of [plan.infiniteItemIds, plan.byproductItemIds, plan.activeActivityIds]) {
//     if (!Array.isArray(list) || list.some(id => typeof id !== "string")) throw new Error("产线标识无效。");
//   }
//   validatePlannerRequest(registry, request);
// }
//
// /** 独立分片的已提交检查点合并；跨机器没有可信的全局事件时钟，只记录合并时的准确总计数。 */
// export async function mergePlannerTaskFiles(values: readonly BlueprintPlannerTaskFile[], registry: RegistryContract): Promise<BlueprintPlannerTaskFile> {
//   if (values.length < 1) throw new Error("至少提供一个分片任务。");
//   const files = [];
//   for (const value of values) files.push(await restorePlannerTaskFile(value, registry));
//   const first = files[0]!;
//   const base = first.checkpoint.parallel;
//   if (!base) throw new Error("任务没有分片检查点。");
//   const selected = new Map<number, PlannerShardCheckpoint>();
//   for (const file of files) {
//     const parallel = file.checkpoint.parallel;
//     if (!parallel || parallel.count !== base.count || parallel.originTaskId !== base.originTaskId
//       || parallel.requestKey !== base.requestKey || parallel.baseAttempt !== base.baseAttempt
//       || parallel.baseVariant !== base.baseVariant
//       || file.checkpoint.randomSeed !== first.checkpoint.randomSeed
//       || parallel.baseEvaluations !== base.baseEvaluations
//       || parallel.baseValidatedCandidates !== base.baseValidatedCandidates) throw new Error("分片任务不是同一计算起点。");
//     for (const index of parallel.ownedShards) {
//       if (selected.has(index)) throw new Error(`分片 ${index} 重复，不能合并。`);
//       selected.set(index, structuredClone(parallel.shards[index]!));
//     }
//   }
//   if (selected.size !== base.count) throw new Error(`分片不完整：已收到 ${selected.size}/${base.count}。`);
//   const shards = Array.from({ length: base.count }, (_, index) => selected.get(index)!);
//   const attempt = base.baseAttempt + shards.reduce((sum, shard) => sum + shard.attempts, 0);
//   const evaluations = base.baseEvaluations + shards.reduce((sum, shard) => sum + shard.evaluations, 0);
//   const ranked = files.filter(file => file.checkpoint.best !== null).sort((a, b) => {
//     const candidateA = a.checkpoint.best!.candidate, candidateB = b.checkpoint.best!.candidate;
//     return comparePlannerRanks({ ...candidateA.search.quality, area: candidateA.metrics.area,
//       outputStashCount: candidateA.search.quality?.outputStashCount,
//       secondary: candidateA.search.quality?.secondary ?? candidateA.metrics.score },
//     { ...candidateB.search.quality, area: candidateB.metrics.area, outputStashCount: candidateB.search.quality?.outputStashCount,
//       secondary: candidateB.search.quality?.secondary ?? candidateB.metrics.score });
//   });
//   const winner = ranked[0];
//   const best = winner?.checkpoint.best ?? null;
//   const result = winner?.checkpoint.result ?? null;
//   // 离线进程可能独立发现不同面积；合并采用胜出目标的唯一分配，异目标游标不能拼接。
//   const schedule = winner?.checkpoint.parallel?.dimensionSchedule
//     ?? (!best || base.dimensionSchedule?.targetArea === best.candidate.metrics.area ? base.dimensionSchedule : undefined);
//   const repeatedSchedule = schedule === winner?.checkpoint.parallel?.dimensionSchedule
//     ? winner?.checkpoint.parallel?.repeatedSchedule : schedule ? base.repeatedSchedule : undefined;
//   if (schedule) {
//     const dimensions = partitionPlannerDimensions(schedule.targetArea, schedule.minimum, schedule.warehousePorts, schedule.inclusive, schedule.boundaryLength, schedule.repeatedUnits);
//     for (const shard of shards) {
//       const source = files.find(file => file.checkpoint.parallel!.ownedShards.includes(shard.index))!.checkpoint.parallel!;
//       const sameTarget = source.dimensionSchedule?.targetArea === schedule.targetArea
//         && source.dimensionSchedule.minimum.width === schedule.minimum.width
//         && source.dimensionSchedule.minimum.height === schedule.minimum.height;
//       shard.dimensions = dimensions[shard.index]!;
//       if (!sameTarget) { shard.dimensionCursor = 0; shard.pendingCandidate = null; }
//     }
//   } else for (const shard of shards) {
//     // 新旧算法混合且胜出目标尚无分配：保留统计，下一次运行统一生成，不能拼接不同目标的清单。
//     Reflect.deleteProperty(shard, "dimensions");
//     Reflect.deleteProperty(shard, "dimensionCursor");
//   }
//   if (repeatedSchedule) {
//     const dimensions = partitionPlannerDimensions(repeatedSchedule.targetArea, repeatedSchedule.minimum, undefined, false, 0, repeatedSchedule.repeatedUnits);
//     for (const shard of shards) {
//       const source = files.find(file => file.checkpoint.parallel!.ownedShards.includes(shard.index))!.checkpoint.parallel!.repeatedSchedule;
//       const sameTarget = source?.targetArea === repeatedSchedule.targetArea && source.repeatedUnits === repeatedSchedule.repeatedUnits
//         && source.minimum.width === repeatedSchedule.minimum.width && source.minimum.height === repeatedSchedule.minimum.height;
//       shard.repeated = { attempts: shard.repeated?.attempts ?? 0, evaluations: shard.repeated?.evaluations ?? 0,
//         strategyStates: shard.repeated?.strategyStates ?? {}, dimensions: dimensions[shard.index]!,
//         dimensionCursor: sameTarget ? shard.repeated?.dimensionCursor ?? 0 : 0 };
//     }
//   } else for (const shard of shards) if (shard.repeated) {
//     shard.repeated.dimensions = []; shard.repeated.dimensionCursor = 0;
//   }
//   const taskId = base.originTaskId;
//   const initialAreas = new Set(files.flatMap(file => file.progress.initialArea === undefined ? [] : [file.progress.initialArea]));
//   if (initialAreas.size > 1) throw new Error("分片的初始面积基准不一致。");
//   const merged: BlueprintPlannerTaskFile = {
//     ...first, taskId,
//     checkpoint: { ...first.checkpoint, attempt, evaluations, best,
//       failureSummary: mergePlannerFailureSummaries(files.map(file => ({ summary: file.checkpoint.failureSummary,
//         ownedShards: file.checkpoint.parallel!.ownedShards }))),
//       result: result ? { ...result, taskId, folderId: null } : null,
//       savedBlueprintId: null, pendingCandidate: null, legacyHistoryLength: 0,
//       parallel: { ...base, dimensionSchedule: schedule, repeatedSchedule, nextRepeatedShard: base.nextRepeatedShard ?? 0,
//         ownedShards: shards.map(shard => shard.index), shards } } satisfies PlannerCheckpoint,
//     progress: { ...first.progress, taskId, status: "waiting", estimatedProgress: null,
//       planningStarted: files.some(file => hasPlannerStarted(file.progress)),
//       initialArea: initialAreas.values().next().value,
//       elapsedMs: Math.max(...files.map(file => file.progress.elapsedMs)),
//       evaluatedProposals: evaluations, roundEvaluatedProposals: 0, candidateCount: attempt,
//       validatedCandidateCount: base.baseValidatedCandidates + shards.reduce((sum, shard) => sum + shard.validatedCandidates, 0),
//       bestArea: best?.candidate.metrics.area ?? null,
//       areaHistory: best ? [{ evaluatedProposals: evaluations, bestArea: best.candidate.metrics.area }] : [],
//       message: "分片结果已合并，可以继续计算或保存蓝图。" },
//   };
//   return parsePlannerTaskFile(merged, registry);
// }
//
// function assertJson(value: unknown, depth = 0): void {
//   if (depth > 100) throw new Error("任务数据嵌套过深。");
//   if (typeof value === "number" && !Number.isFinite(value)) throw new Error("任务包含非有限数值。");
//   if (value && typeof value === "object") {
//     if (!Array.isArray(value) && Object.getPrototypeOf(value) !== Object.prototype) throw new Error("任务必须是 JSON 数据。");
//     for (const entry of Object.values(value)) assertJson(entry, depth + 1);
//   }
// }
//
