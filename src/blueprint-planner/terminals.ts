import { getCheatSourceBatchLimit } from "@/shared/cheat-source";
import { PlannerItemRules, findPlannerDisposalRecipe } from "@/shared/planner-item-policy";
import { PlannerRandom } from "./search-random";
import type { BlueprintPlannerFlow, BlueprintPlannerManualNode } from "@/domain/blueprint-planner";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import { LOGISTICS_KIND } from "@/domain/shared/logistics";
// AI-REMOVED 2026-10-05:
// Reason: 存取线改为盒外边界，统一仓库口与外接入口布局。
// Trigger: 用户确认外部存取线、最多连续面数及外接传送带互斥规则。
// Evidence: 旧实现固定设施撑大包围盒并进入面积与导出。
// Replacement: boundary.ts
// Risk: 旧搜索种子失效，按算法版本重置。
// Human Review: Required
// Original code:
// import { resolveEntityGridRect } from "@/shared/geometry/power-range";

// AI-REMOVED 2026-10-29: 处置能力判定迁至 shared/planner-item-policy.ts；Trigger: UI 与生成器统一；Risk: Low；Human Review: Required
// Reason: 本文件不再独立判断处置配方标签。
// Evidence: 活动处置路径统一调用 findPlannerDisposalRecipe。
// Replacement: shared/planner-item-policy.ts 的处置能力判定。
// Original code: import { CONSUMPTION_RECIPE_TAG } from "@/shared/consumption-channel";
// AI-REMOVED 2026-10-29: 处置能力判定迁至 shared/planner-item-policy.ts；Trigger: UI 与生成器统一；Risk: Low；Human Review: Required
// Reason: 本文件不再独立判断处置配方活动可用性。
// Evidence: 活动处置路径统一调用 findPlannerDisposalRecipe。
// Replacement: shared/planner-item-policy.ts 的处置能力判定。
// Original code: import { isRecipeAvailableByActivity } from "@/shared/registry/activity-availability";
// AI-REMOVED 2026-10-11:
// Reason: 协议储存箱通电后周期提交，无需物理排空出口。
// Trigger: 用户要求允许中心放置且全部出口堵死。
// Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
// Replacement: import { getPlannerPorts, itemLogisticsKind, transportCapacity } from "./geometry";
// Risk: 旧任务必须重新验收；Human Review: Required。
// Original code:
// import { getPlannerPorts, plannerPortAcceptsItem, itemLogisticsKind, transportCapacity } from "./geometry";
import { getPlannerPorts, itemLogisticsKind, transportCapacity } from "./geometry";
import { PlannerCandidateError, sumMaterial, type PlannerNetwork, type PlannerNode } from "./model";
import { createPlainNode, type PlannerPlacement } from "./placement";
import { createRecipeNode } from "./production-network";
// AI-REMOVED 2026-10-11:
// Reason: 协议储存箱通电后周期提交，无需物理排空出口。
// Trigger: 用户要求允许中心放置且全部出口堵死。
// Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
// Replacement: None
// Risk: 旧任务必须重新验收；Human Review: Required。
// Original code:
// import type { WorldEntity } from "@/domain/document/world-document";

// AI-REMOVED 2026-10-11:
// Reason: 协议储存箱通电后周期提交，无需物理排空出口。
// Trigger: 用户要求允许中心放置且全部出口堵死。
// Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
// Replacement: None
// Risk: 旧任务必须重新验收；Human Review: Required。
// Original code:
// import { plannerDrainEntities, plannerFixtureConflicts } from "./fixtures";

import { restrictPort } from "./wiring";
import type { PlannerSearchOptions } from "./search-types";
// AI-REMOVED 2026-11-29: Reason: 所有摆位在初排前已经绑定。Trigger: 后生成源汇须复用已预留成员。Risk: Low。Human Review: Required。
// Evidence: 生产准备登记了源汇占地。Replacement: PlannerPlacement.claimManualNode。
// Original code: import { bindManualPosition, frozenManualTopology } from "./manual-constraints";
import { frozenManualTopology, manualNodeView } from "./manual-constraints";

/** 第三档已确认源汇数量、负荷和连接职责；初排位置不能重新定义这些分组。 */
function frozenTerminalDeliveries(network: PlannerNetwork, direction: "supply" | "output", itemId: string, rate: number) {
  if (!frozenManualTopology(network)) return null;
  const preparation = network.request.manualLayout!.preparation;
  const entries = preparation.nodes.filter(node => node.recipeId === null
    && (direction === "supply" ? node.purpose === "supply" : node.purpose === "product" || node.purpose === "byproduct")
    && (direction === "supply" ? node.outputs : node.inputs).some(flow => flow.itemId === itemId));
  if (!entries.length) return null;
  const deliveries = entries.map(reference => ({ reference,
    perMinute: (direction === "supply" ? reference.outputs : reference.inputs)
      .filter(flow => flow.itemId === itemId).reduce((sum, flow) => sum + flow.perMinute, 0),
    targets: [...new Set(preparation.connections.filter(edge => edge.itemId === itemId
      && (direction === "supply" ? edge.sourceNodeId : edge.targetNodeId) === reference.id)
      .map(edge => direction === "supply" ? edge.targetNodeId : edge.sourceNodeId))].map(entityId => ({ entityId })),
  }));
  if (Math.abs(deliveries.reduce((sum, delivery) => sum + delivery.perMinute, 0) - rate) > 1e-6) {
    throw new PlannerCandidateError(`已确认供排设备负荷与当前物料需求不一致：${itemId}`);
  }
  return deliveries;
}

/** 已摆源汇可以采用比默认聚类更细的分组；只分配当前需求，余量仍由普通设施补齐。 */
// AI-CORRECTION 2026-11-29：物理边口分派可限定源汇职责；单独摆位只在候选现有源汇中匹配实例。
function assignedBoundaryDeliveries(registry: RegistryContract, network: PlannerNetwork, direction: "supply" | "output",
  itemId: string, rate: number, definitions: readonly string[], capacity: number, placed: readonly BlueprintPlannerManualNode[] = []) {
  const manual = network.request.manualLayout;
  if (!manual?.enabled) return null;
  // AI-REMOVED 2026-11-29: Reason: 仅预摆坐标不可重写公共候选的装箱、分流或源汇数量。Trigger: 同一自动组合目录。
  // Evidence: 旧分组把预摆终端的预览负荷当成当前候选需求。Replacement: 只读取显式边口分派。Risk: Low。Human Review: Required。
  // Original code: const references = [...manual.placements, ...manual.boundary.assignments].map(entry => entry.referenceNode)
  const bound = manual.boundary.assignments.map(entry => entry.referenceNode);
  // AI-CORRECTION 2026-11-30：候选先使用公共分组；只有现有分组无法容纳所有已摆端口时才按占地补充分配。
  bound.push(...placed);
  if (network.preparingManual) {
    // 编辑预览验证已选设备对应的真实供需，正式候选仍使用领取的自动供排分组。
    bound.push(...manual.placements.map(entry => entry.referenceNode));
    if (manual.mode === "topology") bound.push(...manual.preparation.nodes);
  }
  const references = [...new Map(bound.map(reference => [reference.id, reference])).values()]
    .filter(node => node.recipeId === null && definitions.includes(node.definitionId)
      && (direction === "supply" ? node.purpose === "supply" : node.purpose === "product" || node.purpose === "byproduct")
      && (direction === "supply" ? node.outputs : node.inputs).length === 1
      && (direction === "supply" ? node.outputs : node.inputs)[0]!.itemId === itemId);
  if (!references.length) return null;
  const exactRates = new Set(manual.boundary.assignments.map(entry => entry.referenceNode.id));
  const reserved = new Set(placed.filter(entry => !exactRates.has(entry.id)).map(entry => entry.id));
  const capacityOf = (reference: BlueprintPlannerManualNode) => {
    const node = createPlainNode(registry, reference.definitionId, reference.id, direction === "supply" ? "supply" : "product");
    const lanes = getPlannerPorts(registry, node.entity, node.definition, direction === "supply" ? "output" : "input", itemId).length;
    return lanes * transportCapacity(itemLogisticsKind(registry, itemId));
  };
  const requested = (reference: BlueprintPlannerManualNode) => (direction === "supply" ? reference.outputs : reference.inputs)[0]!.perMinute;
  const fixedRate = references.filter(reference => !reserved.has(reference.id)).reduce((sum, reference) => sum + requested(reference), 0);
  const reservedRate = references.filter(reference => reserved.has(reference.id)).reduce((sum, reference) =>
    sum + Math.min(requested(reference), capacityOf(reference)), 0);
  const scale = reservedRate > 0 ? Math.min(1, (rate - fixedRate) / reservedRate) : 1;
  const deliveries: Array<{ perMinute: number; reference?: BlueprintPlannerManualNode }> = references.map(reference => ({
    reference, perMinute: reserved.has(reference.id) ? Math.min(requested(reference), capacityOf(reference)) * scale : requested(reference),
  }));
  const assigned = deliveries.reduce((sum, delivery) => sum + delivery.perMinute, 0);
  // 旧清单的负荷失效时沿用重新准备与冲突标红，不用增加供料或产出满足过期引用。
  // AI-REMOVED 2026-11-30:
  // Reason: 预摆端口缩放和校验共用 capacityOf。
  // Trigger: 正式负荷变化，预览每口流量只能指导分配。
  // Evidence: 北侧样本既有源汇数量多于共享分组。Replacement: 下方容量校验。
  // Risk: Low。Human Review: Required。
  // Original code:
  // if (assigned > rate + 1e-6 || deliveries.some(delivery => {
  //   const node = createPlainNode(registry, delivery.reference!.definitionId, delivery.reference!.id, direction === "supply" ? "supply" : "product");
  //   const lanes = getPlannerPorts(registry, node.entity, node.definition, direction === "supply" ? "output" : "input", itemId).length;
  //   return delivery.perMinute <= 1e-6 || delivery.perMinute > lanes * transportCapacity(itemLogisticsKind(registry, itemId)) + 1e-6;
  // })) return null;
  if (assigned > rate + 1e-6 || deliveries.some(delivery => delivery.perMinute <= 1e-6
    || delivery.perMinute > capacityOf(delivery.reference!) + 1e-6)) return null;
  for (let remaining = rate - assigned; remaining > 1e-6; remaining -= capacity) deliveries.push({ perMinute: Math.min(remaining, capacity) });
  return deliveries;
}

type TerminalDelivery = {
  perMinute: number;
  reference?: BlueprintPlannerManualNode;
  consumer?: PlannerNode;
  producer?: PlannerNode;
  storageGroupIds?: readonly string[];
  targets?: PlannerNode["supplyTargets"];
};

