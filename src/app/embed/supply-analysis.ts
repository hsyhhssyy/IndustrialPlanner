import { CHEAT_SOURCE_STORAGE_GROUP_ID, getCheatSourceBatchLimit } from "@/shared/cheat-source";
import type { WorldDocument, WorldEntity } from "@/domain/document/world-document";
// AI-REMOVED 2026-12-10:
// Reason: 准入口最小可通行速率由设备窗口策略决定。
// Trigger: 作弊口每分钟速率 1 即可通行。
// Evidence: 固定常量仅适用于普通准入口。
// Replacement: resolveAdmissionRateWindow。
// Risk: Low
// Human Review: Required
// Original code:
// import { ADMISSION_RATE_WINDOWS_PER_MINUTE } from "@/domain/registry";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import { resolveBaseBuiltinEntities } from "@/domain/registry/types/base-definition";
import type { EntityAcceptRuleDefinition, EntityDefinition, PortGroupDefinition, StorageSlotDefinition } from "@/domain/registry/types/entity-definition";
import type { RecipeDefinition } from "@/domain/registry/types/recipe-definition";
import type { GridEdge, GridPoint } from "@/domain/shared/grid";
import { FluidDomain, ItemDomainFlag, resolveRecipeItemDomainFlags } from "@/domain/shared/item-domain-flags";
import {
  DARK_PIPE_OUTLET_STORAGE_GROUP_ID,
  DARK_PIPE_SLOT_ID,
  resolveDarkPipeRole,
} from "@/shared/dark-pipe-link";
import { getRotatedGridFootprint } from "@/shared/geometry/grid";
import { resolveEntityGridGeometry } from "@/shared/geometry/entity-grid-geometry";
import { resolveRotatedPortGeometry } from "@/shared/geometry/port";
import { findDirectPortConnections } from "@/shared/port-connections";
import { isItemAvailableByActivity, isRecipeAvailableByActivity } from "@/shared/registry/activity-availability";
import { readAdmissionRule, resolveAdmissionRateWindow } from "@/shared/registry/admission-rule";
import { isManualRecipeChannel, isRecipeAvailableInChannel } from "@/shared/registry/recipe-channel-eligibility";
import { isAutomaticRecipeChannelMode } from "@/shared/recipe-channel-behavior";
import { isLocalSlotLink } from "@/shared/slot-link";
import type { SupplyDevice, SupplyNetwork, SupplyPort } from "./supply-network";
import { analyzePlantStarts, type EmbedPlantStart } from "./supply-plant-start";

export interface EmbedFluidSupplyTarget {
  readonly kind: "fluid";
  readonly entityId: string;
  readonly portId: string;
  readonly position: GridPoint;
  readonly edge: GridEdge;
  readonly sourcePosition: GridPoint;
  readonly sourceEdge: GridEdge;
  readonly darkPipeOutlet?: true;
  readonly status: "automatic" | "ambiguous";
  readonly automaticItemId: string | null;
  readonly itemIds: readonly string[];
}

export interface EmbedPlantSupplySlot {
  readonly groupId: string;
  readonly slotId: string;
  readonly configPath: string;
  readonly capacity: number;
  readonly itemIds: readonly string[];
  readonly initialItemId: string | null;
  readonly initialCount: number;
  readonly ignoreStock: boolean;
}

export interface EmbedPlantSupplyTarget {
  readonly kind: "plant";
  readonly entityId: string;
  readonly position: GridPoint;
  readonly itemIds: readonly string[];
  readonly slots: readonly EmbedPlantSupplySlot[];
}

export interface EmbedSupplyAnalysis {
  readonly fluid: readonly EmbedFluidSupplyTarget[];
  readonly plants: readonly EmbedPlantSupplyTarget[];
  readonly plantStarts?: readonly EmbedPlantStart[];
}

