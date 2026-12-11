import { describe, expect, it } from "vitest";
import { createWorldDocument } from "@/domain/document/world-document";
import { createBlueprintDocument } from "@/domain/document/blueprint-document";
import { createRegistryContract } from "@/registry";
import { collectPeriodicRangeRegions, resolvePeriodicRangeLayoutAggregate } from "@/shared/periodic-range-conversion";
import { normalizeBlueprintDocument } from "@/shared/blueprints/blueprint-document-codec";
import { normalizeWorldDocument } from "@/shared/storage/world-document-storage";
import { CONSUMPTION_CHANNEL_IDS, CONSUMPTION_SLOT_ID, CONSUMPTION_STORAGE_GROUP_ID } from "@/shared/consumption-channel";
import { resolveLocalRangeGridRect } from "@/shared/geometry/entity-range";
import { compileSimulationTopology } from "@/simulation/topology";
import { compileFactorioDenseTopologyLayout } from "@/simulation/factorio-dense/factorio-dense-topology";
import { FactorioDenseSimulationKernel } from "@/simulation/factorio-dense/factorio-dense-simulation-kernel";
import { compilePeriodicEnvironment } from "@/simulation/environment";
import { createWorldDocumentFromBlueprint, loadBlueprintFromFile } from "./blueprint-test-helpers";

const registry = createRegistryContract();
const ming = "r_bipolar_magic_spawner_ming";
const hui = "r_bipolar_magic_spawner_hui";

function layout(ports: Record<string, string>, rotation: 0 | 90 = 0) {
  const doc = createWorldDocument();
  doc.entities.forge = { id: "forge", definitionId: "magic_spawner_2", position: { x: 10, y: 10 },
    rotation, tags: [], config: { channelRecipes: ports } };
  doc.entityOrder = ["forge"];
  return doc;
}

