import { describe, expect, it } from "vitest";

import { createRegistryContract } from "@/registry";
import { RECIPE_PHASE_DURATION_SECONDS } from "@/simulation/contracts/tick-rate";
import { createSimulationHost } from "@/simulation/simulation-host";

import { createHeadlessWorkspace, runBlueprintSimulation } from "./blueprint-runner";
import {
  createWorldDocumentFromBlueprint,
  findSlot,
  getFirstTickAtSimulationMilliseconds,
  getTick,
  loadBlueprintFromFile,
  loadBlueprintVariantFromFile,
} from "./blueprint-test-helpers";
import { SIMULATION_ENGINE_MATRIX } from "./simulation-engine-matrix";

const FIXTURE_INDEX = "src/tests/fixtures/blueprints/simulation/cheat-minute-flow/index.json";
const CASES = [
  { medium: "belt", port: "item_input:in_w", itemId: "item_iron_ore", batch: 119, stockAtRefill: 120 },
  { medium: "pipe", port: "fluid_input:in_w", itemId: "item_liquid_water", batch: 7, stockAtRefill: 11 },
] as const;

describe.each(SIMULATION_ENGINE_MATRIX)("作弊设备分钟物流 [%s]", (engineKind) => {
  it.each(CASES)("$medium 在 60 秒边界独立补货和重置额度，按件送出", async ({
    medium, port, itemId, batch, stockAtRefill,
  }) => {
    const report = await runBlueprintSimulation({
      blueprint: loadBlueprintVariantFromFile(FIXTURE_INDEX, "quota", { medium }),
      registry: createRegistryContract(),
      engineKind,
      maxDurationSeconds: 70,
    });

    const first = getFirstTickAtSimulationMilliseconds(report, 0);
    const boundary = getFirstTickAtSimulationMilliseconds(report, 60_000);
    const beforeBoundary = getTick(report, boundary.tickNumber - 1);
    const final = report.ticks.at(-1)!;
    const sourceSlot = (tickNumber: number) => findSlot(
      report, tickNumber, "source", "infinite_output_buffer", "infinite_output_slot_1",
    );

    expect(sourceSlot(0).count).toBe(0);
    for (const [tick, expectedStock] of [[first, batch], [boundary, stockAtRefill]] as const) {
      const departures = tick.transfers.filter((transfer) => transfer.sourceSlotId.includes("device:source"));
      expect(sourceSlot(tick.tickNumber).count + departures.reduce((sum, transfer) => sum + transfer.amount, 0))
        .toBe(expectedStock);
    }
    expect(sourceSlot(beforeBoundary.tickNumber)).toMatchObject({ count: batch - 3, ignoreStock: false });
    expect(sourceSlot(final.tickNumber).count).toBe(stockAtRefill - 3);

    expect(first.devices.admission?.admissionCounters?.[port])
      .toMatchObject({ count: 0, perMinuteLimit: 3, rateWindowCount: 0, oneMinuteCount: 0 });
    expect(beforeBoundary.devices.admission?.admissionCounters?.[port])
      .toMatchObject({ count: 3, perMinuteLimit: 3, rateWindowCount: 3, oneMinuteCount: 3 });
    expect(boundary.devices.admission?.admissionCounters?.[port])
      .toMatchObject({ count: 3, perMinuteLimit: 3, rateWindowCount: 0, oneMinuteCount: 3 });
    expect(final.devices.admission?.admissionCounters?.[port])
      .toMatchObject({ count: 6, perMinuteLimit: 3, rateWindowCount: 3, oneMinuteCount: 3 });

    const releaseTicks: number[] = [];
    for (const tick of report.ticks) {
      const releases = tick.transfers.filter((transfer) => transfer.sourceSlotId.includes("device:admission"));
      if (releases.length === 0) continue;
      expect(releases).toMatchObject([{ itemType: itemId, amount: 1 }]);
      releaseTicks.push(tick.tickNumber);
    }
    const firstWindow = releaseTicks.filter((tick) => tick < boundary.tickNumber);
    const secondWindow = releaseTicks.filter((tick) => tick >= boundary.tickNumber);
    expect(firstWindow).toHaveLength(3);
    expect(secondWindow).toHaveLength(3);
    expect(firstWindow[2]).toBeLessThan(getFirstTickAtSimulationMilliseconds(report, 10_000).tickNumber);
  });

  it("作弊带口拒收与配置不符的同介质物品", async () => {
    const report = await runBlueprintSimulation({
      blueprint: loadBlueprintVariantFromFile(FIXTURE_INDEX, "filtered", {}),
      registry: createRegistryContract(),
      engineKind,
      maxDurationSeconds: 5,
    });
    const final = report.ticks.at(-1)!;
    expect(final.devices.admission?.admissionCounters?.["item_input:in_w"])
      .toMatchObject({ count: 0, rateWindowCount: 0 });
    expect(report.ticks.flatMap((tick) => tick.transfers)).toEqual([]);
    expect(findSlot(report, final.tickNumber, "source", "infinite_output_buffer", "infinite_output_slot_1"))
      .toMatchObject({ count: 7, itemType: "item_copper_ore" });
  });
});

