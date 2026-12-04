import type { BlueprintPlannerRequest } from "@/domain/blueprint-planner";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import { resolvePlannerOutputAttempt, MAX_PLANNER_OUTPUT_MODES } from "./output-policy";
import { createConverterSupplyContext, planConverterSupply } from "./converter-supply";
import { PlannerCandidateError, type PlannerNetwork } from "./model";
import { PlannerRandom, plannerRandomSeed } from "./search-random";
import { plannerAttemptStrategy, type PlannerAttemptStrategy } from "./strategy-schedule";
import { ItemDomainFlag } from "@/domain/shared/item-domain-flags";
import { PlannerItemRules } from "@/shared/planner-item-policy";
import { LOGISTICS_KIND } from "@/domain/shared/logistics";
import { transportCapacity } from "./geometry";
import { capturePlannerSeed, type PlannerSearchSeed } from "./search-seed";
import type { PlannerSearchSession } from "./search-sessions";
import { createSha256CanonicalHash } from "@/shared/storage/hash-utils";
import { isRoutingReactor } from "./reactor-routing";
import type { ReactorProductionDomain } from "./reactor-production";
import { frozenManualTopology } from "./manual-constraints";
import { isPlannerOutputBranchDomain, plannerOutputBranchDomain, type PlannerOutputBranchDomain } from "./deterministic-branch-output";

/** 离散候选轴；混合进位按需展开，避免复制尺寸×设备×拓扑的笛卡尔积。 */
export interface PlannerUnitCatalog {
  /** 已验证成果本身也是一个具体设备与拓扑候选，不能被新构网候选挤掉。 */
  readonly reference?: { readonly id: string; readonly seed: PlannerSearchSeed };
  readonly reactors?: true;
  readonly reactorProduction?: ReactorProductionDomain;
  readonly outputs: readonly number[];
  readonly packings: readonly string[];
  readonly outputBranches?: PlannerOutputBranchDomain;
  readonly converters: readonly number[];
  readonly conduits: readonly ("shared" | "trunk" | "local")[];
  readonly reductions: readonly string[];
  /** 布局组合的显式配额槽；重复的 0 保证融合搜索保有一半组合。 */
  readonly partitionDepths?: readonly number[];
}

export interface PlannerUnitProgress {
  cursor: number;
  used: number;
  strategy?: PlannerAttemptStrategy;
  /** 未验收的搜索状态只用于本单元续搜，不进入正式最优或已验证种子池。 */
  seed?: PlannerSearchSeed;
}

export function plannerUnitCount(catalog: PlannerUnitCatalog): bigint {
  const count = catalog.packings.reduce((sum, value) => sum + BigInt(value), 0n)
    * BigInt(catalog.converters.length) * BigInt(catalog.conduits.length) * (1n << BigInt(catalog.reductions.length))
    * BigInt(catalog.partitionDepths?.length ?? 1);
  if (count <= 0n) throw new Error("搜索组合数量无效。");
  return count * (catalog.reactors ? 2n : 1n) * BigInt(catalog.reactorProduction?.count ?? "1")
    + BigInt(catalog.reference !== undefined);
}

export function assertPlannerUnitCatalog(catalog: PlannerUnitCatalog): void {
  if (!catalog || catalog.outputBranches !== undefined && !isPlannerOutputBranchDomain(catalog.outputBranches)
    || catalog.reactorProduction !== undefined && (!catalog.reactorProduction
      || typeof catalog.reactorProduction.count !== "string" || !/^[1-9]\d*$/.test(catalog.reactorProduction.count))
    || catalog.reactors !== undefined && catalog.reactors !== true || !Array.isArray(catalog.outputs) || !Array.isArray(catalog.converters) || !Array.isArray(catalog.conduits)
    || catalog.partitionDepths !== undefined && (!Array.isArray(catalog.partitionDepths) || !catalog.partitionDepths.length
      || catalog.partitionDepths.some(depth => !Number.isSafeInteger(depth) || depth < 0 || depth > 2))
    || catalog.reference !== undefined && (!catalog.reference || typeof catalog.reference.id !== "string"
      || !catalog.reference.id || catalog.reference.id.length > 200 || !catalog.reference.seed)
    || !Array.isArray(catalog.reductions) || catalog.reductions.some(value => typeof value !== "string" || !value)
    || new Set(catalog.reductions).size !== catalog.reductions.length
    || !Array.isArray(catalog.packings) || catalog.packings.length !== catalog.outputs.length
    || catalog.packings.some(value => typeof value !== "string" || !/^[1-9]\d*$/.test(value))
    || catalog.outputs.some(value => !Number.isSafeInteger(value) || value < 0 || value >= MAX_PLANNER_OUTPUT_MODES)
    || catalog.converters.some(value => !Number.isSafeInteger(value) || value < 0)
    || catalog.conduits.some(value => !["shared", "trunk", "local"].includes(value))
    || [catalog.outputs, catalog.converters, catalog.conduits].some(values => new Set(values).size !== values.length)) {
    throw new Error("搜索组合目录无效。");
  }
  plannerUnitCount(catalog);
}

