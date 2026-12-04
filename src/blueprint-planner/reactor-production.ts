import type { EntityDefinition, RecipeChannelDefinition } from "@/domain/registry/types/entity-definition";
import type { RecipeDefinition } from "@/domain/registry/types/recipe-definition";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import { LOGISTICS_KIND } from "@/domain/shared/logistics";
import { hasDomain } from "@/domain/shared/item-domain-flags";
import { isRecipeAvailableByActivity } from "@/shared/registry/activity-availability";
import { isReactorPoolDefinition } from "@/shared/registry/reactor-pools";
import { CONSUMPTION_RECIPE_TAG } from "@/shared/consumption-channel";
import { manualNodeView, matchManualLayoutNodes } from "./manual-constraints";
import { getPlannerPorts, itemLogisticsKind, transportCapacity } from "./geometry";
import { PlannerCandidateError, sumMaterial, type MaterialDemand, type PlannerNetwork, type PlannerNode } from "./model";

const EPSILON = 1e-6;

export interface ReactorProductionChannel {
  readonly sourceNodeId: string;
  readonly channelId: string;
  readonly sourceRecipeId: string;
  readonly recipeId: string;
  readonly cyclesPerMinute: number;
}

interface ReactorProductionPool {
  readonly definitionId: string;
  readonly channels: readonly { readonly sourceNodeId: string; readonly recipeId: string }[];
}

export interface ReactorProductionLayout {
  readonly id: string;
  readonly pools: readonly ReactorProductionPool[];
}

export interface ReactorProductionDomain {
  readonly count: string;
  readonly protectedIds: readonly string[];
  readonly preferred?: ReactorProductionLayout;
}

interface PoolUnit {
  readonly node: PlannerNode;
  readonly recipe: RecipeDefinition;
  readonly variants: readonly RecipeDefinition[];
  readonly cyclesPerMinute: number;
  readonly order: number;
}

interface PoolChannel {
  readonly unit: PoolUnit;
  readonly recipe: RecipeDefinition;
}

interface PoolGroup {
  readonly definition: EntityDefinition;
  readonly channels: readonly PoolChannel[];
}

function recipeSignature(recipe: RecipeDefinition): string {
  const flows = (values: RecipeDefinition["inputs"]) =>
    values.map(({ itemId, amount }) => [itemId, amount] as const).sort(([a], [b]) => a.localeCompare(b));
  return JSON.stringify([recipe.durationSeconds, recipe.recipeType, flows(recipe.inputs), flows(recipe.outputs),
    recipe.outputTarget ?? "device", recipe.probability ?? null, recipe.powerOutput ?? null,
    [...recipe.tags].sort(), [...recipe.requiredEnvironmentAnyOf ?? []].sort(), recipe.environmentOutput ?? null,
    recipe.periodicRangeConversion ?? null, recipe.ownerDeviceId ?? null]);
}

function productionChannels(definition: EntityDefinition): RecipeChannelDefinition[] {
  return definition.recipeChannels.filter(channel => channel.type !== "consumption-channel");
}

function protectedPoolIds(network: PlannerNetwork, explicit: ReadonlySet<string> = new Set()): ReadonlySet<string> {
  const ids = new Set(explicit);
  const manual = network.request.manualLayout;
  if (!manual?.enabled) return ids;
  // AI-CORRECTION 2026-12-04：型号或配方预摆由成组后的物理实体匹配，冻结档仍保留身份。
  // Original code: for (const entry of [...manual.placements, ...manual.boundary.assignments]) ids.add(entry.referenceNode.id);
  for (const entry of manual.boundary.assignments) ids.add(entry.referenceNode.id);
  if (manual.mode === "topology") for (const entry of manual.placements) ids.add(entry.referenceNode.id);
  for (const entry of manual.facilities) ids.add(entry.id);
  // AI-CORRECTION 2026-12-04：冻结清单的确认身份和真实连接均受保护。
  // Original code:
  // if (manual.mode === "topology") for (const edge of manual.preparation.connections) {
  //   ids.add(edge.sourceNodeId);
  //   ids.add(edge.targetNodeId);
  // }
  if (manual.mode === "topology") {
    for (const entry of manual.preparation.nodes) ids.add(entry.id);
    for (const edge of manual.preparation.connections) {
      ids.add(edge.sourceNodeId);
      ids.add(edge.targetNodeId);
    }
  }
  return ids;
}