// AI-REMOVED 2026-11-28:
// Reason: 流体和植物分析需要共用同一组真实端口与设备契约。
// Trigger: 只读蓝图植物闭环启动分析同时追踪带、管和生产通道。
// Evidence: 上方已引用 supply-network 的共享定义。
// Replacement: ./supply-network.ts。
// Risk: Low。
// Human Review: Required
//
// Original code:
// interface SupplyPort extends DirectPort {
//   readonly edge: GridEdge;
//   readonly groups: readonly string[];
//   readonly allowed: ReadonlySet<string>;
//   readonly selectedItemId: string | null;
// }
// interface SupplyDevice {
//   readonly entity: WorldEntity;
//   readonly definition: EntityDefinition;
//   readonly ports: readonly SupplyPort[];
//   readonly recipes: ReadonlyMap<string, readonly RecipeDefinition[]>;
// }

interface StorageDemand {
  readonly key: string;
  readonly items: ReadonlySet<string>;
}

type DemandByPort = Map<SupplyPort, readonly StorageDemand[]>;

export function analyzeEmbedSupply(
  document: WorldDocument,
  registry: RegistryContract,
  activeActivityIds: readonly string[] = [],
): EmbedSupplyAnalysis {
  const itemById = new Map(registry.itemDefinitions
    .filter(item => isItemAvailableByActivity(item, activeActivityIds)).map(item => [item.id, item]));
  const itemIds = [...itemById.keys()];
  const fluidIds = itemIds.filter(itemId => ((registry.queries.resolveItemDomain(itemId) ?? 0) & FluidDomain) !== 0);
  const includeSolid = document.entityOrder.some(id => document.entities[id]?.definitionId === "seedcol_1");
  const portItemIds = includeSolid ? itemIds : fluidIds;
  const allowedItemsCache = new Map<string, ReadonlySet<string>>();
  const devices = new Map<string, SupplyDevice>();
  const builtins = resolveBaseBuiltinEntities({ baseDefinitions: registry.baseDefinitions, baseId: document.baseId });
  const builtinIds = new Set(builtins.map(entity => entity.id));
  for (const entity of [...builtins, ...document.entityOrder.filter(id => !builtinIds.has(id)).map(id => document.entities[id])]) {
    if (!entity) continue;
    const definition = registry.queries.findEntityDefinition(entity.definitionId);
    if (!definition) continue;
    const recipes = findChannelRecipes(entity, definition, registry, activeActivityIds);
    const ports = readPorts(entity, definition, portItemIds, registry, allowedItemsCache, includeSolid);
    devices.set(entity.id, { entity, definition, ports, recipes });
  }

  const plants = [...devices.values()].flatMap(device => device.definition.id === "seedcol_1" && !builtinIds.has(device.entity.id)
    ? [readPlantTarget(device, registry, itemById, activeActivityIds, document)] : []);
  const ports = [...devices.values()].flatMap(device => device.ports);
  const next = new Map<SupplyPort, SupplyPort[]>();
  const previous = new Map<SupplyPort, SupplyPort[]>();
  const incoming = new Set<SupplyPort>();
  const demands: DemandByPort = new Map();
  const existing = new Map<SupplyPort, Set<string>>();
  const connect = (from: SupplyPort, to: SupplyPort) => {
    const successors = next.get(from) ?? [];
    successors.push(to);
    next.set(from, successors);
    if (includeSolid) {
      const predecessors = previous.get(to) ?? [];
      predecessors.push(from);
      previous.set(to, predecessors);
    }
  };
  const isLogistics = (deviceId: string) =>
    registry.queries.isGeneralLogisticsDevice(devices.get(deviceId)!.definition.id);
  for (const { sourcePort, targetPort } of findDirectPortConnections(ports, isLogistics)) {
    // 相邻的真实上游即使目前不产出，也不能伪装成图外开口。
    incoming.add(targetPort);
    connect(sourcePort, targetPort);
  }
  const bounds = includeSolid ? resolveEntityGridGeometry({
    entities: [...devices.values()].filter(device => !builtinIds.has(device.entity.id)).map(device => device.entity),
    entityDefinitionMap: new Map(registry.entityDefinitions.map(definition => [definition.id, definition])),
  })?.boundingBox : undefined;
  const linkedGroups = new Map<string, Set<string>>();
  if (includeSolid) {
    for (const link of document.slotLinks) {
      for (const endpoint of [link.source, link.target]) {
        if (endpoint.baseId !== undefined && endpoint.baseId !== document.baseId) continue;
        const groups = linkedGroups.get(endpoint.entityId) ?? new Set<string>();
        groups.add(endpoint.storageSlotGroupId);
        linkedGroups.set(endpoint.entityId, groups);
      }
    }
  }
  const network: SupplyNetwork = {
    devices, next, previous, incoming, isLogistics, registry,
    isOpenSupplyPort: port => {
      if (incoming.has(port)) return false;
      const device = devices.get(port.deviceId)!;
      const { x, y } = port.outsideGridPoint;
      const outside = bounds === undefined || x < bounds.left || y < bounds.top
        || x >= bounds.left + bounds.width || y >= bounds.top + bounds.height;
      // 汇流器在版图内部有已接入支路时，额外的闲置侧口不代表一条被裁断的线路。
      return outside || registry.queries.resolveLogisticsRole(device.definition.id) !== "converger"
        || !device.ports.some(other => other.isPipe === port.isPipe && incoming.has(other));
    },
    groupAccepts: (device, groupId, itemId) => groupAccepts(device, groupId, itemId, registry),
    groupHasConfiguredSupply: (device, groupId) =>
      linkedGroups.get(device.entity.id)?.has(groupId) === true || hasConfiguredStock(device, groupId),
  };

  for (const device of devices.values()) {
    const inputs = device.ports.filter(port => port.direction === "input");
    const outputs = device.ports.filter(port => port.direction === "output");
    const role = resolveDarkPipeRole(device.definition.id);
    if (isLogistics(device.entity.id)) {
      for (const input of inputs) {
        for (const output of outputs) {
          if (isTransportRoute(device, input, output, registry)) connect(input, output);
        }
      }
    } else if (role === null) {
      for (const input of inputs.filter(port => port.isPipe)) {
        const targets = input.groups.flatMap(group => {
          const items = channelItems(device, { ...input, groups: [group] }, "input", fluidIds, registry);
          return items.size > 0 ? [{ key: JSON.stringify([device.entity.id, group]), items }] : [];
        });
        if (targets.length > 0) demands.set(input, targets);
      }
      for (const output of outputs) {
        if (output.isPipe) addInventoryEvidence(existing, output, channelItems(device, output, "output", fluidIds, registry));
        // 直连缓存的双向端口只沿自己的存储槽组传输。
        for (const input of inputs) {
          if (input.groups.some(group => output.groups.includes(group))) connect(input, output);
        }
      }
    }
    for (const output of outputs) {
      addInventoryEvidence(existing, output, configuredStock(device, output.groups));
    }
    // 已有原生输入缓存可供应所在设备，有限库存也应阻止自动补料。
    for (const input of inputs) {
      addInventoryEvidence(existing, input, configuredStock(device, input.groups));
    }
  }

  const linkedDarkOutlets = new Set<string>();
  for (const link of document.slotLinks) {
    if (link.linkType !== "share-all" || !isLocalSlotLink(link, document.baseId)) continue;
    const receiver = devices.get(link.source.entityId);
    if (!receiver) continue;
    const receiverRole = resolveDarkPipeRole(receiver.definition.id);
    const outputs = receiver.ports.filter(port => port.direction === "output"
      && (port.groups.includes(link.source.storageSlotGroupId)
        || (receiverRole === "outlet" && link.source.storageSlotGroupId === DARK_PIPE_OUTLET_STORAGE_GROUP_ID)));
    const supplier = devices.get(link.target.entityId);
    const warehouse = link.target.entityId === "warehouse" || link.target.entityId.startsWith("warehouse:");
    if (receiverRole === "outlet" && outputs.length > 0) linkedDarkOutlets.add(receiver.entity.id);
    for (const output of outputs) {
      if (warehouse) addInventoryEvidence(existing, output, [link.target.slotId]);
      if (!supplier) continue;
      for (const input of supplier.ports) {
        if (input.direction === "input" && input.groups.includes(link.target.storageSlotGroupId)) connect(input, output);
      }
      const donorPort = {
        ...output, groups: [link.target.storageSlotGroupId],
      };
      addInventoryEvidence(existing, output, configuredStock(supplier, donorPort.groups, link.target.slotId));
      addInventoryEvidence(existing, output, channelItems(supplier, donorPort, "output", fluidIds, registry));
    }
  }

  const carried = traceInventory(existing, next, demands);
  const openPorts = ports.filter(port => {
    if (!port.isPipe) return false;
    const device = devices.get(port.deviceId)!;
    if (builtinIds.has(port.deviceId)) return false;
    const definitions = registry.queries;
    if (port.direction === "output") {
      return resolveDarkPipeRole(device.definition.id) === "outlet"
        && !linkedDarkOutlets.has(device.entity.id) && (next.get(port)?.length ?? 0) > 0;
    }
    // 汇流器侧面的闲置口不会被当作蓝图裁断的供给点。
    return !incoming.has(port) && (definitions.isPipe(device.definition.id)
      || definitions.resolveLogisticsRole(device.definition.id) === "admission")
      && (next.get(port)?.length ?? 0) > 0;
  });
  const occupants = indexPortFootprints(devices, openPorts);
  const inputPortCounts = new Map<string, number>();
  for (const port of ports) {
    if (port.direction !== "input") continue;
    const key = inputPortKey(port);
    inputPortCounts.set(key, (inputPortCounts.get(key) ?? 0) + 1);
  }
  const traced = openPorts.flatMap(port => {
    const sourcePosition = port.direction === "input" ? port.outsideGridPoint : port.insideGridPoint;
    const sourceEdge = port.direction === "input" ? opposite(port.edge) : port.edge;
    // 单个隐藏物理输出不得同时连到同坐标、同方向的另一个真实输入。
    if (port.direction === "input" && (inputPortCounts.get(inputPortKey(port)) !== 1
      || occupants.has(positionKey(sourcePosition)))) return [];
    const demand = traceOpenPort(port, next, demands, carried);
    return demand.size > 0 ? [{ port, sourcePosition, sourceEdge, demand }] : [];
  });
  const darkSupplyByEntity = new Map<string, (typeof traced)[number]>();
  const logicalSources = traced.filter(source => {
    if (source.port.direction === "input") return true;
    const existing = darkSupplyByEntity.get(source.port.deviceId);
    if (existing === undefined) {
      darkSupplyByEntity.set(source.port.deviceId, source);
      return true;
    }
    // 多个物理出口共享真实暗管运输槽，合并为一个可分享的逻辑供给位置。
    for (const [key, items] of source.demand) {
      const combined = existing.demand.get(key) ?? new Set<string>();
      for (const item of items) combined.add(item);
      existing.demand.set(key, combined);
    }
    return false;
  });
  const sourceCounts = new Map<string, number>();
  for (const { demand } of logicalSources) {
    for (const sink of demand.keys()) sourceCounts.set(sink, (sourceCounts.get(sink) ?? 0) + 1);
  }
  const fluid: EmbedFluidSupplyTarget[] = logicalSources.map(({ port, sourcePosition, sourceEdge, demand }) => {
    const itemIds = [...new Set([...demand.values()].flatMap(items => [...items]))].sort();
    const automatic = itemIds.length === 1
      && [...demand].every(([sink, items]) => items.size > 0
        && (port.admissionItemId === itemIds[0] || sourceCounts.get(sink) === 1));
    return {
      kind: "fluid", entityId: port.deviceId, portId: port.direction === "output"
        ? `${DARK_PIPE_OUTLET_STORAGE_GROUP_ID}/${DARK_PIPE_SLOT_ID}` : `${port.portGroupId}/${port.portDefinitionId}`,
      position: port.insideGridPoint, edge: port.edge, sourcePosition, sourceEdge, itemIds,
      ...(port.direction === "output" && { darkPipeOutlet: true as const }),
      status: automatic ? "automatic" : "ambiguous", automaticItemId: automatic ? itemIds[0]! : null,
    };
  });
  const plantStarts = includeSolid ? analyzePlantStarts(document, network, plants) : [];
  return { fluid, plants, ...(plantStarts.length > 0 && { plantStarts }) };
}

