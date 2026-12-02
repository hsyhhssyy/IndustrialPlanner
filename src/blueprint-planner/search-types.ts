import type { PlannerSearchProfile } from "./search-profile";
import type { WorldEntity } from "@/domain/document/world-document";
import type { PlannerWire } from "./model";
import type { PlannerSearchSeed } from "./search-seed";
import type { PlannerAttemptStrategy } from "./strategy-schedule";
import type { PlannerAttemptSummary } from "./failure-summary";

/** M1 消融实验只控制搜索策略，不参与参数训练或改变验收。 */
/** 订正 2026-09-30：同时承载 M2 局部重建消融；未证明面积收益前不默认启用。 */
/** 订正 2026-09-30：同约束消融为重建 391 格、关闭 416 格；有面积上限的 compact 默认启用，未超过历史旧版。 */
export type PlannerSearchExperiment = "constraint-repair" | "power-dedup" | "constrained-routing" | "partial-rebuild";

/** 搜索控制属于规划器内部；生产界面仍使用 Domain 的时间预算。 */
/** 订正 2026-09-22：生产界面现在同时配置每个独立搜索的局部评估次数，并由 Host 映射到 maxEvaluations。 */
/** 订正 2026-09-30：任务化界面改为整轮提案总预算；Host 将剩余额度映射到每次搜索的 maxEvaluations，无头客户端共用此计数。 */
export interface PlannerSearchOptions {
  /** 调度层已抽样的策略；与布局内核的随机流分离，Worker 不重新决定策略。 */
  readonly attemptStrategy?: PlannerAttemptStrategy;
  /** baseline 保留旧搜索组织用于同预算对照；规则修复和最终验收始终共用。 */
  /** Host 分配的当前 Worker 续搜身份；只在运行期生效。 */
  readonly sessionKey?: string;
  readonly strategy?: "baseline" | "compact";
  readonly seed?: PlannerSearchSeed;
  /** 导入蓝图的不可变基线；独立重启及减量组合始终从原图出发。 */
  readonly originSeed?: PlannerSearchSeed;
  /** 当前有效种子的续搜次数；前两次快速缩边，随后轮换长宽比。 */
  readonly continuationStep?: number;
  /** 同物品输出箱数量的有限轮换；0 优先按端口总容量合箱。 */
  readonly stashPackingVariant?: number;
  /** 暗管按局部需求直连、容量共享分流或主管逐点分流；只影响新构网，续搜保留种子结构。 */
  readonly conduitTopology?: "local" | "shared" | "trunk";
  /** 已验证全局最优面积减一；所有输出拓扑、续搜与独立重启共用。 */
  /** 订正 2026-09-30：可能减少输出箱数时允许相同面积；面积仍是首要目标。 */
  readonly maximumArea?: number;
  readonly maxEvaluations?: number;
  /** 有界重排保持退火日程独立于剩余提案配额；不增加实际评估上限。 */
  readonly coolingEvaluations?: number;
  readonly outline?: { readonly width: number; readonly height: number; readonly warehouseSide?: number; readonly storageCount?: number; readonly baseSide?: number };
  /** 调度器指定的单批搜索盒子；与 outline 的显式上限语义分开。 */
  readonly targetOutline?: { readonly width: number; readonly height: number; readonly warehouseSide?: number; readonly storageCount?: number; readonly baseSide?: number };
  readonly profile?: Partial<PlannerSearchProfile>;
  /** 离线诊断按布局检查点采样，不改变提案、随机数或验收规则。 */
  readonly diagnostics?: boolean;
  /** 省略时只启用已验证的 power-dedup；显式数组替换默认集合，[] 用于旧算法对照。 */
  /** 订正 2026-09-30：有 maximumArea 的 compact 同时启用 partial-rebuild；显式数组仍完整替换默认集合。 */
  /** 订正 2026-10-15：生成任务还须已有成果种子才默认局部重建，冷启动将预算用于完整布局搜索。 */
  /** AI-CORRECTION 2026-11-05：compact 默认同时启用已有 constraint-repair；baseline 保留 power-dedup，显式数组仍完整替换默认集合。 */
  readonly experiments?: readonly PlannerSearchExperiment[];
}