/** 读取实际有配方的生产通道。设备声明和配置共同决定是否属于共池。 */
export function configuredReactorProductionChannels(definition: EntityDefinition, config: Readonly<Record<string, unknown>>) {
  const recipes = config.channelRecipes;
  if (!isReactorPoolDefinition(definition.id) || !recipes || typeof recipes !== "object") return [];
  return productionChannels(definition).flatMap(channel => {
    const recipeId = Reflect.get(recipes, channel.id);
    return typeof recipeId === "string" && recipeId ? [{ channelId: channel.id, recipeId }] : [];
  });
}

function poolUnits(registry: RegistryContract, network: PlannerNetwork, protectedIds: ReadonlySet<string>): PoolUnit[] {
  const { blueprintSource, plan } = network.request;
  if (blueprintSource) return [];
  const reactors = network.nodes.filter(node => node.purpose === "production" && node.recipe
    && isReactorPoolDefinition(node.definition.id) && !protectedIds.has(node.entity.id) && !node.reactorChannels);
  if (!reactors.length) return [];
  const fixed = new Set([
    ...plan.recipes.filter(entry => entry.poolSelection !== "auto").map(entry => entry.recipeId),
    ...plan.supplyPolicies?.flatMap(policy => policy.source === "production" ? [policy.recipeId] : []) ?? [],
  ]);
  const automatic = new Set(plan.recipes.filter(entry => entry.poolSelection === "auto").map(entry => entry.recipeId));
  const recipes = registry.recipeDefinitions.filter(recipe =>
    isReactorPoolDefinition(recipe.machineId) && !recipe.environmentOutput && !recipe.requiredEnvironmentAnyOf?.length
    && !recipe.periodicRangeConversion && recipe.outputTarget !== "warehouse"
    && recipe.probability === undefined && recipe.powerOutput === undefined
    && !recipe.tags.includes("StateControlled") && !recipe.tags.includes(CONSUMPTION_RECIPE_TAG)
    && isRecipeAvailableByActivity(recipe, plan.activeActivityIds));
  const definitions = new Map(reactors.map(node => [node.definition.id, node.definition]));
  const eligible = (recipe: RecipeDefinition) => {
    const definition = definitions.get(recipe.machineId) ?? registry.queries.findEntityDefinition(recipe.machineId);
    return definition && !definition.recipeChannels.some(channel => channel.type === "consumption-channel")
      && !definition.stateMachine && productionChannels(definition).length > 0;
  };
  const variantsByRecipe = new Map<string, readonly RecipeDefinition[]>();
  return reactors.flatMap((node, order) => {
    const recipe = node.recipe!;
    if (!recipes.some(candidate => candidate.id === recipe.id) || !eligible(recipe)) return [];
    const output = recipe.outputs.find(flow => flow.amount > 0);
    const input = recipe.inputs.find(flow => flow.amount > 0);
    const cyclesPerMinute = output ? (sumMaterial(node.outputs).get(output.itemId) ?? 0) / output.amount
      : input ? (sumMaterial(node.inputs).get(input.itemId) ?? 0) / input.amount : 0;
    if (!(cyclesPerMinute > EPSILON)) return [];
    let variants = variantsByRecipe.get(recipe.id);
    if (!variants) {
      const signature = recipeSignature(recipe);
      variants = [recipe, ...automatic.has(recipe.id) && !fixed.has(recipe.id)
        ? recipes.filter(other => other.machineId !== recipe.machineId && eligible(other) && recipeSignature(other) === signature)
          .sort((a, b) => a.id.localeCompare(b.id))
        : []];
      variantsByRecipe.set(recipe.id, variants);
    }
    return [{ node, recipe, variants, cyclesPerMinute, order }];
  });
}

function groupAnchor(group: PoolGroup): PoolUnit {
  return group.channels.reduce((first, entry) => entry.unit.order < first.order ? entry.unit : first, group.channels[0]!.unit);
}

function poolLayout(groups: readonly PoolGroup[]): ReactorProductionLayout | undefined {
  const changed = groups.filter(group => group.channels.length > 1
    || group.channels[0]!.recipe.id !== group.channels[0]!.unit.recipe.id);
  if (!changed.length) return undefined;
  const pools = [...changed].sort((a, b) => groupAnchor(a).order - groupAnchor(b).order).map(({ definition, channels }) => ({
    definitionId: definition.id,
    channels: channels.map(({ unit, recipe }) => ({ sourceNodeId: unit.node.entity.id, recipeId: recipe.id })),
  }));
  return { id: layoutId(pools), pools };
}

