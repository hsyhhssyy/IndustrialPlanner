import { when } from "mobx";
import type { SlotLinkDefinition, WorldDocument, WorldEntity } from "@/domain/document/world-document";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import type { SimulationContract } from "@/domain/simulation/simulation-contract";
import type { SimulationRuntimeSlotPatch } from "@/domain/simulation/types/simulation-types";
import { applySimulationScene } from "@/shared/simulation-scene-document";
import { analyzeEmbedSupply, type EmbedFluidSupplyTarget, type EmbedPlantSupplySlot, type EmbedPlantSupplyTarget, type EmbedSupplyAnalysis } from "./supply-analysis";
import { getEmbedSupplyKey } from "./supply-sharing";
import { planFluidSupplyLayout, resolveFluidSupplyDomain } from "../canvas";
import { applyEmbedWarehouseSupply } from "./warehouse-supply";

// AI-REMOVED 2026-11-28:
// Reason: 无限供料源的槽和容量来自真实设备定义。
// Trigger: 嵌入外供要求使用工作台真实实体和当前会话 Registry。
// Evidence: fluid-supply-layout 已组合现实无限输出槽和实际管路。
// Replacement: fluid-supply-layout.ts 和 infinite-fluid-source.ts。
// Risk: Low。
// Human Review: Required
//
// Original code:
// const SOURCE_GROUP = "embed_output";
// const SOURCE_SLOT = "supply";
// const SOURCE_SLOT_CAPACITY = 50;
// const SOURCE_ROTATIONS: Readonly<Record<GridEdge, GridRotation>> = { NORTH: 0, EAST: 90, SOUTH: 180, WEST: 270 };

