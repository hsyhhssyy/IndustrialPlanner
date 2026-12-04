import type { BlueprintPlannerResult } from "@/domain/blueprint-planner";
import { assertPlannerManualDimensionCompatibility, validatePlannerDimensionOptions } from "@/shared/planner-dimension-limits";
import { isReactorPoolDefinition } from "@/shared/registry/reactor-pools";
import { hasPlannerAxisConstraints } from "@/shared/planner-dimension-limits";
import { assertManualFrameOutline, hasManualWarehouseEdges, manualWarehouseMask } from "./manual-frame";
import { assertManualEntities } from "./manual-constraints";
import { manualNeedsPreparation } from "@/shared/planner-manual-binding";
import { assertManualTopology } from "./manual-verification";
import { restorePlannerSeed } from "./search-seed";
import { restorePlannerOutputRequest } from "./output-policy";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import { resolveEntityGridRect } from "@/shared/geometry/power-range";
import type { PlannerCandidate } from "./candidate";
import { PlannerBoundary } from "./boundary";
import { createPlainNode } from "./placement";
import type { PlannerNode } from "./model";
import { configuredReactorProductionChannels } from "./reactor-production";
import { assertPlannerOutline } from "./search-outline";
import type { BlueprintPlannerRequest } from "@/domain/blueprint-planner";
import type { SimulationBlueprintRunReport, SimulationBlueprintRunRequest } from "@/domain/simulation";
import type { PlannerSupplyAudit } from "./supply-audit";
import { meetsStashSubmission } from "./stash-submission";
import { matchesPlannerDimensionConstraint, resolvePlannerDimensionConstraint } from "@/shared/planner-dimension-limits";

import { resolveSimulationEngineForBase } from "@/shared/simulation-engine";

/** Factorio 的 EDA 验收沿用每仿真秒两个真实 tick。 */
export function resolvePlannerVerificationEngine(registry: RegistryContract, baseId: string): SimulationBlueprintRunRequest["engine"] {
  return resolveSimulationEngineForBase(registry.baseDefinitions, baseId) === "factorio-dense"
    ? { kind: "factorio-dense", ticksPerSecond: 2 }
    : undefined;
}

/** 原图任务按净产率交付；识别、验收、复制和迁移使用同一输入扣除规则。 */
export function plannerOutputPerMinute(request: Pick<BlueprintPlannerRequest, "blueprintSource">,
  report: SimulationBlueprintRunReport, itemId: string): number {
  return (report.probes.find(probe => probe.id === itemId)?.perMinute ?? 0)
    - (request.blueprintSource ? report.probes.find(probe => probe.id === `input:${itemId}`)?.perMinute ?? 0 : 0);
}

export function meetsOperatingLimits(audit: PlannerSupplyAudit, report: SimulationBlueprintRunReport): boolean {
  return (audit.startupProduction ?? []).every(limit => {
    const measured = report.probes.find(probe => probe.id === `startup:${limit.entityId}`)?.perMinute;
    return measured !== undefined && Number.isFinite(measured) && measured + 1e-6 >= limit.perMinute;
  }) && (audit.startupStorage ?? []).every(storage => {
    const input = report.probes.find(probe => probe.id === `startup-storage:input:${storage.entityId}`)?.amount;
    const output = report.probes.find(probe => probe.id === `startup-storage:output:${storage.entityId}`)?.amount;
    // 离散搬运允许窗口端点相差一个物品；每只启动罐分别检查，禁止库存互相抵消。
    return input !== undefined && output !== undefined && Number.isFinite(input) && Number.isFinite(output)
      && input >= 0 && output >= 0 && output <= input + 1;
  }) && audit.operatingLimits.every(limit => {
    const measured = report.probes.find(probe => probe.id === `operating:${limit.entityId}`)?.perMinute;
    return measured !== undefined && Number.isFinite(measured) && measured >= 0 && measured <= limit.perMinute + 1e-6;
  });
}

export function meetsProductionTargets(request: BlueprintPlannerRequest, report: SimulationBlueprintRunReport): boolean {
  if (report.status !== "completed" || report.observationSeconds <= 0 || !meetsStashSubmission(report)
    || report.diagnostics.some((entry) => entry.severity === "error")
    || report.deviceStatuses.some((entry) => entry.status === "not-in-power-net" || entry.status === "no-power")) return false;
  return request.plan.targets.every(target => plannerOutputPerMinute(request, report, target.itemId) + 1e-6 >= target.perMinute);
}


