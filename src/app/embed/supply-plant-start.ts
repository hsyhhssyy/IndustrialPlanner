import type { WorldDocument } from "@/domain/document/world-document";
import type { RecipeDefinition } from "@/domain/registry/types/recipe-definition";
import { ItemDomainFlag } from "@/domain/shared/item-domain-flags";
import { resolveEntityCraftGroupKey } from "@/shared/entity-variants";
import type { EmbedPlantSupplyTarget } from "./supply-analysis";
import type { SupplyDevice, SupplyNetwork, SupplyPort } from "./supply-network";
import { resolvePlantConsumption, type PlantConsumptionCandidate } from "./plant-consumption";

export interface EmbedPlantStart {
  readonly itemId: string;
  readonly entityIds: readonly string[];
  readonly targetEntityId: string;
}

// AI-REMOVED 2026-11-28:
// Reason: 运行装配只读取一个已选的兼容投料目标。
// Trigger: 不再发布未消费的证明节点和所有候选的笛卡尔积。
// Evidence: 准入丢失实体时重新分析，运行时不读取前一轮证明节点。
// Replacement: EmbedPlantStart.targetEntityId 与 proveEmptyClosedLoop 的局部集合。
// Risk: Low。
// Human Review: Required
//
// Original code:
// readonly requiredEntityIds: readonly string[];
// readonly alternatives: readonly { readonly entityId: string; readonly itemId: string }[];

interface SolidOrigins {
  readonly outputs: ReadonlySet<SupplyPort>;
  readonly visited: ReadonlySet<SupplyPort>;
  readonly open: boolean;
}

interface CycleRecipe {
  readonly recipe: RecipeDefinition;
  readonly inputPorts: readonly SupplyPort[];
  readonly outputPorts: readonly SupplyPort[];
}

type CycleMachineKind = "seed" | "planter";
const MAX_PLANT_TRACE_STEPS = 1_000_000;

export function analyzePlantStarts(
  document: WorldDocument, network: SupplyNetwork, targets: readonly EmbedPlantSupplyTarget[],
): EmbedPlantStart[] {
  if (targets.length === 0) return [];
  const targetsById = new Map(targets.map(target => [target.entityId, target]));
  const machines = new Map<string, CycleMachineKind>();
  for (const device of network.devices.values()) {
    if (targetsById.has(device.entity.id)) machines.set(device.entity.id, "seed");
    else if (isPlanter(device) && Object.hasOwn(document.entities, device.entity.id)) machines.set(device.entity.id, "planter");
  }

  const routes = new Map<SupplyPort, SolidOrigins>();
  const budget = { remaining: MAX_PLANT_TRACE_STEPS };
  const incomingMachines = new Map<string, Set<string>>();
  const outgoingMachines = new Map<string, Set<string>>();
  for (const id of machines.keys()) {
    incomingMachines.set(id, new Set());
    outgoingMachines.set(id, new Set());
  }
  for (const id of machines.keys()) {
    const device = network.devices.get(id)!;
    for (const input of connectedSolidInputs(device, network)) {
      const origins = traceSolidOrigins(network, input, budget);
      if (origins === null) return [];
      routes.set(input, origins);
      for (const origin of origins.outputs) {
        if (!machines.has(origin.deviceId)) continue;
        incomingMachines.get(id)!.add(origin.deviceId);
        outgoingMachines.get(origin.deviceId)!.add(id);
      }
    }
  }

  const componentByMachine = findStronglyConnectedMachines(outgoingMachines, incomingMachines);
  const visited = new Set<ReadonlySet<string>>();
  const results: EmbedPlantStart[] = [];
  for (const target of targets) {
    const component = componentByMachine.get(target.entityId)!;
    if (visited.has(component) || component.size < 2) continue;
    visited.add(component);

    if (!proveEmptyClosedLoop(document, network, component, routes, machines)) continue;
    const seedTargets = [...component].flatMap(id => targetsById.get(id) ?? [])
      .sort((left, right) => compareStableIds(left.entityId, right.entityId));
    const pairs = findCyclePairs(network, target, component, routes, machines, budget);
    if (budget.remaining < 0) return [];
    const chosen = resolvePlantConsumption(network, pairs);
    if (chosen === null) continue;
    const destination = seedTargets.find(seed => seed.slots.some(slot =>
      slot.capacity > 0 && !slot.ignoreStock && slot.itemIds.includes(chosen)));
    const entityIds = seedTargets.map(seed => seed.entityId);
    if (destination === undefined) continue;
    results.push({ itemId: chosen, entityIds, targetEntityId: destination.entityId });
  }
  return results;
}