export function prepareEmbedSupply(
  document: WorldDocument,
  registry: RegistryContract,
  analysis: EmbedSupplyAnalysis,
  overrides: ReadonlyMap<string, string | null> = new Map(),
  activeActivityIds: readonly string[] = [],
) {
  const selections = new Map(overrides);
  const filledPlantGroups = new Set<string>();
  let startupPlantSelections: ReadonlyMap<string, string | null> | undefined;
  let effectiveStartupPlantSelections: ReadonlyMap<string, string | null> | undefined;
  let admittedPlantStarts: { readonly key: string; readonly starts: EmbedSupplyAnalysis["plantStarts"] } | undefined;
  let { fluidByKey, plantsByKey, fluidLayouts } = buildLayouts(document, analysis);
  const rejectedInitialFluidSelections = new Set<string>();
  for (const [key] of fluidByKey) {
    const itemId = selections.get(key);
    if (typeof itemId !== "string" || hasFluidSource(key, itemId)) continue;
    selections.delete(key);
    rejectedInitialFluidSelections.add(key);
  }

  function hasFluidSource(key: string, itemId: string): boolean {
    const domain = resolveFluidSupplyDomain(registry, itemId);
    return fluidLayouts.get(key)?.emitters.some(emitter => emitter.domain === domain) ?? false;
  }

  function buildLayouts(scene: WorldDocument, supply: EmbedSupplyAnalysis) {
    return {
      fluidByKey: new Map(supply.fluid.map(target => [getEmbedSupplyKey(target), target])),
      plantsByKey: new Map(supply.plants.map(target => [getEmbedSupplyKey(target), target])),
      fluidLayouts: planFluidSupplyLayout(scene, registry, supply.fluid.map(target => ({
        key: getEmbedSupplyKey(target),
        entityId: target.entityId,
        portId: target.portId,
        sourcePosition: target.sourcePosition,
        sourceEdge: target.sourceEdge,
        darkPipeOutlet: target.darkPipeOutlet,
        itemIds: target.status === "automatic" && target.automaticItemId !== null ? [target.automaticItemId] : target.itemIds,
      })), "embed-supply"),
    };
  }

  function replaceDocument(nextDocument: WorldDocument, nextAnalysis: EmbedSupplyAnalysis) {
    ({ fluidByKey, plantsByKey, fluidLayouts } = buildLayouts(nextDocument, nextAnalysis));
    document = nextDocument;
    analysis = nextAnalysis;
    admittedPlantStarts = undefined;
  }

  function getSelection(target: EmbedFluidSupplyTarget | EmbedPlantSupplyTarget): string | null | undefined {
    const key = getEmbedSupplyKey(target);
    const itemId = selections.get(key);
    if (target.kind === "plant") return typeof itemId === "string" && target.itemIds.includes(itemId) ? itemId : undefined;
    if (target.status !== "ambiguous") return undefined;
    if (typeof itemId === "string" && (!target.itemIds.includes(itemId) || !hasFluidSource(key, itemId))) return undefined;
    return itemId;
  }

  function assemble(admitted: WorldDocument, plantSelections: ReadonlyMap<string, string | null>) {
    const supplied = applyEmbedWarehouseSupply(admitted, registry, activeActivityIds);
    const entities = { ...supplied.entities };
    const externalEntities = new Map<string, WorldEntity>();
    const externalSlotLinks: SlotLinkDefinition[] = [];
    const occupiedLinkIds = new Set(supplied.slotLinks.map(link => link.id));
    for (const [key, target] of fluidByKey) {
      const layout = fluidLayouts.get(key);
      if (layout === undefined || !Object.hasOwn(entities, target.entityId)) continue;
      const itemId = resolveFluidItem(target, selections.get(key));
      const domain = resolveFluidSupplyDomain(registry, itemId);
      const additions = [...layout.relays, ...layout.emitters.map(emitter =>
        emitter.entity(emitter.domain === domain ? itemId : null))];
      for (const addition of additions) {
        externalEntities.set(addition.id, addition);
      }
      if (layout.link !== undefined) {
        let linkId = layout.link.id;
        while (occupiedLinkIds.has(linkId)) linkId += ":";
        occupiedLinkIds.add(linkId);
        externalSlotLinks.push({ ...layout.link, id: linkId });
      }
    }

    for (const [key, target] of plantsByKey) {
      const itemId = plantSelections.get(key);
      const entity = entities[target.entityId];
      if (entity === undefined || !itemId || !target.itemIds.includes(itemId)) continue;
      const slots = selectPlantSlots(target.slots, itemId, slot => ({
        itemType: slot.initialItemId, count: slot.initialCount,
      }));
      if (slots.length === 0) continue;
      const config = { ...entity.config };
      for (const slot of slots) {
        config[`${slot.configPath}.initialItemType`] = itemId;
        config[`${slot.configPath}.initialCount`] = slot.capacity;
      }
      entities[entity.id] = { ...entity, config };
    }

    return applySimulationScene({ ...supplied, entities }, {
      externalEntities: [...externalEntities.values()], externalSlotLinks,
    });
  }

  function resolvePlantStartupSelections(admitted: WorldDocument, plantSelections: ReadonlyMap<string, string | null>) {
    if (!analysis.plantStarts?.length) return plantSelections;
    let starts = analysis.plantStarts;
    const removed = document.entityOrder.filter(id => !Object.hasOwn(admitted.entities, id));
    if (removed.length > 0) {
      const key = JSON.stringify(removed);
      if (admittedPlantStarts?.key !== key) {
        admittedPlantStarts = { key, starts: analyzeEmbedSupply(admitted, registry, activeActivityIds).plantStarts };
      }
      starts = admittedPlantStarts.starts ?? [];
    }
    const result = new Map(plantSelections);
    for (const start of starts) {
      if (start.entityIds.some(entityId => plantSelections.has(getEmbedSupplyKey({ kind: "plant", entityId })))) continue;
      if (Object.hasOwn(admitted.entities, start.targetEntityId)) {
        result.set(getEmbedSupplyKey({ kind: "plant", entityId: start.targetEntityId }), start.itemId);
      }
    }
    return result;
  }

  function getSimulationInput(admitted: WorldDocument) {
    startupPlantSelections ??= new Map(selections);
    effectiveStartupPlantSelections = resolvePlantStartupSelections(admitted, startupPlantSelections);
    return assemble(admitted, effectiveStartupPlantSelections);
  }

  let update: Promise<void> = Promise.resolve();
  const enqueue = (operation: () => Promise<void>): Promise<void> => {
    const next = update.then(operation);
    update = next.catch(() => undefined);
    return next;
  };

  async function applyFluid(
    simulation: SimulationContract,
    target: EmbedFluidSupplyTarget,
    selection: string | null | undefined,
  ): Promise<void> {
    const key = getEmbedSupplyKey(target);
    const canonical = fluidByKey.get(key);
    const layout = fluidLayouts.get(key);
    if (canonical?.status !== "ambiguous"
      || (typeof selection === "string" && !canonical.itemIds.includes(selection))) return;
    const itemId = resolveFluidItem(canonical, selection);
    const domain = resolveFluidSupplyDomain(registry, itemId);
    if (itemId !== null && !hasFluidSource(key, itemId)) {
      throw new Error("该入口缺少所选物料的有效外接供料路径。");
    }
    return enqueue(async () => {
      const previous = selections.get(key);
      if (previous === selection) return;
      const oldItemId = resolveFluidItem(canonical, previous);
      if (layout !== undefined && itemId !== oldItemId && await simulationIsRunning(simulation)) {
        const oldDomain = resolveFluidSupplyDomain(registry, oldItemId);
        const write = async (targetDomain: typeof domain, value: string | null) => {
          for (const emitter of layout.emitters) {
            if (emitter.domain === targetDomain) await simulation.actions.patchRuntimeSlot(emitter.patch(value));
          }
        };
        try {
          if (oldDomain !== domain) await write(oldDomain, null);
          await write(domain, itemId);
        } catch (error) {
          try {
            if (oldDomain !== domain) await write(domain, null);
            await write(oldDomain, oldItemId);
          } catch (rollbackError) {
            throw new AggregateError([error, rollbackError], "外接流体换料及恢复均失败。");
          }
          throw error;
        }
      }
      if (selection === undefined) selections.delete(key);
      else selections.set(key, selection);
    });
  }

  async function applyPlant(
    simulation: SimulationContract, target: EmbedPlantSupplyTarget, itemId: string,
  ): Promise<void> {
    const key = getEmbedSupplyKey(target);
    const canonical = plantsByKey.get(key);
    if (!canonical?.itemIds.includes(itemId)) return;
    return enqueue(async () => {
      if (selections.get(key) === itemId) return;
      if (!await simulationIsRunning(simulation)) {
        selections.set(key, itemId);
        startupPlantSelections = undefined;
        effectiveStartupPlantSelections = undefined;
        return;
      }
      const status = simulation.queries.getDeviceRuntimeStatus(canonical.entityId);
      if (status === null) throw new Error("嵌入仿真中未找到采种机。");
      const slots = selectPlantSlots(canonical.slots, itemId, slot => {
        const views = status.slotItems.filter(view => view.storageGroupId === slot.groupId && view.slotId === slot.slotId);
        return { itemType: views.find(view => view.count > 0 || view.reserved > 0)?.itemType ?? null,
          count: Math.max(0, ...views.map(view => view.count)) };
      });
      for (const slot of slots) {
        const fillKey = JSON.stringify([key, itemId, slot.groupId]);
        if (filledPlantGroups.has(fillKey) || effectiveStartupPlantSelections?.get(key) === itemId) continue;
        const patch: SimulationRuntimeSlotPatch = {
          entityId: canonical.entityId, storageGroupId: slot.groupId, slotId: slot.slotId,
          itemType: itemId, count: slot.capacity, ignoreStock: false, fillRemaining: true,
        };
        await simulation.actions.patchRuntimeSlot(patch);
        filledPlantGroups.add(fillKey);
      }
      selections.set(key, itemId);
    });
  }

  const controller = { applyFluid, applyPlant, getSimulationInput, replaceDocument, getSelection };
  return {
    document: assemble(document, resolvePlantStartupSelections(document, selections)),
    registry, controller, rejectedInitialFluidSelections,
  };
}