/** 每个已选通道至少安排四个目标周期；实际执行仍受墙钟预算约束。 */
export function reactorProductionObservationSeconds(nodes: readonly Pick<PlannerNode, "reactorChannels">[]): number {
  const slowest = nodes.reduce((minimum, node) => node.reactorChannels?.reduce((rate, channel) =>
    Math.min(rate, channel.cyclesPerMinute), minimum) ?? minimum, Infinity);
  return Math.max(120, Math.ceil(240 / slowest));
}

export function hasReactorProductionCompletionEvidence(candidate: PlannerCandidate, report: SimulationBlueprintRunReport): boolean {
  return (candidate.seed?.network.nodes ?? []).every(pool => (pool.reactorChannels ?? []).every(channel =>
    report?.analysis?.channels.find(row => row.entityId === pool.entity.id && row.channelId === channel.channelId)
      ?.completedCyclesByRecipe !== undefined));
}

/** 通道用真实完工核对产能；配方库存变化和跨池端口流量共同核对持续供排。 */
export function meetsReactorProduction(registry: RegistryContract, candidate: PlannerCandidate,
  report: SimulationBlueprintRunReport): boolean {
  const pools = candidate.seed?.network.nodes.filter(node => node.reactorChannels?.length) ?? [];
  if (!pools.length) return true;
  const analysis = report.analysis;
  if (!analysis || report.status !== "completed" || report.observationSeconds <= 0) return false;
  const entityByPort = new Map(analysis.ports.map(port => [port.id, port.entityId]));
  return pools.every(pool => {
    const entityId = pool.entity.id;
    const batchByItem = new Map<string, number>();
    const inventoryChange = new Map<string, number[]>();
    const netTransfers = new Map<string, number[]>();
    const add = (byItem: Map<string, number[]>, itemId: string, windows: readonly number[], multiplier: number) => {
      const totals = byItem.get(itemId) ?? [0, 0, 0, 0];
      for (let window = 0; window < 4; window++) totals[window]! += windows[window]! * multiplier;
      byItem.set(itemId, totals);
    };
    for (const channel of pool.reactorChannels!) {
      const recipe = registry.queries.findRecipeDefinition(channel.recipeId);
      const observed = analysis.channels.find(row => row.entityId === entityId && row.channelId === channel.channelId);
      if (!recipe || observed?.configuredRecipeId !== channel.recipeId || !observed.manual) return false;
      const completed = observed.completedCyclesByRecipe?.[channel.recipeId];
      if (!completed || completed.length !== 4 || completed.some(count => !Number.isSafeInteger(count) || count < 0)) return false;
      const early = completed[0]! + completed[1]!;
      const late = completed[2]! + completed[3]!;
      // 两半各自允许窗边界切开一个生产批次，每半仍至少要有一次实际完工。
      const minimum = Math.max(1, Math.ceil(channel.cyclesPerMinute * report.observationSeconds / 120 - 1 - 1e-6));
      if (early < minimum || late < minimum) return false;
      for (const flow of recipe.inputs) add(inventoryChange, flow.itemId, completed, -flow.amount);
      for (const flow of recipe.outputs) add(inventoryChange, flow.itemId, completed, flow.amount);
      for (const flow of [...recipe.inputs, ...recipe.outputs]) {
        batchByItem.set(flow.itemId, Math.max(batchByItem.get(flow.itemId) ?? 1, flow.amount));
      }
    }
    for (const transfer of analysis.transfers) {
      const incoming = entityByPort.get(transfer.targetPortId) === entityId;
      const outgoing = entityByPort.get(transfer.sourcePortId) === entityId;
      if (incoming === outgoing) continue;
      if (transfer.windowAmounts.length !== 4 || transfer.windowAmounts.some(amount => !Number.isFinite(amount) || amount < 0)) return false;
      add(netTransfers, transfer.itemId, transfer.windowAmounts, incoming ? 1 : -1);
      add(inventoryChange, transfer.itemId, transfer.windowAmounts, incoming ? 1 : -1);
    }
    const meetsFlow = (flow: { readonly itemId: string; readonly perMinute: number }, sign: number) => {
      const expected = flow.perMinute * report.observationSeconds / 120;
      const windows = netTransfers.get(flow.itemId);
      const measured = sign * ((windows?.[2] ?? 0) + (windows?.[3] ?? 0));
      return measured + (batchByItem.get(flow.itemId) ?? 1) + 1e-6 >= expected;
    };
    for (const [itemId, changes] of inventoryChange) {
      if (!batchByItem.has(itemId)) continue;
      const batch = batchByItem.get(itemId)!;
      const early = changes[0]! + changes[1]!;
      const late = changes[2]! + changes[3]!;
      // 允许窗边界的库存摆动，拒绝两个半窗都同向且超过一个批量的持续消耗或积压。
      if (early * late > 0 && Math.abs(early + late) > batch + 1e-6) return false;
    }
    return pool.inputs.every(flow => meetsFlow(flow, 1)) && pool.outputs.every(flow => meetsFlow(flow, -1));
  });
}