function findChannelRecipes(
  entity: WorldEntity,
  definition: EntityDefinition,
  registry: RegistryContract,
  activities: readonly string[],
): ReadonlyMap<string, readonly RecipeDefinition[]> {
  const recipes = registry.queries.findRecipeDefinitionsByMachineScope(definition.id)
    .filter(recipe => isRecipeAvailableByActivity(recipe, activities));
  const selections = entity.config.channelRecipes as Record<string, unknown> | undefined;
  const behavior = definition.recipeChannelBehavior;
  const automatic = behavior?.automaticModeConfigKey === undefined ? undefined
    : isAutomaticRecipeChannelMode(behavior, entity.config);
  return new Map(definition.recipeChannels.map(channel => {
    const configured = selections?.[channel.id];
    const available = recipes.filter(recipe =>
      isRecipeAvailableInChannel(recipe, channel.id, definition.recipeChannels, definition.id));
    return [channel.id, typeof configured === "string"
      ? available.filter(recipe => recipe.id === configured)
      : isManualRecipeChannel(channel, automatic) ? [] : available];
  }));
}

function readPorts(
  entity: WorldEntity, definition: EntityDefinition, itemIds: readonly string[], registry: RegistryContract,
  allowedItemsCache: Map<string, ReadonlySet<string>>, includeSolid: boolean,
): SupplyPort[] {
  const rateWindow = resolveAdmissionRateWindow(definition, registry.queries);
  return definition.portGroups.flatMap((group, groupIndex) => {
    if (!includeSolid && !group.isPipe) return [];
    const groups = definition.portStorageBindings.filter(binding => binding.portGroupId === group.id)
      .map(binding => binding.storageSlotGroupId);
    return group.ports.flatMap((port, portIndex) => {
      const path = `portGroups[${groupIndex}].ports[${portIndex}]`;
      const rule = entity.config[`${path}.acceptRule`] as EntityAcceptRuleDefinition | undefined ?? port.acceptRule;
      const admission = readAdmissionRule(
        entity.config[`${path}.admissionRule`] ?? port.admissionRule,
        rateWindow,
      );
      const { cell, edge, delta } = resolveRotatedPortGeometry({ footprint: definition.footprint, port, rotation: entity.rotation });
      const position = { x: entity.position.x + cell.x, y: entity.position.y + cell.y };
      const directions = group.direction === "bidirectional" ? ["input", "output"] as const : [group.direction];
      return directions.map((direction): SupplyPort => {
        const admissionItemId = direction === "input" ? admission?.itemId ?? null : null;
        const selectedItemId = admissionItemId ?? (rule.base.kind === "item" ? rule.base.itemId : null);
        const closedSolidAdmission = !group.isPipe && admissionItemId !== null
          && (admission?.limit === 0 || (admission?.perMinuteLimit != null
            && admission.perMinuteLimit < rateWindow.windowsPerMinute));
        const filterKey = JSON.stringify([group.kind, rule, admissionItemId, closedSolidAdmission]);
        let allowed = allowedItemsCache.get(filterKey);
        if (allowed === undefined) {
          allowed = new Set(itemIds.filter(item => !closedSolidAdmission && portAllows(group, rule, item, registry)
            && (admissionItemId === null || admissionItemId === item)));
          allowedItemsCache.set(filterKey, allowed);
        }
        return {
          deviceId: entity.id, portGroupId: group.id, portDefinitionId: port.id,
          direction, isPipe: group.isPipe, insideGridPoint: position,
          outsideGridPoint: { x: position.x + delta.x, y: position.y + delta.y },
          edge, groups, selectedItemId, admissionItemId, allowed,
        };
      });
    });
  });
}

