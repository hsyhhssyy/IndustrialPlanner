import type { RegistryContract } from "@/domain/registry/registry-contract";
import type { WorldEntity } from "@/domain/document/world-document";
import type { SimulationBlueprintScene } from "@/domain/simulation";
import { LOGISTICS_KIND } from "@/domain/shared/logistics";
import { hasDomain, ItemDomainFlag } from "@/domain/shared/item-domain-flags";
import { PlannerSupplyRules } from "@/shared/planner-supply";
import { plannerStartupClosure } from "@/shared/planner-startup";
import { resolveEntityGridRect, resolvePowerRangeGridRect, areGridRectsIntersecting, collectPoweredEntityIds } from "@/shared/geometry/power-range";
import { buildLayoutGraph } from "./layout-graph";
import { filterPort, findLogisticsDevice, getPlannerPorts } from "./geometry";
import { PlannerCandidateError, type MaterialDemand, type PlannerNetwork, type PlannerNode, type PlannerWire } from "./model";
import { createPlainNode, type PlannerPlacement } from "./placement";
import { configureSource } from "./terminals";
import { converterConsumers, converterStartupRoots, converterNetworkStartup, converterExternalItems, planConverterSupply, type ConverterSupply } from "./converter-supply";

// AI-REMOVED 2026-11-05:
// Reason: 启动供给不再只服务植物采种机，改用统一物料循环消费者。
// Trigger: 用户要求赫铜回流沿用植物循环的预置／仓库启动设置。
// Evidence: 现有 preparePlantStartups 只识别 seedcol_1，赫铜闭环没有启动库存。
// Replacement: MaterialCycleStartup。
// Risk: Low；原有植物启动供料结构保持一致。
// Human Review: Required
// Original code:
// export interface PlantStartup {
//   readonly picker: PlannerNode;
//   readonly source: PlannerNode;
//   readonly admission: PlannerNode;
//   readonly itemId: string;
// }
export interface MaterialCycleStartup {
  readonly consumer: PlannerNode;
  readonly source: PlannerNode;
  readonly admission: PlannerNode;
  readonly itemId: string;
  readonly storageGroupIds?: readonly string[];
}

/** 沿凝聚图传播上游到达时间；循环内部计入真实路程，不把无关并行线路串联累加。 */
export function converterStartupTimes(network: PlannerNetwork, wires: readonly PlannerWire[], travelSeconds: readonly number[], transitionDelay = 10): Map<string, number> {
  const graph = buildLayoutGraph(network.nodes.map(node => node.entity.id), wires.map(wire => ({ from: wire.source.entityId, to: wire.target.entityId })));
  const arrival = graph.groups.map(() => 0);
  for (const { group, index } of graph.groups.map((group, index) => ({ group, index })).sort((a, b) => a.group.rank - b.group.rank)) {
    const processing = network.nodes.filter(node => group.nodeIds.includes(node.entity.id)).reduce((sum, node) => sum + (node.recipe?.durationSeconds ?? 0), 0);
    const cycleTravel = wires.reduce((sum, wire, wireIndex) => sum + (graph.groupIndexByNodeId.get(wire.source.entityId) === index
      && graph.groupIndexByNodeId.get(wire.target.entityId) === index ? travelSeconds[wireIndex]! : 0), 0);
    arrival[index] = arrival[index]! + processing + cycleTravel;
    wires.forEach((wire, wireIndex) => {
      if (graph.groupIndexByNodeId.get(wire.source.entityId) !== index) return;
      const target = graph.groupIndexByNodeId.get(wire.target.entityId)!;
      if (target !== index) arrival[target] = Math.max(arrival[target]!, arrival[index]! + travelSeconds[wireIndex]! + transitionDelay);
    });
  }
  return new Map(network.nodes.map(node => [node.entity.id, arrival[graph.groupIndexByNodeId.get(node.entity.id)!]!]));
}

/** 启动库存有限；持续运行仍由产物回流并经过原有工作消耗限速。 */
export function prepareConverterStartups(registry: RegistryContract, network: PlannerNetwork, placement: PlannerPlacement,
  supplies: readonly ConverterSupply[] = planConverterSupply(registry, network)): void {
  const mode = network.request.options.converterStartup ?? "reject";
  const rules = new PlannerSupplyRules(registry, network.request.plan, mode);
  for (const producer of [...network.nodes]) {
    const self = producer.recipe ? rules.selfConsumption(producer.recipe) : null;
    if (!self) continue;
    // AI-REMOVED 2026-10-29:
    // Reason: 直接拒绝自循环会误拒已存在内生启动来源的设备。
    // Trigger: 用户要求必须产线自启动，允许上游生产者链式带起转换机。
    // Evidence: converter-supply 的来源分配和共享启动可达性。
    // Replacement: 下方仅对 sourceId 等于自身的启动根执行限制。
    // Risk: 真实运输时序仍需 Dense 验证。
    // Human Review: Required
    // Original code:
    // if (mode === "reject" || self.netCapacityPerMinute <= 1e-6) throw new PlannerCandidateError(`转化设备自循环无法启动：${producer.entity.id}`);
    const input = producer.inputs.find(flow => flow.itemId === self.itemId && flow.storageGroupIds?.some(id =>
      producer.definition.recipeChannels.some(channel => channel.type === "consumption-channel" && channel.ingredientStorageGroupIds.includes(id))));
    const group = producer.definition.storageSlotGroups.find(entry => input?.storageGroupIds?.includes(entry.id));
    const slot = group?.slots[0];
    if (!input || !group || !slot) throw new PlannerCandidateError("转化设备缺少可初始化的运行耗材槽。");
    const selected = supplies.filter(entry => entry.entityId === producer.entity.id && entry.itemId === self.itemId);
    const supply = selected.find(entry => entry.sourceId !== producer.entity.id) ?? selected[0];
    if (!supply && converterExternalItems(network).has(self.itemId)) continue;
    if (!supply) throw new PlannerCandidateError("转化设备缺少耗材供给关系。");
    producer.inputs.splice(producer.inputs.indexOf(input), 1, ...selected.filter(entry => entry.perMinute > 1e-6)
      .map(entry => ({ ...input, perMinute: entry.perMinute, sourceEntityIds: [entry.sourceId] })));
    if (supply.sourceId !== producer.entity.id) continue;
    // AI-CORRECTION 2026-10-29：只有仍需额外补料的启动根受策略限制，内生产物供给的转换机允许自动启动。
    if (mode === "reject" || self.netCapacityPerMinute <= 1e-6) throw new PlannerCandidateError(`转化设备自循环无法启动：${producer.entity.id}`);
    if (mode === "manual") {
      // AI-REMOVED 2026-10-05:
      // Reason: 第 0 秒补入的 5 个耗材可能在上游原料抵达前耗尽。
      // Trigger: 用户要求一次性手动启动，真实 Dense 液体/气体测试发现提前耗尽。
      // Evidence: 原料延迟到达后目标与启动产出探针均为零。
      // Replacement: scheduleConverterStartups 使用最终路由到达时间安排一次补料。
      // Risk: Low
      // Human Review: Required
      // Original code:
      // network.initialSlots.push({ entityId: producer.entity.id, storageGroupId: group.id, slotId: slot.id,
      //   itemType: self.itemId, count: slot.capacity, ignoreStock: false });
      continue;
    }
    const domain = registry.queries.resolveItemDomain(self.itemId);
    if (domain !== ItemDomainFlag.Liquid && domain !== ItemDomainFlag.Gas) throw new PlannerCandidateError("转化设备启动耗材必须是液体或气体。");
    let sequence = network.nodes.length;
    while (network.nodes.some(node => node.entity.id === `eda-converter-startup-${sequence}`)) sequence++;
    const tank = createPlainNode(registry, domain === ItemDomainFlag.Gas ? "gas_storager_1" : "liquid_storager_1",
      `eda-converter-startup-${sequence}`, "startup");
    const storage = tank.definition.storageSlotGroups[0]!;
    tank.inputs.push({ itemId: self.itemId, perMinute: input.perMinute, storageGroupIds: [storage.id], sourceEntityIds: [producer.entity.id] });
    tank.outputs.push({ itemId: self.itemId, perMinute: input.perMinute, storageGroupIds: [storage.id] });
    placement.claimManualNode(tank);
    const selectedInput = producer.inputs.findIndex(flow => flow.itemId === input.itemId && flow.storageGroupIds === input.storageGroupIds);
    producer.inputs[selectedInput] = { ...producer.inputs[selectedInput]!, sourceEntityIds: [tank.entity.id] };
    // 罐体只供给该设备的耗材口，由该设备的真实产出补回，不充当额外的稳态来源。
    Object.assign(tank, { supplyTarget: { entityId: producer.entity.id, storageGroupIds: input.storageGroupIds },
      outputSource: { entityId: producer.entity.id, storageGroupIds: producer.outputs.find(flow => flow.itemId === self.itemId)!.storageGroupIds } });
    tank.entity.config["storageSlotGroups[0].slots[0].initialItemType"] = self.itemId;
    tank.entity.config["storageSlotGroups[0].slots[0].lock"] = self.itemId;
    tank.entity.config["storageSlotGroups[0].slots[0].ignoreStock"] = false;
    placement.placeAnywhere(tank, 0, producer.entity.position);
    network.nodes.push(tank);
  }
}