/** 交付和恢复都核对声明尺寸与实体包围盒，不能靠伪造 metrics 绕过 70 格上限。 */
export function assertPlannerCandidateBounds(registry: RegistryContract, candidate: Pick<PlannerCandidate, "metrics" | "execution" | "outlineOrigin">): void {
  assertPlannerOutline(candidate.metrics);
  const origin = candidate.outlineOrigin ?? { x: 0, y: 0 };
  if (![origin.x, origin.y].every(Number.isSafeInteger)) throw new Error("蓝图包围盒原点无效。");
  if (candidate.metrics.area !== candidate.metrics.width * candidate.metrics.height) throw new Error("蓝图面积与宽高不一致。");
  const blueprint = candidate.execution.blueprint;
  const rects = blueprint.entityOrder.map(id => {
    const entity = blueprint.entities[id];
    const definition = entity && registry.queries.findEntityDefinition(entity.definitionId);
    if (!entity || !definition) throw new Error(`蓝图引用了无效设备：${id}`);
    return resolveEntityGridRect({ entity, definition });
  });
  if (!rects.length) return;
  const width = Math.max(...rects.map(rect => rect.x + rect.width)) - Math.min(...rects.map(rect => rect.x));
  const height = Math.max(...rects.map(rect => rect.y + rect.height)) - Math.min(...rects.map(rect => rect.y));
  assertPlannerOutline({ width, height });
  if (width > candidate.metrics.width || height > candidate.metrics.height
    || rects.some(rect => rect.x < origin.x || rect.y < origin.y
      || rect.x + rect.width > origin.x + candidate.metrics.width
      || rect.y + rect.height > origin.y + candidate.metrics.height)) throw new Error("实体超出蓝图声明范围。");
}

