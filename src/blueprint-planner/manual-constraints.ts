import { assertPlannerManualDimensionCompatibility } from "@/shared/planner-dimension-limits";
import { assertManualBoundaryPositionReady, getManualBoundaryPosition, isRectWithinManualBoundary, manualBoundarySceneBounds } from "@/shared/geometry/manual-boundary-position";
import { manualBindingKey, manualNeedsPreparation, matchManualPlacements, matchesManualWarehousePort } from "@/shared/planner-manual-binding";
import { isPlannerManualDeviceSupported, isPlannerManualBoundaryDevice, manualBoundarySides, assertManualBusEdges } from "@/shared/planner-manual-devices";
export { matchManualPlacements } from "@/shared/planner-manual-binding";
import type {
  BlueprintPlannerManualLayout, BlueprintPlannerManualNode, BlueprintPlannerManualPlacement,
  BlueprintPlannerRequest, BlueprintPlannerManualTransform,
} from "@/domain/blueprint-planner";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import type { WorldEntity } from "@/domain/document/world-document";
import { areGridRectsIntersecting, resolveEntityGridRect } from "@/shared/geometry/power-range";
import { PlannerRandom, plannerRandomSeed } from "./search-random";
import { PlannerCandidateError, type PlannerNetwork, type PlannerNode } from "./model";
import type { SceneSpace } from "@/domain/shared/scene-space";
// AI-REMOVED 2026-11-13:
// Reason: 无界草稿改用占地跨度校验。Trigger: REQ-047 无界人工布局。
// Evidence: 原校验固定为 0～70。Replacement: manualFrameBounds。Risk: Low。Human Review: Required。
// Original code:
// import { isRectInSceneBounds } from "@/shared/geometry/scene-space";
import { manualLayoutRotationCandidates, transformManualPlacement } from "@/shared/geometry/manual-layout-transform";
import { assertManualTransform, configureManualFrame, manualFrameBounds, manualPositionOutlineConstraint, matchesManualPositionOutline, manualWarehouseSide } from "./manual-frame";
import { canContainPlannerSpan, matchesPlannerDimensionConstraint, resolvePlannerDimensionConstraint } from "@/shared/planner-dimension-limits";

export const MANUAL_LAYOUT_SIZE = 70;

/** 任务坐标空间由规划器声明，不继承来源基地的地理分区。 */
export function manualLayoutSpace(request: BlueprintPlannerRequest): SceneSpace {
  // AI-REMOVED 2026-11-20:
  // Reason: 编辑合法空间须包含用户定位；相机另行保持无界。Trigger: REQ-051。
  // Evidence: 固定底边不得跨越。Replacement: manualBoundarySceneBounds。Risk: Low。Human Review: Required。
  // Original code:
  // void request;
  // return { areas: [{ id: "manual-layout", bounds: { minX: null, minY: null, maxX: null, maxY: null },
  //   outerRing: { top: 0, right: 0, bottom: 0, left: 0 } }] };
  // AI-CORRECTION 2026-11-20：相机保持无界；编辑合法区域可由精确定位声明半无界。
  return { areas: [{ id: "manual-layout", bounds: manualBoundarySceneBounds(request.manualLayout, request.options.dimensionLimits?.exactBaseLength, request.options.dimensionLimits?.exactSideLength),
    outerRing: { top: 0, right: 0, bottom: 0, left: 0 } }] };
}

export function isManualNode(registry: RegistryContract, node: PlannerNode): boolean {
  return node.purpose !== "logistics" && !node.external
    && !registry.queries.isGeneralLogisticsDevice(node.definition.id);
}

export function manualNodeView(node: PlannerNode): BlueprintPlannerManualNode {
  if (node.purpose === "logistics") throw new Error("物流设备不能加入人工摆放清单。");
  const flows = (values: PlannerNode["inputs"]) => values.map(({ itemId, perMinute }) => ({ itemId, perMinute }));
  return { id: node.entity.id, definitionId: node.definition.id, recipeId: node.recipe?.id ?? null,
    purpose: node.purpose, inputs: flows(node.inputs), outputs: flows(node.outputs) };
}