/** 严格策略以交付线路证明全部转换机可达，禁止库存配置冒充产线自动启动。 */
// AI-CORRECTION 2026-12-03：人工配置只控制转换机，普通反应池通道仍需在真实启动边界内可达。
// Original code: export function assertConverterAutomaticStartup(registry: RegistryContract, network: PlannerNetwork, wires: readonly PlannerWire[]): void {
export function assertConverterAutomaticStartup(registry: RegistryContract, network: PlannerNetwork, wires: readonly PlannerWire[],
  scheduledSlots: NonNullable<SimulationBlueprintScene["scheduledSlots"]> = []): void {
  const mode = network.request.options.converterStartup ?? "reject";
  // Original code: if (mode === "manual") return;
  const hasPooledProduction = network.nodes.some(node => node.reactorChannels);
  if (mode === "manual" && !hasPooledProduction) return;
  const converters = network.nodes.filter(node => node.recipe && node.definition.recipeChannels.some(channel => channel.type === "consumption-channel"));
  // AI-CORRECTION 2026-12-03：反应池的净流不暴露池内回流，必须另核对真实生产通道能否启动。
  // Original code: if (!converters.length) return;
  if (!converters.length && !hasPooledProduction) return;
  // Original code: const natural = converterNetworkStartup(registry, network, wires);
  const natural = converterNetworkStartup(registry, network, wires, scheduledSlots.map(entry => entry.patch));
  if (natural.blockedReactorChannels.length) throw new PlannerCandidateError(
    `共池生产通道无法从实际原料或已有库存启动：${natural.blockedReactorChannels.join("、")}`);
  if (!converters.length) return;
  if (converters.some(node => !natural.started.has(node.entity.id))) throw new PlannerCandidateError(mode === "tank"
    ? "携罐拓扑缺少能实际供给转换机的有限启动库存。" : "当前拓扑无法从正常原料输入自动启动全部转换机。");
  if (mode === "tank") return;
  const items = new Set(converters.flatMap(node => node.inputs.filter(flow => flow.storageGroupIds?.some(group =>
    node.definition.recipeChannels.some(channel => channel.type === "consumption-channel" && channel.ingredientStorageGroupIds.includes(group))))
    .map(flow => flow.itemId)));
  // 已声明的正常输入可以在边界设施持有库存；它与转换机、回流节点里的额外启动料不同。
  const external = converterExternalItems(network);
  const boundaries = new Map(network.nodes.filter(node => node.purpose === "supply" || node.external)
    .map(node => [node.entity.id, new Set(node.outputs.filter(flow => external.has(flow.itemId)).map(flow => flow.itemId))]));
  if (network.initialSlots.some(slot => slot.itemType !== null && items.has(slot.itemType)
    && !boundaries.get(slot.entityId)?.has(slot.itemType) && (slot.count > 0 || slot.ignoreStock))) {
    throw new PlannerCandidateError("产线自动启动不允许额外转换机启动库存。");
  }
  for (const node of network.nodes) node.definition.storageSlotGroups.forEach((group, groupIndex) => group.slots.forEach((slot, slotIndex) => {
    const prefix = `storageSlotGroups[${groupIndex}].slots[${slotIndex}]`;
    const item = node.entity.config[`${prefix}.initialItemType`];
    if (typeof item === "string" && items.has(item) && !boundaries.get(node.entity.id)?.has(item) && (Number(node.entity.config[`${prefix}.initialCount`] ?? 0) > 0
      || node.entity.config[`${prefix}.ignoreStock`] === true)) throw new PlannerCandidateError("产线自动启动不允许预置转换机启动物料。");
  }));
}

/** 手动启动仅进入独立验证场景；原料到达后补满一次耗材槽。 */
export function scheduleConverterStartups(
  registry: RegistryContract, network: PlannerNetwork, startupSeconds: (entityId: string) => number,
  wires?: readonly PlannerWire[],
): NonNullable<SimulationBlueprintScene["scheduledSlots"]> {
  if (network.request.options.converterStartup !== "manual") return [];
  const rules = new PlannerSupplyRules(registry, network.request.plan, "manual");
  const roots = converterStartupRoots(registry, network, wires);
  return network.nodes.flatMap(producer => {
    const self = producer.recipe ? rules.selfConsumption(producer.recipe) : null;
    if (!self || !roots.has(producer.entity.id)) return [];
    const groupIds = producer.definition.recipeChannels.filter(channel => channel.type === "consumption-channel")
      .flatMap(channel => channel.ingredientStorageGroupIds);
    return producer.definition.storageSlotGroups.filter(group => groupIds.includes(group.id)).flatMap(group => group.slots.map(slot => ({
      simulationSeconds: startupSeconds(producer.entity.id),
      patch: { entityId: producer.entity.id, storageGroupId: group.id, slotId: slot.id,
        itemType: self.itemId, count: slot.capacity, ignoreStock: false },
    })));
  });
}

/** 使用最终路由的启动等待时间估算罐体库存，拒绝超容量候选，不预填整罐掩盖缺料。 */
export function configureConverterStartupInventory(network: PlannerNetwork, startupSeconds: (entityId: string) => number): void {
  for (const tank of network.nodes.filter(node => node.purpose === "startup" && node.supplyTarget
    && ["liquid_storager_1", "gas_storager_1"].includes(node.definition.id))) {
    const target = network.nodes.find(node => node.entity.id === tank.supplyTarget!.entityId)!;
    const group = target.definition.storageSlotGroups.find(entry => tank.supplyTarget!.storageGroupIds?.includes(entry.id))!;
    const count = group.slots.reduce((sum, slot) => sum + slot.capacity, 0)
      + Math.ceil(tank.outputs[0]!.perMinute * (startupSeconds(target.entity.id) + 10) / 60);
    if (count > tank.definition.storageSlotGroups[0]!.slots[0]!.capacity) throw new PlannerCandidateError("转化设备回流过长，启动罐容量不足。");
    tank.entity.config["storageSlotGroups[0].slots[0].initialCount"] = count;
  }
}