function portAllows(
  group: PortGroupDefinition, rule: EntityAcceptRuleDefinition, itemId: string, registry: RegistryContract,
): boolean {
  const flags = registry.queries.resolveItemDomain(itemId) ?? 0;
  if ((group.kind & flags) === 0 || rule.exclude.includes(itemId)) return false;
  if (rule.base.kind === "domain") return (rule.base.flags & flags) !== 0;
  return rule.base.kind === "item" && rule.base.itemId === itemId;
}

function isTransportRoute(device: SupplyDevice, input: SupplyPort, output: SupplyPort, registry: RegistryContract): boolean {
  if (input.isPipe !== output.isPipe) return false;
  if (input.insideGridPoint.x === output.insideGridPoint.x
    && input.insideGridPoint.y === output.insideGridPoint.y && input.edge === output.edge) return false;
  if (registry.queries.isPipe(device.definition.id) || registry.queries.isBelt(device.definition.id)) return true;
  return device.definition.recipeChannels.some(channel => input.groups.some(group => channel.ingredientStorageGroupIds.includes(group))
    && output.groups.some(group => channel.productStorageGroupIds.includes(group)));
}

function channelItems(
  device: SupplyDevice, port: SupplyPort, direction: "input" | "output",
  itemIds: readonly string[], registry: RegistryContract,
): Set<string> {
  const items = new Set<string>();
  for (const channel of device.definition.recipeChannels) {
    const channelGroups = direction === "input" ? channel.ingredientStorageGroupIds : channel.productStorageGroupIds;
    const intersection = channelGroups.filter(group => port.groups.includes(group));
    if (intersection.length === 0) continue;
    for (const recipe of device.recipes.get(channel.id) ?? []) {
      for (const entry of direction === "input" ? recipe.inputs : recipe.outputs) {
        const flags = resolveRecipeItemDomainFlags(entry.itemId);
        for (const itemId of flags === null ? [entry.itemId]
          : itemIds.filter(id => ((registry.queries.resolveItemDomain(id) ?? 0) & flags) !== 0)) {
          if ((direction === "input" || port.allowed.has(itemId))
            && intersection.some(group => groupAccepts(device, group, itemId, registry))) items.add(itemId);
        }
      }
    }
  }
  return items;
}