it("倍速播放耗尽产物后等到下一分钟，时间轴还原旧批次与准入计数", async () => {
  const blueprint = loadBlueprintVariantFromFile(FIXTURE_INDEX, "depleted", {});
  const host = createSimulationHost(createHeadlessWorkspace(
    createWorldDocumentFromBlueprint(blueprint), createRegistryContract(),
  ), { engineKind: "factorio-dense", workerMode: "runtime" });
  const sourceStock = () => host.queries.getDeviceRuntimeStatus("source")?.slotItems
    .find((slot) => slot.storageGroupId === "infinite_output_buffer")?.count;
  const counter = () => host.queries.getDeviceRuntimeStatus("admission")?.admissionCounters?.["fluid_input:in_w"];

  try {
    await host.actions.start();
    host.actions.pause();
    const rate = host.topology.getSnapshot()!.standardTickRate;
    expect((await host.internalActions.syncToTick(60 * rate)).status).toBe("ready");
    expect(sourceStock()).toBe(0);
    expect(counter()).toMatchObject({ count: 1, rateWindowCount: 1, perMinuteLimit: 1 });
    expect(host.queries.getDeviceRuntimeStatus("belt-high")?.admissionCounters?.["item_input:in_w"]?.perMinuteLimit).toBe(30);
    expect(host.queries.getDeviceRuntimeStatus("pipe-high")?.admissionCounters?.["fluid_input:in_w"]?.perMinuteLimit).toBe(120);
    expect(host.queries.getDeviceRuntimeStatus("pipe-unlimited")?.admissionCounters?.["fluid_input:in_w"]?.perMinuteLimit).toBeNull();

    host.actions.setSimulationSpeed(2);
    host.actions.resume();
    await host.actions.advancePlaybackByDeltaMs(1_000);
    host.actions.pause();
    expect(sourceStock()).toBe(0);
    expect(counter()).toMatchObject({ count: 2, rateWindowCount: 1, perMinuteLimit: 1 });

    await host.actions.enableTimeline();
    expect(await host.actions.seekTimelineToTick(0)).toBe(true);
    expect(counter()).toMatchObject({ count: 0, rateWindowCount: 0, perMinuteLimit: 1 });
    expect(await host.actions.seekTimelineToTick(60 / RECIPE_PHASE_DURATION_SECONDS)).toBe(true);
    expect(counter()).toMatchObject({ count: 1, rateWindowCount: 0, perMinuteLimit: 1 });
  } finally {
    host.dispose();
  }
});

it("运行中换料在下一批次使用新品，时间轴保留换料前的库存快照", async () => {
  const blueprint = loadBlueprintFromFile(
    "src/tests/fixtures/blueprints/simulation/cheat-infinite-device/scene-01-cheat-infinite-device-34fe6490.schema7.json",
  );
  const host = createSimulationHost(createHeadlessWorkspace(
    createWorldDocumentFromBlueprint(blueprint), createRegistryContract(),
  ), { engineKind: "factorio-dense", workerMode: "runtime" });
  const sourceSlot = () => host.queries.getDeviceRuntimeStatus("solid")?.slotItems
    .find((slot) => slot.storageGroupId === "infinite_output_buffer");
  try {
    await host.actions.start();
    host.actions.pause();
    const rate = host.topology.getSnapshot()!.standardTickRate;
    expect((await host.internalActions.syncToTick(1)).status).toBe("ready");
    const initial = sourceSlot();
    expect(initial).toMatchObject({ itemType: "item_iron_ore", count: 120 });
    expect((await host.internalActions.syncToTick(10 * rate + 1)).status).toBe("ready");
    await host.actions.patchRuntimeSlot({
      entityId: "solid",
      storageGroupId: "infinite_output_buffer",
      slotId: "infinite_output_slot_1",
      itemType: "item_copper_ore",
      count: 0,
      ignoreStock: false,
    });
    expect((await host.internalActions.syncToTick(60 * rate)).status).toBe("ready");
    expect(sourceSlot()?.count).toBe(0);
    expect((await host.internalActions.syncToTick(60 * rate + 1)).status).toBe("ready");
    const replenished = sourceSlot();
    expect(replenished).toMatchObject({ itemType: "item_copper_ore", count: 120 });

    await host.actions.enableTimeline();
    expect(await host.actions.seekTimelineToTick(0)).toBe(true);
    expect(sourceSlot()).toEqual(initial);
    expect(await host.actions.seekTimelineToTick(60 / RECIPE_PHASE_DURATION_SECONDS)).toBe(true);
    expect(sourceSlot()).toEqual(replenished);
  } finally {
    host.dispose();
  }
});