// AI-REMOVED 2026-11-05:
// Reason: 将植物专用启动准备和接线统一为普通物料循环启动。
// Trigger: 用户要求赫铜闭环沿用预置／仓库启动设置。
// Evidence: 原函数只识别 seedcol_1，无法初始化赫铜原料槽。
// Replacement: materialCycleStartupInputs、prepareMaterialCycleStartups、connectMaterialCycleStartups。
// Risk: 新增固体闭环识别，运行耗材仍由原策略负责；需验证植物回归及有限供料。
// Human Review: Required
// Original code:
// export function preparePlantStartups(registry: RegistryContract, network: PlannerNetwork, placement: PlannerPlacement): PlantStartup[] {
//   const producers = new Map<string, string[]>();
//   for (const node of network.nodes) {
//     for (const output of node.outputs) producers.set(output.itemId, [...(producers.get(output.itemId) ?? []), node.entity.id]);
//   }
//   const graph = buildLayoutGraph(network.nodes.map((node) => node.entity.id), network.nodes.flatMap((node) =>
//     node.inputs.flatMap((input) => (producers.get(input.itemId) ?? []).map((from) => ({ from, to: node.entity.id })))));
//   const startups: PlantStartup[] = [];
//   for (const picker of [...network.nodes]) {
//     if (picker.definition.id !== "seedcol_1" || picker.recipe === null) continue;
//     const group = graph.groups[graph.groupIndexByNodeId.get(picker.entity.id)!];
//     if (!group?.cyclic || !group.nodeIds.some((id) => network.nodes.some((node) => node.entity.id === id
//       && (node.definition.id === "planter_1" || node.definition.id === "planter_1_liquid")))) continue;
//     const input = picker.inputs[0]!;
//     const groupIndex = picker.definition.storageSlotGroups.findIndex((entry) => input.storageGroupIds?.includes(entry.id));
//     if (groupIndex < 0) throw new PlannerCandidateError("植物循环缺少可初始化的采种机输入槽。");
//     if (network.request.options.plantStartup === "preload") {
//       const prefix = `storageSlotGroups[${groupIndex}].slots[0]`;
//       picker.entity.config[`${prefix}.initialItemType`] = input.itemId;
//       picker.entity.config[`${prefix}.initialCount`] = 50;
//       picker.entity.config[`${prefix}.lock`] = input.itemId;
//       continue;
//     }
//     const source = createPlainNode(registry, "unloader_1", `eda-startup-source-${network.nodes.length}`, "startup");
//     configureSource(source, input.itemId, true);
//     network.nodes.push(source);
//     const storage = source.definition.storageSlotGroups[0]!, slot = storage.slots[0]!;
//     const link = registry.queries.buildWarehouseSlotLinkForEntity({ entityId: source.entity.id, storageSlotGroupId: storage.id, slotId: slot.id, itemId: input.itemId });
//     network.slotLinks.push({ ...link, id: `eda-warehouse-${network.slotLinks.length}` });
//     network.initialSlots.push({ entityId: source.entity.id, storageGroupId: storage.id, slotId: slot.id, itemType: input.itemId, count: slot.capacity, ignoreStock: true });
//     const definition = findLogisticsDevice(registry, LOGISTICS_KIND.belt, "admission");
//     const admission = createPlainNode(registry, definition.id, `eda-startup-admission-${network.nodes.length}`, "startup");
//     placement.placeAnywhere(admission, 0, picker.entity.position);
//     network.nodes.push(admission);
//     const inlet = getPlannerPorts(registry, admission.entity, definition, "input", input.itemId)[0]!;
//     admission.entity.config[`portGroups[${inlet.groupIndex}].ports[${inlet.portIndex}].admissionRule`] = {
//       itemId: input.itemId, limit: 29, perMinuteLimit: null,
//     };
//     startups.push({ picker, source, admission, itemId: input.itemId });
//   }
//   return startups;
// }
//
// export function connectPlantStartups(registry: RegistryContract, startups: readonly PlantStartup[], wires: PlannerWire[]): void {
//   for (const { picker, source, admission, itemId } of startups) {
//     const target = getPlannerPorts(registry, picker.entity, picker.definition, "input", itemId).find((port) =>
//       !wires.some((wire) => wire.target.entityId === port.entityId && wire.target.groupIndex === port.groupIndex && wire.target.portIndex === port.portIndex));
//     if (target === undefined) throw new PlannerCandidateError("植物循环没有可用于启动供给的采种机输入端口。");
//     filterPort(picker.entity, target, itemId);
//     const inlet = getPlannerPorts(registry, admission.entity, admission.definition, "input", itemId)[0]!;
//     const outlet = getPlannerPorts(registry, admission.entity, admission.definition, "output", itemId)[0]!;
//     const sourcePort = getPlannerPorts(registry, source.entity, source.definition, "output", itemId)[0]!;
//     wires.push({ source: sourcePort, target: inlet, itemIds: [itemId], perMinute: 30 });
//     wires.push({ source: outlet, target, itemIds: [itemId], perMinute: 30 });
//   }
// }

/** 仅为普通加工原料的闭环选启动料，运行耗材仍由独立的转换机策略处理。 */
export function materialCycleStartupInputs(registry: RegistryContract, network: PlannerNetwork): { consumer: PlannerNode; input: MaterialDemand }[] {
  const nodes = network.nodes.filter(node => node.recipe !== null);
  const inputs = new Map(nodes.map(node => {
    const groups = node.definition.recipeChannels.filter(channel => channel.type !== "consumption-channel")
      .flatMap(channel => channel.ingredientStorageGroupIds);
    return [node.entity.id, node.inputs.filter(input => input.perMinute > 1e-6
      && input.storageGroupIds?.some(group => groups.includes(group)))];
  }));
  const producers = new Map<string, PlannerNode[]>();
  for (const node of nodes) for (const output of node.outputs.filter(flow => flow.perMinute > 1e-6)) {
    producers.set(output.itemId, [...(producers.get(output.itemId) ?? []), node]);
  }
  const sources = (input: MaterialDemand) => (producers.get(input.itemId) ?? [])
    .filter(node => !input.sourceEntityIds || input.sourceEntityIds.includes(node.entity.id));
  const graph = buildLayoutGraph(nodes.map(node => node.entity.id), nodes.flatMap(node => inputs.get(node.entity.id)!
    .flatMap(input => sources(input).map(source => ({ from: source.entity.id, to: node.entity.id })))));
  const token = (id: string, item: string) => JSON.stringify([id, item]);
  const external = converterExternalItems(network);
  const available = new Set([...external].map(item => token("boundary", item)));
  const operations = nodes.map(node => ({ id: node.entity.id,
    requirements: inputs.get(node.entity.id)!.map(input => [token(node.entity.id, input.itemId),
      ...sources(input).map(source => token(source.entity.id, input.itemId)),
      ...!input.sourceEntityIds && external.has(input.itemId) ? [token("boundary", input.itemId)] : []]),
    outputs: node.outputs.map(output => token(node.entity.id, output.itemId)),
  }));
  const startups: { consumer: PlannerNode; input: MaterialDemand }[] = [];
  // 植物沿用采种机启动，保持原有种植循环的交付方式。
  // AI-CORRECTION 2026-11-22: 仓库继续向采种机送启动料；预装由 preparePlantPreload 对每台植物设备单独处理。
  for (const consumer of nodes.filter(node => node.definition.id === "seedcol_1")) {
    const group = graph.groups[graph.groupIndexByNodeId.get(consumer.entity.id)!];
    if (!group?.cyclic || !nodes.some(node => group.nodeIds.includes(node.entity.id)
      && ["planter_1", "planter_1_liquid"].includes(node.definition.id))) continue;
    const input = inputs.get(consumer.entity.id)![0];
    if (!input) throw new PlannerCandidateError("植物循环缺少可初始化的采种机输入槽。");
    startups.push({ consumer, input });
    available.add(token(consumer.entity.id, input.itemId));
  }
  let closure = plannerStartupClosure(operations, available);
  for (const group of graph.groups.filter(group => group.cyclic)) {
    for (const consumer of nodes.filter(node => group.nodeIds.includes(node.entity.id))) {
      if (closure.started.has(consumer.entity.id)) continue;
      for (const input of inputs.get(consumer.entity.id)!) {
        if (registry.queries.resolveItemDomain(input.itemId) !== ItemDomainFlag.Solid
          || !sources(input).some(source => group.nodeIds.includes(source.entity.id))
          || operations.find(operation => operation.id === consumer.entity.id)!.requirements
            .some(requirement => requirement.includes(token(consumer.entity.id, input.itemId))
              && requirement.some(key => closure.available.has(key)))) continue;
        startups.push({ consumer, input });
        available.add(token(consumer.entity.id, input.itemId));
        closure = plannerStartupClosure(operations, available);
        if (closure.started.has(consumer.entity.id)) break;
      }
    }
  }
  return startups;
}

export function isPlantStartupDevice(node: PlannerNode): boolean {
  return node.recipe !== null && ["seedcol_1", "planter_1", "planter_1_liquid"].includes(node.definition.id);
}

/** 植物设备以配方的固体原料满槽开局，库存持久化在设备配置中。 */
export function preparePlantPreload(registry: RegistryContract, network: PlannerNetwork): void {
  if (network.request.options.plantStartup !== "preload" || network.request.blueprintSource) return;
  for (const node of network.nodes.filter(isPlantStartupDevice)) {
    const ingredient = node.recipe!.inputs.find(input => registry.queries.resolveItemDomain(input.itemId) === ItemDomainFlag.Solid);
    const storageGroupIds = node.definition.recipeChannels.filter(channel => channel.type !== "consumption-channel")
      .flatMap(channel => channel.ingredientStorageGroupIds);
    const groupIndex = node.definition.storageSlotGroups.findIndex(group => storageGroupIds.includes(group.id)
      && hasDomain(group.kind, ItemDomainFlag.Solid));
    const group = node.definition.storageSlotGroups[groupIndex];
    const slotIndex = group?.slots.findIndex(slot => hasDomain(slot.itemFilterType ?? group.kind, ItemDomainFlag.Solid)) ?? -1;
    const slot = group?.slots[slotIndex];
    if (!ingredient || !slot) throw new PlannerCandidateError("植物设备缺少可预置配方原料的固体输入槽。");
    const prefix = `storageSlotGroups[${groupIndex}].slots[${slotIndex}]`;
    node.entity.config[`${prefix}.initialItemType`] = ingredient.itemId;
    node.entity.config[`${prefix}.initialCount`] = slot.capacity;
    node.entity.config[`${prefix}.lock`] = ingredient.itemId;
    node.entity.config[`${prefix}.ignoreStock`] = false;
  }
}