/** 优先让已摆设备承担本候选已生成的职责，必要时才细分供排。 */
function bindPlacedTerminalDeliveries(
  registry: RegistryContract, network: PlannerNetwork, placement: PlannerPlacement, direction: "supply" | "output", itemId: string, rate: number,
  definitions: readonly string[], capacity: number, deliveries: readonly TerminalDelivery[], definitionOf: (delivery: TerminalDelivery) => string,
): readonly TerminalDelivery[] {
  const manual = network.request.manualLayout;
  if (!manual?.enabled || network.preparingManual || frozenManualTopology(network)) return deliveries;
  const reserved = [...placement.manualReservations()].filter(node => node.manualPlacement && !node.manualBoundaryReference).map(manualNodeView);
  const pinned = assignedBoundaryDeliveries(registry, network, direction, itemId, rate, definitions, capacity, reserved);
  if (!pinned) return deliveries;
  const assigned = new Set(deliveries.flatMap(delivery => delivery.reference ? [delivery.reference.id] : []));
  const byReference = new Map<TerminalDelivery, BlueprintPlannerManualNode>();
  for (const { reference, perMinute } of pinned) {
    if (!reference || assigned.has(reference.id)) continue;
    const suitable = deliveries.filter(delivery => !delivery.reference && !byReference.has(delivery)
      && definitionOf(delivery) === reference.definitionId);
    const best = suitable.reduce<TerminalDelivery | undefined>((current, delivery) => current === undefined
      || Math.abs(delivery.perMinute - perMinute) < Math.abs(current.perMinute - perMinute) ? delivery : current, undefined);
    if (!best) return pinned;
    byReference.set(best, reference);
  }
  return deliveries.map(delivery => {
    const reference = byReference.get(delivery);
    return reference ? { ...delivery, reference } : delivery;
  });
}

export function materialBalance(network: PlannerNetwork): Map<string, number> {
  const result = sumMaterial(network.nodes.flatMap((node) => node.outputs));
  for (const flow of [...network.nodes.flatMap((node) => node.inputs), ...network.request.plan.targets]) {
    result.set(flow.itemId, (result.get(flow.itemId) ?? 0) - flow.perMinute);
  }
  return result;
}

function isRoundedRunningConsumptionShortfall(network: PlannerNetwork, itemId: string, shortfall: number): boolean {
  const plan = network.request.plan;
  const plannedProduction = plan.recipes.reduce((total, recipe) => total
    + recipe.outputs.filter(flow => flow.itemId === itemId).reduce((sum, flow) => sum + flow.perMinute, 0)
    - recipe.inputs.filter(flow => flow.itemId === itemId).reduce((sum, flow) => sum + flow.perMinute, 0),
  -plan.targets.filter(flow => flow.itemId === itemId).reduce((sum, flow) => sum + flow.perMinute, 0));
  if (plannedProduction < -1e-6) return false;
  const plannedRunning = plan.recipes.flatMap(recipe => recipe.runningInputs)
    .filter(flow => flow.itemId === itemId).reduce((sum, flow) => sum + flow.perMinute, 0);
  const actualRunning = network.nodes.filter(node => node.purpose === "production").reduce((total, node) => total
    + node.inputs.filter(input => input.itemId === itemId && input.storageGroupIds?.some(groupId =>
      node.definition.recipeChannels.some(channel => channel.type === "consumption-channel"
        && channel.ingredientStorageGroupIds.includes(groupId))))
      .reduce((sum, input) => sum + input.perMinute, 0), 0);
  const extraRunning = actualRunning - plannedRunning;
  return extraRunning > 1e-6 && Math.abs(extraRunning - plannedProduction - shortfall) <= 1e-4;
}

export function plannerStashPackingAlternatives(registry: RegistryContract, network: PlannerNetwork, itemId: string, rate: number): number {
  if (itemLogisticsKind(registry, itemId) !== LOGISTICS_KIND.belt) return 1;
  const template = createPlainNode(registry, "storager_1", "eda-output-capacity", "product");
  const lanes = getPlannerPorts(registry, template.entity, template.definition, "input", itemId).length;
  const capacity = transportCapacity(LOGISTICS_KIND.belt);
  if (!lanes || frozenTerminalDeliveries(network, "output", itemId, rate)
    || assignedBoundaryDeliveries(registry, network, "output", itemId, rate, ["storager_1"], lanes * capacity)) return 1;
  const required = Math.max(1, Math.ceil(rate / capacity - 1e-6));
  return required - Math.ceil(required / lanes) + 1;
}

