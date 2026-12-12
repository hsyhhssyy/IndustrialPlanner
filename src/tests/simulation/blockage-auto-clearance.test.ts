import { describe, expect, it } from "vitest";

import { createRegistryContract } from "@/registry";

import { findFirstTick, findSlot, getDevice, getLastTick, loadBlueprintVariantFromFile } from "./blueprint-test-helpers";
import { runBlueprintSimulation } from "./blueprint-runner";

const FIXTURES = "src/tests/fixtures/blueprints/simulation/blockage-auto-clearance/index.json";
const DEVICE_ID = "reactor";
const BUFFER_ID = "shared_input_buffer";
const ORDINARY_SLOT_ID = "input_slot_7";

describe("扩容反应池自动清堵", () => {
  it.each([
    {
      description: "启用时恰好两个频道堵塞即清空普通缓存",
      enabled: true,
      waitingChannels: ["ch1", "ch2"],
      expectedItem: null,
      expectedCount: 0,
    },
    {
      description: "禁用时两个频道堵塞仍保留普通缓存",
      enabled: false,
      waitingChannels: ["ch1", "ch2"],
      expectedItem: "item_liquid_xiranite_lowpoly",
      expectedCount: 50,
    },
    {
      description: "启用时只有一个频道堵塞仍保留普通缓存",
      enabled: true,
      waitingChannels: ["ch1"],
      expectedItem: "item_liquid_xiranite_lowpoly",
      expectedCount: 50,
    },
  ])("$description", async ({ enabled, waitingChannels, expectedItem, expectedCount }) => {
    const report = await runBlueprintSimulation({
      blueprint: loadBlueprintVariantFromFile(FIXTURES, "scene-01", {
        enabled,
        activeChannelCount: waitingChannels.length,
      }),
      maxDurationSeconds: 3,
      engineKind: "factorio-dense",
      registry: createRegistryContract(),
    });

    expect(findSlot(report, 0, DEVICE_ID, BUFFER_ID, ORDINARY_SLOT_ID)).toMatchObject({
      itemType: "item_liquid_xiranite_lowpoly",
      count: 50,
      ignoreStock: false,
    });

    const firstBlockedTick = findFirstTick(report, (tick) =>
      tick.devices[DEVICE_ID]?.channelRecipes.ch1?.state === "waiting-output");
    const device = getDevice(report, firstBlockedTick.tickNumber, DEVICE_ID);
    const waitingOutput = Object.entries(device.channelRecipes)
      .filter(([, recipe]) => recipe?.state === "waiting-output")
      .map(([channelId]) => channelId)
      .sort();
    expect(waitingOutput).toEqual(waitingChannels);

    for (const tickNumber of [firstBlockedTick.tickNumber, getLastTick(report).tickNumber]) {
      expect(findSlot(report, tickNumber, DEVICE_ID, BUFFER_ID, ORDINARY_SLOT_ID)).toMatchObject({
        itemType: expectedItem,
        count: expectedCount,
        reserved: 0,
        ignoreStock: false,
      });
    }
  });

  it("满槽未影响结算时无提示，有一条配方堵塞时即使另一路运行也会提示", async () => {
    const report = await runBlueprintSimulation({
      blueprint: loadBlueprintVariantFromFile(FIXTURES, "scene-02", {}),
      maxDurationSeconds: 3,
      engineKind: "factorio-dense",
      registry: createRegistryContract(),
    });
    const runningTick = findFirstTick(report, (tick) =>
      tick.devices[DEVICE_ID]?.channelRecipes.ch1?.state === "running");
    expect(findSlot(report, runningTick.tickNumber, DEVICE_ID, BUFFER_ID, "input_slot_8")?.count).toBe(50);
    expect(getDevice(report, runningTick.tickNumber, DEVICE_ID).statusWarning).toBeUndefined();

    const blockedTick = findFirstTick(report, (tick) =>
      tick.devices[DEVICE_ID]?.channelRecipes.ch1?.state === "waiting-output");
    const device = getDevice(report, blockedTick.tickNumber, DEVICE_ID);
    expect(device.channelRecipes.ch2?.state).toBe("running");
    expect(device.statusWarning).toBe("blocked-output");
    expect(findSlot(report, blockedTick.tickNumber, DEVICE_ID, BUFFER_ID, "input_slot_4")?.count).toBe(2);
  });
});
