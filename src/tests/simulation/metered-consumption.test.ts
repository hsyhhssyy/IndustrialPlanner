import { createBlueprintDocument, type BlueprintDocument } from "@/domain/document/blueprint-document";
import { loadBlueprintVariantFromFile, loadBlueprintFromFile } from "./blueprint-test-helpers";
import { describe, expect, it } from "vitest";

import { createRegistryContract } from "@/registry";
import { FactorioDenseSimulationKernel } from "@/simulation/factorio-dense/factorio-dense-simulation-kernel";
import { compileFactorioDenseTopologyLayout } from "@/simulation/factorio-dense/factorio-dense-topology";
import { compileSimulationTopology } from "@/simulation/topology/compiler";
import type { CompiledSimulationTopology } from "@/simulation/contracts/types";
// AI-REMOVED 2026-09-14:
// Reason: 场景构造已批量固化为带版本的蓝图文件。
// Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
// Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
// Replacement: src/tests/fixtures/blueprints/simulation/metered-consumption/index.json
// Risk: Low；断言与被测动作不变。
// Human Review: Required
// Original code:
// import {
//   createBlueprint,
//   createEntity,
//   createWorldDocumentFromBlueprint,
//   findSlot,
//   getDevice,
// } from "./blueprint-test-helpers";
// AI-REMOVED 2026-09-14:
// Reason: 场景构造已批量固化为带版本的蓝图文件。
// Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
// Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
// Replacement: BlueprintDocument 类型与现有文件装载器
// Risk: Low；断言与被测动作不变。
// Human Review: Required
// Original code:
// import { createBlueprint, createWorldDocumentFromBlueprint, findSlot, getDevice } from "./blueprint-test-helpers";
import { createWorldDocumentFromBlueprint, findSlot, getDevice } from "./blueprint-test-helpers";
import { runBlueprintSimulation } from "./blueprint-runner";
import { describeSimulationEngineMatrix } from "./simulation-engine-matrix";

const registry = createRegistryContract();

describeSimulationEngineMatrix("consumption channel device gate", (engineKind) => {
  it("does not start a normal recipe while the consumption buffer is empty", async () => {
    const finalTick = 2;
    // AI-REMOVED 2026-09-14:
    // Reason: 场景构造已批量固化为带版本的蓝图文件。
    // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
    // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
    // Replacement: src/tests/fixtures/blueprints/simulation/metered-consumption/index.json
    // Risk: Low；断言与被测动作不变。
    // Human Review: Required
    // Original code:
    // createBlueprint(`empty-consumption-${engineKind}`, [
    //         createEntity("transmuter", "transmuter_2_gastrans", 0, 0, 0, {
    //           channelRecipes: { default: "liquid_transmuter_2_gas_gas_copper_1" },
    //           "storageSlotGroups[0].slots[0].initialItemType": "item_copper_nugget",
    //           "storageSlotGroups[0].slots[0].initialCount": 2,
    //         }),
    //         createEntity("power", "power_diffuser_1", 5, 0),
    //       ])
    const report = await runBlueprintSimulation({
      blueprint: loadBlueprintVariantFromFile("src/tests/fixtures/blueprints/simulation/metered-consumption/index.json", "scene-01", { engineKind }),
      registry,
      maxTickNumber: finalTick,
      engineKind,
    });

    expect(getDevice(report, finalTick, "transmuter").channelRecipes.default ?? null)
      .toBeNull();
    expect(getDevice(report, finalTick, "transmuter").statusWarning).toBe("missing-device-consumption");
    expect(findSlot(
      report,
      finalTick,
      "transmuter",
      "consume_buffer",
      "consume_slot",
    )).toMatchObject({ itemType: null, count: 0, reserved: 0 });
    expect(findSlot(
      report,
      finalTick,
      "transmuter",
      "item_input_buffer",
      "input_item_slot_1",
    )).toMatchObject({ itemType: "item_copper_nugget", count: 2, reserved: 0 });
  });
});