function readSlot(device: SupplyDevice, groupIndex: number, slotIndex: number) {
  const slot = device.definition.storageSlotGroups[groupIndex]!.slots[slotIndex]!;
  const path = `storageSlotGroups[${groupIndex}].slots[${slotIndex}]`;
  const config = device.entity.config;
  const read = <K extends keyof StorageSlotDefinition>(key: K): StorageSlotDefinition[K] =>
    Object.hasOwn(config, `${path}.${key}`) ? config[`${path}.${key}`] as StorageSlotDefinition[K] : slot[key];
  return { path, slot, read };
}

function groupAccepts(device: SupplyDevice, groupId: string, itemId: string, registry: RegistryContract): boolean {
  const groupIndex = device.definition.storageSlotGroups.findIndex(group => group.id === groupId);
  const group = device.definition.storageSlotGroups[groupIndex];
  const itemDomain = registry.queries.resolveItemDomain(itemId) ?? 0;
  return group !== undefined && group.slots.some((_, slotIndex) => {
    const view = readSlot(device, groupIndex, slotIndex);
    return view.read("capacity") > 0 && ((view.read("itemFilterType") ?? group.kind) & itemDomain) !== 0
      && slotAccepts(view, itemId, registry);
  });
}

function slotAccepts(slot: ReturnType<typeof readSlot>, itemId: string, registry: RegistryContract): boolean {
  const lock = slot.read("lock");
  if (lock !== null && lock !== itemId) return false;
  const flags = registry.queries.resolveItemDomain(itemId) ?? 0;
  const filterType = slot.read("itemFilterType");
  if (filterType !== undefined && (filterType & flags) === 0) return false;
  const mode = slot.read("itemFilter");
  const item = registry.queries.findItemDefinition(itemId);
  const list = slot.read("itemFilterIds");
  if (mode === "whitelist") return Array.isArray(list) && list.includes(itemId);
  if (mode === "blacklist") return !Array.isArray(list) || !list.includes(itemId);
  if (mode === "tag-whitelist") return slot.read("itemFilterTag")?.some(tag => item?.tags.includes(tag)) ?? false;
  return true;
}

