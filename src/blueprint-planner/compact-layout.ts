// AI-CORRECTION 2026-10-26：保留四边同价与端点运输轴修复；退火、端口重配、局部提案及评分权重仍采用 beta1/2。
// AI-CORRECTION 2026-11-06：新增完整链路分区组合的区域软代价与提案；融合组合仍使用原规则，区域不参与物理合法性判定。
// AI-CORRECTION 2026-11-06：上述软分区实验已归档；分层模块改由 PartitionLayoutSearch 独立编排，融合裁判保留接口约束扩展。
import { ROUTE_RESERVED_AXIS_SHIFT } from "./routing-grid";
import { manualFixedIds } from "./manual-constraints";
import { yieldPlannerTask } from "./yield-task";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import type { PlannerSearchSeed } from "./search-seed";
import type { GridPoint, GridRotation } from "@/domain/shared/grid";
import { resolveEntityGridRect, resolveGasDiffusionRangeGridRect, resolvePowerRangeGridRect, areGridRectsIntersecting } from "@/shared/geometry/power-range";
import { allowsPlannerOverlap, getPlannerPorts, opposite, plannerPortGroupStorageKey, ROTATIONS, type PlannerPort } from "./geometry";
import type { LogisticsKind } from "@/domain/shared/logistics";
import { PlannerCandidateError, type PlannerNetwork, type PlannerWire } from "./model";
import { DEFAULT_SEARCH_PROFILE, type PlannerSearchProfile } from "./search-profile";
import type { PlannerLayoutIssue, PlannerSearchStatistics } from "./search-types";
import { findPlannerRoutingBottleneck, verifyPlannerRoutingCut, type PlannerRoutingBottleneck } from "./routing-bottleneck";
import { buildLayoutGraph } from "./layout-graph";
import { compactSequencePair } from "./sequence-pair";
import { restrictPort } from "./wiring";
import { compactLayoutProposals, type PlannerPose } from "./constructive-layout";
import { plannerRandomStep } from "./search-random";
import { compactPlannerFailureMessage } from "./failure-summary";
// AI-REMOVED 2026-10-11:
// Reason: 协议储存箱通电后周期提交，无需物理排空出口。
// Trigger: 用户要求允许中心放置且全部出口堵死。
// Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
// Replacement: None
// Risk: 旧任务必须重新验收；Human Review: Required。
// Original code:
// import { getPlannerStashDrainPorts } from "./terminals";

// AI-REMOVED 2026-10-11:
// Reason: 协议储存箱通电后周期提交，无需物理排空出口。
// Trigger: 用户要求允许中心放置且全部出口堵死。
// Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
// Replacement: None
// Risk: 旧任务必须重新验收；Human Review: Required。
// Original code:
// import { plannerDrainEntities, plannerFixtureConflicts, plannerObstacleMask } from "./fixtures";

import { PlannerBoundary } from "./boundary";
import { PlannerCpuLayout } from "./cpu-layout";
import { ManualPlacementGroup } from "./manual-placement-group";
import { PLANNER_LAYOUT_GEOMETRY_STRIDE, PLANNER_LAYOUT_MANUAL_GROUP, plannerLayoutBatchSize, type PlannerLayoutBackend, type PlannerLayoutBatch } from "./layout-backend";

interface Pose { x: number; y: number; rotation: GridRotation; }
interface Geometry { width: number; height: number; ports: Map<string, PlannerPort>; }
interface Edge { source: number; target: number; sourceKey: string; targetKey: string; weight: number; minimumCells: number; penaltyKey: string; }
// 2026-10-14：代价保留 JavaScript Number 的完整精度；固定普通数组避免 Float64 读取的装箱分配。
// AI-CORRECTION 2026-10-14：对照确认总分配略降，但未单独证明装箱是原因；原原因解释不作为定论。
interface PortAssignmentWorkspace { costs: number[]; chosen: Int32Array; next: Int32Array; prefixCosts: number[]; bestKeys: string[]; bestCost: number; }
interface Evaluation { cost: number; wireLength: number; feasible: boolean; conflicts: NonNullable<PlannerSearchStatistics["remainingConflicts"]>; }

/** 布局和等价端口分配属于同一提案，回退时必须同时恢复。 */
export interface PlannerLayoutProposal {
  readonly poses: readonly PlannerPose[];
  readonly ports: readonly (readonly [string, string])[];
}

/** 在真实端口网表上退火；所有提案（包括几何拒绝）共享同一个计数器。 */
export class CompactLayoutSearch {
  private readonly geometry: Geometry[][];
  private readonly edges: Edge[];
  private readonly parallelLanes: number[][];
  private readonly originalTargetKeys: string[];
  private readonly originalSourceKeys: string[];
  private readonly junctionPorts: Array<{ node: number; source: boolean; edges: number[]; keys: string[] }>;
  private readonly movable: number[];
  private readonly independentlyMovable: number[];
  private readonly manualGroup?: ManualPlacementGroup;
  private failedManualRoot?: Pose;
  private readonly poses: Pose[];
// AI-REMOVED 2026-10-05:
// Reason: 存取线改为盒外边界，统一仓库口与外接入口布局。
// Trigger: 用户确认外部存取线、最多连续面数及外接传送带互斥规则。
// Evidence: 旧实现固定设施撑大包围盒并进入面积与导出。
// Replacement: PlannerBoundary；不再存在永久固定的布局节点。
// Risk: 旧搜索种子失效，按算法版本重置。
// Human Review: Required
// Original code:
//   private readonly fixed: Set<number>;

  private readonly boundary: PlannerBoundary;
  private readonly neighbors: number[][];
  private readonly environmentPairs: Array<{ device: number; environment: number }>;
  private readonly localTerminals: Array<{ parent: number; terminal: number }>;
  private readonly blockedKinds: number[];
  private readonly overlaps: Uint8Array;
  private readonly logistics: boolean[];
  // AI-REMOVED 2026-10-11:
  // Reason: 协议储存箱通电后周期提交，无需物理排空出口。
  // Trigger: 用户要求允许中心放置且全部出口堵死。
  // Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
  // Replacement: None
  // Risk: 旧任务必须重新验收；Human Review: Required。
  // Original code:
  // private readonly stashDrainKeys: string[][];

  private current: Evaluation;
  private best: Pose[];
  private bestEvaluation: Evaluation;
  private readonly pendingLayouts: Array<{ poses: Pose[]; cost: number }> = [];
  private contraction?: { poses: Pose[]; axis: "x" | "y"; delta: number; cuts: number[]; cursor: number };
  private layoutStates?: Int32Array;
  private readonly cpuLayout = new PlannerCpuLayout();
  private randomState: number;
  private readonly penalties = new Map<string, number>();
  private readonly portPenalties = new Map<number, Map<string, number>>();
  private readonly placedPorts = new Map<number, Map<string, { x: number; y: number; rotation: number; port: PlannerPort }>>();
  private readonly assignmentCosts = new Map<object, PortAssignmentWorkspace>();
  private readonly previousPoses: Pose[] = [];
// AI-REMOVED 2026-10-14:
// Reason: 每次 clear 后重新 set 会反复分配哈希表；坐标键已有紧凑编码。
// Trigger: 高并发内存优化，保持搜索与评分语义。
// Evidence: Windows 原任务两路分配采样约 71% 来自 compact-layout.ts。
// Replacement: evaluate 的端口占用与粗格网索引数组
// Risk: 缓冲复用必须保持枚举顺序、状态隔离和负坐标编码；轨迹回归覆盖。
// Human Review: Required
// Original code:
//   private readonly portOwners = new Map<number, number>();
//   private readonly demands = new Map<number, { x: number; y: number; kind: LogisticsKind; density: number }>();
  private portOwners = new Int32Array(0);
  private demandIndices = new Int32Array(0);
  private readonly demandEntries: Array<{ x: number; y: number; kind: LogisticsKind; density: number }> = [];
  private readonly evaluationRects: Array<{ x: number; y: number; width: number; height: number; blockedKinds: number }> = [];
  private occupancy = new Uint8Array(0);
  private readonly connectivity = { grid: new Int32Array(0), queue: new Int32Array(0) };
  private readonly endpoints: Array<{ source: PlannerPort; target: PlannerPort; direct: boolean }> = [];
  private focus: number[] = [];
  private bridgeRepair?: { readonly focus: number[]; readonly bottleneck: PlannerRoutingBottleneck };
  private repairIssues: PlannerLayoutIssue[] = [];
  private repairFocus: number[] = [];
  private reheatUntil = 0;
  private elapsedEvaluations = 0;
  private readonly coolingHorizon: number;
  private nextBatchEvaluation = 0;
  private nextRebuildEvaluation = 1500;
  private pendingRebuild: { iterator: Generator<void, PlannerPose[] | null>; next: IteratorResult<void, PlannerPose[] | null>; previous: Pose[] } | null = null;
  // AI-REMOVED 2026-09-16:
  // Reason: 高密度升温/越界优先实验未改善 30×40 案例，收敛回已验证策略。
  // Trigger: 赤铜矿缩小边界的有限调优。
  // Evidence: 1789570650382-786895、1789570840695-788593。
  // Replacement: 固定初温与布线失败邻域反馈。
  // Risk: 不保证所有高密度案例成功。Human Review: Required。
  // Original code:
  // private readonly initialTemperature: number;

  constructor(private readonly registry: RegistryContract, private readonly network: PlannerNetwork,
    private readonly wires: PlannerWire[], readonly statistics: PlannerSearchStatistics, private readonly profile: PlannerSearchProfile = DEFAULT_SEARCH_PROFILE,
    private readonly layoutBackend?: PlannerLayoutBackend, private readonly fixedNodeIds: ReadonlySet<string> = new Set(),
    private readonly requiredPorts: readonly PlannerPort[] = []) {
    const fixedPortNodeIds = fixedNodeIds;
    // AI-REMOVED 2026-11-29:
    // Reason: 区分显式固定与参加搜索的手摆刚体。
    // Trigger: 已手摆建筑参加同一候选的刚体搜索。
    // Evidence: 原构造将全部手摆实体过滤出 movable。
    // Replacement: 下方完整刚体成员索引。
    // Risk: 固定设备与模型约束变化需复核。
    // Human Review: Required
    // Original code:
    // fixedNodeIds = new Set([...fixedNodeIds, ...manualFixedIds(network)]);
    this.manualGroup = ManualPlacementGroup.create(registry, network, statistics.outline, fixedNodeIds);
    const effectiveFixedIds = new Set([...fixedNodeIds, ...manualFixedIds(network)]);
    if (this.manualGroup?.movable) for (const index of this.manualGroup.indices) {
      effectiveFixedIds.delete(network.nodes[index]!.entity.id);
    }
    this.fixedNodeIds = fixedNodeIds = effectiveFixedIds;
    this.coolingHorizon = statistics.coolingEvaluations ?? statistics.evaluationLimit;
    // 2026-10-11：策略分离后布局种子可占满 32 位；使用整数乘法避免精度丢失，并排除 xorshift 零状态。
    this.randomState = (Math.imul(statistics.seed + 1, 2654435761) >>> 0) || 1;
    this.poses = network.nodes.map(node => ({ ...node.entity.position, rotation: node.entity.rotation }));
    // AI-REMOVED 2026-10-11:
    // Reason: 协议储存箱通电后周期提交，无需物理排空出口。
    // Trigger: 用户要求允许中心放置且全部出口堵死。
    // Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
    // Replacement: None
    // Risk: 旧任务必须重新验收；Human Review: Required。
    // Original code:
    // this.stashDrainKeys = network.nodes.map(node => getPlannerStashDrainPorts(registry, node, network.request.blueprintSource ? network.nodes.map(other => other.entity) : undefined).map(portKey));

    this.geometry = network.nodes.map(node => ROTATIONS.map(rotation => {
      const entity = { ...node.entity, position: { x: 0, y: 0 }, rotation };
      const rect = resolveEntityGridRect({ entity, definition: node.definition });
      return { width: rect.width, height: rect.height, ports: new Map((["input", "output"] as const)
        .flatMap(direction => getPlannerPorts(registry, entity, node.definition, direction))
        .map(port => [portKey(port), port])) };
    }));
    this.overlaps = Uint8Array.from(network.nodes.flatMap(a => network.nodes.map(b => Number(allowsPlannerOverlap(registry, a.definition, b.definition)))));
    this.logistics = network.nodes.map(node => registry.queries.isGeneralLogisticsDevice(node.definition.id));
    this.blockedKinds = network.nodes.map(node => (["belt", "pipe"] as const).reduce((mask, kind, bit) => mask
      | (allowsPlannerOverlap(registry, node.definition, registry.queries.findEntityDefinition(registry.queries.resolveLogisticsDefinitionId(kind, "straight"))!) ? 0 : 1 << bit), 0));
  // AI-REMOVED 2026-09-16:
  // Reason: 高密度升温/越界优先实验未改善 30×40 案例，收敛回已验证策略。
  // Trigger: 赤铜矿缩小边界的有限调优。
  // Evidence: 1789570650382-786895、1789570840695-788593。
  // Replacement: 固定初温与布线失败邻域反馈。
  // Risk: 不保证所有高密度案例成功。Human Review: Required。
  // Original code:
  //     const bodyArea = this.geometry.reduce((sum, rotations) => sum + rotations[0]!.width * rotations[0]!.height, 0);
  //     this.initialTemperature = 9 + 300 * Math.max(0, bodyArea / (statistics.outline.width * statistics.outline.height) - 0.4);
    const indices = new Map(network.nodes.map((node, index) => [node.entity.id, index]));
    const graph = buildLayoutGraph(network.nodes.map(node => node.entity.id), wires.map(wire => ({ from: wire.source.entityId, to: wire.target.entityId })));
    this.edges = wires.map(wire => ({ source: indices.get(wire.source.entityId)!, target: indices.get(wire.target.entityId)!,
      sourceKey: portKey(wire.source), targetKey: portKey(wire.target),
      minimumCells: wire.minimumCells ?? 0, penaltyKey: `${wire.source.entityId}/${wire.target.entityId}`,
      // 回流库存有限，优先缩短 SCC 内部线路，避免过多启动物料滞留运输途中。
      weight: graph.groups[graph.groupIndexByNodeId.get(wire.source.entityId)!]!.cyclic
        && graph.groupIndexByNodeId.get(wire.source.entityId) === graph.groupIndexByNodeId.get(wire.target.entityId) ? 4 : 1 }));
    this.originalTargetKeys = this.edges.map(edge => edge.targetKey);
    this.originalSourceKeys = this.edges.map(edge => edge.sourceKey);
    this.junctionPorts = network.nodes.flatMap((node, index) => {
      // 导入原图保留控制配置和端口身份，不能沿用生成模式的端口过滤及优先级重写。
      if (network.request.blueprintSource || fixedPortNodeIds.has(node.entity.id)) return [];
      const role = registry.queries.resolveLogisticsRole(node.definition.id);
      if (role !== "splitter" && role !== "converger") {
        if (statistics.strategy !== "compact") return [];
        // 与物料和流向兼容时，同一储槽的等价端口组可以共同参与分配。
        const groupsByStorage = new Map<string, number[]>();
        for (const index of node.definition.portGroups.keys()) {
          const signature = plannerPortGroupStorageKey(node.definition, index);
          const groupIndices = groupsByStorage.get(signature) ?? [];
          groupIndices.push(index);
          groupsByStorage.set(signature, groupIndices);
        }
        const assignmentGroup = (groupIndices: readonly number[], direction: "input" | "output") => {
          const source = direction === "output";
          const edges = this.edges.flatMap((edge, at) => (source ? edge.source : edge.target) === index
            && groupIndices.includes(Number((source ? edge.sourceKey : edge.targetKey).split("/")[0])) ? [at] : []);
          if (!edges.length) return undefined;
          const keys = [...this.geometry[index]![0]!.ports].filter(([, port]) => port.direction === direction && groupIndices.includes(port.groupIndex)
            && edges.every(at => wires[at]!.itemIds.every(item => getPlannerPorts(registry, node.entity, node.definition, direction, item)
              .some(candidate => candidate.groupIndex === port.groupIndex && candidate.portIndex === port.portIndex)))).map(([key]) => key).filter(key => !requiredPorts.some(port => port.entityId === node.entity.id && portKey(port) === key));
          return keys.length >= edges.length && keys.length <= 6 ? { node: index, source, edges, keys } : undefined;
        };
        // AI-REMOVED 2026-11-30:
        // Reason: 以初始端口组边界限制分配，永久排除同储槽上另一组的合法端口。
        // Trigger: 混池出口 2/0 受阻时，同储槽出口 3/0 可在相同位姿完成布线。
        // Evidence: R4-routing/port-counterexample-before.jsonl。
        // Replacement: 上方按储槽语义分组并检查物料，无法合并时保留逐组分配域。
        // Risk: 普通生产端口的搜索轨迹可能变化。Human Review: Required。
        // Original code:
        // return node.definition.portGroups.flatMap((_, groupIndex) => (["input", "output"] as const).flatMap(direction => {
        //   const source = direction === "output";
        //   const edges = this.edges.flatMap((edge, at) => (source ? edge.source : edge.target) === index
        //     && Number((source ? edge.sourceKey : edge.targetKey).split("/")[0]) === groupIndex ? [at] : []);
        //   const keys = [...this.geometry[index]![0]!.ports].filter(([, port]) => port.direction === direction && port.groupIndex === groupIndex
        //     && edges.every(at => wires[at]!.itemIds.every(item => getPlannerPorts(registry, node.entity, node.definition, direction, item)
        //       .some(candidate => candidate.groupIndex === port.groupIndex && candidate.portIndex === port.portIndex)))).map(([key]) => key).filter(key => !requiredPorts.some(port => port.entityId === node.entity.id && portKey(port) === key));
        //   return edges.length && keys.length >= edges.length && keys.length <= 6 ? [{ node: index, source, edges, keys }] : [];
        // }));
        return [...groupsByStorage.values()].flatMap(groupIndices => (["input", "output"] as const).flatMap(direction => {
          if (groupIndices.length === 1) return assignmentGroup(groupIndices, direction) ?? [];
          const original = groupIndices.flatMap(groupIndex => assignmentGroup([groupIndex], direction) ?? []);
          const merged = assignmentGroup(groupIndices, direction);
          // 共享储槽不能消除某一物料专属的合法端口，亦须保留当前实际分配的有效端口。
          if (!merged || original.some(group => group.keys.some(key => !merged.keys.includes(key)))
            || merged.edges.some(index => !merged.keys.includes((merged.source ? this.edges[index]!.sourceKey : this.edges[index]!.targetKey)))) return original;
          return [merged];
        }));
      }
      const source = role === "splitter";
      const edges = this.edges.flatMap((edge, at) => (source ? edge.source : edge.target) === index ? [at] : []);
      const keys = [...this.geometry[index]![0]!.ports].filter(([, port]) => port.direction === (source ? "output" : "input")).map(([key]) => key).filter(key => !requiredPorts.some(port => port.entityId === node.entity.id && portKey(port) === key));
      return [{ node: index, source, edges, keys }];
    });
    const lanes = new Map<string, number[]>();
    wires.forEach((wire, index) => {
      const key = `${wire.source.entityId}/${wire.source.groupIndex}>${wire.target.entityId}/${wire.target.groupIndex}/${wire.itemIds.slice().sort().join(",")}/${wire.perMinute}`;
      lanes.set(key, [...(lanes.get(key) ?? []), index]);
    });
    this.parallelLanes = [...lanes.values()].filter(group => group.length > 1
      && (!network.request.blueprintSource || !network.request.options.blueprintOptimizations || network.request.options.blueprintOptimizations.reassignPorts)
      && !group.some(index => fixedPortNodeIds.has(wires[index]!.target.entityId)));
    this.localTerminals = network.nodes.flatMap((node, terminal) => {
      const parent = indices.get(node.supplyTarget?.entityId ?? node.outputSource?.entityId ?? "");
      return parent === undefined || fixedNodeIds.has(node.entity.id) || this.manualGroup?.has(terminal) ? [] : [{ parent, terminal }];
    });
// AI-REMOVED 2026-10-05:
// Reason: 存取线改为盒外边界，统一仓库口与外接入口布局。
// Trigger: 用户确认外部存取线、最多连续面数及外接传送带互斥规则。
// Evidence: 旧实现固定设施撑大包围盒并进入面积与导出。
// Replacement: PlannerBoundary；仓库口和外接入口参与移动。
// Risk: 旧搜索种子失效，按算法版本重置。
// Human Review: Required
// Original code:
//     this.fixed = new Set(network.nodes.flatMap((node, index) => node.purpose === "bus" || node.external
//       || node.definition.id === "unloader_1" || node.definition.id === "loader_1" ? [index] : []));
// AI-REMOVED 2026-10-05:
// Reason: 存取线改为盒外边界，统一仓库口与外接入口布局。
// Trigger: 用户确认外部存取线、最多连续面数及外接传送带互斥规则。
// Evidence: 旧实现固定设施撑大包围盒并进入面积与导出。
// Replacement: 全部节点可移动，边界节点受 PlannerBoundary 限制。
// Risk: 旧搜索种子失效，按算法版本重置。
// Human Review: Required
// Original code:
//     this.fixed = new Set<number>();

    this.boundary = new PlannerBoundary(registry, network, statistics.outline);
    this.movable = network.nodes.flatMap((node, index) => fixedNodeIds.has(node.entity.id) ? [] : [index]);
    this.independentlyMovable = this.movable.filter(index => !this.manualGroup?.has(index));
    this.neighbors = network.nodes.map((_, index) => this.edges.flatMap(edge => edge.source === index ? [edge.target] : edge.target === index ? [edge.source] : []));
    this.environmentPairs = network.nodes.flatMap((node, device) => {
      if (!node.recipe?.requiredEnvironmentAnyOf?.[0]) return [];
      // 不要求初始姿态已覆盖；修复和重建中的暂时失配同样必须参与约束评分。
      const environment = network.nodes.findIndex(other => other.recipe?.environmentOutput?.itemId === node.recipe!.requiredEnvironmentAnyOf?.[0]);
      if (environment < 0) throw new Error(`缺少气体环境设施：${node.recipe.requiredEnvironmentAnyOf?.[0]}`);
      return [{ device, environment }];
    });
    this.current = this.evaluate();
    this.best = this.snapshot(); this.bestEvaluation = this.current;
    statistics.initialWireLength = this.current.wireLength;
    statistics.layoutInitialCost = this.current.cost; statistics.layoutBestCost = this.current.cost;
    this.nextRebuildEvaluation = statistics.evaluations + 1500;
    // 完整规则精修先推进，再周期性用独立链探索其他邻域；两个硬件后端共用日程。
    this.nextBatchEvaluation = statistics.evaluations + (statistics.strategy ? 2048 : 0);
  }

  /** 完整裁判选定的环境覆盖关系供生产链分区使用。 */
  get environmentAssignments(): readonly { device: number; environment: number }[] { return this.environmentPairs; }

  /** 外层搜索负责提案计数；这些操作复用同一套几何、端口和局部移动规则。 */
  captureProposal(): PlannerLayoutProposal {
    return { poses: this.snapshot(), ports: this.edges.map(edge => [edge.sourceKey, edge.targetKey] as const) };
  }

  restoreProposal(proposal: PlannerLayoutProposal): void {
    if (proposal.poses.length !== this.poses.length || proposal.ports.length !== this.edges.length) throw new Error("布局提案不属于当前网表。");
    if (this.manualGroup && !this.manualGroup.contains(proposal.poses)) throw new Error("布局提案改变了人工设备组的相对位姿或边界约束。");
    this.restore(proposal.poses);
    this.edges.forEach((edge, index) => { [edge.sourceKey, edge.targetKey] = proposal.ports[index]!; });
  }

  inspectProposal(): { evaluation: Evaluation; issues: PlannerLayoutIssue[] } {
    const issues: PlannerLayoutIssue[] = [];
    return { evaluation: this.evaluate(issues), issues };
  }

  proposeFromNode(index: number, progress: number): void {
    if (this.movable.includes(index)) this.propose(index, progress);
  }

  isManualGroupMember(index: number): boolean { return this.manualGroup?.has(index) === true; }

  translateProposalGroup(indices: readonly number[], dx: number, dy: number): boolean {
    return this.changeProposalGroup(indices, (_index, pose) => ({ ...pose, x: pose.x + dx, y: pose.y + dy }));
  }

  rotateProposalGroup(indices: readonly number[], turn: GridRotation): boolean {
    const selected = this.proposalGroup(indices);
    if (!selected.length) return false;
    const left = Math.min(...selected.map(index => this.poses[index]!.x));
    const top = Math.min(...selected.map(index => this.poses[index]!.y));
    const right = Math.max(...selected.map(index => this.poses[index]!.x + this.dimensions(index).width));
    const bottom = Math.max(...selected.map(index => this.poses[index]!.y + this.dimensions(index).height));
    return this.changeProposalGroup(selected, (index, pose) => {
      const { width, height } = this.dimensions(index);
      return {
        x: turn === 90 ? left + bottom - pose.y - height : turn === 180 ? left + right - pose.x - width
          : turn === 270 ? left + pose.y - top : pose.x,
        y: turn === 90 ? top + pose.x - left : turn === 180 ? top + bottom - pose.y - height
          : turn === 270 ? top + right - pose.x - width : pose.y,
        rotation: ((pose.rotation + turn) % 360) as GridRotation,
      };
    });
  }

  private proposalGroup(indices: readonly number[]): number[] {
    const selected = new Set(indices.filter(index => this.movable.includes(index)));
    if (this.manualGroup && this.manualGroup.indices.some(index => selected.has(index))) {
      for (const index of this.manualGroup.indices) selected.add(index);
    }
    return [...selected];
  }

  private changeProposalGroup(indices: readonly number[], move: (index: number, pose: Pose) => Pose): boolean {
    const proposed = this.snapshot();
    let changed = false;
    for (const index of this.proposalGroup(indices)) {
      const previous = proposed[index]!, pose = move(index, previous);
      if (!this.manualGroup?.has(index)) this.boundary.snap(index, pose);
      changed ||= pose.x !== previous.x || pose.y !== previous.y || pose.rotation !== previous.rotation;
      proposed[index] = pose;
    }
    if (!changed || (this.manualGroup && !this.manualGroup.contains(proposed))) return false;
    this.restore(proposed);
    return true;
  }

  publishProposal(proposal: PlannerLayoutProposal): void {
    this.restoreProposal(proposal);
    this.current = this.evaluate(); this.bestEvaluation = this.current; this.best = this.snapshot();
    this.statistics.layoutBestCost = this.current.cost;
    this.statistics.remainingConflicts = this.current.conflicts;
    this.applyBest();
  }

  /** 调度切片只重置本次计费，搜索内存与未完成重建继续保留。 */
  beginSlice(statistics: PlannerSearchStatistics): void {
    const previous = this.statistics.evaluations;
    this.elapsedEvaluations += previous;
    this.nextRebuildEvaluation = Math.max(0, this.nextRebuildEvaluation - previous);
    this.nextBatchEvaluation = Math.max(0, this.nextBatchEvaluation - previous);
    this.reheatUntil = Math.max(0, this.reheatUntil - previous);
    Object.assign(this.statistics, statistics, { searchResumed: true, layoutInitialCost: this.bestEvaluation.cost,
      layoutBestCost: this.bestEvaluation.cost, initialWireLength: this.bestEvaluation.wireLength, gpuEvaluations: 0, gpuBatches: 0, gpuKernelMs: 0,
      gpuCheckedLayouts: 0, gpuFeasibleLayouts: 0, rebuildAttempts: 0, rebuildEvaluations: 0,
      rebuildCompleted: 0, rebuildImprovements: 0, reusedRoutes: 0, supplyTopologyAttempts: 0,
      blockedWire: undefined, lastSupplyTopologyFailure: undefined, bestRoutedWireCount: 0,
      constructiveEvaluations: undefined, constructivePlaced: undefined, restartEvaluations: undefined,
      preparationRejected: undefined, layoutSnapshot: undefined, routeSnapshot: undefined,
      diagnostics: undefined, summary: undefined, quality: undefined, remainingConflicts: this.bestEvaluation.conflicts });
  }

  /** 从已有成果按切线整体缩边，保留两侧内部相对位置；每个提案仍须完整几何和布线验收。 */
  prepareContraction(seed: PlannerSearchSeed): void {
    // AI-REMOVED 2026-11-29:
    // Reason: 存在固定节点就放弃整轮收缩，会阻断同面积内的有效提案。
    // Trigger: 已手摆建筑参加同一候选的刚体搜索。
    // Evidence: 下方切线提案可分别保留固定节点与手摆组形状。
    // Replacement: prepareContraction 的逐动作固定约束。
    // Risk: 固定设备与模型约束变化需复核。
    // Human Review: Required
    // Original code:
    // if (this.network.request.blueprintSource || this.fixedNodeIds.size || this.contraction) return;
    // AI-CORRECTION 2026-11-29：手摆组随切线整体移动；其他固定设备仍锚定原位。
    if (this.network.request.blueprintSource || this.contraction || (!this.manualGroup && this.fixedNodeIds.size)) return;
    const { width, height } = this.statistics.outline;
    const axis = width < seed.width && height === seed.height ? "x"
      : height < seed.height && width === seed.width ? "y" : undefined;
    if (!axis) return;
    const originals = new Map(seed.network.nodes.map(node => [node.entity.id, node.entity]));
    if (originals.size !== this.network.nodes.length || this.network.nodes.some(node => !originals.has(node.entity.id))) return;
    const poses = this.network.nodes.map(node => {
      const entity = originals.get(node.entity.id)!;
      return { ...entity.position, rotation: entity.rotation };
    });
    const cuts = [...new Set(poses.map(pose => pose[axis]).filter(position => position > 0))];
    // 2026-11-04：独立随机流改变切线顺序；既有结果与历史计数保持不变。
    // AI-CORRECTION 2026-11-04：这里沿用各任务的布局随机流，不新增独立 PRNG；不同种子决定不同切线顺序。
    for (let index = cuts.length - 1; index > 0; index--) {
      const other = Math.floor(this.random() * (index + 1));
      [cuts[index], cuts[other]] = [cuts[other]!, cuts[index]!];
    }
    this.contraction = { poses, axis, delta: axis === "x" ? seed.width - width : seed.height - height, cuts, cursor: 0 };
  }

  async advance(count: number, checkBudget: () => void): Promise<boolean> {
    checkBudget();
    // 批内已计费的可行布局逐个交给布线，不能只保留一个后丢弃其他独立链。
    if (this.hasPendingLayouts) return this.takePendingLayout(checkBudget);
    const end = Math.min(this.statistics.evaluationLimit, this.statistics.evaluations + count,
      this.statistics.strategy !== "baseline" && this.statistics.evaluations < this.nextBatchEvaluation ? this.nextBatchEvaluation : Infinity);
    const contraction = this.contraction;
    if (contraction && contraction.cursor < contraction.cuts.length && this.statistics.evaluations < end) {
      const previous = this.snapshot();
      while (contraction.cursor < contraction.cuts.length && this.statistics.evaluations < end) {
        checkBudget();
        this.restore(contraction.poses);
        const cut = contraction.cuts[contraction.cursor++]!;
        for (const [index, pose] of this.poses.entries()) {
          if (this.manualGroup?.has(index)) continue;
          if (this.fixedNodeIds.has(this.network.nodes[index]!.entity.id)) {
            Object.assign(pose, previous[index]!);
            continue;
          }
          if (pose[contraction.axis] >= cut) pose[contraction.axis] -= contraction.delta;
          this.boundary.snap(index, pose);
        }
        if (this.manualGroup) {
          const group = this.manualGroup, root = group.read(this.poses);
          const coordinate = root[contraction.axis] >= cut ? root[contraction.axis] - contraction.delta : root[contraction.axis];
          const rotation = group.domain(root.rotation) ? root.rotation : group.read(previous).rotation;
          const next = group.movable ? group.project({ ...root, [contraction.axis]: coordinate, rotation }) : group.read(previous);
          if (next) group.apply(this.poses, next);
        }
        const evaluation = this.evaluate();
        this.statistics.evaluations++;
        checkBudget();
        if (!evaluation.feasible) continue;
        this.current = evaluation; this.bestEvaluation = evaluation; this.best = this.snapshot();
        this.statistics.layoutBestCost = evaluation.cost;
        this.statistics.remainingConflicts = evaluation.conflicts;
        this.statistics.finalWireLength = evaluation.wireLength;
        return true;
      }
      this.restore(previous); this.current = this.evaluate();
    }
    if (this.bridgeRepair && this.statistics.evaluations < end && await this.repairRoutingBridge(this.bridgeRepair, end, checkBudget)) return true;
    const rebuilding = this.pendingRebuild || (this.statistics.experiments?.includes("partial-rebuild") && this.statistics.maximumArea !== undefined
      && this.statistics.evaluations >= this.nextRebuildEvaluation && (!this.bestEvaluation.feasible || this.focus.length > 0));
    const batch = this.statistics.strategy !== "baseline" && this.statistics.evaluations >= this.nextBatchEvaluation
      && !rebuilding && end - this.statistics.evaluations >= 32 ? this.layoutBatch(Math.min(512, end - this.statistics.evaluations)) : null;
    if (batch) {
      const previous = this.snapshot(), previousCost = this.bestEvaluation.cost;
      checkBudget();
      const gpu = this.layoutBackend && plannerLayoutBatchSize(this.poses.length, this.statistics.outline.width * this.statistics.outline.height, end - this.statistics.evaluations)
        ? await this.layoutBackend.search(batch) : null;
      const result = gpu ?? await this.cpuLayout.search(batch);
      if (result) {
        if (result.evaluations !== batch.chains * batch.parameters[4]!) throw new Error("布局尝试计数无效。");
        this.statistics.evaluations += result.evaluations;
        this.nextBatchEvaluation = this.statistics.evaluations + (this.statistics.strategy ? 1536 : 0);
        if (result.states) {
          if (!this.layoutStates || this.layoutStates.length < result.states.length) this.layoutStates = result.states.slice();
          else this.layoutStates.set(result.states);
        }
        if (gpu) {
          this.statistics.gpuEvaluations = (this.statistics.gpuEvaluations ?? 0) + result.evaluations;
          this.statistics.gpuBatches = (this.statistics.gpuBatches ?? 0) + 1;
          this.statistics.gpuKernelMs = (this.statistics.gpuKernelMs ?? 0) + result.kernelMs;
        }
        // 先结算已完成的批次，再处理暂停；Host 可保存准确的共享预算。
        checkBudget();
        for (const poses of result.poses) {
          if (poses.length !== this.poses.length || poses.some(pose => !Number.isSafeInteger(pose.x)
            || !Number.isSafeInteger(pose.y) || !ROTATIONS.includes(pose.rotation))) continue;
          if (this.manualGroup && !this.manualGroup.contains(poses)) continue;
          this.restore(poses);
          const evaluation = this.evaluate();
          if (gpu) this.statistics.gpuCheckedLayouts = (this.statistics.gpuCheckedLayouts ?? 0) + 1;
          if (evaluation.feasible) {
            if (gpu) this.statistics.gpuFeasibleLayouts = (this.statistics.gpuFeasibleLayouts ?? 0) + 1;
            this.pendingLayouts.push({ poses: this.snapshot(), cost: evaluation.cost });
          }
          if ((evaluation.feasible && !this.bestEvaluation.feasible)
            || (evaluation.feasible === this.bestEvaluation.feasible && evaluation.cost < this.bestEvaluation.cost)) {
            this.best = this.snapshot(); this.bestEvaluation = evaluation;
          }
        }
        this.restore(this.bestEvaluation.cost < previousCost ? this.best : previous); this.current = this.evaluate();
        this.statistics.layoutBestCost = this.bestEvaluation.cost;
        this.statistics.remainingConflicts = this.bestEvaluation.conflicts;
        this.statistics.finalWireLength = this.bestEvaluation.wireLength;
        this.pendingLayouts.sort((a, b) => a.cost - b.cost);
        return this.takePendingLayout(checkBudget);
      }
    }
    const repairEnabled = this.statistics.experiments?.includes("constraint-repair") === true;
    let refreshRepairAt = this.statistics.evaluations;
    let feedbackLayout: { poses: Pose[]; cost: number } | undefined;
    // 2026-11-14：全部设备固定时仍需完整检查端口和几何；计入本次实际评估并让出线程，避免零计数空转及取消饥饿。
    if (!this.movable.length && this.statistics.evaluations < end) {
      this.current = this.evaluate();
      this.bestEvaluation = this.current; this.best = this.snapshot();
      this.statistics.evaluations++;
      await yieldPlannerTask();
      checkBudget();
    }
    while (this.statistics.evaluations < end && this.movable.length) {
      checkBudget();
      if (this.pendingRebuild || (this.statistics.experiments?.includes("partial-rebuild") && this.statistics.strategy === "compact" && this.statistics.maximumArea !== undefined && this.statistics.evaluations >= this.nextRebuildEvaluation
        && (!this.bestEvaluation.feasible || this.focus.length > 0))) {
        this.rebuild(end, checkBudget);
        // AI-REMOVED 2026-09-30:
        // Reason: 重建跨批次继续，完成时才安排下一次。Trigger: 重建批次饥饿。
        // Evidence: 首轮 rebuildCompleted。Replacement: rebuild() 完成分支。
        // Risk: Low。Human Review: Required。
        // Original code: this.nextRebuildEvaluation = this.statistics.evaluations + 3000;
        if (this.statistics.evaluations >= end) continue;
      }
      if (repairEnabled && this.statistics.evaluations >= refreshRepairAt) {
        this.repairIssues = [];
        this.current = this.evaluate(this.repairIssues);
        const causes = new Set(this.repairIssues.flatMap(issue => issue.entityIds));
        const affected = this.network.nodes.flatMap((node, index) => causes.has(node.entity.id) ? [index] : []);
        this.repairFocus = this.proposalGroup(this.movable.filter(index => affected.some(cause => index === cause
          || areGridRectsIntersecting({ ...this.poses[cause]!, width: this.dimensions(cause).width + 2,
            height: this.dimensions(cause).height + 2, x: this.poses[cause]!.x - 1, y: this.poses[cause]!.y - 1 },
          { ...this.poses[index]!, ...this.dimensions(index) }))));
        refreshRepairAt = this.statistics.evaluations + 64;
      }
      const age = this.elapsedEvaluations + this.statistics.evaluations;
      const progress = this.statistics.strategy === "baseline" ? age / this.coolingHorizon
        : (age % this.coolingHorizon) / this.coolingHorizon;
      const temperature = Math.max(this.statistics.evaluations < this.reheatUntil ? 5 : 0, this.profile.initialTemperature * Math.pow(this.profile.coolingRatio, progress));
      this.statistics.evaluations++;
  // AI-REMOVED 2026-09-16:
  // Reason: 高密度升温/越界优先实验未改善 30×40 案例，收敛回已验证策略。
  // Trigger: 赤铜矿缩小边界的有限调优。
  // Evidence: 1789570650382-786895、1789570840695-788593。
  // Replacement: 固定初温与布线失败邻域反馈。
  // Risk: 不保证所有高密度案例成功。Human Review: Required。
  // Original code:
  //       const overflowNodes = this.current.conflicts.boundary > 0 ? this.movable.filter(index => {
  //         const pose = this.poses[index]!, size = this.dimensions(index), bounds = this.statistics.outline;
  //         return pose.x + size.width > bounds.width || pose.y + size.height > bounds.height || this.edges.some(edge => {
  //           const port = edge.source === index ? this.port(index, edge.sourceKey) : edge.target === index ? this.port(index, edge.targetKey) : null;
  //           return port !== null && (port.outside.x >= bounds.width || port.outside.y >= bounds.height);
  //         });
  //       }) : [];
  //       const pool = overflowNodes.length && this.random() < 0.65 ? overflowNodes
  //         : this.focus.length && this.random() < 0.65 ? this.focus : this.movable;
      const focus = repairEnabled && this.repairFocus.length ? this.repairFocus : this.focus;
      const pool = focus.length && this.random() < 0.65 ? focus : this.movable;
      const index = pool[Math.floor(this.random() * pool.length)]!;
      const previous = this.snapshot(this.previousPoses);
      const repair = repairEnabled && this.repairIssues.length > 0 && this.random() < 0.35
        ? this.repairIssues[Math.floor(this.random() * this.repairIssues.length)] : undefined;
      if (!repair || !this.proposeRepair(repair)) this.propose(index, progress);
      // 独立暗管与服务设备共同移动/旋转，保持已形成的局部供料关系；暗管自身仍可单独微调。
      const moveTerminals = this.random() < 0.5;
      for (const { parent, terminal } of moveTerminals ? this.localTerminals : []) {
        // 2026-10-15：连续入口由边界整组算子移动，不能随单台消费者拆散。
        if (this.boundary.has(terminal) && (this.network.request.options.warehousePortPlacement ?? "any") !== "any") continue;
        const before = previous[parent]!, after = this.poses[parent]!;
        if (before.x === after.x && before.y === after.y && before.rotation === after.rotation) continue;
        const child = this.poses[terminal]!, oldChild = previous[terminal]!;
        const turn = (after.rotation - before.rotation + 360) % 360;
        const oldParentSize = this.geometry[parent]![before.rotation / 90]!;
        const oldSize = this.geometry[terminal]![oldChild.rotation / 90]!;
        const x = oldChild.x - before.x, y = oldChild.y - before.y;
        child.x = after.x + (turn === 90 ? oldParentSize.height - y - oldSize.height : turn === 180 ? oldParentSize.width - x - oldSize.width : turn === 270 ? y : x);
        child.y = after.y + (turn === 90 ? x : turn === 180 ? oldParentSize.height - y - oldSize.height : turn === 270 ? oldParentSize.width - x - oldSize.width : y);
        child.rotation = ((oldChild.rotation + turn) % 360) as GridRotation;
      }
      for (const entry of this.boundary.entries) if (this.independentlyMovable.includes(entry.index)) this.boundary.snap(entry.index, this.poses[entry.index]!);
      // AI-REMOVED 2026-10-10:
      // Reason: 中间布局的面约束必须进入评分，不能把渐进修复全部拦截。
      // Trigger: 灼铜 54×11 第二片 3439 个局部提案中 3435 个被拒、接受数为零。
      // Evidence: boundary-stagnation-probe.json；数值多链允许同类暂态。
      // Replacement: evaluate 的边界罚分及可行性裁判、boundary-access 整组提案。
      // Risk: 允许短期违规，交付条件仍要求零冲突；Human Review: Required。
      // Original code:
      // if (this.boundary.resolve(this.poses).violations) {
      //   this.restore(previous);
      //   if (this.statistics.evaluations % 128 === 0) await new Promise<void>(resolve => setTimeout(resolve, 0));
      //   continue;
      // }
      // 订正 2026-10-10：上述硬门禁仅从 compact 移除；baseline 是保留历史轨迹的对照策略。
      // AI-CORRECTION 2026-10-10：baseline 仍用于正式产线回退，规则修复必须覆盖它；仅保留策略差异。
      // AI-REMOVED 2026-10-10:
      // Reason: 自动回退不能重新启用阻断渐进修复的边界门禁。
      // Trigger: 补齐停滞修复；Evidence: candidate.ts 在无种子且预算不少于 20000 时使用 baseline。
      // Replacement: 下方共同评分与接受逻辑；Risk: baseline 轨迹变化；Human Review: Required。
      // Original code:
      // if (this.statistics.strategy === "baseline" && this.boundary.resolve(this.poses).violations) {
      //   this.restore(previous);
      //   if (this.statistics.evaluations % 128 === 0) await new Promise<void>(resolve => setTimeout(resolve, 0));
      //   continue;
      // }
      const candidate = this.evaluate();
      if (candidate.feasible && this.manualPoseChangedAfterFailure() && (!feedbackLayout || candidate.cost < feedbackLayout.cost)) {
        feedbackLayout = { poses: this.snapshot(), cost: candidate.cost };
      }
      // 2026-09-30：可交付候选的保留独立于退火接受，避免合法但代理分较高的布局被遗漏。
      if ((candidate.feasible && !this.bestEvaluation.feasible) || (candidate.feasible === this.bestEvaluation.feasible && candidate.cost < this.bestEvaluation.cost)) {
        this.best = this.snapshot(); this.bestEvaluation = candidate;
      }
      if (Number.isFinite(candidate.cost) && (candidate.cost <= this.current.cost || this.random() < Math.exp((this.current.cost - candidate.cost) / temperature))) {
        this.current = candidate; this.statistics.acceptedMoves++;
        // AI-REMOVED 2026-09-30:
        // Reason: 最佳可行快照不能依赖随机接受。Trigger: 用户要求继续改进密集布局搜索。
        // Evidence: 合法提案可能因代理分较高被退火拒绝。Replacement: 上方独立保留快照。
        // Risk: Low；仍须完整布线和真实验收。Human Review: Required。
        // Original code:
        // if ((candidate.feasible && !this.bestEvaluation.feasible) || (candidate.feasible === this.bestEvaluation.feasible && candidate.cost < this.bestEvaluation.cost)) {
        //   this.best = this.snapshot(); this.bestEvaluation = candidate;
        // }
      } else this.restore(previous);
      // AI-REMOVED 2026-10-13:
      // Reason: 嵌套计时器等待限制单 Worker 吞吐，迫使创建更多堆。
      // Trigger: 1GiB 内存与吞吐要求；Evidence: 浏览器调度契约，逐链/128 提案的计时器。
      // Replacement: yieldPlannerTask；Risk: 必须验证协作取消；Human Review: Required
      // Original code: if (this.statistics.evaluations % 128 === 0) await new Promise<void>(resolve => setTimeout(resolve, 0));
      if (this.statistics.evaluations % 128 === 0) await yieldPlannerTask();
    }
    if (!this.pendingRebuild && feedbackLayout && !this.manualPoseChangedAfterFailure(this.best)) {
      this.pendingLayouts.push(feedbackLayout);
      this.takePendingLayout(checkBudget);
    }
    this.statistics.layoutBestCost = this.bestEvaluation.cost;
    this.statistics.remainingConflicts = this.bestEvaluation.conflicts;
    this.statistics.finalWireLength = this.bestEvaluation.wireLength;
    return !this.pendingRebuild && this.bestEvaluation.feasible;
  }

  // AI-REMOVED 2026-10-11:
  // Reason: 协议储存箱通电后周期提交，无需物理排空出口。
  // Trigger: 用户要求允许中心放置且全部出口堵死。
  // Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
  // Replacement: None
  // Risk: 旧任务必须重新验收；Human Review: Required。
  // Original code:
  // get drainPorts(): ReadonlyMap<string, readonly PlannerPort[]> {
  //   return new Map(this.network.nodes.map((node, index) => [node.entity.id, this.stashDrainKeys[index]!.map(key => this.port(index, key))]));
  // }
  //
  // get fixtures() { return [...this.drainPorts.values()].flatMap(ports => ports.flatMap(port =>
  //   plannerDrainEntities(this.registry, port, `__eda_fixture_${port.entityId}_${port.groupIndex}_${port.portIndex}`))); }


  get hasPendingLayouts(): boolean { return this.pendingLayouts.length > 0; }

  private manualPoseChangedAfterFailure(poses: readonly Pose[] = this.poses): boolean {
    if (!this.failedManualRoot || !this.manualGroup) return false;
    const root = this.manualGroup.read(poses);
    return root.x !== this.failedManualRoot.x || root.y !== this.failedManualRoot.y || root.rotation !== this.failedManualRoot.rotation;
  }

  private takePendingLayout(checkBudget: () => void): boolean {
    while (this.pendingLayouts.length) {
      checkBudget();
      const preferred = this.pendingLayouts.findIndex(layout => this.manualPoseChangedAfterFailure(layout.poses));
      this.restore(this.pendingLayouts.splice(Math.max(0, preferred), 1)[0]!.poses);
      const evaluation = this.evaluate();
      if (!evaluation.feasible) continue;
      this.best = this.snapshot(); this.bestEvaluation = evaluation; this.current = evaluation;
      this.statistics.remainingConflicts = evaluation.conflicts;
      this.statistics.finalWireLength = evaluation.wireLength;
      return true;
    }
    return false;
  }

  /** GPU 代理评分不承载规则真相；几何、端口和可重叠关系全部取自本次搜索快照。 */
  private layoutBatch(budget: number): PlannerLayoutBatch | null {
    const n = this.poses.length, { width, height } = this.statistics.outline;
    const size = plannerLayoutBatchSize(n, width * height, budget, true);
    // 环境覆盖、导入保真暂不在 GPU 代理评分范围；这些任务继续完整 CPU 搜索。
    // 订正 2026-10-10：两个后端都包含环境、供电和固定设备约束；硬件尺寸限制只影响执行器。
    // 2026-11-06：当前数值后端不含区域偏好，分区组合使用完整 CPU 评分；融合组合保持原后端。
    // 订正 2026-11-06：CPU/WGSL 已共用区域偏好，分区与融合均保留原有批量独立链。
    if (!size || this.pendingRebuild || this.requiredPorts.length) return null;
    const geometry: number[] = [], edges: number[] = [], overlaps: number[] = [];
    const entries = new Map(this.boundary.entries.map(entry => [entry.index, entry]));
    const directions = ["NORTH", "EAST", "SOUTH", "WEST"];
    const gases = [...new Set(this.network.nodes.flatMap(node => [node.recipe?.requiredEnvironmentAnyOf?.[0], node.recipe?.environmentOutput?.itemId].filter((id): id is string => !!id)))];
    const definitions = [...new Set(this.network.nodes.map(node => node.definition.id))];
    for (let i = 0; i < n; i++) for (let turn = 0; turn < 4; turn++) {
      const dimension = this.geometry[i]![turn]!, entry = entries.get(i);
      // AI-REMOVED 2026-10-11:
      // Reason: 协议储存箱通电后周期提交，无需物理排空出口。
      // Trigger: 用户要求允许中心放置且全部出口堵死。
      // Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
      // Replacement: None
      // Risk: 旧任务必须重新验收；Human Review: Required。
      // Original code:
      // const drains = this.stashDrainKeys[i]!.flatMap(key => {
      //   const port = dimension.ports.get(key)!;
      //   return [port.outside.x, port.outside.y, port.outside.x * 2 - port.cell.x, port.outside.y * 2 - port.cell.y];
      // });
      // if (drains.length > 32) return null;

      const start = geometry.length;
      geometry.push(dimension.width, dimension.height, entry ? directions.indexOf(entry.geometry[turn]!.edge) : -1,
        entry?.kind === "warehouse" ? 1 : entry?.kind === "belt" ? 2 : 0, this.blockedKinds[i]!, 0,
        (this.localTerminals.find(pair => pair.terminal === i)?.parent ?? -1) + 1, Number(this.focus.includes(i)), ...Array<number>(32).fill(0));
      geometry.push(...Array<number>(PLANNER_LAYOUT_GEOMETRY_STRIDE - 40).fill(0));
      const node = this.network.nodes[i]!, entity = { ...node.entity, position: { x: 0, y: 0 }, rotation: ROTATIONS[turn]! };
      const noNear = node.definition.placementBehaviors.find(rule => rule.type === "no-near-same-entity");
      geometry[start + 72] = node.entity.definitionId === "unloader_1" ? 1 : node.entity.definitionId === "loader_1" ? 2 : 0;
      geometry[start + 73] = this.network.request.options.warehousePortPlacement === "continuous" ? 1 : this.network.request.options.warehousePortPlacement === "full-side" ? 2 : 0;
      geometry[start + 74] = (this.statistics.outline.warehouseSide ?? -1) + 1;
      geometry[start + 75] = this.boundary.allowedSides(i) + 1;
      geometry[start + 76] = this.boundary.warehouseMask() + 1;
      geometry[start + 77] = this.boundary.combinations() + 1;
      geometry[start + 40] = Number(this.fixedNodeIds.has(node.entity.id));
      const group = PLANNER_LAYOUT_MANUAL_GROUP;
      if (i === 0 && this.manualGroup) geometry[start + group.leader] = this.manualGroup.indices[0]! + 1;
      if (this.manualGroup?.has(i)) {
        const rotation = ROTATIONS[turn]!;
        const offset = this.manualGroup.offset(i, rotation), domain = this.manualGroup.domain(rotation);
        geometry[start + group.member] = ((offset.rotation - rotation + 360) % 360) / 90 + 1;
        if (domain) {
          geometry[start + group.x] = offset.x;
          geometry[start + group.y] = offset.y;
          geometry[start + group.minX] = domain.minX;
          geometry[start + group.minY] = domain.minY;
          geometry[start + group.maxX] = domain.maxX;
          geometry[start + group.maxY] = domain.maxY;
          geometry[start + group.allowed] = 1;
        }
      }
      geometry[start + 41] = noNear?.type === "no-near-same-entity" ? noNear.range : 0;
      geometry[start + 42] = definitions.indexOf(node.definition.id);
      geometry[start + 43] = Number(!!this.network.request.blueprintSource && !this.network.deferPowerPlacement && node.definition.requiresPower);
      const power = resolvePowerRangeGridRect({ entity, definition: node.definition });
      if (power) [Math.floor(power.x), Math.floor(power.y), Math.ceil(power.x + power.width) - Math.floor(power.x), Math.ceil(power.y + power.height) - Math.floor(power.y)].forEach((value, at) => geometry[start + 44 + at] = value);
      const gas = node.recipe?.environmentOutput;
      geometry[start + 48] = gas ? gases.indexOf(gas.itemId) + 1 : 0;
      geometry[start + 49] = node.recipe?.requiredEnvironmentAnyOf?.[0] ? gases.indexOf(node.recipe.requiredEnvironmentAnyOf?.[0]) + 1 : 0;
      if (gas) {
        const range = resolveGasDiffusionRangeGridRect({ entity, definition: node.definition, rangeId: gas.rangeId })!;
        [Math.ceil(range.x), Math.ceil(range.y), Math.floor(range.x + range.width) - Math.ceil(range.x), Math.floor(range.y + range.height) - Math.ceil(range.y)].forEach((value, at) => geometry[start + 50 + at] = value);
      }
      // AI-REMOVED 2026-10-11:
      // Reason: 协议储存箱通电后周期提交，无需物理排空出口。
      // Trigger: 用户要求允许中心放置且全部出口堵死。
      // Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
      // Replacement: None
      // Risk: 旧任务必须重新验收；Human Review: Required。
      // Original code:
      // for (let at = 0; at < drains.length / 2; at++) geometry[start + 56 + at] = at % 2 === 0
      //   ? plannerObstacleMask(this.registry, this.registry.queries.resolveLogisticsDefinitionId("belt", "straight"))
      //   : plannerObstacleMask(this.registry, "cheat_infinite_solid");

    }
    for (const edge of this.edges) {
      const kind = this.geometry[edge.source]![0]!.ports.get(edge.sourceKey)!.kind === "belt" ? 1 : 2;
      edges.push(edge.source, edge.target, kind, edge.minimumCells, Math.ceil(edge.weight + (this.penalties.get(edge.penaltyKey) ?? 0)),
        Number(this.logistics[edge.source]! || this.logistics[edge.target]!), 0, 0);
      for (const [node, key] of [[edge.source, edge.sourceKey], [edge.target, edge.targetKey]] as const) {
        for (let turn = 0; turn < 4; turn++) {
          const port = this.geometry[node]![turn]!.ports.get(key)!;
          edges.push(port.outside.x, port.outside.y, port.cell.x, port.cell.y);
        }
      }
    }
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      overlaps.push(Number(allowsPlannerOverlap(this.registry, this.network.nodes[i]!.definition, this.network.nodes[j]!.definition)));
    }
    return { chains: size.chains,
      parameters: new Int32Array([n, this.edges.length, width, height, size.steps,
        (Math.imul(this.statistics.seed, 2654435761) + Math.imul(this.statistics.evaluations, 1013904223)) >>> 0,
        8000, this.network.request.options.warehouseBus === "straight" ? 1 : this.network.request.options.warehouseBus === "corner" ? 2 : 3, 1, 0]),
      geometry: new Int32Array(geometry), edges: new Int32Array(edges), overlaps: new Int32Array(overlaps),
      poses: new Int32Array(this.poses.flatMap(pose => [pose.x, pose.y, pose.rotation / 90])), states: this.layoutStates };
  }

  /** 拿走冲突设备与近邻，保留其他设备；每个重放位置都计入当前批次的共享预算。 */
  private rebuild(end: number, checkBudget: () => void): void {
    if (!this.pendingRebuild) {
      const previous = this.snapshot();
      this.restore(this.best);
      const issues: PlannerLayoutIssue[] = [];
      this.evaluate(issues);
      const issue = issues[Math.floor(this.random() * issues.length)];
      const causes = issue ? this.network.nodes.flatMap((node, index) => issue.entityIds.includes(node.entity.id) ? [index] : []) : this.focus;
      const anchors = causes.length ? causes : this.movable;
      const group = this.movable.filter(index => causes.includes(index));
      const distance = (index: number) => Math.min(...anchors.map(anchor => Math.abs(this.poses[index]!.x - this.poses[anchor]!.x)
        + Math.abs(this.poses[index]!.y - this.poses[anchor]!.y) - (this.neighbors[anchor]!.includes(index) ? 4 : 0)));
      const size = Math.max(group.length, 3 + Math.floor(this.random() * 3));
      for (const index of [...this.movable].sort((a, b) => distance(a) - distance(b))) {
        if (group.length >= size) break;
        if (!group.includes(index)) group.push(index);
      }
      // 环境与局部源汇随所属设备一起重建，仍由完整评分和后续真实布线验收。
      for (const pair of [...this.environmentPairs.map(pair => [pair.device, pair.environment] as const),
        ...this.localTerminals.map(pair => [pair.parent, pair.terminal] as const)]) {
        if (pair.some(index => group.includes(index))) for (const index of pair) {
          if (!group.includes(index) && this.movable.includes(index)) group.push(index);
        }
      }
      const wires = this.wires.map((wire, index) => ({ ...wire,
        source: this.port(this.edges[index]!.source, this.edges[index]!.sourceKey),
        target: this.port(this.edges[index]!.target, this.edges[index]!.targetKey) }));
      this.statistics.rebuildAttempts = (this.statistics.rebuildAttempts ?? 0) + 1;
      // AI-REMOVED 2026-09-30:
      // Reason: 批次上限不应丢弃未完成重建。Trigger: 首轮百万实验发现重建饥饿。
      // Evidence: 固定 750 提案批次小于局部位置枚举工作量。
      // Replacement: 下方单游标分批消费，共享总预算。Risk: Low。Human Review: Required。
      // Original code:
      // const poses = constructCompactLayout(this.registry, this.network, wires, this.statistics.outline,
      //   Math.floor(this.random() * 0x7fffffff), () => {
      //     checkBudget();
      //     if (this.statistics.evaluations >= end) return false;
      //     this.statistics.evaluations++;
      //     this.statistics.rebuildEvaluations = (this.statistics.rebuildEvaluations ?? 0) + 1;
      //     return true;
      //   }, { poses: this.poses, movable: group });
      const iterator = compactLayoutProposals(this.registry, this.network, wires, this.statistics.outline,
        Math.floor(this.random() * 0x7fffffff), { poses: this.poses, movable: this.proposalGroup(group) });
      this.pendingRebuild = { iterator, next: iterator.next(), previous };
    }
    const pending = this.pendingRebuild;
    while (!pending.next.done && this.statistics.evaluations < end) {
      checkBudget();
      this.statistics.evaluations++;
      this.statistics.rebuildEvaluations = (this.statistics.rebuildEvaluations ?? 0) + 1;
      pending.next = pending.iterator.next();
    }
    if (!pending.next.done) return;
    const poses = pending.next.value;
    this.pendingRebuild = null;
    this.nextRebuildEvaluation = this.statistics.evaluations + 3000;
    if (poses) {
      this.statistics.rebuildCompleted = (this.statistics.rebuildCompleted ?? 0) + 1;
      this.restore(poses);
      const candidate = this.evaluate();
      if ((candidate.feasible && !this.bestEvaluation.feasible)
        || (candidate.feasible === this.bestEvaluation.feasible && candidate.cost < this.bestEvaluation.cost)) {
        this.best = this.snapshot(); this.bestEvaluation = candidate; this.current = candidate;
        this.statistics.rebuildImprovements = (this.statistics.rebuildImprovements ?? 0) + 1;
        this.reheatUntil = this.statistics.evaluations + 500;
        if (this.layoutStates) {
          this.layoutStates[1] = 0;
          this.layoutStates.set(this.poses.flatMap(pose => [pose.x, pose.y, pose.rotation / 90]), 2);
        }
        return;
      }
    }
    this.restore(pending.previous);
    this.current = this.evaluate();
  }

  /** 失败报告只观察最优姿态，保留当前上坡状态、实体配置和未完成重建。 */
  snapshotBest(includeEntities = true) {
    const previous = this.snapshot();
    try {
      this.restore(this.best);
      if (this.statistics.diagnostics || this.statistics.summary) {
        const issues: PlannerLayoutIssue[] = [];
        const evaluation = this.evaluate(issues);
        if (this.statistics.diagnostics) this.statistics.diagnostics.lastLayout = { evaluation: this.statistics.evaluations,
          feasible: evaluation.feasible, cost: evaluation.cost, issues, conflicts: evaluation.conflicts };
        if (this.statistics.summary) for (const issue of issues) {
          if (this.statistics.summary.layoutIssues[issue.kind] !== undefined) continue;
          const entities = issue.entityIds.slice(0, 2).map(id => {
            const node = this.network.nodes.find(entry => entry.entity.id === id);
            return node ? `${node.entity.definitionId}:${id}` : id;
          }).join(",");
          this.statistics.summary.layoutIssues[issue.kind] = compactPlannerFailureMessage(
            `${entities}${issue.position ? ` @${issue.position.x},${issue.position.y}` : ""}; amount=${issue.amount}`);
        }
      }
      if (!includeEntities) return [];
      return this.network.nodes.map((node, index) => {
        const pose = this.best[index]!;
        return structuredClone({ ...node.entity, position: { x: pose.x, y: pose.y }, rotation: pose.rotation });
      });
    } finally {
      this.restore(previous);
      this.current = this.evaluate();
    }
  }

  applyBest(): void {
    this.restore(this.best);
    const issues: PlannerLayoutIssue[] | undefined = this.statistics.diagnostics ? [] : undefined;
    this.current = this.evaluate(issues);
    this.manualGroup?.publish(this.poses);
    if (issues && this.statistics.diagnostics) this.statistics.diagnostics.lastLayout = {
      evaluation: this.statistics.evaluations, feasible: this.current.feasible, cost: this.current.cost,
      issues, conflicts: this.current.conflicts,
    };
    this.statistics.finalWireLength = this.current.wireLength;
    for (const [index, node] of this.network.nodes.entries()) {
      const pose = this.poses[index]!;
      node.entity.position = { x: pose.x, y: pose.y }; node.entity.rotation = pose.rotation;
    }
    for (const [index, wire] of this.wires.entries()) {
      const edge = this.edges[index]!;
      this.wires[index] = { ...wire, source: this.port(edge.source, edge.sourceKey), target: this.port(edge.target, edge.targetKey) };
    }
    for (const junction of this.junctionPorts) {
      const node = this.network.nodes[junction.node]!;
      for (const key of junction.keys) restrictPort(this.registry, node, this.port(junction.node, key), []);
      for (const index of junction.edges) {
        const wire = this.wires[index]!, port = junction.source ? wire.source : wire.target;
        restrictPort(this.registry, node, port, wire.itemIds);
        if (junction.source) {
          const graph = buildLayoutGraph(this.network.nodes.map(entry => entry.entity.id), this.wires.map(entry => ({ from: entry.source.entityId, to: entry.target.entityId })));
          const group = graph.groupIndexByNodeId.get(node.entity.id)!;
          node.entity.config[`portGroups[${port.groupIndex}].ports[${port.portIndex}].priorityGroup`] =
            this.registry.queries.resolveLogisticsRole(node.definition.id) !== "splitter" && graph.groups[group]!.cyclic
              && graph.groupIndexByNodeId.get(wire.target.entityId) !== group ? 5 : 1;
        }
      }
    }
  }

  private bottleneckFocus(bottleneck: PlannerRoutingBottleneck): number[] {
    const adjacent = bottleneck.edges.flatMap(([first, second]) => [first, second].flatMap(cell => first.x === second.x
      ? [{ x: cell.x - 1, y: cell.y }, { x: cell.x + 1, y: cell.y }]
      : [{ x: cell.x, y: cell.y - 1 }, { x: cell.x, y: cell.y + 1 }]));
    const endpointNodes = new Set(bottleneck.wireIndices.flatMap(index => {
      const edge = this.edges[index];
      return edge ? [edge.source, edge.target] : [];
    }));
    const mask = bottleneck.kind === "belt" ? 1 : 2;
    return this.independentlyMovable.filter(index => {
      if (endpointNodes.has(index)) return true;
      if (!(this.blockedKinds[index]! & mask)) return false;
      const { x, y } = this.poses[index]!;
      const { width, height } = this.dimensions(index);
      return adjacent.some(cell => contains({ x, y, width, height }, cell));
    });
  }

  private routingBridgeExcess(known: PlannerRoutingBottleneck, checkBudget: () => void): number {
    const { width, height } = this.statistics.outline;
    const occupied = new Uint8Array(width * height);
    for (const { x, y, width: w, height: h, blockedKinds } of this.evaluationRects) {
      for (let row = Math.max(0, y); row < Math.min(height, y + h); row++) {
        for (let col = Math.max(0, x); col < Math.min(width, x + w); col++) occupied[row * width + col]! |= blockedKinds;
      }
    }
    const bounds = { x: 0, y: 0, width, height };
    return (["belt", "pipe"] as const).reduce((sum, kind, bit) => {
      const endpoints = this.endpoints.flatMap(({ source, target, direct }, index) => direct || source.kind !== kind
        ? [] : [{ index, source: source.outside, target: target.outside }]);
      const isOpen = (x: number, y: number) => (occupied[y * width + x]! & (1 << bit)) === 0;
      const single = findPlannerRoutingBottleneck(bounds, kind, endpoints, isOpen, checkBudget, false);
      const current = known.kind === kind && known.edges.length > 1
        ? verifyPlannerRoutingCut(bounds, kind, endpoints, isOpen, known.edges, checkBudget) : undefined;
      return sum + Math.max(single ? single.wireIndices.length - single.edges.length : 0,
        current ? current.wireIndices.length - current.edges.length : 0);
    }, 0);
  }

  private *bridgeRepairProposals(poses: readonly Pose[], focus: readonly number[], checkBudget: () => void): Generator<{ index: number; pose: Pose }> {
    const { width, height } = this.statistics.outline;
    const boxes = poses.map((pose, index) => ({ ...pose, ...this.geometry[index]![pose.rotation / 90]! }));
    for (const index of focus) {
      const origin = poses[index]!, node = this.network.nodes[index]!;
      const points = new Map<string, GridPoint>();
      const add = (x: number, y: number) => points.set(`${x},${y}`, { x, y });
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
        if (Math.abs(dx) + Math.abs(dy) <= 4) add(origin.x + dx, origin.y + dy);
      }
      const required = node.recipe?.requiredEnvironmentAnyOf ?? [];
      if (required.length) for (const [at, environment] of this.network.nodes.entries()) {
        const output = environment.recipe?.environmentOutput;
        if (!output || !required.includes(output.itemId)) continue;
        const range = resolveGasDiffusionRangeGridRect({ entity: { ...environment.entity,
          position: poses[at]!, rotation: poses[at]!.rotation }, definition: environment.definition, rangeId: output.rangeId });
        if (!range) continue;
        const footprint = node.definition.footprint;
        const minimumSpan = Math.min(footprint.width, footprint.height);
        for (let y = Math.ceil(range.y); y <= range.y + range.height - minimumSpan; y++) {
          for (let x = Math.ceil(range.x); x <= range.x + range.width - minimumSpan; x++) add(x, y);
        }
      }
      const offered = new Set<string>();
      for (const point of points.values()) for (const rotation of ROTATIONS) {
        checkBudget();
        const pose = { ...point, rotation };
        this.boundary.snap(index, pose);
        if (pose.x === origin.x && pose.y === origin.y && pose.rotation === origin.rotation) continue;
        const key = `${pose.x},${pose.y}/${pose.rotation}`;
        if (offered.has(key)) continue;
        offered.add(key);
        const footprint = this.geometry[index]![pose.rotation / 90]!;
        const rect = { ...pose, width: footprint.width, height: footprint.height };
        if (rect.x < 0 || rect.y < 0 || rect.x + rect.width > width || rect.y + rect.height > height
          || boxes.some((box, other) => index !== other && !this.overlaps[index * poses.length + other] && areGridRectsIntersecting(rect, box))) continue;
        yield { index, pose };
      }
    }
  }

  private async repairRoutingBridge({ focus, bottleneck }: NonNullable<CompactLayoutSearch["bridgeRepair"]>, end: number, checkBudget: () => void): Promise<boolean> {
    this.bridgeRepair = undefined;
    const previous = this.snapshot();
    const start = this.best;
    let best: { poses: Pose[]; evaluation: Evaluation } | undefined;
    // 用已有批次额度给绕开已证窄道少量机会，其余提案仍交给常规搜索。
    const limit = this.statistics.evaluations + Math.min(256, Math.max(1, Math.floor((end - this.statistics.evaluations) / 3)));
    const proposals = this.bridgeRepairProposals(start, focus, checkBudget);
    try {
      this.restore(start);
      this.evaluate();
      let bestExcess = this.routingBridgeExcess(bottleneck, checkBudget);
      while (bestExcess > 0 && this.statistics.evaluations < limit) {
        checkBudget();
        const next = proposals.next();
        if (next.done) break;
        this.restore(start);
        this.poses[next.value.index] = next.value.pose;
        this.statistics.evaluations++;
        const evaluation = this.evaluate();
        if (evaluation.feasible) {
          const excess = this.routingBridgeExcess(bottleneck, checkBudget);
          if (excess < bestExcess || best && excess === bestExcess && evaluation.cost < best.evaluation.cost) {
            bestExcess = excess;
            best = { poses: this.snapshot(), evaluation };
          }
        }
        if (this.statistics.evaluations % 32 === 0) await yieldPlannerTask();
      }
    } finally {
      this.restore(previous);
      this.current = this.evaluate();
    }
    checkBudget();
    if (!best) return false;
    this.restore(best.poses);
    this.current = this.evaluate();
    this.best = best.poses;
    this.bestEvaluation = this.current;
    this.statistics.acceptedMoves++;
    this.statistics.layoutBestCost = this.current.cost;
    this.statistics.remainingConflicts = this.current.conflicts;
    this.statistics.finalWireLength = this.current.wireLength;
    return true;
  }

  // AI-CORRECTION 2026-11-14：线路索引在同一网表内稳定，发布摆位替换对象后仍指向实际失败边。
  penalize(index: number, bottleneck?: PlannerRoutingBottleneck): void {
    const wire = this.wires[index];
    if (!Number.isInteger(index) || !wire) throw new Error("布线反馈不属于当前网表。");
    const sourceId = wire.source.entityId, targetId = wire.target.entityId;
    // 2026-11-05：记录实际失败线路的端口，避免只拉近设备却反复分配同一受阻入口。
    for (const [side, port] of [wire.target, wire.source].entries()) {
      const identity = index * 2 + side;
      let penalties = this.portPenalties.get(identity);
      if (!penalties) { penalties = new Map(); this.portPenalties.set(identity, penalties); }
      const key = portKey(port);
      penalties.set(key, (penalties.get(key) ?? 0) + this.profile.routeFeedbackWeight);
    }
    const key = `${sourceId}/${targetId}`;
    this.penalties.set(key, (this.penalties.get(key) ?? 0) + this.profile.routeFeedbackWeight);
    const endpoints = this.network.nodes.flatMap((node, index) => node.entity.id === sourceId || node.entity.id === targetId ? [index] : []);
    // AI-REMOVED 2026-11-30:
    // Reason: 布线两端附近的设备不一定形成限制多线通过的窄道。
    // Trigger: 原北仓大样的同族通道由自由设备与固定组共同夹窄。
    // Evidence: R4-routing/mandatory-blockers.jsonl 及 mandatory-relocations-3.json。
    // Replacement: 证实共享桥时优先采样其侧壁及涉线可移动端点，其他情况沿用原距离范围。
    // Risk: 改变候选搜索顺序；原几何约束和真布线检查仍生效。Human Review: Required。
    // Original code:
    // this.focus = this.proposalGroup(this.movable.filter(index => endpoints.some(endpoint => index === endpoint
    //   || Math.abs(this.poses[index]!.x - this.poses[endpoint]!.x) + Math.abs(this.poses[index]!.y - this.poses[endpoint]!.y) < 9)));
    const aroundBottleneck = bottleneck ? this.bottleneckFocus(bottleneck) : [];
    this.bridgeRepair = bottleneck && aroundBottleneck.length ? { focus: aroundBottleneck, bottleneck } : undefined;
    this.focus = aroundBottleneck.length ? aroundBottleneck
      : this.proposalGroup(this.movable.filter(index => endpoints.some(endpoint => index === endpoint
        || Math.abs(this.poses[index]!.x - this.poses[endpoint]!.x) + Math.abs(this.poses[index]!.y - this.poses[endpoint]!.y) < 9)));
    if (this.manualGroup?.movable) {
      this.failedManualRoot = this.manualGroup.read(this.poses);
      if (this.layoutStates) {
        this.layoutStates[1] = 0;
        this.layoutStates.set(this.poses.flatMap(pose => [pose.x, pose.y, pose.rotation / 90]), 2);
      }
    }
    this.reheatUntil = this.statistics.evaluations + 500;
    this.current = this.evaluate(); this.bestEvaluation = this.current; this.best = this.snapshot();
    // AI-CORRECTION 2026-11-05：布线反馈改变评分函数后同步已发布评分，保证下一切片的初始评分等于本切片最终评分。
    this.statistics.layoutBestCost = this.bestEvaluation.cost;
  }

  /** 只产生一个待评价提案；接受、回退及计数仍由 advance 的共同路径负责。 */
  private proposeRepair(issue: PlannerLayoutIssue): boolean {
    if (issue.kind === "boundary-access") {
      const attempt = this.manualGroup?.movable && this.manualGroup.indices.some(index => this.boundary.has(index)) ? this.snapshot() : undefined;
      if (attempt) this.proposeManualGroup(0.5);
      try {
        this.restore(this.boundary.arrange(Math.floor(this.random() * 4), { poses: this.poses, movable: new Set(this.independentlyMovable) }));
        return true;
      } catch (error) {
        if (attempt) this.restore(attempt);
        if (!(error instanceof PlannerCandidateError)) throw error;
        return false;
      }
    }
    const indices = issue.entityIds.map(id => this.network.nodes.findIndex(node => node.entity.id === id)).filter(index => index >= 0);
    const movable = indices.filter(index => this.movable.includes(index));
    if (!movable.length) return false;
    const index = movable[Math.floor(this.random() * movable.length)]!, pose = this.poses[index]!, size = this.dimensions(index);
    let dx = 0, dy = 0;
    if (["minimum-coordinate", "body-boundary", "port-minimum-coordinate", "port-boundary"].includes(issue.kind)) {
      const minX = 0;
      const minY = 0;
      let left = pose.x - minX, top = pose.y - minY;
      let right = pose.x + size.width - this.statistics.outline.width, bottom = pose.y + size.height - this.statistics.outline.height;
      for (const edge of this.edges) {
        const key = edge.source === index ? edge.sourceKey : edge.target === index ? edge.targetKey : undefined;
        if (key === undefined) continue;
        const point = this.port(index, key).outside;
        left = Math.min(left, point.x - Math.max(0, minX - 1)); top = Math.min(top, point.y - Math.max(0, minY - 1));
        right = Math.max(right, point.x + 1 - this.statistics.outline.width); bottom = Math.max(bottom, point.y + 1 - this.statistics.outline.height);
      }
      dx = left < 0 ? -left : right > 0 ? -right : 0;
      dy = top < 0 ? -top : bottom > 0 ? -bottom : 0;
    } else if (issue.kind === "environment-coverage") {
      const pair = this.environmentPairs.find(pair => indices.includes(pair.device) && indices.includes(pair.environment));
      if (!pair) return false;
      const environment = this.network.nodes[pair.environment]!, environmentPose = this.poses[pair.environment]!;
      const range = resolveGasDiffusionRangeGridRect({ entity: { ...environment.entity, position: environmentPose, rotation: environmentPose.rotation },
        definition: environment.definition, rangeId: environment.recipe!.environmentOutput!.rangeId })!;
      const device = this.poses[pair.device]!, dimensions = this.dimensions(pair.device);
      dx = Math.max(0, range.x - device.x) - Math.max(0, device.x + dimensions.width - range.x - range.width);
      dy = Math.max(0, range.y - device.y) - Math.max(0, device.y + dimensions.height - range.y - range.height);
      if (index === pair.environment) { dx = -dx; dy = -dy; }
    } else if (issue.kind === "power-coverage") {
      const [device, provider] = indices;
      if (device === undefined || provider === undefined) return false;
      const node = this.network.nodes[provider]!, supply = this.poses[provider]!;
      const range = resolvePowerRangeGridRect({ entity: { ...node.entity, position: supply, rotation: supply.rotation }, definition: node.definition });
      if (!range) return false;
      const position = this.poses[device]!, dimensions = this.dimensions(device);
      dx = Math.max(0, range.x - position.x - dimensions.width + 1) - Math.max(0, position.x - range.x - range.width + 1);
      dy = Math.max(0, range.y - position.y - dimensions.height + 1) - Math.max(0, position.y - range.y - range.height + 1);
      if (index === provider) { dx = -dx; dy = -dy; }
    } else if (issue.kind === "body-overlap") {
      const other = indices.find(other => other !== index);
      if (other === undefined) return false;
      const position = this.poses[other]!, dimensions = this.dimensions(other);
      if (!areGridRectsIntersecting({ ...pose, ...size }, { ...position, ...dimensions })) return false;
      const shifts = [{ x: position.x - pose.x - size.width, y: 0 }, { x: position.x + dimensions.width - pose.x, y: 0 },
        { x: 0, y: position.y - pose.y - size.height }, { x: 0, y: position.y + dimensions.height - pose.y }];
      shifts.sort((a, b) => Math.abs(a.x) + Math.abs(a.y) - Math.abs(b.x) - Math.abs(b.y));
      ({ x: dx, y: dy } = shifts[0]!);
    } else return false;
    if (dx !== 0 && dy !== 0) { if (this.random() < 0.5) dx = 0; else dy = 0; }
    if (this.manualGroup?.has(index)) {
      const root = this.manualGroup.read(this.poses);
      const next = this.manualGroup.project({ ...root, x: root.x + Math.round(dx), y: root.y + Math.round(dy) });
      if (!next || (root.x === next.x && root.y === next.y)) return false;
      this.manualGroup.apply(this.poses, next);
      return true;
    }
    pose.x += dx; pose.y += dy;
    return dx !== 0 || dy !== 0;
  }

  private proposeManualGroup(progress: number): void {
    const group = this.manualGroup!, root = group.read(this.poses), mode = this.random();
    const rotation = mode < 0.35 ? group.rotations[Math.floor(this.random() * group.rotations.length)]! : root.rotation;
    const domain = group.domain(rotation)!;
    if (mode < 0.2) {
      group.apply(this.poses, { rotation, x: domain.minX + Math.floor(this.random() * (domain.maxX - domain.minX + 1)),
        y: domain.minY + Math.floor(this.random() * (domain.maxY - domain.minY + 1)) });
      return;
    }
    const step = this.random() < progress ? 1 : 3;
    const delta = this.random() < 0.5 ? -step : step;
    const axis = this.random() < 0.5 ? "x" : "y";
    group.apply(this.poses, group.project({ ...root, rotation, [axis]: root[axis] + delta })!);
  }

  private propose(index: number, progress: number): void {
    if (this.manualGroup?.has(index)) {
      this.proposeManualGroup(progress);
      return;
    }
    // AI-REMOVED 2026-10-10:
    // Reason: 整组提案应复用已有边界算子，不额外打断所有设备的局部提案。
    // Trigger: 全局修复改变可行产线续搜轨迹，12500 次内未能完成布线。
    // Evidence: continuation-failure.json；共享边界算子对照在 5048 次内通过缩边验收。
    // Replacement: 下方取消策略限制的边界整组提案；Risk: baseline 轨迹变化；Human Review: Required。
    // Original code:
    // // 面约束是共同布局规则；默认产线与 baseline 回退也需要整组迁移来修复暂态。
    // // 保留单体渐进修复机会，整组提案仍走 advance 的共同评分、接受和预算计数。
    // const boundaryViolations = this.boundary.resolve(this.poses).violations;
    // if (boundaryViolations && this.random() < 0.35 && this.proposeRepair({ kind: "boundary-access", amount: boundaryViolations,
    //   entityIds: this.boundary.entries.map(entry => this.network.nodes[entry.index]!.entity.id) })) return;
    // 订正 2026-10-10：两种策略共用修复算子；baseline 缺少 compact 的成组探索，
    // 因而只在面约束违规时采用既有约束修复概率，合法布局继续单体精修。
    if (this.statistics.strategy === "baseline" && this.boundary.resolve(this.poses).violations
      && this.random() < 0.35 && this.proposeRepair({ kind: "boundary-access", amount: 1,
        entityIds: this.boundary.entries.map(entry => this.network.nodes[entry.index]!.entity.id) })) return;
    const pose = this.poses[index]!, mode = this.random();
    const origin = { ...pose };
    if (this.boundary.has(index)) {
      // 连续直线入口以整排平移、同类换位或整组换边探索，保留所有口位排列而避免单体断开。
      const warehouse = this.boundary.entries.filter(entry => entry.kind === "warehouse");
      if (this.network.request.options.warehouseBus === "straight"
        && (this.network.request.options.warehousePortPlacement ?? "any") !== "any"
        && warehouse.some(entry => entry.index === index) && warehouse.every(entry => this.independentlyMovable.includes(entry.index))) {
        if (this.boundary.resolve(this.poses).violations || mode < 0.15) {
          if (this.proposeRepair({ kind: "boundary-access", amount: 1,
            entityIds: warehouse.map(entry => this.network.nodes[entry.index]!.entity.id) })) return;
        } else if (mode < 0.6) {
          const peers = warehouse.filter(entry => this.network.nodes[entry.index]!.definition.id === this.network.nodes[index]!.definition.id);
          const other = peers[Math.floor(this.random() * peers.length)]!.index;
          const next = { ...this.poses[other]! };
          Object.assign(this.poses[other]!, pose); Object.assign(pose, next);
          return;
        } else {
          const entry = warehouse.find(entry => entry.index === index)!;
          const edge = entry.geometry[pose.rotation / 90]!.edge;
          const axis = edge === "NORTH" || edge === "SOUTH" ? "x" : "y";
          const side = axis === "x" ? "width" : "height";
          const first = Math.min(...warehouse.map(entry => this.poses[entry.index]![axis]));
          const last = Math.max(...warehouse.map(entry => this.poses[entry.index]![axis] + this.dimensions(entry.index)[side]));
          const shift = Math.max(-first, Math.min(this.statistics.outline[side] - last,
            (this.random() < 0.5 ? -1 : 1) * (this.random() < progress ? 1 : 3)));
          for (const entry of warehouse) this.poses[entry.index]![axis] += shift;
          return;
        }
      }
      // 默认搜索与 baseline 回退共用整组迁移，完整评分、接受和计费仍由 advance 处理。
      // 2026-10-15：连续口已断开时增加共同修复机会；合法布局仍保留原有整组探索频率。
      if (this.statistics.strategy === "compact" && mode < ((this.network.request.options.warehousePortPlacement ?? "any") !== "any"
        && this.boundary.resolve(this.poses).violations ? 0.35 : 0.08) && this.proposeRepair({
        kind: "boundary-access", amount: 1, entityIds: this.boundary.entries.map(entry => this.network.nodes[entry.index]!.entity.id),
      })) return;
      if (mode < 0.35) {
        const choices = this.boundary.proposals(index);
        const next = choices[Math.floor(this.random() * choices.length)];
        if (next) Object.assign(pose, next);
      } else {
        const step = this.random() < progress ? 1 : 3;
        pose.x += this.random() < 0.5 ? step : -step;
        pose.y += this.random() < 0.5 ? step : -step;
        this.boundary.snap(index, pose);
      }
      return;
    }
    if (this.statistics.strategy === "compact" && this.random() < 0.18) {
      // 每次重新从连接邻域取组，允许拆分与重新组合，不把初始聚类变成永久宏块。
      const group = [index];
      const limit = 2 + Math.floor(this.random() * 4);
      for (let cursor = 0; cursor < group.length && group.length < limit; cursor++) {
        for (const neighbor of this.neighbors[group[cursor]!]!) {
          if (!group.includes(neighbor) && this.independentlyMovable.includes(neighbor)
            && (!this.boundary.has(neighbor) || (this.network.request.options.warehousePortPlacement ?? "any") === "any")
            && this.random() < 0.65) group.push(neighbor);
          if (group.length >= limit) break;
        }
      }
      const left = Math.min(...group.map(member => this.poses[member]!.x));
      const top = Math.min(...group.map(member => this.poses[member]!.y));
      const bottom = Math.max(...group.map(member => this.poses[member]!.y + this.dimensions(member).height));
      const rotate = this.random() < 0.3;
      const dx = this.random() < 0.5 ? (this.random() < 0.65 ? -1 : 1) : 0;
      const dy = dx ? 0 : (this.random() < 0.65 ? -1 : 1);
      for (const member of group) {
        const current = this.poses[member]!, oldX = current.x, oldY = current.y, height = this.dimensions(member).height;
        current.x = rotate ? left + bottom - oldY - height : oldX + dx;
        current.y = rotate ? top + oldX - left : oldY + dy;
        if (rotate) current.rotation = ((current.rotation + 90) % 360) as GridRotation;
      }
      return;
    }
    if (this.statistics.strategy === "compact" && this.random() < 0.06) {
      // 存取线的几何槽位固定，同尺寸取货口可交换槽位，供料配对随布局变化。
      // AI-CORRECTION 2026-10-05：槽位改为四边约束下可移动，交换位置时同时交换朝向。
      const docks = this.boundary.entries.map(entry => entry.index).filter(member => this.independentlyMovable.includes(member)
        && this.network.nodes[member]!.definition.id === "unloader_1");
      if (docks.length > 1) {
        const a = docks[Math.floor(this.random() * docks.length)]!, b = docks[Math.floor(this.random() * docks.length)]!;
        [this.poses[a]!.x, this.poses[b]!.x] = [this.poses[b]!.x, this.poses[a]!.x];
        [this.poses[a]!.y, this.poses[b]!.y] = [this.poses[b]!.y, this.poses[a]!.y];
        [this.poses[a]!.rotation, this.poses[b]!.rotation] = [this.poses[b]!.rotation, this.poses[a]!.rotation];
        return;
      }
    }
    // AI-REMOVED 2026-09-16:
    // Reason: 供电桩改为布线后从合法空位生成，不再参与退火。
    // Trigger: 初排桩数与位置锁死布局并阻挡物流。
    // Evidence: 1789569174504-774676 与 1789569625663-777721。
    // Replacement: support.placePower，由 candidate.ts 在完整布线后调用。
    // Risk: 无合法桩位时拒绝候选。Human Review: Required。
    // Original code:
    // if (this.network.nodes[index]!.definition.powerRange !== undefined) {
    // const ranges = this.network.nodes.flatMap((node, i) => node.definition.powerRange === undefined ? [] : [resolvePowerRangeGridRect({
    // entity: { ...node.entity, position: this.poses[i]!, rotation: this.poses[i]!.rotation }, definition: node.definition })!]);
    // const consumers = this.network.nodes.flatMap((node, i) => node.definition.requiresPower ? [i] : []);
    // const uncovered = consumers.filter(i => !ranges.some(range => areGridRectsIntersecting(range, { ...this.poses[i]!, ...this.dimensions(i) })));
    // const targets = uncovered.length ? uncovered : consumers;
    // if (!targets.length) return;
    // const target = targets[Math.floor(this.random() * targets.length)]!;
    // const rect = this.dimensions(target), center = this.poses[target]!;
    // pose.x = Math.round(center.x + rect.width / 2 - 1) + Math.floor(this.random() * 9) - 4;
    // pose.y = Math.round(center.y + rect.height / 2 - 1) + Math.floor(this.random() * 9) - 4;
    // return;
    // }
    if (this.random() < this.profile.compactionProbability) {
      if (this.random() < 0.65) {
        // 对 3–6 个相邻实体重新组合次序，越过单设备平移无法穿越的密集局部。
        // 订正 2026-09-17：constraint-repair 实验优先选择违例相关实体，实验分组不保证两两相邻。
        const distance = (other: number) => Math.abs(this.poses[other]!.x - pose.x) + Math.abs(this.poses[other]!.y - pose.y)
          - (this.neighbors[index]!.includes(other) ? 4 : 0) - (this.repairFocus.includes(other) ? 100 : 0);
        const group = [...this.independentlyMovable].sort((a, b) => distance(a) - distance(b)).slice(0, 3 + Math.floor(this.random() * 4));
        const positive = group.map((_, local) => local).sort((a, b) => this.poses[group[a]!]!.y - this.poses[group[b]!]!.y
          || this.poses[group[a]!]!.x - this.poses[group[b]!]!.x);
        const negative = group.map((_, local) => local).sort((a, b) => this.poses[group[a]!]!.x - this.poses[group[b]!]!.x
          || this.poses[group[b]!]!.y - this.poses[group[a]!]!.y);
        const order = this.random() < .5 ? positive : negative;
        const a = Math.floor(this.random() * order.length), b = Math.floor(this.random() * order.length);
        [order[a], order[b]] = [order[b]!, order[a]!];
        const x = Math.min(...group.map(member => this.poses[member]!.x));
        const y = Math.min(...group.map(member => this.poses[member]!.y));
        const packed = compactSequencePair(group.map(member => this.dimensions(member)), positive, negative, this.profile.initialClearance);
        group.forEach((member, local) => { this.poses[member]!.x = x + packed[local]!.x; this.poses[member]!.y = y + packed[local]!.y; });
        return;
      }
      // 局部压紧：整组按当前相对次序沿一轴平移，保留固定存取线。
      // AI-CORRECTION 2026-10-05：存取线已移至盒外，压紧后统一重新锚定边界口位。
      const horizontal = this.random() < 0.5;
      const axis = horizontal ? "x" : "y";
      const dimension = horizontal ? "width" : "height";
      const cross = horizontal ? "y" : "x";
      const crossDimension = horizontal ? "height" : "width";
      const ordered = [...this.independentlyMovable].sort((a, b) => this.poses[a]![axis] - this.poses[b]![axis]);
      const settled: number[] = [];
      for (const current of ordered) {
        const position = this.poses[current]!, size = this.dimensions(current);
        let lower = 0;
        for (const other of settled) {
          const previous = this.poses[other]!, previousSize = this.dimensions(other);
          if (position[cross] < previous[cross] + previousSize[crossDimension] && previous[cross] < position[cross] + size[crossDimension]) {
            lower = Math.max(lower, previous[axis] + previousSize[dimension] + this.profile.initialClearance);
          }
        }
        position[axis] = Math.min(position[axis], lower);
        settled.push(current);
      }
      return;
    }
    if (mode < 0.16) pose.rotation = ROTATIONS[Math.floor(this.random() * 4)]!;
    else if (mode < 0.26) {
      const other = this.independentlyMovable[Math.floor(this.random() * this.independentlyMovable.length)]!;
      if (other === index) return;
      const second = this.poses[other]!;
      [pose.x, second.x] = [second.x, pose.x]; [pose.y, second.y] = [second.y, pose.y];
    } else if (mode < 0.26 + this.profile.portAlignmentProbability && this.neighbors[index]!.length) {
      const edges = this.edges.filter(edge => edge.source === index || edge.target === index);
      const edge = edges[Math.floor(this.random() * edges.length)]!;
      const upstream = edge.source === index;
      const other = this.port(upstream ? edge.target : edge.source, upstream ? edge.targetKey : edge.sourceKey);
      const ownKey = upstream ? edge.sourceKey : edge.targetKey;
      const rotation = ROTATIONS.find(rotation => this.geometry[index]![rotation / 90]!.ports.get(ownKey)!.edge === opposite(other.edge))!;
      const local = this.geometry[index]![rotation / 90]!.ports.get(ownKey)!;
      const canTouch = this.registry.queries.isGeneralLogisticsDevice(this.network.nodes[edge.source]!.definition.id)
        || this.registry.queries.isGeneralLogisticsDevice(this.network.nodes[edge.target]!.definition.id);
      const gap = Math.max(edge.minimumCells, canTouch ? 0 : 1) + Math.floor(this.random() * 3);
      pose.rotation = rotation;
      pose.x = other.outside.x + (other.outside.x - other.cell.x) * gap - local.cell.x;
      pose.y = other.outside.y + (other.outside.y - other.cell.y) * gap - local.cell.y;
    } else if (mode < 0.7 && this.neighbors[index]!.length) {
      const neighbor = this.poses[this.neighbors[index]![Math.floor(this.random() * this.neighbors[index]!.length)]!]!;
      pose.x = neighbor.x + Math.floor(this.random() * 15) - 7;
      pose.y = neighbor.y + Math.floor(this.random() * 15) - 7;
    } else if (mode < 0.78) {
      pose.x = Math.floor(this.random() * this.statistics.outline.width);
      pose.y = Math.floor(this.random() * this.statistics.outline.height);
    } else {
      const step = this.random() < progress ? 1 : 3;
      if (this.random() < 0.5) pose.x += this.random() < 0.5 ? step : -step;
      else pose.y += this.random() < 0.5 ? step : -step;
    }
    // 环境与受覆盖设备作为局部刚性组平移，避免覆盖约束把二者锁死。
    if (mode >= 0.26) for (const pair of this.environmentPairs) {
      if (pair.environment === index && this.independentlyMovable.includes(pair.device)) {
        const device = this.poses[pair.device]!;
        device.x += pose.x - origin.x; device.y += pose.y - origin.y;
      }
    }
  }

  private evaluate(issues?: PlannerLayoutIssue[]): Evaluation {
    // 仅 applyBest 检查点收集；复用原评分条件，逐提案不分配诊断数组。
    // 订正 2026-09-17：constraint-repair 实验每 64 提案刷新当前违例，共用原评分，不额外生成候选。
    const record = issues ? (kind: PlannerLayoutIssue["kind"], amount: number, indices: number[], position?: { x: number; y: number }) => {
      if (amount > 0) issues.push({ kind, amount, entityIds: indices.map(index => this.network.nodes[index]!.entity.id),
        position: position ? { x: position.x, y: position.y } : undefined });
    } : undefined;
    // 同组、同物料、同运量的端口可互换；每次从原始分配求解，避免历史顺序影响快照。
    this.edges.forEach((edge, index) => { edge.targetKey = this.originalTargetKeys[index]!; edge.sourceKey = this.originalSourceKeys[index]!; });
    for (const group of this.parallelLanes) {
      let changed = true;
      while (changed) {
        changed = false;
        for (let i = 0; i < group.length; i++) for (let j = 0; j < i; j++) {
          const a = this.edges[group[i]!]!, b = this.edges[group[j]!]!;
          const sa = this.port(a.source, a.sourceKey), sb = this.port(b.source, b.sourceKey);
          const ta = this.port(a.target, a.targetKey), tb = this.port(b.target, b.targetKey);
          const distance = (s: PlannerPort, t: PlannerPort) => Math.abs(s.outside.x - t.outside.x) + Math.abs(s.outside.y - t.outside.y);
          if (distance(sa, tb) + distance(sb, ta) < distance(sa, ta) + distance(sb, tb)) {
            [a.targetKey, b.targetKey] = [b.targetKey, a.targetKey]; changed = true;
          }
        }
      }
    }
    const access = this.boundary.resolve(this.poses);
    let violations = access.violations;
    if (violations) record?.("boundary-access", violations, this.boundary.entries.map(entry => entry.index));
    const rects = this.evaluationRects;
    for (let index = 0; index < this.poses.length; index++) {
      const pose = this.poses[index]!, geometry = this.dimensions(index);
      const rect = rects[index] ??= { x: 0, y: 0, width: 0, height: 0, blockedKinds: this.blockedKinds[index]! };
      rect.x = pose.x; rect.y = pose.y; rect.width = geometry.width; rect.height = geometry.height;
    }
    const obstacles = rects;
    // 一次建立格子占用，供端口检查与拥塞估计复用，避免每个格子重复扫描所有建筑。
// AI-REMOVED 2026-10-14:
// Reason: 逐提案仅求四个极值却构造四份临时数组。
// Trigger: 高并发内存优化，保持搜索与评分语义。
// Evidence: Windows 原任务两路分配采样约 71% 来自 compact-layout.ts。
// Replacement: 同位置单次遍历求包围范围
// Risk: 缓冲复用必须保持枚举顺序、状态隔离和负坐标编码；轨迹回归覆盖。
// Human Review: Required
// Original code:
//     const gridLeft = Math.min(0, ...obstacles.map(rect => rect.x)), gridTop = Math.min(0, ...obstacles.map(rect => rect.y));
//     const gridWidth = Math.max(...obstacles.map(rect => rect.x + rect.width)) - gridLeft;
//     const gridHeight = Math.max(...obstacles.map(rect => rect.y + rect.height)) - gridTop;
    let gridLeft = 0, gridTop = 0, gridRight = -Infinity, gridBottom = -Infinity;
    for (const rect of obstacles) {
      gridLeft = Math.min(gridLeft, rect.x); gridTop = Math.min(gridTop, rect.y);
      gridRight = Math.max(gridRight, rect.x + rect.width); gridBottom = Math.max(gridBottom, rect.y + rect.height);
    }
    const gridWidth = gridRight - gridLeft, gridHeight = gridBottom - gridTop;
    if (this.occupancy.length < gridWidth * gridHeight) this.occupancy = new Uint8Array(gridWidth * gridHeight);
    const occupied = this.occupancy; occupied.fill(0, 0, gridWidth * gridHeight);
    for (const rect of obstacles) for (let y = rect.y; y < rect.y + rect.height; y++) {
      const start = (y - gridTop) * gridWidth + rect.x - gridLeft;
      for (let x = start; x < start + rect.width; x++) occupied[x] = occupied[x]! | rect.blockedKinds;
    }
    const isOccupied = (x: number, y: number, kind: LogisticsKind) => x >= gridLeft && x < gridLeft + gridWidth
      && y >= gridTop && y < gridTop + gridHeight && (occupied[(y - gridTop) * gridWidth + x - gridLeft]! & (kind === "belt" ? 1 : 2)) !== 0;
    // 分/汇流端口来自同一库存组，可交换出口/入口和未启用口；每次确定性枚举至多 3! 种分配。
    // 订正 2026-09-30：compact 还处理普通设备的等价端口组，最多六个候选口；保持同组库存与物品接受规则。
    for (let pass = 0; pass < 2; pass++) for (const junction of this.junctionPorts) {
      // 同一评分内每个“边×端口”的代价不变；排列回溯只读取小矩阵。
      let workspace = this.assignmentCosts.get(junction);
      if (!workspace) { workspace = { costs: new Array<number>(junction.edges.length * junction.keys.length).fill(0), chosen: new Int32Array(junction.edges.length), next: new Int32Array(junction.edges.length + 1), prefixCosts: new Array<number>(junction.edges.length + 1).fill(0), bestKeys: [], bestCost: Infinity }; this.assignmentCosts.set(junction, workspace); }
// AI-REMOVED 2026-10-14:
// Reason: 排列前缀改用固定索引缓冲，取消 push/pop 及每次评分的递归闭包。
// Trigger: 高并发内存优化，保持搜索与评分语义。
// Evidence: Windows 原任务两路分配采样约 71% 来自 compact-layout.ts。
// Replacement: assignPlannerPorts 与 PortAssignmentWorkspace
// Risk: 缓冲复用必须保持枚举顺序、状态隔离和负坐标编码；轨迹回归覆盖。
// Human Review: Required
// Original code:
//       const { costs, chosen, bestKeys } = workspace; chosen.length = 0; bestKeys.length = 0;
      const { costs, bestKeys } = workspace; bestKeys.length = 0; workspace.bestCost = Infinity;
      for (let offset = 0; offset < junction.edges.length; offset++) {
        const edge = this.edges[junction.edges[offset]!]!;
        const other = this.port(junction.source ? edge.target : edge.source, junction.source ? edge.targetKey : edge.sourceKey);
        for (let index = 0; index < junction.keys.length; index++) {
          const own = this.port(junction.node, junction.keys[index]!);
          // 2026-11-14：端口重配与下方正式几何评分共用直连条件；两个普通设备之间仍须留物流格。
          const direct = edge.minimumCells === 0 && own.outside.x === other.cell.x && own.outside.y === other.cell.y
            && other.outside.x === own.cell.x && other.outside.y === own.cell.y
            && (this.logistics[edge.source]! || this.logistics[edge.target]!);
          // 2026-11-30：非直连的两端都需要出入口空间，重配一端可能使对端失去原先合法的贴面直连。
          // 2026-12-02：分别计算两个受阻端，让逐端重配能先解除一侧阻塞。
          // AI-CORRECTION 2026-12-02：出端重配先解除源端阻塞；源端仍受阻时，入端不为仍不可通的线路额外换口。
          const blockedEndpoints = direct ? 0 : Number(isOccupied(own.outside.x, own.outside.y, own.kind))
            + Number(isOccupied(other.outside.x, other.outside.y, other.kind));
          const blocked = junction.source ? blockedEndpoints : Number(blockedEndpoints > 0);
          const length = Math.abs(own.outside.x - other.outside.x) + Math.abs(own.outside.y - other.outside.y);
          costs[offset * junction.keys.length + index] = blocked * 1000 + Math.max(length, edge.minimumCells - 1)
            + Math.max(0, edge.minimumCells - length - 1) * 50
            + (this.portPenalties.get(junction.edges[offset]! * 2 + Number(junction.source))?.get(junction.keys[index]!) ?? 0);
        }
      }
// AI-REMOVED 2026-10-14:
// Reason: 端口排列递归闭包与动态前缀产生大量分配，改为显式工作区。
// Trigger: 高并发内存优化，保持搜索与评分语义。
// Evidence: Windows 原任务两路分配采样约 71% 来自 compact-layout.ts。
// Replacement: 文件内 assignPlannerPorts；保持候选顺序、剪枝和平局选择
// Risk: 缓冲复用必须保持枚举顺序、状态隔离和负坐标编码；轨迹回归覆盖。
// Human Review: Required
// Original code:
//       let bestCost = Infinity;
//       const assign = (offset: number, cost: number): void => {
//         if (cost >= bestCost) return;
//         if (offset === junction.edges.length) {
//           bestCost = cost;
//           for (let i = 0; i < chosen.length; i++) bestKeys[i] = chosen[i]!;
//           return;
//         }
//         for (let index = 0; index < junction.keys.length; index++) {
//           const key = junction.keys[index]!;
//           if (chosen.includes(key)) continue;
//           // AI-REMOVED 2026-10-13:
//           // Reason: 排列树每条路径重复构造相同端口和代价。
//           // Trigger: 1GiB 内存目标；Evidence: 单 Worker 分配采样中 assign 占数十 GB。
//           // Replacement: 上方每次评分的代价矩阵；Risk: 必须保留枚举顺序及平局规则。
//           // Human Review: Required
//           // Original code:
//           // const edge = this.edges[junction.edges[offset]!]!;
//           // const own = this.port(junction.node, key);
//           // const other = this.port(junction.source ? edge.target : edge.source, junction.source ? edge.targetKey : edge.sourceKey);
//           // const direct = edge.minimumCells === 0 && own.outside.x === other.cell.x && own.outside.y === other.cell.y
//           //   && other.outside.x === own.cell.x && other.outside.y === own.cell.y;
//           // const blocked = !direct && rects.some((rect, index) => (this.blockedKinds[index]! & (own.kind === "belt" ? 1 : 2)) !== 0 && contains(rect, own.outside));
//           // const length = Math.abs(own.outside.x - other.outside.x) + Math.abs(own.outside.y - other.outside.y);
//           // const penalty = (blocked ? 1000 : 0) + Math.max(length, edge.minimumCells - 1)
//           //   + Math.max(0, edge.minimumCells - length - 1) * 50;
//           const penalty = costs[offset * junction.keys.length + index]!;
//           chosen.push(key); assign(offset + 1, cost + penalty); chosen.pop();
//         }
//       };
//       assign(0, 0);
      assignPlannerPorts(workspace, junction.keys, junction.edges.length);
      for (let offset = 0; offset < junction.edges.length; offset++) {
        const edge = this.edges[junction.edges[offset]!]!;
        if (junction.source) edge.sourceKey = bestKeys[offset]!;
        else edge.targetKey = bestKeys[offset]!;
      }
    }
    const minX = 0;
    const minY = 0;
    const { width, height } = this.statistics.outline;
    let overflow = 0, maxX = 0, maxY = 0;
    for (let i = 0; i < rects.length; i++) {
      const rect = rects[i]!;
      overflow += Math.max(0, minX - rect.x) * rect.height + Math.max(0, minY - rect.y) * rect.width;
      // AI-CORRECTION 2026-10-26：负向越界已计入 boundary，诊断同步归入 body-boundary，避免与 geometry 分项对账不一致。
      record?.("body-boundary", Math.max(0, minX - rect.x) * rect.height + Math.max(0, minY - rect.y) * rect.width, [i], rect);
      for (let j = 0; j < i; j++) {
        const other = rects[j]!;
        if (this.overlaps[i * this.poses.length + j]) continue;
        violations += Math.max(0, Math.min(rect.x + rect.width, other.x + other.width) - Math.max(rect.x, other.x))
          * Math.max(0, Math.min(rect.y + rect.height, other.y + other.height) - Math.max(rect.y, other.y));
        record?.("body-overlap", Math.max(0, Math.min(rect.x + rect.width, other.x + other.width) - Math.max(rect.x, other.x))
          * Math.max(0, Math.min(rect.y + rect.height, other.y + other.height) - Math.max(rect.y, other.y)), [i, j], rect);
      }
      maxX = Math.max(maxX, rect.x + rect.width); maxY = Math.max(maxY, rect.y + rect.height);
      overflow += Math.max(0, rect.x + rect.width - width) * rect.height + Math.max(0, rect.y + rect.height - height) * rect.width;
      record?.("body-boundary", Math.max(0, rect.x + rect.width - width) * rect.height + Math.max(0, rect.y + rect.height - height) * rect.width, [i], rect);
      const behavior = this.network.nodes[i]!.definition.placementBehaviors.find(entry => entry.type === "no-near-same-entity");
      if (behavior?.type === "no-near-same-entity") for (let j = 0; j < i; j++) {
        if (this.network.nodes[j]!.definition.id !== this.network.nodes[i]!.definition.id) continue;
        if (areGridRectsIntersecting({ x: rect.x - behavior.range, y: rect.y - behavior.range,
          width: rect.width + behavior.range * 2, height: rect.height + behavior.range * 2 }, rects[j]!)) violations += 10;
        if (record && areGridRectsIntersecting({ x: rect.x - behavior.range, y: rect.y - behavior.range,
          width: rect.width + behavior.range * 2, height: rect.height + behavior.range * 2 }, rects[j]!)) record("same-device-distance", 10, [i, j], rect);
      }
    }
    // AI-REMOVED 2026-10-03:
    // Reason: 环境覆盖不能固定绑定初排时的一台散布机。
    // Trigger: 用户要求移动、共用与裁撤环境设施。
    // Evidence: 原 environmentPairs 仅校验初始化选中的设施，忽略其他同种气体覆盖。
    // Replacement: 下方每次评估选择当前可覆盖或最近的同类环境。
    // Risk: 每次覆盖检查增加同类设施扫描；Human Review: Required。
    // Original code:
    //     for (const pair of this.environmentPairs) {
    //       const environment = this.network.nodes[pair.environment]!;
    //       const pose = this.poses[pair.environment]!;
    //       const range = resolveGasDiffusionRangeGridRect({ entity: { ...environment.entity, position: pose, rotation: pose.rotation },
    //         definition: environment.definition, gasDiffusionRange: environment.recipe!.gasDiffusionOutput!.range })!;
    //       const device = rects[pair.device]!;
    //       violations += Math.max(0, range.x - device.x) + Math.max(0, range.y - device.y)
    //         + Math.max(0, device.x + device.width - range.x - range.width) + Math.max(0, device.y + device.height - range.y - range.height);
    //       record?.("environment-coverage", Math.max(0, range.x - device.x) + Math.max(0, range.y - device.y)
    //         + Math.max(0, device.x + device.width - range.x - range.width) + Math.max(0, device.y + device.height - range.y - range.height), [pair.device, pair.environment], device);
    //     }
    for (const pair of this.environmentPairs) {
      const requiredGas = this.network.nodes[pair.device]!.recipe!.requiredEnvironmentAnyOf?.[0];
      const device = rects[pair.device]!;
      let closest = pair.environment, distance = Infinity;
      for (let index = 0; index < this.network.nodes.length; index++) {
        const environment = this.network.nodes[index]!;
        const gas = environment.recipe?.environmentOutput;
        if (!gas || gas.itemId !== requiredGas) continue;
        const pose = this.poses[index]!;
        const range = resolveGasDiffusionRangeGridRect({ entity: { ...environment.entity, position: pose, rotation: pose.rotation },
          definition: environment.definition, rangeId: gas.rangeId })!;
        const gap = Math.max(0, range.x - device.x) + Math.max(0, range.y - device.y)
          + Math.max(0, device.x + device.width - range.x - range.width) + Math.max(0, device.y + device.height - range.y - range.height);
        if (gap < distance) { closest = index; distance = gap; }
        if (gap === 0) break;
      }
      pair.environment = closest;
      violations += distance;
      record?.("environment-coverage", distance, [pair.device, closest], device);
    }
    // 成品箱清空夹具不计交付面积，但验证时占据的格子必须在布局阶段预留。
    // AI-CORRECTION 2026-10-11：该排空预留规则已删除，自动提交不占用出口外空间。
    // AI-REMOVED 2026-10-10:
    // Reason: 排空传送带与收货实体不能一律阻挡管道。
    // Trigger: 已验证原图被误判断连。Evidence: 原图管道经过排空传送带格。
    // Replacement: fixtures.ts 的真实实体与分物流类型占用。
    // Risk: 排空夹具仍必须阻挡不允许重叠的设备；Human Review: Required。
    //     const fixtureRects = this.network.nodes.flatMap((node, index) => {
    //       if (node.definition.id !== "storager_1" || (node.purpose !== "product" && node.purpose !== "byproduct")) return [];
    //       // AI-REMOVED 2026-09-30:
    //       // Reason: 多线合箱需要预留多路排空。Trigger: 60/min 单箱。
    //       // Evidence: 首个出口只有 30/min。Replacement: stashDrainKeys 与验收共用选口。
    //       // Risk: Low；增加预留格。Human Review: Required。
    //       // Original code:
    //       // const relative = [...this.dimensions(index).ports.values()].find(port => port.direction === "output")!;
    //       // const port = this.port(index, portKey(relative));
    //       const cells = this.stashDrainKeys[index]!.flatMap(key => {
    //         const port = this.port(index, key);
    //         return [port.outside, { x: port.outside.x * 2 - port.cell.x, y: port.outside.y * 2 - port.cell.y }];
    //       });
    //       for (const cell of cells) if (rects.some(rect => contains(rect, cell))) violations++;
    //       if (record) for (const cell of cells) {
    //         const blockers = rects.flatMap((rect, i) => contains(rect, cell) ? [i] : []);
    //         if (blockers.length) record("fixture-blocked", 1, [index, ...blockers], cell);
    //       }
    //       return cells.map(cell => ({ ...cell, width: 1, height: 1 }));
    //     });
    //     const obstacles = [...rects.map((rect, index) => ({ ...rect, blockedKinds: this.blockedKinds[index]! })), ...fixtureRects.map(rect => ({ ...rect, blockedKinds: 3 }))];
    // AI-REMOVED 2026-10-11:
    // Reason: 协议储存箱通电后周期提交，无需物理排空出口。
    // Trigger: 用户要求允许中心放置且全部出口堵死。
    // Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
    // Replacement:     const obstacles = rects.map((rect, index) => ({ ...rect, blockedKinds: this.blockedKinds[index]! }));
    // Risk: 旧任务必须重新验收；Human Review: Required。
    // Original code:
    // const fixtureEntities = this.network.nodes.map((other, at) => ({ ...other.entity, position: { x: this.poses[at]!.x, y: this.poses[at]!.y }, rotation: this.poses[at]!.rotation }));
    // const placedFixtures: Array<{ entity: typeof fixtureEntities[number]; owner: number }> = [];
    // const fixtureRects = this.network.nodes.flatMap((node, index) => {
    //   const fixtures = this.stashDrainKeys[index]!.flatMap(key => plannerDrainEntities(this.registry, this.port(index, key), `layout-${index}-${key}`));
    //   for (const fixture of fixtures) {
    //     const otherFixtures = placedFixtures.filter(other => plannerFixtureConflicts(this.registry, [fixture], [other.entity]).length);
    //     violations += otherFixtures.length;
    //     if (otherFixtures.length) record?.("fixture-blocked", otherFixtures.length, [index, ...otherFixtures.map(other => other.owner)], fixture.position);
    //     placedFixtures.push({ entity: fixture, owner: index });
    //     const blockers = plannerFixtureConflicts(this.registry, [fixture], fixtureEntities);
    //     violations += blockers.length;
    //     if (blockers.length) record?.("fixture-blocked", blockers.length,
    //       [index, ...blockers.map(id => this.network.nodes.findIndex(other => other.entity.id === id))], fixture.position);
    //   }
    //   return fixtures.map(entity => ({ ...resolveEntityGridRect({ entity, definition: this.registry.queries.findEntityDefinition(entity.definitionId)! }),
    //     blockedKinds: plannerObstacleMask(this.registry, entity.definitionId) }));
    // });
    // const obstacles = [...rects.map((rect, index) => ({ ...rect, blockedKinds: this.blockedKinds[index]! })), ...fixtureRects];
    // AI-REMOVED 2026-10-13:
    // Reason: 端口分配可复用同一占用网格，避免每个端口扫描全部设备。
    // Trigger: 减少 Worker 而保持吞吐；Evidence: evaluate 中 junction.edges×keys×rects 嵌套。
    // Replacement: 上方 rects 更新后提前构建；Risk: Low；Human Review: Required
    // Original code:
    // const obstacles = rects;
    // // 一次建立格子占用，供端口检查与拥塞估计复用，避免每个格子重复扫描所有建筑。
    // const gridLeft = Math.min(0, ...obstacles.map(rect => rect.x)), gridTop = Math.min(0, ...obstacles.map(rect => rect.y));
    // const gridWidth = Math.max(...obstacles.map(rect => rect.x + rect.width)) - gridLeft;
    // const gridHeight = Math.max(...obstacles.map(rect => rect.y + rect.height)) - gridTop;
    // if (this.occupancy.length < gridWidth * gridHeight) this.occupancy = new Uint8Array(gridWidth * gridHeight);
    // const occupied = this.occupancy; occupied.fill(0, 0, gridWidth * gridHeight);
    // for (const rect of obstacles) for (let y = rect.y; y < rect.y + rect.height; y++) {
    // const start = (y - gridTop) * gridWidth + rect.x - gridLeft;
    // for (let x = start; x < start + rect.width; x++) occupied[x] = occupied[x]! | rect.blockedKinds;
    // }
    // const isOccupied = (x: number, y: number, kind: LogisticsKind) => x >= gridLeft && x < gridLeft + gridWidth
    // && y >= gridTop && y < gridTop + gridHeight && (occupied[(y - gridTop) * gridWidth + x - gridLeft]! & (kind === "belt" ? 1 : 2)) !== 0;
    let wireLength = 0, wireCost = 0, congestion = 0;
// AI-REMOVED 2026-10-14:
// Reason: 删除逐评分重建的 Map；保留需求首次出现顺序。
// Trigger: 高并发内存优化，保持搜索与评分语义。
// Evidence: Windows 原任务两路分配采样约 71% 来自 compact-layout.ts。
// Replacement: 下方按端口范围扩容并清零的索引缓冲
// Risk: 缓冲复用必须保持枚举顺序、状态隔离和负坐标编码；轨迹回归覆盖。
// Human Review: Required
// Original code:
//     const used = this.portOwners; used.clear();
//     const endpoints = this.endpoints;
//     const demand = this.demands; demand.clear();
    const endpoints = this.endpoints;
    let demandCount = 0;
    // 端点的精确范围编码坐标；负坐标、越界提案也不会碰撞。
    let portLeft = Infinity, portTop = Infinity, portRight = -Infinity, portBottom = -Infinity;
    for (let edgeIndex = 0; edgeIndex < this.edges.length; edgeIndex++) {
      const edge = this.edges[edgeIndex]!;
      const source = this.port(edge.source, edge.sourceKey), target = this.port(edge.target, edge.targetKey);
      const direct = edge.minimumCells === 0 && source.outside.x === target.cell.x && source.outside.y === target.cell.y
        && target.outside.x === source.cell.x && target.outside.y === source.cell.y
        && (this.logistics[edge.source]! || this.logistics[edge.target]!);
      const endpoint = endpoints[edgeIndex] ??= { source, target, direct };
      endpoint.source = source; endpoint.target = target; endpoint.direct = direct;
      portLeft = Math.min(portLeft, source.outside.x, target.outside.x);
      portTop = Math.min(portTop, source.outside.y, target.outside.y);
      portRight = Math.max(portRight, source.outside.x, target.outside.x);
      portBottom = Math.max(portBottom, source.outside.y, target.outside.y);
    }
    const portWidth = portRight - portLeft + 1, demandLeft = Math.floor(portLeft / 4), demandTop = Math.floor(portTop / 4);
    const demandWidth = Math.floor(portRight / 4) - demandLeft + 1;
    // 每个搜索实例独占缓冲；只按本轮端口包围范围增长，零表示未占用／未索引。
    const portCells = this.edges.length ? portWidth * (portBottom - portTop + 1) * 4 : 0;
    const demandCells = this.edges.length ? demandWidth * (Math.floor(portBottom / 4) - demandTop + 1) * 2 : 0;
    if (this.portOwners.length < portCells) this.portOwners = new Int32Array(portCells);
    if (this.demandIndices.length < demandCells) this.demandIndices = new Int32Array(demandCells);
    const used = this.portOwners, demand = this.demandIndices;
    used.fill(0, 0, portCells); demand.fill(0, 0, demandCells);
    for (let edgeIndex = 0; edgeIndex < this.edges.length; edgeIndex++) {
      const edge = this.edges[edgeIndex]!, { source, target, direct } = endpoints[edgeIndex]!;
      for (let side = 0; side < 2; side++) {
        const port = side === 0 ? source : target, index = side === 0 ? edge.source : edge.target;
        if (direct) continue;
        overflow += Math.max(0, Math.max(0, minX - 1) - port.outside.x) + Math.max(0, Math.max(0, minY - 1) - port.outside.y);
        // AI-CORRECTION 2026-10-26：端口负向越界与正向越界使用相同诊断分项，不改变搜索代价和提案。
        record?.("port-boundary", Math.max(0, Math.max(0, minX - 1) - port.outside.x) + Math.max(0, Math.max(0, minY - 1) - port.outside.y), [index], port.outside);
        if (isOccupied(port.outside.x, port.outside.y, port.kind)) violations++;
        if (record && isOccupied(port.outside.x, port.outside.y, port.kind)) record("port-blocked", 1, [index, ...rects.flatMap((rect, i) => contains(rect, port.outside) ? [i] : [])], port.outside);
        const key = (((port.outside.y - portTop) * portWidth + port.outside.x - portLeft) * 2 + (port.kind === "belt" ? 0 : 1)) * 2
          + Number(port.outside.x !== port.cell.x);
        const owner = edgeIndex + 1, previousOwner = used[key]!;
        if (previousOwner && previousOwner !== owner) violations++;
        if (record && previousOwner && previousOwner !== owner) {
          const other = this.edges[previousOwner - 1]!;
          record("port-competition", 1, [index, other.source, other.target], port.outside);
        }
        used[key] = owner;
        overflow += Math.max(0, port.outside.x + 1 - width) + Math.max(0, port.outside.y + 1 - height);
        record?.("port-boundary", Math.max(0, port.outside.x + 1 - width) + Math.max(0, port.outside.y + 1 - height), [index], port.outside);
        const next = { x: port.outside.x * 2 - port.cell.x, y: port.outside.y * 2 - port.cell.y };
        // 已分配端口优先留一格直线引出；紧邻且属于同一连接的端口可以直接相接。
        const oppositePort = index === edge.source ? target : source;
        if (!contains(rects[index === edge.source ? edge.target : edge.source]!, next)
          && !(next.x === oppositePort.outside.x && next.y === oppositePort.outside.y)
          && isOccupied(next.x, next.y, port.kind)) congestion += 12;
      }
      const length = Math.abs(source.outside.x - target.outside.x) + Math.abs(source.outside.y - target.outside.y);
      const extra = this.penalties.get(edge.penaltyKey) ?? 0;
      const bufferedLength = Math.max(length, edge.minimumCells - 1);
      wireLength += length; wireCost += bufferedLength * edge.weight;
      // 必需缓冲不能被普通短线奖励抵消；实际长度仍由路由器和供料审计硬验证。
      congestion += bufferedLength * extra + Math.max(0, edge.minimumCells - length - 1) * 50;
      // 粗格网估计通道需求；实体线已拆分，不能再乘流量而重复计算运力。
      const x0 = Math.floor(Math.min(source.outside.x, target.outside.x) / 4), x1 = Math.floor(Math.max(source.outside.x, target.outside.x) / 4);
      const y0 = Math.floor(Math.min(source.outside.y, target.outside.y) / 4), y1 = Math.floor(Math.max(source.outside.y, target.outside.y) / 4);
      const density = Math.max(1, length) / ((x1 - x0 + 1) * (y1 - y0 + 1) * 16);
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const key = ((y - demandTop) * demandWidth + x - demandLeft) * 2 + (source.kind === "belt" ? 0 : 1);
// AI-REMOVED 2026-10-14:
// Reason: 复用数值索引，避免粗格网逐提案创建 Map 背板。
// Trigger: 高并发内存优化，保持搜索与评分语义。
// Evidence: Windows 原任务两路分配采样约 71% 来自 compact-layout.ts。
// Replacement: demandIndices 与按首次遇见顺序排列的 demandEntries
// Risk: 缓冲复用必须保持枚举顺序、状态隔离和负坐标编码；轨迹回归覆盖。
// Human Review: Required
// Original code:
//         let entry = demand.get(key);
//         if (!entry) {
//           entry = this.demandEntries[demand.size] ??= { x, y, kind: source.kind, density: 0 };
//           entry.x = x; entry.y = y; entry.kind = source.kind; entry.density = 0;
//           demand.set(key, entry);
//         }
//         entry.density += density;
        let entryIndex = demand[key]! - 1;
        if (entryIndex < 0) {
          entryIndex = demandCount++;
          const entry = this.demandEntries[entryIndex] ??= { x, y, kind: source.kind, density: 0 };
          entry.x = x; entry.y = y; entry.kind = source.kind; entry.density = 0;
          demand[key] = entryIndex + 1;
        }
        this.demandEntries[entryIndex]!.density += density;
      }
    }
    for (let i = 0; i < demandCount; i++) {
      const { x, y, kind, density } = this.demandEntries[i]!;
      let free = 0;
      for (let cy = y! * 4; cy < y! * 4 + 4; cy++) for (let cx = x! * 4; cx < x! * 4 + 4; cx++) {
        if (!isOccupied(cx, cy, kind)) free++;
      }
      congestion += Math.max(0, density / Math.max(0.125, free / 16) - 0.65) ** 2 * 16;
    }
    // 2026-11-06：跨模块端口也占有真实外侧格，内部端口重配不能占用这些接口。
    const required = this.requiredPorts.map(original => {
      const index = this.network.nodes.findIndex(node => node.entity.id === original.entityId);
      return { index, port: this.port(index, portKey(original)) };
    });
    for (const [at, { index, port }] of required.entries()) {
      const p = port.outside;
      const outside = Math.max(0, -p.x) + Math.max(0, -p.y) + Math.max(0, p.x + 1 - width) + Math.max(0, p.y + 1 - height);
      overflow += outside; record?.("port-boundary", outside, [index], p);
      if (isOccupied(p.x, p.y, port.kind)) {
        violations++; record?.("port-blocked", 1, [index, ...rects.flatMap((rect, i) => contains(rect, p) ? [i] : [])], p);
      }
      const others = [...endpoints.filter(endpoint => !endpoint.direct).flatMap(endpoint => [endpoint.source, endpoint.target]), ...required.slice(0, at).map(entry => entry.port)];
      for (const other of others) if (other.kind === port.kind && other.outside.x === p.x && other.outside.y === p.y
        && (other.outside.x !== other.cell.x) === (p.x !== port.cell.x)) {
        violations++; record?.("port-competition", 1, [index, this.network.nodes.findIndex(node => node.entity.id === other.entityId)], p);
      }
    }
    // 2026-11-06：完整模块的跨界端口必须有通往边界的通路；虚拟引脚只参与模块求解。
    const exits = new Set<string>();
    const interfaceEdges = required.map(({ port }, at) => {
      const candidates: PlannerPort[] = [];
      const add = (x: number, y: number, dx: number, dy: number, edge: PlannerPort["edge"]) => {
        if (isOccupied(x, y, port.kind) || exits.has(`${x}/${y}/${port.kind}`)) return;
        candidates.push({ ...port, entityId: `module-interface-${at}`, direction: port.direction === "input" ? "output" : "input",
          cell: { x: x + dx, y: y + dy }, outside: { x, y }, edge });
      };
      for (let x = 0; x < width; x++) { add(x, 0, 0, -1, "SOUTH"); add(x, height - 1, 0, 1, "NORTH"); }
      for (let y = 1; y < height - 1; y++) { add(0, y, -1, 0, "EAST"); add(width - 1, y, 1, 0, "WEST"); }
      candidates.sort((a, b) => Math.abs(a.outside.x - port.outside.x) + Math.abs(a.outside.y - port.outside.y)
        - Math.abs(b.outside.x - port.outside.x) - Math.abs(b.outside.y - port.outside.y));
      const exit = candidates[0];
      if (!exit) { violations++; return { source: port, target: port, direct: false }; }
      exits.add(`${exit.outside.x}/${exit.outside.y}/${port.kind}`);
      wireCost += Math.abs(exit.outside.x - port.outside.x) + Math.abs(exit.outside.y - port.outside.y);
      return port.direction === "output" ? { source: port, target: exit, direct: false } : { source: exit, target: port, direct: false };
    });
    const disconnected = countDisconnectedPorts(obstacles, this.requiredPorts.length ? [...endpoints, ...interfaceEdges] : endpoints, Math.max(0, minX - 1), Math.max(0, minY - 1), Math.max(width, maxX), Math.max(height, maxY), this.connectivity, issues);
    // AI-REMOVED 2026-09-16:
    // Reason: 供电桩改为布线后从合法空位生成，不再参与退火。
    // Trigger: 初排桩数与位置锁死布局并阻挡物流。
    // Evidence: 1789569174504-774676 与 1789569625663-777721。
    // Replacement: support.placePower，由 candidate.ts 在完整布线后调用。
    // Risk: 无合法桩位时拒绝候选。Human Review: Required。
    // Original code:
    // const powered = this.network.nodes.flatMap((node, index) => {
    // if (!node.definition.powerRange) return [];
    // const pose = this.poses[index]!;
    // return [resolvePowerRangeGridRect({ entity: { ...node.entity, position: pose, rotation: pose.rotation }, definition: node.definition })!];
    // });
    // const unpowered = powered.length === 0 ? 0 : this.network.nodes.filter((node, index) => node.definition.requiresPower && !powered.some(range => areGridRectsIntersecting(range, rects[index]!))).length;
    // 2026-10-10：原图已有供电设施参与摆位，覆盖缺口必须进入搜索，而不能只在布线前拒绝。
    // 生成模式继续由 placePower 在布线后创建供电；这里不把尚未生成的设施当成缺电。
    // AI-REMOVED 2026-10-12:
    // Reason: 供电是最终布局的派生设施，原图供电数量不再限制布局。
    // Trigger: 用户要求供电默认重建，无需开关。
    // Evidence: 原图供电覆盖惩罚会提前排除合法的新桩位组合。
    // Replacement: blueprint-candidate.ts 的 support.placePower。
    // Risk: 无合法桩位的候选仍被拒绝。Human Review: Required
    // Original code:
    //     let power = 0;
    //     if (this.network.request.blueprintSource) {
    //       const ranges = this.network.nodes.flatMap((node, index) => {
    //         const range = resolvePowerRangeGridRect({ entity: { ...node.entity, position: this.poses[index]!, rotation: this.poses[index]!.rotation }, definition: node.definition });
    //         return range ? [{ index, range }] : [];
    //       });
    //       for (const [index, node] of this.network.nodes.entries()) {
    //         if (!node.definition.requiresPower || ranges.some(({ range }) => areGridRectsIntersecting(range, rects[index]!))) continue;
    //         const box = rects[index]!;
    //         const distances = ranges.map(({ index: provider, range }) => ({ provider, distance:
    //           Math.max(0, range.x - box.x - box.width + 1, box.x - range.x - range.width + 1)
    //           + Math.max(0, range.y - box.y - box.height + 1, box.y - range.y - range.height + 1) }));
    //         distances.sort((a, b) => a.distance - b.distance);
    //         const nearest = distances[0];
    //         power += nearest?.distance ?? 1;
    //         record?.("power-coverage", nearest?.distance ?? 1, nearest ? [index, nearest.provider] : [index], box);
    //       }
    //     }
    // AI-CORRECTION 2026-10-12：只有明确等待补电的中间布局延后检查；完整网表必须继续验证覆盖。
    const checkPower = this.network.request.blueprintSource && !this.network.deferPowerPlacement;
    const powerRanges = checkPower ? this.network.nodes.flatMap((node, index) => {
      const range = resolvePowerRangeGridRect({ entity: { ...node.entity, position: this.poses[index]!, rotation: this.poses[index]!.rotation }, definition: node.definition });
      return range ? [{ provider: index, range }] : [];
    }) : [];
    const power = checkPower ? this.network.nodes.reduce((total, node, index) => {
      const box = rects[index]!;
      if (!node.definition.requiresPower || powerRanges.some(({ range }) => areGridRectsIntersecting(range, box))) return total;
      const nearest = powerRanges.map(({ provider, range }) => ({ provider, distance:
        Math.max(0, range.x - box.x - box.width + 1, box.x - range.x - range.width + 1)
        + Math.max(0, range.y - box.y - box.height + 1, box.y - range.y - range.height + 1) }))
        .sort((left, right) => left.distance - right.distance)[0];
      record?.("power-coverage", nearest?.distance ?? 1, nearest ? [index, nearest.provider] : [index], box);
      return total + (nearest?.distance ?? 1);
    }, 0) : 0;
    return { cost: wireCost + congestion * this.profile.congestionWeight + overflow * this.profile.overflowWeight + maxX * maxY * this.profile.areaWeight + violations * 100 + disconnected * 100 + power * 100,
      wireLength, feasible: overflow === 0 && violations === 0 && disconnected === 0 && power === 0,
      conflicts: { geometry: violations, power, boundary: overflow, connections: disconnected } };
  }

  private dimensions(index: number): Geometry { return this.geometry[index]![this.poses[index]!.rotation / 90]!; }
  private port(index: number, key: string): PlannerPort {
    const port = this.dimensions(index).ports.get(key)!;
    const pose = this.poses[index]!;
    let ports = this.placedPorts.get(index);
    if (!ports) { ports = new Map(); this.placedPorts.set(index, ports); }
    const cached = ports.get(key);
    if (cached && cached.x === pose.x && cached.y === pose.y && cached.rotation === pose.rotation) return cached.port;
    const placed = { ...port, cell: { x: port.cell.x + pose.x, y: port.cell.y + pose.y }, outside: { x: port.outside.x + pose.x, y: port.outside.y + pose.y } };
    ports.set(key, { x: pose.x, y: pose.y, rotation: pose.rotation, port: placed });
    return placed;
  }
  private snapshot(target: Pose[] = []): Pose[] {
    for (let i = 0; i < this.poses.length; i++) {
      const source = this.poses[i]!, pose = target[i] ??= { x: 0, y: 0, rotation: 0 };
      pose.x = source.x; pose.y = source.y; pose.rotation = source.rotation;
    }
    return target;
  }
  private restore(poses: readonly Pose[]): void { poses.forEach((pose, index) => Object.assign(this.poses[index]!, pose)); }
  // AI-REMOVED 2026-10-11:
  // Reason: 提取现有 xorshift 供调度和布局共用，避免重复维护算法。
  // Trigger: 用户授权统一种子随机数；Evidence: CPU 与 WGSL 使用相同移位序列。
  // Replacement: search-random.ts::plannerRandomStep；Risk: Low；Human Review: Required
  // Original code:
  // private random(): number { let x = this.randomState; x ^= x << 13; x ^= x >>> 17; x ^= x << 5; this.randomState = x >>> 0; return this.randomState / 4294967296; }
  private random(): number { this.randomState = plannerRandomStep(this.randomState); return this.randomState / 4294967296; }
}

function portKey(port: PlannerPort): string { return `${port.groupIndex}/${port.portIndex}/${port.direction}`; }
function contains(rect: { x: number; y: number; width: number; height: number }, point: { x: number; y: number }): boolean {
  return point.x >= rect.x && point.y >= rect.y && point.x < rect.x + rect.width && point.y < rect.y + rect.height;
}

// AI-REMOVED 2026-10-13:
// Reason: 逐提案重复分配连通网格、队列和相邻坐标数组。
// Trigger: OOM 任务内存目标；Evidence: round-07-fixed4-workerdiag 连通检查累计分配数 GB。
// Replacement: 下方 countDisconnectedPorts / countDisconnectedKind 复用工作区。
// Risk: 必须保留屏蔽端口、边界和直连规则；确定性轨迹对照验证。
// Human Review: Required
// Original code:
// /** 端口只空出一格仍可能被相邻端口围死；先用自由空间连通分量排除这种假可布线布局。 */
// function countDisconnectedPorts(rects: readonly { x: number; y: number; width: number; height: number; blockedKinds: number }[],
//   edges: readonly { source: PlannerPort; target: PlannerPort; direct: boolean }[], minimumX: number, minimumY: number, width: number, height: number, issues?: PlannerLayoutIssue[]): number {
//   return ["belt", "pipe"].reduce((sum, kind, bit) => sum + countDisconnectedKind(rects.filter(rect => (rect.blockedKinds & (1 << bit)) !== 0), edges.filter(edge => edge.source.kind === kind), minimumX, minimumY, width, height, issues), 0);
// }
//
// function countDisconnectedKind(rects: readonly { x: number; y: number; width: number; height: number }[],
//   edges: readonly { source: PlannerPort; target: PlannerPort; direct: boolean }[], minimumX: number, minimumY: number, width: number, height: number, issues?: PlannerLayoutIssue[]): number {
//   const grid = new Int32Array(width * height);
//   const at = (x: number, y: number) => x < minimumX || x >= width || y < minimumY || y >= height ? -1 : y * width + x;
//   for (const rect of rects) for (let y = Math.max(0, rect.y); y < Math.min(height, rect.y + rect.height); y++) {
//     for (let x = Math.max(0, rect.x); x < Math.min(width, rect.x + rect.width); x++) grid[y * width + x] = -1;
//   }
//   for (const edge of edges) for (const port of [edge.source, edge.target]) {
//     const key = at(port.outside.x, port.outside.y); if (key >= 0) grid[key] = -1;
//   }
//   const queue = new Int32Array(grid.length);
//   let component = 0;
//   for (let y = minimumY; y < height; y++) for (let x = Math.max(0, minimumX); x < width; x++) {
//     const start = at(x, y);
//     if (grid[start] !== 0) continue;
//     grid[start] = ++component; queue[0] = start;
//     for (let head = 0, tail = 1; head < tail; head++) {
//       const cell = queue[head]!, cx = cell % width, cy = Math.floor(cell / width);
//       for (const neighbor of [at(cx - 1, cy), at(cx + 1, cy), at(cx, cy - 1), at(cx, cy + 1)]) {
//         if (neighbor < 0 || grid[neighbor] !== 0) continue;
//         grid[neighbor] = component; queue[tail++] = neighbor;
//       }
//     }
//   }
//   const accessible = (port: PlannerPort) => {
//     const { x, y } = port.outside;
//     return [at(x - 1, y), at(x + 1, y), at(x, y - 1), at(x, y + 1)].filter(key => key >= 0).map(key => grid[key]!).filter(value => value > 0);
//   };
//   return edges.filter(edge => {
//     const disconnected = !edge.direct && Math.abs(edge.source.outside.x - edge.target.outside.x) + Math.abs(edge.source.outside.y - edge.target.outside.y) > 1
//       && !accessible(edge.source).some(component => accessible(edge.target).includes(component));
//     if (disconnected) issues?.push({ kind: "disconnected", amount: 1, entityIds: [edge.source.entityId, edge.target.entityId], position: edge.source.outside });
//     return disconnected;
//   }).length;
// }

/** 端口只空出一格仍可能被相邻端口围死；先用自由空间连通分量排除这种假可布线布局。 */
function countDisconnectedPorts(rects: readonly { x: number; y: number; width: number; height: number; blockedKinds: number }[],
  edges: readonly { source: PlannerPort; target: PlannerPort; direct: boolean }[], minimumX: number, minimumY: number, width: number, height: number,
  workspace: { grid: Int32Array; queue: Int32Array }, issues?: PlannerLayoutIssue[]): number {
  if (workspace.grid.length < width * height) {
    workspace.grid = new Int32Array(width * height); workspace.queue = new Int32Array(width * height);
  }
  let count = 0;
  for (let bit = 0; bit < 2; bit++) count += countDisconnectedKind(rects, edges, minimumX, minimumY, width, height, bit, workspace, issues);
  return count;
}

function countDisconnectedKind(rects: readonly { x: number; y: number; width: number; height: number; blockedKinds: number }[],
  edges: readonly { source: PlannerPort; target: PlannerPort; direct: boolean }[], minimumX: number, minimumY: number, width: number, height: number,
  bit: number, workspace: { grid: Int32Array; queue: Int32Array }, issues?: PlannerLayoutIssue[]): number {
  const kind = bit === 0 ? "belt" : "pipe", mask = 1 << bit;
  if (!edges.some(edge => edge.source.kind === kind)) return 0;
  const { grid, queue } = workspace;
  // 2026-10-21：低位保存连通标签，高两位沿用 Router 的端口预留轴；垂直通道不能被整格封锁。
  const labelMask = (1 << ROUTE_RESERVED_AXIS_SHIFT) - 1;
  grid.fill(0, 0, width * height);
  const at = (x: number, y: number) => x < minimumX || x >= width || y < minimumY || y >= height ? -1 : y * width + x;
  const neighbor = (x: number, y: number, direction: number) => at(
    x + (direction === 0 ? -1 : direction === 1 ? 1 : 0), y + (direction === 2 ? -1 : direction === 3 ? 1 : 0));
  for (const rect of rects) if (rect.blockedKinds & mask) {
    for (let y = Math.max(0, rect.y); y < Math.min(height, rect.y + rect.height); y++)
      for (let x = Math.max(0, rect.x); x < Math.min(width, rect.x + rect.width); x++) grid[y * width + x] = -1;
  }
  for (const edge of edges) if (edge.source.kind === kind) for (let side = 0; side < 2; side++) {
    const port = side === 0 ? edge.source : edge.target;
    const key = at(port.outside.x, port.outside.y);
    if (key >= 0 && grid[key]! >= 0) grid[key] = grid[key]! | (1 << (ROUTE_RESERVED_AXIS_SHIFT + Number(port.outside.x !== port.cell.x)));
  }
  let component = 0;
  for (let y = minimumY; y < height; y++) for (let x = Math.max(0, minimumX); x < width; x++) {
    const start = at(x, y);
    if (grid[start]! < 0 || (grid[start]! & labelMask) !== 0) continue;
    grid[start] = grid[start]! | ++component; queue[0] = start;
    for (let head = 0, tail = 1; head < tail; head++) {
      const cell = queue[head]!, cx = cell % width, cy = Math.floor(cell / width);
      for (let direction = 0; direction < 4; direction++) {
        const next = neighbor(cx, cy, direction);
        if (next < 0 || grid[next]! < 0 || (grid[next]! & labelMask) !== 0
          || ((grid[cell]! | grid[next]!) & (1 << (ROUTE_RESERVED_AXIS_SHIFT + Number(direction < 2))))) continue;
        grid[next] = grid[next]! | component; queue[tail++] = next;
      }
    }
  }
  let count = 0;
  for (const edge of edges) {
    if (edge.source.kind !== kind || edge.direct) continue;
    const a = edge.source.outside, b = edge.target.outside;
    // 2026-11-05：接入相邻连通分量时仍须遵守运输轴和禁止回头规则；相邻端点也不能无条件视为可接。
    const sourceReverse = a.x > edge.source.cell.x ? 0 : a.x < edge.source.cell.x ? 1 : a.y > edge.source.cell.y ? 2 : 3;
    const targetReverse = b.x > edge.target.cell.x ? 0 : b.x < edge.target.cell.x ? 1 : b.y > edge.target.cell.y ? 2 : 3;
    const distance = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
    const forward = b.x < a.x ? 0 : b.x > a.x ? 1 : b.y < a.y ? 2 : 3;
    if (distance === 0 && edge.source.edge !== edge.target.edge
      || distance === 1 && forward !== sourceReverse && (forward ^ 1) !== targetReverse) continue;
    let connected = false;
    for (let side = 0; side < 4 && !connected; side++) {
      const source = neighbor(a.x, a.y, side), label = source < 0 || grid[source]! < 0 ? 0 : grid[source]! & labelMask;
      if (label <= 0 || side === sourceReverse
        || (grid[source]! & (1 << (ROUTE_RESERVED_AXIS_SHIFT + Number(side < 2))))) continue;
      for (let other = 0; other < 4; other++) {
        const target = neighbor(b.x, b.y, other);
        if (target >= 0 && grid[target]! >= 0 && other !== targetReverse
          && !(grid[target]! & (1 << (ROUTE_RESERVED_AXIS_SHIFT + Number(other < 2))))
          && (grid[target]! & labelMask) === label) { connected = true; break; }
      }
    }
    if (!connected) {
      count++;
      issues?.push({ kind: "disconnected", amount: 1, entityIds: [edge.source.entityId, edge.target.entityId], position: edge.source.outside });
    }
  }
  return count;
}

/** 固定索引前缀避免递归闭包分配；枚举与旧搜索完全同序，同分保留先到方案。 */
// AI-CORRECTION 2026-10-14：复测发现递归仍产生分配，最终以迭代游标遍历同一棵排列树。
// AI-REMOVED 2026-10-14:
// Reason: 递归参数及反复写对象数值仍产生分配；改为有界深度优先游标。
// Trigger: Windows 分配复测仍约 108MiB/s，驻留内存未明显下降。
// Evidence: reuse-profile 的评分与排列仍占分配约 65%。
// Replacement: 同名函数的迭代枚举与固定前缀代价缓冲
// Risk: 必须保持枚举平局及坐标/连通评分；固定轨迹与独立回归验证。
// Human Review: Required
// Original code:
// function assignPlannerPorts(workspace: PortAssignmentWorkspace, keys: readonly string[], count: number, offset: number, cost: number): void {
//   if (cost >= workspace.bestCost) return;
//   if (offset === count) {
//     workspace.bestCost = cost;
//     for (let i = 0; i < count; i++) workspace.bestKeys[i] = keys[workspace.chosen[i]!]!;
//     return;
//   }
//   for (let index = 0; index < keys.length; index++) {
//     let used = false;
//     for (let i = 0; i < offset; i++) if (workspace.chosen[i] === index) { used = true; break; }
//     if (used) continue;
//     workspace.chosen[offset] = index;
//     assignPlannerPorts(workspace, keys, count, offset + 1, cost + workspace.costs[offset * keys.length + index]!);
//   }
// }
function assignPlannerPorts(workspace: PortAssignmentWorkspace, keys: readonly string[], count: number): void {
  const { chosen, next, prefixCosts, costs, bestKeys } = workspace;
  let offset = 0, bestCost = Infinity;
  next[0] = 0; prefixCosts[0] = 0;
  while (offset >= 0) {
    if (offset === count) {
      bestCost = prefixCosts[offset]!;
      for (let i = 0; i < count; i++) bestKeys[i] = keys[chosen[i]!]!;
      offset--; continue;
    }
    if (next[offset]! >= keys.length) { offset--; continue; }
    const index = next[offset]!; next[offset] = index + 1;
    let used = false;
    for (let i = 0; i < offset; i++) if (chosen[i] === index) { used = true; break; }
    if (used) continue;
    const cost = prefixCosts[offset]! + costs[offset * keys.length + index]!;
    if (cost >= bestCost) continue;
    chosen[offset] = index; offset++;
    next[offset] = 0; prefixCosts[offset] = cost;
  }
  workspace.bestCost = bestCost;
}

// AI-REMOVED 2026-10-26:
// Reason: 用户要求恢复 beta1/2 搜索内核，撤回其后搜索实现；保留业务正确性修复与公开任务接口。
// Trigger: 多版本对照后用户明确要求回退算法并使用 2S 渐增至 3S 初始面积。
// Evidence: .temp/eda/all-items/comparisons/default-area-20261026T015057315Z.json；回退前 SHA256 dc572fcae5c780282b4d8b19b9a90c6124b37df707768061faf74afdb9944fa9。
// Replacement: src/blueprint-planner/compact-layout.ts 上方 beta1/2 活动实现
// Risk: 搜索策略、检查点及后续局部修复能力变化；原始未提交内容完整保留。
// Human Review: Required
// Original code (src/blueprint-planner/compact-layout.ts):
// import { yieldPlannerTask } from "./yield-task";
// import type { RegistryContract } from "@/domain/registry/registry-contract";
// import type { GridRotation } from "@/domain/shared/grid";
// import { resolveEntityGridRect, resolveGasDiffusionRangeGridRect, resolvePowerRangeGridRect, areGridRectsIntersecting } from "@/shared/geometry/power-range";
// import { allowsPlannerOverlap, getPlannerPorts, opposite, ROTATIONS, type PlannerPort } from "./geometry";
// import type { LogisticsKind } from "@/domain/shared/logistics";
// import { PlannerCandidateError, type PlannerNetwork, type PlannerWire } from "./model";
// import { DEFAULT_SEARCH_PROFILE, type PlannerSearchProfile } from "./search-profile";
// import type { PlannerLayoutIssue, PlannerSearchStatistics } from "./search-types";
// import { buildLayoutGraph } from "./layout-graph";
// import { compactSequencePair } from "./sequence-pair";
// import { restrictPort } from "./wiring";
// import { compactLayoutProposals, type PlannerPose } from "./constructive-layout";
// import { plannerRandomStep } from "./search-random";
// import { compactPlannerFailureMessage } from "./failure-summary";
// import { plannerRequiredPowerTargets } from "./power-constraints";
// // AI-REMOVED 2026-10-11:
// // Reason: 协议储存箱通电后周期提交，无需物理排空出口。
// // Trigger: 用户要求允许中心放置且全部出口堵死。
// // Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
// // Replacement: None
// // Risk: 旧任务必须重新验收；Human Review: Required。
// // Original code:
// // import { getPlannerStashDrainPorts } from "./terminals";
//
// // AI-REMOVED 2026-10-11:
// // Reason: 协议储存箱通电后周期提交，无需物理排空出口。
// // Trigger: 用户要求允许中心放置且全部出口堵死。
// // Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
// // Replacement: None
// // Risk: 旧任务必须重新验收；Human Review: Required。
// // Original code:
// // import { plannerDrainEntities, plannerFixtureConflicts, plannerObstacleMask } from "./fixtures";
//
// import { PlannerBoundary } from "./boundary";
// import { PlannerCpuLayout } from "./cpu-layout";
// AI-CORRECTION 2026-11-29：此处属于原实现的归档段，活动导入位于文件头。
// import { ManualPlacementGroup } from "./manual-placement-group";
// import { ROUTE_RESERVED_AXIS_SHIFT } from "./routing-grid";
// import { plannerPortAssignmentGroups, plannerPortKey as portKey, proposePlannerPortKeys, type PlannerPortAssignmentGroup } from "./port-assignment";
// import { PLANNER_LAYOUT_GEOMETRY_STRIDE, plannerLayoutBatchSize, type PlannerLayoutBackend, type PlannerLayoutBatch } from "./layout-backend";
//
// interface Pose { x: number; y: number; rotation: GridRotation; }
// interface LayoutSnapshot { poses: Pose[]; sourceKeys: string[]; targetKeys: string[]; }
// interface Geometry { width: number; height: number; ports: Map<string, PlannerPort>; }
// // 2026-10-23：局部修复反复创建零步裁判；物理端口只依赖只读Registry定义和实体身份，与摆位/config无关。
// // 弱键随Registry及实体释放，移动后的实际端口仍由每个实例的port()计算，不共享可变搜索状态。
// const entityGeometryCaches = new WeakMap<RegistryContract, WeakMap<PlannerNetwork["nodes"][number]["entity"], {
//   definition: PlannerNetwork["nodes"][number]["definition"]; entityId: string; rotations: Geometry[];
// }>>();
// interface Edge { source: number; target: number; sourceKey: string; targetKey: string; weight: number; minimumCells: number; penaltyKey: string; }
// // 2026-10-14：代价保留 JavaScript Number 的完整精度；固定普通数组避免 Float64 读取的装箱分配。
// // AI-CORRECTION 2026-10-14：对照确认总分配略降，但未单独证明装箱是原因；原原因解释不作为定论。
// interface PortAssignmentWorkspace { costs: number[]; chosen: Int32Array; next: Int32Array; prefixCosts: number[]; bestKeys: string[]; bestCost: number; }
// interface Evaluation { cost: number; wireLength: number; feasible: boolean; conflicts: NonNullable<PlannerSearchStatistics["remainingConflicts"]>; }
//
// /** 在真实端口网表上退火；所有提案（包括几何拒绝）共享同一个计数器。 */
// export class CompactLayoutSearch {
//   private readonly geometry: Geometry[][];
//   private readonly edges: Edge[];
//   private readonly parallelLanes: number[][];
// // AI-REMOVED 2026-10-21:
// // Reason: 评分不能覆盖合法端口分配，端口必须随搜索状态保存及回退。
// // Trigger: Windows probe116 中零提案改写系统参考图 9 条连接，完整布线降为 60/63。
// // Evidence: .temp/playwright-test/eda-adaptive-20261021/probe116/。
// // Replacement: LayoutSnapshot；不再从原始端口强制重算。
// // Risk: 搜索轨迹改变，须重新验证固定预算冷启动；Human Review: Required。
// // Original code:
// //   private readonly originalTargetKeys: string[];
// //   private readonly originalSourceKeys: string[];
//
//   private readonly junctionPorts: PlannerPortAssignmentGroup[];
//   private readonly movable: number[];
//   private readonly poses: Pose[];
// // AI-REMOVED 2026-10-05:
// // Reason: 存取线改为盒外边界，统一仓库口与外接入口布局。
// // Trigger: 用户确认外部存取线、最多连续面数及外接传送带互斥规则。
// // Evidence: 旧实现固定设施撑大包围盒并进入面积与导出。
// // Replacement: PlannerBoundary；不再存在永久固定的布局节点。
// // Risk: 旧搜索种子失效，按算法版本重置。
// // Human Review: Required
// // Original code:
// //   private readonly fixed: Set<number>;
//
//   private readonly boundary: PlannerBoundary;
//   private readonly neighbors: number[][];
//   private readonly environmentPairs: Array<{ device: number; environment: number }>;
//   private readonly previousEnvironments: number[] = [];
//   private readonly localTerminals: Array<{ parent: number; terminal: number }>;
//   private readonly blockedKinds: number[];
//   private readonly overlaps: Uint8Array;
//   private readonly logistics: boolean[];
//   private readonly corridorNodes: boolean[];
//   private readonly checkPower: boolean;
//   private readonly powerTargets: readonly boolean[];
//   // AI-REMOVED 2026-10-11:
//   // Reason: 协议储存箱通电后周期提交，无需物理排空出口。
//   // Trigger: 用户要求允许中心放置且全部出口堵死。
//   // Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
//   // Replacement: None
//   // Risk: 旧任务必须重新验收；Human Review: Required。
//   // Original code:
//   // private readonly stashDrainKeys: string[][];
//
//   private current: Evaluation;
//   private best: LayoutSnapshot;
//   private bestEvaluation: Evaluation;
//   private readonly pendingLayouts: Array<{ state: LayoutSnapshot; cost: number }> = [];
//   private layoutStates?: Int32Array;
//   private readonly cpuLayout = new PlannerCpuLayout();
//   private randomState: number;
//   private readonly penalties = new Map<string, number>();
//   private readonly placedPorts = new Map<number, Map<string, { x: number; y: number; rotation: number; port: PlannerPort }>>();
//   private readonly assignmentCosts = new Map<object, PortAssignmentWorkspace>();
//   private readonly previousState: LayoutSnapshot = { poses: [], sourceKeys: [], targetKeys: [] };
// // AI-REMOVED 2026-10-14:
// // Reason: 每次 clear 后重新 set 会反复分配哈希表；坐标键已有紧凑编码。
// // Trigger: 高并发内存优化，保持搜索与评分语义。
// // Evidence: Windows 原任务两路分配采样约 71% 来自 compact-layout.ts。
// // Replacement: evaluate 的端口占用与粗格网索引数组
// // Risk: 缓冲复用必须保持枚举顺序、状态隔离和负坐标编码；轨迹回归覆盖。
// // Human Review: Required
// // Original code:
// //   private readonly portOwners = new Map<number, number>();
// //   private readonly demands = new Map<number, { x: number; y: number; kind: LogisticsKind; density: number }>();
//   private portOwners = new Int32Array(0);
//   private demandIndices = new Int32Array(0);
//   private readonly demandEntries: Array<{ x: number; y: number; kind: LogisticsKind; density: number }> = [];
//   private readonly evaluationRects: Array<{ x: number; y: number; width: number; height: number; blockedKinds: number }> = [];
//   private occupancy = new Uint8Array(0);
//   private readonly connectivity = { grid: new Int32Array(0), queue: new Int32Array(0) };
//   private readonly endpoints: Array<{ source: PlannerPort; target: PlannerPort; direct: boolean }> = [];
//   private focus: number[] = [];
//   private repairIssues: PlannerLayoutIssue[] = [];
//   private repairFocus: number[] = [];
//   private reheatUntil = 0;
//   private elapsedEvaluations = 0;
//   private readonly coolingHorizon: number;
//   private nextBatchEvaluation = 0;
//   private nextRebuildEvaluation = 1500;
//   private pendingRebuild: { iterator: Generator<void, PlannerPose[] | null>; next: IteratorResult<void, PlannerPose[] | null>; previous: LayoutSnapshot } | null = null;
//   // AI-REMOVED 2026-09-16:
//   // Reason: 高密度升温/越界优先实验未改善 30×40 案例，收敛回已验证策略。
//   // Trigger: 赤铜矿缩小边界的有限调优。
//   // Evidence: 1789570650382-786895、1789570840695-788593。
//   // Replacement: 固定初温与布线失败邻域反馈。
//   // Risk: 不保证所有高密度案例成功。Human Review: Required。
//   // Original code:
//   // private readonly initialTemperature: number;
//
//   constructor(private readonly registry: RegistryContract, private readonly network: PlannerNetwork,
//     private readonly wires: PlannerWire[], readonly statistics: PlannerSearchStatistics, private readonly profile: PlannerSearchProfile = DEFAULT_SEARCH_PROFILE,
//     private readonly layoutBackend?: PlannerLayoutBackend, private readonly fixedNodeIds: ReadonlySet<string> = new Set()) {
//     this.coolingHorizon = statistics.coolingEvaluations ?? statistics.evaluationLimit;
//     // 2026-10-21：生成模式补入真实供电桩后的协同分支，同样受覆盖约束；尚未补电的网表仍延后验收。
//     // AI-REMOVED 2026-10-22:
//     // Reason: 构造器与最终裁判需要共用供电目标规则，避免构造完成后才丢弃失去覆盖的姿态。
//     // Trigger: Windows probe467的56次完整供电单节点重建中4次返回未覆盖姿态。
//     // Evidence: 两份Dense成功控制移动真实桩后失去5或8个目标；probe468的同输入控制已消除违例。
//     // Replacement: power-constraints.ts plannerRequiredPowerTargets。
//     // Risk: 构造选择和搜索路径变化；Human Review: Required。
//     // Original code:
//     // this.checkPower = !network.deferPowerPlacement && (Boolean(network.request.blueprintSource)
//     //   || network.nodes.some(node => resolvePowerRangeGridRect(node) !== null));
//     const requiredPowerIds = plannerRequiredPowerTargets(network);
//     this.powerTargets = network.nodes.map(node => requiredPowerIds.has(node.entity.id));
//     this.checkPower = this.powerTargets.some(Boolean);
//     // 2026-10-11：策略分离后布局种子可占满 32 位；使用整数乘法避免精度丢失，并排除 xorshift 零状态。
//     this.randomState = (Math.imul(statistics.seed + 1, 2654435761) >>> 0) || 1;
//     this.poses = network.nodes.map(node => ({ ...node.entity.position, rotation: node.entity.rotation }));
//     this.corridorNodes = network.nodes.map(node => node.purpose === "production" || node.purpose === "auxiliary");
//     // AI-REMOVED 2026-10-11:
//     // Reason: 协议储存箱通电后周期提交，无需物理排空出口。
//     // Trigger: 用户要求允许中心放置且全部出口堵死。
//     // Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
//     // Replacement: None
//     // Risk: 旧任务必须重新验收；Human Review: Required。
//     // Original code:
//     // this.stashDrainKeys = network.nodes.map(node => getPlannerStashDrainPorts(registry, node, network.request.blueprintSource ? network.nodes.map(other => other.entity) : undefined).map(portKey));
//
//     let geometryCache = entityGeometryCaches.get(registry);
//     if (!geometryCache) { geometryCache = new WeakMap(); entityGeometryCaches.set(registry, geometryCache); }
//     const geometryByEntity = geometryCache;
//     this.geometry = network.nodes.map(node => {
//       const cached = geometryByEntity.get(node.entity);
//       if (cached?.definition === node.definition && cached.entityId === node.entity.id) return cached.rotations;
//       const rotations = ROTATIONS.map(rotation => {
//         const entity = { ...node.entity, position: { x: 0, y: 0 }, rotation };
//         const rect = resolveEntityGridRect({ entity, definition: node.definition });
//         return { width: rect.width, height: rect.height, ports: new Map((["input", "output"] as const)
//           .flatMap(direction => getPlannerPorts(registry, entity, node.definition, direction))
//           .map(port => [portKey(port), port])) };
//       });
//       geometryByEntity.set(node.entity, { definition: node.definition, entityId: node.entity.id, rotations });
//       return rotations;
//     });
//     this.overlaps = Uint8Array.from(network.nodes.flatMap(a => network.nodes.map(b => Number(allowsPlannerOverlap(registry, a.definition, b.definition)))));
//     this.logistics = network.nodes.map(node => registry.queries.isGeneralLogisticsDevice(node.definition.id));
//     this.blockedKinds = network.nodes.map(node => (["belt", "pipe"] as const).reduce((mask, kind, bit) => mask
//       | (allowsPlannerOverlap(registry, node.definition, registry.queries.findEntityDefinition(registry.queries.resolveLogisticsDefinitionId(kind, "straight"))!) ? 0 : 1 << bit), 0));
//   // AI-REMOVED 2026-09-16:
//   // Reason: 高密度升温/越界优先实验未改善 30×40 案例，收敛回已验证策略。
//   // Trigger: 赤铜矿缩小边界的有限调优。
//   // Evidence: 1789570650382-786895、1789570840695-788593。
//   // Replacement: 固定初温与布线失败邻域反馈。
//   // Risk: 不保证所有高密度案例成功。Human Review: Required。
//   // Original code:
//   //     const bodyArea = this.geometry.reduce((sum, rotations) => sum + rotations[0]!.width * rotations[0]!.height, 0);
//   //     this.initialTemperature = 9 + 300 * Math.max(0, bodyArea / (statistics.outline.width * statistics.outline.height) - 0.4);
//     const indices = new Map(network.nodes.map((node, index) => [node.entity.id, index]));
//     const graph = buildLayoutGraph(network.nodes.map(node => node.entity.id), wires.map(wire => ({ from: wire.source.entityId, to: wire.target.entityId })));
//     this.edges = wires.map(wire => ({ source: indices.get(wire.source.entityId)!, target: indices.get(wire.target.entityId)!,
//       sourceKey: portKey(wire.source), targetKey: portKey(wire.target),
//       minimumCells: wire.minimumCells ?? 0, penaltyKey: `${wire.source.entityId}/${wire.target.entityId}`,
//       // 回流库存有限，优先缩短 SCC 内部线路，避免过多启动物料滞留运输途中。
//       weight: graph.groups[graph.groupIndexByNodeId.get(wire.source.entityId)!]!.cyclic
//         && graph.groupIndexByNodeId.get(wire.source.entityId) === graph.groupIndexByNodeId.get(wire.target.entityId) ? 4 : 1 }));
// // AI-REMOVED 2026-10-21:
// // Reason: 评分不能覆盖合法端口分配，端口必须随搜索状态保存及回退。
// // Trigger: Windows probe116 中零提案改写系统参考图 9 条连接，完整布线降为 60/63。
// // Evidence: .temp/playwright-test/eda-adaptive-20261021/probe116/。
// // Replacement: port-assignment.ts::plannerPortAssignmentGroups；布局与布线修复共用端口等价组。
// // Risk: 搜索轨迹改变，须重新验证固定预算冷启动；Human Review: Required。
// // Original code:
// //     this.originalTargetKeys = this.edges.map(edge => edge.targetKey);
// //     this.originalSourceKeys = this.edges.map(edge => edge.sourceKey);
// //     this.junctionPorts = network.nodes.flatMap((node, index) => {
// //       // 导入原图保留控制配置和端口身份，不能沿用生成模式的端口过滤及优先级重写。
// //       if (network.request.blueprintSource || fixedNodeIds.has(node.entity.id)) return [];
// //       const role = registry.queries.resolveLogisticsRole(node.definition.id);
// //       if (role !== "splitter" && role !== "converger") {
// //         if (statistics.strategy !== "compact") return [];
// //         return node.definition.portGroups.flatMap((_, groupIndex) => (["input", "output"] as const).flatMap(direction => {
// //           const source = direction === "output";
// //           const edges = this.edges.flatMap((edge, at) => (source ? edge.source : edge.target) === index
// //             && Number((source ? edge.sourceKey : edge.targetKey).split("/")[0]) === groupIndex ? [at] : []);
// //           const keys = [...this.geometry[index]![0]!.ports].filter(([, port]) => port.direction === direction && port.groupIndex === groupIndex
// //             && edges.every(at => wires[at]!.itemIds.every(item => getPlannerPorts(registry, node.entity, node.definition, direction, item)
// //               .some(candidate => candidate.groupIndex === port.groupIndex && candidate.portIndex === port.portIndex)))).map(([key]) => key);
// //           return edges.length && keys.length >= edges.length && keys.length <= 6 ? [{ node: index, source, edges, keys }] : [];
// //         }));
// //       }
// //       const source = role === "splitter";
// //       const edges = this.edges.flatMap((edge, at) => (source ? edge.source : edge.target) === index ? [at] : []);
// //       const keys = [...this.geometry[index]![0]!.ports].filter(([, port]) => port.direction === (source ? "output" : "input")).map(([key]) => key);
// //       return [{ node: index, source, edges, keys }];
// //     });
//     this.junctionPorts = plannerPortAssignmentGroups(registry, network, wires, statistics.strategy === "compact", fixedNodeIds);
//     const lanes = new Map<string, number[]>();
//     wires.forEach((wire, index) => {
//       const key = `${wire.source.entityId}/${wire.source.groupIndex}>${wire.target.entityId}/${wire.target.groupIndex}/${wire.itemIds.slice().sort().join(",")}/${wire.perMinute}`;
//       lanes.set(key, [...(lanes.get(key) ?? []), index]);
//     });
//     this.parallelLanes = [...lanes.values()].filter(group => group.length > 1
//       && (!network.request.blueprintSource || !network.request.options.blueprintOptimizations || network.request.options.blueprintOptimizations.reassignPorts)
//       && !group.some(index => fixedNodeIds.has(wires[index]!.target.entityId)));
//     this.localTerminals = network.nodes.flatMap((node, terminal) => {
//       // 2026-10-16：单元素服务组与单体提示表示相同的局部归属，不能因分组格式而丢失共同移动。
//       const parent = indices.get(node.supplyTarget?.entityId ?? node.outputSource?.entityId
//         ?? (node.supplyTargets?.length === 1 ? node.supplyTargets[0]!.entityId : undefined)
//         ?? (node.outputSources?.length === 1 ? node.outputSources[0]!.entityId : ""));
//       return parent === undefined || fixedNodeIds.has(node.entity.id) ? [] : [{ parent, terminal }];
//     });
// // AI-REMOVED 2026-10-05:
// // Reason: 存取线改为盒外边界，统一仓库口与外接入口布局。
// // Trigger: 用户确认外部存取线、最多连续面数及外接传送带互斥规则。
// // Evidence: 旧实现固定设施撑大包围盒并进入面积与导出。
// // Replacement: PlannerBoundary；仓库口和外接入口参与移动。
// // Risk: 旧搜索种子失效，按算法版本重置。
// // Human Review: Required
// // Original code:
// //     this.fixed = new Set(network.nodes.flatMap((node, index) => node.purpose === "bus" || node.external
// //       || node.definition.id === "unloader_1" || node.definition.id === "loader_1" ? [index] : []));
// // AI-REMOVED 2026-10-05:
// // Reason: 存取线改为盒外边界，统一仓库口与外接入口布局。
// // Trigger: 用户确认外部存取线、最多连续面数及外接传送带互斥规则。
// // Evidence: 旧实现固定设施撑大包围盒并进入面积与导出。
// // Replacement: 全部节点可移动，边界节点受 PlannerBoundary 限制。
// // Risk: 旧搜索种子失效，按算法版本重置。
// // Human Review: Required
// // Original code:
// //     this.fixed = new Set<number>();
//
//     this.boundary = new PlannerBoundary(registry, network, statistics.outline);
//     this.movable = network.nodes.flatMap((node, index) => fixedNodeIds.has(node.entity.id) ? [] : [index]);
//     this.neighbors = network.nodes.map((_, index) => this.edges.flatMap(edge => edge.source === index ? [edge.target] : edge.target === index ? [edge.source] : []));
//     this.environmentPairs = network.nodes.flatMap((node, device) => {
//       if (!node.recipe?.requiredEnvironmentAnyOf?.[0]) return [];
//       // 不要求初始姿态已覆盖；修复和重建中的暂时失配同样必须参与约束评分。
//       const environment = network.nodes.findIndex(other => other.recipe?.environmentOutput?.itemId === node.recipe!.requiredEnvironmentAnyOf?.[0]);
//       if (environment < 0) throw new Error(`缺少气体环境设施：${node.recipe.requiredEnvironmentAnyOf?.[0]}`);
//       return [{ device, environment }];
//     });
//     this.current = this.evaluate();
//     this.best = this.snapshot(); this.bestEvaluation = this.current;
//     statistics.initialWireLength = this.current.wireLength;
//     statistics.layoutInitialCost = this.current.cost; statistics.layoutBestCost = this.current.cost;
//     this.nextRebuildEvaluation = statistics.evaluations + 1500;
//     // 完整规则精修先推进，再周期性用独立链探索其他邻域；两个硬件后端共用日程。
//     this.nextBatchEvaluation = statistics.evaluations + (statistics.strategy ? 2048 : 0);
//   }
//
//   /** 调度切片只重置本次计费，搜索内存与未完成重建继续保留。 */
//   beginSlice(statistics: PlannerSearchStatistics): void {
//     const previous = this.statistics.evaluations;
//     this.elapsedEvaluations += previous;
//     this.nextRebuildEvaluation = Math.max(0, this.nextRebuildEvaluation - previous);
//     this.nextBatchEvaluation = Math.max(0, this.nextBatchEvaluation - previous);
//     this.reheatUntil = Math.max(0, this.reheatUntil - previous);
//     Object.assign(this.statistics, statistics, { searchResumed: true, layoutInitialCost: this.bestEvaluation.cost,
//       layoutBestCost: this.bestEvaluation.cost, initialWireLength: this.bestEvaluation.wireLength, gpuEvaluations: 0, gpuBatches: 0, gpuKernelMs: 0,
//       gpuCheckedLayouts: 0, gpuFeasibleLayouts: 0, rebuildAttempts: 0, rebuildEvaluations: 0,
//       routeRepairEvaluations: 0, routeRepairImprovements: 0,
//       auxiliaryRoutingAttempts: 0,
//       rebuildCompleted: 0, rebuildImprovements: 0, reusedRoutes: 0, supplyTopologyAttempts: 0,
//       blockedWire: undefined, lastSupplyTopologyFailure: undefined, bestRoutedWireCount: 0,
//       constructiveEvaluations: undefined, constructivePlaced: undefined, restartEvaluations: undefined,
//       preparationRejected: undefined, layoutSnapshot: undefined, routeSnapshot: undefined,
//       diagnostics: undefined, summary: undefined, quality: undefined, remainingConflicts: this.bestEvaluation.conflicts });
//   }
//
//   async advance(count: number, checkBudget: () => void): Promise<boolean> {
//     // 批内已计费的可行布局逐个交给布线，不能只保留一个后丢弃其他独立链。
//     if (this.hasPendingLayouts) return this.takePendingLayout(checkBudget);
//     const end = Math.min(this.statistics.evaluationLimit, this.statistics.evaluations + count,
//       this.statistics.strategy !== "baseline" && this.statistics.evaluations < this.nextBatchEvaluation ? this.nextBatchEvaluation : Infinity);
//     const rebuilding = this.pendingRebuild || (this.statistics.experiments?.includes("partial-rebuild") && this.statistics.maximumArea !== undefined
//       && this.statistics.evaluations >= this.nextRebuildEvaluation && (!this.bestEvaluation.feasible || this.focus.length > 0));
//     const batch = this.statistics.strategy !== "baseline" && this.statistics.evaluations >= this.nextBatchEvaluation
//       && !rebuilding && end - this.statistics.evaluations >= 32 ? this.layoutBatch(Math.min(512, end - this.statistics.evaluations)) : null;
//     if (batch) {
//       const previous = this.snapshot(), previousCost = this.bestEvaluation.cost;
//       checkBudget();
//       const gpu = this.layoutBackend && plannerLayoutBatchSize(this.poses.length, this.statistics.outline.width * this.statistics.outline.height, end - this.statistics.evaluations)
//         ? await this.layoutBackend.search(batch) : null;
//       const result = gpu ?? await this.cpuLayout.search(batch);
//       if (result) {
//         if (result.evaluations !== batch.chains * batch.parameters[4]!) throw new Error("布局尝试计数无效。");
//         this.statistics.evaluations += result.evaluations;
//         this.nextBatchEvaluation = this.statistics.evaluations + (this.statistics.strategy ? 1536 : 0);
//         if (result.states) {
//           if (!this.layoutStates || this.layoutStates.length < result.states.length) this.layoutStates = result.states.slice();
//           else this.layoutStates.set(result.states);
//         }
//         if (gpu) {
//           this.statistics.gpuEvaluations = (this.statistics.gpuEvaluations ?? 0) + result.evaluations;
//           this.statistics.gpuBatches = (this.statistics.gpuBatches ?? 0) + 1;
//           this.statistics.gpuKernelMs = (this.statistics.gpuKernelMs ?? 0) + result.kernelMs;
//         }
//         // 先结算已完成的批次，再处理暂停；Host 可保存准确的共享预算。
//         checkBudget();
//         for (const poses of result.poses) {
//           if (poses.length !== this.poses.length || poses.some(pose => !Number.isSafeInteger(pose.x)
//             || !Number.isSafeInteger(pose.y) || !ROTATIONS.includes(pose.rotation))) continue;
//           this.restorePoses(poses);
//           const evaluation = this.evaluate();
//           if (gpu) this.statistics.gpuCheckedLayouts = (this.statistics.gpuCheckedLayouts ?? 0) + 1;
//           if (evaluation.feasible) {
//             if (gpu) this.statistics.gpuFeasibleLayouts = (this.statistics.gpuFeasibleLayouts ?? 0) + 1;
//             this.pendingLayouts.push({ state: this.snapshot(), cost: evaluation.cost });
//           }
//           if ((evaluation.feasible && !this.bestEvaluation.feasible)
//             || (evaluation.feasible === this.bestEvaluation.feasible && evaluation.cost < this.bestEvaluation.cost)) {
//             this.best = this.snapshot(); this.bestEvaluation = evaluation;
//           }
//         }
//         this.restore(this.bestEvaluation.cost < previousCost ? this.best : previous); this.current = this.evaluate();
//         this.statistics.layoutBestCost = this.bestEvaluation.cost;
//         this.statistics.remainingConflicts = this.bestEvaluation.conflicts;
//         this.statistics.finalWireLength = this.bestEvaluation.wireLength;
//         this.pendingLayouts.sort((a, b) => a.cost - b.cost);
//         return this.takePendingLayout(checkBudget);
//       }
//     }
//     const repairEnabled = this.statistics.experiments?.includes("constraint-repair") === true;
//     let refreshRepairAt = this.statistics.evaluations;
//     while (this.statistics.evaluations < end && this.movable.length) {
//       checkBudget();
//       if (this.pendingRebuild || (this.statistics.experiments?.includes("partial-rebuild") && this.statistics.strategy === "compact" && this.statistics.maximumArea !== undefined && this.statistics.evaluations >= this.nextRebuildEvaluation
//         && (!this.bestEvaluation.feasible || this.focus.length > 0))) {
//         this.rebuild(end, checkBudget);
//         // AI-REMOVED 2026-09-30:
//         // Reason: 重建跨批次继续，完成时才安排下一次。Trigger: 重建批次饥饿。
//         // Evidence: 首轮 rebuildCompleted。Replacement: rebuild() 完成分支。
//         // Risk: Low。Human Review: Required。
//         // Original code: this.nextRebuildEvaluation = this.statistics.evaluations + 3000;
//         if (this.statistics.evaluations >= end) continue;
//       }
//       if (repairEnabled && this.statistics.evaluations >= refreshRepairAt) {
//         this.repairIssues = [];
//         this.current = this.evaluate(this.repairIssues);
//         const causes = new Set(this.repairIssues.flatMap(issue => issue.entityIds));
//         const affected = this.network.nodes.flatMap((node, index) => causes.has(node.entity.id) ? [index] : []);
//         this.repairFocus = this.movable.filter(index => affected.some(cause => index === cause
//           || areGridRectsIntersecting({ ...this.poses[cause]!, width: this.dimensions(cause).width + 2,
//             height: this.dimensions(cause).height + 2, x: this.poses[cause]!.x - 1, y: this.poses[cause]!.y - 1 },
//           { ...this.poses[index]!, ...this.dimensions(index) })));
//         refreshRepairAt = this.statistics.evaluations + 64;
//       }
//       const age = this.elapsedEvaluations + this.statistics.evaluations;
//       const progress = this.statistics.strategy === "baseline" ? age / this.coolingHorizon
//         : (age % this.coolingHorizon) / this.coolingHorizon;
//       const temperature = Math.max(this.statistics.evaluations < this.reheatUntil ? 5 : 0, this.profile.initialTemperature * Math.pow(this.profile.coolingRatio, progress));
//       this.statistics.evaluations++;
//   // AI-REMOVED 2026-09-16:
//   // Reason: 高密度升温/越界优先实验未改善 30×40 案例，收敛回已验证策略。
//   // Trigger: 赤铜矿缩小边界的有限调优。
//   // Evidence: 1789570650382-786895、1789570840695-788593。
//   // Replacement: 固定初温与布线失败邻域反馈。
//   // Risk: 不保证所有高密度案例成功。Human Review: Required。
//   // Original code:
//   //       const overflowNodes = this.current.conflicts.boundary > 0 ? this.movable.filter(index => {
//   //         const pose = this.poses[index]!, size = this.dimensions(index), bounds = this.statistics.outline;
//   //         return pose.x + size.width > bounds.width || pose.y + size.height > bounds.height || this.edges.some(edge => {
//   //           const port = edge.source === index ? this.port(index, edge.sourceKey) : edge.target === index ? this.port(index, edge.targetKey) : null;
//   //           return port !== null && (port.outside.x >= bounds.width || port.outside.y >= bounds.height);
//   //         });
//   //       }) : [];
//   //       const pool = overflowNodes.length && this.random() < 0.65 ? overflowNodes
//   //         : this.focus.length && this.random() < 0.65 ? this.focus : this.movable;
//       const focus = repairEnabled && this.repairFocus.length ? this.repairFocus : this.focus;
//       const pool = focus.length && this.random() < 0.65 ? focus : this.movable;
//       const index = pool[Math.floor(this.random() * pool.length)]!;
//       const previous = this.snapshot(this.previousState);
//       this.environmentPairs.forEach((pair, at) => { this.previousEnvironments[at] = pair.environment; });
//       const repair = repairEnabled && this.repairIssues.length > 0 && this.random() < 0.35
//         ? this.repairIssues[Math.floor(this.random() * this.repairIssues.length)] : undefined;
//       // 2026-10-21：端口分配是计费提案；全量评分只裁决，不再隐式重排。
//       if (!(this.random() < 0.25 && this.proposePorts(index)) && (!repair || !this.proposeRepair(repair))) this.propose(index, progress);
//       // 独立暗管与服务设备共同移动/旋转，保持已形成的局部供料关系；暗管自身仍可单独微调。
//       const moveTerminals = this.random() < 0.5;
//       for (const { parent, terminal } of moveTerminals ? this.localTerminals : []) {
//         // 2026-10-15：连续入口由边界整组算子移动，不能随单台消费者拆散。
//         if (this.boundary.has(terminal) && (this.network.request.options.warehousePortPlacement ?? "any") !== "any") continue;
//         const before = previous.poses[parent]!, after = this.poses[parent]!;
//         if (before.x === after.x && before.y === after.y && before.rotation === after.rotation) continue;
//         const child = this.poses[terminal]!, oldChild = previous.poses[terminal]!;
//         const turn = (after.rotation - before.rotation + 360) % 360;
//         const oldParentSize = this.geometry[parent]![before.rotation / 90]!;
//         const oldSize = this.geometry[terminal]![oldChild.rotation / 90]!;
//         const x = oldChild.x - before.x, y = oldChild.y - before.y;
//         child.x = after.x + (turn === 90 ? oldParentSize.height - y - oldSize.height : turn === 180 ? oldParentSize.width - x - oldSize.width : turn === 270 ? y : x);
//         child.y = after.y + (turn === 90 ? x : turn === 180 ? oldParentSize.height - y - oldSize.height : turn === 270 ? oldParentSize.width - x - oldSize.width : y);
//         child.rotation = ((oldChild.rotation + turn) % 360) as GridRotation;
//       }
//       for (const entry of this.boundary.entries) if (this.movable.includes(entry.index)) this.boundary.snap(entry.index, this.poses[entry.index]!);
//       // AI-REMOVED 2026-10-10:
//       // Reason: 中间布局的面约束必须进入评分，不能把渐进修复全部拦截。
//       // Trigger: 灼铜 54×11 第二片 3439 个局部提案中 3435 个被拒、接受数为零。
//       // Evidence: boundary-stagnation-probe.json；数值多链允许同类暂态。
//       // Replacement: evaluate 的边界罚分及可行性裁判、boundary-access 整组提案。
//       // Risk: 允许短期违规，交付条件仍要求零冲突；Human Review: Required。
//       // Original code:
//       // if (this.boundary.resolve(this.poses).violations) {
//       //   this.restore(previous);
//       //   if (this.statistics.evaluations % 128 === 0) await new Promise<void>(resolve => setTimeout(resolve, 0));
//       //   continue;
//       // }
//       // 订正 2026-10-10：上述硬门禁仅从 compact 移除；baseline 是保留历史轨迹的对照策略。
//       // AI-CORRECTION 2026-10-10：baseline 仍用于正式产线回退，规则修复必须覆盖它；仅保留策略差异。
//       // AI-REMOVED 2026-10-10:
//       // Reason: 自动回退不能重新启用阻断渐进修复的边界门禁。
//       // Trigger: 补齐停滞修复；Evidence: candidate.ts 在无种子且预算不少于 20000 时使用 baseline。
//       // Replacement: 下方共同评分与接受逻辑；Risk: baseline 轨迹变化；Human Review: Required。
//       // Original code:
//       // if (this.statistics.strategy === "baseline" && this.boundary.resolve(this.poses).violations) {
//       //   this.restore(previous);
//       //   if (this.statistics.evaluations % 128 === 0) await new Promise<void>(resolve => setTimeout(resolve, 0));
//       //   continue;
//       // }
//       const candidate = this.evaluate();
//       // 2026-09-30：可交付候选的保留独立于退火接受，避免合法但代理分较高的布局被遗漏。
//       if ((candidate.feasible && !this.bestEvaluation.feasible) || (candidate.feasible === this.bestEvaluation.feasible && candidate.cost < this.bestEvaluation.cost)) {
//         this.best = this.snapshot(); this.bestEvaluation = candidate;
//       }
//       if (Number.isFinite(candidate.cost) && (candidate.cost <= this.current.cost || this.random() < Math.exp((this.current.cost - candidate.cost) / temperature))) {
//         this.current = candidate; this.statistics.acceptedMoves++;
//         // AI-REMOVED 2026-09-30:
//         // Reason: 最佳可行快照不能依赖随机接受。Trigger: 用户要求继续改进密集布局搜索。
//         // Evidence: 合法提案可能因代理分较高被退火拒绝。Replacement: 上方独立保留快照。
//         // Risk: Low；仍须完整布线和真实验收。Human Review: Required。
//         // Original code:
//         // if ((candidate.feasible && !this.bestEvaluation.feasible) || (candidate.feasible === this.bestEvaluation.feasible && candidate.cost < this.bestEvaluation.cost)) {
//         //   this.best = this.snapshot(); this.bestEvaluation = candidate;
//         // }
//       } else {
//         this.restore(previous);
//         // 2026-10-16：评分会更新最近环境的缓存；拒绝姿态时必须同时回退绑定，防止下一步移动错误的覆盖组。
//         this.environmentPairs.forEach((pair, at) => { pair.environment = this.previousEnvironments[at]!; });
//       }
//       // AI-REMOVED 2026-10-13:
//       // Reason: 嵌套计时器等待限制单 Worker 吞吐，迫使创建更多堆。
//       // Trigger: 1GiB 内存与吞吐要求；Evidence: 浏览器调度契约，逐链/128 提案的计时器。
//       // Replacement: yieldPlannerTask；Risk: 必须验证协作取消；Human Review: Required
//       // Original code: if (this.statistics.evaluations % 128 === 0) await new Promise<void>(resolve => setTimeout(resolve, 0));
//       if (this.statistics.evaluations % 128 === 0) await yieldPlannerTask();
//     }
//     this.statistics.layoutBestCost = this.bestEvaluation.cost;
//     this.statistics.remainingConflicts = this.bestEvaluation.conflicts;
//     this.statistics.finalWireLength = this.bestEvaluation.wireLength;
//     return !this.pendingRebuild && this.bestEvaluation.feasible;
//   }
//
//   // AI-REMOVED 2026-10-11:
//   // Reason: 协议储存箱通电后周期提交，无需物理排空出口。
//   // Trigger: 用户要求允许中心放置且全部出口堵死。
//   // Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
//   // Replacement: None
//   // Risk: 旧任务必须重新验收；Human Review: Required。
//   // Original code:
//   // get drainPorts(): ReadonlyMap<string, readonly PlannerPort[]> {
//   //   return new Map(this.network.nodes.map((node, index) => [node.entity.id, this.stashDrainKeys[index]!.map(key => this.port(index, key))]));
//   // }
//   //
//   // get fixtures() { return [...this.drainPorts.values()].flatMap(ports => ports.flatMap(port =>
//   //   plannerDrainEntities(this.registry, port, `__eda_fixture_${port.entityId}_${port.groupIndex}_${port.portIndex}`))); }
//
//
//   get hasPendingLayouts(): boolean { return this.pendingLayouts.length > 0; }
//
//   // AI-REMOVED 2026-10-21:
//   // Reason: v37 整批观察窗口已撤回，该入口不再有调用方。
//   // Trigger: Windows 软饮 20M 仍为 31/32、无完整布线。
//   // Evidence: .temp/playwright-test/eda-adaptive-20261021/v37/。
//   // Replacement: 原 advance 内部有界重建和 evaluationLimit；Risk: Low；Human Review: Required。
//   // Original code:
//   // /** 有界重建跨 advance 分片完成；观察窗口不能把一个尚未完成的提案当成停滞。 */
//   // get hasPendingRebuild(): boolean { return this.pendingRebuild !== null; }
//
//   private takePendingLayout(checkBudget: () => void): boolean {
//     while (this.pendingLayouts.length) {
//       checkBudget();
//       this.restore(this.pendingLayouts.shift()!.state);
//       const evaluation = this.evaluate();
//       if (!evaluation.feasible) continue;
//       this.best = this.snapshot(); this.bestEvaluation = evaluation; this.current = evaluation;
//       this.statistics.remainingConflicts = evaluation.conflicts;
//       this.statistics.finalWireLength = evaluation.wireLength;
//       return true;
//     }
//     return false;
//   }
//
//   /** GPU 代理评分不承载规则真相；几何、端口和可重叠关系全部取自本次搜索快照。 */
//   private layoutBatch(budget: number): PlannerLayoutBatch | null {
//     const n = this.poses.length, { width, height } = this.statistics.outline;
//     const size = plannerLayoutBatchSize(n, width * height, budget, true);
//     // 环境覆盖、导入保真暂不在 GPU 代理评分范围；这些任务继续完整 CPU 搜索。
//     // 订正 2026-10-10：两个后端都包含环境、供电和固定设备约束；硬件尺寸限制只影响执行器。
//     if (!size || this.pendingRebuild) return null;
//     const geometry: number[] = [], edges: number[] = [], overlaps: number[] = [];
//     const entries = new Map(this.boundary.entries.map(entry => [entry.index, entry]));
//     const directions = ["NORTH", "EAST", "SOUTH", "WEST"];
//     const gases = [...new Set(this.network.nodes.flatMap(node => [node.recipe?.requiredEnvironmentAnyOf?.[0], node.recipe?.environmentOutput?.itemId].filter((id): id is string => !!id)))];
//     const definitions = [...new Set(this.network.nodes.map(node => node.definition.id))];
//     const moveParents = new Map(this.environmentPairs.map(pair => [pair.device, pair.environment]));
//     // 数值后端使用一层刚性变换；终端挂到消费者所属的环境根，避免只移动设备却留下暗管。
//     for (const { parent, terminal } of this.localTerminals) moveParents.set(terminal, moveParents.get(parent) ?? parent);
//     for (let i = 0; i < n; i++) for (let turn = 0; turn < 4; turn++) {
//       const dimension = this.geometry[i]![turn]!, entry = entries.get(i);
//       // AI-REMOVED 2026-10-11:
//       // Reason: 协议储存箱通电后周期提交，无需物理排空出口。
//       // Trigger: 用户要求允许中心放置且全部出口堵死。
//       // Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
//       // Replacement: None
//       // Risk: 旧任务必须重新验收；Human Review: Required。
//       // Original code:
//       // const drains = this.stashDrainKeys[i]!.flatMap(key => {
//       //   const port = dimension.ports.get(key)!;
//       //   return [port.outside.x, port.outside.y, port.outside.x * 2 - port.cell.x, port.outside.y * 2 - port.cell.y];
//       // });
//       // if (drains.length > 32) return null;
//
//       const start = geometry.length;
//       geometry.push(dimension.width, dimension.height, entry ? directions.indexOf(entry.geometry[turn]!.edge) : -1,
//         entry?.kind === "warehouse" ? 1 : entry?.kind === "belt" ? 2 : 0, this.blockedKinds[i]!, 0,
//         (moveParents.get(i) ?? -1) + 1,
//         Number(this.focus.includes(i)), ...Array<number>(32).fill(0));
//       geometry.push(...Array<number>(PLANNER_LAYOUT_GEOMETRY_STRIDE - 40).fill(0));
//       const node = this.network.nodes[i]!, entity = { ...node.entity, position: { x: 0, y: 0 }, rotation: ROTATIONS[turn]! };
//       const noNear = node.definition.placementBehaviors.find(rule => rule.type === "no-near-same-entity");
//       geometry[start + 72] = node.entity.definitionId === "unloader_1" ? 1 : node.entity.definitionId === "loader_1" ? 2 : 0;
//       geometry[start + 73] = this.network.request.options.warehousePortPlacement === "continuous" ? 1 : this.network.request.options.warehousePortPlacement === "full-side" ? 2 : 0;
//       geometry[start + 74] = (this.statistics.outline.warehouseSide ?? -1) + 1;
//       // 2026-10-16：软通道代价由 CPU 完整评分与数值后端共同使用，避免初排空隙在退火中消失。
//       geometry[start + 75] = this.corridorNodes[i] ? this.profile.routingClearance : 0;
//       geometry[start + 40] = Number(this.fixedNodeIds.has(node.entity.id));
//       geometry[start + 41] = noNear?.type === "no-near-same-entity" ? noNear.range : 0;
//       geometry[start + 42] = definitions.indexOf(node.definition.id);
//       geometry[start + 43] = Number(this.powerTargets[i]);
//       const power = resolvePowerRangeGridRect({ entity, definition: node.definition });
//       if (power) [Math.floor(power.x), Math.floor(power.y), Math.ceil(power.x + power.width) - Math.floor(power.x), Math.ceil(power.y + power.height) - Math.floor(power.y)].forEach((value, at) => geometry[start + 44 + at] = value);
//       const gas = node.recipe?.environmentOutput;
//       geometry[start + 48] = gas ? gases.indexOf(gas.itemId) + 1 : 0;
//       geometry[start + 49] = node.recipe?.requiredEnvironmentAnyOf?.[0] ? gases.indexOf(node.recipe.requiredEnvironmentAnyOf?.[0]) + 1 : 0;
//       if (gas) {
//         const range = resolveGasDiffusionRangeGridRect({ entity, definition: node.definition, rangeId: gas.rangeId })!;
//         [Math.ceil(range.x), Math.ceil(range.y), Math.floor(range.x + range.width) - Math.ceil(range.x), Math.floor(range.y + range.height) - Math.ceil(range.y)].forEach((value, at) => geometry[start + 50 + at] = value);
//       }
//       // AI-REMOVED 2026-10-11:
//       // Reason: 协议储存箱通电后周期提交，无需物理排空出口。
//       // Trigger: 用户要求允许中心放置且全部出口堵死。
//       // Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
//       // Replacement: None
//       // Risk: 旧任务必须重新验收；Human Review: Required。
//       // Original code:
//       // for (let at = 0; at < drains.length / 2; at++) geometry[start + 56 + at] = at % 2 === 0
//       //   ? plannerObstacleMask(this.registry, this.registry.queries.resolveLogisticsDefinitionId("belt", "straight"))
//       //   : plannerObstacleMask(this.registry, "cheat_infinite_solid");
//
//     }
//     for (const edge of this.edges) {
//       const kind = this.geometry[edge.source]![0]!.ports.get(edge.sourceKey)!.kind === "belt" ? 1 : 2;
//       edges.push(edge.source, edge.target, kind, edge.minimumCells, Math.ceil(edge.weight + (this.penalties.get(edge.penaltyKey) ?? 0)),
//         Number(this.logistics[edge.source]! || this.logistics[edge.target]!), 0, 0);
//       for (const [node, key] of [[edge.source, edge.sourceKey], [edge.target, edge.targetKey]] as const) {
//         for (let turn = 0; turn < 4; turn++) {
//           const port = this.geometry[node]![turn]!.ports.get(key)!;
//           edges.push(port.outside.x, port.outside.y, port.cell.x, port.cell.y);
//         }
//       }
//     }
//     for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
//       overlaps.push(Number(allowsPlannerOverlap(this.registry, this.network.nodes[i]!.definition, this.network.nodes[j]!.definition)));
//     }
//     return { chains: size.chains,
//       parameters: new Int32Array([n, this.edges.length, width, height, size.steps,
//         (Math.imul(this.statistics.seed, 2654435761) + Math.imul(this.statistics.evaluations, 1013904223)) >>> 0,
//         8000, this.network.request.options.warehouseBus === "straight" ? 1 : this.network.request.options.warehouseBus === "corner" ? 2 : 3, 1, 0]),
//       geometry: new Int32Array(geometry), edges: new Int32Array(edges), overlaps: new Int32Array(overlaps),
//       poses: new Int32Array(this.poses.flatMap(pose => [pose.x, pose.y, pose.rotation / 90])), states: this.layoutStates };
//   }
//
//   /** 拿走冲突设备与近邻，保留其他设备；每个重放位置都计入当前批次的共享预算。 */
//   private rebuild(end: number, checkBudget: () => void): void {
//     if (!this.pendingRebuild) {
//       const previous = this.snapshot();
//       this.restore(this.best);
//       const issues: PlannerLayoutIssue[] = [];
//       this.evaluate(issues);
//       const issue = issues[Math.floor(this.random() * issues.length)];
//       const causes = issue ? this.network.nodes.flatMap((node, index) => issue.entityIds.includes(node.entity.id) ? [index] : []) : this.focus;
//       const anchors = causes.length ? causes : this.movable;
//       const group = this.movable.filter(index => causes.includes(index));
//       const distance = (index: number) => Math.min(...anchors.map(anchor => Math.abs(this.poses[index]!.x - this.poses[anchor]!.x)
//         + Math.abs(this.poses[index]!.y - this.poses[anchor]!.y) - (this.neighbors[anchor]!.includes(index) ? 4 : 0)));
//       const size = Math.max(group.length, 3 + Math.floor(this.random() * 3));
//       for (const index of [...this.movable].sort((a, b) => distance(a) - distance(b))) {
//         if (group.length >= size) break;
//         if (!group.includes(index)) group.push(index);
//       }
//       // 环境与局部源汇随所属设备一起重建，仍由完整评分和后续真实布线验收。
//       for (const pair of [...this.environmentPairs.map(pair => [pair.device, pair.environment] as const),
//         ...this.localTerminals.map(pair => [pair.parent, pair.terminal] as const)]) {
//         if (pair.some(index => group.includes(index))) for (const index of pair) {
//           if (!group.includes(index) && this.movable.includes(index)) group.push(index);
//         }
//       }
//       const wires = this.wires.map((wire, index) => ({ ...wire,
//         source: this.port(this.edges[index]!.source, this.edges[index]!.sourceKey),
//         target: this.port(this.edges[index]!.target, this.edges[index]!.targetKey) }));
//       this.statistics.rebuildAttempts = (this.statistics.rebuildAttempts ?? 0) + 1;
//       // AI-REMOVED 2026-09-30:
//       // Reason: 批次上限不应丢弃未完成重建。Trigger: 首轮百万实验发现重建饥饿。
//       // Evidence: 固定 750 提案批次小于局部位置枚举工作量。
//       // Replacement: 下方单游标分批消费，共享总预算。Risk: Low。Human Review: Required。
//       // Original code:
//       // const poses = constructCompactLayout(this.registry, this.network, wires, this.statistics.outline,
//       //   Math.floor(this.random() * 0x7fffffff), () => {
//       //     checkBudget();
//       //     if (this.statistics.evaluations >= end) return false;
//       //     this.statistics.evaluations++;
//       //     this.statistics.rebuildEvaluations = (this.statistics.rebuildEvaluations ?? 0) + 1;
//       //     return true;
//       //   }, { poses: this.poses, movable: group });
//       const iterator = compactLayoutProposals(this.registry, this.network, wires, this.statistics.outline,
//         Math.floor(this.random() * 0x7fffffff), { poses: this.poses, movable: group });
//       this.pendingRebuild = { iterator, next: iterator.next(), previous };
//     }
//     const pending = this.pendingRebuild;
//     while (!pending.next.done && this.statistics.evaluations < end) {
//       checkBudget();
//       this.statistics.evaluations++;
//       this.statistics.rebuildEvaluations = (this.statistics.rebuildEvaluations ?? 0) + 1;
//       pending.next = pending.iterator.next();
//     }
//     if (!pending.next.done) return;
//     const poses = pending.next.value;
//     this.pendingRebuild = null;
//     this.nextRebuildEvaluation = this.statistics.evaluations + 3000;
//     if (poses) {
//       this.statistics.rebuildCompleted = (this.statistics.rebuildCompleted ?? 0) + 1;
//       this.restorePoses(poses);
//       const candidate = this.evaluate();
//       if ((candidate.feasible && !this.bestEvaluation.feasible)
//         || (candidate.feasible === this.bestEvaluation.feasible && candidate.cost < this.bestEvaluation.cost)) {
//         this.best = this.snapshot(); this.bestEvaluation = candidate; this.current = candidate;
//         this.statistics.rebuildImprovements = (this.statistics.rebuildImprovements ?? 0) + 1;
//         this.reheatUntil = this.statistics.evaluations + 500;
//         if (this.layoutStates) {
//           this.layoutStates[1] = 0;
//           this.layoutStates.set(this.poses.flatMap(pose => [pose.x, pose.y, pose.rotation / 90]), 2);
//         }
//         return;
//       }
//     }
//     this.restore(pending.previous);
//     this.current = this.evaluate();
//   }
//
//   /** 失败报告只观察最优姿态，保留当前上坡状态、实体配置和未完成重建。 */
//   snapshotBest(includeEntities = true) {
//     const previous = this.snapshot();
//     try {
//       this.restore(this.best);
//       if (this.statistics.diagnostics || this.statistics.summary) {
//         const issues: PlannerLayoutIssue[] = [];
//         const evaluation = this.evaluate(issues);
//         if (this.statistics.diagnostics) this.statistics.diagnostics.lastLayout = { evaluation: this.statistics.evaluations,
//           feasible: evaluation.feasible, cost: evaluation.cost, issues, conflicts: evaluation.conflicts };
//         if (this.statistics.summary) for (const issue of issues) {
//           if (this.statistics.summary.layoutIssues[issue.kind] !== undefined) continue;
//           const entities = issue.entityIds.slice(0, 2).map(id => {
//             const node = this.network.nodes.find(entry => entry.entity.id === id);
//             return node ? `${node.entity.definitionId}:${id}` : id;
//           }).join(",");
//           this.statistics.summary.layoutIssues[issue.kind] = compactPlannerFailureMessage(
//             `${entities}${issue.position ? ` @${issue.position.x},${issue.position.y}` : ""}; amount=${issue.amount}`);
//         }
//       }
//       if (!includeEntities) return [];
//       return this.network.nodes.map((node, index) => {
//         const pose = this.best.poses[index]!;
//         return structuredClone({ ...node.entity, position: { x: pose.x, y: pose.y }, rotation: pose.rotation });
//       });
//     } finally {
//       this.restore(previous);
//       this.current = this.evaluate();
//     }
//   }
//
//   applyBest(): void {
//     this.restore(this.best);
//     const issues: PlannerLayoutIssue[] | undefined = this.statistics.diagnostics ? [] : undefined;
//     this.current = this.evaluate(issues);
//     if (issues && this.statistics.diagnostics) this.statistics.diagnostics.lastLayout = {
//       evaluation: this.statistics.evaluations, feasible: this.current.feasible, cost: this.current.cost,
//       issues, conflicts: this.current.conflicts,
//     };
//     this.statistics.finalWireLength = this.current.wireLength;
//     for (const [index, node] of this.network.nodes.entries()) {
//       const pose = this.poses[index]!;
//       node.entity.position = { x: pose.x, y: pose.y }; node.entity.rotation = pose.rotation;
//     }
//     for (const [index, wire] of this.wires.entries()) {
//       const edge = this.edges[index]!;
//       this.wires[index] = { ...wire, source: this.port(edge.source, edge.sourceKey), target: this.port(edge.target, edge.targetKey) };
//     }
//     // 2026-10-23：本次应用的连接图不随端口身份或配置变化，每次应用只构建一次。
//     const appliedGraph = this.junctionPorts.length ? buildLayoutGraph(this.network.nodes.map(entry => entry.entity.id),
//       this.wires.map(entry => ({ from: entry.source.entityId, to: entry.target.entityId }))) : undefined;
//     for (const junction of this.junctionPorts) {
//       const node = this.network.nodes[junction.node]!;
//       for (const key of junction.keys) restrictPort(this.registry, node, this.port(junction.node, key), []);
//       for (const index of junction.edges) {
//         const wire = this.wires[index]!, port = junction.source ? wire.source : wire.target;
//         restrictPort(this.registry, node, port, wire.itemIds);
//         if (junction.source) {
//           const graph = appliedGraph!;
//           const group = graph.groupIndexByNodeId.get(node.entity.id)!;
//           node.entity.config[`portGroups[${port.groupIndex}].ports[${port.portIndex}].priorityGroup`] =
//             this.registry.queries.resolveLogisticsRole(node.definition.id) !== "splitter" && graph.groups[group]!.cyclic
//               && graph.groupIndexByNodeId.get(wire.target.entityId) !== group ? 5 : 1;
//         }
//       }
//     }
//   }
//
//   penalize(sourceId: string, targetId: string): void {
//     const key = `${sourceId}/${targetId}`;
//     this.penalties.set(key, (this.penalties.get(key) ?? 0) + this.profile.routeFeedbackWeight);
//     const endpoints = this.network.nodes.flatMap((node, index) => node.entity.id === sourceId || node.entity.id === targetId ? [index] : []);
//     this.focus = this.movable.filter(index => endpoints.some(endpoint => index === endpoint
//       || Math.abs(this.poses[index]!.x - this.poses[endpoint]!.x) + Math.abs(this.poses[index]!.y - this.poses[endpoint]!.y) < 9));
//     this.reheatUntil = this.statistics.evaluations + 500;
//     this.current = this.evaluate(); this.bestEvaluation = this.current; this.best = this.snapshot();
//   }
//
//   /** 只产生一个待评价提案；接受、回退及计数仍由 advance 的共同路径负责。 */
//   private proposeRepair(issue: PlannerLayoutIssue): boolean {
//     if (issue.kind === "boundary-access") {
//       try {
//         this.restorePoses(this.boundary.arrange(Math.floor(this.random() * 4), { poses: this.poses, movable: new Set(this.movable) }));
//         return true;
//       } catch (error) {
//         if (!(error instanceof PlannerCandidateError)) throw error;
//         return false;
//       }
//     }
//     const indices = issue.entityIds.map(id => this.network.nodes.findIndex(node => node.entity.id === id)).filter(index => index >= 0);
//     const movable = indices.filter(index => this.movable.includes(index));
//     if (!movable.length) return false;
//     const index = movable[Math.floor(this.random() * movable.length)]!, pose = this.poses[index]!, size = this.dimensions(index);
//     let dx = 0, dy = 0;
//     if (["minimum-coordinate", "body-boundary", "port-minimum-coordinate", "port-boundary"].includes(issue.kind)) {
//       const minX = 0;
//       const minY = 0;
//       let left = pose.x - minX, top = pose.y - minY;
//       let right = pose.x + size.width - this.statistics.outline.width, bottom = pose.y + size.height - this.statistics.outline.height;
//       for (const edge of this.edges) {
//         const key = edge.source === index ? edge.sourceKey : edge.target === index ? edge.targetKey : undefined;
//         if (key === undefined) continue;
//         const point = this.port(index, key).outside;
//         left = Math.min(left, point.x - Math.max(0, minX - 1)); top = Math.min(top, point.y - Math.max(0, minY - 1));
//         right = Math.max(right, point.x + 1 - this.statistics.outline.width); bottom = Math.max(bottom, point.y + 1 - this.statistics.outline.height);
//       }
//       dx = left < 0 ? -left : right > 0 ? -right : 0;
//       dy = top < 0 ? -top : bottom > 0 ? -bottom : 0;
//     } else if (issue.kind === "environment-coverage") {
//       const pair = this.environmentPairs.find(pair => indices.includes(pair.device) && indices.includes(pair.environment));
//       if (!pair) return false;
//       const environment = this.network.nodes[pair.environment]!, environmentPose = this.poses[pair.environment]!;
//       const range = resolveGasDiffusionRangeGridRect({ entity: { ...environment.entity, position: environmentPose, rotation: environmentPose.rotation },
//         definition: environment.definition, rangeId: environment.recipe!.environmentOutput!.rangeId })!;
//       const device = this.poses[pair.device]!, dimensions = this.dimensions(pair.device);
//       dx = Math.max(0, range.x - device.x) - Math.max(0, device.x + dimensions.width - range.x - range.width);
//       dy = Math.max(0, range.y - device.y) - Math.max(0, device.y + dimensions.height - range.y - range.height);
//       if (index === pair.environment) { dx = -dx; dy = -dy; }
//     } else if (issue.kind === "power-coverage") {
//       const [device, provider] = indices;
//       if (device === undefined || provider === undefined) return false;
//       const node = this.network.nodes[provider]!, supply = this.poses[provider]!;
//       const range = resolvePowerRangeGridRect({ entity: { ...node.entity, position: supply, rotation: supply.rotation }, definition: node.definition });
//       if (!range) return false;
//       const position = this.poses[device]!, dimensions = this.dimensions(device);
//       dx = Math.max(0, range.x - position.x - dimensions.width + 1) - Math.max(0, position.x - range.x - range.width + 1);
//       dy = Math.max(0, range.y - position.y - dimensions.height + 1) - Math.max(0, position.y - range.y - range.height + 1);
//       if (index === provider) { dx = -dx; dy = -dy; }
//     } else if (issue.kind === "body-overlap") {
//       const other = indices.find(other => other !== index);
//       if (other === undefined) return false;
//       const position = this.poses[other]!, dimensions = this.dimensions(other);
//       if (!areGridRectsIntersecting({ ...pose, ...size }, { ...position, ...dimensions })) return false;
//       const shifts = [{ x: position.x - pose.x - size.width, y: 0 }, { x: position.x + dimensions.width - pose.x, y: 0 },
//         { x: 0, y: position.y - pose.y - size.height }, { x: 0, y: position.y + dimensions.height - pose.y }];
//       shifts.sort((a, b) => Math.abs(a.x) + Math.abs(a.y) - Math.abs(b.x) - Math.abs(b.y));
//       ({ x: dx, y: dy } = shifts[0]!);
//     } else return false;
//     if (dx !== 0 && dy !== 0) { if (this.random() < 0.5) dx = 0; else dy = 0; }
//     pose.x += dx; pose.y += dy;
//     return dx !== 0 || dy !== 0;
//   }
//
//   private propose(index: number, progress: number): void {
//     // AI-REMOVED 2026-10-10:
//     // Reason: 整组提案应复用已有边界算子，不额外打断所有设备的局部提案。
//     // Trigger: 全局修复改变可行产线续搜轨迹，12500 次内未能完成布线。
//     // Evidence: continuation-failure.json；共享边界算子对照在 5048 次内通过缩边验收。
//     // Replacement: 下方取消策略限制的边界整组提案；Risk: baseline 轨迹变化；Human Review: Required。
//     // Original code:
//     // // 面约束是共同布局规则；默认产线与 baseline 回退也需要整组迁移来修复暂态。
//     // // 保留单体渐进修复机会，整组提案仍走 advance 的共同评分、接受和预算计数。
//     // const boundaryViolations = this.boundary.resolve(this.poses).violations;
//     // if (boundaryViolations && this.random() < 0.35 && this.proposeRepair({ kind: "boundary-access", amount: boundaryViolations,
//     //   entityIds: this.boundary.entries.map(entry => this.network.nodes[entry.index]!.entity.id) })) return;
//     // 订正 2026-10-10：两种策略共用修复算子；baseline 缺少 compact 的成组探索，
//     // 因而只在面约束违规时采用既有约束修复概率，合法布局继续单体精修。
//     if (this.statistics.strategy === "baseline" && this.boundary.resolve(this.poses).violations
//       && this.random() < 0.35 && this.proposeRepair({ kind: "boundary-access", amount: 1,
//         entityIds: this.boundary.entries.map(entry => this.network.nodes[entry.index]!.entity.id) })) return;
//     const pose = this.poses[index]!, mode = this.random();
//     const origin = { ...pose };
//     if (this.boundary.has(index)) {
//       // 连续直线入口以整排平移、同类换位或整组换边探索，保留所有口位排列而避免单体断开。
//       const warehouse = this.boundary.entries.filter(entry => entry.kind === "warehouse");
//       if (this.network.request.options.warehouseBus === "straight"
//         && (this.network.request.options.warehousePortPlacement ?? "any") !== "any"
//         && warehouse.some(entry => entry.index === index) && warehouse.every(entry => this.movable.includes(entry.index))) {
//         if (this.boundary.resolve(this.poses).violations || mode < 0.15) {
//           if (this.proposeRepair({ kind: "boundary-access", amount: 1,
//             entityIds: warehouse.map(entry => this.network.nodes[entry.index]!.entity.id) })) return;
//         } else if (mode < 0.6) {
//           const peers = warehouse.filter(entry => this.network.nodes[entry.index]!.definition.id === this.network.nodes[index]!.definition.id);
//           const other = peers[Math.floor(this.random() * peers.length)]!.index;
//           const next = { ...this.poses[other]! };
//           Object.assign(this.poses[other]!, pose); Object.assign(pose, next);
//           return;
//         } else {
//           const entry = warehouse.find(entry => entry.index === index)!;
//           const edge = entry.geometry[pose.rotation / 90]!.edge;
//           const axis = edge === "NORTH" || edge === "SOUTH" ? "x" : "y";
//           const side = axis === "x" ? "width" : "height";
//           const first = Math.min(...warehouse.map(entry => this.poses[entry.index]![axis]));
//           const last = Math.max(...warehouse.map(entry => this.poses[entry.index]![axis] + this.dimensions(entry.index)[side]));
//           const shift = Math.max(-first, Math.min(this.statistics.outline[side] - last,
//             (this.random() < 0.5 ? -1 : 1) * (this.random() < progress ? 1 : 3)));
//           for (const entry of warehouse) this.poses[entry.index]![axis] += shift;
//           return;
//         }
//       }
//       // 默认搜索与 baseline 回退共用整组迁移，完整评分、接受和计费仍由 advance 处理。
//       // 2026-10-15：连续口已断开时增加共同修复机会；合法布局仍保留原有整组探索频率。
//       if (this.statistics.strategy === "compact" && mode < ((this.network.request.options.warehousePortPlacement ?? "any") !== "any"
//         && this.boundary.resolve(this.poses).violations ? 0.35 : 0.08) && this.proposeRepair({
//         kind: "boundary-access", amount: 1, entityIds: this.boundary.entries.map(entry => this.network.nodes[entry.index]!.entity.id),
//       })) return;
//       if (mode < 0.35) {
//         const choices = this.boundary.proposals(index);
//         const next = choices[Math.floor(this.random() * choices.length)];
//         if (next) Object.assign(pose, next);
//       } else {
//         const step = this.random() < progress ? 1 : 3;
//         pose.x += this.random() < 0.5 ? step : -step;
//         pose.y += this.random() < 0.5 ? step : -step;
//         this.boundary.snap(index, pose);
//       }
//       return;
//     }
//     if (this.statistics.strategy === "compact" && this.random() < (this.environmentPairs.some(pair => pair.device === index || pair.environment === index) ? 0.65 : 0.18)) {
//       // 每次重新从连接邻域取组，允许拆分与重新组合，不把初始聚类变成永久宏块。
//       // 2026-10-16：部分整组动作沿实际覆盖关系取组，旋转时也保持环境与消费者的相对几何；单体和连接邻域动作继续独立探索。
//       const environment = this.environmentPairs.find(pair => pair.device === index || pair.environment === index)?.environment;
//       const covered = environment === undefined ? [] : [environment,
//         ...this.environmentPairs.filter(pair => pair.environment === environment).map(pair => pair.device)];
//       const preserveEnvironment = covered.length > 1 && covered.every(member => this.movable.includes(member)) && this.random() < 0.65;
//       const group = preserveEnvironment ? covered : [index];
//       const limit = preserveEnvironment ? group.length : 2 + Math.floor(this.random() * 4);
//       for (let cursor = 0; cursor < group.length && group.length < limit; cursor++) {
//         for (const neighbor of this.neighbors[group[cursor]!]!) {
//           if (!group.includes(neighbor) && this.movable.includes(neighbor)
//             && (!this.boundary.has(neighbor) || (this.network.request.options.warehousePortPlacement ?? "any") === "any")
//             && this.random() < 0.65) group.push(neighbor);
//           if (group.length >= limit) break;
//         }
//       }
//       const left = Math.min(...group.map(member => this.poses[member]!.x));
//       const top = Math.min(...group.map(member => this.poses[member]!.y));
//       const bottom = Math.max(...group.map(member => this.poses[member]!.y + this.dimensions(member).height));
//       const rotate = this.random() < 0.3;
//       const dx = this.random() < 0.5 ? (this.random() < 0.65 ? -1 : 1) : 0;
//       const dy = dx ? 0 : (this.random() < 0.65 ? -1 : 1);
//       for (const member of group) {
//         const current = this.poses[member]!, oldX = current.x, oldY = current.y, height = this.dimensions(member).height;
//         current.x = rotate ? left + bottom - oldY - height : oldX + dx;
//         current.y = rotate ? top + oldX - left : oldY + dy;
//         if (rotate) current.rotation = ((current.rotation + 90) % 360) as GridRotation;
//       }
//       return;
//     }
//     if (this.statistics.strategy === "compact" && this.random() < 0.06) {
//       // 存取线的几何槽位固定，同尺寸取货口可交换槽位，供料配对随布局变化。
//       // AI-CORRECTION 2026-10-05：槽位改为四边约束下可移动，交换位置时同时交换朝向。
//       const docks = this.boundary.entries.map(entry => entry.index).filter(member => this.movable.includes(member)
//         && this.network.nodes[member]!.definition.id === "unloader_1");
//       if (docks.length > 1) {
//         const a = docks[Math.floor(this.random() * docks.length)]!, b = docks[Math.floor(this.random() * docks.length)]!;
//         [this.poses[a]!.x, this.poses[b]!.x] = [this.poses[b]!.x, this.poses[a]!.x];
//         [this.poses[a]!.y, this.poses[b]!.y] = [this.poses[b]!.y, this.poses[a]!.y];
//         [this.poses[a]!.rotation, this.poses[b]!.rotation] = [this.poses[b]!.rotation, this.poses[a]!.rotation];
//         return;
//       }
//     }
//     // AI-REMOVED 2026-09-16:
//     // Reason: 供电桩改为布线后从合法空位生成，不再参与退火。
//     // Trigger: 初排桩数与位置锁死布局并阻挡物流。
//     // Evidence: 1789569174504-774676 与 1789569625663-777721。
//     // Replacement: support.placePower，由 candidate.ts 在完整布线后调用。
//     // Risk: 无合法桩位时拒绝候选。Human Review: Required。
//     // Original code:
//     // if (this.network.nodes[index]!.definition.powerRange !== undefined) {
//     // const ranges = this.network.nodes.flatMap((node, i) => node.definition.powerRange === undefined ? [] : [resolvePowerRangeGridRect({
//     // entity: { ...node.entity, position: this.poses[i]!, rotation: this.poses[i]!.rotation }, definition: node.definition })!]);
//     // const consumers = this.network.nodes.flatMap((node, i) => node.definition.requiresPower ? [i] : []);
//     // const uncovered = consumers.filter(i => !ranges.some(range => areGridRectsIntersecting(range, { ...this.poses[i]!, ...this.dimensions(i) })));
//     // const targets = uncovered.length ? uncovered : consumers;
//     // if (!targets.length) return;
//     // const target = targets[Math.floor(this.random() * targets.length)]!;
//     // const rect = this.dimensions(target), center = this.poses[target]!;
//     // pose.x = Math.round(center.x + rect.width / 2 - 1) + Math.floor(this.random() * 9) - 4;
//     // pose.y = Math.round(center.y + rect.height / 2 - 1) + Math.floor(this.random() * 9) - 4;
//     // return;
//     // }
//     if (this.random() < this.profile.compactionProbability) {
//       if (this.random() < 0.65) {
//         // 对 3–6 个相邻实体重新组合次序，越过单设备平移无法穿越的密集局部。
//         // 订正 2026-09-17：constraint-repair 实验优先选择违例相关实体，实验分组不保证两两相邻。
//         const distance = (other: number) => Math.abs(this.poses[other]!.x - pose.x) + Math.abs(this.poses[other]!.y - pose.y)
//           - (this.neighbors[index]!.includes(other) ? 4 : 0) - (this.repairFocus.includes(other) ? 100 : 0);
//         const group = [...this.movable].sort((a, b) => distance(a) - distance(b)).slice(0, 3 + Math.floor(this.random() * 4));
//         const positive = group.map((_, local) => local).sort((a, b) => this.poses[group[a]!]!.y - this.poses[group[b]!]!.y
//           || this.poses[group[a]!]!.x - this.poses[group[b]!]!.x);
//         const negative = group.map((_, local) => local).sort((a, b) => this.poses[group[a]!]!.x - this.poses[group[b]!]!.x
//           || this.poses[group[b]!]!.y - this.poses[group[a]!]!.y);
//         const order = this.random() < .5 ? positive : negative;
//         const a = Math.floor(this.random() * order.length), b = Math.floor(this.random() * order.length);
//         [order[a], order[b]] = [order[b]!, order[a]!];
//         const x = Math.min(...group.map(member => this.poses[member]!.x));
//         const y = Math.min(...group.map(member => this.poses[member]!.y));
//         const packed = compactSequencePair(group.map(member => this.dimensions(member)), positive, negative, this.profile.initialClearance);
//         group.forEach((member, local) => { this.poses[member]!.x = x + packed[local]!.x; this.poses[member]!.y = y + packed[local]!.y; });
//         return;
//       }
//       // 局部压紧：整组按当前相对次序沿一轴平移，保留固定存取线。
//       // AI-CORRECTION 2026-10-05：存取线已移至盒外，压紧后统一重新锚定边界口位。
//       const horizontal = this.random() < 0.5;
//       const axis = horizontal ? "x" : "y";
//       const dimension = horizontal ? "width" : "height";
//       const cross = horizontal ? "y" : "x";
//       const crossDimension = horizontal ? "height" : "width";
//       const ordered = [...this.movable].sort((a, b) => this.poses[a]![axis] - this.poses[b]![axis]);
//       const settled: number[] = [];
//       for (const current of ordered) {
//         const position = this.poses[current]!, size = this.dimensions(current);
//         let lower = 0;
//         for (const other of settled) {
//           const previous = this.poses[other]!, previousSize = this.dimensions(other);
//           if (position[cross] < previous[cross] + previousSize[crossDimension] && previous[cross] < position[cross] + size[crossDimension]) {
//             lower = Math.max(lower, previous[axis] + previousSize[dimension] + this.profile.initialClearance);
//           }
//         }
//         position[axis] = Math.min(position[axis], lower);
//         settled.push(current);
//       }
//       return;
//     }
//     if (mode < 0.16) pose.rotation = ROTATIONS[Math.floor(this.random() * 4)]!;
//     else if (mode < 0.26) {
//       const other = this.movable[Math.floor(this.random() * this.movable.length)]!;
//       if (other === index) return;
//       const second = this.poses[other]!;
//       [pose.x, second.x] = [second.x, pose.x]; [pose.y, second.y] = [second.y, pose.y];
//     } else if (mode < 0.26 + this.profile.portAlignmentProbability && this.neighbors[index]!.length) {
//       const edges = this.edges.filter(edge => edge.source === index || edge.target === index);
//       const edge = edges[Math.floor(this.random() * edges.length)]!;
//       const upstream = edge.source === index;
//       const other = this.port(upstream ? edge.target : edge.source, upstream ? edge.targetKey : edge.sourceKey);
//       const ownKey = upstream ? edge.sourceKey : edge.targetKey;
//       const rotation = ROTATIONS.find(rotation => this.geometry[index]![rotation / 90]!.ports.get(ownKey)!.edge === opposite(other.edge))!;
//       const local = this.geometry[index]![rotation / 90]!.ports.get(ownKey)!;
//       const canTouch = this.registry.queries.isGeneralLogisticsDevice(this.network.nodes[edge.source]!.definition.id)
//         || this.registry.queries.isGeneralLogisticsDevice(this.network.nodes[edge.target]!.definition.id);
//       const gap = Math.max(edge.minimumCells, canTouch ? 0 : 1) + Math.floor(this.random() * 3);
//       pose.rotation = rotation;
//       pose.x = other.outside.x + (other.outside.x - other.cell.x) * gap - local.cell.x;
//       pose.y = other.outside.y + (other.outside.y - other.cell.y) * gap - local.cell.y;
//     } else if (mode < 0.7 && this.neighbors[index]!.length) {
//       const neighbor = this.poses[this.neighbors[index]![Math.floor(this.random() * this.neighbors[index]!.length)]!]!;
//       pose.x = neighbor.x + Math.floor(this.random() * 15) - 7;
//       pose.y = neighbor.y + Math.floor(this.random() * 15) - 7;
//     } else if (mode < 0.78) {
//       pose.x = Math.floor(this.random() * this.statistics.outline.width);
//       pose.y = Math.floor(this.random() * this.statistics.outline.height);
//     } else {
//       const step = this.random() < progress ? 1 : 3;
//       if (this.random() < 0.5) pose.x += this.random() < 0.5 ? step : -step;
//       else pose.y += this.random() < 0.5 ? step : -step;
//     }
//     // 环境与受覆盖设备作为局部刚性组平移，避免覆盖约束把二者锁死。
//     if (mode >= 0.26) for (const pair of this.environmentPairs) {
//       if (pair.environment === index && this.movable.includes(pair.device)) {
//         const device = this.poses[pair.device]!;
//         device.x += pose.x - origin.x; device.y += pose.y - origin.y;
//       }
//     }
//   }
//
//   /** 等价端口可以走更长但可连通的路径；随机换位与距离引导均只生成一个提案。 */
//   private proposePorts(node: number): boolean {
//     const nearby = this.junctionPorts.filter(group => group.node === node);
//     const groups = nearby.length ? nearby : this.junctionPorts;
//     if (groups.length && (!this.parallelLanes.length || this.random() < 0.8)) {
//       const group = groups[Math.floor(this.random() * groups.length)]!;
//       const current = group.edges.map(index => group.source ? this.edges[index]!.sourceKey : this.edges[index]!.targetKey);
//       let keys: readonly string[] | null;
//       if (this.random() < 0.5) keys = proposePlannerPortKeys(current, group.keys, () => this.random());
//       else {
//         let workspace = this.assignmentCosts.get(group);
//         if (!workspace) {
//           workspace = { costs: new Array<number>(group.edges.length * group.keys.length).fill(0),
//             chosen: new Int32Array(group.edges.length), next: new Int32Array(group.edges.length + 1),
//             prefixCosts: new Array<number>(group.edges.length + 1).fill(0), bestKeys: [], bestCost: Infinity };
//           this.assignmentCosts.set(group, workspace);
//         }
//         workspace.bestKeys.length = 0; workspace.bestCost = Infinity;
//         for (let offset = 0; offset < group.edges.length; offset++) {
//           const edge = this.edges[group.edges[offset]!]!;
//           const other = this.port(group.source ? edge.target : edge.source, group.source ? edge.targetKey : edge.sourceKey);
//           for (let index = 0; index < group.keys.length; index++) {
//             const own = this.port(group.node, group.keys[index]!);
//             const direct = edge.minimumCells === 0 && own.outside.x === other.cell.x && own.outside.y === other.cell.y
//               && other.outside.x === own.cell.x && other.outside.y === own.cell.y;
//             // 评分缓冲可能来自已拒绝姿态；提案必须读取当前姿态，而非复用过期占用。
//             const blocked = !direct && this.poses.some((pose, at) => (this.blockedKinds[at]! & (own.kind === "belt" ? 1 : 2)) !== 0
//               && contains({ ...pose, ...this.dimensions(at) }, own.outside));
//             const length = Math.abs(own.outside.x - other.outside.x) + Math.abs(own.outside.y - other.outside.y);
//             workspace.costs[offset * group.keys.length + index] = (blocked ? 1000 : 0) + Math.max(length, edge.minimumCells - 1)
//               + Math.max(0, edge.minimumCells - length - 1) * 50;
//           }
//         }
//         assignPlannerPorts(workspace, group.keys, group.edges.length);
//         keys = workspace.bestKeys;
//       }
//       if (keys && keys.some((key, index) => key !== current[index])) {
//         const selectedKeys = keys;
//         group.edges.forEach((at, index) => {
//           if (group.source) this.edges[at]!.sourceKey = selectedKeys[index]!;
//           else this.edges[at]!.targetKey = selectedKeys[index]!;
//         });
//         return true;
//       }
//     }
//     if (!this.parallelLanes.length) return false;
//     const group = this.parallelLanes[Math.floor(this.random() * this.parallelLanes.length)]!;
//     const at = Math.floor(this.random() * group.length), other = (at + 1 + Math.floor(this.random() * (group.length - 1))) % group.length;
//     const a = this.edges[group[at]!]!, b = this.edges[group[other]!]!;
//     [a.targetKey, b.targetKey] = [b.targetKey, a.targetKey];
//     return true;
//   }
//
//   private evaluate(issues?: PlannerLayoutIssue[]): Evaluation {
//     // 仅 applyBest 检查点收集；复用原评分条件，逐提案不分配诊断数组。
//     // 订正 2026-09-17：constraint-repair 实验每 64 提案刷新当前违例，共用原评分，不额外生成候选。
//     const record = issues ? (kind: PlannerLayoutIssue["kind"], amount: number, indices: number[], position?: { x: number; y: number }) => {
//       if (amount > 0) issues.push({ kind, amount, entityIds: indices.map(index => this.network.nodes[index]!.entity.id),
//         position: position ? { x: position.x, y: position.y } : undefined });
//     } : undefined;
// // AI-REMOVED 2026-10-21:
// // Reason: 评分不能覆盖合法端口分配，端口必须随搜索状态保存及回退。
// // Trigger: Windows probe116 中零提案改写系统参考图 9 条连接，完整布线降为 60/63。
// // Evidence: .temp/playwright-test/eda-adaptive-20261021/probe116/。
// // Replacement: proposePorts 的等价并行连接换位；不再由 evaluate 改写状态。
// // Risk: 搜索轨迹改变，须重新验证固定预算冷启动；Human Review: Required。
// // Original code:
// //     // 同组、同物料、同运量的端口可互换；每次从原始分配求解，避免历史顺序影响快照。
// //     this.edges.forEach((edge, index) => { edge.targetKey = this.originalTargetKeys[index]!; edge.sourceKey = this.originalSourceKeys[index]!; });
// //     for (const group of this.parallelLanes) {
// //       let changed = true;
// //       while (changed) {
// //         changed = false;
// //         for (let i = 0; i < group.length; i++) for (let j = 0; j < i; j++) {
// //           const a = this.edges[group[i]!]!, b = this.edges[group[j]!]!;
// //           const sa = this.port(a.source, a.sourceKey), sb = this.port(b.source, b.sourceKey);
// //           const ta = this.port(a.target, a.targetKey), tb = this.port(b.target, b.targetKey);
// //           const distance = (s: PlannerPort, t: PlannerPort) => Math.abs(s.outside.x - t.outside.x) + Math.abs(s.outside.y - t.outside.y);
// //           if (distance(sa, tb) + distance(sb, ta) < distance(sa, ta) + distance(sb, tb)) {
// //             [a.targetKey, b.targetKey] = [b.targetKey, a.targetKey]; changed = true;
// //           }
// //         }
// //       }
// //     }
//     const access = this.boundary.resolve(this.poses);
//     let violations = access.violations;
//     if (violations) record?.("boundary-access", violations, this.boundary.entries.map(entry => entry.index));
//     const rects = this.evaluationRects;
//     for (let index = 0; index < this.poses.length; index++) {
//       const pose = this.poses[index]!, geometry = this.dimensions(index);
//       const rect = rects[index] ??= { x: 0, y: 0, width: 0, height: 0, blockedKinds: this.blockedKinds[index]! };
//       rect.x = pose.x; rect.y = pose.y; rect.width = geometry.width; rect.height = geometry.height;
//     }
//     const obstacles = rects;
//     // 一次建立格子占用，供端口检查与拥塞估计复用，避免每个格子重复扫描所有建筑。
// // AI-REMOVED 2026-10-14:
// // Reason: 逐提案仅求四个极值却构造四份临时数组。
// // Trigger: 高并发内存优化，保持搜索与评分语义。
// // Evidence: Windows 原任务两路分配采样约 71% 来自 compact-layout.ts。
// // Replacement: 同位置单次遍历求包围范围
// // Risk: 缓冲复用必须保持枚举顺序、状态隔离和负坐标编码；轨迹回归覆盖。
// // Human Review: Required
// // Original code:
// //     const gridLeft = Math.min(0, ...obstacles.map(rect => rect.x)), gridTop = Math.min(0, ...obstacles.map(rect => rect.y));
// //     const gridWidth = Math.max(...obstacles.map(rect => rect.x + rect.width)) - gridLeft;
// //     const gridHeight = Math.max(...obstacles.map(rect => rect.y + rect.height)) - gridTop;
//     let gridLeft = 0, gridTop = 0, gridRight = -Infinity, gridBottom = -Infinity;
//     for (const rect of obstacles) {
//       gridLeft = Math.min(gridLeft, rect.x); gridTop = Math.min(gridTop, rect.y);
//       gridRight = Math.max(gridRight, rect.x + rect.width); gridBottom = Math.max(gridBottom, rect.y + rect.height);
//     }
//     const gridWidth = gridRight - gridLeft, gridHeight = gridBottom - gridTop;
//     if (this.occupancy.length < gridWidth * gridHeight) this.occupancy = new Uint8Array(gridWidth * gridHeight);
//     const occupied = this.occupancy; occupied.fill(0, 0, gridWidth * gridHeight);
//     for (const rect of obstacles) for (let y = rect.y; y < rect.y + rect.height; y++) {
//       const start = (y - gridTop) * gridWidth + rect.x - gridLeft;
//       for (let x = start; x < start + rect.width; x++) occupied[x] = occupied[x]! | rect.blockedKinds;
//     }
//     const isOccupied = (x: number, y: number, kind: LogisticsKind) => x >= gridLeft && x < gridLeft + gridWidth
//       && y >= gridTop && y < gridTop + gridHeight && (occupied[(y - gridTop) * gridWidth + x - gridLeft]! & (kind === "belt" ? 1 : 2)) !== 0;
// // AI-REMOVED 2026-10-21:
// // Reason: 评分不能覆盖合法端口分配，端口必须随搜索状态保存及回退。
// // Trigger: Windows probe116 中零提案改写系统参考图 9 条连接，完整布线降为 60/63。
// // Evidence: .temp/playwright-test/eda-adaptive-20261021/probe116/。
// // Replacement: proposePorts 使用同一代价矩阵生成提案，由 advance 共同接受或回退。
// // Risk: 搜索轨迹改变，须重新验证固定预算冷启动；Human Review: Required。
// // Original code:
// //     // 分/汇流端口来自同一库存组，可交换出口/入口和未启用口；每次确定性枚举至多 3! 种分配。
// //     // 订正 2026-09-30：compact 还处理普通设备的等价端口组，最多六个候选口；保持同组库存与物品接受规则。
// //     for (let pass = 0; pass < 2; pass++) for (const junction of this.junctionPorts) {
// //       // 同一评分内每个“边×端口”的代价不变；排列回溯只读取小矩阵。
// //       let workspace = this.assignmentCosts.get(junction);
// //       if (!workspace) { workspace = { costs: new Array<number>(junction.edges.length * junction.keys.length).fill(0), chosen: new Int32Array(junction.edges.length), next: new Int32Array(junction.edges.length + 1), prefixCosts: new Array<number>(junction.edges.length + 1).fill(0), bestKeys: [], bestCost: Infinity }; this.assignmentCosts.set(junction, workspace); }
// // // AI-REMOVED 2026-10-14:
// // // Reason: 排列前缀改用固定索引缓冲，取消 push/pop 及每次评分的递归闭包。
// // // Trigger: 高并发内存优化，保持搜索与评分语义。
// // // Evidence: Windows 原任务两路分配采样约 71% 来自 compact-layout.ts。
// // // Replacement: assignPlannerPorts 与 PortAssignmentWorkspace
// // // Risk: 缓冲复用必须保持枚举顺序、状态隔离和负坐标编码；轨迹回归覆盖。
// // // Human Review: Required
// // // Original code:
// // //       const { costs, chosen, bestKeys } = workspace; chosen.length = 0; bestKeys.length = 0;
// //       const { costs, bestKeys } = workspace; bestKeys.length = 0; workspace.bestCost = Infinity;
// //       for (let offset = 0; offset < junction.edges.length; offset++) {
// //         const edge = this.edges[junction.edges[offset]!]!;
// //         const other = this.port(junction.source ? edge.target : edge.source, junction.source ? edge.targetKey : edge.sourceKey);
// //         for (let index = 0; index < junction.keys.length; index++) {
// //           const own = this.port(junction.node, junction.keys[index]!);
// //           const direct = edge.minimumCells === 0 && own.outside.x === other.cell.x && own.outside.y === other.cell.y
// //             && other.outside.x === own.cell.x && other.outside.y === own.cell.y;
// //           const blocked = !direct && isOccupied(own.outside.x, own.outside.y, own.kind);
// //           const length = Math.abs(own.outside.x - other.outside.x) + Math.abs(own.outside.y - other.outside.y);
// //           costs[offset * junction.keys.length + index] = (blocked ? 1000 : 0) + Math.max(length, edge.minimumCells - 1)
// //             + Math.max(0, edge.minimumCells - length - 1) * 50;
// //         }
// //       }
// // // AI-REMOVED 2026-10-14:
// // // Reason: 端口排列递归闭包与动态前缀产生大量分配，改为显式工作区。
// // // Trigger: 高并发内存优化，保持搜索与评分语义。
// // // Evidence: Windows 原任务两路分配采样约 71% 来自 compact-layout.ts。
// // // Replacement: 文件内 assignPlannerPorts；保持候选顺序、剪枝和平局选择
// // // Risk: 缓冲复用必须保持枚举顺序、状态隔离和负坐标编码；轨迹回归覆盖。
// // // Human Review: Required
// // // Original code:
// // //       let bestCost = Infinity;
// // //       const assign = (offset: number, cost: number): void => {
// // //         if (cost >= bestCost) return;
// // //         if (offset === junction.edges.length) {
// // //           bestCost = cost;
// // //           for (let i = 0; i < chosen.length; i++) bestKeys[i] = chosen[i]!;
// // //           return;
// // //         }
// // //         for (let index = 0; index < junction.keys.length; index++) {
// // //           const key = junction.keys[index]!;
// // //           if (chosen.includes(key)) continue;
// // //           // AI-REMOVED 2026-10-13:
// // //           // Reason: 排列树每条路径重复构造相同端口和代价。
// // //           // Trigger: 1GiB 内存目标；Evidence: 单 Worker 分配采样中 assign 占数十 GB。
// // //           // Replacement: 上方每次评分的代价矩阵；Risk: 必须保留枚举顺序及平局规则。
// // //           // Human Review: Required
// // //           // Original code:
// // //           // const edge = this.edges[junction.edges[offset]!]!;
// // //           // const own = this.port(junction.node, key);
// // //           // const other = this.port(junction.source ? edge.target : edge.source, junction.source ? edge.targetKey : edge.sourceKey);
// // //           // const direct = edge.minimumCells === 0 && own.outside.x === other.cell.x && own.outside.y === other.cell.y
// // //           //   && other.outside.x === own.cell.x && other.outside.y === own.cell.y;
// // //           // const blocked = !direct && rects.some((rect, index) => (this.blockedKinds[index]! & (own.kind === "belt" ? 1 : 2)) !== 0 && contains(rect, own.outside));
// // //           // const length = Math.abs(own.outside.x - other.outside.x) + Math.abs(own.outside.y - other.outside.y);
// // //           // const penalty = (blocked ? 1000 : 0) + Math.max(length, edge.minimumCells - 1)
// // //           //   + Math.max(0, edge.minimumCells - length - 1) * 50;
// // //           const penalty = costs[offset * junction.keys.length + index]!;
// // //           chosen.push(key); assign(offset + 1, cost + penalty); chosen.pop();
// // //         }
// // //       };
// // //       assign(0, 0);
// //       assignPlannerPorts(workspace, junction.keys, junction.edges.length);
// //       for (let offset = 0; offset < junction.edges.length; offset++) {
// //         const edge = this.edges[junction.edges[offset]!]!;
// //         if (junction.source) edge.sourceKey = bestKeys[offset]!;
// //         else edge.targetKey = bestKeys[offset]!;
// //       }
// //     }
//     const minX = 0;
//     const minY = 0;
//     const { width, height } = this.statistics.outline;
//     let overflow = 0, maxX = 0, maxY = 0, corridorCost = 0;
//     for (let i = 0; i < rects.length; i++) {
//       const rect = rects[i]!;
//       // 2026-10-16：四边按相同的越界面积计分；负坐标不能成为廉价逃逸方向。
//       overflow += Math.max(0, minX - rect.x) * rect.height + Math.max(0, minY - rect.y) * rect.width;
//       record?.("minimum-coordinate", Math.max(0, minX - rect.x) * rect.height + Math.max(0, minY - rect.y) * rect.width, [i], rect);
//       for (let j = 0; j < i; j++) {
//         const other = rects[j]!;
//         if (this.overlaps[i * this.poses.length + j]) continue;
//         if (this.profile.routingClearance && this.corridorNodes[i] && this.corridorNodes[j]) {
//           const gap = this.profile.routingClearance;
//           const dx = Math.max(0, rect.x - other.x - other.width, other.x - rect.x - rect.width);
//           const dy = Math.max(0, rect.y - other.y - other.height, other.y - rect.y - rect.height);
//           corridorCost += Math.max(0, gap - dx) * Math.max(0, gap - dy) * 50;
//         }
//         violations += Math.max(0, Math.min(rect.x + rect.width, other.x + other.width) - Math.max(rect.x, other.x))
//           * Math.max(0, Math.min(rect.y + rect.height, other.y + other.height) - Math.max(rect.y, other.y));
//         record?.("body-overlap", Math.max(0, Math.min(rect.x + rect.width, other.x + other.width) - Math.max(rect.x, other.x))
//           * Math.max(0, Math.min(rect.y + rect.height, other.y + other.height) - Math.max(rect.y, other.y)), [i, j], rect);
//       }
//       maxX = Math.max(maxX, rect.x + rect.width); maxY = Math.max(maxY, rect.y + rect.height);
//       overflow += Math.max(0, rect.x + rect.width - width) * rect.height + Math.max(0, rect.y + rect.height - height) * rect.width;
//       record?.("body-boundary", Math.max(0, rect.x + rect.width - width) * rect.height + Math.max(0, rect.y + rect.height - height) * rect.width, [i], rect);
//       const behavior = this.network.nodes[i]!.definition.placementBehaviors.find(entry => entry.type === "no-near-same-entity");
//       if (behavior?.type === "no-near-same-entity") for (let j = 0; j < i; j++) {
//         if (this.network.nodes[j]!.definition.id !== this.network.nodes[i]!.definition.id) continue;
//         if (areGridRectsIntersecting({ x: rect.x - behavior.range, y: rect.y - behavior.range,
//           width: rect.width + behavior.range * 2, height: rect.height + behavior.range * 2 }, rects[j]!)) violations += 10;
//         if (record && areGridRectsIntersecting({ x: rect.x - behavior.range, y: rect.y - behavior.range,
//           width: rect.width + behavior.range * 2, height: rect.height + behavior.range * 2 }, rects[j]!)) record("same-device-distance", 10, [i, j], rect);
//       }
//     }
//     // AI-REMOVED 2026-10-03:
//     // Reason: 环境覆盖不能固定绑定初排时的一台散布机。
//     // Trigger: 用户要求移动、共用与裁撤环境设施。
//     // Evidence: 原 environmentPairs 仅校验初始化选中的设施，忽略其他同种气体覆盖。
//     // Replacement: 下方每次评估选择当前可覆盖或最近的同类环境。
//     // Risk: 每次覆盖检查增加同类设施扫描；Human Review: Required。
//     // Original code:
//     //     for (const pair of this.environmentPairs) {
//     //       const environment = this.network.nodes[pair.environment]!;
//     //       const pose = this.poses[pair.environment]!;
//     //       const range = resolveGasDiffusionRangeGridRect({ entity: { ...environment.entity, position: pose, rotation: pose.rotation },
//     //         definition: environment.definition, gasDiffusionRange: environment.recipe!.gasDiffusionOutput!.range })!;
//     //       const device = rects[pair.device]!;
//     //       violations += Math.max(0, range.x - device.x) + Math.max(0, range.y - device.y)
//     //         + Math.max(0, device.x + device.width - range.x - range.width) + Math.max(0, device.y + device.height - range.y - range.height);
//     //       record?.("environment-coverage", Math.max(0, range.x - device.x) + Math.max(0, range.y - device.y)
//     //         + Math.max(0, device.x + device.width - range.x - range.width) + Math.max(0, device.y + device.height - range.y - range.height), [pair.device, pair.environment], device);
//     //     }
//     for (const pair of this.environmentPairs) {
//       const requiredGas = this.network.nodes[pair.device]!.recipe!.requiredEnvironmentAnyOf?.[0];
//       const device = rects[pair.device]!;
//       let closest = pair.environment, distance = Infinity;
//       for (let index = 0; index < this.network.nodes.length; index++) {
//         const environment = this.network.nodes[index]!;
//         const gas = environment.recipe?.environmentOutput;
//         if (!gas || gas.itemId !== requiredGas) continue;
//         const pose = this.poses[index]!;
//         const range = resolveGasDiffusionRangeGridRect({ entity: { ...environment.entity, position: pose, rotation: pose.rotation },
//           definition: environment.definition, rangeId: gas.rangeId })!;
//         const gap = Math.max(0, range.x - device.x) + Math.max(0, range.y - device.y)
//           + Math.max(0, device.x + device.width - range.x - range.width) + Math.max(0, device.y + device.height - range.y - range.height);
//         if (gap < distance) { closest = index; distance = gap; }
//         if (gap === 0) break;
//       }
//       pair.environment = closest;
//       violations += distance;
//       record?.("environment-coverage", distance, [pair.device, closest], device);
//     }
//     // 成品箱清空夹具不计交付面积，但验证时占据的格子必须在布局阶段预留。
//     // AI-CORRECTION 2026-10-11：该排空预留规则已删除，自动提交不占用出口外空间。
//     // AI-REMOVED 2026-10-10:
//     // Reason: 排空传送带与收货实体不能一律阻挡管道。
//     // Trigger: 已验证原图被误判断连。Evidence: 原图管道经过排空传送带格。
//     // Replacement: fixtures.ts 的真实实体与分物流类型占用。
//     // Risk: 排空夹具仍必须阻挡不允许重叠的设备；Human Review: Required。
//     //     const fixtureRects = this.network.nodes.flatMap((node, index) => {
//     //       if (node.definition.id !== "storager_1" || (node.purpose !== "product" && node.purpose !== "byproduct")) return [];
//     //       // AI-REMOVED 2026-09-30:
//     //       // Reason: 多线合箱需要预留多路排空。Trigger: 60/min 单箱。
//     //       // Evidence: 首个出口只有 30/min。Replacement: stashDrainKeys 与验收共用选口。
//     //       // Risk: Low；增加预留格。Human Review: Required。
//     //       // Original code:
//     //       // const relative = [...this.dimensions(index).ports.values()].find(port => port.direction === "output")!;
//     //       // const port = this.port(index, portKey(relative));
//     //       const cells = this.stashDrainKeys[index]!.flatMap(key => {
//     //         const port = this.port(index, key);
//     //         return [port.outside, { x: port.outside.x * 2 - port.cell.x, y: port.outside.y * 2 - port.cell.y }];
//     //       });
//     //       for (const cell of cells) if (rects.some(rect => contains(rect, cell))) violations++;
//     //       if (record) for (const cell of cells) {
//     //         const blockers = rects.flatMap((rect, i) => contains(rect, cell) ? [i] : []);
//     //         if (blockers.length) record("fixture-blocked", 1, [index, ...blockers], cell);
//     //       }
//     //       return cells.map(cell => ({ ...cell, width: 1, height: 1 }));
//     //     });
//     //     const obstacles = [...rects.map((rect, index) => ({ ...rect, blockedKinds: this.blockedKinds[index]! })), ...fixtureRects.map(rect => ({ ...rect, blockedKinds: 3 }))];
//     // AI-REMOVED 2026-10-11:
//     // Reason: 协议储存箱通电后周期提交，无需物理排空出口。
//     // Trigger: 用户要求允许中心放置且全部出口堵死。
//     // Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
//     // Replacement:     const obstacles = rects.map((rect, index) => ({ ...rect, blockedKinds: this.blockedKinds[index]! }));
//     // Risk: 旧任务必须重新验收；Human Review: Required。
//     // Original code:
//     // const fixtureEntities = this.network.nodes.map((other, at) => ({ ...other.entity, position: { x: this.poses[at]!.x, y: this.poses[at]!.y }, rotation: this.poses[at]!.rotation }));
//     // const placedFixtures: Array<{ entity: typeof fixtureEntities[number]; owner: number }> = [];
//     // const fixtureRects = this.network.nodes.flatMap((node, index) => {
//     //   const fixtures = this.stashDrainKeys[index]!.flatMap(key => plannerDrainEntities(this.registry, this.port(index, key), `layout-${index}-${key}`));
//     //   for (const fixture of fixtures) {
//     //     const otherFixtures = placedFixtures.filter(other => plannerFixtureConflicts(this.registry, [fixture], [other.entity]).length);
//     //     violations += otherFixtures.length;
//     //     if (otherFixtures.length) record?.("fixture-blocked", otherFixtures.length, [index, ...otherFixtures.map(other => other.owner)], fixture.position);
//     //     placedFixtures.push({ entity: fixture, owner: index });
//     //     const blockers = plannerFixtureConflicts(this.registry, [fixture], fixtureEntities);
//     //     violations += blockers.length;
//     //     if (blockers.length) record?.("fixture-blocked", blockers.length,
//     //       [index, ...blockers.map(id => this.network.nodes.findIndex(other => other.entity.id === id))], fixture.position);
//     //   }
//     //   return fixtures.map(entity => ({ ...resolveEntityGridRect({ entity, definition: this.registry.queries.findEntityDefinition(entity.definitionId)! }),
//     //     blockedKinds: plannerObstacleMask(this.registry, entity.definitionId) }));
//     // });
//     // const obstacles = [...rects.map((rect, index) => ({ ...rect, blockedKinds: this.blockedKinds[index]! })), ...fixtureRects];
//     // AI-REMOVED 2026-10-13:
//     // Reason: 端口分配可复用同一占用网格，避免每个端口扫描全部设备。
//     // Trigger: 减少 Worker 而保持吞吐；Evidence: evaluate 中 junction.edges×keys×rects 嵌套。
//     // Replacement: 上方 rects 更新后提前构建；Risk: Low；Human Review: Required
//     // Original code:
//     // const obstacles = rects;
//     // // 一次建立格子占用，供端口检查与拥塞估计复用，避免每个格子重复扫描所有建筑。
//     // const gridLeft = Math.min(0, ...obstacles.map(rect => rect.x)), gridTop = Math.min(0, ...obstacles.map(rect => rect.y));
//     // const gridWidth = Math.max(...obstacles.map(rect => rect.x + rect.width)) - gridLeft;
//     // const gridHeight = Math.max(...obstacles.map(rect => rect.y + rect.height)) - gridTop;
//     // if (this.occupancy.length < gridWidth * gridHeight) this.occupancy = new Uint8Array(gridWidth * gridHeight);
//     // const occupied = this.occupancy; occupied.fill(0, 0, gridWidth * gridHeight);
//     // for (const rect of obstacles) for (let y = rect.y; y < rect.y + rect.height; y++) {
//     // const start = (y - gridTop) * gridWidth + rect.x - gridLeft;
//     // for (let x = start; x < start + rect.width; x++) occupied[x] = occupied[x]! | rect.blockedKinds;
//     // }
//     // const isOccupied = (x: number, y: number, kind: LogisticsKind) => x >= gridLeft && x < gridLeft + gridWidth
//     // && y >= gridTop && y < gridTop + gridHeight && (occupied[(y - gridTop) * gridWidth + x - gridLeft]! & (kind === "belt" ? 1 : 2)) !== 0;
//     let wireLength = 0, wireCost = 0, congestion = 0;
// // AI-REMOVED 2026-10-14:
// // Reason: 删除逐评分重建的 Map；保留需求首次出现顺序。
// // Trigger: 高并发内存优化，保持搜索与评分语义。
// // Evidence: Windows 原任务两路分配采样约 71% 来自 compact-layout.ts。
// // Replacement: 下方按端口范围扩容并清零的索引缓冲
// // Risk: 缓冲复用必须保持枚举顺序、状态隔离和负坐标编码；轨迹回归覆盖。
// // Human Review: Required
// // Original code:
// //     const used = this.portOwners; used.clear();
// //     const endpoints = this.endpoints;
// //     const demand = this.demands; demand.clear();
//     const endpoints = this.endpoints;
//     let demandCount = 0;
//     // 端点的精确范围编码坐标；负坐标、越界提案也不会碰撞。
//     let portLeft = Infinity, portTop = Infinity, portRight = -Infinity, portBottom = -Infinity;
//     for (let edgeIndex = 0; edgeIndex < this.edges.length; edgeIndex++) {
//       const edge = this.edges[edgeIndex]!;
//       const source = this.port(edge.source, edge.sourceKey), target = this.port(edge.target, edge.targetKey);
//       const direct = edge.minimumCells === 0 && source.outside.x === target.cell.x && source.outside.y === target.cell.y
//         && target.outside.x === source.cell.x && target.outside.y === source.cell.y
//         && (this.logistics[edge.source]! || this.logistics[edge.target]!);
//       const endpoint = endpoints[edgeIndex] ??= { source, target, direct };
//       endpoint.source = source; endpoint.target = target; endpoint.direct = direct;
//       portLeft = Math.min(portLeft, source.outside.x, target.outside.x);
//       portTop = Math.min(portTop, source.outside.y, target.outside.y);
//       portRight = Math.max(portRight, source.outside.x, target.outside.x);
//       portBottom = Math.max(portBottom, source.outside.y, target.outside.y);
//     }
//     const portWidth = portRight - portLeft + 1, demandLeft = Math.floor(portLeft / 4), demandTop = Math.floor(portTop / 4);
//     const demandWidth = Math.floor(portRight / 4) - demandLeft + 1;
//     // 每个搜索实例独占缓冲；只按本轮端口包围范围增长，零表示未占用／未索引。
//     // 2026-10-21：端口外格按物流类型及运输轴占用；正交端口可由真实交叉桥共格，不能提前判为几何冲突。
//     const portCells = this.edges.length ? portWidth * (portBottom - portTop + 1) * 4 : 0;
//     const demandCells = this.edges.length ? demandWidth * (Math.floor(portBottom / 4) - demandTop + 1) * 2 : 0;
//     if (this.portOwners.length < portCells) this.portOwners = new Int32Array(portCells);
//     if (this.demandIndices.length < demandCells) this.demandIndices = new Int32Array(demandCells);
//     const used = this.portOwners, demand = this.demandIndices;
//     used.fill(0, 0, portCells); demand.fill(0, 0, demandCells);
//     for (let edgeIndex = 0; edgeIndex < this.edges.length; edgeIndex++) {
//       const edge = this.edges[edgeIndex]!, { source, target, direct } = endpoints[edgeIndex]!;
//       for (let side = 0; side < 2; side++) {
//         const port = side === 0 ? source : target, index = side === 0 ? edge.source : edge.target;
//         if (direct) continue;
//         overflow += Math.max(0, Math.max(0, minX - 1) - port.outside.x) + Math.max(0, Math.max(0, minY - 1) - port.outside.y);
//         record?.("port-minimum-coordinate", Math.max(0, Math.max(0, minX - 1) - port.outside.x) + Math.max(0, Math.max(0, minY - 1) - port.outside.y), [index], port.outside);
//         if (isOccupied(port.outside.x, port.outside.y, port.kind)) violations++;
//         if (record && isOccupied(port.outside.x, port.outside.y, port.kind)) record("port-blocked", 1, [index, ...rects.flatMap((rect, i) => contains(rect, port.outside) ? [i] : [])], port.outside);
//         const key = (((port.outside.y - portTop) * portWidth + port.outside.x - portLeft) * 2 + (port.kind === "belt" ? 0 : 1)) * 2
//           + Number(port.outside.x !== port.cell.x);
//         const owner = edgeIndex + 1, previousOwner = used[key]!;
//         if (previousOwner && previousOwner !== owner) violations++;
//         if (record && previousOwner && previousOwner !== owner) {
//           const other = this.edges[previousOwner - 1]!;
//           record("port-competition", 1, [index, other.source, other.target], port.outside);
//         }
//         used[key] = owner;
//         overflow += Math.max(0, port.outside.x + 1 - width) + Math.max(0, port.outside.y + 1 - height);
//         record?.("port-boundary", Math.max(0, port.outside.x + 1 - width) + Math.max(0, port.outside.y + 1 - height), [index], port.outside);
//         const next = { x: port.outside.x * 2 - port.cell.x, y: port.outside.y * 2 - port.cell.y };
//         // 已分配端口优先留一格直线引出；紧邻且属于同一连接的端口可以直接相接。
//         const oppositePort = index === edge.source ? target : source;
//         if (!contains(rects[index === edge.source ? edge.target : edge.source]!, next)
//           && !(next.x === oppositePort.outside.x && next.y === oppositePort.outside.y)
//           && isOccupied(next.x, next.y, port.kind)) congestion += 12;
//       }
//       const length = Math.abs(source.outside.x - target.outside.x) + Math.abs(source.outside.y - target.outside.y);
//       const extra = this.penalties.get(edge.penaltyKey) ?? 0;
//       const bufferedLength = Math.max(length, edge.minimumCells - 1);
//       wireLength += length; wireCost += bufferedLength * edge.weight;
//       // 必需缓冲不能被普通短线奖励抵消；实际长度仍由路由器和供料审计硬验证。
//       congestion += bufferedLength * extra + Math.max(0, edge.minimumCells - length - 1) * 50;
//       // 粗格网估计通道需求；实体线已拆分，不能再乘流量而重复计算运力。
//       const x0 = Math.floor(Math.min(source.outside.x, target.outside.x) / 4), x1 = Math.floor(Math.max(source.outside.x, target.outside.x) / 4);
//       const y0 = Math.floor(Math.min(source.outside.y, target.outside.y) / 4), y1 = Math.floor(Math.max(source.outside.y, target.outside.y) / 4);
//       const density = Math.max(1, length) / ((x1 - x0 + 1) * (y1 - y0 + 1) * 16);
//       for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
//         const key = ((y - demandTop) * demandWidth + x - demandLeft) * 2 + (source.kind === "belt" ? 0 : 1);
// // AI-REMOVED 2026-10-14:
// // Reason: 复用数值索引，避免粗格网逐提案创建 Map 背板。
// // Trigger: 高并发内存优化，保持搜索与评分语义。
// // Evidence: Windows 原任务两路分配采样约 71% 来自 compact-layout.ts。
// // Replacement: demandIndices 与按首次遇见顺序排列的 demandEntries
// // Risk: 缓冲复用必须保持枚举顺序、状态隔离和负坐标编码；轨迹回归覆盖。
// // Human Review: Required
// // Original code:
// //         let entry = demand.get(key);
// //         if (!entry) {
// //           entry = this.demandEntries[demand.size] ??= { x, y, kind: source.kind, density: 0 };
// //           entry.x = x; entry.y = y; entry.kind = source.kind; entry.density = 0;
// //           demand.set(key, entry);
// //         }
// //         entry.density += density;
//         let entryIndex = demand[key]! - 1;
//         if (entryIndex < 0) {
//           entryIndex = demandCount++;
//           const entry = this.demandEntries[entryIndex] ??= { x, y, kind: source.kind, density: 0 };
//           entry.x = x; entry.y = y; entry.kind = source.kind; entry.density = 0;
//           demand[key] = entryIndex + 1;
//         }
//         this.demandEntries[entryIndex]!.density += density;
//       }
//     }
//     for (let i = 0; i < demandCount; i++) {
//       const { x, y, kind, density } = this.demandEntries[i]!;
//       let free = 0;
//       for (let cy = y! * 4; cy < y! * 4 + 4; cy++) for (let cx = x! * 4; cx < x! * 4 + 4; cx++) {
//         if (!isOccupied(cx, cy, kind)) free++;
//       }
//       congestion += Math.max(0, density / Math.max(0.125, free / 16) - 0.65) ** 2 * 16;
//     }
//     const disconnected = countDisconnectedPorts(obstacles, endpoints, Math.max(0, minX - 1), Math.max(0, minY - 1), Math.max(width, maxX), Math.max(height, maxY), this.connectivity, issues);
//     // AI-REMOVED 2026-09-16:
//     // Reason: 供电桩改为布线后从合法空位生成，不再参与退火。
//     // Trigger: 初排桩数与位置锁死布局并阻挡物流。
//     // Evidence: 1789569174504-774676 与 1789569625663-777721。
//     // Replacement: support.placePower，由 candidate.ts 在完整布线后调用。
//     // Risk: 无合法桩位时拒绝候选。Human Review: Required。
//     // Original code:
//     // const powered = this.network.nodes.flatMap((node, index) => {
//     // if (!node.definition.powerRange) return [];
//     // const pose = this.poses[index]!;
//     // return [resolvePowerRangeGridRect({ entity: { ...node.entity, position: pose, rotation: pose.rotation }, definition: node.definition })!];
//     // });
//     // const unpowered = powered.length === 0 ? 0 : this.network.nodes.filter((node, index) => node.definition.requiresPower && !powered.some(range => areGridRectsIntersecting(range, rects[index]!))).length;
//     // 2026-10-10：原图已有供电设施参与摆位，覆盖缺口必须进入搜索，而不能只在布线前拒绝。
//     // 生成模式继续由 placePower 在布线后创建供电；这里不把尚未生成的设施当成缺电。
//     // AI-REMOVED 2026-10-12:
//     // Reason: 供电是最终布局的派生设施，原图供电数量不再限制布局。
//     // Trigger: 用户要求供电默认重建，无需开关。
//     // Evidence: 原图供电覆盖惩罚会提前排除合法的新桩位组合。
//     // Replacement: blueprint-candidate.ts 的 support.placePower。
//     // Risk: 无合法桩位的候选仍被拒绝。Human Review: Required
//     // Original code:
//     //     let power = 0;
//     //     if (this.network.request.blueprintSource) {
//     //       const ranges = this.network.nodes.flatMap((node, index) => {
//     //         const range = resolvePowerRangeGridRect({ entity: { ...node.entity, position: this.poses[index]!, rotation: this.poses[index]!.rotation }, definition: node.definition });
//     //         return range ? [{ index, range }] : [];
//     //       });
//     //       for (const [index, node] of this.network.nodes.entries()) {
//     //         if (!node.definition.requiresPower || ranges.some(({ range }) => areGridRectsIntersecting(range, rects[index]!))) continue;
//     //         const box = rects[index]!;
//     //         const distances = ranges.map(({ index: provider, range }) => ({ provider, distance:
//     //           Math.max(0, range.x - box.x - box.width + 1, box.x - range.x - range.width + 1)
//     //           + Math.max(0, range.y - box.y - box.height + 1, box.y - range.y - range.height + 1) }));
//     //         distances.sort((a, b) => a.distance - b.distance);
//     //         const nearest = distances[0];
//     //         power += nearest?.distance ?? 1;
//     //         record?.("power-coverage", nearest?.distance ?? 1, nearest ? [index, nearest.provider] : [index], box);
//     //       }
//     //     }
//     // AI-CORRECTION 2026-10-12：只有明确等待补电的中间布局延后检查；完整网表必须继续验证覆盖。
//     // AI-CORRECTION 2026-10-21：完整网表也包括生成模式中已补入真实供电桩的协同修复分支；CPU 与数值后端共用 checkPower。
//     const checkPower = this.checkPower;
//     const powerRanges = checkPower ? this.network.nodes.flatMap((node, index) => {
//       const range = resolvePowerRangeGridRect({ entity: { ...node.entity, position: this.poses[index]!, rotation: this.poses[index]!.rotation }, definition: node.definition });
//       return range ? [{ provider: index, range }] : [];
//     }) : [];
//     const power = checkPower ? this.network.nodes.reduce((total, node, index) => {
//       const box = rects[index]!;
//       if (!this.powerTargets[index] || powerRanges.some(({ range }) => areGridRectsIntersecting(range, box))) return total;
//       const nearest = powerRanges.map(({ provider, range }) => ({ provider, distance:
//         Math.max(0, range.x - box.x - box.width + 1, box.x - range.x - range.width + 1)
//         + Math.max(0, range.y - box.y - box.height + 1, box.y - range.y - range.height + 1) }))
//         .sort((left, right) => left.distance - right.distance)[0];
//       record?.("power-coverage", nearest?.distance ?? 1, nearest ? [index, nearest.provider] : [index], box);
//       return total + (nearest?.distance ?? 1);
//     }, 0) : 0;
//     // 2026-10-16：关闭软通道不能同时把环境覆盖等硬约束的搜索代价降低十倍。
//     const constraintWeight = this.profile.constraintWeight;
//     return { cost: wireCost + corridorCost + congestion * this.profile.congestionWeight + overflow * this.profile.overflowWeight + maxX * maxY * this.profile.areaWeight + violations * constraintWeight + disconnected * constraintWeight + power * constraintWeight,
//       wireLength, feasible: overflow === 0 && violations === 0 && disconnected === 0 && power === 0,
//       conflicts: { geometry: violations, power, boundary: overflow, connections: disconnected } };
//   }
//
//   private dimensions(index: number): Geometry { return this.geometry[index]![this.poses[index]!.rotation / 90]!; }
//   private port(index: number, key: string): PlannerPort {
//     const port = this.dimensions(index).ports.get(key)!;
//     const pose = this.poses[index]!;
//     let ports = this.placedPorts.get(index);
//     if (!ports) { ports = new Map(); this.placedPorts.set(index, ports); }
//     const cached = ports.get(key);
//     if (cached && cached.x === pose.x && cached.y === pose.y && cached.rotation === pose.rotation) return cached.port;
//     const placed = { ...port, cell: { x: port.cell.x + pose.x, y: port.cell.y + pose.y }, outside: { x: port.outside.x + pose.x, y: port.outside.y + pose.y } };
//     ports.set(key, { x: pose.x, y: pose.y, rotation: pose.rotation, port: placed });
//     return placed;
//   }
//   private snapshot(target: LayoutSnapshot = { poses: [], sourceKeys: [], targetKeys: [] }): LayoutSnapshot {
//     for (let i = 0; i < this.poses.length; i++) {
//       const source = this.poses[i]!, pose = target.poses[i] ??= { x: 0, y: 0, rotation: 0 };
//       pose.x = source.x; pose.y = source.y; pose.rotation = source.rotation;
//     }
//     for (let i = 0; i < this.edges.length; i++) {
//       target.sourceKeys[i] = this.edges[i]!.sourceKey; target.targetKeys[i] = this.edges[i]!.targetKey;
//     }
//     return target;
//   }
//   private restore(state: LayoutSnapshot): void {
//     this.restorePoses(state.poses);
//     for (let i = 0; i < this.edges.length; i++) {
//       this.edges[i]!.sourceKey = state.sourceKeys[i]!; this.edges[i]!.targetKey = state.targetKeys[i]!;
//     }
//   }
//   private restorePoses(poses: readonly Pose[]): void { poses.forEach((pose, index) => Object.assign(this.poses[index]!, pose)); }
//   // AI-REMOVED 2026-10-11:
//   // Reason: 提取现有 xorshift 供调度和布局共用，避免重复维护算法。
//   // Trigger: 用户授权统一种子随机数；Evidence: CPU 与 WGSL 使用相同移位序列。
//   // Replacement: search-random.ts::plannerRandomStep；Risk: Low；Human Review: Required
//   // Original code:
//   // private random(): number { let x = this.randomState; x ^= x << 13; x ^= x >>> 17; x ^= x << 5; this.randomState = x >>> 0; return this.randomState / 4294967296; }
//   private random(): number { this.randomState = plannerRandomStep(this.randomState); return this.randomState / 4294967296; }
// }
//
// // AI-REMOVED 2026-10-21:
// // Reason: 评分不能覆盖合法端口分配，端口必须随搜索状态保存及回退。
// // Trigger: Windows probe116 中零提案改写系统参考图 9 条连接，完整布线降为 60/63。
// // Evidence: .temp/playwright-test/eda-adaptive-20261021/probe116/。
// // Replacement: port-assignment.ts::plannerPortKey；共同端口身份格式。
// // Risk: 搜索轨迹改变，须重新验证固定预算冷启动；Human Review: Required。
// // Original code:
// // function portKey(port: PlannerPort): string { return `${port.groupIndex}/${port.portIndex}/${port.direction}`; }
//
// function contains(rect: { x: number; y: number; width: number; height: number }, point: { x: number; y: number }): boolean {
//   return point.x >= rect.x && point.y >= rect.y && point.x < rect.x + rect.width && point.y < rect.y + rect.height;
// }
//
// // AI-REMOVED 2026-10-13:
// // Reason: 逐提案重复分配连通网格、队列和相邻坐标数组。
// // Trigger: OOM 任务内存目标；Evidence: round-07-fixed4-workerdiag 连通检查累计分配数 GB。
// // Replacement: 下方 countDisconnectedPorts / countDisconnectedKind 复用工作区。
// // Risk: 必须保留屏蔽端口、边界和直连规则；确定性轨迹对照验证。
// // Human Review: Required
// // Original code:
// // /** 端口只空出一格仍可能被相邻端口围死；先用自由空间连通分量排除这种假可布线布局。 */
// // function countDisconnectedPorts(rects: readonly { x: number; y: number; width: number; height: number; blockedKinds: number }[],
// //   edges: readonly { source: PlannerPort; target: PlannerPort; direct: boolean }[], minimumX: number, minimumY: number, width: number, height: number, issues?: PlannerLayoutIssue[]): number {
// //   return ["belt", "pipe"].reduce((sum, kind, bit) => sum + countDisconnectedKind(rects.filter(rect => (rect.blockedKinds & (1 << bit)) !== 0), edges.filter(edge => edge.source.kind === kind), minimumX, minimumY, width, height, issues), 0);
// // }
// //
// // function countDisconnectedKind(rects: readonly { x: number; y: number; width: number; height: number }[],
// //   edges: readonly { source: PlannerPort; target: PlannerPort; direct: boolean }[], minimumX: number, minimumY: number, width: number, height: number, issues?: PlannerLayoutIssue[]): number {
// //   const grid = new Int32Array(width * height);
// //   const at = (x: number, y: number) => x < minimumX || x >= width || y < minimumY || y >= height ? -1 : y * width + x;
// //   for (const rect of rects) for (let y = Math.max(0, rect.y); y < Math.min(height, rect.y + rect.height); y++) {
// //     for (let x = Math.max(0, rect.x); x < Math.min(width, rect.x + rect.width); x++) grid[y * width + x] = -1;
// //   }
// //   for (const edge of edges) for (const port of [edge.source, edge.target]) {
// //     const key = at(port.outside.x, port.outside.y); if (key >= 0) grid[key] = -1;
// //   }
// //   const queue = new Int32Array(grid.length);
// //   let component = 0;
// //   for (let y = minimumY; y < height; y++) for (let x = Math.max(0, minimumX); x < width; x++) {
// //     const start = at(x, y);
// //     if (grid[start] !== 0) continue;
// //     grid[start] = ++component; queue[0] = start;
// //     for (let head = 0, tail = 1; head < tail; head++) {
// //       const cell = queue[head]!, cx = cell % width, cy = Math.floor(cell / width);
// //       for (const neighbor of [at(cx - 1, cy), at(cx + 1, cy), at(cx, cy - 1), at(cx, cy + 1)]) {
// //         if (neighbor < 0 || grid[neighbor] !== 0) continue;
// //         grid[neighbor] = component; queue[tail++] = neighbor;
// //       }
// //     }
// //   }
// //   const accessible = (port: PlannerPort) => {
// //     const { x, y } = port.outside;
// //     return [at(x - 1, y), at(x + 1, y), at(x, y - 1), at(x, y + 1)].filter(key => key >= 0).map(key => grid[key]!).filter(value => value > 0);
// //   };
// //   return edges.filter(edge => {
// //     const disconnected = !edge.direct && Math.abs(edge.source.outside.x - edge.target.outside.x) + Math.abs(edge.source.outside.y - edge.target.outside.y) > 1
// //       && !accessible(edge.source).some(component => accessible(edge.target).includes(component));
// //     if (disconnected) issues?.push({ kind: "disconnected", amount: 1, entityIds: [edge.source.entityId, edge.target.entityId], position: edge.source.outside });
// //     return disconnected;
// //   }).length;
// // }
//
// /** 端口只空出一格仍可能被相邻端口围死；先用自由空间连通分量排除这种假可布线布局。 */
// function countDisconnectedPorts(rects: readonly { x: number; y: number; width: number; height: number; blockedKinds: number }[],
//   edges: readonly { source: PlannerPort; target: PlannerPort; direct: boolean }[], minimumX: number, minimumY: number, width: number, height: number,
//   workspace: { grid: Int32Array; queue: Int32Array }, issues?: PlannerLayoutIssue[]): number {
//   if (workspace.grid.length < width * height) {
//     workspace.grid = new Int32Array(width * height); workspace.queue = new Int32Array(width * height);
//   }
//   let count = 0;
//   for (let bit = 0; bit < 2; bit++) count += countDisconnectedKind(rects, edges, minimumX, minimumY, width, height, bit, workspace, issues);
//   return count;
// }
//
// function countDisconnectedKind(rects: readonly { x: number; y: number; width: number; height: number; blockedKinds: number }[],
//   edges: readonly { source: PlannerPort; target: PlannerPort; direct: boolean }[], minimumX: number, minimumY: number, width: number, height: number,
//   bit: number, workspace: { grid: Int32Array; queue: Int32Array }, issues?: PlannerLayoutIssue[]): number {
//   const kind = bit === 0 ? "belt" : "pipe", mask = 1 << bit;
//   if (!edges.some(edge => edge.source.kind === kind)) return 0;
//   const { grid, queue } = workspace;
//   // 2026-10-21：低位保存连通标签，高两位沿用 Router 的端口预留轴；垂直通道不能被整格封锁。
//   const labelMask = (1 << ROUTE_RESERVED_AXIS_SHIFT) - 1;
//   grid.fill(0, 0, width * height);
//   const at = (x: number, y: number) => x < minimumX || x >= width || y < minimumY || y >= height ? -1 : y * width + x;
//   const neighbor = (x: number, y: number, direction: number) => at(
//     x + (direction === 0 ? -1 : direction === 1 ? 1 : 0), y + (direction === 2 ? -1 : direction === 3 ? 1 : 0));
//   for (const rect of rects) if (rect.blockedKinds & mask) {
//     for (let y = Math.max(0, rect.y); y < Math.min(height, rect.y + rect.height); y++)
//       for (let x = Math.max(0, rect.x); x < Math.min(width, rect.x + rect.width); x++) grid[y * width + x] = -1;
//   }
//   for (const edge of edges) if (edge.source.kind === kind) for (let side = 0; side < 2; side++) {
//     const port = side === 0 ? edge.source : edge.target;
//     const key = at(port.outside.x, port.outside.y);
//     if (key >= 0 && grid[key]! >= 0) grid[key] = grid[key]! | (1 << (ROUTE_RESERVED_AXIS_SHIFT + Number(port.outside.x !== port.cell.x)));
//   }
//   let component = 0;
//   for (let y = minimumY; y < height; y++) for (let x = Math.max(0, minimumX); x < width; x++) {
//     const start = at(x, y);
//     if (grid[start]! < 0 || (grid[start]! & labelMask) !== 0) continue;
//     grid[start] = grid[start]! | ++component; queue[0] = start;
//     for (let head = 0, tail = 1; head < tail; head++) {
//       const cell = queue[head]!, cx = cell % width, cy = Math.floor(cell / width);
//       for (let direction = 0; direction < 4; direction++) {
//         const next = neighbor(cx, cy, direction);
//         if (next < 0 || grid[next]! < 0 || (grid[next]! & labelMask) !== 0
//           || ((grid[cell]! | grid[next]!) & (1 << (ROUTE_RESERVED_AXIS_SHIFT + Number(direction < 2))))) continue;
//         grid[next] = grid[next]! | component; queue[tail++] = next;
//       }
//     }
//   }
//   let count = 0;
//   for (const edge of edges) {
//     if (edge.source.kind !== kind || edge.direct) continue;
//     const a = edge.source.outside, b = edge.target.outside;
//     if (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) <= 1) continue;
//     let connected = false;
//     for (let side = 0; side < 4 && !connected; side++) {
//       const source = neighbor(a.x, a.y, side), label = source < 0 || grid[source]! < 0 ? 0 : grid[source]! & labelMask;
//       if (label <= 0) continue;
//       for (let other = 0; other < 4; other++) {
//         const target = neighbor(b.x, b.y, other);
//         if (target >= 0 && grid[target]! >= 0 && (grid[target]! & labelMask) === label) { connected = true; break; }
//       }
//     }
//     if (!connected) {
//       count++;
//       issues?.push({ kind: "disconnected", amount: 1, entityIds: [edge.source.entityId, edge.target.entityId], position: edge.source.outside });
//     }
//   }
//   return count;
// }
//
// /** 固定索引前缀避免递归闭包分配；枚举与旧搜索完全同序，同分保留先到方案。 */
// // AI-CORRECTION 2026-10-14：复测发现递归仍产生分配，最终以迭代游标遍历同一棵排列树。
// // AI-REMOVED 2026-10-14:
// // Reason: 递归参数及反复写对象数值仍产生分配；改为有界深度优先游标。
// // Trigger: Windows 分配复测仍约 108MiB/s，驻留内存未明显下降。
// // Evidence: reuse-profile 的评分与排列仍占分配约 65%。
// // Replacement: 同名函数的迭代枚举与固定前缀代价缓冲
// // Risk: 必须保持枚举平局及坐标/连通评分；固定轨迹与独立回归验证。
// // Human Review: Required
// // Original code:
// // function assignPlannerPorts(workspace: PortAssignmentWorkspace, keys: readonly string[], count: number, offset: number, cost: number): void {
// //   if (cost >= workspace.bestCost) return;
// //   if (offset === count) {
// //     workspace.bestCost = cost;
// //     for (let i = 0; i < count; i++) workspace.bestKeys[i] = keys[workspace.chosen[i]!]!;
// //     return;
// //   }
// //   for (let index = 0; index < keys.length; index++) {
// //     let used = false;
// //     for (let i = 0; i < offset; i++) if (workspace.chosen[i] === index) { used = true; break; }
// //     if (used) continue;
// //     workspace.chosen[offset] = index;
// //     assignPlannerPorts(workspace, keys, count, offset + 1, cost + workspace.costs[offset * keys.length + index]!);
// //   }
// // }
// function assignPlannerPorts(workspace: PortAssignmentWorkspace, keys: readonly string[], count: number): void {
//   const { chosen, next, prefixCosts, costs, bestKeys } = workspace;
//   let offset = 0, bestCost = Infinity;
//   next[0] = 0; prefixCosts[0] = 0;
//   while (offset >= 0) {
//     if (offset === count) {
//       bestCost = prefixCosts[offset]!;
//       for (let i = 0; i < count; i++) bestKeys[i] = keys[chosen[i]!]!;
//       offset--; continue;
//     }
//     if (next[offset]! >= keys.length) { offset--; continue; }
//     const index = next[offset]!; next[offset] = index + 1;
//     let used = false;
//     for (let i = 0; i < offset; i++) if (chosen[i] === index) { used = true; break; }
//     if (used) continue;
//     const cost = prefixCosts[offset]! + costs[offset * keys.length + index]!;
//     if (cost >= bestCost) continue;
//     chosen[offset] = index; offset++;
//     next[offset] = 0; prefixCosts[offset] = cost;
//   }
//   workspace.bestCost = bestCost;
// }
//

// AI-REMOVED 2026-11-06:
// Reason: 区域软代价在三轮 Windows 20M 对照均未产生完整布线。
// Trigger: 完整生产链模块化必须同时解决模块接口和跨模块路由。
// Evidence: round-1、round-2、round-3 远程报告；冷启动模块路由版 32258 次通过 Dense。
// Replacement: partition-layout.ts 模块初始化及真实布线目标。
// Risk: 搜索轨迹改变；Human Review: Required
// Original code:
// import { buildProductionPartition, productionPartitionRegions, type ProductionRegion } from "./production-partition";
//   private readonly partitionRegions: Array<ProductionRegion | undefined> = [];
//     const depth = statistics.attemptStrategy?.partitionDepth ?? 0;
//     if (depth > 0 && !network.request.blueprintSource && !fixedNodeIds.size) {
//       // 环境覆盖是共享空间约束，纳入不可拆 SCC；物流边仍来自完整网表。
//       const dependencies = wires.map(wire => ({ from: wire.source.entityId, to: wire.target.entityId }));
//       for (const { device, environment } of this.environmentPairs) dependencies.push(
//         { from: network.nodes[device]!.entity.id, to: network.nodes[environment]!.entity.id },
//         { from: network.nodes[environment]!.entity.id, to: network.nodes[device]!.entity.id });
//       const hierarchy = buildProductionPartition(network.nodes.map(node => node.entity.id), dependencies, depth,
//         new Set(network.nodes.filter(node => node.purpose === "production").map(node => node.entity.id)));
//       statistics.partitionModuleCounts = hierarchy.levels.map(level => level.length);
//       const modules = hierarchy.levels[depth]!.map(group => group.filter(index => !this.boundary.has(index))).filter(group => group.length);
//       if (modules.length > 1) {
//         const regions = productionPartitionRegions(modules, this.poses.map((_, index) => this.dimensions(index)), statistics.outline, statistics.seed % 2 === 0);
//         modules.forEach((group, module) => { for (const index of group) this.partitionRegions[index] = regions[module]!; });
//       }
//     }
//       const region = this.partitionRegions[i];
//       if (region) {
//         geometry[start + 75] = 1;
//         geometry[start + 76] = Math.ceil(region.x);
//         geometry[start + 77] = Math.ceil(region.y);
//         geometry[start + 78] = Math.floor(region.x + region.width);
//         geometry[start + 79] = Math.floor(region.y + region.height);
//       }
//     const region = this.partitionRegions[index];
//     if (region && this.random() < 0.45) {
//       const pose = this.poses[index]!;
//       if (this.random() < 0.2) pose.rotation = ROTATIONS[Math.floor(this.random() * ROTATIONS.length)]!;
//       const size = this.dimensions(index);
//       const left = Math.ceil(region.x), top = Math.ceil(region.y);
//       const right = Math.max(left, Math.floor(region.x + region.width - size.width));
//       const bottom = Math.max(top, Math.floor(region.y + region.height - size.height));
//       // 保留单体精修与跨区域提案；分区不足以容纳设备时，完整约束评分仍可选择越界区域的合法解。
//       if (this.random() < 0.3) {
//         pose.x = left + Math.floor(this.random() * (right - left + 1));
//         pose.y = top + Math.floor(this.random() * (bottom - top + 1));
//       } else {
//         pose.x = Math.max(left, Math.min(right, pose.x + Math.floor(this.random() * 7) - 3));
//         pose.y = Math.max(top, Math.min(bottom, pose.y + Math.floor(this.random() * 7) - 3));
//       }
//       return;
//     }
//     let partitionCost = 0;
//     for (let index = 0; index < this.partitionRegions.length; index++) {
//       const region = this.partitionRegions[index];
//       if (!region) continue;
//       const pose = this.poses[index]!, size = this.dimensions(index);
//       partitionCost += Math.max(0, region.x - pose.x) + Math.max(0, pose.x + size.width - region.x - region.width)
//         + Math.max(0, region.y - pose.y) + Math.max(0, pose.y + size.height - region.y - region.height);
//     }

// AI-REMOVED 2026-11-17:
// Reason: 收敛到已完成全物品实测的 v13 搜索内核，撤回后续算法尝试。
// Trigger: 用户要求选择自动未劣化、人工基本有首解的稳定版本并移除其他尝试。
// Evidence: history/20261114T163844782Z-2672695.meta.json；自动 215/215，人工预算内首解 198/215。
// Replacement: 本文件上方当前分支 HEAD 基线实现及明确保留的准备校验修正。
// Risk: 后续实验的局部改善不再提供，困难人工样本仍可能无解；历史成绩不是新测试成绩。
// Human Review: Required
// Original code:
// 原文件 src/blueprint-planner/compact-layout.ts 第 4 行：
// import { ROUTE_RESERVED, ROUTE_RESERVED_AXIS_SHIFT, ROUTE_RESERVED_TURN_SHIFT, allowsPlannerReservationTransit } from "./routing-grid";
// 原文件 src/blueprint-planner/compact-layout.ts 第 11 行：
// import { allowsPlannerOverlap, getPlannerPorts, opposite, ROTATIONS, EDGES, type PlannerPort } from "./geometry";
// 原文件 src/blueprint-planner/compact-layout.ts 第 95 行：
//   private best: PlannerLayoutProposal;
// 原文件 src/blueprint-planner/compact-layout.ts 第 97 行：
//   private readonly pendingLayouts: Array<{ state: PlannerLayoutProposal; cost: number }> = [];
// 原文件 src/blueprint-planner/compact-layout.ts 第 105 行：
//   private readonly placedAccessKeys = new WeakMap<PlannerPort, string>();
// 原文件 src/blueprint-planner/compact-layout.ts 第 108 行：
//   private readonly previousPorts: [string, string][] = [];
// 原文件 src/blueprint-planner/compact-layout.ts 第 134 行：
//   private pendingRebuild: { iterator: Generator<void, PlannerPose[] | null>; next: IteratorResult<void, PlannerPose[] | null>; previous: PlannerLayoutProposal } | null = null;
// 原文件 src/blueprint-planner/compact-layout.ts 第 200 行：
//         // AI-REMOVED 2026-11-16:
//         // Reason: portGroup 不是库存隔离边界；同库存另一侧可用端口被遗漏。
//         // Trigger: item_xiranite_poly 固定 mix_pool_1 的选中出口被保留供电桩遮挡。
//         // Evidence: 失败任务 50M 的所有批次报告 port-blocked，另一输出组共享库存。
//         // Replacement: 下方按库存绑定和物品接受集合建立端口池。
//         // Risk: 搜索轨迹变化，保持库存和物品约束；Human Review: Required。
//         // Original code:
//         // return node.definition.portGroups.flatMap((_, groupIndex) => (["input", "output"] as const).flatMap(direction => {
//         // const source = direction === "output";
//         // const edges = this.edges.flatMap((edge, at) => (source ? edge.source : edge.target) === index
//         // && Number((source ? edge.sourceKey : edge.targetKey).split("/")[0]) === groupIndex ? [at] : []);
//         // const keys = [...this.geometry[index]![0]!.ports].filter(([, port]) => port.direction === direction && port.groupIndex === groupIndex
//         // && edges.every(at => wires[at]!.itemIds.every(item => getPlannerPorts(registry, node.entity, node.definition, direction, item)
//         // .some(candidate => candidate.groupIndex === port.groupIndex && candidate.portIndex === port.portIndex)))).map(([key]) => key).filter(key => !requiredPorts.some(port => port.entityId === node.entity.id && portKey(port) === key));
//         // return edges.length && keys.length >= edges.length && keys.length <= 6 ? [{ node: index, source, edges, keys }] : [];
//         // }));
//         return (["input", "output"] as const).flatMap(direction => {
// 原文件 src/blueprint-planner/compact-layout.ts 第 218 行：
//           const members = this.edges.flatMap((edge, at) => (source ? edge.source : edge.target) === index ? [at] : []);
//           const items = [...new Set(members.flatMap(at => wires[at]!.itemIds))];
//           const accepted = items.map(item => new Set(getPlannerPorts(registry, node.entity, node.definition, direction, item).map(portKey)));
//           const pools = new Map<string, string[]>();
//           for (const [key, port] of this.geometry[index]![0]!.ports) {
//             if (port.direction !== direction || requiredPorts.some(required => required.entityId === node.entity.id && portKey(required) === key)) continue;
//             const group = node.definition.portGroups[port.groupIndex]!;
//             const storage = [...new Set(node.definition.portStorageBindings.filter(binding => binding.portGroupId === group.id)
//               .map(binding => binding.storageSlotGroupId))].sort();
//             const identity = JSON.stringify([storage.length ? storage : [group.id], port.kind, accepted.map(set => set.has(key))]);
//             const keys = pools.get(identity) ?? [];
//             keys.push(key); pools.set(identity, keys);
//           }
//           return [...pools.values()].flatMap(keys => {
//             const edges = members.filter(at => keys.includes(source ? this.edges[at]!.sourceKey : this.edges[at]!.targetKey));
//             return edges.length && keys.length >= edges.length && keys.length <= 6 ? [{ node: index, source, edges, keys }] : [];
//           });
//         });
// 原文件 src/blueprint-planner/compact-layout.ts 第 285 行：
//     this.best = this.captureProposal(); this.bestEvaluation = this.current;
// 原文件 src/blueprint-planner/compact-layout.ts 第 297 行：
//   captureProposal(poses: Pose[] = [], ports: [string, string][] = []): PlannerLayoutProposal {
//     for (const [index, edge] of this.edges.entries()) {
//       const pair = ports[index] ??= [edge.sourceKey, edge.targetKey];
//       pair[0] = edge.sourceKey; pair[1] = edge.targetKey;
//     }
//     return { poses: this.snapshot(poses), ports };
// 原文件 src/blueprint-planner/compact-layout.ts 第 311 行：
//   inspectProposal(optimizePorts = false): { evaluation: Evaluation; issues: PlannerLayoutIssue[] } {
// 原文件 src/blueprint-planner/compact-layout.ts 第 313 行：
//     return { evaluation: this.evaluate(issues, optimizePorts), issues };
// 原文件 src/blueprint-planner/compact-layout.ts 第 320 行：
//     this.current = this.evaluate(undefined, false); this.bestEvaluation = this.current; this.best = this.captureProposal();
// 原文件 src/blueprint-planner/compact-layout.ts 第 374 行：
//       const previous = this.captureProposal();
// 原文件 src/blueprint-planner/compact-layout.ts 第 387 行：
//         this.current = evaluation; this.bestEvaluation = evaluation; this.best = this.captureProposal();
// 原文件 src/blueprint-planner/compact-layout.ts 第 393 行：
//       this.restoreProposal(previous); this.current = this.evaluate(undefined, false);
// 原文件 src/blueprint-planner/compact-layout.ts 第 400 行：
//       const previous = this.captureProposal(), previousCost = this.bestEvaluation.cost;
// 原文件 src/blueprint-planner/compact-layout.ts 第 428 行：
//             this.pendingLayouts.push({ state: this.captureProposal(), cost: evaluation.cost });
// 原文件 src/blueprint-planner/compact-layout.ts 第 432 行：
//             this.best = this.captureProposal(); this.bestEvaluation = evaluation;
// 原文件 src/blueprint-planner/compact-layout.ts 第 435 行：
//         this.restoreProposal(this.bestEvaluation.cost < previousCost ? this.best : previous); this.current = this.evaluate(undefined, false);
// 原文件 src/blueprint-planner/compact-layout.ts 第 448 行：
//       this.bestEvaluation = this.current; this.best = this.captureProposal();
// 原文件 src/blueprint-planner/compact-layout.ts 第 467 行：
//         this.current = this.evaluate(this.repairIssues, false);
// 原文件 src/blueprint-planner/compact-layout.ts 第 500 行：
//       const previous = this.captureProposal(this.previousPoses, this.previousPorts);
// 原文件 src/blueprint-planner/compact-layout.ts 第 509 行：
//         const before = previous.poses[parent]!, after = this.poses[parent]!;
// 原文件 src/blueprint-planner/compact-layout.ts 第 511 行：
//         const child = this.poses[terminal]!, oldChild = previous.poses[terminal]!;
// 原文件 src/blueprint-planner/compact-layout.ts 第 548 行：
//         this.best = this.captureProposal(); this.bestEvaluation = candidate;
//         // 2026-11-16：代理分改善不证明路由改善；同批已计费的可行最优候选必须逐个交给布线验收。
//         // AI-CORRECTION 2026-11-16：同链保留四个最低分候选，避免全部中间改善淹没后续探索；独立批量链仍按原队列验收。
//         if (candidate.feasible) {
//           this.pendingLayouts.push({ state: this.best, cost: candidate.cost });
//           // 本循环只加入严格改善，旧条目分数最高；尚未布线的几何候选不等于已验证的可行解。
//           if (this.pendingLayouts.length > 4) this.pendingLayouts.shift();
//         }
// 原文件 src/blueprint-planner/compact-layout.ts 第 567 行：
//       } else this.restoreProposal(previous);
// 原文件 src/blueprint-planner/compact-layout.ts 第 578 行：
//     this.pendingLayouts.sort((a, b) => a.cost - b.cost);
//     return !this.pendingRebuild && (this.takePendingLayout(checkBudget) || this.bestEvaluation.feasible);
// 原文件 src/blueprint-planner/compact-layout.ts 第 602 行：
//       this.restoreProposal(this.pendingLayouts.shift()!.state);
//       const evaluation = this.evaluate(undefined, false);
// 原文件 src/blueprint-planner/compact-layout.ts 第 605 行：
//       this.best = this.captureProposal(); this.bestEvaluation = evaluation; this.current = evaluation;
//       this.statistics.layoutBestCost = evaluation.cost;
// 原文件 src/blueprint-planner/compact-layout.ts 第 706 行：
//       const previous = this.captureProposal();
//       this.restoreProposal(this.best);
// 原文件 src/blueprint-planner/compact-layout.ts 第 709 行：
//       this.evaluate(issues, false);
// 原文件 src/blueprint-planner/compact-layout.ts 第 766 行：
//         this.best = this.captureProposal(); this.bestEvaluation = candidate; this.current = candidate;
// 原文件 src/blueprint-planner/compact-layout.ts 第 776 行：
//     this.restoreProposal(pending.previous);
//     this.current = this.evaluate(undefined, false);
// 原文件 src/blueprint-planner/compact-layout.ts 第 782 行：
//     const previous = this.captureProposal();
// 原文件 src/blueprint-planner/compact-layout.ts 第 784 行：
//       this.restoreProposal(this.best);
// 原文件 src/blueprint-planner/compact-layout.ts 第 787 行：
//         const evaluation = this.evaluate(issues, false);
// 原文件 src/blueprint-planner/compact-layout.ts 第 802 行：
//         const pose = this.best.poses[index]!;
// 原文件 src/blueprint-planner/compact-layout.ts 第 806 行：
//       this.restoreProposal(previous);
//       this.current = this.evaluate(undefined, false);
// 原文件 src/blueprint-planner/compact-layout.ts 第 812 行：
//     this.restoreProposal(this.best);
// 原文件 src/blueprint-planner/compact-layout.ts 第 814 行：
//     this.current = this.evaluate(issues, false);
// 原文件 src/blueprint-planner/compact-layout.ts 第 864 行：
//     this.current = this.evaluate(); this.bestEvaluation = this.current; this.best = this.captureProposal();
// 原文件 src/blueprint-planner/compact-layout.ts 第 881 行：
//     // 2026-11-16：最近设施与设备都固定时，仍可移动其他同气体设施来修复覆盖。
//     const environmentPair = issue.kind === "environment-coverage"
//       ? this.environmentPairs.find(pair => indices.includes(pair.device) && indices.includes(pair.environment)) : undefined;
//     if (environmentPair) {
//       const gas = this.network.nodes[environmentPair.device]!.recipe!.requiredEnvironmentAnyOf?.[0];
//       for (const candidate of this.movable) {
//         if (gas && this.network.nodes[candidate]!.recipe?.environmentOutput?.itemId === gas && !indices.includes(candidate)) indices.push(candidate);
//       }
//     }
// 原文件 src/blueprint-planner/compact-layout.ts 第 893 行：
//     // 2026-11-16：端口冲突和断连同样需要针对相关设备提出移动；复用原算子及共同接受、回退、计费路径。
//     if (["disconnected", "port-blocked", "port-competition"].includes(issue.kind)) {
//       this.propose(index, 0.5);
//       return true;
//     }
// 原文件 src/blueprint-planner/compact-layout.ts 第 914 行：
//       const pair = environmentPair;
// 原文件 src/blueprint-planner/compact-layout.ts 第 916 行：
//       const provider = index === pair.device ? pair.environment : index;
//       const environment = this.network.nodes[provider]!, environmentPose = this.poses[provider]!;
// 原文件 src/blueprint-planner/compact-layout.ts 第 923 行：
//       if (index === provider) { dx = -dx; dy = -dy; }
// 原文件 src/blueprint-planner/compact-layout.ts 第 944 行：
//     // 2026-11-16：替代环境设施须一次跨过两轴覆盖缺口，否则最近固定设施会使评分停在平台。
//     if (issue.kind !== "environment-coverage" && dx !== 0 && dy !== 0) { if (this.random() < 0.5) dx = 0; else dy = 0; }
// 原文件 src/blueprint-planner/compact-layout.ts 第 1158 行：
//   private evaluate(issues?: PlannerLayoutIssue[], optimizePorts = true): Evaluation {
// 原文件 src/blueprint-planner/compact-layout.ts 第 1166 行：
//     // AI-CORRECTION 2026-11-16：重分配仅用于生成新提案；检查、恢复和发布必须保留提案携带的端口。
//     if (optimizePorts) this.edges.forEach((edge, index) => { edge.targetKey = this.originalTargetKeys[index]!; edge.sourceKey = this.originalSourceKeys[index]!; });
//     for (const group of optimizePorts ? this.parallelLanes : []) {
// 原文件 src/blueprint-planner/compact-layout.ts 第 1219 行：
//     // 2026-11-16：垂直共用引出格只能交叉直行；任一线路被迫在该格转弯都会占用另一条轴。
//     const straightBlocked = (port: PlannerPort) => {
//       const x = port.outside.x * 2 - port.cell.x, y = port.outside.y * 2 - port.cell.y;
//       if (!(x < 0 || y < 0 || x >= this.statistics.outline.width || y >= this.statistics.outline.height || isOccupied(x, y, port.kind))) return false;
//       // 2026-11-16：相向端口可在同一引出格直连；对面设备本体不是必须转弯的障碍，与 Router 的预留规则一致。
//       const opposed = (other: PlannerPort) => other.kind === port.kind && other.direction !== port.direction
//         && other.edge === opposite(port.edge) && other.outside.x === port.outside.x && other.outside.y === port.outside.y;
//       return !this.edges.some(edge => opposed(this.port(edge.source, edge.sourceKey)) || opposed(this.port(edge.target, edge.targetKey)))
//         && !this.requiredPorts.some(original => opposed(this.port(this.network.nodes.findIndex(node => node.entity.id === original.entityId), portKey(original))));
//     };
// 原文件 src/blueprint-planner/compact-layout.ts 第 1231 行：
//     for (let pass = 0; optimizePorts && pass < 2; pass++) {
//       // AI-REMOVED 2026-11-16:
//       // Reason: 同一不可变已放置端口的坐标键在两轮分配及每条候选边中重复拼接。
//       // Trigger: 检查点固定预算回归接近 60 秒，CPU 采样主要消耗在布局评分。
//       // Evidence: v34-checkpoint CPU profile；键只依赖 port() 缓存的坐标、种类与轴。
//       // Replacement: port() 构造时缓存同一字符串；下方读取，不改变键语义。
//       // Risk: 坐标或旋转改变时必须重建缓存；Human Review: Required。
//       // Original code:
//       // const accessKey = (port: PlannerPort) => `${port.outside.x}/${port.outside.y}/${port.kind}/${Number(port.outside.x !== port.cell.x)}`;
//       // AI-REMOVED 2026-11-16:
//       // Reason: 缓存字段泄露到正式端口对象，破坏端口与恢复结果的结构一致性。
//       // Trigger: layout-consistency、converter-supply 的严格比较失败。
//       // Evidence: run-kGnPMq；Replacement: 实例私有 WeakMap。
//       // Risk: 缓存随端口对象回收，不改变交付结构；Human Review: Required。
//       // Original code:
//       // const accessKey = (port: PlannerPort & { accessKey: string }) => port.accessKey;
//       const accessKey = (port: PlannerPort) => this.placedAccessKeys.get(port)!;
//       // AI-REMOVED 2026-11-16:
//       // Reason: 交叉格硬约束保留在完整几何裁判，撤回尚未验证收益的端口选择启发式。
//       // Trigger: 仓库启动真实回归从 30/min 降至 22.6/min。
//       // Evidence: material-cycle-v17-comparison、material-cycle-v18-score-only 均为 30/min，v18-diagnosis 为 22.6/min。
//       // Replacement: 下方 accesses 与后续 straightBlocked 几何检查。
//       // Risk: 端口重配仍需依靠完整评分拒绝不可直行交叉；Human Review: Required。
//       // Original code:
//       // const accesses = new Map<string, number>(), blockedStraight = new Map<string, number>();
//       const accesses = new Map<string, number>();
//       const changeAccess = (port: PlannerPort, delta: number) => {
//         const key = accessKey(port); accesses.set(key, (accesses.get(key) ?? 0) + delta);
//         // AI-REMOVED 2026-11-16:
//         // Reason: 撤回端口选择启发式的附加索引。Trigger: 仓库启动产率回归。
//         // Evidence: 上方同输入对照。Replacement: 完整几何裁判。Risk: Low。Human Review: Required。
//         // Original code:
//         // if (straightBlocked(port)) blockedStraight.set(key, (blockedStraight.get(key) ?? 0) + delta);
//       };
//       for (const edge of this.edges) {
//         changeAccess(this.port(edge.source, edge.sourceKey), 1);
//         changeAccess(this.port(edge.target, edge.targetKey), 1);
// 原文件 src/blueprint-planner/compact-layout.ts 第 1269 行：
//       for (const port of this.requiredPorts) {
//         changeAccess(this.port(this.network.nodes.findIndex(node => node.entity.id === port.entityId), portKey(port)), 1);
//       }
//       for (const junction of this.junctionPorts) {
//         for (const at of junction.edges) {
//           const edge = this.edges[at]!;
//           changeAccess(this.port(junction.node, junction.source ? edge.sourceKey : edge.targetKey), -1);
//         }
//         // 同一评分内每个“边×端口”的代价不变；排列回溯只读取小矩阵。
//         let workspace = this.assignmentCosts.get(junction);
//         if (!workspace) { workspace = { costs: new Array<number>(junction.edges.length * junction.keys.length).fill(0), chosen: new Int32Array(junction.edges.length), next: new Int32Array(junction.edges.length + 1), prefixCosts: new Array<number>(junction.edges.length + 1).fill(0), bestKeys: [], bestCost: Infinity }; this.assignmentCosts.set(junction, workspace); }
//   // AI-REMOVED 2026-10-14:
//   // Reason: 排列前缀改用固定索引缓冲，取消 push/pop 及每次评分的递归闭包。
//   // Trigger: 高并发内存优化，保持搜索与评分语义。
//   // Evidence: Windows 原任务两路分配采样约 71% 来自 compact-layout.ts。
//   // Replacement: assignPlannerPorts 与 PortAssignmentWorkspace
//   // Risk: 缓冲复用必须保持枚举顺序、状态隔离和负坐标编码；轨迹回归覆盖。
//   // Human Review: Required
//   // Original code:
//   //       const { costs, chosen, bestKeys } = workspace; chosen.length = 0; bestKeys.length = 0;
//         const { costs, bestKeys } = workspace; bestKeys.length = 0; workspace.bestCost = Infinity;
//         for (let offset = 0; offset < junction.edges.length; offset++) {
//           const edge = this.edges[junction.edges[offset]!]!;
//           const other = this.port(junction.source ? edge.target : edge.source, junction.source ? edge.targetKey : edge.sourceKey);
//           for (let index = 0; index < junction.keys.length; index++) {
//             const own = this.port(junction.node, junction.keys[index]!);
//             // 2026-11-14：端口重配与下方正式几何评分共用直连条件；两个普通设备之间仍须留物流格。
//             const direct = edge.minimumCells === 0 && own.outside.x === other.cell.x && own.outside.y === other.cell.y
//               && other.outside.x === own.cell.x && other.outside.y === own.cell.y
//               && (this.logistics[edge.source]! || this.logistics[edge.target]!);
//             // 2026-11-16：改换直连端口也会使对端引出格落入设备本体，候选评分必须同时检查两端。
//             // 2026-11-16：分别累计两端阻塞，避免对端暂时阻塞时抹平本端畅通与阻塞的代价差。
//             const blocked = direct ? 0 : Number(isOccupied(own.outside.x, own.outside.y, own.kind))
//               + Number(isOccupied(other.outside.x, other.outside.y, other.kind));
//             // 2026-11-16：端口重配必须计入其他线路的引出格；仅按距离会把固定近邻直线连接换成永久竞争。
//             // AI-REMOVED 2026-11-16:
//             // Reason: 每个端口候选扫描全部边造成重复工作，改用每轮维护的引出格计数。
//             // Trigger: 人工固定布局端口竞争修复的性能审查。
//             // Evidence: 内层遍历复杂度随边数和候选端口乘积增长。
//             // Replacement: 下方 accesses 索引；Risk: Low；Human Review: Required。
//             // Original code:
//             // const competition = !direct && this.edges.some((candidate, at) => at !== junction.edges[offset]
//             // && ([true, false] as const).some(source => {
//             // if (source === junction.source && junction.edges.includes(at)) return false;
//             // const port = this.port(source ? candidate.source : candidate.target, source ? candidate.sourceKey : candidate.targetKey);
//             // return port.kind === own.kind && port.outside.x === own.outside.x && port.outside.y === own.outside.y
//             // && (port.outside.x !== port.cell.x) === (own.outside.x !== own.cell.x);
//             // }));
//             const competition = !direct && (accesses.get(accessKey(own)) ?? 0)
//               > Number(accessKey(own) === accessKey(other));
//             // AI-REMOVED 2026-11-16:
//             // Reason: 局部端口惩罚改变有限物料循环的线路选择，引入实际产率回归。
//             // Trigger: material-cycle-startup 的 warehouse 验产失败。
//             // Evidence: 同几何裁判下仅移除此启发式，产率恢复 30/min。
//             // Replacement: evaluate 后续共格直行硬检查。Risk: Low。Human Review: Required。
//             // Original code:
//             // const perpendicular = `${own.outside.x}/${own.outside.y}/${own.kind}/${Number(own.outside.x === own.cell.x)}`;
//             // const otherMatches = accessKey(other) === perpendicular;
//             // const forcedTurn = !direct && ((accesses.get(perpendicular) ?? 0) > Number(otherMatches) && straightBlocked(own)
//             //   || (blockedStraight.get(perpendicular) ?? 0) > Number(otherMatches && straightBlocked(other)));
//             const outside = Math.max(0, -own.outside.x) + Math.max(0, -own.outside.y)
//               + Math.max(0, own.outside.x + 1 - this.statistics.outline.width)
//               + Math.max(0, own.outside.y + 1 - this.statistics.outline.height);
//             const length = Math.abs(own.outside.x - other.outside.x) + Math.abs(own.outside.y - other.outside.y);
//             costs[offset * junction.keys.length + index] = blocked * 1000 + (competition ? 1000 : 0) + outside * 1000 + Math.max(length, edge.minimumCells - 1)
//               + Math.max(0, edge.minimumCells - length - 1) * 50
//               + (this.portPenalties.get(junction.edges[offset]! * 2 + Number(junction.source))?.get(junction.keys[index]!) ?? 0);
//           }
//         }
//   // AI-REMOVED 2026-10-14:
//   // Reason: 端口排列递归闭包与动态前缀产生大量分配，改为显式工作区。
//   // Trigger: 高并发内存优化，保持搜索与评分语义。
//   // Evidence: Windows 原任务两路分配采样约 71% 来自 compact-layout.ts。
//   // Replacement: 文件内 assignPlannerPorts；保持候选顺序、剪枝和平局选择
//   // Risk: 缓冲复用必须保持枚举顺序、状态隔离和负坐标编码；轨迹回归覆盖。
//   // Human Review: Required
//   // Original code:
//   //       let bestCost = Infinity;
//   //       const assign = (offset: number, cost: number): void => {
//   //         if (cost >= bestCost) return;
//   //         if (offset === junction.edges.length) {
//   //           bestCost = cost;
//   //           for (let i = 0; i < chosen.length; i++) bestKeys[i] = chosen[i]!;
//   //           return;
//   //         }
//   //         for (let index = 0; index < junction.keys.length; index++) {
//   //           const key = junction.keys[index]!;
//   //           if (chosen.includes(key)) continue;
//   //           // AI-REMOVED 2026-10-13:
//   //           // Reason: 排列树每条路径重复构造相同端口和代价。
//   //           // Trigger: 1GiB 内存目标；Evidence: 单 Worker 分配采样中 assign 占数十 GB。
//   //           // Replacement: 上方每次评分的代价矩阵；Risk: 必须保留枚举顺序及平局规则。
//   //           // Human Review: Required
//   //           // Original code:
//   //           // const edge = this.edges[junction.edges[offset]!]!;
//   //           // const own = this.port(junction.node, key);
//   //           // const other = this.port(junction.source ? edge.target : edge.source, junction.source ? edge.targetKey : edge.sourceKey);
//   //           // const direct = edge.minimumCells === 0 && own.outside.x === other.cell.x && own.outside.y === other.cell.y
//   //           //   && other.outside.x === own.cell.x && other.outside.y === own.cell.y;
//   //           // const blocked = !direct && rects.some((rect, index) => (this.blockedKinds[index]! & (own.kind === "belt" ? 1 : 2)) !== 0 && contains(rect, own.outside));
//   //           // const length = Math.abs(own.outside.x - other.outside.x) + Math.abs(own.outside.y - other.outside.y);
//   //           // const penalty = (blocked ? 1000 : 0) + Math.max(length, edge.minimumCells - 1)
//   //           //   + Math.max(0, edge.minimumCells - length - 1) * 50;
//   //           const penalty = costs[offset * junction.keys.length + index]!;
//   //           chosen.push(key); assign(offset + 1, cost + penalty); chosen.pop();
//   //         }
//   //       };
//   //       assign(0, 0);
//         assignPlannerPorts(workspace, junction.keys, junction.edges.length);
//         for (let offset = 0; offset < junction.edges.length; offset++) {
//           const edge = this.edges[junction.edges[offset]!]!;
//           if (junction.source) edge.sourceKey = bestKeys[offset]!;
//           else edge.targetKey = bestKeys[offset]!;
//           changeAccess(this.port(junction.node, bestKeys[offset]!), 1);
//         }
// 原文件 src/blueprint-planner/compact-layout.ts 第 1627 行：
//     for (let edgeIndex = 0; edgeIndex < endpoints.length; edgeIndex++) {
//       const { source, target, direct } = endpoints[edgeIndex]!;
//       if (direct) continue;
//       for (const port of [source, target]) {
//         const key = (((port.outside.y - portTop) * portWidth + port.outside.x - portLeft) * 2 + (port.kind === "belt" ? 0 : 1)) * 2
//           + Number(port.outside.x === port.cell.x);
//         const other = used[key]!;
//         if (other && other !== edgeIndex + 1 && straightBlocked(port)) {
//           violations++;
//           const oppositeEdge = this.edges[other - 1]!;
//           record?.("port-competition", 1, [this.edges[edgeIndex]!.source, this.edges[edgeIndex]!.target,
//             oppositeEdge.source, oppositeEdge.target], port.outside);
//         }
//       }
//     }
// 原文件 src/blueprint-planner/compact-layout.ts 第 1664 行：
//         && ((other.outside.x !== other.cell.x) === (p.x !== port.cell.x) || straightBlocked(port) || straightBlocked(other))) {
// 原文件 src/blueprint-planner/compact-layout.ts 第 1757 行：
//     // AI-REMOVED 2026-11-16:
//     // Reason: 内部缓存不能成为正式端口的可枚举属性。
//     // Trigger: run-kGnPMq 两项结构一致性回归；Evidence: 严格深比较发现多出 accessKey。
//     // Replacement: 下方私有 WeakMap；Risk: Low；Human Review: Required。
//     // Original code:
//     // const placed = { ...port, cell: { x: port.cell.x + pose.x, y: port.cell.y + pose.y }, outside: { x: port.outside.x + pose.x, y: port.outside.y + pose.y },
//     //   accessKey: `${port.outside.x + pose.x}/${port.outside.y + pose.y}/${port.kind}/${Number(port.outside.x !== port.cell.x)}` };
// 原文件 src/blueprint-planner/compact-layout.ts 第 1765 行：
//     this.placedAccessKeys.set(placed, `${placed.outside.x}/${placed.outside.y}/${placed.kind}/${Number(placed.outside.x !== placed.cell.x)}`);
// 原文件 src/blueprint-planner/compact-layout.ts 第 1852 行：
// // AI-REMOVED 2026-11-16:
// // Reason: 只检查预留轴会把其他线路的必需转弯格视为可直穿通道。
// // Trigger: 原失败用例缩减为 5 设备 3 线路后，布局判可行但真实路由拒绝。
// // Evidence: routing-reserved-turn.test.ts 的不可达回归及合法转弯、相向交叉对照。
// // Replacement: 下方 countDisconnectedKind，复用 Router 的 allowsPlannerReservationTransit。
// // Risk: 更早拒绝不可布线布局会改变搜索轨迹；需保留合法端点接入和相向交叉。
// // Human Review: Required
// // Original code:
// // function countDisconnectedKind(rects: readonly { x: number; y: number; width: number; height: number; blockedKinds: number }[],
// //   edges: readonly { source: PlannerPort; target: PlannerPort; direct: boolean }[], minimumX: number, minimumY: number, width: number, height: number,
// //   bit: number, workspace: { grid: Int32Array; queue: Int32Array }, issues?: PlannerLayoutIssue[]): number {
// //   const kind = bit === 0 ? "belt" : "pipe", mask = 1 << bit;
// //   if (!edges.some(edge => edge.source.kind === kind)) return 0;
// //   const { grid, queue } = workspace;
// //   // 2026-10-21：低位保存连通标签，高两位沿用 Router 的端口预留轴；垂直通道不能被整格封锁。
// //   const labelMask = (1 << ROUTE_RESERVED_AXIS_SHIFT) - 1;
// //   grid.fill(0, 0, width * height);
// //   const at = (x: number, y: number) => x < minimumX || x >= width || y < minimumY || y >= height ? -1 : y * width + x;
// //   const neighbor = (x: number, y: number, direction: number) => at(
// //     x + (direction === 0 ? -1 : direction === 1 ? 1 : 0), y + (direction === 2 ? -1 : direction === 3 ? 1 : 0));
// //   for (const rect of rects) if (rect.blockedKinds & mask) {
// //     for (let y = Math.max(0, rect.y); y < Math.min(height, rect.y + rect.height); y++)
// //       for (let x = Math.max(0, rect.x); x < Math.min(width, rect.x + rect.width); x++) grid[y * width + x] = -1;
// //   }
// //   for (const edge of edges) if (edge.source.kind === kind) for (let side = 0; side < 2; side++) {
// //     const port = side === 0 ? edge.source : edge.target;
// //     const key = at(port.outside.x, port.outside.y);
// //     if (key >= 0 && grid[key]! >= 0) grid[key] = grid[key]! | (1 << (ROUTE_RESERVED_AXIS_SHIFT + Number(port.outside.x !== port.cell.x)));
// //   }
// //   let component = 0;
// //   for (let y = minimumY; y < height; y++) for (let x = Math.max(0, minimumX); x < width; x++) {
// //     const start = at(x, y);
// //     if (grid[start]! < 0 || (grid[start]! & labelMask) !== 0) continue;
// //     grid[start] = grid[start]! | ++component; queue[0] = start;
// //     for (let head = 0, tail = 1; head < tail; head++) {
// //       const cell = queue[head]!, cx = cell % width, cy = Math.floor(cell / width);
// //       for (let direction = 0; direction < 4; direction++) {
// //         const next = neighbor(cx, cy, direction);
// //         if (next < 0 || grid[next]! < 0 || (grid[next]! & labelMask) !== 0
// //           || ((grid[cell]! | grid[next]!) & (1 << (ROUTE_RESERVED_AXIS_SHIFT + Number(direction < 2))))) continue;
// //         grid[next] = grid[next]! | component; queue[tail++] = next;
// //       }
// //     }
// //   }
// //   let count = 0;
// //   for (const edge of edges) {
// //     if (edge.source.kind !== kind || edge.direct) continue;
// //     const a = edge.source.outside, b = edge.target.outside;
// //     // 2026-11-05：接入相邻连通分量时仍须遵守运输轴和禁止回头规则；相邻端点也不能无条件视为可接。
// //     const sourceReverse = a.x > edge.source.cell.x ? 0 : a.x < edge.source.cell.x ? 1 : a.y > edge.source.cell.y ? 2 : 3;
// //     const targetReverse = b.x > edge.target.cell.x ? 0 : b.x < edge.target.cell.x ? 1 : b.y > edge.target.cell.y ? 2 : 3;
// //     const distance = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
// //     const forward = b.x < a.x ? 0 : b.x > a.x ? 1 : b.y < a.y ? 2 : 3;
// //     if (distance === 0 && edge.source.edge !== edge.target.edge
// //       || distance === 1 && forward !== sourceReverse && (forward ^ 1) !== targetReverse) continue;
// //     let connected = false;
// //     for (let side = 0; side < 4 && !connected; side++) {
// //       const source = neighbor(a.x, a.y, side), label = source < 0 || grid[source]! < 0 ? 0 : grid[source]! & labelMask;
// //       if (label <= 0 || side === sourceReverse
// //         || (grid[source]! & (1 << (ROUTE_RESERVED_AXIS_SHIFT + Number(side < 2))))) continue;
// //       for (let other = 0; other < 4; other++) {
// //         const target = neighbor(b.x, b.y, other);
// //         if (target >= 0 && grid[target]! >= 0 && other !== targetReverse
// //           && !(grid[target]! & (1 << (ROUTE_RESERVED_AXIS_SHIFT + Number(other < 2))))
// //           && (grid[target]! & labelMask) === label) { connected = true; break; }
// //       }
// //     }
// //     if (!connected) {
// //       count++;
// //       issues?.push({ kind: "disconnected", amount: 1, entityIds: [edge.source.entityId, edge.target.entityId], position: edge.source.outside });
// //     }
// //   }
// //   return count;
// // }
//
// // AI-REMOVED 2026-11-16:
// // Reason: 高频连通性评分反复构造端口字符串集合和逐边闭包。
// // Trigger: 检查点测试两轮超过 60 秒等待预算。
// // Evidence: 六场景共 600 次摆位对照等价，复杂场景评分耗时下降约 16%～18%。
// // Replacement: 下方同名函数以网格低位暂存端口方向，按物流类型共享访问检查。
// // Risk: 暂存位必须在连通标签计算前清空。
// // Human Review: Required
// // Original code:
// // function countDisconnectedKind(rects: readonly { x: number; y: number; width: number; height: number; blockedKinds: number }[],
// //   edges: readonly { source: PlannerPort; target: PlannerPort; direct: boolean }[], minimumX: number, minimumY: number, width: number, height: number,
// //   bit: number, workspace: { grid: Int32Array; queue: Int32Array }, issues?: PlannerLayoutIssue[]): number {
// //   const kind = bit === 0 ? "belt" : "pipe", mask = 1 << bit;
// //   if (!edges.some(edge => edge.source.kind === kind)) return 0;
// //   const { grid, queue } = workspace;
// //   // 2026-10-21：低位保存连通标签，高两位沿用 Router 的端口预留轴；垂直通道不能被整格封锁。
// //   // AI-CORRECTION 2026-11-16：同时记录必需转弯轴；只有线路自身端点可以释放所属预留轴。
// //   const labelMask = (1 << ROUTE_RESERVED_AXIS_SHIFT) - 1;
// //   grid.fill(0, 0, width * height);
// //   const at = (x: number, y: number) => x < minimumX || x >= width || y < minimumY || y >= height ? -1 : y * width + x;
// //   const neighbor = (x: number, y: number, direction: number) => at(
// //     x + (direction === 0 ? -1 : direction === 1 ? 1 : 0), y + (direction === 2 ? -1 : direction === 3 ? 1 : 0));
// //   for (const rect of rects) if (rect.blockedKinds & mask) {
// //     for (let y = Math.max(0, rect.y); y < Math.min(height, rect.y + rect.height); y++)
// //       for (let x = Math.max(0, rect.x); x < Math.min(width, rect.x + rect.width); x++) grid[y * width + x] = -1;
// //   }
// //   const opposedPorts = new Set(edges.filter(edge => edge.source.kind === kind).flatMap(edge => [edge.source, edge.target])
// //     .map(port => `${port.outside.x}/${port.outside.y}/${port.edge}/${port.direction}`));
// //   for (const edge of edges) if (edge.source.kind === kind) for (let side = 0; side < 2; side++) {
// //     const port = side === 0 ? edge.source : edge.target;
// //     const key = at(port.outside.x, port.outside.y);
// //     if (key >= 0 && grid[key]! >= 0) {
// //       const next = at(port.outside.x * 2 - port.cell.x, port.outside.y * 2 - port.cell.y);
// //       const opposed = opposedPorts.has(`${port.outside.x}/${port.outside.y}/${opposite(port.edge)}/${port.direction === "input" ? "output" : "input"}`);
// //       const forcedTurn = !opposed && (next < 0 || grid[next]! < 0);
// //       grid[key] = grid[key]! | (1 << (ROUTE_RESERVED_AXIS_SHIFT + Number(port.outside.x !== port.cell.x)))
// //         | (forcedTurn ? 1 << (ROUTE_RESERVED_TURN_SHIFT + Number(port.outside.x !== port.cell.x)) : 0);
// //     }
// //   }
// //   let component = 0;
// //   for (let y = minimumY; y < height; y++) for (let x = Math.max(0, minimumX); x < width; x++) {
// //     const start = at(x, y);
// //     if (grid[start]! < 0 || (grid[start]! & labelMask) !== 0) continue;
// //     grid[start] = grid[start]! | ++component; queue[0] = start;
// //     for (let head = 0, tail = 1; head < tail; head++) {
// //       const cell = queue[head]!, cx = cell % width, cy = Math.floor(cell / width);
// //       for (let direction = 0; direction < 4; direction++) {
// //         const next = neighbor(cx, cy, direction);
// //         if (next < 0 || grid[next]! < 0 || (grid[next]! & labelMask) !== 0
// //           || (((grid[cell]! | grid[next]!) >>> ROUTE_RESERVED_TURN_SHIFT) & 3)
// //           || ((grid[cell]! | grid[next]!) & (1 << (ROUTE_RESERVED_AXIS_SHIFT + Number(direction < 2))))) continue;
// //         grid[next] = grid[next]! | component; queue[tail++] = next;
// //       }
// //     }
// //   }
// //   let count = 0;
// //   for (const edge of edges) {
// //     if (edge.source.kind !== kind || edge.direct) continue;
// //     const a = edge.source.outside, b = edge.target.outside;
// //     // 2026-11-05：接入相邻连通分量时仍须遵守运输轴和禁止回头规则；相邻端点也不能无条件视为可接。
// //     const sourceReverse = a.x > edge.source.cell.x ? 0 : a.x < edge.source.cell.x ? 1 : a.y > edge.source.cell.y ? 2 : 3;
// //     const targetReverse = b.x > edge.target.cell.x ? 0 : b.x < edge.target.cell.x ? 1 : b.y > edge.target.cell.y ? 2 : 3;
// //     const distance = Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
// //     const forward = b.x < a.x ? 0 : b.x > a.x ? 1 : b.y < a.y ? 2 : 3;
// //     const sourceKey = at(a.x, a.y), targetKey = at(b.x, b.y);
// //     const sourceDirection = EDGES.indexOf(edge.source.edge), finalDirection = EDGES.indexOf(opposite(edge.target.edge));
// //     const allows = (cell: number, incoming: number, outgoing: number, ownedAxes: number) => cell >= 0 && grid[cell]! >= 0
// //       && allowsPlannerReservationTransit(grid[cell]! | (((grid[cell]! >>> ROUTE_RESERVED_AXIS_SHIFT) & 3) ? ROUTE_RESERVED : 0),
// //         incoming, outgoing, ownedAxes);
// //     if (distance === 0 && edge.source.edge !== edge.target.edge
// //       && allows(sourceKey, sourceDirection, finalDirection, (1 << (sourceDirection % 2)) | (1 << (finalDirection % 2)))) continue;
// //     const directionOf = [3, 1, 0, 2];
// //     if (distance === 1 && forward !== sourceReverse && (forward ^ 1) !== targetReverse
// //       && allows(sourceKey, sourceDirection, directionOf[forward]!, 1 << (sourceDirection % 2))
// //       && allows(targetKey, directionOf[forward]!, finalDirection, 1 << (finalDirection % 2))) continue;
// //     let connected = false;
// //     for (let side = 0; side < 4 && !connected; side++) {
// //       const source = neighbor(a.x, a.y, side), label = source < 0 || grid[source]! < 0 ? 0 : grid[source]! & labelMask;
// //       if (label <= 0 || side === sourceReverse
// //         || !allows(sourceKey, sourceDirection, directionOf[side]!, 1 << (sourceDirection % 2))
// //         || ((grid[source]! >>> ROUTE_RESERVED_TURN_SHIFT) & 3)
// //         || (grid[source]! & (1 << (ROUTE_RESERVED_AXIS_SHIFT + Number(side < 2))))) continue;
// //       for (let other = 0; other < 4; other++) {
// //         const target = neighbor(b.x, b.y, other);
// //         if (target >= 0 && grid[target]! >= 0 && other !== targetReverse
// //           && allows(targetKey, (directionOf[other]! + 2) % 4, finalDirection, 1 << (finalDirection % 2))
// //           && !((grid[target]! >>> ROUTE_RESERVED_TURN_SHIFT) & 3)
// //           && !(grid[target]! & (1 << (ROUTE_RESERVED_AXIS_SHIFT + Number(other < 2))))
// //           && (grid[target]! & labelMask) === label) { connected = true; break; }
// //       }
// //     }
// //     if (!connected) {
// //       count++;
// //       issues?.push({ kind: "disconnected", amount: 1, entityIds: [edge.source.entityId, edge.target.entityId], position: edge.source.outside });
// //     }
// //   }
// //   return count;
// // }
// //
// // /** 固定索引前缀避免递归闭包分配；枚举与旧搜索完全同序，同分保留先到方案。 */
// // // AI-CORRECTION 2026-10-14：复测发现递归仍产生分配，最终以迭代游标遍历同一棵排列树。
// // // AI-REMOVED 2026-10-14:
// // // Reason: 递归参数及反复写对象数值仍产生分配；改为有界深度优先游标。
// // // Trigger: Windows 分配复测仍约 108MiB/s，驻留内存未明显下降。
// // // Evidence: reuse-profile 的评分与排列仍占分配约 65%。
// // // Replacement: 同名函数的迭代枚举与固定前缀代价缓冲
// // // Risk: 必须保持枚举平局及坐标/连通评分；固定轨迹与独立回归验证。
// // // Human Review: Required
// // // Original code:
// // // function assignPlannerPorts(workspace: PortAssignmentWorkspace, keys: readonly string[], count: number, offset: number, cost: number): void {
// // //   if (cost >= workspace.bestCost) return;
// // //   if (offset === count) {
// // //     workspace.bestCost = cost;
// // //     for (let i = 0; i < count; i++) workspace.bestKeys[i] = keys[workspace.chosen[i]!]!;
// // //     return;
// // //   }
// // //   for (let index = 0; index < keys.length; index++) {
// // //     let used = false;
// // //     for (let i = 0; i < offset; i++) if (workspace.chosen[i] === index) { used = true; break; }
// // //     if (used) continue;
// // //     workspace.chosen[offset] = index;
// // //     assignPlannerPorts(workspace, keys, count, offset + 1, cost + workspace.costs[offset * keys.length + index]!);
// // //   }
// // // }
//
// 原文件 src/blueprint-planner/compact-layout.ts 第 2058 行：
//   // AI-CORRECTION 2026-11-16：同时记录必需转弯轴；只有线路自身端点可以释放所属预留轴。
//   // 2026-11-16：低 8 位先暂存输入/输出方向；写完预留轴后清零，再作为连通标签，避免逐次分配字符串集合。
// 原文件 src/blueprint-planner/compact-layout.ts 第 2072 行：
//     if (key >= 0 && grid[key]! >= 0) grid[key] = grid[key]! | (1 << (EDGES.indexOf(port.edge) + (port.direction === "input" ? 0 : 4)));
//   }
//   for (const edge of edges) if (edge.source.kind === kind) for (let side = 0; side < 2; side++) {
//     const port = side === 0 ? edge.source : edge.target;
//     const key = at(port.outside.x, port.outside.y);
//     if (key >= 0 && grid[key]! >= 0) {
//       const next = at(port.outside.x * 2 - port.cell.x, port.outside.y * 2 - port.cell.y);
//       const opposed = (grid[key]! & (1 << (EDGES.indexOf(opposite(port.edge)) + (port.direction === "input" ? 4 : 0)))) !== 0;
//       const forcedTurn = !opposed && (next < 0 || grid[next]! < 0);
//       grid[key] = grid[key]! | (1 << (ROUTE_RESERVED_AXIS_SHIFT + Number(port.outside.x !== port.cell.x)))
//         | (forcedTurn ? 1 << (ROUTE_RESERVED_TURN_SHIFT + Number(port.outside.x !== port.cell.x)) : 0);
//     }
//   }
//   for (const edge of edges) if (edge.source.kind === kind) for (let side = 0; side < 2; side++) {
//     const port = side === 0 ? edge.source : edge.target;
//     const key = at(port.outside.x, port.outside.y);
//     if (key >= 0 && grid[key]! >= 0) grid[key] = grid[key]! & ~255;
// 原文件 src/blueprint-planner/compact-layout.ts 第 2100 行：
//           || (((grid[cell]! | grid[next]!) >>> ROUTE_RESERVED_TURN_SHIFT) & 3)
// 原文件 src/blueprint-planner/compact-layout.ts 第 2106 行：
//   const allows = (cell: number, incoming: number, outgoing: number, ownedAxes: number) => cell >= 0 && grid[cell]! >= 0
//     && allowsPlannerReservationTransit(grid[cell]! | (((grid[cell]! >>> ROUTE_RESERVED_AXIS_SHIFT) & 3) ? ROUTE_RESERVED : 0),
//       incoming, outgoing, ownedAxes);
//   const directionOf = [3, 1, 0, 2];
// 原文件 src/blueprint-planner/compact-layout.ts 第 2119 行：
//     const sourceKey = at(a.x, a.y), targetKey = at(b.x, b.y);
//     const sourceDirection = EDGES.indexOf(edge.source.edge), finalDirection = EDGES.indexOf(opposite(edge.target.edge));
//
// 原文件 src/blueprint-planner/compact-layout.ts 第 2123 行：
//       && allows(sourceKey, sourceDirection, finalDirection, (1 << (sourceDirection % 2)) | (1 << (finalDirection % 2)))) continue;
//     if (distance === 1 && forward !== sourceReverse && (forward ^ 1) !== targetReverse
//       && allows(sourceKey, sourceDirection, directionOf[forward]!, 1 << (sourceDirection % 2))
//       && allows(targetKey, directionOf[forward]!, finalDirection, 1 << (finalDirection % 2))) continue;
// 原文件 src/blueprint-planner/compact-layout.ts 第 2131 行：
//         || !allows(sourceKey, sourceDirection, directionOf[side]!, 1 << (sourceDirection % 2))
//         || ((grid[source]! >>> ROUTE_RESERVED_TURN_SHIFT) & 3)
// 原文件 src/blueprint-planner/compact-layout.ts 第 2137 行：
//           && allows(targetKey, (directionOf[other]! + 2) % 4, finalDirection, 1 << (finalDirection % 2))
//           && !((grid[target]! >>> ROUTE_RESERVED_TURN_SHIFT) & 3)