function layoutId(pools: readonly ReactorProductionPool[]): string {
  return JSON.stringify(pools.map(pool => [pool.definitionId, pool.channels.map(channel => [channel.sourceNodeId, channel.recipeId])]));
}

function canInsert(group: PoolGroup, recipe: RecipeDefinition): boolean {
  return group.definition.id === recipe.machineId && group.channels.length < productionChannels(group.definition).length
    && !group.channels.some(channel => channel.recipe.id === recipe.id);
}

/** 按共享库存逐物料抵扣，只有同一实际库存组中的产料与用料能够互相抵消。 */
function poolNode(registry: RegistryContract, group: PoolGroup): PlannerNode | undefined {
  const { definition, channels } = group;
  const definitions = productionChannels(definition);
  if (channels.length > definitions.length || new Set(channels.map(channel => channel.recipe.id)).size !== channels.length) return undefined;
  const buffers = new Map<string, Map<string, number>>();
  const config: Record<string, unknown> = { channelRecipes: Object.fromEntries(channels.map(({ recipe }, index) => [definitions[index]!.id, recipe.id])) };
  const automaticMode = definition.recipeChannelBehavior?.automaticModeConfigKey;
  if (automaticMode !== undefined) config[automaticMode] = false;
  definition.recipeChannels.forEach((channel, index) => {
    if (channel.type !== "consumption-channel") config[`recipeChannels[${index}].manualRecipeOnly`] = true;
  });
  if (definition.blockageAutoClearance && channels.length > 1) config[definition.blockageAutoClearance.enabledConfigKey] = false;
  const anchor = groupAnchor(group).node;
  const entity = { ...anchor.entity, definitionId: definition.id, config };
  const applyBatch = (flows: RecipeDefinition["inputs"], groupIds: readonly string[], cyclesPerMinute: number) => {
    if (!flows.length) return true;
    const storage = groupIds.length === 1 ? definition.storageSlotGroups.find(group => group.id === groupIds[0]) : undefined;
    if (!storage || storage.splitLinkType === "share-cap") return false;
    const totals = new Map<string, number>();
    for (const { itemId, amount } of flows) totals.set(itemId, (totals.get(itemId) ?? 0) + amount);
    // Dense 在同一库存组中让一件物料只占一个槽，整批原料/成品须能各自就位。
    const slots = storage.slots;
    const items = [...totals].map(([itemId, amount]) => slots.flatMap((slot, index) =>
      hasDomain(slot.itemFilterType ?? storage.kind, registry.queries.resolveItemDomain(itemId) ?? 0)
        && (slot.lock === null || slot.lock === itemId) && slot.capacity >= Math.abs(amount) ? [index] : []));
    const assign = (index: number, used: ReadonlySet<number>): boolean => index === items.length
      || items[index]!.some(slot => !used.has(slot) && assign(index + 1, new Set([...used, slot])));
    if (!assign(0, new Set())) return false;
    const balance = buffers.get(storage.id) ?? new Map<string, number>();
    for (const [itemId, amount] of totals) balance.set(itemId, (balance.get(itemId) ?? 0) + amount * cyclesPerMinute);
    buffers.set(storage.id, balance);
    return true;
  };
  for (const [index, { unit, recipe }] of channels.entries()) {
    if (recipe.machineId !== definition.id || unit.cyclesPerMinute > 60 / recipe.durationSeconds + EPSILON) return undefined;
    const channel = definitions[index]!;
    if (!applyBatch(recipe.inputs, channel.ingredientStorageGroupIds, -unit.cyclesPerMinute)
      || !applyBatch(recipe.outputs, channel.productStorageGroupIds, unit.cyclesPerMinute)) return undefined;
  }
  const inputs: MaterialDemand[] = [], outputs: MaterialDemand[] = [];
  for (const [storageGroupId, balance] of buffers) {
    for (const [itemId, rate] of balance) if (Math.abs(rate) > EPSILON) {
      (rate > 0 ? outputs : inputs).push({ itemId, perMinute: Math.abs(rate), storageGroupIds: [storageGroupId] });
    }
  }
  for (const direction of ["input", "output"] as const) {
    const flows = direction === "input" ? inputs : outputs;
    const ports = new Map<string, ReturnType<typeof getPlannerPorts>[number]>();
    const required = new Map<string, number>();
    for (const flow of flows) {
      const kind = itemLogisticsKind(registry, flow.itemId);
      const capacity = transportCapacity(kind);
      const candidates = getPlannerPorts(registry, entity, definition, direction, flow.itemId, flow.storageGroupIds);
      if (candidates.length * capacity + EPSILON < flow.perMinute) return undefined;
      for (const port of candidates) ports.set(`${port.groupIndex}/${port.portIndex}`, port);
      // 管道接法为单物料，传送带可混载；按净流计算所需运力。
      const load = kind === LOGISTICS_KIND.pipe ? Math.ceil((flow.perMinute - EPSILON) / capacity) : flow.perMinute / capacity;
      required.set(kind, (required.get(kind) ?? 0) + load);
    }
    if ([...required].some(([kind, lanes]) => lanes > [...ports.values()].filter(port => port.kind === kind).length + EPSILON)) return undefined;
  }
  return { entity, definition, recipe: channels[0]!.recipe, purpose: "production", inputs, outputs,
    reactorChannels: channels.map(({ unit, recipe }, index) => ({ sourceNodeId: unit.node.entity.id,
      channelId: definitions[index]!.id, sourceRecipeId: unit.recipe.id, recipeId: recipe.id, cyclesPerMinute: unit.cyclesPerMinute })) };
}