function configuredStock(device: SupplyDevice, groups: readonly string[], slotId?: string): string[] {
  return device.definition.storageSlotGroups.flatMap((group, groupIndex) => !groups.includes(group.id) ? []
    : group.slots.flatMap((definition, slotIndex) => {
      if (slotId !== undefined && slotId !== definition.id) return [];
      const { path, read } = readSlot(device, groupIndex, slotIndex);
      const isCheatOutput = group.id === CHEAT_SOURCE_STORAGE_GROUP_ID
        && getCheatSourceBatchLimit(device.definition.id) !== undefined;
      const item = isCheatOutput && device.entity.config[`${path}.initialItemType`] === null
        ? null : read("initialItemType") ?? read("lock");
      return item !== null && (isCheatOutput || read("initialCount") > 0 || read("ignoreStock")) ? [item] : [];
    }));
}

function hasConfiguredStock(device: SupplyDevice, groupId: string): boolean {
  const groupIndex = device.definition.storageSlotGroups.findIndex(group => group.id === groupId);
  return device.definition.storageSlotGroups[groupIndex]?.slots.some((_, index) => {
    const { read } = readSlot(device, groupIndex, index);
    return read("initialCount") > 0 || read("ignoreStock");
  }) ?? false;
}

function readPlantTarget(
  device: SupplyDevice, registry: RegistryContract, items: ReadonlyMap<string, unknown>,
  activities: readonly string[], document: WorldDocument,
): EmbedPlantSupplyTarget {
  // 候选依据当前 Registry，沿用用户原来的设备配方和已有库存。
  const channels = device.definition.recipeChannels.filter(channel => channel.ingredientStorageGroupIds.length > 0);
  const recipes = registry.queries.findRecipeDefinitionsByMachineScope(device.definition.id)
    .filter(recipe => isRecipeAvailableByActivity(recipe, activities) && channels.some(channel =>
      isRecipeAvailableInChannel(recipe, channel.id, device.definition.recipeChannels, device.definition.id)));
  const candidateIds = [...new Set(recipes.flatMap(recipe => recipe.inputs.map(input => input.itemId)))].filter(id =>
    items.has(id) && registry.queries.resolveItemDomain(id) === ItemDomainFlag.Solid).sort();
  const ingredientGroups = new Set(channels.flatMap(channel => channel.ingredientStorageGroupIds));
  const slots = device.definition.storageSlotGroups.flatMap((group, groupIndex) => {
    if (!ingredientGroups.has(group.id)) return [];
    return group.slots.flatMap((slot, slotIndex): EmbedPlantSupplySlot[] => {
      if (document.slotLinks.some(link => isLocalSlotLink(link, document.baseId) && [link.source, link.target].some(endpoint =>
        endpoint.entityId === device.entity.id && endpoint.storageSlotGroupId === group.id && endpoint.slotId === slot.id))) return [];
      const view = readSlot(device, groupIndex, slotIndex);
      const itemIds = candidateIds.filter(itemId => slotAccepts(view, itemId, registry));
      return itemIds.length === 0 ? [] : [{
        groupId: group.id, slotId: slot.id, configPath: view.path,
        capacity: view.read("capacity"), itemIds, initialItemId: view.read("initialItemType") ?? view.read("lock"),
        initialCount: view.read("initialCount"), ignoreStock: view.read("ignoreStock"),
      }];
    });
  });
  return { kind: "plant", entityId: device.entity.id, position: device.entity.position, itemIds: candidateIds, slots };
}

