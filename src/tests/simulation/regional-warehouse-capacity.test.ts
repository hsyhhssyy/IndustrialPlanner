// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import type { SimulationEngineKind } from "@/domain/simulation/types/simulation-types";
import { SIMULATION_MODE } from "@/domain/shared/simulation-mode";
import { createSimulationHost, type SimulationHost } from "@/simulation/simulation-host";
import { createAppTestWorkspace, createEditorTestHost } from "@/tests/helpers/app-test-workspace";
import { createFakeIndexedDbFactory } from "@/tests/shared/fake-indexed-db";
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

beforeEach(() => {
  vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());
});

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

function createCapacityFixture(
  engineKind: SimulationEngineKind,
  region: TestRegion,
  persistence: "memory" | "browser" = "memory",
) {
  const blueprint = loadBlueprintFromFile(
    `src/tests/fixtures/blueprints/simulation/regional-warehouse-capacity/${region.fixture}.schema7.json`,
  );
  // AI-REMOVED 2026-12-06:
  // Reason: memory fixtures 不必通过 embed 强制绕开多基地；默认基地开关本就关闭。
  // Trigger: 用户更正多基地功能由显式开关选择。
  // Evidence: 普通 AppHost 在 RegionalSettingsAsset 默认值下仍为单基地。
  // Replacement: 仅 browser 的共享仓库 fixture 在 Editor 首次发布前调用真实 setter。
  // Risk: Low
  // Human Review: Required
  // Original code:
  // const { workspace } = createAppTestWorkspace();
  // const app = createAppTestHost(workspace, { mode: persistence === "memory" ? "embed" : "workbench" });
  const { app, workspace } = createAppTestWorkspace();
  if (persistence === "browser") app.regionalSettings.setMultiBaseEnabled(true);
  const editor = createEditorTestHost(workspace, {
    persistence,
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

  it("在两个采样刻之间启用限额后，后续时间轴预演和实际库存都维持上限", async () => {
    const region = REGIONS[0];
    const fixture = createCapacityFixture(engineKind, region);
    const { app, host, setCapacity } = fixture;
    try {
      app.regionalSettings.setRegionResources(region.tag, [
        { itemId: ORIGINIUM, mode: "rate", perMinute: 570_000 },
      ]);
      await host.actions.start();
      await advanceTo(host, 10.25);
      expect(itemStock(host, ORIGINIUM)).toBe(95_000);
      await host.actions.enableTimeline();
      setCapacity(true);
      const timelineTick = Math.ceil(11 / host.state.timeline.tickDurationSeconds);
      await vi.waitFor(() => {
        expect(itemStock(host, ORIGINIUM)).toBe(80_000);
        expect(host.state.timeline.availableToTickNumber).toBeGreaterThanOrEqual(timelineTick);
        expect(host.state.timeline.readiness).toBe("ready");
      });
      expect(await host.actions.seekTimelineToTick(timelineTick)).toBe(true);
      expect(itemStock(host, ORIGINIUM)).toBe(80_000);

      host.actions.disableTimeline();
      await advanceTo(host, 20);
      expect(itemStock(host, ORIGINIUM)).toBe(80_000);
    } finally {
      fixture.dispose();
    }
  });
});

it("Dense ∞ 仓库达到 Number.MAX_SAFE_INTEGER 后仍能持续操作真实物流入口和取货", async () => {
  const fixture = createCapacityFixture("factorio-dense", REGIONS[1]);
  const { host, setCapacity } = fixture;
  try {
    setCapacity(true);
    await host.actions.start();
    await seedWarehouseStock(host, COPPER, Number.MAX_SAFE_INTEGER, true);
    await putOnBelt(host, "outgoing", COPPER);
    await putOnBelt(host, "incoming", COPPER);
    await putInStash(host, COPPER, 10);
    await advanceTo(host, 3);
    expect(deviceStock(host, "incoming", COPPER)).toBe(0);
    await advanceTo(host, 11);
    expect(deviceStock(host, "stash", COPPER)).toBe(0);

    await putOnBelt(host, "outgoing", null);
    await advanceTo(host, 15);
    expect(deviceStock(host, "outgoing", COPPER)).toBe(1);
    expect(host.queries.getWarehouseStats()?.items[COPPER]?.infinite).toBe(true);
  } finally {
    fixture.dispose();
  }
});

// AI-REMOVED 2026-12-05:
// Reason: Dense 支持地图的区域仓库会话不再由可选开关开启。
// Trigger: 用户要求多基地同时运行退出实验性功能并取消开关。
// Evidence: Editor 文档地图将 AppHost 派生资格置为 true，宿主启动时自动选择区域模式。
// Replacement: 上方浏览器 persistence 用例直接验证支持地区共享同一仓库；memory 用例使用 embed 保留单基地矩阵。
// Risk: Low
// Human Review: Required
//
// Original code:
// const previousExperimental = regionalSimulationUiState.experimentalEnabled;
// runInAction(() => { regionalSimulationUiState.experimentalEnabled = true; });
// app.regionalSettings.setMultiBaseEnabled(true);
// expect(host.state.simulationMode).toBe(SIMULATION_MODE.regionalMultiBase);
// runInAction(() => { regionalSimulationUiState.experimentalEnabled = previousExperimental; });

// AI-CORRECTION 2026-12-06: 多基地开关与区域资源资产一并持久化；区域仓库的 browser fixture 在 Editor 首次发布前显式开启，memory fixtures 保持默认关闭以继续覆盖单基地模式。

it("切换 Dense 区域仿真的当前基地后仍读写同一个武陵仓库", async () => {
  const region = REGIONS[1];
  const fixture = createCapacityFixture("factorio-dense", region, "browser");
  const { app, editor, host, setCapacity } = fixture;
  try {
    expect(app.state.settings.regionalMultiBaseEnabled).toBe(true);
    app.regionalSettings.setRegionResources(region.tag, [
      { itemId: ORIGINIUM, mode: "rate", perMinute: 570_000 },
      { itemId: IRON, mode: "rate", perMinute: 60 },
    ]);
    await host.actions.start();
    expect(host.state.simulationMode).toBe(SIMULATION_MODE.regionalMultiBase);
    await advanceTo(host, 10);
    expect(itemStock(host, ORIGINIUM)).toBe(95_000);
    setCapacity(true);
    await vi.waitFor(() => expect(itemStock(host, ORIGINIUM)).toBe(90_000));

    const nextBaseId = "wuling_tianwangping_aid";
    expect(await editor.actions.loadLatestBaseDocument(nextBaseId)).toBe(true);
    await vi.waitFor(() => {
      expect(host.topology.getSnapshot()?.ordering.deviceOrder).toContain(`device:warehouse:${nextBaseId}`);
    });
    expect(host.state.runningState).toBe("start");
    expect(itemStock(host, ORIGINIUM)).toBe(90_000);
    expect(itemStock(host, IRON)).toBe(10);
    await host.actions.setWarehouseItemStock(ORIGINIUM, "empty");
    expect(itemStock(host, ORIGINIUM)).toBe(0);

    const originalBaseId = "wuling_protocol_core";
    expect(await editor.actions.loadLatestBaseDocument(originalBaseId)).toBe(true);
    await vi.waitFor(() => {
      expect(host.topology.getSnapshot()?.ordering.deviceOrder).toContain(`device:warehouse:${originalBaseId}`);
    });
    expect(itemStock(host, ORIGINIUM)).toBe(0);
    expect(itemStock(host, IRON)).toBe(10);
    await advanceTo(host, 20);
    expect(itemStock(host, ORIGINIUM)).toBe(90_000);
  } finally {
    fixture.dispose();
  }
});