export async function createPlannerUnitCatalog(registry: RegistryContract, request: BlueprintPlannerRequest, network: PlannerNetwork,
  checkBudget: () => void = () => undefined, reactorProduction?: ReactorProductionDomain): Promise<PlannerUnitCatalog> {
  const modes = new Set<string>(), outputs: number[] = [];
  for (let index = 0; index < MAX_PLANNER_OUTPUT_MODES; index++) {
    const key = JSON.stringify(resolvePlannerOutputAttempt(request, index).request.options);
    if (!modes.has(key)) { outputs.push(index); modes.add(key); }
  }
  const context = createConverterSupplyContext(registry, network);
  const count = context.consumers.length;
  const converters: number[] = [], seen = new Set<string>();
  const variants = Math.max(1, 3 * count ** 2) * Number(request.options.converterStartup === "manual" || request.options.converterStartup === "tank" ? 2 : 1);
  for (let index = 0; index < variants; index++) {
    checkBudget();
    if (index > 0 && index % 64 === 0) await new Promise<void>(resolve => setTimeout(resolve, 0));
    if (reactorProduction) {
      // 共池会改变消费者数量和排序。同一分池结果不能作为其它分组的重复证明。
      converters.push(index);
      continue;
    }
    try {
      const flows = planConverterSupply(registry, network, index, context);
      const rows = flows.map(flow => [flow.entityId, flow.itemId, flow.sourceId, flow.perMinute, flow.storageGroupIds]);
      rows.sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
      const key = await createSha256CanonicalHash(rows);
      if (!seen.has(key)) { converters.push(index); seen.add(key); }
    } catch (error) {
      if (!(error instanceof PlannerCandidateError)) throw error;
    }
  }
  if (!converters.length) throw new Error("没有满足启动策略的转换机供料组合。");
  // 源汇整数选型沿用既有进位规则；每种输出物品的可用箱数范围单独进入设备轴。
  const sinks = new Map<string, number>();
  for (const node of network.nodes) if (node.purpose === "product" || node.purpose === "byproduct") {
    for (const input of node.inputs) sinks.set(input.itemId, (sinks.get(input.itemId) ?? 0) + input.perMinute);
  }
  const packings = outputs.map(output => {
    const rules = new PlannerItemRules(registry, resolvePlannerOutputAttempt(request, output).request.options);
    let count = 1n;
    for (const [item, rate] of sinks) {
      if (registry.queries.resolveItemDomain(item) !== ItemDomainFlag.Solid || rules.output(item) === "warehouse") continue;
      const lanes = Math.max(1, Math.ceil(rate / transportCapacity(LOGISTICS_KIND.belt) - 1e-6));
      const ports = registry.queries.findEntityDefinition("storager_1")!.portGroups.filter(group => group.direction === "input")
        .reduce((sum, group) => sum + group.ports.length, 0);
      count *= BigInt(lanes - Math.ceil(lanes / Math.max(1, ports)) + 1);
    }
    return count.toString();
  });
  // AI-REMOVED 2026-11-29: 物品级供液选择也可能需要拓扑分支。Trigger: ST3-RQ-004。
  // Evidence: PlannerItemRules.supply 优先读取物品覆盖。Replacement: 下方检查实际供液规则。Risk: Low。Human Review: Required。
  // Original code:
  // const hasFluidSupply = request.options.fluidSupply === "conduit" && network.nodes.some(node => node.inputs.some(flow => registry.queries.resolveItemDomain(flow.itemId) !== ItemDomainFlag.Solid));
  const itemRules = new PlannerItemRules(registry, request.options);
  const hasFluidSupply = network.nodes.some(node => node.inputs.some(flow => !itemRules.isSolid(flow.itemId) && itemRules.supply(flow.itemId) === "conduit"));
  const policy = request.options.blueprintOptimizations;
  const reductions = request.blueprintSource ? network.nodes.filter(node => ["environment", "supply", "product"].includes(node.purpose)
    && (!policy || policy.mergeBoundaryFacilities && ["supply", "product"].includes(node.purpose))
    && (request.options.warehousePortPlacement !== "full-side" || !["loader_1", "unloader_1"].includes(node.entity.definitionId)))
    .map(node => node.entity.id).sort() : [];
  const outputBranches = plannerOutputBranchDomain(registry, request, network);
  const catalog: PlannerUnitCatalog = { outputs, packings, converters, reductions, ...(outputBranches ? { outputBranches } : {}),
    ...(reactorProduction ? { reactorProduction } : {}),
    ...(!request.blueprintSource && !frozenManualTopology(network) && network.nodes.some(isRoutingReactor) ? { reactors: true as const } : {}),
    conduits: hasFluidSupply ? ["shared", "trunk", "local"] : ["shared"],
    ...(!request.blueprintSource ? { partitionDepths: [0, 1, 0, 2] } : {}) };
  plannerUnitCount(catalog);
  return catalog;
}