// AI-REMOVED 2026-11-11:
// Reason: 兼容身份分配同时供规划器与 App 清单使用，避免两套匹配规则。
// Trigger: 同类型或同配方重分配后待摆列表必须扣除已占用职责。
// Evidence: 人工参考身份可能不在新准备清单中。
// Replacement: src/shared/planner-manual-binding.ts
// Risk: Low。Human Review: Required。
// Original code:
// export function manualBindingKey(node: BlueprintPlannerManualNode, mode: BlueprintPlannerManualBindingMode): string {
//   return mode === "topology" ? node.id : JSON.stringify([node.definitionId, ...(mode === "recipe" ? [node.recipeId] : [])]);
// }

/** 指纹只依赖用户输入，排除上次派生快照和计算预算。 */
export function manualPreparationKey(request: BlueprintPlannerRequest): string {
  const { evaluationsPerRound: _budget, concurrency: _concurrency, gpu: _gpu, randomSeed: _seed,
    initialArea: _area, stopAfterFirstSolution: _stop, stopAreaBelow: _stopArea, dimensionLimits: _dimensions, deterministicSearch: _deterministic, ...options } = request.options;
  void [_budget, _concurrency, _gpu, _seed, _area, _stop, _stopArea, _dimensions, _deterministic];
  const manual = request.manualLayout;
  return JSON.stringify([request.plan, options, manual?.mode ?? "recipe", manual?.facilities ?? [],
    [...(manual?.placements ?? []), ...(manual?.boundary.assignments ?? [])].map(({ referenceNode }) => [referenceNode.id, referenceNode.definitionId, referenceNode.recipeId]), manual?.boundary.assignments.map(entry => [entry.referenceNode.id, entry.side]) ?? []]);
}

// AI-REMOVED 2026-11-11:
// Reason: 兼容身份分配同时供规划器与 App 清单使用，避免两套匹配规则。
// Trigger: 同类型或同配方重分配后待摆列表必须扣除已占用职责。
// Evidence: 人工参考身份可能不在新准备清单中。
// Replacement: src/shared/planner-manual-binding.ts
// Risk: Low。Human Review: Required。
// Original code:
// export function matchManualPlacements(nodes: readonly BlueprintPlannerManualNode[], placements: readonly BlueprintPlannerManualPlacement[],
//   mode: BlueprintPlannerManualBindingMode, offset = 0): {
//     assignments: Map<string, BlueprintPlannerManualNode>; issues: BlueprintPlannerManualPlacementIssue[];
//   } {
//   const assignments = new Map<string, BlueprintPlannerManualNode>(), issues: BlueprintPlannerManualPlacementIssue[] = [];
//   const groups = new Map<string, BlueprintPlannerManualPlacement[]>();
//   for (const placement of placements) {
//     const key = manualBindingKey(placement.referenceNode, mode);
//     groups.set(key, [...groups.get(key) ?? [], placement]);
//   }
//   for (const [key, group] of groups) {
//     const pool = nodes.filter(node => manualBindingKey(node, mode) === key);
//     if (pool.length < group.length) {
//       issues.push(mode === "topology" ? { kind: "role-removed", nodeIds: group.map(p => p.referenceNode.id) }
//         : { kind: "excess", nodeIds: group.map(p => p.referenceNode.id), excessCount: group.length - pool.length });
//     }
//     const remaining = [...pool];
//     for (const placement of group) {
//       if (!remaining.length) break;
//       const previous = remaining.findIndex(node => node.id === placement.referenceNode.id);
//       const index = offset === 0 && previous >= 0 ? previous : Math.abs(offset) % remaining.length;
//       const node = remaining.splice(index, 1)[0]!;
//       if (node.definitionId !== placement.referenceNode.definitionId || mode !== "device" && node.recipeId !== placement.referenceNode.recipeId) {
//         issues.push({ kind: "incompatible", nodeIds: [placement.referenceNode.id] });
//       } else assignments.set(placement.referenceNode.id, node);
//     }
//   }
//   return { assignments, issues };
// }

