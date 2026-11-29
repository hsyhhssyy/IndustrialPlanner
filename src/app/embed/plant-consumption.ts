import type { RecipeChannelDefinition } from "@/domain/registry/types/entity-definition";
import type { RecipeDefinition } from "@/domain/registry/types/recipe-definition";
import { FluidDomain, resolveRecipeItemDomainFlags } from "@/domain/shared/item-domain-flags";
import type { SupplyDevice, SupplyNetwork, SupplyPort } from "./supply-network";

export interface PlantConsumptionCandidate {
  readonly itemId: string;
  readonly seedItemId: string;
  readonly outputs: readonly SupplyPort[];
  readonly componentIds: ReadonlySet<string>;
  readonly cycleEffect: string;
}

interface Step {
  readonly port: SupplyPort;
  readonly itemId: string;
  readonly path: ProductionPath | null;
}

interface ProductionPath {
  readonly previous: ProductionPath | null;
  readonly inputs: readonly SupplyPort[];
}

interface Requirement {
  readonly key: string;
  readonly inputs: readonly SupplyPort[];
  readonly path: ProductionPath | null;
}

interface Production {
  readonly channel: RecipeChannelDefinition;
  readonly recipe: RecipeDefinition;
  readonly groups: readonly string[];
}

const MAX_TRACE_STEPS = 100_000;

export function resolvePlantConsumption(
  network: SupplyNetwork,
  candidates: readonly PlantConsumptionCandidate[],
): string | null {
  if (candidates.length === 0) return null;
  const budget = { left: MAX_TRACE_STEPS };
  const results = candidates.map(candidate => traceCandidate(network, candidate, budget));
  if (budget.left <= 0) return null;

  const observedRequirements = new Set(results.flatMap(result => [...result.observedRequirements]));
  const possible = results.filter(result => [...result.observedRequirements].every(key => result.requirements.has(key)));
  const supported = possible.filter(result => [...observedRequirements].every(key => result.requirements.has(key)));
  if (possible.length !== supported.length) return null;
  if (supported.length === 1) return supported[0]!.candidate.itemId;
  if (supported.length < 2 || supported.some(result => result.effect === null)) return null;
  const effect = supported[0]!.effect;
  return supported.every(result => result.effect === effect)
    ? supported.map(result => result.candidate.itemId).sort()[0] ?? null
    : null;
}