describe("consumption channel device mechanism", () => {
  it("compiles every consumption input to one real capacity-five slot and five leading channels", () => {
    for (const definitionId of [
      "transmuter_1_gastrans",
      "transmuter_1_liquidtrans",
      "transmuter_2_gastrans",
      "transmuter_2_solidtrans",
      "vaporizer_1",
      ] as const) {
      // AI-REMOVED 2026-09-14:
      // Reason: 场景构造已批量固化为带版本的蓝图文件。
      // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
      // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
      // Replacement: src/tests/fixtures/blueprints/simulation/metered-consumption/index.json
      // Risk: Low；断言与被测动作不变。
      // Human Review: Required
      // Original code:
      // createBlueprint(`synthetic-${definitionId}`, [
      //         createEntity("device", definitionId, 0, 0),
      //       ])
      const topology = compilePoweredBlueprint(loadBlueprintVariantFromFile("src/tests/fixtures/blueprints/simulation/metered-consumption/index.json", "scene-02", { definitionId }));
      const device = topology.devices["device:device"]!;
      const portId = device.portIds.find(
        (candidate) => topology.ports[candidate]?.direction === "input"
          && topology.nodes[topology.ports[candidate]!.boundNodeIds[0]!]
            ?.sourceStorageSlotGroupId === "consume_buffer",
      )!;
      const nodeId = topology.ports[portId]!.boundNodeIds[0]!;
      const slotId = topology.nodes[nodeId]!.slotIds[0]!;

      expect(topology.nodes[nodeId]?.sourceStorageSlotGroupId).toBe("consume_buffer");
      expect(topology.slots[slotId]).toMatchObject({
        sourceStorageSlotGroupId: "consume_buffer",
        capacity: 5,
        initialItemType: null,
        initialCount: 0,
      });
      expect(device.consumptionChannelCount).toBe(5);
      expect(device.recipeChannels.slice(0, 5).every(
        (channel) => channel.type === "consumption-channel",
      )).toBe(true);
      expect(device.recipeChannels.slice(5).every(
        (channel) => channel.type === "normal-channel",
      )).toBe(true);
    }
  });

  it("compiles magic spawners with the same capacity-five consume buffer and five leading consumption channels", () => {
    for (const definitionId of ["magic_spawner_1", "magic_spawner_2"] as const) {
      const topology = compilePoweredBlueprint(createMinimalDeviceBlueprint(definitionId));
      const device = topology.devices["device:device"]!;
      const portId = device.portIds.find(
        (candidate) => topology.ports[candidate]?.direction === "input"
          && topology.nodes[topology.ports[candidate]!.boundNodeIds[0]!]
            ?.sourceStorageSlotGroupId === "consume_buffer",
      )!;
      const nodeId = topology.ports[portId]!.boundNodeIds[0]!;
      const slotId = topology.nodes[nodeId]!.slotIds[0]!;

      expect(topology.nodes[nodeId]?.sourceStorageSlotGroupId).toBe("consume_buffer");
      expect(topology.slots[slotId]).toMatchObject({
        sourceStorageSlotGroupId: "consume_buffer",
        capacity: 5,
        initialItemType: null,
        initialCount: 0,
      });
      expect(device.consumptionChannelCount).toBe(5);
      expect(device.recipeChannels.slice(0, 5).every(
        (channel) => channel.type === "consumption-channel",
      )).toBe(true);
      expect(device.recipeChannels.slice(5).every(
        (channel) => channel.type === "normal-channel",
      )).toBe(true);
    }
  });

  it.each([
    ["magic_spawner_1", "r_magic_spawner_xiranite_consumption_internal"],
    ["magic_spawner_2", "r_bipolar_magic_spawner_xiranite_consumption_internal"],
  ] as const)(
    "starts five concurrent consumption channels and resets them together after ten seconds on %s",
    (definitionId, expectedRecipeId) => {
      const topology = compilePoweredBlueprint(createMinimalDeviceBlueprint(definitionId));
      const test = createConsumptionRuntime(topology, "device");
      test.put("consume_buffer", "item_gas_xiranite", 5);
      test.at(0);
      const recipes = test.active();
      expect(recipes).toHaveLength(5);
      expect(new Set(recipes.map((recipe) => recipe.recipeId)))
        .toEqual(new Set([expectedRecipeId]));
      expect(test.read("consume_buffer")).toMatchObject({ count: 5, reserved: 5 });
      expect(getStorageSlot(topology, "device:device", "consume_buffer").capacity).toBe(5);
      test.kernel.advanceToTick(test.kernel.tickNumber + topology.standardTickRate * 10 - 1);
      expect(test.read("consume_buffer")).toMatchObject({ count: 5, reserved: 5 });
      test.at(10);
      expect(test.active()).toHaveLength(0);
      expect(test.read("consume_buffer")).toMatchObject({ count: 0, reserved: 0 });
    },
  );

  it("keeps one reserved item in the slot until exactly ten seconds complete", () => {
    // AI-REMOVED 2026-09-14:
    // Reason: 场景构造已批量固化为带版本的蓝图文件。
    // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
    // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
    // Replacement: src/tests/fixtures/blueprints/simulation/metered-consumption/index.json
    // Risk: Low；断言与被测动作不变。
    // Human Review: Required
    // Original code:
    // createBlueprint("one-consumption-item", [
    //       createEntity("vaporizer", "vaporizer_1", 0, 0),
    //     ])
    const topology = compilePoweredBlueprint(loadBlueprintFromFile("src/tests/fixtures/blueprints/simulation/metered-consumption/scene-03-one-consumption-item-62849b3a.schema7.json"));
    const test = createConsumptionRuntime(topology, "vaporizer");
    test.put("consume_buffer", "item_gas_inert", 1);
    test.at(0);
    expect(test.active()).toHaveLength(1);
    expect(test.read("consume_buffer")).toMatchObject({ count: 1, reserved: 1 });
    test.kernel.advanceToTick(test.kernel.tickNumber + topology.standardTickRate * 10 - 1);
    expect(test.read("consume_buffer").count).toBe(1);
    test.at(10);
    expect(test.read("consume_buffer")).toMatchObject({ count: 0, reserved: 0 });
  });

  it("starts five recipes concurrently and leaves no capacity for a sixth item", () => {
    // AI-REMOVED 2026-09-14:
    // Reason: 场景构造已批量固化为带版本的蓝图文件。
    // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
    // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
    // Replacement: src/tests/fixtures/blueprints/simulation/metered-consumption/index.json
    // Risk: Low；断言与被测动作不变。
    // Human Review: Required
    // Original code:
    // createBlueprint("five-consumption-items", [
    //       createEntity("vaporizer", "vaporizer_1", 0, 0),
    //     ])
    const topology = compilePoweredBlueprint(loadBlueprintFromFile("src/tests/fixtures/blueprints/simulation/metered-consumption/scene-04-five-consumption-items-d13b6eff.schema7.json"));
    const test = createConsumptionRuntime(topology, "vaporizer");
    test.put("consume_buffer", "item_gas_inert", 5);
    test.at(0);
    const recipes = test.active();
    expect(recipes).toHaveLength(5);
    expect(new Set(recipes.map(recipe => recipe.recipeId)))
      .toEqual(new Set(["r_gas_diffuser_inert_gas_environment_basic"]));
    expect(test.read("consume_buffer")).toMatchObject({ count: 5, reserved: 5 });
    expect(getStorageSlot(topology, "device:vaporizer", "consume_buffer").capacity).toBe(5);
  });

  it("starts and completes consumption while the device is outside every power range", () => {
    // AI-REMOVED 2026-09-14:
    // Reason: 场景构造已批量固化为带版本的蓝图文件。
    // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
    // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
    // Replacement: src/tests/fixtures/blueprints/simulation/metered-consumption/index.json
    // Risk: Low；断言与被测动作不变。
    // Human Review: Required
    // Original code:
    // createBlueprint("out-of-range-consumption", [
    //       createEntity("transmuter", "transmuter_1_gastrans", 0, 0),
    //     ])
    const topology = compileBlueprint(loadBlueprintFromFile("src/tests/fixtures/blueprints/simulation/metered-consumption/scene-05-out-of-range-consumption-cd40b977.schema7.json"), false);
    const test = createConsumptionRuntime(topology, "transmuter");
    test.kernel.setPowerMode("real");
    test.put("consume_buffer", "item_liquid_xiranite", 1);
    expect(topology.devices["device:transmuter"]!.powerStatus).toBe("out-of-power-range");
    test.at(0);
    expect(test.active()).toHaveLength(1);
    test.at(10);
    expect(test.read("consume_buffer")).toMatchObject({ count: 0, reserved: 0 });
  });

  it("keeps staggered arrivals on independent ten-second lifetimes", () => {
    // AI-REMOVED 2026-09-14:
    // Reason: 场景构造已批量固化为带版本的蓝图文件。
    // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
    // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
    // Replacement: src/tests/fixtures/blueprints/simulation/metered-consumption/index.json
    // Risk: Low；断言与被测动作不变。
    // Human Review: Required
    // Original code:
    // createBlueprint("staggered-consumption", [
    //       createEntity("vaporizer", "vaporizer_1", 0, 0),
    //     ])
    const topology = compilePoweredBlueprint(loadBlueprintFromFile("src/tests/fixtures/blueprints/simulation/metered-consumption/scene-06-staggered-consumption-5134c1df.schema7.json"));
    const test = createConsumptionRuntime(topology, "vaporizer");
    test.put("consume_buffer", "item_gas_inert", 1);
    test.at(5);
    test.put("consume_buffer", "item_gas_inert", 2, true);
    test.at(10);
    expect(test.read("consume_buffer").count).toBe(1);
    expect(test.active()).toHaveLength(1);
    test.at(16);
    expect(test.read("consume_buffer")).toMatchObject({ count: 0, reserved: 0 });
  });

  it("starts a normal recipe in the same settle frame, then freezes and resumes it with consumption", () => {
    const recipeId = "liquid_transmuter_1_gas_gas_xiranite_enr_1";
    // AI-REMOVED 2026-09-14:
    // Reason: 场景构造已批量固化为带版本的蓝图文件。
    // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
    // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
    // Replacement: src/tests/fixtures/blueprints/simulation/metered-consumption/index.json
    // Risk: Low；断言与被测动作不变。
    // Human Review: Required
    // Original code:
    // createBlueprint("consumption-gated-transmuter", [
    //       createEntity("transmuter", "transmuter_1_gastrans", 0, 0, 0, {
    //         channelRecipes: { default: recipeId },
    //       }),
    //     ])
    const topology = compilePoweredBlueprint(loadBlueprintFromFile("src/tests/fixtures/blueprints/simulation/metered-consumption/scene-07-consumption-gated-transmuter-db40639e.schema7.json"));
    const test = createConsumptionRuntime(topology, "transmuter");
    test.put("consume_buffer", "item_liquid_xiranite", 1);
    test.at(4);
    test.put("liquid_input_buffer", "item_liquid_xiranite_enr", 2, true);
    test.at(5);
    expect(test.normal()).toMatchObject({ recipeId, state: "running" });
    test.at(10);
    expect(test.read("consume_buffer").count).toBe(0);
    const frozen = test.normal()?.progressTicks;
    expect(frozen).toBeGreaterThan(0);
    test.at(11);
    expect(test.normal()?.progressTicks).toBe(frozen);
    test.put("consume_buffer", "item_liquid_xiranite", 1, true);
    test.at(13);
    expect(test.normal()?.progressTicks).toBeGreaterThan(frozen!);
  });

  it("仅在设备消耗是唯一启动条件缺口时发出提示，并在供料后清除", () => {
    const topology = compilePoweredBlueprint(loadBlueprintFromFile("src/tests/fixtures/blueprints/simulation/metered-consumption/scene-07-consumption-gated-transmuter-db40639e.schema7.json"));
    const test = createConsumptionRuntime(topology, "transmuter");
    const initialCheckpoint = test.kernel.createCheckpoint();
    expect(test.snapshot().block).toBe(false);
    test.at(0);
    expect(test.statusWarning()).toBeUndefined();

    test.put("liquid_input_buffer", "item_liquid_xiranite_enr", 2, true);
    test.at(1);
    expect(test.statusWarning()).toBe("missing-device-consumption");

    test.kernel.setPowerConsumptionOverride(1_000_000);
    test.kernel.setPowerMode("real");
    test.at(2);
    expect(test.statusWarning()).toBeUndefined();

    test.kernel.setPowerMode("infinite");
    expect(test.statusWarning()).toBe("missing-device-consumption");
    test.put("consume_buffer", "item_liquid_xiranite", 1, true);
    test.at(3);
    expect(test.normal()?.state).toBe("running");
    expect(test.statusWarning()).toBeUndefined();

    test.kernel.restoreCheckpoint(initialCheckpoint);
    expect(test.snapshot().block).toBe(false);
    expect(test.statusWarning()).toBeUndefined();
  });

  it("runs consumption without power and commits waiting output after power and consumption stop", () => {
    // AI-REMOVED 2026-09-14:
    // Reason: 场景构造已批量固化为带版本的蓝图文件。
    // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
    // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
    // Replacement: src/tests/fixtures/blueprints/simulation/metered-consumption/index.json
    // Risk: Low；断言与被测动作不变。
    // Human Review: Required
    // Original code:
    // createBlueprint("powerless-consumption", [
    //       createEntity("transmuter", "transmuter_1_gastrans", 0, 0, 0, {
    //         channelRecipes: { default: "liquid_transmuter_1_gas_gas_water_1" },
    //         "storageSlotGroups[0].slots[0].initialItemType": "item_liquid_water",
    //         "storageSlotGroups[0].slots[0].initialCount": 1,
    //         "storageSlotGroups[1].slots[0].initialItemType": "item_gas_water",
    //         "storageSlotGroups[1].slots[0].initialCount": 50,
    //       }),
    //     ])
    const topology = compilePoweredBlueprint(loadBlueprintFromFile("src/tests/fixtures/blueprints/simulation/metered-consumption/scene-08-powerless-consumption-67b7fae1.schema7.json"));
    const test = createConsumptionRuntime(topology, "transmuter");
    test.kernel.setPowerConsumptionOverride(1_000_000);
    test.kernel.setPowerMode("real");
    test.put("consume_buffer", "item_liquid_xiranite", 1);
    test.at(0);
    expect(test.active()).toHaveLength(1);
    expect(test.normal() ?? null).toBeNull();
    test.at(10);
    expect(test.read("consume_buffer").count).toBe(0);

    // 先在有电且有消耗许可时把普通配方推进到 waiting-output。
    test.kernel.setPowerMode("infinite");
    test.put("consume_buffer", "item_liquid_xiranite", 1);
    test.at(13);
    expect(test.normal()?.state).toBe("waiting-output");
    expect(test.statusWarning()).toBe("blocked-output");

    test.kernel.setPowerMode("real");
    test.at(21);
    const output = getStorageSlot(topology, "device:transmuter", "gas_output_buffer");
    const outputIndex = test.kernel.layout.dictionary.slotIds.indexOf(output.id);
    const prior = test.kernel.state.readSlot(outputIndex);
    test.kernel.state.writeSlot(outputIndex, { ...prior, count: prior.count - 1 });
    test.at(22);
    expect(test.normal() ?? null).toBeNull();
    expect(test.read("gas_output_buffer").count).toBe(50);
    expect(test.statusWarning()).toBeUndefined();
  });
});

