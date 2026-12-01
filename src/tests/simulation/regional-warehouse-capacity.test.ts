import { expect, it, vi } from "vitest";

import type { SimulationEngineKind } from "@/domain/simulation/types/simulation-types";
import { createSimulationHost, type SimulationHost } from "@/simulation/simulation-host";
import { createAppTestWorkspace, createEditorTestHost } from "@/tests/helpers/app-test-workspace";
import { createWorldDocumentFromBlueprint, loadBlueprintFromFile } from "./blueprint-test-helpers";
import { describeSimulationEngineMatrix } from "./simulation-engine-matrix";

const ORIGINIUM = "item_originium_ore";
const IRON = "item_iron_ore";
const COPPER = "item_copper_ore";
const REGIONS = [
  { tag: "四号谷地", fixture: "valley4", capacity: 80_000 },
  { tag: "武陵", fixture: "wuling", capacity: 90_000 },
] as const;

type TestRegion = (typeof REGIONS)[number];

function createCapacityFixture(engineKind: SimulationEngineKind, region: TestRegion) {
  const blueprint = loadBlueprintFromFile(
    `src/tests/fixtures/blueprints/simulation/regional-warehouse-capacity/${region.fixture}.schema7.json`,
  );
  const { app, workspace } = createAppTestWorkspace();
  const editor = createEditorTestHost(workspace, {
    initialDocument: createWorldDocumentFromBlueprint(blueprint),
  });
  const host = createSimulationHost(workspace, {
    engineKind,
    workerMode: "runtime",
    getRegionalResourceSettings: (tag) => app.regionalSettings.getRegionResources(tag),
  });
  return {
    app,
    editor,
    host,
    setCapacity: (enabled: boolean) => app.regionalSettings.setWarehouseCapacityEnabled(region.tag, enabled),
    dispose() {
      host.dispose();
      editor.dispose();
      app.dispose();
    },
  };
}

function itemStock(host: SimulationHost, itemId: string): number {
  return host.queries.getWarehouseStats()?.items[itemId]?.warehouseCount ?? 0;
}

function deviceStock(host: SimulationHost, entityId: string, itemId: string): number {
  const status = host.queries.getDeviceRuntimeStatus(entityId);
  expect(status, entityId).not.toBeNull();
  return status!.slotItems
    .filter((slot) => slot.itemType === itemId)
    .reduce((sum, slot) => sum + slot.count, 0);
}

async function advanceTo(host: SimulationHost, seconds: number): Promise<void> {
  const status = host.queries.getDocumentRuntimeStatus()!;
  const tickNumber = Math.floor(seconds * status.standardTickRate) + 1;
  expect((await host.internalActions.syncToTick(tickNumber, tickNumber)).status).toBe("ready");
  expect(host.queries.getDocumentRuntimeStatus()?.tickNumber).toBe(tickNumber);
}

async function putOnBelt(host: SimulationHost, belt: "incoming" | "outgoing", itemType: string | null) {
  await host.actions.patchRuntimeSlot({
    entityId: belt,
    storageGroupId: "item_buffer",
    slotId: "slot_1",
    itemType,
    count: itemType === null ? 0 : 1,
    ignoreStock: false,
  });
}

async function putInStash(host: SimulationHost, itemType: string, count: number) {
  await host.actions.patchRuntimeSlot({
    entityId: "stash",
    storageGroupId: "storage_slot_1",
    slotId: "slot_1",
    itemType,
    count,
    ignoreStock: false,
  });
}

async function seedWarehouseStock(host: SimulationHost, itemId: string, count: number, infinite = false) {
  const baseId = host.workspace.editor!.document.getSnapshot().baseId;
  await host.actions.patchRuntimeSlot({
    entityId: `warehouse:${baseId}`,
    storageGroupId: "warehouse",
    slotId: itemId,
    itemType: itemId,
    count,
    ignoreStock: infinite,
  });
  expect(host.queries.getWarehouseStats()?.items[itemId]).toMatchObject({
    infinite,
    warehouseCount: count,
  });
}