export function addTerminals(registry: RegistryContract, network: PlannerNetwork, placement: PlannerPlacement, separateOperatingSupply = false, fluidGroupSize = 64, compact = false, stashPackingVariant: number | bigint | PlannerRandom = 0, conduitTopology: PlannerSearchOptions["conduitTopology"] = "local"): void {
  // AI-REMOVED 2026-11-29: Number 无法表示完整装箱混合进位。Trigger: ST3-RQ-004。
  // Evidence: 多物品组合乘积可超过 2^53。Replacement: 下方分类型入口校验。Risk: Low。Human Review: Required。
  // Original code:
  // if (!(stashPackingVariant instanceof PlannerRandom)
  //   && (!Number.isSafeInteger(stashPackingVariant) || stashPackingVariant < 0)) throw new Error("储存箱分组序号必须为非负整数。");
  if (!(stashPackingVariant instanceof PlannerRandom)
    && (typeof stashPackingVariant === "bigint" ? stashPackingVariant < 0n
      : !Number.isSafeInteger(stashPackingVariant) || stashPackingVariant < 0)) throw new Error("储存箱分组序号必须为非负整数。");
  const itemRules = new PlannerItemRules(registry, network.request.options);
  const available = new Set([...network.request.plan.infiniteItemIds, ...network.request.plan.externalSupplies.map((entry) => entry.itemId)]);
  const balance = materialBalance(network);
  const sources: BlueprintPlannerFlow[] = [];
  const outputs = sumMaterial(network.request.plan.targets);
  for (const [itemId, rate] of balance) {
    if (rate < -1e-6) {
      if (!available.has(itemId)) {
        const advice = isRoundedRunningConsumptionShortfall(network, itemId, -rate)
          ? "。设备按整台放置后，运行消耗高于原规划；请在产线规划将「设备最低消耗」设为「取整计算」，重新生成并启动 EDA 任务。" : "";
        throw new PlannerCandidateError(`原规划缺少物料来源：${itemId}，${(-rate).toFixed(2)}/min${advice}`);
      }
      sources.push({ itemId, perMinute: -rate });
    } else if (rate > 1e-6) outputs.set(itemId, (outputs.get(itemId) ?? 0) + rate);
  }
// AI-REMOVED 2026-10-05:
// Reason: 存取线改为盒外边界，统一仓库口与外接入口布局。
// Trigger: 用户确认外部存取线、最多连续面数及外接传送带互斥规则。
// Evidence: 旧实现固定设施撑大包围盒并进入面积与导出。
// Replacement: boundary.ts::PlannerBoundary
// Risk: 旧搜索种子失效，按算法版本重置。
// Human Review: Required
// Original code:
//   const dockNodes: PlannerNode[] = network.nodes.filter((node) => node.purpose === "startup" && node.definition.id === "unloader_1");

// AI-REMOVED 2026-10-05:
// Reason: 存取线改为盒外边界，统一仓库口与外接入口布局。
// Trigger: 用户确认外部存取线、最多连续面数及外接传送带互斥规则。
// Evidence: 旧实现固定设施撑大包围盒并进入面积与导出。
// Replacement: boundary.ts::PlannerBoundary
// Risk: 旧搜索种子失效，按算法版本重置。
// Human Review: Required
// Original code:
//   const externalSources: PlannerNode[] = [];

  for (const flow of sources) {
    const kind = itemLogisticsKind(registry, flow.itemId);
    const mode = itemRules.supply(flow.itemId);
    if (itemRules.requiresWarehouseSupply(flow.itemId)) throw new Error(`连续且占据一边要求固体使用仓库取货口：${flow.itemId}`);
    const deliveries: Array<{ perMinute: number; consumer?: PlannerNode; storageGroupIds?: readonly string[]; targets?: PlannerNode["supplyTargets"]; reference?: BlueprintPlannerManualNode }> = [];
// AI-REMOVED 2026-09-16:
// Reason: 按容量合并外供，禁止默认逐设备复制无限源。
// Trigger: 用户要求供料硬约束、紧凑布局和无人值守调参。
// Evidence: 供料约束与施工评分.md；旧实现逐设备创建无限源。
// Replacement: 下方按端口额定容量分配单口/多口暗管
// Risk: 需真实 Dense 验证新供料拓扑。
// Human Review: Required
// Original code:
//     // 内取暗管没有外部单线汇入约束；为独立用料口提供本地源，避免人为制造分配瓶颈。
//     const localConduits = mode === "conduit" && !network.nodes.some(node => node.recipe !== null && node.outputs.some(output => output.itemId === flow.itemId));
//     if (localConduits) {
//       for (const consumer of network.nodes.filter(node => node.recipe !== null)) for (const input of consumer.inputs.filter(input => input.itemId === flow.itemId)) {
//         for (let remaining = input.perMinute; remaining > 1e-6; remaining -= transportCapacity(kind)) {
//           deliveries.push({ perMinute: Math.min(transportCapacity(kind), remaining), consumer, storageGroupIds: input.storageGroupIds });
//         }
//       }
//     } else {
//       for (let remaining = flow.perMinute; remaining > 1e-6; remaining -= transportCapacity(kind)) deliveries.push({ perMinute: Math.min(transportCapacity(kind), remaining) });
//     }
    const facilityCapacity = mode === "conduit" ? transportCapacity(kind) * 2 : transportCapacity(kind);
    const demands = mode === "conduit"
      && !network.nodes.some(node => node.recipe !== null && node.outputs.some(output => output.itemId === flow.itemId))
      ? network.nodes.flatMap(node => node.inputs.filter(input => input.itemId === flow.itemId).map(input => ({ node, input,
        operating: input.storageGroupIds !== undefined && node.definition.recipeChannels.some(channel => channel.type === "consumption-channel"
          && channel.ingredientStorageGroupIds.some(id => input.storageGroupIds!.includes(id))) }))) : [];
    const pools = demands.length ? (separateOperatingSupply ? [false, true].map(operating => demands.filter(demand => demand.operating === operating)) : [demands]) : [];
    // 共享暗管按运力分设施，不再因消费者数量多而截断主管；排液设施仍沿用 fluidGroupSize。
    const supplyGroupSize = conduitTopology === "local" ? fluidGroupSize : Math.max(1, demands.length);
    const groups = pools.length ? pools.filter(pool => pool.length).map(pool => ({
      rate: pool.reduce((sum, demand) => sum + demand.input.perMinute, 0),
      targets: pool.map(demand => ({ entityId: demand.node.entity.id, storageGroupIds: demand.input.storageGroupIds })),
    })).flatMap(group => group.targets.length <= supplyGroupSize ? [group] : clusterTerminalDemands(
      demands.filter(demand => group.targets.some(target => target.entityId === demand.node.entity.id && target.storageGroupIds === demand.input.storageGroupIds))
        .map(demand => ({ node: demand.node, perMinute: demand.input.perMinute, storageGroupIds: demand.input.storageGroupIds })), supplyGroupSize))
      : [{ rate: flow.perMinute, targets: undefined }];
    const supplyDefinitions = mode === "conduit" ? ["udpipe_unloader_1", "udpipe_unloader_2"] : mode === "warehouse" ? ["unloader_1"] : [];
    const confirmed = frozenTerminalDeliveries(network, "supply", flow.itemId, flow.perMinute)
      ?? assignedBoundaryDeliveries(registry, network, "supply", flow.itemId, flow.perMinute, supplyDefinitions, facilityCapacity);
    if (confirmed) deliveries.push(...confirmed);
    else for (const group of groups) for (let remaining = group.rate; remaining > 1e-6; remaining -= facilityCapacity) {
      deliveries.push({ perMinute: Math.min(facilityCapacity, remaining), targets: group.targets });
    }
    // 原分组决定自由端口规格；已摆端口仅在等价职责可用时接入该分组。
    const supplyDefinition = (delivery: TerminalDelivery) => delivery.reference?.definitionId
      ?? (mode === "external" ? registry.queries.resolveLogisticsDefinitionId(kind, "straight")
        : mode === "warehouse" ? "unloader_1" : delivery.perMinute > transportCapacity(kind)
          || (compact && conduitTopology === "local" && (delivery.targets?.length ?? 0) > 1) ? "udpipe_unloader_2" : "udpipe_unloader_1");
    for (const delivery of bindPlacedTerminalDeliveries(registry, network, placement, "supply", flow.itemId, flow.perMinute,
      supplyDefinitions, facilityCapacity, deliveries, supplyDefinition)) {
      const rate = delivery.perMinute;
      const definitionId = supplyDefinition(delivery);
      const base = { ...createPlainNode(registry, definitionId, delivery.reference?.id ?? `eda-source-${network.nodes.length}`, "supply"), supplyTargets: delivery.targets };
      const node: PlannerNode = mode === "external" ? { ...base, external: true } : delivery.consumer === undefined ? base
        : { ...base, supplyTarget: { entityId: delivery.consumer.entity.id, storageGroupIds: delivery.storageGroupIds } };
      node.outputs.push({ itemId: flow.itemId, perMinute: rate });
      network.nodes.push(node);
      // 2026-11-14：固定源汇在创建时登记，不能先接受自动初排的边距和朝向限制。
      // AI-CORRECTION 2026-11-29：源汇创建时认领之前预留的占地与实例身份。
      // AI-REMOVED 2026-11-29: Reason: 同一物理口不可再登记一份占地。Trigger: 组先放。
      // Evidence: 生产准备已预留源汇。Replacement: claimManualNode。Risk: Low。Human Review: Required。
      // Original code: if (bindManualPosition(registry, network, node)) placement.reserve([node]);
      placement.claimManualNode(node, "exact");
      if (mode === "warehouse") {
        const group = node.definition.storageSlotGroups[0]!;
        const slot = group.slots[0]!;
        configureSource(node, flow.itemId, true);
        const link = registry.queries.buildWarehouseSlotLinkForEntity({ entityId: node.entity.id, storageSlotGroupId: group.id, slotId: slot.id, itemId: flow.itemId });
        network.slotLinks.push({ ...link, id: `eda-warehouse-${network.slotLinks.length}` });
        network.initialSlots.push({ entityId: node.entity.id, storageGroupId: group.id, slotId: slot.id, itemType: flow.itemId, count: slot.capacity, ignoreStock: true });
// AI-REMOVED 2026-10-05:
// Reason: 存取线改为盒外边界，统一仓库口与外接入口布局。
// Trigger: 用户确认外部存取线、最多连续面数及外接传送带互斥规则。
// Evidence: 旧实现固定设施撑大包围盒并进入面积与导出。
// Replacement: boundary.ts::PlannerBoundary
// Risk: 旧搜索种子失效，按算法版本重置。
// Human Review: Required
// Original code:
//         dockNodes.push(node);

      } else if (mode !== "external") {
        // AI-REMOVED 2026-10-03:
        // Reason: 暗管外供必须通过仓库物品链接无限取货，不能预填本地无限库存。
        // Trigger: 用户要求生成蓝图对应“仓库物品链接 → 无限”的设置方式。
        // Evidence: configureSource 仅写本地槽位；Registry 和 Inspector 使用 share-all 仓库链接及 ignoreStock。
        // Replacement: 下方 buildWarehouseSlotLinkForEntity 与槽位 ignoreStock。
        // Risk: Low；既有任务结果不自动重写。Human Review: Required
        // Original code:
        // configureSource(node, flow.itemId, true);
        const group = node.definition.storageSlotGroups[0]!;
        const slot = group.slots[0]!;
        const link = registry.queries.buildWarehouseSlotLinkForEntity({ entityId: node.entity.id,
          storageSlotGroupId: group.id, slotId: slot.id, itemId: flow.itemId });
        network.slotLinks.push({ ...link, id: `eda-warehouse-${network.slotLinks.length}` });
        node.entity.config["storageSlotGroups[0].slots[0].ignoreStock"] = true;
        const peers = delivery.targets?.map(target => network.nodes.find(peer => peer.entity.id === target.entityId)!) ?? [];
        if (!node.manualPlacement) placement.placeAnywhere(node, 0, delivery.consumer?.entity.position ?? terminalGroupCenter(peers), "exact");
      }
    }
  }
  let stashPackingChoice = stashPackingVariant;
  for (const [itemId, rate] of outputs) {
    if (rate <= 1e-6) continue;
    const target = network.request.plan.targets.some((flow) => flow.itemId === itemId);
    const kind = itemLogisticsKind(registry, itemId);
    // 配方存在不代表能够施工；计算器中的虚拟倾倒动作没有实际设备通道，必须回退到输出。
    const destroy = !target && itemRules.byproducts(itemId) === "destroy"
      ? findPlannerDisposalRecipe(registry, itemId, network.request.plan.activeActivityIds) : undefined;
    if (destroy !== undefined) {
      const cycles = rate / destroy.inputs[0]!.amount;
      const count = Math.ceil(cycles * destroy.durationSeconds / 60 - 1e-6);
      for (let index = 0; index < count; index++) {
        const node = createRecipeNode(registry, destroy, `eda-destroy-${network.nodes.length}`, cycles / count, "byproduct");
        network.nodes.push(node); placement.placeAnywhere(node);
      }
      continue;
    }
    const externalOutput = kind === LOGISTICS_KIND.pipe && itemRules.output(itemId) === "external";
    const definitionId = externalOutput ? registry.queries.resolveLogisticsDefinitionId(kind, "straight")
      : kind === LOGISTICS_KIND.pipe ? "udpipe_loader_1"
      : itemRules.output(itemId) === "warehouse" ? "loader_1" : "storager_1";
    const deliveries: Array<{ perMinute: number; producer?: PlannerNode; storageGroupIds?: readonly string[]; targets?: PlannerNode["outputSources"]; reference?: BlueprintPlannerManualNode }> = [];
// AI-REMOVED 2026-09-16:
// Reason: 合并流体产物，避免每台设备单独配置暗管入口。
// Trigger: 用户要求供料硬约束、紧凑布局和无人值守调参。
// Evidence: 供料约束与施工评分.md；旧实现逐设备创建无限源。
// Replacement: 下方按容量统一输出
// Risk: 需真实 Dense 验证新供料拓扑。
// Human Review: Required
// Original code:
//     const localConduits = kind === LOGISTICS_KIND.pipe && !network.nodes.some(node => node.recipe !== null && node.inputs.some(input => input.itemId === itemId));
//     if (localConduits) {
//       for (const producer of network.nodes.filter(node => node.recipe !== null)) for (const output of producer.outputs.filter(output => output.itemId === itemId)) {
//         for (let remaining = output.perMinute; remaining > 1e-6; remaining -= transportCapacity(kind)) {
//           deliveries.push({ perMinute: Math.min(transportCapacity(kind), remaining), producer, storageGroupIds: output.storageGroupIds });
//         }
//       }
//     } else for (let remaining = rate; remaining > 1e-6; remaining -= transportCapacity(kind)) deliveries.push({ perMinute: Math.min(transportCapacity(kind), remaining) });
    const outputCapacity = kind === LOGISTICS_KIND.pipe && !externalOutput ? transportCapacity(kind) * 2 : transportCapacity(kind);
    const outputGroups = kind === LOGISTICS_KIND.pipe && !network.nodes.some(node => node.inputs.some(input => input.itemId === itemId))
      ? clusterTerminalDemands(network.nodes.flatMap(node => node.outputs.filter(output => output.itemId === itemId)
        .map(output => ({ node, perMinute: output.perMinute, storageGroupIds: output.storageGroupIds }))), fluidGroupSize)
      : [{ rate, targets: undefined }];
    const outputDefinitions = externalOutput ? [] : definitionId === "udpipe_loader_1" ? ["udpipe_loader_1", "udpipe_loader_2"] : [definitionId];
    const terminalCapacity = definitionId === "storager_1" ? getPlannerPorts(registry,
          createPlainNode(registry, definitionId, "eda-output-capacity", "product").entity,
          registry.queries.findEntityDefinition(definitionId)!, "input", itemId).length * outputCapacity : outputCapacity;
    const confirmed = frozenTerminalDeliveries(network, "output", itemId, rate)
      ?? assignedBoundaryDeliveries(registry, network, "output", itemId, rate, outputDefinitions, terminalCapacity);
    if (confirmed) deliveries.push(...confirmed);
    else if (definitionId === "storager_1") {
      const template = createPlainNode(registry, definitionId, "eda-output-capacity", "product");
      const lanes = getPlannerPorts(registry, template.entity, template.definition, "input", itemId).length;
      if (!lanes) throw new PlannerCandidateError(`储存箱没有可接收物品的端口：${itemId}`);
      const requiredLanes = Math.max(1, Math.ceil(rate / outputCapacity - 1e-6));
      const minimum = Math.ceil(requiredLanes / lanes);
      const alternatives = requiredLanes - minimum + 1;
      // AI-REMOVED 2026-11-29: Number 无法表示完整装箱混合进位。Trigger: ST3-RQ-004 大目录。
      // Evidence: 多物品组合乘积可超过 2^53。Replacement: 下方 BigInt 装箱分配。Risk: Low。Human Review: Required。
      // Original code:
      // const count = minimum + (stashPackingChoice instanceof PlannerRandom ? stashPackingChoice.integer(alternatives) : stashPackingChoice % alternatives);
      const count = minimum + (stashPackingChoice instanceof PlannerRandom ? stashPackingChoice.integer(alternatives)
        : typeof stashPackingChoice === "bigint" ? Number(stashPackingChoice % BigInt(alternatives)) : stashPackingChoice % alternatives);
      if (typeof stashPackingChoice === "number") stashPackingChoice = Math.floor(stashPackingChoice / alternatives);
      else if (typeof stashPackingChoice === "bigint") stashPackingChoice /= BigInt(alternatives);
      let remaining = rate;
      for (let index = 0; index < count; index++) {
        const portCount = Math.max(1, Math.ceil(Math.ceil(remaining / outputCapacity - 1e-6) / (count - index)));
        const perMinute = Math.min(remaining, portCount * outputCapacity);
        deliveries.push({ perMinute });
        remaining -= perMinute;
      }
    } else {
      for (const group of outputGroups) for (let remaining = group.rate; remaining > 1e-6; remaining -= outputCapacity) {
        deliveries.push({ perMinute: Math.min(outputCapacity, remaining), targets: group.targets });
      }
    }
    const outputDefinition = (delivery: TerminalDelivery) => delivery.reference?.definitionId
      ?? (definitionId === "udpipe_loader_1" && delivery.perMinute > transportCapacity(kind) ? "udpipe_loader_2" : definitionId);
    for (const delivery of bindPlacedTerminalDeliveries(registry, network, placement, "output", itemId, rate,
      outputDefinitions, terminalCapacity, deliveries, outputDefinition)) {
      const base = { ...createPlainNode(registry, outputDefinition(delivery),
      delivery.reference?.id ?? `eda-output-${network.nodes.length}`, target ? "product" : "byproduct"), outputSources: delivery.targets };
      const node: PlannerNode = delivery.producer === undefined ? base : { ...base,
        outputSource: { entityId: delivery.producer.entity.id, storageGroupIds: delivery.storageGroupIds } };
      if (externalOutput) {
        const port = getPlannerPorts(registry, node.entity, node.definition, "output", itemId)[0]!;
        Object.assign(node, { boundaryPort: { direction: "output", groupIndex: port.groupIndex, portIndex: port.portIndex } });
      }
      node.inputs.push({ itemId, perMinute: delivery.perMinute });
      if (definitionId === "storager_1") {
        // 2026-09-30：一箱一种物品，多条线按独立端口接入；未接线端口也不能混入其他物品。
        node.definition.storageSlotGroups.forEach((group, groupIndex) => group.slots.forEach((_, slotIndex) => {
          node.entity.config[`storageSlotGroups[${groupIndex}].slots[${slotIndex}].lock`] = itemId;
        }));
        // AI-REMOVED 2026-10-11:
        // Reason: 协议储存箱通电后周期提交，无需物理排空出口。
        // Trigger: 用户要求允许中心放置且全部出口堵死。
        // Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
        // Replacement:         node.entity.config.channelRecipes = structuredClone(node.definition.placementDefaults?.config?.channelRecipes);
        // Risk: 旧任务必须重新验收；Human Review: Required。
        // Original code:
        // const drains = getPlannerStashDrainPorts(registry, node);
        node.entity.config.channelRecipes = structuredClone(node.definition.placementDefaults?.config?.channelRecipes);
        for (const direction of ["input", "output"] as const) for (const port of getPlannerPorts(registry, node.entity, node.definition, direction)) {
          // AI-REMOVED 2026-10-11:
          // Reason: 协议储存箱通电后周期提交，无需物理排空出口。
          // Trigger: 用户要求允许中心放置且全部出口堵死。
          // Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
          // Replacement:           restrictPort(registry, node, port, direction === "input" ? [itemId] : []);
          // Risk: 旧任务必须重新验收；Human Review: Required。
          // Original code:
          // restrictPort(registry, node, port, direction === "input" || drains.some(drain => drain.groupIndex === port.groupIndex && drain.portIndex === port.portIndex) ? [itemId] : []);
          restrictPort(registry, node, port, direction === "input" ? [itemId] : []);
        }
      }
      network.nodes.push(node);
      // AI-REMOVED 2026-11-29: Reason: 同一物理口不可再登记一份占地。Trigger: 组先放。
      // Evidence: 生产准备已预留源汇。Replacement: claimManualNode。Risk: Low。Human Review: Required。
      // Original code: if (bindManualPosition(registry, network, node)) placement.reserve([node]);
      if (!placement.claimManualNode(node, "exact") && definitionId !== "loader_1" && !externalOutput) placement.placeAnywhere(node, 0, delivery.producer?.entity.position
        ?? terminalGroupCenter(delivery.targets?.map(target => network.nodes.find(peer => peer.entity.id === target.entityId)!) ?? []), "exact");
    }
  }
// AI-REMOVED 2026-10-05:
// Reason: 存取线改为盒外边界，统一仓库口与外接入口布局。
// Trigger: 用户确认外部存取线、最多连续面数及外接传送带互斥规则。
// Evidence: 旧实现固定设施撑大包围盒并进入面积与导出。
// Replacement: candidate.ts::PlannerBoundary.arrange
// Risk: 旧搜索种子失效，按算法版本重置。
// Human Review: Required
// Original code:
//   addWarehouseBus(registry, network, dockNodes);
//   // 所有外接输入位于同一最右边界，外侧一格仅供验证夹具使用。
//   const bounds = placement.bounds();
//   const boundaryX = Math.max(...network.nodes.filter((node) => !node.external).map((node) => { const rect = resolveEntityGridRect({ entity: node.entity, definition: node.definition }); return rect.x + rect.width; }), bounds.x + bounds.width, placement.minimumX + placement.rowWidth +
//     Math.max(...network.nodes.map((node) => Math.max(node.definition.footprint.width, node.definition.footprint.height)), 1)) + 8;
//   if (externalSources.length) placement.maximumX = boundaryX + 1;
//   for (let index = 0; index < externalSources.length; index++) {
//     const node = externalSources[index]!;
//     placement.place(node, { x: boundaryX, y: placement.minimumY + index * 3 }, 180);
//   }

}