/** 草稿允许带匹配冲突保存，但结构、设备资格和数值必须真实有效。 */
export function validateManualLayout(registry: RegistryContract, request: BlueprintPlannerRequest): void {
  const manual = request.manualLayout;
  if (!manual) return;
  if (request.blueprintSource) throw new Error("原图任务暂不支持人工摆放。");
  if (typeof manual.enabled !== "boolean" || !["device", "recipe", "topology"].includes(manual.mode)
    || !["free", "fixed"].includes(manual.orientation) || !manual.boundary
    || !(manual.boundary.rotation === null || [0, 90, 180, 270].includes(manual.boundary.rotation))
    || !Array.isArray(manual.boundary.assignments)
    || !Array.isArray(manual.facilities) || !Array.isArray(manual.placements) || !manual.preparation
    || !Array.isArray(manual.preparation.nodes) || !Array.isArray(manual.preparation.connections)
    || !Array.isArray(manual.preparation.facilityTemplates) || !Array.isArray(manual.preparation.placementIssues)
    || typeof manual.preparation.sourceKey !== "string") throw new Error("人工布局数据不完整。");
  assertManualBusEdges(request.options.warehouseBus, manual.boundary.busEdges);
  const position = manual.boundary.position;
  if (position !== null && (!position || !(position.base === null || Number.isSafeInteger(position.base))
    || !(position.top == null || Number.isSafeInteger(position.top))
    || !(position.left === null || Number.isSafeInteger(position.left))
    || !(position.right === null || Number.isSafeInteger(position.right)))) throw new Error("人工边界位置必须为安全整数格线。");
  assertPlannerManualDimensionCompatibility(request);
  const seen = new Set<string>();
  const validNode = (node: BlueprintPlannerManualNode) => {
    const definition = node && registry.queries.findEntityDefinition(node.definitionId);
    return !!definition && typeof node.id === "string" && !!node.id
      && !registry.queries.isGeneralLogisticsDevice(node.definitionId)
      && ["production", "environment", "auxiliary", "supply", "product", "byproduct", "startup", "power"].includes(node.purpose)
      && (node.recipeId === null || registry.queries.findRecipeDefinition(node.recipeId)?.machineId === node.definitionId)
      && [node.inputs, node.outputs].every(flows => Array.isArray(flows) && flows.every(flow => flow
        && registry.queries.findItemDefinition(flow.itemId) && Number.isFinite(flow.perMinute) && flow.perMinute >= 0));
  };
  const nodeIds = new Set<string>();
  for (const node of manual.preparation.nodes) {
    if (!validNode(node) || nodeIds.has(node.id)) throw new Error("人工设备准备清单无效。");
    nodeIds.add(node.id);
  }
  const edgeIds = new Set<string>();
  for (const edge of manual.preparation.connections) {
    const key = edge && manualConnectionKey(edge.sourceNodeId, edge.targetNodeId, edge.itemId);
    if (!edge || !nodeIds.has(edge.sourceNodeId) || !nodeIds.has(edge.targetNodeId)
      || !registry.queries.findItemDefinition(edge.itemId) || !Number.isFinite(edge.perMinute) || edge.perMinute <= 0
      || edgeIds.has(key)) throw new Error("人工准备的拓扑关系无效。");
    edgeIds.add(key);
  }
  for (const issue of manual.preparation.placementIssues) if (!issue || !["excess", "role-removed", "incompatible", "boundary-side-unavailable"].includes(issue.kind)
    || !Array.isArray(issue.nodeIds) || issue.nodeIds.some((id: unknown) => typeof id !== "string")
    || issue.kind === "excess" && (!Number.isSafeInteger(issue.excessCount) || issue.excessCount <= 0)) throw new Error("人工摆放冲突数据无效。");
  for (const facility of manual.facilities) {
    if (!facility || typeof facility.id !== "string" || !facility.id.startsWith("manual-facility-") || seen.has(facility.id)) throw new Error("人工设施身份重复或无效。");
    seen.add(facility.id);
  }
  for (const facility of [...manual.facilities, ...manual.preparation.facilityTemplates]) {
    if (!facility) throw new Error("人工设施模板无效。");
    const definition = registry.queries.findEntityDefinition(facility.definitionId);
    const recipe = facility.recipeId === null ? null : registry.queries.findRecipeDefinition(facility.recipeId);
    if (!definition || registry.queries.isGeneralLogisticsDevice(definition.id)
      || facility.purpose === "environment" && (!recipe?.environmentOutput || recipe.machineId !== definition.id)
      || facility.purpose === "power" && !(facility.recipeId === null
        ? definition.ranges?.some(range => range.interactionKind === "power")
        : recipe?.machineId === definition.id && (recipe.powerOutput ?? 0) > 0)
      || !["environment", "power"].includes(facility.purpose)) throw new Error("只能额外添加合法的环境或电力设备。");
  }
  const positions = new Map<string, BlueprintPlannerManualNode>();
  for (const placement of manual.placements) {
    const node = placement?.referenceNode;
    if (!validNode(node) || positions.has(node.id)) throw new Error("人工设备引用无效或重复摆放。");
    positions.set(node.id, node);
    const definition = registry.queries.findEntityDefinition(node.definitionId);
    if (!definition || registry.queries.isGeneralLogisticsDevice(node.definitionId)
      || !Array.isArray(node.inputs) || !Array.isArray(node.outputs)
      || node.recipeId !== null && registry.queries.findRecipeDefinition(node.recipeId)?.machineId !== definition.id
      || !Number.isSafeInteger(placement.position?.x) || !Number.isSafeInteger(placement.position?.y)
      || ![0, 90, 180, 270].includes(placement.rotation)) {
      throw new Error("人工摆放包含无效设备、配方、坐标或朝向。");
    }
  }
  const assignedSides = new Set<string>();
  for (const assignment of manual.boundary.assignments) {
    const node = assignment?.referenceNode;
    if (!validNode(node) || assignedSides.has(node.id) || !["base", "left", "right"].includes(assignment.side)
      || !isPlannerManualBoundaryDevice(registry.queries.findEntityDefinition(node.definitionId)!)) {
      throw new Error("存取口边关联无效或重复。");
    }
    const placed = positions.get(node.id);
    if (placed && (placed.definitionId !== node.definitionId || placed.recipeId !== node.recipeId
      || placed.purpose !== node.purpose || manualBindingKey(placed, "recipe") !== manualBindingKey(node, "recipe"))) {
      throw new Error("同一存取口的摆位和所属边引用了不同职责。");
    }
    assignedSides.add(node.id);
  }
}