describe("内置分影明晦炉", () => {
  it.each([[ming, ming], [ming, hui], [hui, ming], [hui, hui]])("按局部投影保留 %s / %s，旋转只改变几何", (east, south) => {
    for (const rotation of [0, 90] as const) {
      const doc = layout({ east, south }, rotation);
      const regions = collectPeriodicRangeRegions({ document: doc, registry, activeActivityIds: [] });
      expect(regions).toHaveLength(2);
      expect(regions.map(region => [region.sources[0]!.channelId, resolvePeriodicRangeLayoutAggregate(region).effect])).toEqual([
        ["east", east === ming ? "ming" : "hui"], ["south", south === ming ? "ming" : "hui"],
      ]);
      expect(regions[0]!.gridRect).not.toEqual(regions[1]!.gridRect);
    }
  });

  it.each([ming, hui])("旧蓝图与存档复制单选 %s，两次读取保留独立修改", phase => {
    const doc = layout({ custom_periodic_phase: phase, other: "existing" }, 90);
    const world = normalizeWorldDocument(doc)!;
    const blueprint = normalizeBlueprintDocument(createBlueprintDocument({ name: "旧布局", baseId: doc.baseId,
      initialGridPoint: { x: 0, y: 0 }, entities: doc.entities, entityOrder: doc.entityOrder, slotLinks: [] }))!;
    for (const result of [world, blueprint]) {
      expect(result.entities.forge!.config.channelRecipes).toEqual({ east: phase, south: phase, other: "existing" });
    }
    world.entities.forge!.config.channelRecipes = { east: hui, south: ming, other: "existing" };
    expect(normalizeWorldDocument(world)!.entities.forge!.config.channelRecipes).toEqual(world.entities.forge!.config.channelRecipes);
    expect(normalizeBlueprintDocument(blueprint)!.entities.forge!.config).toEqual(blueprint.entities.forge!.config);
    const ordinary = { custom_periodic_phase: "custom:recipe:ordinary" };
    expect(normalizeWorldDocument(layout(ordinary))!.entities.forge!.config.channelRecipes).toEqual(ordinary);
    expect(normalizeWorldDocument(layout({}))!.entities.forge!.config.channelRecipes).toEqual({});
    expect(normalizeWorldDocument(layout({ custom_periodic_phase: ming, south: hui }))!.entities.forge!.config.channelRecipes)
      .toEqual({ east: ming, south: hui });
  });

  // AI-REMOVED 2026-12-06:
  // Reason: magic_spawner_2 恢复 5 路并行 consumption-channel 与 Producer 标记，原单通道断言已过时。
  // Trigger: 恢复明晦炉与分影明晦炉的 5 路消耗通道及消耗统计。
  // Evidence: src/registry/entity-definition.ts 中 magic_spawner_2 已改为 ...createConsumptionRecipeChannels() 与 tags: [PRODUCER_TAG, "武陵"]。
  // Replacement: 下方五路气耗并发预留与十秒耗尽统计用例。
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // it("两口同相且只运行一个气耗通道", () => {
  //   const doc = layout({ east: ming, south: ming });
  //   const rate = 4;
  //   const topology = compileSimulationTopology({ document: doc, registry, simulationMode: "single-base",
  //     standardTickRate: rate, poweredEntityIds: new Set(doc.entityOrder) });
  //   const patch = { entityId: "forge", storageGroupId: CONSUMPTION_STORAGE_GROUP_ID, slotId: CONSUMPTION_SLOT_ID,
  //     itemType: "item_gas_xiranite", count: 2, ignoreStock: false };
  //   const kernel = new FactorioDenseSimulationKernel(topology, compileFactorioDenseTopologyLayout(topology, registry), registry);
  //   kernel.patchRuntimeSlot(patch);
  //   kernel.advanceToTick(1 + rate * 6);
  //   expect(kernel.periodicRegionSnapshots.map(region => [region.effect, region.layers, region.progressTimeUnits]))
  //     .toEqual([["ming", 1, 18000], ["ming", 1, 18000]]);
  //   const index = kernel.layout.dictionary.deviceIds.indexOf("device:forge");
  //   expect(kernel.createDeviceSnapshot(index).channelRecipes).toMatchObject({
  //     east: { recipeId: ming }, south: { recipeId: ming }, [CONSUMPTION_CHANNEL_IDS[0]]: { isProgressing: true },
  //   });
  //   expect(topology.devices["device:forge"]!.recipeChannels.filter(ch => ch.type === "consumption-channel")).toHaveLength(1);
  // });
  it("两口同相共享五路气耗通道，并行预留并在十秒后扣完计入消耗统计", () => {
    const doc = layout({ east: ming, south: ming });
    const rate = 4;
    const topology = compileSimulationTopology({ document: doc, registry, simulationMode: "single-base",
      standardTickRate: rate, poweredEntityIds: new Set(doc.entityOrder) });
    const consumptionChannels = topology.devices["device:forge"]!.recipeChannels.filter(ch => ch.type === "consumption-channel");
    expect(consumptionChannels.map(ch => ch.id)).toEqual([...CONSUMPTION_CHANNEL_IDS]);

    const denseLayout = compileFactorioDenseTopologyLayout(topology, registry);
    const consumeNodeId = topology.devices["device:forge"]!.nodeIds.find(
      id => topology.nodes[id]?.sourceStorageSlotGroupId === CONSUMPTION_STORAGE_GROUP_ID,
    )!;
    const consumeStorageIndex = denseLayout.slotStorageIndexes[
      denseLayout.dictionary.slotIds.indexOf(topology.nodes[consumeNodeId]!.slotIds[0]!)
    ]!;
    const gasItemIndex = denseLayout.dictionary.itemIds.indexOf("item_gas_xiranite");
    const deviceIndex = denseLayout.dictionary.deviceIds.indexOf("device:forge");

    // 放入 2 件息壤气时前 2 路并行预留运行，后 3 路保持空闲，两口同相共享设备气耗授权
    const partialKernel = new FactorioDenseSimulationKernel(topology, denseLayout, registry);
    partialKernel.patchRuntimeSlot({ entityId: "forge", storageGroupId: CONSUMPTION_STORAGE_GROUP_ID, slotId: CONSUMPTION_SLOT_ID,
      itemType: "item_gas_xiranite", count: 2, ignoreStock: false });
    partialKernel.advanceToTick(1 + rate * 6);
    expect(partialKernel.periodicRegionSnapshots.map(region => [region.effect, region.layers, region.progressTimeUnits]))
      .toEqual([["ming", 1, 18000], ["ming", 1, 18000]]);
    const partialRecipes = partialKernel.createDeviceSnapshot(deviceIndex).channelRecipes;
    expect(partialRecipes).toMatchObject({
      east: { recipeId: ming },
      south: { recipeId: ming },
      [CONSUMPTION_CHANNEL_IDS[0]]: { isProgressing: true },
      [CONSUMPTION_CHANNEL_IDS[1]]: { isProgressing: true },
    });
    for (const channelId of CONSUMPTION_CHANNEL_IDS.slice(2)) {
      expect(partialRecipes[channelId] ?? null).toBeNull();
    }
    expect(partialKernel.state.readSlot(consumeStorageIndex)).toMatchObject({ count: 2, reserved: 2 });

    // 放入满槽 5 个息壤气时 5 路并行预留，10 秒后全部扣完并计入 warehouseConsumedTotals
    const fullKernel = new FactorioDenseSimulationKernel(topology, denseLayout, registry);
    fullKernel.patchRuntimeSlot({ entityId: "forge", storageGroupId: CONSUMPTION_STORAGE_GROUP_ID, slotId: CONSUMPTION_SLOT_ID,
      itemType: "item_gas_xiranite", count: 5, ignoreStock: false });
    fullKernel.advanceToTick(1);
    const fullRecipes = fullKernel.createDeviceSnapshot(deviceIndex).channelRecipes;
    for (const channelId of CONSUMPTION_CHANNEL_IDS) {
      expect(fullRecipes[channelId]).toMatchObject({ isProgressing: true, state: "running" });
    }
    expect(fullKernel.state.readSlot(consumeStorageIndex)).toMatchObject({ count: 5, reserved: 5 });

    fullKernel.advanceToTick(1 + rate * 10);
    expect(fullKernel.state.readSlot(consumeStorageIndex)).toMatchObject({ count: 0, reserved: 0 });
    expect(fullKernel.createCheckpoint().warehouseConsumedTotals[gasItemIndex]).toBe(5);
  });

  it("两个各有一格传送带的独立区域分别向上取整，同格管道不增加名额", () => {
    const doc = layout({ east: ming, south: hui });
    const rects = collectPeriodicRangeRegions({ document: doc, registry, activeActivityIds: [] });
    for (const [i, { gridRect }] of rects.entries()) {
      for (const [j, definitionId] of ["belt_straight_1x1", "pipe_straight_1x1"].entries()) {
        const id = "segment-" + i + "-" + j;
        doc.entities[id] = { id, definitionId, rotation: 0, position: { x: gridRect.x, y: gridRect.y }, tags: [], config: {} };
        doc.entityOrder.push(id);
      }
    }
    const topology = compileSimulationTopology({ document: doc, registry, simulationMode: "single-base", standardTickRate: 4,
      poweredEntityIds: new Set(doc.entityOrder) });
    const compiled = compilePeriodicEnvironment(topology, registry, id => id)!;
    const hits: string[] = [];
    const runtime = compiled.createRuntime({ next() { throw Error("单格应全选"); } }, slot => { hits.push(slot); return true; },
      source => () => source.channelId === "east" ? "ming" : "hui");
    runtime.settle(30_000);
    expect(hits).toHaveLength(2);
    expect(hits.every(slot => slot.startsWith("device:segment-") && slot.includes("-0/node:"))).toBe(true);
    expect(new Set(hits.map(slot => slot.split("/")[0])).size).toBe(2);
  });

  it("真实一层阵列覆盖 25 个满载带格，连续十跳每跳转化 5 格", () => {
    const doc = layout({ east: ming, south: hui });
    const east = collectPeriodicRangeRegions({ document: doc, registry, activeActivityIds: [] })
      .find(region => region.sources[0]?.channelId === "east")!.gridRect;
    const raw = "item_xiranite_powder";
    const product = "item_xiranite_ming";
    const belts = Array.from({ length: 25 }, (_, index) => "belt-" + index);
    for (const [index, id] of belts.entries()) {
      doc.entities[id] = { id, definitionId: "belt_straight_1x1", position: { x: east.x + index % 5, y: east.y + Math.floor(index / 5) },
        rotation: index % 2 === 0 ? 0 : 90, tags: [], config: { "storageSlotGroups[0].slots[0].initialItemType": raw, "storageSlotGroups[0].slots[0].initialCount": 1 } };
      doc.entityOrder.push(id);
    }
    const topology = compileSimulationTopology({ document: doc, registry, simulationMode: "single-base", standardTickRate: 4,
      poweredEntityIds: new Set(doc.entityOrder) });
    const denseLayout = compileFactorioDenseTopologyLayout(topology, registry);
    const dense = new FactorioDenseSimulationKernel(topology, denseLayout, registry);
    const gas = { entityId: "forge", storageGroupId: CONSUMPTION_STORAGE_GROUP_ID, slotId: CONSUMPTION_SLOT_ID,
      itemType: "item_gas_xiranite", count: 1, ignoreStock: true };
    const cells = belts.map(id => topology.devices["device:" + id]!.nodeIds.flatMap(node => topology.nodes[node]!.slotIds));
    const indexes = new Map(cells.flat().map(slot => [slot, denseLayout.slotStorageIndexes[denseLayout.dictionary.slotIds.indexOf(slot)]!]));
    const productIndex = denseLayout.dictionary.itemIds.indexOf(product);
    const inputIndex = denseLayout.dictionary.itemIds.indexOf(raw);
    dense.patchRuntimeSlot(gas);
    for (let cycle = 1; cycle <= 10; cycle++) {
      const tick = 1 + cycle * 10 * topology.standardTickRate;
      dense.advanceToTick(tick - 1);
      expect(cells.filter(views => views.some(slot => {
        const stock = dense.state.readSlot(indexes.get(slot)!);
        return stock.count === 1 && stock.itemIndex === inputIndex;
      }))).toHaveLength(25);
      dense.advanceToTick(tick);
      const denseHits = cells.map(views => views.find(slot => {
        const stock = dense.state.readSlot(indexes.get(slot)!);
        return stock.count === 1 && stock.itemIndex === productIndex;
      }));
      expect(denseHits.filter(Boolean)).toHaveLength(5);
      for (const [i, slot] of denseHits.entries()) {
        if (!slot) continue;
        const view = topology.slots[slot]!;
        const patch = { entityId: belts[i]!, storageGroupId: view.sourceStorageSlotGroupId!, slotId: view.sourceSlotId!, itemType: raw, count: 1, ignoreStock: false };
        dense.patchRuntimeSlot(patch);
      }
    }
  });

  it("真实四层明阵在十秒时将混带上的两种原料各转化一次，分影炉南口保持一层晦", () => {
    const doc = createWorldDocument();
    const rotations = [0, 90, 180, 270] as const;
    for (const [index, rotation] of rotations.entries()) {
      const definitionId = index === 0 ? "magic_spawner_2" : "magic_spawner_1";
      const def = registry.queries.findEntityDefinition(definitionId)!;
      const offset = resolveLocalRangeGridRect({ x: 0, y: 0 }, def.footprint, rotation, def.ranges!.find(r => r.id === "east")!.localRect);
      const id = "forge" + index;
      doc.entities[id] = { id, definitionId, rotation, position: { x: 20 - offset.x, y: 20 - offset.y }, tags: [],
        config: { channelRecipes: index === 0 ? { east: ming, south: hui } : { east: "r_magic_spawner_ming" } } };
      doc.entityOrder.push(id);
    }
    const raw = ["item_xiranite_powder", "item_copper_nugget"];
    for (const [index, original] of raw.entries()) {
      const id = "belt" + index;
      doc.entities[id] = { id, definitionId: "belt_straight_1x1", rotation: 0, position: { x: 20 + index * 2, y: 21 }, tags: [],
        config: { "storageSlotGroups[0].slots[0].initialItemType": original, "storageSlotGroups[0].slots[0].initialCount": 1 } };
      doc.entityOrder.push(id);
    }
    const topology = compileSimulationTopology({ document: doc, registry, simulationMode: "single-base",
      standardTickRate: 4, poweredEntityIds: new Set(doc.entityOrder) });
    const denseLayout = compileFactorioDenseTopologyLayout(topology, registry);
    const kernel = new FactorioDenseSimulationKernel(topology, denseLayout, registry, undefined, { next() { throw Error("四层明不抽样"); } });
    // AI-REMOVED 2026-12-06:
    // Reason: 恢复 5 路并行 consumption-channel 后，2 件有限库存会在 tick 41 边界同时耗尽并失去气耗授权，改用不减库存的恒定供气。
    // Trigger: 5 路并行耗气在 10 秒边界同时消耗完有限库存导致四层明/一层晦结算时断气。
    // Evidence: 同文件上一用例已使用 count: 1, ignoreStock: true 维持 10 秒跨周期供气。
    // Replacement: 下方 ignoreStock: true 供气调用。
    // Risk: Low - 本用例测试的是四层明 + 一层晦阵列转化与混带产耗，而非有限库存耗尽。
    // Human Review: Required
    //
    // Original code:
    // for (const [i] of rotations.entries()) kernel.patchRuntimeSlot({ entityId: "forge" + i, storageGroupId: CONSUMPTION_STORAGE_GROUP_ID,
    //   slotId: CONSUMPTION_SLOT_ID, itemType: "item_gas_xiranite", count: 2, ignoreStock: false });
    for (const [i] of rotations.entries()) kernel.patchRuntimeSlot({ entityId: "forge" + i, storageGroupId: CONSUMPTION_STORAGE_GROUP_ID,
      slotId: CONSUMPTION_SLOT_ID, itemType: "item_gas_xiranite", count: 1, ignoreStock: true });
    const initial = kernel.createCheckpoint();
    for (const item of raw) {
      const itemIndex = denseLayout.dictionary.itemIds.indexOf(item);
      expect(initial.slotCounts.reduce((total, count, slot) => total + (initial.slotItemIndexes[slot] === itemIndex ? count : 0), 0)).toBe(1);
    }
    kernel.advanceToTick(41);
    expect(kernel.periodicRegionSnapshots.map(r => [r.effect, r.layers, r.progressTimeUnits]))
      .toEqual(expect.arrayContaining([["ming", 4, 0], ["hui", 1, 0]]));
    const checkpoint = kernel.createCheckpoint();
    for (const [i, output] of ["item_xiranite_ming", "item_copper_ming"].entries()) {
      expect(checkpoint.warehouseProducedTotals[denseLayout.dictionary.itemIds.indexOf(output)]).toBe(1);
      expect(checkpoint.warehouseConsumedTotals[denseLayout.dictionary.itemIds.indexOf(raw[i]!)]).toBe(1);
    }
  });

  // AI-REMOVED 2026-12-06:
  // Reason: magic_spawner_2 已恢复 5 路耗气（共 7 通道），且 FactorioDenseSimulationKernel.restoreLegacyFurnaceChannelLayout 已移除。
  // Trigger: 废弃临时单耗气通道布局与旧检查点重排逻辑。
  // Evidence: src/simulation/factorio-dense/factorio-dense-simulation-kernel.ts 已注释移除 restoreLegacyFurnaceChannelLayout。
  // Replacement: 下方 7 通道（5 消耗 + east + south）检查点创建与恢复测试。
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // it("Dense 恢复六通道旧炉检查点时释放多余气体预留并继续两个投影", () => {
  //   const doc = layout({ east: ming, south: ming });
  //   const topology = compileSimulationTopology({ document: doc, registry, simulationMode: "single-base",
  //     standardTickRate: 4, poweredEntityIds: new Set(doc.entityOrder) });
  //   const denseLayout = compileFactorioDenseTopologyLayout(topology, registry);
  //   const kernel = new FactorioDenseSimulationKernel(topology, denseLayout, registry);
  //   kernel.patchRuntimeSlot({ entityId: "forge", storageGroupId: CONSUMPTION_STORAGE_GROUP_ID, slotId: CONSUMPTION_SLOT_ID,
  //     itemType: "item_gas_xiranite", count: 3, ignoreStock: false });
  //   kernel.advanceToTick(25);
  //   const curr = kernel.createCheckpoint();
  //   const reservation = curr.channelReservations[0]![0]!;
  //   const slotReserved = curr.slotReserved.slice();
  //   const slot = denseLayout.slotStorageIndexes[reservation.slotIndex]!;
  //   slotReserved[slot] = slotReserved[slot]! + reservation.amount;
  //   const indexes = [0, 0, 0, 0, 0, 1];
  //   const old = { ...curr, slotReserved,
  //     channelRecipeIndexes: Int32Array.from(indexes, i => curr.channelRecipeIndexes[i]!),
  //     channelProgressTicks: Float64Array.from(indexes, i => curr.channelProgressTicks[i]!),
  //     channelStates: Uint8Array.from([curr.channelStates[0]!, curr.channelStates[0]!, 0, 0, 0, curr.channelStates[1]!]),
  //     channelRunIds: Uint32Array.from(indexes, i => curr.channelRunIds[i]!),
  //     channelReservations: [curr.channelReservations[0]!, curr.channelReservations[0]!, null, null, null, curr.channelReservations[1]!],
  //     channelInputItems: indexes.map(i => curr.channelInputItems[i] ?? null),
  //   };
  //   const resumed = new FactorioDenseSimulationKernel(topology, denseLayout, registry);
  //   resumed.restoreCheckpoint(old);
  //   expect(resumed.createCheckpoint().slotReserved).toEqual(curr.slotReserved);
  //   expect(resumed.periodicRegionSnapshots.map(r => [r.effect, r.progressTimeUnits])).toEqual([["ming", 18000], ["ming", 18000]]);
  // });
  it("Dense 创建并恢复七通道分影炉检查点后完整还原多路并发预留与双口投影进度", () => {
    const doc = layout({ east: ming, south: hui });
    const rate = 4;
    const topology = compileSimulationTopology({ document: doc, registry, simulationMode: "single-base",
      standardTickRate: rate, poweredEntityIds: new Set(doc.entityOrder) });
    expect(topology.devices["device:forge"]!.recipeChannels.map(ch => ch.id))
      .toEqual([...CONSUMPTION_CHANNEL_IDS, "east", "south"]);

    const denseLayout = compileFactorioDenseTopologyLayout(topology, registry);
    const consumeNodeId = topology.devices["device:forge"]!.nodeIds.find(
      id => topology.nodes[id]?.sourceStorageSlotGroupId === CONSUMPTION_STORAGE_GROUP_ID,
    )!;
    const consumeStorageIndex = denseLayout.slotStorageIndexes[
      denseLayout.dictionary.slotIds.indexOf(topology.nodes[consumeNodeId]!.slotIds[0]!)
    ]!;
    const gasItemIndex = denseLayout.dictionary.itemIds.indexOf("item_gas_xiranite");
    const deviceIndex = denseLayout.dictionary.deviceIds.indexOf("device:forge");

    const kernel = new FactorioDenseSimulationKernel(topology, denseLayout, registry);
    kernel.patchRuntimeSlot({ entityId: "forge", storageGroupId: CONSUMPTION_STORAGE_GROUP_ID, slotId: CONSUMPTION_SLOT_ID,
      itemType: "item_gas_xiranite", count: 3, ignoreStock: false });
    kernel.advanceToTick(1 + rate * 6);

    const checkpoint = kernel.createCheckpoint();
    expect(checkpoint.channelStates).toHaveLength(7);
    expect(checkpoint.slotCounts[consumeStorageIndex]).toBe(3);
    expect(checkpoint.slotReserved[consumeStorageIndex]).toBe(3);

    const resumed = new FactorioDenseSimulationKernel(topology, denseLayout, registry);
    resumed.restoreCheckpoint(checkpoint);
    expect(resumed.createCheckpoint()).toEqual(checkpoint);
    expect(resumed.state.readSlot(consumeStorageIndex)).toMatchObject({ count: 3, reserved: 3 });
    expect(resumed.periodicRegionSnapshots).toHaveLength(2);
    expect(resumed.periodicRegionSnapshots).toEqual(expect.arrayContaining([
      expect.objectContaining({ gridRect: { x: 19, y: 10, width: 5, height: 5 }, effect: "ming", layers: 1, progressTimeUnits: 18000 }),
      expect.objectContaining({ gridRect: { x: 10, y: 19, width: 5, height: 5 }, effect: "hui", layers: 1, progressTimeUnits: 18000 }),
    ]));
    expect(resumed.createDeviceSnapshot(deviceIndex).channelRecipes).toMatchObject({
      [CONSUMPTION_CHANNEL_IDS[0]]: { isProgressing: true, progressTicks: 24 },
      [CONSUMPTION_CHANNEL_IDS[1]]: { isProgressing: true, progressTicks: 24 },
      [CONSUMPTION_CHANNEL_IDS[2]]: { isProgressing: true, progressTicks: 24 },
      east: { recipeId: ming, isProgressing: true, progressTicks: 24 },
      south: { recipeId: hui, isProgressing: true, progressTicks: 24 },
    });

    resumed.advanceToTick(1 + rate * 7);
    expect(resumed.periodicRegionSnapshots).toHaveLength(2);
    expect(resumed.periodicRegionSnapshots).toEqual(expect.arrayContaining([
      expect.objectContaining({ gridRect: { x: 19, y: 10, width: 5, height: 5 }, effect: "ming", layers: 1, progressTimeUnits: 21000 }),
      expect.objectContaining({ gridRect: { x: 10, y: 19, width: 5, height: 5 }, effect: "hui", layers: 1, progressTimeUnits: 21000 }),
    ]));

    resumed.advanceToTick(1 + rate * 10);
    expect(resumed.state.readSlot(consumeStorageIndex)).toMatchObject({ count: 0, reserved: 0 });
    expect(resumed.createCheckpoint().warehouseConsumedTotals[gasItemIndex]).toBe(3);
  });


  it("两个投影均从世界时间的六秒处继续", () => {
    const doc = layout({ east: hui, south: hui });
    const topology = compileSimulationTopology({ document: doc, registry, simulationMode: "single-base",
      standardTickRate: 4, poweredEntityIds: new Set(doc.entityOrder) });
    const compiled = compilePeriodicEnvironment(topology, registry, id => id)!;
    const runtime = compiled.createRuntime({ next: () => .5 }, () => false, () => () => "hui");
    runtime.seek(18_000);
    expect(runtime.snapshots(18000).map(region => [region.effect, region.progressTimeUnits]))
      .toEqual([["hui", 18000], ["hui", 18000]]);
    expect(runtime.nextBoundary).toBe(30000);
  });
});