/** 语义结构决定匹配、装置和边界轨迹，选中身份及重访决定布局初始流。 */
export function plannerUnitRandomFields(seed: number, structure: string, unit: string, visit: number | bigint): PlannerAttemptStrategy {
  const fixed = plannerAttemptStrategy(plannerRandomSeed(`${seed}/${structure.split("/").slice(2).join("/")}`));
  const layout = new PlannerRandom(plannerRandomSeed(`${seed}/${unit}/${visit}`));
  return { ...fixed, layoutSeed: layout.next() };
}

/** 以已有语义结构还原原目录的初次准备位置。超出原目录的组合另行取首值。 */
// AI-REMOVED 2026-11-29:
// Reason: 旧准备编号不再依赖分片布局与组合基数的混合进位。
// Trigger: 普通自动规划和高级自动规划共用生产准备、尺寸分片及组合调度。
// Evidence: 原路径读取摆位状态或单独推导人工准备游标。
// Replacement: 将执行访次从组合策略直接传给候选。
// Risk: 旧算法计算缓存需要迁移。Human Review: Required。
// Original code:
// export function plannerUnitInitialOrdinal(catalog: PlannerUnitCatalog, output: number, packing: bigint,
//   conduit: PlannerUnitCatalog["conduits"][number], converter: number, reduction: bigint, partition: number, reactor: number): bigint | undefined {
//   const outputIndex = catalog.outputs.indexOf(output);
//   const packingCount = catalog.packings[outputIndex];
//   const conduitIndex = catalog.conduits.indexOf(conduit);
//   const converterIndex = catalog.converters.indexOf(converter);
//   const depth = (catalog.partitionDepths ?? [0])[partition];
//   if (packingCount === undefined || packing >= BigInt(packingCount) || conduitIndex < 0 || converterIndex < 0 || depth === undefined) return undefined;
//   const packingOrdinal = catalog.packings.slice(0, outputIndex).reduce((total, count) => total + BigInt(count), packing);
//   const offset = depth > 0 ? depth : partition;
//   const conduitOrdinal = (conduitIndex - offset % catalog.conduits.length + catalog.conduits.length) % catalog.conduits.length;
//   let position = packingOrdinal * BigInt(catalog.conduits.length) + BigInt(conduitOrdinal);
//   position = position * BigInt(catalog.converters.length) + BigInt(converterIndex);
//   position = position * (1n << BigInt(catalog.reductions.length)) + reduction;
//   position = position * BigInt(catalog.partitionDepths?.length ?? 1) + BigInt(partition);
//   return position * BigInt(catalog.reactors ? 2 : 1) + BigInt(reactor) + BigInt(catalog.reference !== undefined);
// }