type ManualConstraint = BlueprintPlannerManualPlacement | BlueprintPlannerManualLayout["boundary"]["assignments"][number];

export function matchesManualPlacementNode(node: BlueprintPlannerManualNode, reference: BlueprintPlannerManualNode,
  mode: BlueprintPlannerManualLayout["mode"], otherRecipes: readonly string[] = []): boolean {
  if (node.definitionId !== reference.definitionId) return false;
  if (mode === "recipe" && reference.recipeId !== null) {
    return node.recipeId === reference.recipeId || otherRecipes.includes(reference.recipeId);
  }
  return (mode !== "topology" || node.recipeId === reference.recipeId)
    && manualBindingKey(node, mode) === manualBindingKey(reference, mode);
}

function matchGroupedManualPlacements(nodes: readonly BlueprintPlannerManualNode[], constraints: readonly ManualConstraint[],
  mode: "device" | "recipe", variant: number,
  recipesByNode: ReadonlyMap<string, readonly string[]>): ReturnType<typeof matchManualPlacements> {
  const references = [...new Map(constraints.map(({ referenceNode }) => [referenceNode.id, referenceNode])).values()];
  const choices = new Map(references.map(reference => {
    const candidates = nodes.filter(node => matchesManualPlacementNode(node, reference, mode, recipesByNode.get(node.id)));
    const order = variant ? new PlannerRandom(plannerRandomSeed(`${variant}/${reference.id}`)).shuffle(candidates)
      : candidates.sort((a, b) => Number(b.id === reference.id) - Number(a.id === reference.id));
    return [reference.id, order] as const;
  }));
  const assigned = new Map<string, string>();
  const assignments = new Map<string, BlueprintPlannerManualNode>();
  const issues: ReturnType<typeof matchManualPlacements>["issues"] = [];
  // 同一实体可满足多种配方职责，但每个实体只能占一个预摆位置。沿增广路径释放稀缺匹配。
  const assign = (id: string, visited: Set<string>): boolean => {
    const candidates = choices.get(id)!;
    const free = candidates.find(node => !visited.has(node.id) && !assigned.has(node.id));
    if (free) {
      assigned.set(free.id, id);
      assignments.set(id, free);
      return true;
    }
    for (const node of candidates) {
      if (visited.has(node.id)) continue;
      visited.add(node.id);
      const prior = assigned.get(node.id)!;
      if (!assign(prior, visited)) continue;
      assigned.set(node.id, id);
      assignments.set(id, node);
      return true;
    }
    return false;
  };
  for (const reference of references) if (!assign(reference.id, new Set())) {
    issues.push({ kind: "incompatible", nodeIds: [reference.id] });
  }
  return { assignments, issues };
}