function isPlanter(device: SupplyDevice): boolean {
  return device.definition.id === "planter_1"
    || device.definition.id === "planter_1_liquid"
    || resolveEntityCraftGroupKey(device.definition) === "planter_1";
}

function compareStableIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function connectedSolidInputs(device: SupplyDevice, network: SupplyNetwork): SupplyPort[] {
  // 普通机器未使用的备用输入本身不构成图外来料证据。
  return device.ports.filter(port => !port.isPipe && port.direction === "input" && network.incoming.has(port));
}

function traceSolidOrigins(
  network: SupplyNetwork, input: SupplyPort, budget: { remaining: number }, itemId?: string,
): SolidOrigins | null {
  const queue = [input];
  const visited = new Set<SupplyPort>();
  const outputs = new Set<SupplyPort>();
  let open = false;
  for (let index = 0; index < queue.length; index += 1) {
    if (budget.remaining-- <= 0) return null;
    const port = queue[index]!;
    if (port.isPipe || visited.has(port)) continue;
    if (itemId !== undefined && (!port.allowed.has(itemId) || (port.groups.length > 0
      && !port.groups.some(group => network.groupAccepts(network.devices.get(port.deviceId)!, group, itemId))))) continue;
    visited.add(port);
    if (port.direction === "output" && !network.isLogistics(port.deviceId)) {
      outputs.add(port);
      continue;
    }
    const previous = network.previous.get(port) ?? [];
    if (port !== input && previous.length === 0
      && (port.direction === "output" || network.isOpenSupplyPort(port))) open = true;
    for (const predecessor of previous) queue.push(predecessor);
  }
  return { outputs, visited, open };
}

function walkMachines(start: string, neighbors: (id: string) => Iterable<string>): ReadonlySet<string> {
  const all = new Set([start]);
  for (const id of all) {
    for (const neighbor of neighbors(id)) all.add(neighbor);
  }
  return all;
}

function findStronglyConnectedMachines(
  outgoing: ReadonlyMap<string, ReadonlySet<string>>, incoming: ReadonlyMap<string, ReadonlySet<string>>,
): ReadonlyMap<string, ReadonlySet<string>> {
  const finished: string[] = [];
  const marked = new Set<string>();
  for (const id of outgoing.keys()) {
    if (marked.has(id)) continue;
    marked.add(id);
    const stack = [{ id, edges: outgoing.get(id)!.values() }];
    while (stack.length > 0) {
      const current = stack.at(-1)!;
      const step = current.edges.next();
      if (step.done) {
        finished.push(current.id);
        stack.pop();
      } else if (!marked.has(step.value)) {
        marked.add(step.value);
        stack.push({ id: step.value, edges: outgoing.get(step.value)!.values() });
      }
    }
  }
  const memberships = new Map<string, ReadonlySet<string>>();
  for (let index = finished.length - 1; index >= 0; index -= 1) {
    const id = finished[index]!;
    if (memberships.has(id)) continue;
    const component = walkMachines(id, member =>
      [...incoming.get(member)!].filter(predecessor => !memberships.has(predecessor)));
    for (const member of component) memberships.set(member, component);
  }
  return memberships;
}