// AI-REMOVED 2026-10-11:
// Reason: 协议储存箱通电后周期提交，无需物理排空出口。
// Trigger: 用户要求允许中心放置且全部出口堵死。
// Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
// Replacement: None
// Risk: 旧任务必须重新验收；Human Review: Required。
// Original code:
// /** 验收排空与布局预留共用，按接收速率开启足量独立出口，不能靠箱内库存掩盖瓶颈。 */
// export function getPlannerStashDrainPorts(registry: RegistryContract, node: PlannerNode, obstacles?: readonly WorldEntity[]) {
//   if (node.definition.id !== "storager_1" || (node.purpose !== "product" && node.purpose !== "byproduct")) return [];
//   const items = new Set(node.inputs.map(flow => flow.itemId));
//   if (items.size !== 1) throw new PlannerCandidateError("协议储存箱只能接收同一种物品。");
//   const ports = getPlannerPorts(registry, node.entity, node.definition, "output", node.inputs[0]!.itemId)
//     .filter(port => !obstacles || plannerPortAcceptsItem(registry, node.entity, node.definition, port, node.inputs[0]!.itemId));
//   const count = Math.max(1, Math.ceil(node.inputs.reduce((sum, flow) => sum + flow.perMinute, 0) / transportCapacity("belt") - 1e-6));
//   if (count > ports.length) throw new PlannerCandidateError("储存箱持续排空运力不足。");
//   // 原图端口配置保持不变；优先从当前真实可放夹具的位置选足量端口，之后跟随设备姿态。
//   if (obstacles) ports.sort((a, b) => plannerFixtureConflicts(registry, plannerDrainEntities(registry, a, "__probe"), obstacles).length
//     - plannerFixtureConflicts(registry, plannerDrainEntities(registry, b, "__probe"), obstacles).length);
//   return ports.slice(0, count);
// }


/** 按初始几何邻近性分组，使一个供排设施服务一个局部区域，避免所有支路集中到同一狭窄入口。 */
function clusterTerminalDemands(demands: readonly { node: PlannerNode; perMinute: number; storageGroupIds?: readonly string[] }[], maximum: number) {
  const remaining = [...demands].sort((a, b) => a.node.entity.position.y - b.node.entity.position.y || a.node.entity.position.x - b.node.entity.position.x);
  const groups: Array<{ rate: number; targets: Array<{ entityId: string; storageGroupIds?: readonly string[] }> }> = [];
  while (remaining.length) {
    const seed = remaining.shift()!, group = [seed];
    while (group.length < maximum && remaining.length) {
      const center = terminalGroupCenter(group.map(entry => entry.node))!;
      remaining.sort((a, b) => Math.abs(a.node.entity.position.x - center.x) + Math.abs(a.node.entity.position.y - center.y)
        - Math.abs(b.node.entity.position.x - center.x) - Math.abs(b.node.entity.position.y - center.y));
      group.push(remaining.shift()!);
    }
    groups.push({ rate: group.reduce((sum, entry) => sum + entry.perMinute, 0),
      targets: group.map(entry => ({ entityId: entry.node.entity.id, storageGroupIds: entry.storageGroupIds })) });
  }
  return groups;
}

function terminalGroupCenter(nodes: readonly PlannerNode[]) {
  return nodes.length ? { x: Math.round(nodes.reduce((sum, node) => sum + node.entity.position.x, 0) / nodes.length),
    y: Math.round(nodes.reduce((sum, node) => sum + node.entity.position.y, 0) / nodes.length) } : undefined;
}

export function configureSource(node: PlannerNode, itemId: string, infinite: boolean): void {
  const groupIndex = node.definition.storageSlotGroups.findIndex((group) =>
    node.definition.portStorageBindings.some((binding) => binding.storageSlotGroupId === group.id
      && node.definition.portGroups.some((portGroup) => portGroup.id === binding.portGroupId && portGroup.direction === "output")));
  if (groupIndex < 0) throw new PlannerCandidateError(`供给设备缺少输出库存：${node.definition.id}`);
  const slot = node.definition.storageSlotGroups[groupIndex]!.slots[0]!;
  const prefix = `storageSlotGroups[${groupIndex}].slots[0]`;
  node.entity.config[`${prefix}.lock`] = itemId;
  node.entity.config[`${prefix}.initialItemType`] = itemId;
  const ignoreStock = infinite && getCheatSourceBatchLimit(node.definition.id) === undefined;
  node.entity.config[`${prefix}.initialCount`] = ignoreStock ? slot.capacity : 0;
  node.entity.config[`${prefix}.ignoreStock`] = ignoreStock;
}

// AI-REMOVED 2026-10-05:
// Reason: 存取线改为盒外边界，统一仓库口与外接入口布局。
// Trigger: 用户确认外部存取线、最多连续面数及外接传送带互斥规则。
// Evidence: 旧实现固定设施撑大包围盒并进入面积与导出。
// Replacement: boundary.ts::PlannerBoundary
// Risk: 旧搜索种子失效，按算法版本重置。
// Human Review: Required
// Original code:
// function addWarehouseBus(registry: RegistryContract, network: PlannerNetwork, docks: readonly PlannerNode[]): void {
//   if (!docks.length) return;
//   const source = createPlainNode(registry, "log_hongs_bus_source", "eda-bus-source", "bus");
//   const segment = registry.queries.findEntityDefinition("log_hongs_bus")!;
//   const width = source.definition.footprint.width;
//   source.entity.position = { x: 0, y: 0 };
//   network.nodes.push(source);
//   if (network.request.options.warehouseBus === "free") {
//     const sides = [docks.filter((_, index) => index % 2 === 0), docks.filter((_, index) => index % 2 === 1)];
//     sides.forEach((side, sideIndex) => {
//       let offset = width * 2;
//       for (const dock of side) {
//         dock.entity.position = sideIndex === 0 ? { x: width, y: offset } : { x: offset, y: source.definition.footprint.height };
//         const supplies = dock.purpose === "supply" || dock.purpose === "startup";
//         dock.entity.rotation = sideIndex === 0 ? (supplies ? 270 : 90) : (supplies ? 0 : 180);
//         offset += dock.definition.footprint.width + 1;
//       }
//       for (let start = width; side.length > 0 && start < offset; start += segment.footprint.height) {
//         const node = createPlainNode(registry, segment.id, `eda-bus-${sideIndex}-${start}`, "bus");
//         node.entity.position = sideIndex === 0 ? { x: 0, y: start } : { x: start, y: 0 };
//         node.entity.rotation = sideIndex === 0 ? 0 : 90;
//         network.nodes.push(node);
//       }
//     });
//     return;
//   }
//   let y = 0;
//   for (const dock of docks) {
//     dock.entity.position = { x: width, y };
//     dock.entity.rotation = dock.purpose === "supply" || dock.purpose === "startup" ? 270 : 90;
//     y += dock.definition.footprint.width;
//   }
//   for (let offset = source.definition.footprint.height; offset < y; offset += segment.footprint.height) {
//     const node = createPlainNode(registry, segment.id, `eda-bus-${offset}`, "bus");
//     node.entity.position = { x: 0, y: offset };
//     network.nodes.push(node);
//   }
// }

