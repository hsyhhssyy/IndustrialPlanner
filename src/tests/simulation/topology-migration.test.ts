import { loadBlueprintVariantFromFile, loadBlueprintFromFile } from "./blueprint-test-helpers";
import { describe, expect, it } from "vitest";

import type { BlueprintDocument } from "@/domain/document/blueprint-document";
import {
  createWorldDocument,
  type WorldDocument,
  type WorldEntity,
} from "@/domain/document/world-document";
import { runBlueprintSimulation } from "./blueprint-runner";
import { compileSimulationTopology } from "@/simulation/topology/compiler";
import { createSimulationTopologyMigration } from "@/simulation/topology/migration";
import { createRegistryContract } from "@/registry";
// AI-REMOVED 2026-09-14:
// Reason: 场景构造已批量固化为带版本的蓝图文件。
// Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
// Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
// Replacement: src/tests/fixtures/blueprints/simulation/topology-migration/index.json
// Risk: Low；断言与被测动作不变。
// Human Review: Required
// Original code:
// import {
//   createBlueprint,
//   createEntity,
//   findSlot,
// } from "./blueprint-test-helpers";
import { findSlot } from "./blueprint-test-helpers";

function createGrinderBlueprint(
  name: string,
  position: WorldEntity["position"],
  initialItemType: string,
  initialCount: number,
): BlueprintDocument {
  // AI-REMOVED 2026-09-14:
  // Reason: 场景构造已批量固化为带版本的蓝图文件。
  // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
  // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
  // Replacement: src/tests/fixtures/blueprints/simulation/topology-migration/index.json
  // Risk: Low；断言与被测动作不变。
  // Human Review: Required
  // Original code:
  // createBlueprint(name, [
  //     createEntity("grinder", "grinder_1", position.x, position.y, 0, {
  //       "storageSlotGroups[0].slots[0].initialItemType": initialItemType,
  //       "storageSlotGroups[0].slots[0].initialCount": initialCount,
  //     }),
  //   ])
  return loadBlueprintVariantFromFile("src/tests/fixtures/blueprints/simulation/topology-migration/index.json", "scene-01", { initialCount, initialItemType, name, position });
}

function createLinkedGrinderBlueprint(): BlueprintDocument {
  // AI-REMOVED 2026-09-14:
  // Reason: 场景构造已批量固化为带版本的蓝图文件。
  // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
  // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
  // Replacement: src/tests/fixtures/blueprints/simulation/topology-migration/index.json
  // Risk: Low；断言与被测动作不变。
  // Human Review: Required
  // Original code:
  // createBlueprint(
  //     "linked-grinder",
  //     [
  //       createEntity("grinder", "grinder_1", 0, 0, 0, {
  //         "storageSlotGroups[0].slots[0].initialItemType": "item_iron_nugget",
  //         "storageSlotGroups[0].slots[0].initialCount": 1,
  //       }),
  //       createEntity("storage", "storager_1", 5, 0),
  //     ],
  //     [{
  //       id: "storage-to-grinder",
  //       linkType: "share-cap",
  //       source: {
  //         entityId: "storage",
  //         storageSlotGroupId: "storage_slot_1",
  //         slotId: "slot_1",
  //       },
  //       target: {
  //         entityId: "grinder",
  //         storageSlotGroupId: "item_input_buffer",
  //         slotId: "input_slot_1",
  //       },
  //     }],
  //   )
  return loadBlueprintFromFile("src/tests/fixtures/blueprints/simulation/topology-migration/scene-02-linked-grinder-aa285dd5.schema7.json");
}

describe("REQ-076: topology migration", () => {
  it("covers topology-migration scenarios as blueprint pairs instead of private runtime state mutation", async () => {
    const original = await runBlueprintSimulation({
      blueprint: createGrinderBlueprint("migration-original", { x: 0, y: 0 }, "item_iron_nugget", 1),
      registry: createRegistryContract(),
      maxTickNumber: 0,
    });
    const moved = await runBlueprintSimulation({
      blueprint: createGrinderBlueprint("migration-moved", { x: 1, y: 0 }, "item_iron_nugget", 1),
      registry: createRegistryContract(),
      maxTickNumber: 0,
    });
    const configChanged = await runBlueprintSimulation({
      blueprint: createGrinderBlueprint("migration-config-changed", { x: 0, y: 0 }, "item_copper_ore", 2),
      registry: createRegistryContract(),
      maxTickNumber: 0,
    });
    const linked = await runBlueprintSimulation({
      blueprint: createLinkedGrinderBlueprint(),
      registry: createRegistryContract(),
      maxTickNumber: 0,
    });

    expect(moved.topology.documentHash).not.toBe(original.topology.documentHash);
    expect(findSlot(moved, 0, "grinder", "item_input_buffer", "input_slot_1"))
      .toMatchObject({
        itemType: "item_iron_nugget",
        count: 1,
      });
    expect(findSlot(configChanged, 0, "grinder", "item_input_buffer", "input_slot_1"))
      .toMatchObject({
        itemType: "item_copper_ore",
        count: 2,
      });
    expect(linked.blueprint.slotLinkCount).toBe(1);
    expect(linked.topology.diagnosticCount).toBe(0);
  });

  it("resets only the switched device when definition and links change", () => {
    const registry = createRegistryContract();
    const previousDocument = createVariantSwitchDocument("filling_pd_mc_1", [
      createStorageToFactorySlotLink(),
    ]);
    const nextDocument = createVariantSwitchDocument(
      "filling_pd_mc_1_liquid",
      [],
    );
    const previousTopology = compileSimulationTopology({
      document: previousDocument,
      registry,
      simulationMode: "single-base",
      poweredEntityIds: new Set(previousDocument.entityOrder),
    });
    const nextTopology = compileSimulationTopology({
      document: nextDocument,
      registry,
      simulationMode: "single-base",
      poweredEntityIds: new Set(nextDocument.entityOrder),
    });

    const migration = createSimulationTopologyMigration({
      previousDocument,
      nextDocument,
      previousTopology,
      nextTopology,
      baseTickNumber: 42,
    });

    expect(migration).toEqual({
      baseTickNumber: 42,
      resetDeviceIds: ["device:factory"],
    });
  });

});

function createVariantSwitchDocument(
  factoryDefinitionId: string,
  slotLinks: WorldDocument["slotLinks"],
): WorldDocument {
  const document = createWorldDocument();
  document.entities = {
    storage: createDocumentEntity("storage", "storager_1", 4, 10),
    factory: createDocumentEntity("factory", factoryDefinitionId, 10, 10),
  };
  document.entityOrder = ["storage", "factory"];
  document.slotLinks = [...slotLinks];
  return document;
}

function createDocumentEntity(
  id: string,
  definitionId: string,
  x: number,
  y: number,
): WorldEntity {
  return {
    id,
    definitionId,
    position: { x, y },
    rotation: 0,
    config: {},
    tags: [],
  };
}

function createStorageToFactorySlotLink(): WorldDocument["slotLinks"][number] {
  return {
    id: "storage-to-factory",
    linkType: "share-cap",
    source: {
      entityId: "storage",
      storageSlotGroupId: "storage_slot_1",
      slotId: "slot_1",
    },
    target: {
      entityId: "factory",
      storageSlotGroupId: "item_input_buffer",
      slotId: "input_slot_1",
    },
  };
}