function sharedStoragePressure(group: PoolGroup): number {
  const items = new Set(group.channels.flatMap(({ recipe }) => [...recipe.inputs, ...recipe.outputs].map(flow => flow.itemId)));
  const slots = group.definition.storageSlotGroups.reduce((count, storage) => count + storage.slots.length, 0);
  // 库存归零后槽位会被其他物料使用，物料并集只用于优先顺序。
  return Math.max(0, items.size - slots);
}

function singleton(registry: RegistryContract, unit: PoolUnit, recipe: RecipeDefinition): PoolGroup {
  return { definition: registry.queries.findEntityDefinition(recipe.machineId)!, channels: [{ unit, recipe }] };
}

/** 优先用占地较小且槽位压力较低的池合并配方；不预遍历组合目录。 */
function preferredLayout(registry: RegistryContract, units: readonly PoolUnit[]): ReactorProductionLayout | undefined {
  const groups: PoolGroup[] = [];
  for (const unit of units) {
    const possibilities = groups.flatMap((group, index) => {
      const combinations = unit.variants.flatMap((recipe) => {
        // 开始合并时可以切换锚点的池型，之后仍可通过完整分支选择其他型与顺序。
        const existing = group.channels.map(channel => channel.unit.variants.find(variant => variant.machineId === recipe.machineId));
        if (existing.some(variant => variant === undefined) || existing.some(variant => variant!.id === recipe.id)) return [];
        const target = registry.queries.findEntityDefinition(recipe.machineId)!;
        if (group.channels.length >= productionChannels(target).length) return [];
        const candidate = { definition: target, channels: [
          ...group.channels.map((channel, at) => ({ unit: channel.unit, recipe: existing[at]! })), { unit, recipe },
        ] };
        return poolNode(registry, candidate) ? [{ index, group: candidate }] : [];
      });
      return combinations;
    });
    possibilities.sort((a, b) => sharedStoragePressure(a.group) - sharedStoragePressure(b.group)
      || a.group.definition.footprint.width * a.group.definition.footprint.height
        - b.group.definition.footprint.width * b.group.definition.footprint.height);
    const merged = possibilities[0];
    if (merged) groups[merged.index] = merged.group;
    else groups.push(singleton(registry, unit, unit.recipe));
  }
  return poolLayout(groups) ?? units.flatMap(unit => unit.variants.slice(1).map(recipe => singleton(registry, unit, recipe)))
    .map(group => poolNode(registry, group) && poolLayout([group])).find(layout => layout !== undefined);
}

// 每个早于当前实例的通道至多贡献两个插入位置（其自身及所属池的尾部）。
function radix(unit: PoolUnit, position: number): bigint {
  return BigInt(unit.variants.length) * BigInt(2 * position + 1);
}

function hasLayoutChoice(registry: RegistryContract, units: readonly PoolUnit[]): boolean {
  return units.some((unit, index) => unit.variants.length > 1 || units.slice(0, index).some(other =>
    unit.variants.some(recipe => other.variants.some(variant => canInsert(singleton(registry, other, variant), recipe)))));
}