function proveEmptyClosedLoop(
  document: WorldDocument, network: SupplyNetwork, component: ReadonlySet<string>,
  routes: ReadonlyMap<SupplyPort, SolidOrigins>, machines: ReadonlyMap<string, CycleMachineKind>,
): boolean {
  const requiredEntities = new Set(component);
  const inspectedPorts = new Set<SupplyPort>();
  const inspectedGroups = new Set<string>();
  const hasStock = (port: SupplyPort) => {
    const device = network.devices.get(port.deviceId)!;
    if (port.groups.length === 0) {
      // 旧原生蓝图可在无显式 Registry 槽定义的物流节上携带缓存覆盖。
      return Object.entries(device.entity.config).some(([path, value]) =>
        (path.endsWith(".initialCount") && typeof value === "number" && value > 0)
        || (path.endsWith(".ignoreStock") && value === true));
    }
    return port.groups.some(groupId => {
      const key = JSON.stringify([port.deviceId, groupId]);
      if (inspectedGroups.has(key)) return false;
      inspectedGroups.add(key);
      return network.groupHasConfiguredSupply(device, groupId);
    });
  };

  for (const id of component) {
    const device = network.devices.get(id)!;
    for (const port of device.ports) {
      if (port.isPipe || inspectedPorts.has(port)) continue;
      inspectedPorts.add(port);
      if (hasStock(port)) return false;
      const source = routes.get(port);
      if (source === undefined) continue;
      if (source.open || source.outputs.size === 0
        || [...source.outputs].some(output => !component.has(output.deviceId)
          || machines.get(output.deviceId) === machines.get(id))) return false;
      for (const intermediate of source.visited) {
        requiredEntities.add(intermediate.deviceId);
        if (inspectedPorts.has(intermediate)) continue;
        inspectedPorts.add(intermediate);
        if (hasStock(intermediate)) return false;
      }
    }
  }
  return [...requiredEntities].every(id => Object.hasOwn(document.entities, id));
}

function findCyclePairs(
  network: SupplyNetwork, target: EmbedPlantSupplyTarget, component: ReadonlySet<string>,
  routes: ReadonlyMap<SupplyPort, SolidOrigins>, machines: ReadonlyMap<string, CycleMachineKind>,
  budget: { remaining: number },
): PlantConsumptionCandidate[] {
  const targetDevice = network.devices.get(target.entityId)!;
  const isSolid = (itemId: string) => network.registry.queries.resolveItemDomain(itemId) === ItemDomainFlag.Solid;
  const pairs = new Map<string, { itemId: string; seedItemId: string }>();
  for (const recipes of targetDevice.recipes.values()) {
    for (const recipe of recipes) {
      for (const { itemId } of recipe.inputs) {
        if (!target.itemIds.includes(itemId)) continue;
        for (const seed of recipe.outputs) {
          if (isSolid(seed.itemId)) pairs.set(JSON.stringify([itemId, seed.itemId]), { itemId, seedItemId: seed.itemId });
        }
      }
    }
  }
  const choices: PlantConsumptionCandidate[] = [];
  for (const pair of pairs.values()) {
    const recipesByDevice = new Map<string, CycleRecipe[]>();
    for (const id of component) {
      const device = network.devices.get(id)!;
      const seedMachine = machines.get(id) === "seed";
      const input = seedMachine ? pair.itemId : pair.seedItemId;
      const output = seedMachine ? pair.seedItemId : pair.itemId;
      recipesByDevice.set(id, readCycleRecipes(network, device, input, output, isSolid));
    }
    if ([...recipesByDevice.values()].some(options => options.length === 0)) continue;

    const outputs = new Set<SupplyPort>();
    const effects: string[] = [];
    const candidateIncoming = new Map<string, Set<string>>();
    const candidateOutgoing = new Map<string, Set<string>>();
    for (const id of component) {
      candidateIncoming.set(id, new Set());
      candidateOutgoing.set(id, new Set());
    }
    let seedRatio = Infinity;
    let planterRatio = Infinity;
    let connected = true;
    for (const [id, options] of recipesByDevice) {
      const seedMachine = machines.get(id) === "seed";
      const input = seedMachine ? pair.itemId : pair.seedItemId;
      const output = seedMachine ? pair.seedItemId : pair.itemId;
      const originsByInput = new Map<SupplyPort, ReadonlySet<SupplyPort>>();
      const possible = options.filter(recipe => {
        let feeds = false;
        for (const inputPort of recipe.inputPorts) {
          if (!routes.has(inputPort)) continue;
          let origins = originsByInput.get(inputPort);
          if (origins === undefined) {
            const traced = traceSolidOrigins(network, inputPort, budget, input);
            if (traced === null) return false;
            origins = traced.outputs;
            originsByInput.set(inputPort, origins);
          }
          for (const port of origins) {
            if (!recipesByDevice.get(port.deviceId)?.some(partner => partner.outputPorts.includes(port))) continue;
            candidateIncoming.get(id)!.add(port.deviceId);
            candidateOutgoing.get(port.deviceId)!.add(id);
            feeds = true;
          }
        }
        return feeds;
      });
      if (possible.length === 0) {
        connected = false;
        break;
      }
      for (const recipe of possible) {
        for (const port of recipe.outputPorts) outputs.add(port);
        const ingredient = recipe.recipe.inputs.find(entry => entry.itemId === input)!;
        const product = recipe.recipe.outputs.find(entry => entry.itemId === output)!;
        const ratio = product.amount / ingredient.amount;
        if (seedMachine) seedRatio = Math.min(seedRatio, ratio);
        else planterRatio = Math.min(planterRatio, ratio);
      }
      effects.push(JSON.stringify([id, [...new Set(possible.map(({ recipe }) => cycleEffect(recipe, pair)))].sort()]));
    }
    if (connected && seedRatio * planterRatio >= 1
      && walkMachines(target.entityId, id => candidateIncoming.get(id)!).size === component.size
      && walkMachines(target.entityId, id => candidateOutgoing.get(id)!).size === component.size) choices.push({
      ...pair, outputs: [...outputs], componentIds: component, cycleEffect: JSON.stringify(effects.sort()),
    });
  }
  return choices;
}