export interface PlannerLayoutIssue {
  readonly kind: "minimum-coordinate" | "body-overlap" | "body-boundary" | "same-device-distance"
    | "environment-coverage" | "power-coverage" | "fixture-blocked" | "port-minimum-coordinate" | "port-blocked"
    | "port-competition" | "port-boundary" | "disconnected" | "boundary-access";
  readonly amount: number;
  readonly entityIds: readonly string[];
  readonly position?: { readonly x: number; readonly y: number };
}

export type PlannerDiagnosticPhase = "setup" | "layout" | "routing" | "power" | "supply" | "finalization";

/** candidate 只计本次候选的初始布线，后续恢复路径分开计。 */
export type PlannerRoutingScope = "candidate" | "negotiation" | "powerRepair" | "converter" | "partitionModule" | "partitionGlobal";

export interface PlannerRoutingCounts {
  attempts: number;
  fullyRouted: number;
  blocked: number;
  interrupted: number;
}

export interface PlannerSearchDiagnostics {
  readonly timingsMs: Record<PlannerDiagnosticPhase, number>;
  layoutChecks: number;
  feasibleLayouts: number;
  /** 历史批次指标，包含成功补电重布；与原任务和调度反馈的批次摘要保持同口径。 */
  fullyRoutedAttempts: number;
  readonly rejectionCounts: Record<"routing" | "power" | "supply" | "circulation", number>;
  readonly rejections: Array<{ phase: "routing" | "power" | "supply" | "circulation"; reason: string;
    count: number; firstEvaluation: number; lastEvaluation: number }>;
  omittedRejectionDetails: number;
  lastLayout?: { evaluation: number; feasible: boolean; cost: number; issues: PlannerLayoutIssue[];
    conflicts: NonNullable<PlannerSearchStatistics["remainingConflicts"]> };
}

export interface PlannerSearchStatistics {
  /** 交付后处理独立计数，不能混入布局提案额度。 */
  readonly straightening?: { relocationTrials?: number; forkTrials?: number; trials: number; states: number; simulations: number; truncated: boolean; elapsedMs: number; lastRejection?: string };
  /** 各分割级别的实际模块数；可与策略深度共同审计，0 级始终为整图。 */
  partitionModuleCounts?: readonly number[];
  /** 候选及失败诊断保留本次决策，便于重放；不会消费随机数。 */
  readonly attemptStrategy?: PlannerAttemptStrategy;
  readonly strategy?: "baseline" | "compact";
  readonly resumedFromArea?: number;
  searchResumed?: boolean;
  layoutInitialCost?: number;
  layoutBestCost?: number;
  preparationRejected?: boolean;
  /** 固定外框中没有任何满足输入约束的整体姿态，可在当前目录跳过此框。 */
  outlineInfeasible?: true;
  constructiveEvaluations?: number;
  constructivePlaced?: boolean;
  restartEvaluations?: number;
  rebuildAttempts?: number;
  rebuildEvaluations?: number;
  rebuildCompleted?: number;
  rebuildImprovements?: number;
  readonly maximumArea?: number;
  reusedRoutes?: number;
  readonly experiments?: readonly PlannerSearchExperiment[];
  readonly seed: number;
  readonly evaluationLimit: number;
  readonly coolingEvaluations?: number;
  readonly outline: { readonly width: number; readonly height: number; readonly warehouseSide?: number; readonly storageCount?: number; readonly baseSide?: number };
  evaluations: number;
  /** GPU 代理搜索次数属于 evaluations 的子集，不能与完整 CPU 评分作等价性能比较。 */
  gpuEvaluations?: number;
  gpuBatches?: number;
  gpuKernelMs?: number;
  gpuCheckedLayouts?: number;
  gpuFeasibleLayouts?: number;
  acceptedMoves: number;
  routingAttempts: number;
  /** 各类实际布线的结果。旧任务没有此分项，仍保留原总数。 */
  routingByScope?: Partial<Record<PlannerRoutingScope, PlannerRoutingCounts>>;
  /** 在固定主体摆位下重建并尝试的供料关系数量，已计入 evaluations。 */
  supplyTopologyAttempts?: number;
  lastSupplyTopologyFailure?: string;
  wireCount?: number;
  bestRoutedWireCount?: number;
  initialWireLength: number;
  finalWireLength: number;
  readonly profile?: PlannerSearchProfile;
  layoutSnapshot?: readonly WorldEntity[];
  routeSnapshot?: readonly WorldEntity[];
  blockedWire?: PlannerWire;
  quality?: { readonly secondary: number; readonly occupiedCells: number; readonly utilization: number; readonly outputStashCount?: number;
    readonly excessFluidSources: number; readonly lengthPenalty: number; readonly turnPenalty: number; readonly adjacencyPairs: number };
  remainingConflicts?: { readonly geometry: number; readonly power: number; readonly boundary: number; readonly connections: number };
  diagnostics?: PlannerSearchDiagnostics;
  /** 默认采集的有界批次摘要；完整诊断仍由 diagnostics 控制。 */
  summary?: PlannerAttemptSummary;
}