function addInventoryEvidence(evidence: Map<SupplyPort, Set<string>>, port: SupplyPort, items: Iterable<string>): void {
  for (const item of items) {
    if (!port.allowed.has(item)) continue;
    const current = evidence.get(port) ?? new Set();
    current.add(item);
    evidence.set(port, current);
  }
}

function traceInventory(
  sources: ReadonlyMap<SupplyPort, Set<string>>, next: ReadonlyMap<SupplyPort, SupplyPort[]>, demands: DemandByPort,
): ReadonlySet<string> {
  const supplied = new Set<string>();
  traverse([...sources].flatMap(([port, items]) => [...items].map(item => ({ port, item }))), next, (port, item) => {
    for (const demand of demands.get(port) ?? []) {
      if (demand.items.has(item)) supplied.add(demand.key);
    }
  });
  return supplied;
}

function traceOpenPort(
  start: SupplyPort, next: ReadonlyMap<SupplyPort, SupplyPort[]>, demands: DemandByPort,
  alreadySupplied: ReadonlySet<string>,
): Map<string, Set<string>> {
  const unresolved = new Map<string, Set<string>>();
  const queue = [start];
  const visited = new Set<SupplyPort>();
  for (let index = 0; index < queue.length; index += 1) {
    const port = queue[index]!;
    if (visited.has(port)) continue;
    visited.add(port);
    for (const demand of demands.get(port) ?? []) {
      if (!alreadySupplied.has(demand.key) && !unresolved.has(demand.key)) unresolved.set(demand.key, new Set());
    }
    for (const successor of next.get(port) ?? []) queue.push(successor);
  }
  if (unresolved.size === 0) return unresolved;
  traverse([...start.allowed].map(item => ({ port: start, item })), next, (port, item) => {
    for (const demand of demands.get(port) ?? []) {
      if (demand.items.has(item)) unresolved.get(demand.key)?.add(item);
    }
  });
  return unresolved;
}