export function createReactorProductionDomain(registry: RegistryContract, network: PlannerNetwork,
  protectedIds: ReadonlySet<string> = new Set()): ReactorProductionDomain {
  const pinned = protectedPoolIds(network, protectedIds);
  const units = poolUnits(registry, network, pinned);
  if (!hasLayoutChoice(registry, units)) return { count: "1", protectedIds: [...pinned] };
  // Original code: const preferred = preferredLayout(registry, units);
  const compact = preferredLayout(registry, units);
  const preferred = compact && (reactorPlacements(network).length ? compatibleReactorLayout(registry, network, compact) : compact);
  const count = units.reduce((size, unit, index) => size * radix(unit, index), 1n) + (preferred ? 2n : 1n);
  return { count: String(count), protectedIds: [...pinned], ...(preferred && { preferred }) };
}

function* insertionChoices(registry: RegistryContract, groups: readonly PoolGroup[], unit: PoolUnit) {
  for (const recipe of unit.variants) {
    yield [...groups, singleton(registry, unit, recipe)];
    for (const [index, group] of groups.entries()) {
      if (!canInsert(group, recipe)) continue;
      for (let at = 0; at <= group.channels.length; at++) yield groups.map((entry, current) => current === index ? {
        ...entry, channels: [...entry.channels.slice(0, at), { unit, recipe }, ...entry.channels.slice(at)],
      } : entry);
    }
  }
}

/** 0 是既有分池。无效进位留给调度器快速结算，合法分组无需在启动时全部物化。 */
export function reactorProductionLayoutAt(registry: RegistryContract, network: PlannerNetwork,
  domain: ReactorProductionDomain, index: bigint): ReactorProductionLayout | null | undefined {
  if (index === 0n) return null;
  if (index < 0n || index >= BigInt(domain.count)) return undefined;
  if (index === 1n && domain.preferred) return domain.preferred;
  let ordinal = index - (domain.preferred ? 2n : 1n);
  const units = poolUnits(registry, network, protectedPoolIds(network, new Set(domain.protectedIds)));
  let groups: readonly PoolGroup[] = [];
  for (const [position, unit] of units.entries()) {
    const base = radix(unit, position);
    const digit = Number(ordinal % base);
    ordinal /= base;
    let choice = 0;
    let selected: readonly PoolGroup[] | undefined;
    for (const candidate of insertionChoices(registry, groups, unit)) {
      if (choice++ === digit) { selected = candidate; break; }
    }
    if (!selected) return undefined;
    groups = selected;
  }
  const layout = poolLayout(groups);
  if (!layout || layout.id === domain.preferred?.id) return undefined;
  // AI-CORRECTION 2026-12-04：完整分支必须能把每个预摆绑定分配给不同的实体。
  // Original code:
  // return groups.every(group => group.channels.length === 1 && group.channels[0]!.recipe.id === group.channels[0]!.unit.recipe.id
  //   || poolNode(registry, group)) ? layout : undefined;
  if (reactorPlacements(network).length) return compatibleReactorLayout(registry, network, layout);
  return groups.every(group => group.channels.length === 1 && group.channels[0]!.recipe.id === group.channels[0]!.unit.recipe.id
    || poolNode(registry, group)) ? layout : undefined;
}

/** 迁移比较每次加入一个源实例后的前缀，直接反算旧成品在当前目录中的索引。 */
export function reactorProductionIndexForLayout(registry: RegistryContract, network: PlannerNetwork,
  layout: ReactorProductionLayout): string {
  const domain = createReactorProductionDomain(registry, network);
  if (domain.preferred?.id === layout.id) return "1";
  const units = poolUnits(registry, network, new Set(domain.protectedIds));
  const byId = new Map(units.map(unit => [unit.node.entity.id, unit]));
  const included = new Set<string>();
  let ordinal = domain.preferred ? 2n : 1n;
  let multiplier = 1n;
  let groups: readonly PoolGroup[] = [];
  for (const [position, unit] of units.entries()) {
    included.add(unit.node.entity.id);
    const prefix = layout.pools.map(pool => ({ ...pool,
      channels: pool.channels.filter(channel => included.has(channel.sourceNodeId)),
    })).filter(pool => pool.channels.length > 1 || pool.channels.length === 1
      && pool.channels[0]!.recipeId !== byId.get(pool.channels[0]!.sourceNodeId)?.recipe.id);
    const firstUnit = (pool: ReactorProductionPool) => Math.min(...pool.channels.map(channel => byId.get(channel.sourceNodeId)!.order));
    const expected = layoutId(prefix.sort((left, right) => firstUnit(left) - firstUnit(right)));
    let digit = 0;
    let selected: readonly PoolGroup[] | undefined;
    for (const candidate of insertionChoices(registry, groups, unit)) {
      if ((poolLayout(candidate)?.id ?? "[]") === expected) { selected = candidate; break; }
      digit++;
    }
    if (!selected) throw new PlannerCandidateError("历史共池布局无法在当前分组目录表示。");
    groups = selected;
    ordinal += BigInt(digit) * multiplier;
    multiplier *= radix(unit, position);
  }
  if (poolLayout(groups)?.id !== layout.id || reactorProductionLayoutAt(registry, network, domain, ordinal)?.id !== layout.id) {
    throw new PlannerCandidateError("历史共池布局与当前分组目录不一致。");
  }
  return ordinal.toString();
}