function traceCandidate(
  network: SupplyNetwork,
  candidate: PlantConsumptionCandidate,
  budget: { left: number },
) {
  const queue: Step[] = [];
  const queued = new Map<SupplyPort, Set<string>>();
  const ownedOutputs = new Set<SupplyPort>();
  const observed: Array<Requirement & { matches: boolean }> = [];
  const indispensable: Requirement[] = [];
  const stages = new Map<string, string>();
  const terminals = new Set<string>();
  let complete = true;
  let hasProduct = false;
  const add = (port: SupplyPort, itemId: string, path: ProductionPath | null) => {
    const items = queued.get(port) ?? new Set<string>();
    if (items.has(itemId)) {
      // 回流或合流无法仅凭静态端口断定完整产出，仍保留已得到的明确选择证据。
      complete = false;
      return;
    }
    queued.set(port, items.add(itemId));
    queue.push({ port, itemId, path });
  };

  for (const port of candidate.outputs) {
    const device = network.devices.get(port.deviceId);
    if (!device) continue;
    for (const itemId of [candidate.itemId, candidate.seedItemId]) {
      const emitted = device.definition.recipeChannels.some(channel =>
        channel.productStorageGroupIds.some(group => port.groups.includes(group) && network.groupAccepts(device, group, itemId))
        && device.recipes.get(channel.id)?.some(recipe => recipe.outputs.some(output => output.itemId === itemId)));
      if (!emitted) continue;
      ownedOutputs.add(port);
      if ((network.next.get(port)?.length ?? 0) > 0) add(port, itemId, null);
    }
  }
  if (queue.length === 0) {
    return { candidate, requirements: new Set<string>(), observedRequirements: new Set<string>(), effect: null };
  }

  for (let cursor = 0; cursor < queue.length && budget.left-- > 0; cursor += 1) {
    const { port, itemId, path } = queue[cursor]!;
    const device = network.devices.get(port.deviceId);
    if (!device) { complete = false; continue; }
    const inCycle = candidate.componentIds.has(port.deviceId);
    const logistics = network.isLogistics(port.deviceId);
    if (inCycle && port.direction === "input" && !logistics) continue;
    if (port.selectedItemId !== null) {
      observed.push({
        key: portKey(port), inputs: port.direction === "input" ? [port] : [], path,
        matches: port.selectedItemId === itemId && port.allowed.has(itemId),
      });
    }
    if (!port.allowed.has(itemId)) { complete = false; continue; }
    if (port.direction === "output" || logistics) {
      const next = network.next.get(port) ?? [];
      if (next.length === 0 && port.selectedItemId !== itemId) complete = false;
      const connected = port.direction === "input" ? next.filter(output => output.direction === "input"
        || output.selectedItemId !== null || (network.next.get(output)?.length ?? 0) > 0) : next;
      // 已接支路优先；多口物流设备闲置的备用出口不等同于一条接出后悬空的线路。
      for (const output of connected.length > 0 ? connected : next) add(output, itemId, path);
      continue;
    }

    const configured = device.entity.config.channelRecipes as Record<string, unknown> | undefined;
    for (const channel of device.definition.recipeChannels) {
      const locked = configured?.[channel.id];
      if (typeof locked !== "string") continue;
      const recipe = device.recipes.get(channel.id)?.find(recipe => recipe.id === locked);
      const groups = channel.ingredientStorageGroupIds.filter(group => port.groups.includes(group)
        && !network.groupHasConfiguredSupply(device, group));
      if (!recipe || groups.length === 0) continue;
      const relevant = recipe.inputs.filter(input => network.registry.queries.resolveItemDomain(input.itemId) !== null
        && isFluidItem(network, input.itemId) === port.isPipe
        && groups.some(group => network.groupAccepts(device, group, input.itemId)));
      if (relevant.length > 0) observed.push({
        key: JSON.stringify([device.entity.id, channel.id]),
        inputs: inputPortsForGroups(device, groups, network, port.isPipe),
        path,
        matches: relevant.some(input => input.itemId === itemId),
      });
    }
    const matches = findProductions(network, device, port, itemId);
    const implicitRequirement = observeRecipeDemand(network, device, port, path, matches);
    if (implicitRequirement !== null) observed.push(implicitRequirement);
    if (matches.length === 0 && device.definition.recipeChannels.length === 0 && port.groups.length > 0) {
      if (port.groups.some(group => network.groupHasConfiguredSupply(device, group))) { complete = false; continue; }
      const inputs = inputPortsForGroups(device, port.groups, network, port.isPipe);
      indispensable.push({ key: portKey(port), inputs, path });
      const outputs = (network.next.get(port) ?? []).filter(output => output.direction === "output"
        && output.isPipe === port.isPipe
        && ((network.next.get(output)?.length ?? 0) > 0 || output.selectedItemId !== null));
      if (outputs.length > 0) {
        const produced = { previous: path, inputs };
        for (const output of outputs) {
          if (output.allowed.has(itemId)) ownedOutputs.add(output);
          add(output, itemId, produced);
        }
        continue;
      }
      terminals.add(JSON.stringify([portKey(port), itemId]));
      continue;
    }
    if (matches.length !== 1) {
      complete = false;
      continue;
    }

    const { channel, recipe, groups } = matches[0]!;
    const stageId = JSON.stringify([device.entity.id, channel.id]);
    const inputs = inputPortsForGroups(device, groups, network, port.isPipe);
    if (groups.some(group => network.groupHasConfiguredSupply(device, group))) {
      complete = false;
      continue;
    }
    // 同槽接受的所有上游都需要归属本闭环，独立水路等其它原料槽不影响作物归因。
    const proof = { key: stageId, inputs, path };
    indispensable.push(proof);
    const stepEffect = recipeEffect(recipe, itemId);
    if (stages.has(stageId)) {
      complete = false;
      continue;
    }
    const produced = { previous: path, inputs };
    const emissions: string[] = [];
    for (const output of recipe.outputs) {
      const boundGroups = channel.productStorageGroupIds.filter(group => network.groupAccepts(device, group, output.itemId));
      if (recipe.outputTarget !== "warehouse" && boundGroups.length === 0) { complete = false; continue; }
      if (boundGroups.some(group => network.groupHasConfiguredSupply(device, group))) { complete = false; continue; }
      const isFluid = isFluidItem(network, output.itemId);
      const used = recipe.outputTarget === "warehouse" ? [] : device.ports.filter(candidatePort => candidatePort.direction === "output"
        && candidatePort.isPipe === isFluid
        && candidatePort.groups.some(group => boundGroups.includes(group))
        && ((network.next.get(candidatePort)?.length ?? 0) > 0 || candidatePort.selectedItemId !== null));
      if (used.length === 0) {
        terminals.add(JSON.stringify([stageId, output.itemId, output.amount, recipe.outputTarget ?? "device"]));
        emissions.push(JSON.stringify([output.amount, []]));
        hasProduct = true;
        continue;
      }
      emissions.push(JSON.stringify([output.amount, used.map(portKey).sort()]));
      for (const outputPort of used) {
        if (outputPort.allowed.has(output.itemId)) ownedOutputs.add(outputPort);
        add(outputPort, output.itemId, produced);
      }
    }
    stages.set(stageId, JSON.stringify([stepEffect, emissions.sort()]));
    hasProduct ||= recipe.outputs.length > 0;
  }

  const cache = new Map<SupplyPort, boolean>();
  const pathCache = new Map<ProductionPath, boolean>();
  const checkInputs = (inputs: readonly SupplyPort[]) => inputs.every(port =>
    exclusivelyFromCandidate(network, port, ownedOutputs, cache, budget));
  function exclusive(requirement: Requirement): boolean {
    if (!checkInputs(requirement.inputs)) return false;
    const uncached: ProductionPath[] = [];
    let path = requirement.path;
    let result = true;
    while (path !== null) {
      const known = pathCache.get(path);
      if (known !== undefined) { result = known; break; }
      uncached.push(path);
      if (!checkInputs(path.inputs)) { result = false; break; }
      path = path.previous;
    }
    for (const pending of uncached) pathCache.set(pending, result);
    return result;
  }
  const evidence = new Map<string, boolean>();
  for (const requirement of observed) {
    if (exclusive(requirement)) evidence.set(requirement.key, evidence.get(requirement.key) === true || requirement.matches);
  }
  const requirements = new Set([...evidence].filter(([, matches]) => matches).map(([key]) => key));
  const observedRequirements = new Set(evidence.keys());
  const effect = complete && hasProduct && terminals.size > 0 && indispensable.every(exclusive)
    ? JSON.stringify([candidate.cycleEffect, [...stages].sort(), [...terminals].sort()]) : null;
  return { candidate, requirements, observedRequirements, effect };
}