describeSimulationEngineMatrix("地区普通仓库单物品上限", (engineKind) => {
  it.each(REGIONS)("$tag 运行中启停上限，补满和清仓只修改指定的有限物品", async (region) => {
    const fixture = createCapacityFixture(engineKind, region);
    const { app, host, setCapacity } = fixture;
    try {
      app.regionalSettings.setRegionResources(region.tag, [
        { itemId: ORIGINIUM, mode: "rate", perMinute: 570_000 },
        { itemId: IRON, mode: "rate", perMinute: 60 },
        { itemId: COPPER, mode: "infinite", perMinute: 60 },
      ]);
      await host.actions.start();
      expect(host.state.runningState).toBe("start");
      await advanceTo(host, 10);
      expect(itemStock(host, ORIGINIUM)).toBe(95_000);
      expect(itemStock(host, IRON)).toBe(10);

      setCapacity(true);
      await vi.waitFor(() => expect(itemStock(host, ORIGINIUM)).toBe(region.capacity));
      expect(itemStock(host, IRON)).toBe(10);

      await host.actions.setWarehouseItemStock(IRON, "full");
      expect(itemStock(host, IRON)).toBe(region.capacity);
      await host.actions.setWarehouseItemStock(ORIGINIUM, "empty");
      expect(itemStock(host, ORIGINIUM)).toBe(0);
      expect(itemStock(host, IRON)).toBe(region.capacity);
      await advanceTo(host, 20);
      expect(itemStock(host, ORIGINIUM)).toBe(region.capacity);
      expect(itemStock(host, IRON)).toBe(region.capacity);

      setCapacity(false);
      await host.actions.setWarehouseItemStock(IRON, "empty");
      expect(itemStock(host, IRON)).toBe(region.capacity);
      await advanceTo(host, 30);
      expect(itemStock(host, ORIGINIUM)).toBe(region.capacity + 95_000);
      expect(itemStock(host, IRON)).toBe(region.capacity + 10);
    } finally {
      fixture.dispose();
    }
  });

  it("满仓时存货口保留皮带上的货物，取货后恢复入仓", async () => {
    const region = REGIONS[0];
    const fixture = createCapacityFixture(engineKind, region);
    const { app, host, setCapacity } = fixture;
    try {
      app.regionalSettings.setRegionResources(region.tag, [
        { itemId: COPPER, mode: "rate", perMinute: 60 },
      ]);
      setCapacity(true);
      await host.actions.start();
      await putOnBelt(host, "outgoing", COPPER);
      await host.actions.setWarehouseItemStock(COPPER, "full");
      await putOnBelt(host, "incoming", COPPER);
      expect(deviceStock(host, "incoming", COPPER)).toBe(1);

      await advanceTo(host, 3);
      expect(itemStock(host, COPPER)).toBe(80_000);
      expect(deviceStock(host, "incoming", COPPER)).toBe(1);

      await putOnBelt(host, "outgoing", null);
      await advanceTo(host, 6);
      expect(deviceStock(host, "outgoing", COPPER)).toBe(1);
      expect(deviceStock(host, "incoming", COPPER)).toBe(0);
      expect(itemStock(host, COPPER)).toBe(80_000);
    } finally {
      fixture.dispose();
    }
  });

  it("协议储存箱按仓库余量部分提交，满仓重试时保留余货", async () => {
    const region = REGIONS[1];
    const fixture = createCapacityFixture(engineKind, region);
    const { host, setCapacity } = fixture;
    try {
      setCapacity(true);
      await host.actions.start();
      const itemId = "item_plant_moss_3";
      await seedWarehouseStock(host, itemId, 89_997);
      await putInStash(host, itemId, 10);
      expect(deviceStock(host, "stash", itemId)).toBe(10);

      await advanceTo(host, 11);
      expect(itemStock(host, itemId)).toBe(90_000);
      expect(deviceStock(host, "stash", itemId)).toBe(7);
      await advanceTo(host, 21);
      expect(deviceStock(host, "stash", itemId)).toBe(7);

      await host.actions.setWarehouseItemStock(itemId, "empty");
      await advanceTo(host, 31);
      expect(deviceStock(host, "stash", itemId)).toBe(0);
      expect(itemStock(host, itemId)).toBe(7);
    } finally {
      fixture.dispose();
    }
  });

  it.each(REGIONS)("$tag ∞ 物品越过上限后仍可通过两种入口入仓和无限取用", async (region) => {
    const fixture = createCapacityFixture(engineKind, region);
    const { host, setCapacity } = fixture;
    try {
      setCapacity(true);
      await host.actions.start();
      await seedWarehouseStock(host, COPPER, region.capacity + 1, true);
      await putOnBelt(host, "outgoing", COPPER);
      await putOnBelt(host, "incoming", COPPER);
      await putInStash(host, COPPER, 10);

      await advanceTo(host, 3);
      expect(deviceStock(host, "incoming", COPPER)).toBe(0);
      expect(itemStock(host, COPPER)).toBe(region.capacity + 2);
      await advanceTo(host, 11);
      expect(deviceStock(host, "stash", COPPER)).toBe(0);
      expect(itemStock(host, COPPER)).toBe(region.capacity + 12);

      await host.actions.setWarehouseItemStock(COPPER, "empty");
      await host.actions.setWarehouseItemStock(COPPER, "full");
      expect(itemStock(host, COPPER)).toBe(region.capacity + 12);
      await putOnBelt(host, "outgoing", null);
      await advanceTo(host, 15);
      expect(deviceStock(host, "outgoing", COPPER)).toBe(1);
      expect(host.queries.getWarehouseStats()?.items[COPPER]).toMatchObject({
        infinite: true,
        warehouseCount: region.capacity + 12,
      });
    } finally {
      fixture.dispose();
    }
  });

  it("有限矿物按原有批次周期和仓库余量补给", async () => {
    const region = REGIONS[0];
    const fixture = createCapacityFixture(engineKind, region);
    const { app, host, setCapacity } = fixture;
    try {
      app.regionalSettings.setRegionResources(region.tag, [
        { itemId: COPPER, mode: "rate", perMinute: 60 },
      ]);
      setCapacity(true);
      await host.actions.start();
      await putOnBelt(host, "outgoing", COPPER);
      await seedWarehouseStock(host, COPPER, 79_998);
      await advanceTo(host, 9.5);
      expect(itemStock(host, COPPER)).toBe(79_998);
      await advanceTo(host, 10);
      expect(itemStock(host, COPPER)).toBe(80_000);
      await putOnBelt(host, "outgoing", null);
      await advanceTo(host, 19.5);
      expect(itemStock(host, COPPER)).toBe(79_999);
      expect(deviceStock(host, "outgoing", COPPER)).toBe(1);
      await advanceTo(host, 20);
      expect(itemStock(host, COPPER)).toBe(80_000);
    } finally {
      fixture.dispose();
    }
  });
});