export function matchManualLayoutNodes(nodes: readonly BlueprintPlannerManualNode[], constraints: readonly ManualConstraint[],
  mode: BlueprintPlannerManualLayout["mode"], variant = 0,
  live: readonly PlannerNode[] = []): ReturnType<typeof matchManualPlacements> {
  const nodesById = new Map(nodes.map(node => [node.id, node]));
  const portReferences = new Map(constraints.filter(constraint => "side" in constraint)
    .map(({ referenceNode }) => [referenceNode.id, referenceNode]));
  // AI-CORRECTION 2026-12-04：多通道职责可能重叠，仍需给每个预摆位置分配不同实体。
  // Original code:
  // const matching = matchManualPlacements(nodes.filter(node => !portReferences.has(node.id)),
  //   constraints.filter(constraint => !portReferences.has(constraint.referenceNode.id)), mode, variant);
  const placements = constraints.filter(constraint => !portReferences.has(constraint.referenceNode.id));
  const candidates = nodes.filter(node => !portReferences.has(node.id));
  const recipesByNode = new Map(live.filter(node => (node.reactorChannels?.length ?? 0) > 1)
    .map(node => [node.entity.id, node.reactorChannels!.map(channel => channel.recipeId)]));
  const matching = mode !== "topology" && recipesByNode.size
    ? matchGroupedManualPlacements(candidates, placements, mode, variant, recipesByNode)
    : matchManualPlacements(candidates, placements, mode, variant);
  for (const reference of portReferences.values()) {
    const node = nodesById.get(reference.id);
    if (node && matchesManualWarehousePort(node, reference)) matching.assignments.set(reference.id, node);
    else matching.issues.push({ kind: "incompatible", nodeIds: [reference.id] });
  }
  return matching;
}

export function manualPlacementIssues(request: BlueprintPlannerRequest, nodes = request.manualLayout?.preparation.nodes ?? []) {
  const manual = request.manualLayout;
  if (!manual) return [];
  // AI-CORRECTION 2026-12-03：供排条件变化时，其他同型设备不能替代已选口。
  // Original code: const issues = matchManualPlacements(nodes, [...manual.placements, ...manual.boundary.assignments], manual.mode).issues;
  const issues = matchManualLayoutNodes(nodes, [...manual.placements, ...manual.boundary.assignments], manual.mode).issues;
  const invalid = manual.boundary.assignments.filter(assignment => !manualBoundarySides(request.options.warehouseBus).includes(assignment.side));
  if (invalid.length) issues.push({ kind: "boundary-side-unavailable", nodeIds: invalid.map(assignment => assignment.referenceNode.id) });
  return issues;
}

// AI-REMOVED 2026-11-29:
// Reason: 编辑向导与规划器需要共用设备清单就绪条件。
// Trigger: 单独设置高级选项时，空画布的预览加载曾阻挡普通规划。
// Evidence: 向导 blocked 与规划器的判定分属两处。
// Replacement: shared/planner-manual-binding.ts 的 manualNeedsPreparation。
// Risk: Low。Human Review: Required。
// Original code:
// export function manualNeedsPreparation(request: BlueprintPlannerRequest): boolean {
//   const manual = request.manualLayout;
//   return !!manual?.enabled && (manual.mode === "topology" || manual.placements.length > 0 || manual.boundary.assignments.length > 0);
// }