// AI-REMOVED 2026-10-26:
// Reason: 用户要求恢复 beta1/2 搜索内核，撤回其后搜索实现；保留业务正确性修复与公开任务接口。
// Trigger: 多版本对照后用户明确要求回退算法并使用 2S 渐增至 3S 初始面积。
// Evidence: .temp/eda/all-items/comparisons/default-area-20261026T015057315Z.json；回退前 SHA256 7263ebcd7ba9e706c42db1ea8a5fa36d2d0b79ee74faf3f18ba21cc7d9575579。
// Replacement: src/blueprint-planner/search-types.ts 上方 beta1/2 活动实现
// Risk: 搜索策略、检查点及后续局部修复能力变化；原始未提交内容完整保留。
// Human Review: Required
// Original code (src/blueprint-planner/search-types.ts):
// import type { PlannerSearchProfile } from "./search-profile";
// import type { WorldEntity } from "@/domain/document/world-document";
// import type { PlannerWire } from "./model";
// import type { PlannerSearchSeed } from "./search-seed";
// import type { PlannerAttemptStrategy } from "./strategy-schedule";
// import type { PlannerAttemptSummary } from "./failure-summary";
//
// /** M1 消融实验只控制搜索策略，不参与参数训练或改变验收。 */
// /** 订正 2026-09-30：同时承载 M2 局部重建消融；未证明面积收益前不默认启用。 */
// /** 订正 2026-09-30：同约束消融为重建 391 格、关闭 416 格；有面积上限的 compact 默认启用，未超过历史旧版。 */
// export type PlannerSearchExperiment = "constraint-repair" | "power-dedup" | "constrained-routing" | "partial-rebuild";
//
// /** 搜索控制属于规划器内部；生产界面仍使用 Domain 的时间预算。 */
// /** 订正 2026-09-22：生产界面现在同时配置每个独立搜索的局部评估次数，并由 Host 映射到 maxEvaluations。 */
// /** 订正 2026-09-30：任务化界面改为整轮提案总预算；Host 将剩余额度映射到每次搜索的 maxEvaluations，无头客户端共用此计数。 */
// export interface PlannerSearchOptions {
//   /** Host 的真实首解阶段；不能用本轮是否带种子推断，否则优化阶段的独立重启会再次预留通道。 */
//   readonly firstSolution?: boolean;
//   /** 已有整图成果后的独立子网策略；内层保留原生首解参数，外层仍按完整任务验收。 */
//   readonly repeatedContinuation?: boolean;
//   /** 子网未完成布局与完整任务种子分开传递，不能伪装成整图成果。 */
//   readonly repeatedSeed?: PlannerSearchSeed;
//   /** 调度层已抽样的策略；与布局内核的随机流分离，Worker 不重新决定策略。 */
//   readonly attemptStrategy?: PlannerAttemptStrategy;
//   /** baseline 保留旧搜索组织用于同预算对照；规则修复和最终验收始终共用。 */
//   /** Host 分配的当前 Worker 续搜身份；只在运行期生效。 */
//   readonly sessionKey?: string;
//   readonly strategy?: "baseline" | "compact";
//   readonly seed?: PlannerSearchSeed;
//   /** 导入蓝图的不可变基线；独立重启及减量组合始终从原图出发。 */
//   readonly originSeed?: PlannerSearchSeed;
//   /** 当前有效种子的续搜次数；前两次快速缩边，随后轮换长宽比。 */
//   readonly continuationStep?: number;
//   /** 同物品输出箱数量的有限轮换；0 优先按端口总容量合箱。 */
//   readonly stashPackingVariant?: number;
//   /** 暗管按局部需求直连、容量共享分流或主管逐点分流；只影响新构网，续搜保留种子结构。 */
//   /** AI-CORRECTION 2026-10-17：部分已完成成果续搜重新构网并保留摆位，其余续搜保持原连接。 */
//   readonly conduitTopology?: "local" | "shared" | "trunk";
//   /** 已验证全局最优面积减一；所有输出拓扑、续搜与独立重启共用。 */
//   /** 订正 2026-09-30：可能减少输出箱数时允许相同面积；面积仍是首要目标。 */
//   /** AI-CORRECTION 2026-10-17：所有续搜允许同面积改善供料设施、端口和施工成本。 */
//   readonly maximumArea?: number;
//   readonly maxEvaluations?: number;
//   /** 有界重排保持退火日程独立于剩余提案配额；不增加实际评估上限。 */
//   readonly coolingEvaluations?: number;
//   readonly outline?: { readonly width: number; readonly height: number; readonly warehouseSide?: number; readonly storageCount?: number };
//   /** 调度器指定的单批搜索盒子；与 outline 的显式上限语义分开。 */
//   readonly targetOutline?: { readonly width: number; readonly height: number; readonly warehouseSide?: number; readonly storageCount?: number };
//   readonly profile?: Partial<PlannerSearchProfile>;
//   /** 离线诊断按布局检查点采样，不改变提案、随机数或验收规则。 */
//   readonly diagnostics?: boolean;
//   /** 省略时只启用已验证的 power-dedup；显式数组替换默认集合，[] 用于旧算法对照。 */
//   /** 订正 2026-09-30：有 maximumArea 的 compact 同时启用 partial-rebuild；显式数组仍完整替换默认集合。 */
//   /** 订正 2026-10-15：生成任务还须已有成果种子才默认局部重建，冷启动将预算用于完整布局搜索。 */
//   readonly experiments?: readonly PlannerSearchExperiment[];
// }
//
// export interface PlannerLayoutIssue {
//   readonly kind: "minimum-coordinate" | "body-overlap" | "body-boundary" | "same-device-distance"
//     | "environment-coverage" | "power-coverage" | "fixture-blocked" | "port-minimum-coordinate" | "port-blocked"
//     | "port-competition" | "port-boundary" | "disconnected" | "boundary-access";
//   readonly amount: number;
//   readonly entityIds: readonly string[];
//   readonly position?: { readonly x: number; readonly y: number };
// }
//
// export type PlannerDiagnosticPhase = "setup" | "layout" | "routing" | "power" | "supply" | "finalization";
//
// export interface PlannerSearchDiagnostics {
//   readonly timingsMs: Record<PlannerDiagnosticPhase, number>;
//   layoutChecks: number;
//   feasibleLayouts: number;
//   fullyRoutedAttempts: number;
//   readonly rejectionCounts: Record<"routing" | "power" | "supply" | "circulation", number>;
//   readonly rejections: Array<{ phase: "routing" | "power" | "supply" | "circulation"; reason: string;
//     count: number; firstEvaluation: number; lastEvaluation: number }>;
//   omittedRejectionDetails: number;
//   lastLayout?: { evaluation: number; feasible: boolean; cost: number; issues: PlannerLayoutIssue[];
//     conflicts: NonNullable<PlannerSearchStatistics["remainingConflicts"]> };
// }
//
// export interface PlannerSearchStatistics {
//   /** 候选及失败诊断保留本次决策，便于重放；不会消费随机数。 */
//   readonly attemptStrategy?: PlannerAttemptStrategy;
//   readonly strategy?: "baseline" | "compact";
//   readonly resumedFromArea?: number;
//   searchResumed?: boolean;
//   layoutInitialCost?: number;
//   layoutBestCost?: number;
//   preparationRejected?: boolean;
//   constructiveEvaluations?: number;
//   constructivePlaced?: boolean;
//   restartEvaluations?: number;
//   rebuildAttempts?: number;
//   rebuildEvaluations?: number;
//   rebuildCompleted?: number;
//   rebuildImprovements?: number;
//   readonly maximumArea?: number;
//   reusedRoutes?: number;
//   readonly experiments?: readonly PlannerSearchExperiment[];
//   readonly seed: number;
//   readonly evaluationLimit: number;
//   readonly coolingEvaluations?: number;
//   readonly outline: { readonly width: number; readonly height: number; readonly warehouseSide?: number; readonly storageCount?: number };
//   evaluations: number;
//   /** GPU 代理搜索次数属于 evaluations 的子集，不能与完整 CPU 评分作等价性能比较。 */
//   gpuEvaluations?: number;
//   gpuBatches?: number;
//   gpuKernelMs?: number;
//   gpuCheckedLayouts?: number;
//   gpuFeasibleLayouts?: number;
//   acceptedMoves: number;
//   /** 全部实际布线尝试，包含局部修复、缩边及供料关系重建。 */
//   routingAttempts: number;
//   /** routingAttempts 的子集；辅助搜索未进入外层候选拒绝账本，不能与其重复对账。 */
//   auxiliaryRoutingAttempts?: number;
//   /** 在固定主体摆位下重建并尝试的供料关系数量，已计入 evaluations。 */
//   supplyTopologyAttempts?: number;
//   lastSupplyTopologyFailure?: string;
//   /** 实际搜索一个整数比例子网，成功后组合为整图并重新验收；次数不乘以份数。 */
//   repeatedUnits?: number;
//   wireCount?: number;
//   bestRoutedWireCount?: number;
//   /** 部分布局按真实布线结果修复的提案，包含在 evaluations 内。 */
//   routeRepairEvaluations?: number;
//   routeRepairImprovements?: number;
//   /** 局部修复返回的最佳快照仍有多少条线路被静态设备切断。 */
//   routeRepairDisconnectedWires?: number;
//   /** 局部修复返回的最佳快照尚有多少条共同通道容量缺口；不与静态断连重复计数。 */
//   routeRepairCapacityDeficit?: number;
//   /** 最佳快照的静态断连减少次数，与真实连通数增长分别统计。 */
//   // AI-CORRECTION 2026-10-21：最佳快照的共同通道容量缺口减少也计入约束改善。
//   routeRepairConstraintImprovements?: number;
//   /** 首解供电失败后保留桩位并重布的次数；布线仍受同一布局预算约束。 */
//   powerReroutes?: number;
//   /** 贪心失败后从空方案回溯的分支次数，属于 evaluations 的子集。 */
//   powerSearchEvaluations?: number;
//   initialWireLength: number;
//   finalWireLength: number;
//   readonly profile?: PlannerSearchProfile;
//   layoutSnapshot?: readonly WorldEntity[];
//   routeSnapshot?: readonly WorldEntity[];
//   blockedWire?: PlannerWire;
//   quality?: { readonly secondary: number; readonly occupiedCells: number; readonly utilization: number; readonly outputStashCount?: number;
//     readonly supplyFacilityCount?: number; readonly supplyPortCount?: number;
//     readonly excessFluidSources: number; readonly lengthPenalty: number; readonly turnPenalty: number; readonly adjacencyPairs: number };
//   remainingConflicts?: { readonly geometry: number; readonly power: number; readonly boundary: number; readonly connections: number };
//   diagnostics?: PlannerSearchDiagnostics;
//   /** 默认采集的有界批次摘要；完整诊断仍由 diagnostics 控制。 */
//   summary?: PlannerAttemptSummary;
// }
//