function resolveFluidItem(target: EmbedFluidSupplyTarget, selection: string | null | undefined): string | null {
  if (target.status === "automatic") return target.automaticItemId;
  return typeof selection === "string" && target.itemIds.includes(selection) ? selection : null;
}

function selectPlantSlots(
  slots: readonly EmbedPlantSupplySlot[],
  itemId: string,
  readStock: (slot: EmbedPlantSupplySlot) => { itemType: string | null; count: number },
): EmbedPlantSupplySlot[] {
  const byGroup = new Map<string, { slot: EmbedPlantSupplySlot; matching: boolean; count: number }>();
  for (const slot of slots) {
    if (!slot.itemIds.includes(itemId) || slot.ignoreStock) continue;
    const { itemType, count } = readStock(slot);
    if (itemType !== null && itemType !== itemId && count > 0) continue;
    const matching = itemType === itemId && count > 0;
    const current = byGroup.get(slot.groupId);
    if (current === undefined || (matching && !current.matching)) byGroup.set(slot.groupId, { slot, matching, count });
  }
  return [...byGroup.values()].filter(value => value.count < value.slot.capacity).map(value => value.slot);
}

async function simulationIsRunning(simulation: SimulationContract): Promise<boolean> {
  if (simulation.state.runningState === "starting") {
    await when(() => simulation.state.runningState !== "starting", { timeout: 30_000 });
  }
  return simulation.state.runningState === "start" || simulation.state.runningState === "pause";
}