export function assertManualLayoutReady(registry: RegistryContract, request: BlueprintPlannerRequest, checkSource = true): void {
  validateManualLayout(registry, request);
  const manual = request.manualLayout;
  if (!manual?.enabled) return;
  assertManualBoundaryPositionReady(manual);
  if (manual.placements.some(placement => !isPlannerManualDeviceSupported(placement.referenceNode.definitionId))
    || manual.facilities.some(facility => !isPlannerManualDeviceSupported(facility.definitionId))) {
    throw new Error("人工布局不支持热能池、洒水机和田块，请移除这些设备。");
  }
  if (checkSource && manualNeedsPreparation(manual) && manual.preparation.sourceKey !== manualPreparationKey(request)) throw new Error("人工布局需要重新准备，请返回人工摆放步骤。");
  if (manualNeedsPreparation(manual) && (manual.preparation.placementIssues.length || manualPlacementIssues(request).length)) {
    throw new Error("请先处理人工摆放中标红的设备。");
  }
  const rects = manual.placements.map(placement => resolveEntityGridRect({
    entity: { ...placement, id: placement.referenceNode.id, definitionId: placement.referenceNode.definitionId, config: {}, tags: [] },
    definition: registry.queries.findEntityDefinition(placement.referenceNode.definitionId)!,
  }));
  if (rects.some((rect, index) => rects.slice(0, index).some(other => areGridRectsIntersecting(rect, other)))) {
    throw new Error("人工摆放的设备发生重叠。");
  }
  const position = getManualBoundaryPosition(manual);
  if (position && position.left !== null && position.right !== null
    && (!Number.isSafeInteger(position.right - position.left) || position.right <= position.left)) throw new Error("固定双侧必须按左、右顺序形成正宽度。");
  if (rects.some(rect => !isRectWithinManualBoundary(rect, manual, request.options.dimensionLimits?.exactSideLength, request.options.dimensionLimits?.exactBaseLength))) throw new Error("人工设备完整占地超出固定底边或侧边。");
  const limits = resolvePlannerDimensionConstraint(registry, request);
  const positioning = manualPositionOutlineConstraint(registry, manual);
  if (positioning && !Array.from({ length: MANUAL_LAYOUT_SIZE }, (_, index) => index + 1).some(width =>
    Array.from({ length: MANUAL_LAYOUT_SIZE }, (_, index) => index + 1).some(height => matchesManualPositionOutline(positioning, { width, height })
      && matchesPlannerDimensionConstraint(limits, width, height,
        (2 + positioning.rotation / 90) % 4)))) throw new Error("人工边界定位无法满足当前尺寸上限。");
  // AI-REMOVED 2026-11-13:
  // Reason: 编辑坐标无界，有限求解只限制整体跨度。Trigger: REQ-047 无界人工布局。
  // Evidence: 平移草稿不应改变可行尺寸。Replacement: 下方跨度校验。Risk: Low。Human Review: Required。
  // Original code:
  // const space = manualLayoutSpace(request);
  // if (rects.some(rect => !space.areas.some(area => isRectInSceneBounds(area.bounds, rect)))) throw new Error("人工设备超出 70×70 的规划范围。");
  const span = manualFrameBounds(registry, manual, 0);
  if (span.width > MANUAL_LAYOUT_SIZE || span.height > MANUAL_LAYOUT_SIZE) throw new Error("人工设备群跨度超过 70×70 的规划范围。");
  // AI-REMOVED 2026-11-20: Reason: 同一限制提前计算并复用，避免逐尺寸重复查询。Trigger: REQ-051。Evidence: 上方定位枚举。Replacement: 上方 limits。Risk: Low。Human Review: Required。
  // Original code: const limits = resolvePlannerDimensionConstraint(registry, request);
  const rotations = manualLayoutRotationCandidates(manual);
  // AI-CORRECTION 2026-11-21：跨度只需能被某个合法外框容纳，精确长度不要求人工设备群恰好铺满。
  if (manual.placements.length && !rotations.some(rotation => canContainPlannerSpan(limits,
    rotation % 180 ? span.height : span.width, rotation % 180 ? span.width : span.height,
    2))) {
    throw new Error("人工设备群无法满足当前边长上限，请调整尺寸限制或人工布局。");
  }
}

export function frozenManualTopology(network: PlannerNetwork): boolean {
  return !network.preparingManual && network.request.manualLayout?.enabled === true && network.request.manualLayout.mode === "topology";
}