export function prepareMaterialCycleStartups(registry: RegistryContract, network: PlannerNetwork, placement: PlannerPlacement): MaterialCycleStartup[] {
  const startups: MaterialCycleStartup[] = [];
  preparePlantPreload(registry, network);
  for (const { consumer, input } of materialCycleStartupInputs(registry, network)) {
    if (network.request.options.plantStartup === "preload" && isPlantStartupDevice(consumer)) continue;
    const groupIndex = consumer.definition.storageSlotGroups.findIndex(entry => input.storageGroupIds?.includes(entry.id));
    const slot = consumer.definition.storageSlotGroups[groupIndex]?.slots[0];
    if (!slot) throw new PlannerCandidateError("物料循环缺少可初始化的原料输入槽。");
    if (network.request.options.plantStartup === "preload") {
      const prefix = `storageSlotGroups[${groupIndex}].slots[0]`;
      consumer.entity.config[`${prefix}.initialItemType`] = input.itemId;
      consumer.entity.config[`${prefix}.initialCount`] = Math.min(50, slot.capacity);
      consumer.entity.config[`${prefix}.lock`] = input.itemId;
      consumer.entity.config[`${prefix}.ignoreStock`] = false;
      continue;
    }
    const source = createPlainNode(registry, "unloader_1", `eda-startup-source-${network.nodes.length}`, "startup");
    configureSource(source, input.itemId, true);
    placement.claimManualNode(source);
    network.nodes.push(source);
    const storage = source.definition.storageSlotGroups[0]!, sourceSlot = storage.slots[0]!;
    const link = registry.queries.buildWarehouseSlotLinkForEntity({ entityId: source.entity.id, storageSlotGroupId: storage.id, slotId: sourceSlot.id, itemId: input.itemId });
    network.slotLinks.push({ ...link, id: `eda-warehouse-${network.slotLinks.length}` });
    network.initialSlots.push({ entityId: source.entity.id, storageGroupId: storage.id, slotId: sourceSlot.id, itemType: input.itemId, count: sourceSlot.capacity, ignoreStock: true });
    const definition = findLogisticsDevice(registry, LOGISTICS_KIND.belt, "admission");
    const admission = createPlainNode(registry, definition.id, `eda-startup-admission-${network.nodes.length}`, "startup");
    placement.placeAnywhere(admission, 0, consumer.entity.position);
    network.nodes.push(admission);
    const inlet = getPlannerPorts(registry, admission.entity, definition, "input", input.itemId)[0]!;
    admission.entity.config[`portGroups[${inlet.groupIndex}].ports[${inlet.portIndex}].admissionRule`] = {
      itemId: input.itemId, limit: 29, perMinuteLimit: null,
    };
    startups.push({ consumer, source, admission, itemId: input.itemId, storageGroupIds: input.storageGroupIds });
  }
  return startups;
}

export function connectMaterialCycleStartups(registry: RegistryContract, startups: readonly MaterialCycleStartup[], wires: PlannerWire[]): void {
  for (const { consumer, source, admission, itemId, storageGroupIds } of startups) {
    const target = getPlannerPorts(registry, consumer.entity, consumer.definition, "input", itemId, storageGroupIds).find(port =>
      !wires.some(wire => wire.target.entityId === port.entityId && wire.target.groupIndex === port.groupIndex && wire.target.portIndex === port.portIndex));
    if (target === undefined) throw new PlannerCandidateError("物料循环没有可用于启动供给的原料输入端口。");
    filterPort(consumer.entity, target, itemId);
    const inlet = getPlannerPorts(registry, admission.entity, admission.definition, "input", itemId)[0]!;
    const outlet = getPlannerPorts(registry, admission.entity, admission.definition, "output", itemId)[0]!;
    const sourcePort = getPlannerPorts(registry, source.entity, source.definition, "output", itemId)[0]!;
    wires.push({ source: sourcePort, target: inlet, itemIds: [itemId], perMinute: 30 });
    wires.push({ source: outlet, target, itemIds: [itemId], perMinute: 30 });
  }
}

// AI-REMOVED 2026-09-16:
// Reason: 初排供电桩数量不能成为后续设备布局的固定约束。
// Trigger: 赤铜矿紧凑规划出现全部几何合格但两个设备始终缺少覆盖。
// Evidence: 运行 1789569174504-774676 的 remainingConflicts.power 为 2。
// Replacement: 下方按候选布局完成供电覆盖的 placePower。
// Risk: 新增桩位必须避开所有已选物流端口与验证夹具。
// Human Review: Required
// Original code:
// export async function placePower(registry: RegistryContract, network: PlannerNetwork, placement: PlannerPlacement, checkBudget: () => void = () => {}): Promise<void> {
//   const pending = network.nodes.filter((node) => node.definition.requiresPower);
//   while (pending.length > 0) {
//     checkBudget();
//     await new Promise<void>((resolve) => setTimeout(resolve, 0));
//     const powered = collectPoweredEntityIds(network.nodes.filter((node) => placement.placed.includes(node)).map((node) => node.entity), registry.entityDefinitions);
//     for (let index = pending.length - 1; index >= 0; index--) if (powered.has(pending[index]!.entity.id)) pending.splice(index, 1);
//     if (!pending.length) return;
//     const node = createPlainNode(registry, "power_diffuser_1", `eda-power-${network.nodes.length}`, "power");
//     const target = pending[0]!;
//     const targetRect = resolveEntityGridRect({ entity: target.entity, definition: target.definition });
//     const range = node.definition.powerRange!;
//     let best: { x: number; y: number; coverage: number } | null = null;
//     for (let y = Math.max(placement.minimumY, targetRect.y - range); y <= targetRect.y + targetRect.height + range; y++) {
//       for (let x = Math.max(placement.minimumX, targetRect.x - range); x <= targetRect.x + targetRect.width + range; x++) {
//         if (!placement.canPlace(node, { x, y }, 0)) continue;
//         const power = resolvePowerRangeGridRect({ entity: { ...node.entity, position: { x, y } }, definition: node.definition })!;
//         if (!areGridRectsIntersecting(power, targetRect)) continue;
//         const coverage = pending.filter((entry) => areGridRectsIntersecting(power, resolveEntityGridRect({ entity: entry.entity, definition: entry.definition }))).length;
//         if (best === null || coverage > best.coverage) best = { x, y, coverage };
//       }
//     }
//     if (best === null) throw new PlannerCandidateError(`找不到供电桩位置：${target.definition.id}`);
//     placement.place(node, { x: best.x, y: best.y });
//     network.nodes.push(node);
//   }
// }