// AI-REMOVED 2026-11-28:
// Reason: 移除临时定义和伪 Registry，真实设备及装配布局由专用模块提供。
// Trigger: 嵌入外供要求使用工作台真实实体和当前会话 Registry。
// Evidence: fluid-supply-layout 已组合现实无限输出槽和实际管路。
// Replacement: fluid-supply-layout.ts 和 infinite-fluid-source.ts。
// Risk: Low。
// Human Review: Required
//
// Original code:
//   const sourceIds = new Map(analysis.fluid.map((target, index) => {
//     let id = `embed-supply:${index}`;
//     while (reservedIds.has(id)) id += ":";
//     reservedIds.add(id);
//     return [getEmbedSupplyKey(target), id];
//   }));
//   let sourceDefinitionId = "embed-session-fluid-supply";
//   while (registry.queries.findEntityDefinition(sourceDefinitionId) !== null
//     || registry.queries.findEntityDefinition(`${sourceDefinitionId}:dark`) !== null) sourceDefinitionId += ":";
//   const sourceDefinition = createSupplyDefinition(sourceDefinitionId, true);
//   const darkSourceDefinition = createSupplyDefinition(`${sourceDefinitionId}:dark`, false);
//   const runtimeRegistry = sourceIds.size === 0 ? registry : {
//     ...registry,
//     entityDefinitions: [...registry.entityDefinitions, sourceDefinition, darkSourceDefinition],
//     queries: {
//       ...registry.queries,
//       findEntityDefinition: (id: string) => id === sourceDefinition.id
//         ? sourceDefinition : id === darkSourceDefinition.id ? darkSourceDefinition : registry.queries.findEntityDefinition(id),
//       isGeneralLogisticsDevice: (id: string) => id === sourceDefinition.id
//         || registry.queries.isGeneralLogisticsDevice(id),
//     },
//   } satisfies RegistryContract;
//
//     const entities = { ...admitted.entities };
//     const entityOrder = [...admitted.entityOrder];
//     const slotLinks = [...admitted.slotLinks];
//     const occupiedLinkIds = new Set(slotLinks.map(link => link.id));
//     for (const [key, target] of fluidByKey) {
//       const id = sourceIds.get(key);
//       if (id === undefined || !Object.hasOwn(entities, target.entityId)) continue;
//       const itemId = resolveFluidItem(target, selections.get(key));
//       const path = "storageSlotGroups[0].slots[0]";
//       const source: WorldEntity = {
//         id, definitionId: target.darkPipeOutlet ? darkSourceDefinition.id : sourceDefinition.id,
//         position: target.sourcePosition,
//         rotation: SOURCE_ROTATIONS[target.sourceEdge], tags: [],
//         config: {
//           [`${path}.initialItemType`]: itemId,
//           [`${path}.initialCount`]: itemId === null ? 0 : SOURCE_SLOT_CAPACITY,
//           [`${path}.ignoreStock`]: itemId !== null,
//         },
//       };
//       entities[id] = source;
//       entityOrder.push(id);
//       if (target.darkPipeOutlet) {
//         // 从真正的出口运输槽进料，保留暗管配方速率、出料缓存及出口连接。
//         let linkId = `embed-supply:${id}`;
//         while (occupiedLinkIds.has(linkId)) linkId += ":";
//         occupiedLinkIds.add(linkId);
//         slotLinks.push({
//           id: linkId, linkType: "share-all",
//           source: { entityId: target.entityId, storageSlotGroupId: DARK_PIPE_OUTLET_STORAGE_GROUP_ID, slotId: DARK_PIPE_SLOT_ID },
//           target: { entityId: id, storageSlotGroupId: SOURCE_GROUP, slotId: SOURCE_SLOT },
//         });
//       }
//     }
//
//     const id = sourceIds.get(key);
//     if (canonical?.status !== "ambiguous" || id === undefined
//       || (typeof selection === "string" && !canonical.itemIds.includes(selection))) return;
//     const itemId = resolveFluidItem(canonical, selection);
//     return enqueue(async () => {
//       if (selections.get(key) === selection) return;
//       if (await simulationIsRunning(simulation)) {
//         await simulation.actions.patchRuntimeSlot({
//           entityId: id, storageGroupId: SOURCE_GROUP, slotId: SOURCE_SLOT,
//           itemType: itemId, count: itemId === null ? 0 : SOURCE_SLOT_CAPACITY, ignoreStock: itemId !== null,
//         });
//       }
// function createSupplyDefinition(id: string, physicalOutput: boolean): EntityDefinition {
//   return {
//     id, nameKey: id, spriteId: id, iconPath: "",
//     footprint: { width: 1, height: 1 }, uiGroup: "hidden", displayOrder: 0, tags: [],
//     requiresPower: false, powerDemand: 0,
//     inspectors: [], placementBehaviors: [], recipeChannels: [],
//     portGroups: physicalOutput ? [{
//       id: SOURCE_GROUP, direction: "output", kind: FluidDomain, isPipe: true,
//       ports: [{
//         id: "out", edge: "NORTH", localCellX: 0, localCellY: 0,
//         acceptRule: { base: { kind: "domain", flags: FluidDomain }, exclude: [] },
//         priorityGroup: 0, roundRobinSeed: 0,
//       }],
//     }] : [],
//     storageSlotGroups: [{
//       id: SOURCE_GROUP, kind: FluidDomain,
//       slots: [{
//         id: SOURCE_SLOT, capacity: SOURCE_SLOT_CAPACITY, itemFilter: "type", itemFilterType: FluidDomain,
//         lock: null, initialCount: 0, initialItemType: null, ignoreStock: false,
//       }],
//     }],
//     portStorageBindings: physicalOutput ? [{ id: "supply", portGroupId: SOURCE_GROUP, storageSlotGroupId: SOURCE_GROUP }] : [],
//   };
// }