// AI-REMOVED 2026-10-26:
// Reason: 用户要求恢复 beta1/2 搜索内核，撤回其后搜索实现；保留业务正确性修复与公开任务接口。
// Trigger: 多版本对照后用户明确要求回退算法并使用 2S 渐增至 3S 初始面积。
// Evidence: .temp/eda/all-items/comparisons/default-area-20261026T015057315Z.json；回退前 SHA256 e127c2101508d641b2df45725adfed71f076969f58c14f6eb368574b022b1d97。
// Replacement: src/blueprint-planner/terminals.ts 上方 beta1/2 活动实现
// Risk: 搜索策略、检查点及后续局部修复能力变化；原始未提交内容完整保留。
// Human Review: Required
// Original code (src/blueprint-planner/terminals.ts):
// import { PlannerItemRules, plannerDisposalItem } from "@/shared/planner-item-policy";
// import { PlannerRandom } from "./search-random";
// import type { BlueprintPlannerFlow } from "@/domain/blueprint-planner";
// import type { RegistryContract } from "@/domain/registry/registry-contract";
// import { LOGISTICS_KIND } from "@/domain/shared/logistics";
// // AI-REMOVED 2026-10-05:
// // Reason: 存取线改为盒外边界，统一仓库口与外接入口布局。
// // Trigger: 用户确认外部存取线、最多连续面数及外接传送带互斥规则。
// // Evidence: 旧实现固定设施撑大包围盒并进入面积与导出。
// // Replacement: boundary.ts
// // Risk: 旧搜索种子失效，按算法版本重置。
// // Human Review: Required
// // Original code:
// // import { resolveEntityGridRect } from "@/shared/geometry/power-range";
//
// // AI-REMOVED 2026-10-21:
// // Reason: 纯处置判定由边界预览与构网共用，避免同一配方在三个入口分类不同。
// // Trigger: 计算器附带的废水处理覆盖 EDA 输出选项。
// // Evidence: Windows probe124 与 computeProductionPlanPass / normalizePlannerSources 调用链。
// // Replacement: shared/planner-item-policy.ts::plannerDisposalItem。
// // Risk: Low；保留实体可施工性和活动检查。Human Review: Required。
// // Original code:
// // import { CONSUMPTION_RECIPE_TAG } from "@/shared/consumption-channel";
// import { isRecipeAvailableByActivity } from "@/shared/registry/activity-availability";
// // AI-REMOVED 2026-10-11:
// // Reason: 协议储存箱通电后周期提交，无需物理排空出口。
// // Trigger: 用户要求允许中心放置且全部出口堵死。
// // Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
// // Replacement: import { getPlannerPorts, itemLogisticsKind, transportCapacity } from "./geometry";
// // Risk: 旧任务必须重新验收；Human Review: Required。
// // Original code:
// // import { getPlannerPorts, plannerPortAcceptsItem, itemLogisticsKind, transportCapacity } from "./geometry";
// import { getPlannerPorts, itemLogisticsKind, transportCapacity } from "./geometry";
// import { PlannerCandidateError, sumMaterial, type PlannerNetwork, type PlannerNode } from "./model";
// import { createPlainNode, type PlannerPlacement } from "./placement";
// import { createRecipeNode } from "./production-network";
// // AI-REMOVED 2026-10-11:
// // Reason: 协议储存箱通电后周期提交，无需物理排空出口。
// // Trigger: 用户要求允许中心放置且全部出口堵死。
// // Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
// // Replacement: None
// // Risk: 旧任务必须重新验收；Human Review: Required。
// // Original code:
// // import type { WorldEntity } from "@/domain/document/world-document";
//
// // AI-REMOVED 2026-10-11:
// // Reason: 协议储存箱通电后周期提交，无需物理排空出口。
// // Trigger: 用户要求允许中心放置且全部出口堵死。
// // Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
// // Replacement: None
// // Risk: 旧任务必须重新验收；Human Review: Required。
// // Original code:
// // import { plannerDrainEntities, plannerFixtureConflicts } from "./fixtures";
//
// import { restrictPort } from "./wiring";
// import type { PlannerSearchOptions } from "./search-types";
//
// export function materialBalance(network: PlannerNetwork): Map<string, number> {
//   const result = sumMaterial(network.nodes.flatMap((node) => node.outputs));
//   for (const flow of [...network.nodes.flatMap((node) => node.inputs), ...network.request.plan.targets]) {
//     result.set(flow.itemId, (result.get(flow.itemId) ?? 0) - flow.perMinute);
//   }
//   return result;
// }
//
// function isRoundedRunningConsumptionShortfall(network: PlannerNetwork, itemId: string, shortfall: number): boolean {
//   const plan = network.request.plan;
//   const plannedProduction = plan.recipes.reduce((total, recipe) => total
//     + recipe.outputs.filter(flow => flow.itemId === itemId).reduce((sum, flow) => sum + flow.perMinute, 0)
//     - recipe.inputs.filter(flow => flow.itemId === itemId).reduce((sum, flow) => sum + flow.perMinute, 0),
//   -plan.targets.filter(flow => flow.itemId === itemId).reduce((sum, flow) => sum + flow.perMinute, 0));
//   if (plannedProduction < -1e-6) return false;
//   const plannedRunning = plan.recipes.flatMap(recipe => recipe.runningInputs)
//     .filter(flow => flow.itemId === itemId).reduce((sum, flow) => sum + flow.perMinute, 0);
//   const actualRunning = network.nodes.filter(node => node.purpose === "production").reduce((total, node) => total
//     + node.inputs.filter(input => input.itemId === itemId && input.storageGroupIds?.some(groupId =>
//       node.definition.recipeChannels.some(channel => channel.type === "consumption-channel"
//         && channel.ingredientStorageGroupIds.includes(groupId))))
//       .reduce((sum, input) => sum + input.perMinute, 0), 0);
//   const extraRunning = actualRunning - plannedRunning;
//   return extraRunning > 1e-6 && Math.abs(extraRunning - plannedProduction - shortfall) <= 1e-4;
// }
//
// export function addTerminals(registry: RegistryContract, network: PlannerNetwork, placement: PlannerPlacement, separateOperatingSupply = false, fluidGroupSize = 64, compact = false, stashPackingVariant: number | PlannerRandom = 0, conduitTopology: PlannerSearchOptions["conduitTopology"] = "local", operatingFluidGroupSize = 0, spareSupplyPorts = true): void {
//   if (!(stashPackingVariant instanceof PlannerRandom)
//     && (!Number.isSafeInteger(stashPackingVariant) || stashPackingVariant < 0)) throw new Error("储存箱分组序号必须为非负整数。");
//   const itemRules = new PlannerItemRules(registry, network.request.options);
//   const available = new Set([...network.request.plan.infiniteItemIds, ...network.request.plan.externalSupplies.map((entry) => entry.itemId)]);
//   const balance = materialBalance(network);
//   const sources: BlueprintPlannerFlow[] = [];
//   const outputs = sumMaterial(network.request.plan.targets);
//   for (const [itemId, rate] of balance) {
//     if (rate < -1e-6) {
//       if (!available.has(itemId)) {
//         const advice = isRoundedRunningConsumptionShortfall(network, itemId, -rate)
//           ? "。设备按整台放置后，运行消耗高于原规划；请在产线规划将「设备最低消耗」设为「取整计算」，重新生成并启动 EDA 任务。" : "";
//         throw new PlannerCandidateError(`原规划缺少物料来源：${itemId}，${(-rate).toFixed(2)}/min${advice}`);
//       }
//       sources.push({ itemId, perMinute: -rate });
//     } else if (rate > 1e-6) outputs.set(itemId, (outputs.get(itemId) ?? 0) + rate);
//   }
// // AI-REMOVED 2026-10-05:
// // Reason: 存取线改为盒外边界，统一仓库口与外接入口布局。
// // Trigger: 用户确认外部存取线、最多连续面数及外接传送带互斥规则。
// // Evidence: 旧实现固定设施撑大包围盒并进入面积与导出。
// // Replacement: boundary.ts::PlannerBoundary
// // Risk: 旧搜索种子失效，按算法版本重置。
// // Human Review: Required
// // Original code:
// //   const dockNodes: PlannerNode[] = network.nodes.filter((node) => node.purpose === "startup" && node.definition.id === "unloader_1");
//
// // AI-REMOVED 2026-10-05:
// // Reason: 存取线改为盒外边界，统一仓库口与外接入口布局。
// // Trigger: 用户确认外部存取线、最多连续面数及外接传送带互斥规则。
// // Evidence: 旧实现固定设施撑大包围盒并进入面积与导出。
// // Replacement: boundary.ts::PlannerBoundary
// // Risk: 旧搜索种子失效，按算法版本重置。
// // Human Review: Required
// // Original code:
// //   const externalSources: PlannerNode[] = [];
//
//   for (const flow of sources) {
//     const kind = itemLogisticsKind(registry, flow.itemId);
//     const mode = itemRules.supply(flow.itemId);
//     if (itemRules.requiresWarehouseSupply(flow.itemId)) throw new Error(`连续且占据一边要求固体使用仓库取货口：${flow.itemId}`);
//     const deliveries: Array<{ perMinute: number; consumer?: PlannerNode; storageGroupIds?: readonly string[]; targets?: PlannerNode["supplyTargets"] }> = [];
// // AI-REMOVED 2026-09-16:
// // Reason: 按容量合并外供，禁止默认逐设备复制无限源。
// // Trigger: 用户要求供料硬约束、紧凑布局和无人值守调参。
// // Evidence: 供料约束与施工评分.md；旧实现逐设备创建无限源。
// // Replacement: 下方按端口额定容量分配单口/多口暗管
// // Risk: 需真实 Dense 验证新供料拓扑。
// // Human Review: Required
// // Original code:
// //     // 内取暗管没有外部单线汇入约束；为独立用料口提供本地源，避免人为制造分配瓶颈。
// //     const localConduits = mode === "conduit" && !network.nodes.some(node => node.recipe !== null && node.outputs.some(output => output.itemId === flow.itemId));
// //     if (localConduits) {
// //       for (const consumer of network.nodes.filter(node => node.recipe !== null)) for (const input of consumer.inputs.filter(input => input.itemId === flow.itemId)) {
// //         for (let remaining = input.perMinute; remaining > 1e-6; remaining -= transportCapacity(kind)) {
// //           deliveries.push({ perMinute: Math.min(transportCapacity(kind), remaining), consumer, storageGroupIds: input.storageGroupIds });
// //         }
// //       }
// //     } else {
// //       for (let remaining = flow.perMinute; remaining > 1e-6; remaining -= transportCapacity(kind)) deliveries.push({ perMinute: Math.min(transportCapacity(kind), remaining) });
// //     }
//     const facilityCapacity = mode === "conduit" ? transportCapacity(kind) * 2 : transportCapacity(kind);
//     const demands = mode === "conduit"
//       && !network.nodes.some(node => node.recipe !== null && node.outputs.some(output => output.itemId === flow.itemId))
//       ? network.nodes.flatMap(node => node.inputs.filter(input => input.itemId === flow.itemId).map(input => ({ node, input,
//         operating: input.storageGroupIds !== undefined && node.definition.recipeChannels.some(channel => channel.type === "consumption-channel"
//           && channel.ingredientStorageGroupIds.some(id => input.storageGroupIds!.includes(id))) }))) : [];
//     const pools = demands.length ? (separateOperatingSupply ? [false, true].map(operating => demands.filter(demand => demand.operating === operating)) : [demands]) : [];
//     // 共享暗管按运力分设施，不再因消费者数量多而截断主管；排液设施仍沿用 fluidGroupSize。
//     // 2026-10-16：加工用料和工作消耗独立分组，允许共享加工供液与逐环境设施供气同时存在。
//     const supplyGroupSize = (pool: typeof demands) => separateOperatingSupply && pool[0]?.operating && operatingFluidGroupSize > 0
//       ? operatingFluidGroupSize : conduitTopology === "local" ? fluidGroupSize : Math.max(1, demands.length);
//     const groups = pools.length ? pools.filter(pool => pool.length).map(pool => ({
//       rate: pool.reduce((sum, demand) => sum + demand.input.perMinute, 0),
//       targets: pool.map(demand => ({ entityId: demand.node.entity.id, storageGroupIds: demand.input.storageGroupIds })),
//       maximum: supplyGroupSize(pool),
//     })).flatMap(group => group.targets.length <= group.maximum ? [group] : clusterTerminalDemands(
//       demands.filter(demand => group.targets.some(target => target.entityId === demand.node.entity.id && target.storageGroupIds === demand.input.storageGroupIds))
//         .map(demand => ({ node: demand.node, perMinute: demand.input.perMinute, storageGroupIds: demand.input.storageGroupIds })), group.maximum, placement.environmentGroups))
//       : [{ rate: flow.perMinute, targets: undefined }];
//     for (const group of groups) for (let remaining = group.rate; remaining > 1e-6; remaining -= facilityCapacity) {
//       deliveries.push({ perMinute: Math.min(facilityCapacity, remaining), targets: group.targets });
//     }
//     for (const delivery of deliveries) {
//       const rate = delivery.perMinute;
//       // 2026-10-21：运力足够时，单口与备用双口都是候选；超过单口容量仍强制使用双口。
//       const definitionId = mode === "external" ? registry.queries.resolveLogisticsDefinitionId(kind, "straight")
//         : mode === "warehouse" ? "unloader_1" : rate > transportCapacity(kind) || (compact && spareSupplyPorts && conduitTopology === "local" && (delivery.targets?.length ?? 0) > 1)
//           ? "udpipe_unloader_2" : "udpipe_unloader_1";
//       const base = { ...createPlainNode(registry, definitionId, `eda-source-${network.nodes.length}`, "supply"), supplyTargets: delivery.targets };
//       const node: PlannerNode = mode === "external" ? { ...base, external: true } : delivery.consumer === undefined ? base
//         : { ...base, supplyTarget: { entityId: delivery.consumer.entity.id, storageGroupIds: delivery.storageGroupIds } };
//       node.outputs.push({ itemId: flow.itemId, perMinute: rate });
//       network.nodes.push(node);
//       if (mode === "warehouse") {
//         const group = node.definition.storageSlotGroups[0]!;
//         const slot = group.slots[0]!;
//         configureSource(node, flow.itemId, true);
//         const link = registry.queries.buildWarehouseSlotLinkForEntity({ entityId: node.entity.id, storageSlotGroupId: group.id, slotId: slot.id, itemId: flow.itemId });
//         network.slotLinks.push({ ...link, id: `eda-warehouse-${network.slotLinks.length}` });
//         network.initialSlots.push({ entityId: node.entity.id, storageGroupId: group.id, slotId: slot.id, itemType: flow.itemId, count: slot.capacity, ignoreStock: true });
// // AI-REMOVED 2026-10-05:
// // Reason: 存取线改为盒外边界，统一仓库口与外接入口布局。
// // Trigger: 用户确认外部存取线、最多连续面数及外接传送带互斥规则。
// // Evidence: 旧实现固定设施撑大包围盒并进入面积与导出。
// // Replacement: boundary.ts::PlannerBoundary
// // Risk: 旧搜索种子失效，按算法版本重置。
// // Human Review: Required
// // Original code:
// //         dockNodes.push(node);
//
//       } else if (mode !== "external") {
//         // AI-REMOVED 2026-10-03:
//         // Reason: 暗管外供必须通过仓库物品链接无限取货，不能预填本地无限库存。
//         // Trigger: 用户要求生成蓝图对应“仓库物品链接 → 无限”的设置方式。
//         // Evidence: configureSource 仅写本地槽位；Registry 和 Inspector 使用 share-all 仓库链接及 ignoreStock。
//         // Replacement: 下方 buildWarehouseSlotLinkForEntity 与槽位 ignoreStock。
//         // Risk: Low；既有任务结果不自动重写。Human Review: Required
//         // Original code:
//         // configureSource(node, flow.itemId, true);
//         const group = node.definition.storageSlotGroups[0]!;
//         const slot = group.slots[0]!;
//         const link = registry.queries.buildWarehouseSlotLinkForEntity({ entityId: node.entity.id,
//           storageSlotGroupId: group.id, slotId: slot.id, itemId: flow.itemId });
//         network.slotLinks.push({ ...link, id: `eda-warehouse-${network.slotLinks.length}` });
//         node.entity.config["storageSlotGroups[0].slots[0].ignoreStock"] = true;
//         const peers = delivery.targets?.map(target => network.nodes.find(peer => peer.entity.id === target.entityId)!) ?? [];
//         placement.placeAnywhere(node, 0, delivery.consumer?.entity.position ?? terminalGroupCenter(peers));
//       }
//     }
//   }
//   let stashPackingChoice = stashPackingVariant;
//   for (const [itemId, rate] of outputs) {
//     if (rate <= 1e-6) continue;
//     const target = network.request.plan.targets.some((flow) => flow.itemId === itemId);
//     const kind = itemLogisticsKind(registry, itemId);
//     const destroy = !target && itemRules.byproducts(itemId) === "destroy"
//       ? registry.recipeDefinitions.find((recipe) => {
//         const device = registry.queries.findEntityDefinition(recipe.machineId);
//         // 配方存在不代表能够施工；计算器中的虚拟倾倒动作没有实际设备通道，必须回退到输出。
//         // AI-REMOVED 2026-10-21:
//         // Reason: 将纯处置条件提取为共享判定；这里继续负责物品匹配及可施工性。
//         // Trigger: EDA 输出选项被规划中的纯处置配方覆盖。
//         // Evidence: Windows probe124，旧入口未区分生产性加工与副产物处置。
//         // Replacement: shared/planner-item-policy.ts::plannerDisposalItem。
//         // Risk: Low；条件语义不变。Human Review: Required。
//         // Original code:
//         // return recipe.outputs.length === 0 && recipe.inputs.length === 1
//         //   && recipe.inputs[0]!.itemId === itemId && recipe.environmentOutput === undefined && recipe.powerOutput === undefined
//         //   && !recipe.tags.includes(CONSUMPTION_RECIPE_TAG) && !recipe.machineId.startsWith("cheat_")
//         return plannerDisposalItem(recipe) === itemId && !recipe.machineId.startsWith("cheat_")
//           && device !== null && !device.tags.includes("不可摆放")
//           && device.recipeChannels.some(channel => channel.type !== "consumption-channel")
//           && !device.placementBehaviors.some(behavior => behavior.type === "snap-to-outer-ring-edge")
//           && isRecipeAvailableByActivity(recipe, network.request.plan.activeActivityIds);
//       }) : undefined;
//     if (destroy !== undefined) {
//       const cycles = rate / destroy.inputs[0]!.amount;
//       const count = Math.ceil(cycles * destroy.durationSeconds / 60 - 1e-6);
//       for (let index = 0; index < count; index++) {
//         const node = createRecipeNode(registry, destroy, `eda-destroy-${network.nodes.length}`, cycles / count, "byproduct");
//         network.nodes.push(node); placement.placeAnywhere(node);
//       }
//       continue;
//     }
//     const definitionId = kind === LOGISTICS_KIND.pipe ? "udpipe_loader_1"
//       : itemRules.output(itemId) === "warehouse" ? "loader_1" : "storager_1";
//     const deliveries: Array<{ perMinute: number; producer?: PlannerNode; storageGroupIds?: readonly string[]; targets?: PlannerNode["outputSources"] }> = [];
// // AI-REMOVED 2026-09-16:
// // Reason: 合并流体产物，避免每台设备单独配置暗管入口。
// // Trigger: 用户要求供料硬约束、紧凑布局和无人值守调参。
// // Evidence: 供料约束与施工评分.md；旧实现逐设备创建无限源。
// // Replacement: 下方按容量统一输出
// // Risk: 需真实 Dense 验证新供料拓扑。
// // Human Review: Required
// // Original code:
// //     const localConduits = kind === LOGISTICS_KIND.pipe && !network.nodes.some(node => node.recipe !== null && node.inputs.some(input => input.itemId === itemId));
// //     if (localConduits) {
// //       for (const producer of network.nodes.filter(node => node.recipe !== null)) for (const output of producer.outputs.filter(output => output.itemId === itemId)) {
// //         for (let remaining = output.perMinute; remaining > 1e-6; remaining -= transportCapacity(kind)) {
// //           deliveries.push({ perMinute: Math.min(transportCapacity(kind), remaining), producer, storageGroupIds: output.storageGroupIds });
// //         }
// //       }
// //     } else for (let remaining = rate; remaining > 1e-6; remaining -= transportCapacity(kind)) deliveries.push({ perMinute: Math.min(transportCapacity(kind), remaining) });
//     const outputCapacity = kind === LOGISTICS_KIND.pipe ? transportCapacity(kind) * 2 : transportCapacity(kind);
//     const outputGroups = kind === LOGISTICS_KIND.pipe && !network.nodes.some(node => node.inputs.some(input => input.itemId === itemId))
//       ? clusterTerminalDemands(network.nodes.flatMap(node => node.outputs.filter(output => output.itemId === itemId)
//         .map(output => ({ node, perMinute: output.perMinute, storageGroupIds: output.storageGroupIds }))), fluidGroupSize, placement.environmentGroups)
//       : [{ rate, targets: undefined }];
//     if (definitionId === "storager_1") {
//       const template = createPlainNode(registry, definitionId, "eda-output-capacity", "product");
//       const lanes = getPlannerPorts(registry, template.entity, template.definition, "input", itemId).length;
//       if (!lanes) throw new PlannerCandidateError(`储存箱没有可接收物品的端口：${itemId}`);
//       const requiredLanes = Math.max(1, Math.ceil(rate / outputCapacity - 1e-6));
//       const minimum = Math.ceil(requiredLanes / lanes);
//       const alternatives = requiredLanes - minimum + 1;
//       const count = minimum + (stashPackingChoice instanceof PlannerRandom ? stashPackingChoice.integer(alternatives) : stashPackingChoice % alternatives);
//       if (typeof stashPackingChoice === "number") stashPackingChoice = Math.floor(stashPackingChoice / alternatives);
//       // 2026-10-16：没有内部回流的最终产物按生产区域收货，避免所有箱子从角落抢占同一批远端生产者。
//       const fragments = network.nodes.some(node => node.inputs.some(input => input.itemId === itemId)) ? []
//         : network.nodes.flatMap(node => node.outputs.filter(output => output.itemId === itemId).flatMap(output =>
//           Array.from({ length: Math.ceil(output.perMinute / outputCapacity - 1e-6) }, (_, index) => ({ node,
//             perMinute: Math.min(outputCapacity, output.perMinute - index * outputCapacity), storageGroupIds: output.storageGroupIds }))));
//       const clusters = fragments.length >= count
//         ? clusterTerminalDemands(fragments, Math.ceil(fragments.length / count), placement.environmentGroups, count) : [];
//       const localOutputs = clusters.length === count && clusters.every(group => group.rate <= lanes * outputCapacity + 1e-6)
//         && Math.abs(clusters.reduce((sum, group) => sum + group.rate, 0) - rate) < 1e-6 ? clusters : undefined;
//       let remaining = rate;
//       for (let index = 0; index < count; index++) {
//         const portCount = Math.max(1, Math.ceil(Math.ceil(remaining / outputCapacity - 1e-6) / (count - index)));
//         const perMinute = localOutputs?.[index]?.rate ?? Math.min(remaining, portCount * outputCapacity);
//         deliveries.push({ perMinute, targets: localOutputs?.[index]?.targets });
//         remaining -= perMinute;
//       }
//     } else {
//       for (const group of outputGroups) for (let remaining = group.rate; remaining > 1e-6; remaining -= outputCapacity) {
//         deliveries.push({ perMinute: Math.min(outputCapacity, remaining), targets: group.targets });
//       }
//     }
//     for (const delivery of deliveries) {
//       const base = { ...createPlainNode(registry, definitionId === "udpipe_loader_1" && delivery.perMinute > transportCapacity(kind) ? "udpipe_loader_2" : definitionId, `eda-output-${network.nodes.length}`, target ? "product" : "byproduct"), outputSources: delivery.targets };
//       const node: PlannerNode = delivery.producer === undefined ? base : { ...base,
//         outputSource: { entityId: delivery.producer.entity.id, storageGroupIds: delivery.storageGroupIds } };
//       node.inputs.push({ itemId, perMinute: delivery.perMinute });
//       if (definitionId === "storager_1") {
//         // 2026-09-30：一箱一种物品，多条线按独立端口接入；未接线端口也不能混入其他物品。
//         node.definition.storageSlotGroups.forEach((group, groupIndex) => group.slots.forEach((_, slotIndex) => {
//           node.entity.config[`storageSlotGroups[${groupIndex}].slots[${slotIndex}].lock`] = itemId;
//         }));
//         // AI-REMOVED 2026-10-11:
//         // Reason: 协议储存箱通电后周期提交，无需物理排空出口。
//         // Trigger: 用户要求允许中心放置且全部出口堵死。
//         // Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
//         // Replacement:         node.entity.config.channelRecipes = structuredClone(node.definition.placementDefaults?.config?.channelRecipes);
//         // Risk: 旧任务必须重新验收；Human Review: Required。
//         // Original code:
//         // const drains = getPlannerStashDrainPorts(registry, node);
//         node.entity.config.channelRecipes = structuredClone(node.definition.placementDefaults?.config?.channelRecipes);
//         for (const direction of ["input", "output"] as const) for (const port of getPlannerPorts(registry, node.entity, node.definition, direction)) {
//           // AI-REMOVED 2026-10-11:
//           // Reason: 协议储存箱通电后周期提交，无需物理排空出口。
//           // Trigger: 用户要求允许中心放置且全部出口堵死。
//           // Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
//           // Replacement:           restrictPort(registry, node, port, direction === "input" ? [itemId] : []);
//           // Risk: 旧任务必须重新验收；Human Review: Required。
//           // Original code:
//           // restrictPort(registry, node, port, direction === "input" || drains.some(drain => drain.groupIndex === port.groupIndex && drain.portIndex === port.portIndex) ? [itemId] : []);
//           restrictPort(registry, node, port, direction === "input" ? [itemId] : []);
//         }
//       }
//       network.nodes.push(node);
//       if (definitionId !== "loader_1") placement.placeAnywhere(node, 0, delivery.producer?.entity.position
//         ?? terminalGroupCenter(delivery.targets?.map(target => network.nodes.find(peer => peer.entity.id === target.entityId)!) ?? []));
//     }
//   }
// // AI-REMOVED 2026-10-05:
// // Reason: 存取线改为盒外边界，统一仓库口与外接入口布局。
// // Trigger: 用户确认外部存取线、最多连续面数及外接传送带互斥规则。
// // Evidence: 旧实现固定设施撑大包围盒并进入面积与导出。
// // Replacement: candidate.ts::PlannerBoundary.arrange
// // Risk: 旧搜索种子失效，按算法版本重置。
// // Human Review: Required
// // Original code:
// //   addWarehouseBus(registry, network, dockNodes);
// //   // 所有外接输入位于同一最右边界，外侧一格仅供验证夹具使用。
// //   const bounds = placement.bounds();
// //   const boundaryX = Math.max(...network.nodes.filter((node) => !node.external).map((node) => { const rect = resolveEntityGridRect({ entity: node.entity, definition: node.definition }); return rect.x + rect.width; }), bounds.x + bounds.width, placement.minimumX + placement.rowWidth +
// //     Math.max(...network.nodes.map((node) => Math.max(node.definition.footprint.width, node.definition.footprint.height)), 1)) + 8;
// //   if (externalSources.length) placement.maximumX = boundaryX + 1;
// //   for (let index = 0; index < externalSources.length; index++) {
// //     const node = externalSources[index]!;
// //     placement.place(node, { x: boundaryX, y: placement.minimumY + index * 3 }, 180);
// //   }
//
// }
//
// // AI-REMOVED 2026-10-11:
// // Reason: 协议储存箱通电后周期提交，无需物理排空出口。
// // Trigger: 用户要求允许中心放置且全部出口堵死。
// // Evidence: r_warehouse_submit 每 10 秒提交；原排空夹具错误约束布局与验收。
// // Replacement: None
// // Risk: 旧任务必须重新验收；Human Review: Required。
// // Original code:
// // /** 验收排空与布局预留共用，按接收速率开启足量独立出口，不能靠箱内库存掩盖瓶颈。 */
// // export function getPlannerStashDrainPorts(registry: RegistryContract, node: PlannerNode, obstacles?: readonly WorldEntity[]) {
// //   if (node.definition.id !== "storager_1" || (node.purpose !== "product" && node.purpose !== "byproduct")) return [];
// //   const items = new Set(node.inputs.map(flow => flow.itemId));
// //   if (items.size !== 1) throw new PlannerCandidateError("协议储存箱只能接收同一种物品。");
// //   const ports = getPlannerPorts(registry, node.entity, node.definition, "output", node.inputs[0]!.itemId)
// //     .filter(port => !obstacles || plannerPortAcceptsItem(registry, node.entity, node.definition, port, node.inputs[0]!.itemId));
// //   const count = Math.max(1, Math.ceil(node.inputs.reduce((sum, flow) => sum + flow.perMinute, 0) / transportCapacity("belt") - 1e-6));
// //   if (count > ports.length) throw new PlannerCandidateError("储存箱持续排空运力不足。");
// //   // 原图端口配置保持不变；优先从当前真实可放夹具的位置选足量端口，之后跟随设备姿态。
// //   if (obstacles) ports.sort((a, b) => plannerFixtureConflicts(registry, plannerDrainEntities(registry, a, "__probe"), obstacles).length
// //     - plannerFixtureConflicts(registry, plannerDrainEntities(registry, b, "__probe"), obstacles).length);
// //   return ports.slice(0, count);
// // }
//
//
// /** 按初始几何邻近性分组，使一个供排设施服务一个局部区域，避免所有支路集中到同一狭窄入口。 */
// function clusterTerminalDemands(demands: readonly { node: PlannerNode; perMinute: number; storageGroupIds?: readonly string[] }[], maximum: number,
//   environmentGroups?: ReadonlyMap<string, string>, targetCount?: number) {
//   const remaining = [...demands].sort((a, b) => a.node.entity.position.y - b.node.entity.position.y || a.node.entity.position.x - b.node.entity.position.x);
//   const groups: Array<{ rate: number; targets: Array<{ entityId: string; storageGroupIds?: readonly string[] }> }> = [];
//   while (remaining.length) {
//     const seed = remaining.shift()!, group = [seed];
//     const limit = targetCount === undefined ? maximum : Math.min(maximum, Math.ceil((remaining.length + 1) / (targetCount - groups.length)));
//     const environment = environmentGroups?.get(seed.node.entity.id);
//     while (group.length < limit && remaining.length) {
//       const center = terminalGroupCenter(group.map(entry => entry.node))!;
//       remaining.sort((a, b) => (environment === undefined ? 0 : Number(environmentGroups?.get(a.node.entity.id) !== environment)
//         - Number(environmentGroups?.get(b.node.entity.id) !== environment))
//         || Math.abs(a.node.entity.position.x - center.x) + Math.abs(a.node.entity.position.y - center.y)
//         - Math.abs(b.node.entity.position.x - center.x) - Math.abs(b.node.entity.position.y - center.y));
//       group.push(remaining.shift()!);
//     }
//     groups.push({ rate: group.reduce((sum, entry) => sum + entry.perMinute, 0),
//       targets: group.map(entry => ({ entityId: entry.node.entity.id, storageGroupIds: entry.storageGroupIds })) });
//   }
//   return groups;
// }
//
// function terminalGroupCenter(nodes: readonly PlannerNode[]) {
//   return nodes.length ? { x: Math.round(nodes.reduce((sum, node) => sum + node.entity.position.x, 0) / nodes.length),
//     y: Math.round(nodes.reduce((sum, node) => sum + node.entity.position.y, 0) / nodes.length) } : undefined;
// }
//
// export function configureSource(node: PlannerNode, itemId: string, infinite: boolean): void {
//   const groupIndex = node.definition.storageSlotGroups.findIndex((group) =>
//     node.definition.portStorageBindings.some((binding) => binding.storageSlotGroupId === group.id
//       && node.definition.portGroups.some((portGroup) => portGroup.id === binding.portGroupId && portGroup.direction === "output")));
//   if (groupIndex < 0) throw new PlannerCandidateError(`供给设备缺少输出库存：${node.definition.id}`);
//   const slot = node.definition.storageSlotGroups[groupIndex]!.slots[0]!;
//   const prefix = `storageSlotGroups[${groupIndex}].slots[0]`;
//   node.entity.config[`${prefix}.lock`] = itemId;
//   node.entity.config[`${prefix}.initialItemType`] = itemId;
//   node.entity.config[`${prefix}.initialCount`] = infinite ? slot.capacity : 0;
//   node.entity.config[`${prefix}.ignoreStock`] = infinite;
// }
//
// // AI-REMOVED 2026-10-05:
// // Reason: 存取线改为盒外边界，统一仓库口与外接入口布局。
// // Trigger: 用户确认外部存取线、最多连续面数及外接传送带互斥规则。
// // Evidence: 旧实现固定设施撑大包围盒并进入面积与导出。
// // Replacement: boundary.ts::PlannerBoundary
// // Risk: 旧搜索种子失效，按算法版本重置。
// // Human Review: Required
// // Original code:
// // function addWarehouseBus(registry: RegistryContract, network: PlannerNetwork, docks: readonly PlannerNode[]): void {
// //   if (!docks.length) return;
// //   const source = createPlainNode(registry, "log_hongs_bus_source", "eda-bus-source", "bus");
// //   const segment = registry.queries.findEntityDefinition("log_hongs_bus")!;
// //   const width = source.definition.footprint.width;
// //   source.entity.position = { x: 0, y: 0 };
// //   network.nodes.push(source);
// //   if (network.request.options.warehouseBus === "free") {
// //     const sides = [docks.filter((_, index) => index % 2 === 0), docks.filter((_, index) => index % 2 === 1)];
// //     sides.forEach((side, sideIndex) => {
// //       let offset = width * 2;
// //       for (const dock of side) {
// //         dock.entity.position = sideIndex === 0 ? { x: width, y: offset } : { x: offset, y: source.definition.footprint.height };
// //         const supplies = dock.purpose === "supply" || dock.purpose === "startup";
// //         dock.entity.rotation = sideIndex === 0 ? (supplies ? 270 : 90) : (supplies ? 0 : 180);
// //         offset += dock.definition.footprint.width + 1;
// //       }
// //       for (let start = width; side.length > 0 && start < offset; start += segment.footprint.height) {
// //         const node = createPlainNode(registry, segment.id, `eda-bus-${sideIndex}-${start}`, "bus");
// //         node.entity.position = sideIndex === 0 ? { x: 0, y: start } : { x: start, y: 0 };
// //         node.entity.rotation = sideIndex === 0 ? 0 : 90;
// //         network.nodes.push(node);
// //       }
// //     });
// //     return;
// //   }
// //   let y = 0;
// //   for (const dock of docks) {
// //     dock.entity.position = { x: width, y };
// //     dock.entity.rotation = dock.purpose === "supply" || dock.purpose === "startup" ? 270 : 90;
// //     y += dock.definition.footprint.width;
// //   }
// //   for (let offset = source.definition.footprint.height; offset < y; offset += segment.footprint.height) {
// //     const node = createPlainNode(registry, segment.id, `eda-bus-${offset}`, "bus");
// //     node.entity.position = { x: 0, y: offset };
// //     network.nodes.push(node);
// //   }
// // }
//