/** 供电属于布局的派生设施；按最终设备位置补齐，并计入完整交付范围。 */
export async function placePower(registry: RegistryContract, network: PlannerNetwork, wires: readonly PlannerWire[],
  fixtures: readonly WorldEntity[], outline: { width: number; height: number }, checkBudget: () => void): Promise<PlannerNode[] | null> {
  const definition = registry.queries.findEntityDefinition("power_diffuser_1")!;
  const rects = [...network.nodes.map(node => resolveEntityGridRect({ entity: node.entity, definition: node.definition })),
    ...fixtures.map(entity => resolveEntityGridRect({ entity, definition: registry.queries.findEntityDefinition(entity.definitionId)! }))];
  const ports = wires.flatMap(wire => [wire.source.outside, wire.target.outside]);
  const powered = collectPoweredEntityIds(network.nodes.map(node => node.entity), registry.entityDefinitions);
  const pending = network.nodes.filter(node => node.definition.requiresPower && !powered.has(node.entity.id)).map(node => resolveEntityGridRect({ entity: node.entity, definition: node.definition }));
  const result: PlannerNode[] = [];
  const minimumX = 0;
  const minimumY = 0;
  while (pending.length) {
    checkBudget();
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    const node = createPlainNode(registry, definition.id, `eda-power-${result.length}`, "power");
    let best: { x: number; y: number; coverage: number; distance: number } | null = null;
    for (let y = minimumY; y + definition.footprint.height <= outline.height; y++) for (let x = minimumX; x + definition.footprint.width <= outline.width; x++) {
      const rect = { x, y, ...definition.footprint };
      if (rects.some(other => areGridRectsIntersecting(rect, other)) || ports.some(port => port.x >= x && port.x < x + rect.width && port.y >= y && port.y < y + rect.height)) continue;
      const range = resolvePowerRangeGridRect({ entity: { ...node.entity, position: { x, y } }, definition })!;
      const covered = pending.filter(other => areGridRectsIntersecting(range, other));
      const distance = covered.reduce((sum, other) => sum + Math.abs(x - other.x) + Math.abs(y - other.y), 0);
      if (covered.length && (best === null || covered.length > best.coverage || (covered.length === best.coverage && distance < best.distance))) best = { x, y, coverage: covered.length, distance };
    }
    if (best === null) return null;
    node.entity.position = { x: best.x, y: best.y }; result.push(node);
    rects.push(resolveEntityGridRect({ entity: node.entity, definition }));
    const range = resolvePowerRangeGridRect({ entity: node.entity, definition })!;
    for (let i = pending.length - 1; i >= 0; i--) if (areGridRectsIntersecting(range, pending[i]!)) pending.splice(i, 1);
  }
  return result;
}

// AI-CORRECTION 2026-10-26：手动启动的普通原料到达时间属于业务正确性修复，随搜索内核回退保留。
export function converterInputArrivalTimes(registry: RegistryContract, network: PlannerNetwork,
  wires: readonly PlannerWire[], travelSeconds: readonly number[], transitionDelay = 10): Map<string, number> {
  const consumers = new Map(converterConsumers(registry, network).map(entry => [entry.node.entity.id, entry]));
  const prerequisites: PlannerWire[] = [], durations: number[] = [];
  wires.forEach((wire, index) => {
    const consumer = consumers.get(wire.target.entityId);
    const workingInput = consumer && wire.itemIds.includes(consumer.input.itemId)
      && consumer.node.definition.portStorageBindings.some(binding => binding.portGroupId
        === consumer.node.definition.portGroups[wire.target.groupIndex]!.id
        && consumer.input.storageGroupIds!.includes(binding.storageSlotGroupId));
    if (!workingInput) { prerequisites.push(wire); durations.push(travelSeconds[index]!); }
  });
  return converterStartupTimes(network, prerequisites, durations, transitionDelay);
}