/** 以交付实体复核规则，检查点不能只提交合规种子而交付另一套口位。 */
export function assertPlannerWarehousePorts(registry: RegistryContract, request: BlueprintPlannerRequest, candidate: PlannerCandidate): void {
  validatePlannerDimensionOptions(request.options);
  assertPlannerManualDimensionCompatibility(request);
  const limits = resolvePlannerDimensionConstraint(registry, request);
  assertManualFrameOutline(request.manualLayout, candidate.manualTransform, candidate.metrics, candidate.outlineOrigin);
  if (!request.blueprintSource) {
    const blueprint = candidate.execution.blueprint;
    for (const id of blueprint.entityOrder) {
      const entity = blueprint.entities[id];
      if (!entity || !isReactorPoolDefinition(entity.definitionId)) continue;
      const definition = registry.queries.findEntityDefinition(entity.definitionId);
      if (!definition) continue;
      const configured = configuredReactorProductionChannels(definition, entity.config);
      if (configured.length <= 1) continue;
      const network = candidate.seed?.network;
      const ledger = network?.nodes.find(node => node.entity.id === id)?.reactorChannels;
      if (!network?.reactorProductionIndex || !network.reactorProductionLayout
        || !ledger || configured.length !== ledger.length
        || configured.some(channel => !ledger.some(row =>
          row.channelId === channel.channelId && row.recipeId === channel.recipeId))) {
        throw new Error("交付蓝图的反应池多通道配置缺少完整生产分组。");
      }
    }
  }
  if (candidate.seed?.network.reactorProductionLayout && !candidate.execution.collectAnalysis) {
    throw new Error("反应池共池候选缺少通道稳态观测。");
  }
  for (const pool of candidate.seed?.network.nodes ?? []) {
    if (!pool.reactorChannels?.length) continue;
    const entity = candidate.execution.blueprint.entities[pool.entity.id];
    if (!entity || entity.definitionId !== pool.entity.definitionId
      || JSON.stringify(entity.config.channelRecipes) !== JSON.stringify(pool.entity.config.channelRecipes)) {
      throw new Error("交付反应池与已选生产通道不一致。");
    }
  }
  if (!request.blueprintSource && (candidate.search.outline.baseSide !== 2
    || candidate.seed && candidate.seed.network.baseSide !== 2
    || candidate.search.outline.width !== candidate.metrics.width || candidate.search.outline.height !== candidate.metrics.height
  // AI-REMOVED 2026-11-21: Reason: 存取线物理方向独立于固定世界底边。Trigger: REQ051。Evidence: 用户批准 busEdges。Replacement: 下方独立映射校验。Risk: Low。Human Review: Required。
  // Original code:
  //     || candidate.search.outline.warehouseSide !== undefined && candidate.search.outline.warehouseSide !== 2)) {
    || candidate.search.outline.warehouseSide !== undefined && !(manualWarehouseMask({ request }) & 1 << candidate.search.outline.warehouseSide))) {
    throw new Error("交付布局底边必须位于下方，外框必须与真实布局一致。");
  }

  if (limits && hasPlannerAxisConstraints(limits)) {
    const actualBase = candidate.search.outline.baseSide;
    if (actualBase === undefined || ![0, 1, 2, 3].includes(actualBase)
      || !matchesPlannerDimensionConstraint(limits, candidate.metrics.width, candidate.metrics.height, actualBase)
      || candidate.seed && candidate.seed.network.baseSide !== actualBase) throw new Error("交付底边方向或精确长度无效。");
  }
  // AI-REMOVED 2026-11-21: Reason: 草稿r不再旋转布局底边。Trigger: 固定南向布局。Replacement: 下方生产baseSide2。Risk: 旧成果需外层迁移重验。Human Review: Required。
  // Original code:
  //   const baseSide = hasPlannerAxisConstraints(limits) ? candidate.search.outline.baseSide
  //     : request.manualLayout?.enabled && request.manualLayout.boundary.rotation !== null
  //     ? (2 + (request.manualLayout.boundary.rotation + (candidate.manualTransform?.rotation ?? 0)) / 90) % 4 : undefined;
  const baseSide = request.blueprintSource ? candidate.search.outline.baseSide : 2;
  if (!matchesPlannerDimensionConstraint(limits, candidate.metrics.width, candidate.metrics.height, baseSide)) {
    throw new Error("交付蓝图超出用户边长上限。");
  }
  assertManualEntities(registry, request, candidate.execution.blueprint.entityOrder.map(id => candidate.execution.blueprint.entities[id]!), candidate.manualTransform);
  const manual = request.manualLayout;
  // 高级开关本身不改变普通交付规则；存在实例、拓扑或显式边约束时校验对应证据。
  if (manual?.enabled && (manualNeedsPreparation(manual) || manual.facilities.length > 0 || hasManualWarehouseEdges(request))) {
    if (!candidate.seed) throw new Error("高级约束缺少可验证的候选设备及关系。");
    const restored = restorePlannerSeed(registry, restorePlannerOutputRequest(request, candidate.seed.network.request.options), candidate.seed);
    if (candidate.manualTransform?.rotation !== restored.network.manualTransform?.rotation
      || candidate.manualTransform?.translation.x !== restored.network.manualTransform?.translation.x
      || candidate.manualTransform?.translation.y !== restored.network.manualTransform?.translation.y) throw new Error("成果与续算的人工变换不一致。");
    if (manual.mode === "topology") assertManualTopology(registry, restored.network, restored.wires);
    const origin = candidate.outlineOrigin ?? { x: 0, y: 0 };
    const nodes = restored.network.nodes.map(node => {
      const entity = candidate.execution.blueprint.entities[node.entity.id];
      if (!entity) throw new Error("人工布局成果丢失准备设备。");
      return { ...node, entity: { ...entity, position: { x: entity.position.x - origin.x, y: entity.position.y - origin.y } } };
    });
    const boundary = new PlannerBoundary(registry, { ...restored.network, nodes },
      { ...candidate.metrics, warehouseSide: candidate.search.outline.warehouseSide, baseSide: candidate.search.outline.baseSide });
    const checked = boundary.resolve(nodes.map(node => ({ ...node.entity.position, rotation: node.entity.rotation })));
    if (checked.violations || checked.busMask === null) throw new Error("成果违反人工存取口所属边或存取线方向。");
    for (const node of restored.network.nodes) {
      const entity = candidate.execution.blueprint.entities[node.entity.id];
      if (!node.external && (!entity || entity.definitionId !== node.definition.id
        || node.recipe && !Object.values((entity.config.channelRecipes ?? {}) as Record<string, unknown>).includes(node.recipe.id))) {
        throw new Error("交付实体与已确认拓扑不一致。");
      }
    }
    if (candidate.search.outline.storageCount !== undefined
      && nodes.filter(node => node.entity.definitionId === "loader_1").length !== candidate.search.outline.storageCount) {
      throw new Error("仓库口数量不满足当前分片要求。");
    }
    return;
  }
  if (!limits && (!request.options.warehousePortPlacement || request.options.warehousePortPlacement === "any")) return;
  const blueprint = candidate.execution.blueprint;
  // AI-REMOVED 2026-10-15:
  // Reason: 实体占用起点不等于固定包围盒原点，空白边距会让合法的右侧／下侧仓库口被误判。
  // Trigger: Windows 原任务生成的 38×43 候选左侧留空一格，Worker 合法而 Host 终止任务。
  // Evidence: desktop-09-area reports.json，面积 1634 的候选；最小实体 x=1，仓库口 x=37。
  // Replacement: 下方使用声明原点，与完整范围验收一致；Risk: 原图基线需显式原点；Human Review: Required
  // Original code:
  // const rects = blueprint.entityOrder.map(id => {
  //   const entity = blueprint.entities[id]!;
  //   return resolveEntityGridRect({ entity, definition: registry.queries.findEntityDefinition(entity.definitionId)! });
  // });
  // const x = Math.min(...rects.map(rect => rect.x)), y = Math.min(...rects.map(rect => rect.y));
  const { x, y } = candidate.outlineOrigin ?? { x: 0, y: 0 };
  const nodes = blueprint.entityOrder.filter(id => ["loader_1", "unloader_1"].includes(blueprint.entities[id]!.definitionId)).map(id => {
    const entity = blueprint.entities[id]!;
    return { ...createPlainNode(registry, entity.definitionId, id, "logistics"),
      entity: { ...entity, position: { x: entity.position.x - x, y: entity.position.y - y } } };
  });
  const boundary = new PlannerBoundary(registry, { request, nodes, slotLinks: [], initialSlots: [], preferredGasCount: 0 },
    { ...candidate.metrics, warehouseSide: candidate.search.outline.warehouseSide, baseSide: candidate.search.outline.baseSide });
  if (boundary.resolve(nodes.map(node => ({ ...node.entity.position, rotation: node.entity.rotation }))).violations
    || candidate.search.outline.storageCount !== undefined && nodes.filter(node => node.entity.definitionId === "loader_1").length !== candidate.search.outline.storageCount) {
    throw new Error("仓库口摆位不满足当前规则或分片口数。");
  }
}

/** Result必须交付同一份已验收best，不能仅复用blueprintId后换实体坐标或尺寸。 */
export function assertPlannerResultMatchesCandidate(candidate: PlannerCandidate, result: BlueprintPlannerResult): void {
  if (JSON.stringify(result.blueprint) !== JSON.stringify(candidate.execution.blueprint)
    || JSON.stringify(result.metrics) !== JSON.stringify(candidate.metrics)
    || JSON.stringify(result.manualTransform) !== JSON.stringify(candidate.manualTransform)) {
    throw new Error("结果实体、尺寸或整体变换与最优候选不一致。");
  }
}