// AI-REMOVED 2026-10-29:
// Reason: UI 与生成器必须共享可施工处置能力，防止状态提示与实际输出分叉。
// Trigger: 用户确认副产物接管提示。
// Evidence: 旧判定只存在 addTerminals 内部。
// Replacement: shared/planner-item-policy.ts findPlannerDisposalRecipe。
// Risk: Low；保留原活动、通道及外环限制。Human Review: Required
// Original code:
//     const destroy = !target && itemRules.byproducts(itemId) === "destroy"
//       ? registry.recipeDefinitions.find((recipe) => {
//         const device = registry.queries.findEntityDefinition(recipe.machineId);
//         // 配方存在不代表能够施工；计算器中的虚拟倾倒动作没有实际设备通道，必须回退到输出。
//         return recipe.outputs.length === 0 && recipe.inputs.length === 1
//           && recipe.inputs[0]!.itemId === itemId && recipe.environmentOutput === undefined && recipe.powerOutput === undefined
//           && !recipe.tags.includes(CONSUMPTION_RECIPE_TAG) && !recipe.machineId.startsWith("cheat_")
//           && device !== null && !device.tags.includes("不可摆放")
//           && device.recipeChannels.some(channel => channel.type !== "consumption-channel")
//           && !device.placementBehaviors.some(behavior => behavior.type === "snap-to-outer-ring-edge")
//           && isRecipeAvailableByActivity(recipe, network.request.plan.activeActivityIds);
//       }) : undefined;