// AI-REMOVED 2026-10-26:
// Reason: 用户要求恢复 beta1/2 搜索内核，撤回其后搜索实现；保留业务正确性修复与公开任务接口。
// Trigger: 多版本对照后用户明确要求回退算法并使用 2S 渐增至 3S 初始面积。
// Evidence: .temp/eda/all-items/comparisons/default-area-20261026T015057315Z.json；回退前 SHA256 bdf3d8c52f724374357d0be490be87c4abe3473fcbf07874ecd018cebafa8c00。
// Replacement: src/blueprint-planner/support.ts 上方 beta1/2 活动实现
// Risk: 搜索策略、检查点及后续局部修复能力变化；原始未提交内容完整保留。
// Human Review: Required
// Original code (src/blueprint-planner/support.ts):
// import type { RegistryContract } from "@/domain/registry/registry-contract";
// import type { WorldEntity } from "@/domain/document/world-document";
// import type { SimulationBlueprintScene } from "@/domain/simulation";
// import { LOGISTICS_KIND } from "@/domain/shared/logistics";
// import { ItemDomainFlag } from "@/domain/shared/item-domain-flags";
// import { PlannerSupplyRules } from "@/shared/planner-supply";
// import { resolveEntityGridRect, resolvePowerRangeGridRect, areGridRectsIntersecting, collectPoweredEntityIds } from "@/shared/geometry/power-range";
// import { buildLayoutGraph } from "./layout-graph";
// import { filterPort, findLogisticsDevice, getPlannerPorts } from "./geometry";
// import { PlannerCandidateError, type PlannerNetwork, type PlannerNode, type PlannerWire } from "./model";
// import { createPlainNode, type PlannerPlacement } from "./placement";
// import { configureSource } from "./terminals";
// import { converterConsumers, converterStartupRoots, planConverterSupply, type ConverterSupply } from "./converter-supply";
// import { PlannerRouter } from "./router";
// import { searchPowerCover, type PowerSearchPosition } from "./power-search";
//
// export interface PlantStartup {
//   readonly picker: PlannerNode;
//   readonly source: PlannerNode;
//   readonly admission: PlannerNode;
//   readonly itemId: string;
// }
//
// /** 沿凝聚图传播上游到达时间；循环内部计入真实路程，不把无关并行线路串联累加。 */
// export function converterStartupTimes(network: PlannerNetwork, wires: readonly PlannerWire[], travelSeconds: readonly number[], transitionDelay = 10): Map<string, number> {
//   const graph = buildLayoutGraph(network.nodes.map(node => node.entity.id), wires.map(wire => ({ from: wire.source.entityId, to: wire.target.entityId })));
//   const arrival = graph.groups.map(() => 0);
//   for (const { group, index } of graph.groups.map((group, index) => ({ group, index })).sort((a, b) => a.group.rank - b.group.rank)) {
//     const processing = network.nodes.filter(node => group.nodeIds.includes(node.entity.id)).reduce((sum, node) => sum + (node.recipe?.durationSeconds ?? 0), 0);
//     const cycleTravel = wires.reduce((sum, wire, wireIndex) => sum + (graph.groupIndexByNodeId.get(wire.source.entityId) === index
//       && graph.groupIndexByNodeId.get(wire.target.entityId) === index ? travelSeconds[wireIndex]! : 0), 0);
//     arrival[index] = arrival[index]! + processing + cycleTravel;
//     wires.forEach((wire, wireIndex) => {
//       if (graph.groupIndexByNodeId.get(wire.source.entityId) !== index) return;
//       const target = graph.groupIndexByNodeId.get(wire.target.entityId)!;
//       if (target !== index) arrival[target] = Math.max(arrival[target]!, arrival[index]! + travelSeconds[wireIndex]! + transitionDelay);
//     });
//   }
//   return new Map(network.nodes.map(node => [node.entity.id, arrival[graph.groupIndexByNodeId.get(node.entity.id)!]!]));
// }
//
// /** 一次性补料只等待普通原料到达；被补入的工作耗材回路尚未启动，不能反过来推迟启动。 */
// export function converterInputArrivalTimes(registry: RegistryContract, network: PlannerNetwork,
//   wires: readonly PlannerWire[], travelSeconds: readonly number[], transitionDelay = 10): Map<string, number> {
//   const consumers = new Map(converterConsumers(registry, network).map(entry => [entry.node.entity.id, entry]));
//   const prerequisites: PlannerWire[] = [], durations: number[] = [];
//   wires.forEach((wire, index) => {
//     const consumer = consumers.get(wire.target.entityId);
//     const workingInput = consumer && wire.itemIds.includes(consumer.input.itemId)
//       && consumer.node.definition.portStorageBindings.some(binding => binding.portGroupId
//         === consumer.node.definition.portGroups[wire.target.groupIndex]!.id
//         && consumer.input.storageGroupIds!.includes(binding.storageSlotGroupId));
//     if (!workingInput) { prerequisites.push(wire); durations.push(travelSeconds[index]!); }
//   });
//   return converterStartupTimes(network, prerequisites, durations, transitionDelay);
// }
//
// /** 启动库存有限；持续运行仍由产物回流并经过原有工作消耗限速。 */
// export function prepareConverterStartups(registry: RegistryContract, network: PlannerNetwork, placement: PlannerPlacement,
//   supplies: readonly ConverterSupply[] = planConverterSupply(registry, network)): void {
//   const mode = network.request.options.converterStartup ?? "reject";
//   const rules = new PlannerSupplyRules(registry, network.request.plan, mode);
//   for (const producer of [...network.nodes]) {
//     const self = producer.recipe ? rules.selfConsumption(producer.recipe) : null;
//     if (!self) continue;
//     if (mode === "reject" || self.netCapacityPerMinute <= 1e-6) throw new PlannerCandidateError(`转化设备自循环无法启动：${producer.entity.id}`);
//     const input = producer.inputs.find(flow => flow.itemId === self.itemId && flow.storageGroupIds?.some(id =>
//       producer.definition.recipeChannels.some(channel => channel.type === "consumption-channel" && channel.ingredientStorageGroupIds.includes(id))));
//     const group = producer.definition.storageSlotGroups.find(entry => input?.storageGroupIds?.includes(entry.id));
//     const slot = group?.slots[0];
//     if (!input || !group || !slot) throw new PlannerCandidateError("转化设备缺少可初始化的运行耗材槽。");
//     const supply = supplies.find(entry => entry.entityId === producer.entity.id && entry.itemId === self.itemId);
//     if (!supply) throw new PlannerCandidateError("转化设备缺少耗材供给关系。");
//     producer.inputs.splice(producer.inputs.indexOf(input), 1, { ...input, sourceEntityIds: [supply.sourceId] });
//     if (supply.sourceId !== producer.entity.id) continue;
//     if (mode === "manual") {
//       // AI-REMOVED 2026-10-05:
//       // Reason: 第 0 秒补入的 5 个耗材可能在上游原料抵达前耗尽。
//       // Trigger: 用户要求一次性手动启动，真实 Dense 液体/气体测试发现提前耗尽。
//       // Evidence: 原料延迟到达后目标与启动产出探针均为零。
//       // Replacement: scheduleConverterStartups 使用最终路由到达时间安排一次补料。
//       // Risk: Low
//       // Human Review: Required
//       // Original code:
//       // network.initialSlots.push({ entityId: producer.entity.id, storageGroupId: group.id, slotId: slot.id,
//       //   itemType: self.itemId, count: slot.capacity, ignoreStock: false });
//       continue;
//     }
//     const domain = registry.queries.resolveItemDomain(self.itemId);
//     if (domain !== ItemDomainFlag.Liquid && domain !== ItemDomainFlag.Gas) throw new PlannerCandidateError("转化设备启动耗材必须是液体或气体。");
//     let sequence = network.nodes.length;
//     while (network.nodes.some(node => node.entity.id === `eda-converter-startup-${sequence}`)) sequence++;
//     const tank = createPlainNode(registry, domain === ItemDomainFlag.Gas ? "gas_storager_1" : "liquid_storager_1",
//       `eda-converter-startup-${sequence}`, "startup");
//     const storage = tank.definition.storageSlotGroups[0]!;
//     tank.inputs.push({ itemId: self.itemId, perMinute: input.perMinute, storageGroupIds: [storage.id], sourceEntityIds: [producer.entity.id] });
//     tank.outputs.push({ itemId: self.itemId, perMinute: input.perMinute, storageGroupIds: [storage.id] });
//     const selectedInput = producer.inputs.findIndex(flow => flow.itemId === input.itemId && flow.storageGroupIds === input.storageGroupIds);
//     producer.inputs[selectedInput] = { ...producer.inputs[selectedInput]!, sourceEntityIds: [tank.entity.id] };
//     // 罐体只供给该设备的耗材口，由该设备的真实产出补回，不充当额外的稳态来源。
//     Object.assign(tank, { supplyTarget: { entityId: producer.entity.id, storageGroupIds: input.storageGroupIds },
//       outputSource: { entityId: producer.entity.id, storageGroupIds: producer.outputs.find(flow => flow.itemId === self.itemId)!.storageGroupIds } });
//     tank.entity.config["storageSlotGroups[0].slots[0].initialItemType"] = self.itemId;
//     tank.entity.config["storageSlotGroups[0].slots[0].lock"] = self.itemId;
//     tank.entity.config["storageSlotGroups[0].slots[0].ignoreStock"] = false;
//     placement.placeAnywhere(tank, 0, producer.entity.position);
//     network.nodes.push(tank);
//   }
// }
//
// /** 手动启动仅进入独立验证场景；原料到达后补满一次耗材槽。 */
// export function scheduleConverterStartups(
//   registry: RegistryContract, network: PlannerNetwork, startupSeconds: (entityId: string) => number,
//   wires?: readonly PlannerWire[],
// ): NonNullable<SimulationBlueprintScene["scheduledSlots"]> {
//   if (network.request.options.converterStartup !== "manual") return [];
//   const rules = new PlannerSupplyRules(registry, network.request.plan, "manual");
//   const roots = converterStartupRoots(registry, network, wires);
//   return network.nodes.flatMap(producer => {
//     const self = producer.recipe ? rules.selfConsumption(producer.recipe) : null;
//     if (!self || !roots.has(producer.entity.id)) return [];
//     const groupIds = producer.definition.recipeChannels.filter(channel => channel.type === "consumption-channel")
//       .flatMap(channel => channel.ingredientStorageGroupIds);
//     return producer.definition.storageSlotGroups.filter(group => groupIds.includes(group.id)).flatMap(group => group.slots.map(slot => ({
//       simulationSeconds: startupSeconds(producer.entity.id),
//       patch: { entityId: producer.entity.id, storageGroupId: group.id, slotId: slot.id,
//         itemType: self.itemId, count: slot.capacity, ignoreStock: false },
//     })));
//   });
// }
//
// /** 使用最终路由的启动等待时间估算罐体库存，拒绝超容量候选，不预填整罐掩盖缺料。 */
// export function configureConverterStartupInventory(network: PlannerNetwork, startupSeconds: (entityId: string) => number): void {
//   for (const tank of network.nodes.filter(node => node.purpose === "startup" && node.supplyTarget
//     && ["liquid_storager_1", "gas_storager_1"].includes(node.definition.id))) {
//     const target = network.nodes.find(node => node.entity.id === tank.supplyTarget!.entityId)!;
//     const group = target.definition.storageSlotGroups.find(entry => tank.supplyTarget!.storageGroupIds?.includes(entry.id))!;
//     const count = group.slots.reduce((sum, slot) => sum + slot.capacity, 0)
//       + Math.ceil(tank.outputs[0]!.perMinute * (startupSeconds(target.entity.id) + 10) / 60);
//     if (count > tank.definition.storageSlotGroups[0]!.slots[0]!.capacity) throw new PlannerCandidateError("转化设备回流过长，启动罐容量不足。");
//     tank.entity.config["storageSlotGroups[0].slots[0].initialCount"] = count;
//   }
// }
//
// export function preparePlantStartups(registry: RegistryContract, network: PlannerNetwork, placement: PlannerPlacement): PlantStartup[] {
//   const producers = new Map<string, string[]>();
//   for (const node of network.nodes) {
//     for (const output of node.outputs) producers.set(output.itemId, [...(producers.get(output.itemId) ?? []), node.entity.id]);
//   }
//   const graph = buildLayoutGraph(network.nodes.map((node) => node.entity.id), network.nodes.flatMap((node) =>
//     node.inputs.flatMap((input) => (producers.get(input.itemId) ?? []).map((from) => ({ from, to: node.entity.id })))));
//   const startups: PlantStartup[] = [];
//   for (const picker of [...network.nodes]) {
//     if (picker.definition.id !== "seedcol_1" || picker.recipe === null) continue;
//     const group = graph.groups[graph.groupIndexByNodeId.get(picker.entity.id)!];
//     if (!group?.cyclic || !group.nodeIds.some((id) => network.nodes.some((node) => node.entity.id === id
//       && (node.definition.id === "planter_1" || node.definition.id === "planter_1_liquid")))) continue;
//     const input = picker.inputs[0]!;
//     const groupIndex = picker.definition.storageSlotGroups.findIndex((entry) => input.storageGroupIds?.includes(entry.id));
//     if (groupIndex < 0) throw new PlannerCandidateError("植物循环缺少可初始化的采种机输入槽。");
//     if (network.request.options.plantStartup === "preload") {
//       const prefix = `storageSlotGroups[${groupIndex}].slots[0]`;
//       picker.entity.config[`${prefix}.initialItemType`] = input.itemId;
//       picker.entity.config[`${prefix}.initialCount`] = 50;
//       picker.entity.config[`${prefix}.lock`] = input.itemId;
//       continue;
//     }
//     const source = createPlainNode(registry, "unloader_1", `eda-startup-source-${network.nodes.length}`, "startup");
//     configureSource(source, input.itemId, true);
//     network.nodes.push(source);
//     const storage = source.definition.storageSlotGroups[0]!, slot = storage.slots[0]!;
//     const link = registry.queries.buildWarehouseSlotLinkForEntity({ entityId: source.entity.id, storageSlotGroupId: storage.id, slotId: slot.id, itemId: input.itemId });
//     network.slotLinks.push({ ...link, id: `eda-warehouse-${network.slotLinks.length}` });
//     network.initialSlots.push({ entityId: source.entity.id, storageGroupId: storage.id, slotId: slot.id, itemType: input.itemId, count: slot.capacity, ignoreStock: true });
//     const definition = findLogisticsDevice(registry, LOGISTICS_KIND.belt, "admission");
//     const admission = createPlainNode(registry, definition.id, `eda-startup-admission-${network.nodes.length}`, "startup");
//     placement.placeAnywhere(admission, 0, picker.entity.position);
//     network.nodes.push(admission);
//     const inlet = getPlannerPorts(registry, admission.entity, definition, "input", input.itemId)[0]!;
//     admission.entity.config[`portGroups[${inlet.groupIndex}].ports[${inlet.portIndex}].admissionRule`] = {
//       itemId: input.itemId, limit: 29, perMinuteLimit: null,
//     };
//     startups.push({ picker, source, admission, itemId: input.itemId });
//   }
//   return startups;
// }
//
// export function connectPlantStartups(registry: RegistryContract, startups: readonly PlantStartup[], wires: PlannerWire[]): void {
//   for (const { picker, source, admission, itemId } of startups) {
//     const target = getPlannerPorts(registry, picker.entity, picker.definition, "input", itemId).find((port) =>
//       !wires.some((wire) => wire.target.entityId === port.entityId && wire.target.groupIndex === port.groupIndex && wire.target.portIndex === port.portIndex));
//     if (target === undefined) throw new PlannerCandidateError("植物循环没有可用于启动供给的采种机输入端口。");
//     filterPort(picker.entity, target, itemId);
//     const inlet = getPlannerPorts(registry, admission.entity, admission.definition, "input", itemId)[0]!;
//     const outlet = getPlannerPorts(registry, admission.entity, admission.definition, "output", itemId)[0]!;
//     const sourcePort = getPlannerPorts(registry, source.entity, source.definition, "output", itemId)[0]!;
//     wires.push({ source: sourcePort, target: inlet, itemIds: [itemId], perMinute: 30 });
//     wires.push({ source: outlet, target, itemIds: [itemId], perMinute: 30 });
//   }
// }
//
// // AI-REMOVED 2026-09-16:
// // Reason: 初排供电桩数量不能成为后续设备布局的固定约束。
// // Trigger: 赤铜矿紧凑规划出现全部几何合格但两个设备始终缺少覆盖。
// // Evidence: 运行 1789569174504-774676 的 remainingConflicts.power 为 2。
// // Replacement: 下方按候选布局完成供电覆盖的 placePower。
// // Risk: 新增桩位必须避开所有已选物流端口与验证夹具。
// // Human Review: Required
// // Original code:
// // export async function placePower(registry: RegistryContract, network: PlannerNetwork, placement: PlannerPlacement, checkBudget: () => void = () => {}): Promise<void> {
// //   const pending = network.nodes.filter((node) => node.definition.requiresPower);
// //   while (pending.length > 0) {
// //     checkBudget();
// //     await new Promise<void>((resolve) => setTimeout(resolve, 0));
// //     const powered = collectPoweredEntityIds(network.nodes.filter((node) => placement.placed.includes(node)).map((node) => node.entity), registry.entityDefinitions);
// //     for (let index = pending.length - 1; index >= 0; index--) if (powered.has(pending[index]!.entity.id)) pending.splice(index, 1);
// //     if (!pending.length) return;
// //     const node = createPlainNode(registry, "power_diffuser_1", `eda-power-${network.nodes.length}`, "power");
// //     const target = pending[0]!;
// //     const targetRect = resolveEntityGridRect({ entity: target.entity, definition: target.definition });
// //     const range = node.definition.powerRange!;
// //     let best: { x: number; y: number; coverage: number } | null = null;
// //     for (let y = Math.max(placement.minimumY, targetRect.y - range); y <= targetRect.y + targetRect.height + range; y++) {
// //       for (let x = Math.max(placement.minimumX, targetRect.x - range); x <= targetRect.x + targetRect.width + range; x++) {
// //         if (!placement.canPlace(node, { x, y }, 0)) continue;
// //         const power = resolvePowerRangeGridRect({ entity: { ...node.entity, position: { x, y } }, definition: node.definition })!;
// //         if (!areGridRectsIntersecting(power, targetRect)) continue;
// //         const coverage = pending.filter((entry) => areGridRectsIntersecting(power, resolveEntityGridRect({ entity: entry.entity, definition: entry.definition }))).length;
// //         if (best === null || coverage > best.coverage) best = { x, y, coverage };
// //       }
// //     }
// //     if (best === null) throw new PlannerCandidateError(`找不到供电桩位置：${target.definition.id}`);
// //     placement.place(node, { x: best.x, y: best.y });
// //     network.nodes.push(node);
// //   }
// // }
//
// // AI-REMOVED 2026-10-21:
// // Reason: 全局初排固定供电节点增加约束，Windows 完整预算未观察到可用收益，撤回该实验。
// // Trigger: v36 软饮 20M 无首解，最好 28/32；v35 已到 32/32 但后置供电失败。
// // Evidence: .temp/playwright-test/eda-adaptive-20261021/v36/item_bottled_food_5/，最佳快照为 20×26、6 个电桩。
// // Replacement: 下方既有 placePower，在真实布线后计算覆盖与预留桩位；联合修复继续独立诊断。
// // Risk: 布线与供电的耦合问题尚未解决，不能把撤回视为问题已修复。
// // Human Review: Required
// // Original code:
// // /** 生成布局的供电设施进入共同几何搜索；覆盖初态只提供起点，桩位仍可移动。 */
// // export async function preparePlannerPowerLayout(registry: RegistryContract, network: PlannerNetwork, wires: readonly PlannerWire[],
// //   outline: { width: number; height: number }, checkBudget: () => void): Promise<PlannerNode[]> {
// //   const fitted = await placePower(registry, network, wires, [], outline, checkBudget);
// //   if (fitted !== null) return fitted;
// //   // 2026-10-21：初排尚有碰撞或越界时，按 Registry 的真实覆盖范围建立有界初态，交由共同几何裁判修复。
// //   // 不把初排无法补桩当成无解；设备和供电桩均是可移动变量，最终仍须同时通过占地、覆盖与布线验证。
// //   const prototype = createPlainNode(registry, "power_diffuser_1", "eda-power-initial", "power");
// //   const range = resolvePowerRangeGridRect(prototype);
// //   if (!range || range.width <= 0 || range.height <= 0) throw new PlannerCandidateError("供电设施缺少有效覆盖范围。");
// //   const columns = Math.ceil(outline.width / range.width), rows = Math.ceil(outline.height / range.height);
// //   const result: PlannerNode[] = [];
// //   for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
// //     checkBudget();
// //     const node = createPlainNode(registry, prototype.definition.id, `eda-power-${result.length}`, "power");
// //     node.entity.position = {
// //       x: Math.max(0, Math.min(outline.width - node.definition.footprint.width,
// //         Math.round((column + 0.5) * outline.width / columns - range.x - range.width / 2))),
// //       y: Math.max(0, Math.min(outline.height - node.definition.footprint.height,
// //         Math.round((row + 0.5) * outline.height / rows - range.y - range.height / 2))),
// //     };
// //     result.push(node);
// //   }
// //   return result;
// // }
//
// /** 供电属于布局的派生设施；按最终设备位置补齐，并计入完整交付范围。 */
// // AI-CORRECTION 2026-10-21：生成模式也用此函数建立可移动供电初态；原图重建与最终验收继续沿用本覆盖计算。
// // AI-CORRECTION 2026-10-21：v36 默认供电初态实验已撤回；当前有效调用仍是最终覆盖与布线失败后的预留桩分支。
// export async function placePower(registry: RegistryContract, network: PlannerNetwork, wires: readonly PlannerWire[],
//   fixtures: readonly WorldEntity[], outline: { width: number; height: number }, checkBudget: () => void,
//   softObstacles: readonly WorldEntity[] = [], alternatives?: { readonly seed: number; readonly onEvaluation: () => void;
//     readonly search?: boolean }): Promise<PlannerNode[] | null> {
//   const definition = registry.queries.findEntityDefinition("power_diffuser_1")!;
//   const rects = [...network.nodes.map(node => resolveEntityGridRect({ entity: node.entity, definition: node.definition })),
//     ...fixtures.map(entity => resolveEntityGridRect({ entity, definition: registry.queries.findEntityDefinition(entity.definitionId)! }))];
//   const ports = wires.flatMap(wire => [wire.source.outside, wire.target.outside]);
//   // 2026-10-16：失败后的重布可以暂时拆线，为桩位优先选择需要移动线路最少的位置。
//   const softRects = softObstacles.map(entity => resolveEntityGridRect({ entity, definition: registry.queries.findEntityDefinition(entity.definitionId)! }));
//   const powered = collectPoweredEntityIds(network.nodes.map(node => node.entity), registry.entityDefinitions);
//   const pending = network.nodes.filter(node => node.definition.requiresPower && !powered.has(node.entity.id)).map(node => resolveEntityGridRect({ entity: node.entity, definition: node.definition }));
//   const originalTargets = [...pending], originalObstacleCount = rects.length;
//   const result: PlannerNode[] = [];
//   // 2026-10-21：先寻找保留必需通道的完整覆盖；找不到时保留普通覆盖，继续尝试联合移动。
//   const hasCapacity = (power: readonly PlannerNode[]) => {
//     checkBudget();
//     const router = new PlannerRouter(registry, [...network.nodes.map(node => node.entity), ...fixtures, ...power.map(node => node.entity)],
//       wires.flatMap(wire => [wire.source, wire.target]), { minimumX: 0, minimumY: 0, maximumX: outline.width - 1, maximumY: outline.height - 1, escapeLength: 0 });
//     const state = router.staticConstraints(wires);
//     return state.disconnectedWires === 0 && state.capacityDeficit === 0;
//   };
//   const fromPositions = (selected: readonly PowerSearchPosition[]) => selected.map((position, index) => {
//     const power = createPlainNode(registry, definition.id, `eda-power-${index}`, "power");
//     power.entity.position = { x: position.rect.x, y: position.rect.y }; return power;
//   });
//   const minimumX = 0;
//   const minimumY = 0;
//   while (pending.length) {
//     checkBudget();
//     await new Promise<void>(resolve => setTimeout(resolve, 0));
//     const node = createPlainNode(registry, definition.id, `eda-power-${result.length}`, "power");
//     let best: { x: number; y: number; coverage: number; distance: number; score: number } | null = null;
//     for (let y = minimumY; y + definition.footprint.height <= outline.height; y++) for (let x = minimumX; x + definition.footprint.width <= outline.width; x++) {
//       const rect = { x, y, ...definition.footprint };
//       if (rects.some(other => areGridRectsIntersecting(rect, other)) || ports.some(port => port.x >= x && port.x < x + rect.width && port.y >= y && port.y < y + rect.height)) continue;
//       const range = resolvePowerRangeGridRect({ entity: { ...node.entity, position: { x, y } }, definition })!;
//       const covered = pending.filter(other => areGridRectsIntersecting(range, other));
//       const distance = covered.reduce((sum, other) => sum + Math.abs(x - other.x) + Math.abs(y - other.y), 0);
//       const score = covered.length / (1 + softRects.filter(other => areGridRectsIntersecting(rect, other)).length);
//       if (covered.length && (best === null || score > best.score || (score === best.score && distance < best.distance))) best = { x, y, coverage: covered.length, distance, score };
//     }
//     if (best === null || alternatives?.search) {
//       if (!alternatives) return null;
//       // 2026-10-17：撤销本轮贪心选择，固定设备/线路仍保留；最多 256 个分支计入调用方总预算。
//       const obstacles = rects.slice(0, originalObstacleCount), positions: PowerSearchPosition[] = [];
//       for (let y = 0; y + definition.footprint.height <= outline.height; y++) for (let x = 0; x + definition.footprint.width <= outline.width; x++) {
//         checkBudget();
//         const rect = { x, y, ...definition.footprint };
//         if (obstacles.some(other => areGridRectsIntersecting(rect, other))
//           || ports.some(port => port.x >= x && port.x < x + rect.width && port.y >= y && port.y < y + rect.height)) continue;
//         const range = resolvePowerRangeGridRect({ entity: { ...node.entity, position: { x, y } }, definition })!;
//         const covered = originalTargets.flatMap((target, index) => areGridRectsIntersecting(range, target) ? [index] : []);
//         if (covered.length) positions.push({ rect, covered, obstruction: softRects.filter(other => areGridRectsIntersecting(rect, other)).length,
//           distance: covered.reduce((sum, index) => sum + Math.abs(x - originalTargets[index]!.x) + Math.abs(y - originalTargets[index]!.y), 0) });
//       }
//       // AI-REMOVED 2026-10-23:
//       // Reason: 完整覆盖才检查必要通道，会在已证明不可能的单桩分支耗尽覆盖预算。
//       // Trigger: 新软饮31/31普通49位256分支失败，必要域35位168分支得到三桩。
//       // Evidence: Windows probe578～579；共享容量证书独立核对591～592。
//       // Replacement: 下方同256分支内先保留普通覆盖、过滤单桩必要域，再搜索完整安全覆盖。
//       // Risk: 改变覆盖选择，若无安全完整覆盖仍保留真实完整覆盖供联合移动；Human Review: Required。
//       // Original code:
//       // let fallback: PlannerNode[] | undefined;
//       // const selected = await searchPowerCover(positions, originalTargets.length, alternatives.seed, 256, alternatives.onEvaluation,
//       // softObstacles.length ? positions => {
//       // const nodes = fromPositions(positions); fallback ??= nodes; return hasCapacity(nodes);
//       // } : undefined);
//       // 2026-10-23：两次覆盖搜索共用原256分支；单桩必要条件只删固定主体下不可能的点，不当作全体移动无解。
//       let evaluated = 0;
//       const evaluate = () => { alternatives.onEvaluation(); evaluated++; };
//       let selected = await searchPowerCover(positions, originalTargets.length, alternatives.seed, 256, evaluate);
//       let fallback = selected ? fromPositions(selected) : undefined;
//       if (selected && softObstacles.length && !hasCapacity(fallback!)) {
//         const safePositions = positions.filter(position => hasCapacity(fromPositions([position])));
//         let filteredFallback: PlannerNode[] | undefined;
//         selected = await searchPowerCover(safePositions, originalTargets.length, alternatives.seed, 256 - evaluated, evaluate,
//           selection => {
//             const nodes = fromPositions(selection); filteredFallback ??= nodes; return hasCapacity(nodes);
//           });
//         // 已去除不可能单桩的完整覆盖优先作为联合移动入口；若没有这种完整覆盖，原普通覆盖仍保留。
//         fallback = filteredFallback ?? fallback;
//       }
//
//       // AI-REMOVED 2026-10-21:
//       // Reason: 覆盖节点构造抽出复用，用于共同通道检查。
//       // Trigger: 合法供电与全通路径在候选重放阶段丢失。
//       // Evidence: Windows probe250：同输入 17 次产生 496 格 Dense 达标候选。
//       // Replacement: 本函数 fromPositions、完整覆盖接受回调及下方 return。
//       // Risk: 所有覆盖、路径与 Dense 裁判保持；Human Review: Required。
//       // Original code:
//       // return selected?.map((position, index) => {
//       //   const power = createPlainNode(registry, definition.id, `eda-power-${index}`, "power");
//       //   power.entity.position = { x: position.rect.x, y: position.rect.y }; return power;
//       // }) ?? null;
//       return selected ? fromPositions(selected) : fallback ?? null;
//     }
//     node.entity.position = { x: best.x, y: best.y }; result.push(node);
//     rects.push(resolveEntityGridRect({ entity: node.entity, definition }));
//     const range = resolvePowerRangeGridRect({ entity: node.entity, definition })!;
//     for (let i = pending.length - 1; i >= 0; i--) if (areGridRectsIntersecting(range, pending[i]!)) pending.splice(i, 1);
//   }
//   // 只额外调用一次显式 search 分支；若所有覆盖均有缺口，仍返回该分支的普通覆盖供联合移动。
//   if (alternatives && !alternatives.search && softObstacles.length && !hasCapacity(result)) {
//     return await placePower(registry, network, wires, fixtures, outline, checkBudget, softObstacles, { ...alternatives, search: true }) ?? result;
//   }
//   return result;
// }
//