function readCycleRecipes(
  network: SupplyNetwork, device: SupplyDevice, input: string, output: string, isSolid: (itemId: string) => boolean,
): CycleRecipe[] {
  return device.definition.recipeChannels.flatMap(channel => {
    const candidates = device.recipes.get(channel.id) ?? [];
    const inputPorts = recipePorts(network, device, "input", input, channel.ingredientStorageGroupIds);
    const outputPorts = recipePorts(network, device, "output", output, channel.productStorageGroupIds);
    if (inputPorts.length === 0 || outputPorts.length === 0) return [];
    return candidates.flatMap(recipe => {
      const solidInputs = recipe.inputs.filter(item => isSolid(item.itemId));
      const solidOutputs = recipe.outputs.filter(item => isSolid(item.itemId));
      return solidInputs.length === 1 && solidInputs[0]?.itemId === input && solidInputs[0].amount > 0
        && solidOutputs.some(item => item.itemId === output && item.amount > 0)
        ? [{ recipe, inputPorts, outputPorts }] : [];
    });
  });
}

function recipePorts(
  network: SupplyNetwork, device: SupplyDevice, direction: "input" | "output", itemId: string, groups: readonly string[],
): SupplyPort[] {
  return device.ports.filter(port => port.direction === direction && !port.isPipe && port.allowed.has(itemId)
    && port.groups.some(group => groups.includes(group) && network.groupAccepts(device, group, itemId)));
}

function cycleEffect(recipe: RecipeDefinition, pair: { itemId: string; seedItemId: string }): string {
  const encodeItems = (items: RecipeDefinition["inputs"]) => items.map(({ itemId, amount }) =>
    [itemId === pair.itemId ? "crop" : itemId === pair.seedItemId ? "seed" : itemId, amount]).sort();
  return JSON.stringify([
    encodeItems(recipe.inputs), encodeItems(recipe.outputs), recipe.durationSeconds, recipe.recipeType,
    recipe.probability ?? 1, recipe.requiredEnvironmentAnyOf ?? [], recipe.environmentOutput ?? null,
    recipe.periodicRangeConversion ?? null, recipe.powerOutput ?? 0, recipe.outputTarget ?? null,
  ]);
}