/** 随机只作用于布局轨迹；设备选型与逻辑拓扑由单元身份确定，不在批次内重抽。 */
export function plannerUnitStrategy(catalog: PlannerUnitCatalog, dimension: string, cursor: number, seed: number): PlannerAttemptStrategy {
  if (!Number.isSafeInteger(cursor) || cursor < 0) throw new Error("搜索组合游标无效。");
  const count = plannerUnitCount(catalog);
  const position = BigInt(cursor);
  const round = position / count;
  let index = position % count;
  if (catalog.reference !== undefined) {
    if (index === 0n) {
      const fixed = plannerAttemptStrategy(plannerRandomSeed(`${seed}/reference/${catalog.reference.id}`));
      return { ...fixed, reactorCursor: undefined, unitKey: `${dimension}/reference/${encodeURIComponent(catalog.reference.id)}`,
        unitReference: catalog.reference.id, unitReduction: [], reduce: false, restart: false, groupPoseVisit: Number(round),
        layoutSeed: plannerRandomSeed(`${seed}/${dimension}/${catalog.reference.id}/${round}`) };
    }
    index--;
  }
  const productionCount = BigInt(catalog.reactorProduction?.count ?? "1");
  const reactorProductionIndex = catalog.reactorProduction ? String(index % productionCount) : undefined;
  index /= productionCount;
  const reactorSlot = catalog.reactors && index % 2n === 1n;
  if (catalog.reactors) index /= 2n;
  const take = (size: bigint) => { const value = index % size; index /= size; return value; };
  const partitionSlot = Number(take(BigInt(catalog.partitionDepths?.length ?? 1)));
  const partitionDepth = catalog.partitionDepths?.[partitionSlot] ?? 0;
  const mask = take(1n << BigInt(catalog.reductions.length));
  const unitReduction = catalog.reductions.filter((_, index) => Boolean(mask & (1n << BigInt(index))));
  const converter = catalog.converters[Number(take(BigInt(catalog.converters.length)))]!;
  // 2026-11-06：按分区槽轮转供液拓扑，有限预算前缀也覆盖各拓扑；每个槽仍完整且唯一遍历笛卡尔积。
  // Windows 20M 仅推进到第 6～7 个组合，原顺序直到第 9 个才尝试局部供液。
  // 订正 2026-11-06：全量 32 个分片游标范围为 5～8；200 个完成组合中局部供液仍为零。
  // AI-CORRECTION 2026-11-06：粗层先尝试干线，细层先尝试局部供液；两类融合槽仍分散拓扑。
  // 冷启动细分模块+局部供液在 32802 次通过 Dense；按槽号轮转会把该组合推迟到第 12 个。
  const conduitOffset = partitionDepth > 0 ? partitionDepth : partitionSlot;
  const conduitTopology = catalog.conduits[(Number(take(BigInt(catalog.conduits.length))) + conduitOffset) % catalog.conduits.length]!;
  let outputIndex = 0;
  while (index >= BigInt(catalog.packings[outputIndex]!)) index -= BigInt(catalog.packings[outputIndex++]!);
  const packing = Number(index), output = catalog.outputs[outputIndex]!;
  const grouping = reactorProductionIndex === undefined ? "" : `/reactorProduction=${reactorProductionIndex}`;
  const structuralKey = `${dimension}/${output}/${packing}/${conduitTopology}/${converter}/${mask.toString(16)}${grouping}`;
  // 偶数槽始终推进普通目录。奇数槽轮转借池接法，每种接法还会重访以尝试新的摆位。
  let visit = round;
  while (visit % 2n) visit /= 2n;
  const reactorCursor = reactorSlot ? Number(visit / 2n) + 1 : 0;
  const unitKey = structuralKey + (reactorCursor ? `/reactor-${reactorCursor}` : "") + (partitionSlot ? `/partition-${partitionSlot}` : "");
  const random = plannerUnitRandomFields(seed, structuralKey, unitKey, round);
  return { ...random, unitKey, groupPoseVisit: Number(round), reactorProductionIndex, reactorCursor: reactorCursor || undefined, unitReduction, partitionDepth, outputSeed: output, packingSeed: packing, converterSeed: converter,
    conduitTopology, restart: true, reduce: unitReduction.length > 0 };
}

/** 每次领取完整剩余批次；总预算尾额不会生成比 X 更小的新搜索单元。 */
export function plannerUnitQuota(available: number, limit: number, used = 0): number {
  if (![available, limit, used].every(Number.isSafeInteger) || available < 0 || limit <= 0 || used < 0 || used >= limit) throw new Error("搜索单元预算无效。");
  const remaining = limit - used;
  return available >= remaining ? remaining : 0;
}

/** 尺寸不同仍可复用兼容组合的摆位，但端口边界及设备、拓扑选择必须保持一致。 */
export function plannerUnitsCompatible(previous: string | undefined, current: string | undefined): boolean {
  if (previous?.includes("/reactor-") || current?.includes("/reactor-")) return previous === current;
  return previous !== undefined && current !== undefined && previous.split("/").slice(2).join("/") === current.split("/").slice(2).join("/");
}

export function capturePlannerUnitSeed(request: BlueprintPlannerRequest, unitKey: string | undefined, session: PlannerSearchSession | undefined): PlannerSearchSeed | undefined {
  if (!unitKey || !session) return undefined;
  session.search.applyBest();
  const { outline: { width, height }, attemptStrategy } = session.search.statistics;
  return { ...capturePlannerSeed(request, session.network, session.wires, [], width, height), unitKey,
    groupPoseVisit: session.network.manualTransform ? attemptStrategy?.groupPoseVisit : undefined,
    supplyExchange: session.production?.supplyExchange && { ...session.production.supplyExchange } };
}