/** 新建的已确认身份节点直接使用固定位置；批量职责匹配也复用同一整体变换。 */
export function bindManualPosition(registry: RegistryContract, network: PlannerNetwork, node: PlannerNode,
  constraint: BlueprintPlannerManualPlacement | undefined = network.request.manualLayout?.placements.find(entry => entry.referenceNode.id === node.entity.id)): boolean {
  if (!network.request.manualLayout?.enabled || network.preparingManual || !constraint) return false;
  if (!network.manualTransform) configureManualFrame(registry, network);
  const placement = transformManualPlacement(constraint, node.definition, network.manualTransform!);
  node.manualPlacement = placement;
  node.entity.position = { ...placement.position }; node.entity.rotation = placement.rotation;
  return true;
}

/** 每个独立候选可分配不同的兼容职责；固定位置本身不参加随机移动。 */
// AI-CORRECTION 2026-11-29：该绑定固定的是组内的实例对应和相对姿态，允许整组移动。
export function bindManualPositions(registry: RegistryContract, network: PlannerNetwork, variant = 0, complete = true,
  reserved: readonly PlannerNode[] = []): void {
  const manual = network.request.manualLayout;
  if (!manual?.enabled || network.preparingManual) return;
  if (manual.placements.length && !network.manualTransform) configureManualFrame(registry, network);
  const nodes = [...network.nodes.filter(node => isManualNode(registry, node)), ...reserved];
  const views = nodes.map(manualNodeView);
  const portIds = new Set(manual.boundary.assignments.map(assignment => assignment.referenceNode.id));
  const constraints = [...manual.placements, ...manual.boundary.assignments].filter(constraint => complete || views.some(node =>
    portIds.has(constraint.referenceNode.id) ? node.id === constraint.referenceNode.id
      // Original code: : manualBindingKey(node, manual.mode) === manualBindingKey(constraint.referenceNode, manual.mode)));
      : matchesManualPlacementNode(node, constraint.referenceNode, manual.mode,
        nodes.find(entry => entry.entity.id === node.id)?.reactorChannels?.map(channel => channel.recipeId))));
  // AI-CORRECTION 2026-12-03：预摆组的轮换只适用于普通设备。显式仓库口按实例固定。
  // Original code:
  // const constraints = [...manual.placements, ...manual.boundary.assignments].filter(constraint => complete || views.some(node =>
  //   manualBindingKey(node, manual.mode) === manualBindingKey(constraint.referenceNode, manual.mode)));
  // const { assignments, issues } = matchManualPlacements(views, constraints, manual.mode, variant);
  // Original code: const { assignments, issues } = matchManualLayoutNodes(views, constraints, manual.mode, variant);
  const { assignments, issues } = matchManualLayoutNodes(views, constraints, manual.mode, variant, nodes);
  if (issues.length) throw new PlannerCandidateError("当前候选无法满足人工设备绑定。");
  for (const node of nodes) { node.manualPlacement = undefined; node.manualBoundarySide = undefined; node.manualBoundaryReference = undefined; }
  for (const constraint of constraints) {
    const node = nodes.find(entry => entry.entity.id === assignments.get(constraint.referenceNode.id)?.id)!;
    if ("side" in constraint) {
      node.manualBoundarySide = manualWarehouseSide(network, constraint.side);
      node.manualBoundaryReference = constraint.referenceNode;
    }
    else {
      // AI-REMOVED 2026-11-14:
      // Reason: 固定源汇创建时和批量职责匹配共用同一位置绑定，避免初排提前拒绝狭长外框。
      // Trigger: 球豆壳粉末人工任务 50M 无解，3×14/3×13 在固定储存箱初排阶段被误拒。
      // Evidence: manual-narrow-terminal 回归及原任务 preparation/power 诊断。
      // Replacement: bindManualPosition。
      // Risk: Low，保留最终整组位姿与正式验收。Human Review: Required。
      // Original code:
      // const placement = transformManualPlacement(constraint, node.definition, network.manualTransform!);
      // node.manualPlacement = placement;
      // node.entity.position = { ...placement.position }; node.entity.rotation = placement.rotation;
      bindManualPosition(registry, network, node, constraint);
    }
  }
}