it.each([
  ["west-forge", "north-forge"],
  ["north-forge", "west-forge"],
])("%s 先通气时衡阵为零阶，两侧有效后在下个边界转化", (firstForge, secondForge) => {
  const blueprint = loadBlueprintFromFile("src/tests/fixtures/blueprints/collections/req048/formation-layout-tier.schema7.json");
  const document = createWorldDocumentFromBlueprint(blueprint);
  const rate = 4;
  const topology = compileSimulationTopology({ document, registry, simulationMode: "single-base", standardTickRate: rate,
    poweredEntityIds: new Set(document.entityOrder) });
  const denseLayout = compileFactorioDenseTopologyLayout(topology, registry);
  const kernel = new FactorioDenseSimulationKernel(topology, denseLayout, registry);
  const supplyGas = (entityId: string) => kernel.patchRuntimeSlot({ entityId, storageGroupId: CONSUMPTION_STORAGE_GROUP_ID,
    slotId: CONSUMPTION_SLOT_ID, itemType: "item_gas_xiranite", count: 1, ignoreStock: true });
  const rawIndex = denseLayout.dictionary.itemIds.indexOf("item_xiranite_powder");
  const productIndex = denseLayout.dictionary.itemIds.indexOf("item_xiranite_enr_heng");
  const countStock = (itemIndex: number) => {
    const { slotCounts, slotItemIndexes } = kernel.createCheckpoint();
    return slotCounts.reduce((total, count, slot) => total + (slotItemIndexes[slot] === itemIndex ? count : 0), 0);
  };
  const firstSettlement = 1 + rate * 10;
  const secondSettlement = firstSettlement + rate * 10;

  kernel.advanceToTick(1);
  expect(kernel.periodicRegionSnapshots).toMatchObject([{ effect: "heng", layers: 0, active: false }]);
  expect(countStock(rawIndex)).toBe(1);

  supplyGas(firstForge);
  kernel.advanceToTick(firstSettlement);
  const runningForge = denseLayout.dictionary.deviceIds.indexOf("device:" + firstForge);
  expect(kernel.createDeviceSnapshot(runningForge).channelRecipes.east).toMatchObject({ state: "running" });
  expect(kernel.periodicRegionSnapshots).toMatchObject([{ effect: "heng", layers: 0, active: false, progressTimeUnits: 0 }]);
  expect(countStock(rawIndex)).toBe(1);
  expect(kernel.createCheckpoint().warehouseConsumedTotals[rawIndex]).toBe(0);

  supplyGas(secondForge);
  kernel.advanceToTick(secondSettlement - 1);
  expect(kernel.periodicRegionSnapshots).toMatchObject([{ effect: "heng", layers: 1, active: true }]);
  expect(countStock(rawIndex)).toBe(1);

  kernel.advanceToTick(secondSettlement);
  expect(countStock(rawIndex)).toBe(0);
  expect(countStock(productIndex)).toBe(1);
  const settled = kernel.createCheckpoint();
  expect(settled.warehouseConsumedTotals[rawIndex]).toBe(1);
  expect(settled.warehouseProducedTotals[productIndex]).toBe(1);
});