// AI-REMOVED 2026-11-17:
// Reason: 收敛到已完成全物品实测的 v13 搜索内核，撤回后续算法尝试。
// Trigger: 用户要求选择自动未劣化、人工基本有首解的稳定版本并移除其他尝试。
// Evidence: history/20261114T163844782Z-2672695.meta.json；自动 215/215，人工预算内首解 198/215。
// Replacement: 本文件上方当前分支 HEAD 基线实现及明确保留的准备校验修正。
// Risk: 后续实验的局部改善不再提供，困难人工样本仍可能无解；历史成绩不是新测试成绩。
// Human Review: Required
// Original code:
// 原文件 src/blueprint-planner/terminals.ts 第 85 行：
//   // 2026-11-16：旧引用负荷只用于拓扑模式；配方模式在正常分组后匹配建筑。
//   if (!manual?.enabled || manual.mode !== "topology") return null;
// 原文件 src/blueprint-planner/terminals.ts 第 105 行：
// }
//
// /** 将保留建筑分配到本次搜索生成的供排组，保留分组目标而不继承旧连接或负荷。 */
// function bindPlacedTerminalDeliveries(registry: RegistryContract, network: PlannerNetwork,
//   direction: "supply" | "output", itemId: string, definitions: readonly string[],
//   deliveries: Array<{ perMinute: number; targets?: PlannerNode["supplyTargets"]; reference?: BlueprintPlannerManualNode }>): void {
//   const manual = network.request.manualLayout;
//   if (!manual?.enabled || manual.mode === "topology") return;
//   const references = [...manual.placements, ...manual.boundary.assignments].map(entry => entry.referenceNode)
//     .filter(node => node.recipeId === null && definitions.includes(node.definitionId)
//       && (direction === "supply" ? node.purpose === "supply" : node.purpose === "product" || node.purpose === "byproduct")
//       && (direction === "supply" ? node.outputs : node.inputs).length === 1
//       && (direction === "supply" ? node.outputs : node.inputs)[0]!.itemId === itemId)
//     .map(reference => {
//       const node = createPlainNode(registry, reference.definitionId, reference.id, direction === "supply" ? "supply" : "product");
//       const capacity = getPlannerPorts(registry, node.entity, node.definition, direction === "supply" ? "output" : "input", itemId).length
//         * transportCapacity(itemLogisticsKind(registry, itemId));
//       return { reference, capacity, position: bindManualPosition(registry, network, node) ? node.entity.position : undefined };
//     }).sort((a, b) => a.capacity - b.capacity || a.reference.id.localeCompare(b.reference.id));
//   if (!references.length) return;
//   const pending = deliveries.map(delivery => ({ ...delivery }));
//   const assigned: typeof deliveries = [];
//   for (const [index, { reference, capacity, position }] of references.entries()) {
//     // 优先适配小容量建筑；建筑多于分组时拆分现有组，所有流量仍来自当前需求。
//     // 2026-11-16：固定源汇按当前人工坐标与需求组距离匹配；准备阶段不使用尚未确定的位姿。
//     const distance = (delivery: typeof pending[number]) => position && delivery.targets?.length
//       ? delivery.targets.reduce((sum, target) => {
//         const point = network.nodes.find(node => node.entity.id === target.entityId)!.entity.position;
//         return sum + Math.abs(position.x - point.x) + Math.abs(position.y - point.y);
//       }, 0) / delivery.targets.length : 0;
//     // AI-REMOVED 2026-11-16:
//     // Reason: 仅比较容量会把邻近需求组分给远处固定源汇。
//     // Trigger: 原失败样本供料总距离 641～759 格；空间匹配降至 333～366 格。
//     // Evidence: v26-binding-stages 与 v26-spatial-binding-stages 离线对照。
//     // Replacement: 下方容量兼容优先、距离次优的分组排序。
//     // Risk: 贪心匹配不保证全局最优；Human Review: Required。
//     // Original code:
//     // pending.sort((a, b) => Math.min(b.perMinute, capacity) - Math.min(a.perMinute, capacity));
//     pending.sort((a, b) => Number(b.perMinute <= capacity) - Number(a.perMinute <= capacity)
//       || distance(a) - distance(b) || Math.min(b.perMinute, capacity) - Math.min(a.perMinute, capacity));
//     const delivery = pending.shift();
//     if (!delivery || capacity <= 1e-6) throw new PlannerCandidateError(`保留供排建筑无法分配当前物料需求：${itemId}`);
//     const missing = Math.max(0, references.length - index - 1 - pending.length);
//     const perMinute = Math.min(capacity, delivery.perMinute / (missing + 1));
//     if (perMinute <= 1e-6) throw new PlannerCandidateError(`保留供排建筑没有有效负荷：${itemId}`);
//     assigned.push({ ...delivery, reference, perMinute });
//     const remaining = delivery.perMinute - perMinute;
//     if (remaining > 1e-6) pending.unshift({ ...delivery, perMinute: remaining });
//   }
//   deliveries.splice(0, deliveries.length, ...assigned, ...pending);
// 原文件 src/blueprint-planner/terminals.ts 第 268 行：
//     bindPlacedTerminalDeliveries(registry, network, "supply", flow.itemId,
//       mode === "conduit" ? ["udpipe_unloader_1", "udpipe_unloader_2"] : mode === "warehouse" ? ["unloader_1"] : [], deliveries);
// 原文件 src/blueprint-planner/terminals.ts 第 390 行：
//     bindPlacedTerminalDeliveries(registry, network, "output", itemId,
//       externalOutput ? [] : definitionId === "udpipe_loader_1" ? ["udpipe_loader_1", "udpipe_loader_2"] : [definitionId], deliveries);