function findProductions(
  network: SupplyNetwork,
  device: SupplyDevice,
  port: SupplyPort,
  itemId: string,
): Production[] {
  const matches = device.definition.recipeChannels.flatMap(channel => {
    const groups = channel.ingredientStorageGroupIds.filter(group => port.groups.includes(group)
      && network.groupAccepts(device, group, itemId));
    if (groups.length === 0) return [];
    return (device.recipes.get(channel.id) ?? []).filter(recipe =>
      recipe.inputs.some(input => input.itemId === itemId)
      && recipe.inputs.every(input => channel.ingredientStorageGroupIds.some(group =>
        network.groupAccepts(device, group, input.itemId))))
      .map(recipe => ({ channel, recipe, groups }));
  });
  if (device.definition.recipeChannelBehavior?.allowDuplicateRecipesAcrossChannels !== false) return matches;
  const unique = new Map<string, Production>();
  const configured = device.entity.config.channelRecipes as Record<string, unknown> | undefined;
  for (const match of matches) {
    const { recipe, channel } = match;
    const key = JSON.stringify([recipe.id, channel.ingredientStorageGroupIds, channel.productStorageGroupIds]);
    if (!unique.has(key) || configured?.[channel.id] === recipe.id) unique.set(key, match);
  }
  return [...unique.values()];
}