function reactorPlacements(network: PlannerNetwork) {
  const manual = network.request.manualLayout;
  return manual?.enabled && manual.mode !== "topology"
    ? manual.placements.filter(entry => isReactorPoolDefinition(entry.referenceNode.definitionId)) : [];
}

function compatibleReactorLayout(registry: RegistryContract, network: PlannerNetwork, layout: ReactorProductionLayout): ReactorProductionLayout | undefined {
  try {
    materializeReactorProductionLayout(registry, network, layout);
    return layout;
  } catch (error) {
    if (!(error instanceof PlannerCandidateError)) throw error;
    return undefined;
  }
}

// Original code: export function applyReactorProductionLayout(registry: RegistryContract, network: PlannerNetwork, layout: ReactorProductionLayout): void {
function materializeReactorProductionLayout(registry: RegistryContract, network: PlannerNetwork, layout: ReactorProductionLayout): PlannerNode[] {
  const available = new Map(poolUnits(registry, network, protectedPoolIds(network)).map(unit => [unit.node.entity.id, unit]));
  const consumed = new Set<string>();
  const replacements = new Map<string, PlannerNode>();
  if (!layout.pools.length || layout.id !== layoutId(layout.pools)) throw new PlannerCandidateError("反应池生产分组身份无效。");
  for (const pool of layout.pools) {
    const definition = registry.queries.findEntityDefinition(pool.definitionId);
    if (!definition || !isReactorPoolDefinition(definition.id) || !pool.channels.length) {
      throw new PlannerCandidateError("反应池生产分组设备无效。");
    }
    const channels = pool.channels.map(({ sourceNodeId, recipeId }) => {
      const unit = available.get(sourceNodeId);
      const recipe = unit?.variants.find(variant => variant.id === recipeId && variant.machineId === definition.id);
      if (!unit || !recipe || consumed.has(sourceNodeId)) throw new PlannerCandidateError("反应池生产分组的配方或负荷来源无效。");
      consumed.add(sourceNodeId);
      return { unit, recipe };
    });
    const group = { definition, channels };
    const node = poolNode(registry, group);
    if (!node) throw new PlannerCandidateError("反应池生产分组超过通道、库存或端口容量。");
    replacements.set(node.entity.id, node);
  }
  // Original code:
  // network.nodes.splice(0, network.nodes.length, ...network.nodes.flatMap(node => {
  //   const replacement = replacements.get(node.entity.id);
  //   return replacement ? [replacement] : consumed.has(node.entity.id) ? [] : [node];
  // }));
  const nodes = network.nodes.flatMap(node => {
    const replacement = replacements.get(node.entity.id);
    return replacement ? [replacement] : consumed.has(node.entity.id) ? [] : [node];
  });
  const manual = network.request.manualLayout;
  const placements = reactorPlacements(network);
  if (placements.length) {
    const reactors = nodes.filter(node => isReactorPoolDefinition(node.definition.id));
    const matching = matchManualLayoutNodes(reactors.map(manualNodeView), placements, manual!.mode, 0, reactors);
    if (matching.issues.length) throw new PlannerCandidateError("该共池分组无法给每个预摆反应池分配独立设备。");
  }
  return nodes;
}

export function applyReactorProductionLayout(registry: RegistryContract, network: PlannerNetwork, layout: ReactorProductionLayout): void {
  const nodes = materializeReactorProductionLayout(registry, network, layout);
  network.nodes.splice(0, network.nodes.length, ...nodes);
  network.reactorProductionLayout = layout;
}