function traverse(
  queue: { port: SupplyPort; item: string }[], next: ReadonlyMap<SupplyPort, SupplyPort[]>,
  visit: (port: SupplyPort, item: string) => void,
): void {
  const visited = new Map<SupplyPort, Set<string>>();
  for (let index = 0; index < queue.length; index += 1) {
    const { port, item } = queue[index]!;
    if (visited.get(port)?.has(item) || !port.allowed.has(item)) continue;
    addInventoryEvidence(visited, port, [item]);
    visit(port, item);
    for (const successor of next.get(port) ?? []) queue.push({ port: successor, item });
  }
}

function indexPortFootprints(devices: ReadonlyMap<string, SupplyDevice>, openPorts: readonly SupplyPort[]): ReadonlySet<string> {
  const cells = new Set(openPorts.map(port => positionKey(port.outsideGridPoint)));
  const occupied = new Set<string>();
  for (const device of devices.values()) {
    const { entity, definition } = device;
    const { width, height } = getRotatedGridFootprint(definition.footprint, entity.rotation);
    for (let x = entity.position.x; x < entity.position.x + width; x += 1) {
      for (let y = entity.position.y; y < entity.position.y + height; y += 1) {
        const key = positionKey({ x, y });
        if (cells.has(key)) occupied.add(key);
      }
    }
  }
  return occupied;
}

function inputPortKey(port: SupplyPort): string {
  return `${positionKey(port.insideGridPoint)}:${port.edge}`;
}

function positionKey(point: GridPoint): string {
  return `${point.x},${point.y}`;
}

function opposite(edge: GridEdge): GridEdge {
  return ({ NORTH: "SOUTH", SOUTH: "NORTH", EAST: "WEST", WEST: "EAST" } as const)[edge];
}