function createMinimalDeviceBlueprint(definitionId: string): BlueprintDocument {
  return createBlueprintDocument({
    blueprintId: `minimal-${definitionId}`,
    version: "test-v1",
    name: definitionId,
    baseId: "wuling_protocol_core",
    initialGridPoint: { x: 0, y: 0 },
    entities: {
      device: {
        id: "device",
        definitionId,
        position: { x: 0, y: 0 },
        rotation: 0,
        config: {},
        tags: [],
      },
    },
    entityOrder: ["device"],
    slotLinks: [],
  });
}

function compilePoweredBlueprint(
  blueprint: BlueprintDocument,
): CompiledSimulationTopology {
  return compileBlueprint(blueprint, true);
}

function compileBlueprint(
  blueprint: BlueprintDocument,
  powered: boolean,
): CompiledSimulationTopology {
  const document = createWorldDocumentFromBlueprint(blueprint);
  return compileSimulationTopology({
    document,
    registry,
    simulationMode: "single-base",
    standardTickRate: 4,
    poweredEntityIds: powered ? new Set(document.entityOrder) : new Set(),
  });
}

function getStorageSlot(topology: CompiledSimulationTopology, deviceId: string, group: string) {
  const nodeId = topology.devices[deviceId]!.nodeIds.find(id => topology.nodes[id]?.sourceStorageSlotGroupId === group)!;
  return topology.slots[topology.nodes[nodeId]!.slotIds[0]!]!;
}