/** 交付前从实体重新匹配固定位置，独立于搜索器是否正确跳过固定节点。 */
export function assertManualEntities(registry: RegistryContract, request: BlueprintPlannerRequest, entities: readonly WorldEntity[], transform: BlueprintPlannerManualTransform | undefined): void {
  const manual = request.manualLayout;
  if (!manual?.enabled) return;
  if (manual.placements.length > 0) assertManualTransform(manual, transform);
  const used = new Set<string>();
  for (const source of manual.placements) {
    const placement = transformManualPlacement(source, registry.queries.findEntityDefinition(source.referenceNode.definitionId)!, transform!);
    const reference = placement.referenceNode;
    const entity = entities.find(entity => !used.has(entity.id) && entity.definitionId === reference.definitionId
      && entity.position.x === placement.position.x && entity.position.y === placement.position.y && entity.rotation === placement.rotation
      && (manual.mode !== "topology" || entity.id === reference.id)
      && (manual.mode === "device" || reference.recipeId === null
        || Object.values((entity.config.channelRecipes ?? {}) as Record<string, unknown>).includes(reference.recipeId)));
    if (!entity) throw new PlannerCandidateError(`人工固定设备、配方或朝向被改变：${reference.id}`);
    used.add(entity.id);
  }
  for (const facility of manual.facilities) if (!entities.some(entity => entity.id === facility.id)) {
    throw new PlannerCandidateError(`人工新增设施丢失：${facility.id}`);
  }
}

export function manualFixedIds(network: PlannerNetwork): ReadonlySet<string> {
  return new Set(network.nodes.filter(node => node.manualPlacement).map(node => node.entity.id));
}

export function manualConnectionKey(source: string, target: string, item: string): string {
  return JSON.stringify([source, target, item]);
}

export function manualConnectionQuotas(manual: BlueprintPlannerManualLayout | undefined): Map<string, number> | null {
  return manual?.enabled && manual.mode === "topology"
    ? new Map(manual.preparation.connections.map(edge => [manualConnectionKey(edge.sourceNodeId, edge.targetNodeId, edge.itemId), edge.perMinute])) : null;
}

// AI-REMOVED 2026-11-17:
// Reason: 收敛到已完成全物品实测的 v13 搜索内核，撤回后续算法尝试。
// Trigger: 用户要求选择自动未劣化、人工基本有首解的稳定版本并移除其他尝试。
// Evidence: history/20261114T163844782Z-2672695.meta.json；自动 215/215，人工预算内首解 198/215。
// Replacement: 本文件上方当前分支 HEAD 基线实现及明确保留的准备校验修正。
// Risk: 后续实验的局部改善不再提供，困难人工样本仍可能无解；历史成绩不是新测试成绩。
// Human Review: Required
// Original code:
// 原文件 src/blueprint-planner/manual-constraints.ts 第 21 行：
// import { plannerRandomSeed } from "./search-random";
// 原文件 src/blueprint-planner/manual-constraints.ts 第 247 行：
//   // 2026-11-16：各组共用偏移会遗漏同规模组的交叉负荷组合；按候选和身份排序，避免节点增减或重排扰动其他组。
//   // 初始准备保留原身份，拓扑模式仍严格绑定身份，不使用来源成功结果。
//   if (variant !== 0 && manual.mode !== "topology") {
//     const ranks = new Map(views.map(node => [node.id,
//       plannerRandomSeed(`manual-binding:${network.request.options.randomSeed ?? 0}:${variant}:${node.id}`)]));
//     views.sort((a, b) => ranks.get(a.id)! - ranks.get(b.id)! || a.id.localeCompare(b.id));
//   }
// 原文件 src/blueprint-planner/manual-constraints.ts 第 256 行：
//   // 2026-11-16：源汇已按本次需求分组匹配，不能在分组完成后再次随机交换位置；生产职责仍独立轮换。
//   const terminal = (constraint: typeof constraints[number]) => constraint.referenceNode.recipeId === null
//     && ["supply", "product", "byproduct"].includes(constraint.referenceNode.purpose);
//   const { assignments, issues } = matchManualPlacements(views, constraints.filter(value => !terminal(value)), manual.mode, variant);
//   const terminals = matchManualPlacements(views, constraints.filter(terminal), manual.mode, 0);
//   for (const [key, value] of terminals.assignments) assignments.set(key, value);
//   issues.push(...terminals.issues);