function observeRecipeDemand(
  network: SupplyNetwork,
  device: SupplyDevice,
  port: SupplyPort,
  path: ProductionPath | null,
  matches: readonly Production[],
): Requirement & { matches: boolean } | null {
  if (matches.length > 1) return null;
  const groups = new Set<string>();
  for (const channel of device.definition.recipeChannels) {
    if (channel.type === "consumption-channel" || (channel.startPolicy !== undefined && channel.startPolicy !== "automatic")) continue;
    const ingredientGroups = channel.ingredientStorageGroupIds.filter(group => port.groups.includes(group));
    if (ingredientGroups.length === 0) continue;
    for (const recipe of device.recipes.get(channel.id) ?? []) {
      for (const { itemId } of recipe.inputs) {
        if (resolveRecipeItemDomainFlags(itemId) !== null) return null;
        if (isFluidItem(network, itemId) !== port.isPipe || !port.allowed.has(itemId)) continue;
        for (const group of ingredientGroups) {
          if (network.groupAccepts(device, group, itemId)) groups.add(group);
        }
      }
    }
  }
  if (groups.size === 0 || [...groups].some(group => network.groupHasConfiguredSupply(device, group))) return null;
  const relevantGroups = [...groups].sort();
  return {
    key: JSON.stringify(["recipe-demand", device.entity.id, relevantGroups, port.isPipe]),
    inputs: inputPortsForGroups(device, relevantGroups, network, port.isPipe),
    path,
    matches: matches.length === 1,
  };
}

function inputPortsForGroups(device: SupplyDevice, groups: readonly string[], network: SupplyNetwork, isPipe: boolean): SupplyPort[] {
  return device.ports.filter(port => port.direction === "input" && network.incoming.has(port)
    && port.isPipe === isPipe
    && port.groups.some(group => groups.includes(group)));
}

function exclusivelyFromCandidate(
  network: SupplyNetwork,
  input: SupplyPort,
  ownedOutputs: ReadonlySet<SupplyPort>,
  cache: Map<SupplyPort, boolean>,
  budget: { left: number },
): boolean {
  const cached = cache.get(input);
  if (cached !== undefined) return cached;
  const visiting = new Set<SupplyPort>();
  const work = [{ port: input, exit: false }];
  while (work.length > 0 && budget.left-- > 0) {
    const { port, exit } = work.pop()!;
    if (exit) {
      visiting.delete(port);
      cache.set(port, true);
      continue;
    }
    if (cache.get(port) === true) continue;
    if (visiting.has(port) || cache.get(port) === false) { cache.set(input, false); return false; }
    if (port.direction === "output" && !network.isLogistics(port.deviceId)) {
      if (!ownedOutputs.has(port)) { cache.set(input, false); return false; }
      cache.set(port, true);
      continue;
    }
    const previous = network.previous.get(port);
    if (!previous?.length) {
      if (network.isOpenSupplyPort(port)) { cache.set(input, false); return false; }
      cache.set(port, true);
      continue;
    }
    visiting.add(port);
    work.push({ port, exit: true });
    for (const predecessor of previous) work.push({ port: predecessor, exit: false });
  }
  return cache.get(input) === true;
}

function portKey(port: SupplyPort): string {
  return JSON.stringify([port.deviceId, port.portGroupId, port.portDefinitionId, port.direction]);
}

function isFluidItem(network: SupplyNetwork, itemId: string): boolean {
  return ((network.registry.queries.resolveItemDomain(itemId) ?? 0) & FluidDomain) !== 0;
}

function recipeEffect(recipe: RecipeDefinition, itemId: string): string {
  return JSON.stringify([
    recipe.durationSeconds,
    recipe.recipeType,
    recipe.probability ?? 1,
    recipe.powerOutput ?? 0,
    recipe.inputs.map(input => [input.itemId === itemId ? null : input.itemId, input.amount]).sort(),
    recipe.outputs.map(output => output.amount).sort((left, right) => left - right),
    [...(recipe.requiredEnvironmentAnyOf ?? [])].sort(),
    recipe.environmentOutput ?? null,
    recipe.periodicRangeConversion ?? null,
    recipe.outputTarget ?? "device",
  ]);
}