function createConsumptionRuntime(topology: CompiledSimulationTopology, entityId: string) {
  const deviceId = `device:${entityId}`;
  const layout = compileFactorioDenseTopologyLayout(topology, registry);
  const kernel = new FactorioDenseSimulationKernel(topology, layout, registry);
  const deviceIndex = layout.dictionary.deviceIds.indexOf(deviceId);
  const device = topology.devices[deviceId]!;
  const snapshot = () => kernel.createDeviceSnapshot(deviceIndex);
  const recipes = () => snapshot().channelRecipes;
  return {
    kernel,
    snapshot,
    put(group: string, itemType: string, count: number, fillRemaining = false) {
      const slot = getStorageSlot(topology, deviceId, group);
      kernel.patchRuntimeSlot({ entityId, storageGroupId: group, slotId: slot.sourceSlotId!,
        itemType, count, ignoreStock: false, ...(fillRemaining ? { fillRemaining: true as const } : {}) });
    },
    at(seconds: number) { kernel.advanceToTick(seconds * topology.standardTickRate + 1); },
    read(group: string) {
      const slot = getStorageSlot(topology, deviceId, group);
      return kernel.state.readSlot(layout.dictionary.slotIds.indexOf(slot.id));
    },
    active: () => device.recipeChannels.filter(channel => channel.type === "consumption-channel")
      .flatMap(channel => {
        const recipe = recipes()[channel.id];
        return recipe?.state === "running" ? [recipe] : [];
      }),
    normal: () => recipes()[device.recipeChannels.find(channel => channel.type === "normal-channel")!.id],
    statusWarning: () => snapshot().statusWarning,
  };
}
