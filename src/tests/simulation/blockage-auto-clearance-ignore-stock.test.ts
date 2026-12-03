import { describe, expect, it } from "vitest";

import { createRegistryContract } from "@/registry";

import { findFirstTick, findSlot, getDevice, getLastTick, loadBlueprintVariantFromFile } from "./blueprint-test-helpers";
import { runBlueprintSimulation } from "./blueprint-runner";

const FIXTURES = "src/tests/fixtures/blueprints/simulation/blockage-auto-clearance/index.json";
const DEVICE_ID = "reactor";
const BUFFER_ID = "shared_input_buffer";

describe("扩容反应池自动清堵的无限库存保护", () => {
  it("清除普通库存后，保留有余量和零计数的无限供料并恢复生产", async () => {
    const report = await runBlueprintSimulation({
      blueprint: loadBlueprintVariantFromFile(FIXTURES, "scene-01", {
        enabled: true,
        activeChannelCount: 2,
      }),
      maxDurationSeconds: 3,
      engineKind: "factorio-dense",
      registry: createRegistryContract(),
    });

    const firstBlockedTick = findFirstTick(report, (tick) =>
      tick.devices[DEVICE_ID]?.channelRecipes.ch1?.state === "waiting-output"
      && tick.devices[DEVICE_ID]?.channelRecipes.ch2?.state === "waiting-output");
    const finalTick = getLastTick(report);
    for (const tickNumber of [0, firstBlockedTick.tickNumber, finalTick.tickNumber]) {
      expect(findSlot(report, tickNumber, DEVICE_ID, BUFFER_ID, "input_slot_1")).toMatchObject({
        itemType: "item_liquid_water",
        count: 50,
        ignoreStock: true,
      });
      expect(findSlot(report, tickNumber, DEVICE_ID, BUFFER_ID, "input_slot_2")).toMatchObject({
        itemType: "item_xiranite_powder",
        count: 0,
        ignoreStock: true,
      });
    }

    expect(findSlot(report, 0, DEVICE_ID, BUFFER_ID, "input_slot_8")).toMatchObject({
      itemType: "item_liquid_xiranite",
      count: 50,
      ignoreStock: false,
    });
    expect(findSlot(report, firstBlockedTick.tickNumber, DEVICE_ID, BUFFER_ID, "input_slot_8")).toMatchObject({
      itemType: null,
      count: 0,
      ignoreStock: false,
    });

    const finalDevice = getDevice(report, finalTick.tickNumber, DEVICE_ID);
    expect(finalDevice.slotItems).toContainEqual(expect.objectContaining({
      itemType: "item_liquid_xiranite",
      count: 1,
      ignoreStock: false,
    }));
    expect(finalDevice.slotItems).toContainEqual(expect.objectContaining({
      itemType: "item_liquid_plant_grass_2",
      count: 1,
      ignoreStock: false,
    }));
  });
});
