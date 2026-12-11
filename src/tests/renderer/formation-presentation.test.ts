import { expect, it } from "vitest";
import { resolveRangePresentation } from "@/renderer/ranges";
import { FormationPresentation } from "@/renderer/scene/formation-presentation";
import { CONSUMPTION_SLOT_ID, CONSUMPTION_STORAGE_GROUP_ID } from "@/shared/consumption-channel";
import { createSimulationHost } from "@/simulation/simulation-host";
import { createRenderTestScene } from "@/tests/helpers/render-test-scene";
import { createWorldDocumentFromBlueprint, loadBlueprintFromFile } from "@/tests/simulation/blueprint-test-helpers";

function createDualProjectionScene() {
  return createRenderTestScene({ document: createWorldDocumentFromBlueprint(loadBlueprintFromFile(
    "src/tests/fixtures/blueprints/collections/req048/formation-presentation.schema7.json",
  )) });
}

it("分影炉仅为未选相且未查看的投影口绘制白色线框", () => {
  const scene = createDualProjectionScene();
  const formation = new FormationPresentation();
  const renderOutlines = (version: number, focusedFormationKey?: string) => resolveRangePresentation({
    formations: formation.sample(scene.input, version, null, 0), focusedFormationKey,
    ranges: [], interaction: { highlightedEntityIds: new Set(), visibleRangeKeys: new Set() },
    activeGasRanges: [], resolveGasColor: () => 0, supportsAnimation: false, isAnimationReady: () => false,
  }).outlines;
  try {
    scene.editor.actions.patchEntityConfig("forge", { channelRecipes: { south: "r_bipolar_magic_spawner_hui" } });
    const east = formation.sample(scene.input, 1, null, 0).find(instance => instance.gridRect.x === 117);
    expect(east?.visual).toBe("white");
    expect(renderOutlines(1)).toEqual([expect.objectContaining({ gridRect: east?.gridRect, color: 0xffffff, fillAlpha: 0 })]);
    expect(renderOutlines(1, east?.key)).toEqual([]);
    scene.editor.actions.patchEntityConfig("forge", { channelRecipes: {
      east: "r_bipolar_magic_spawner_hui", south: "r_bipolar_magic_spawner_hui",
    } });
    expect(renderOutlines(2)).toEqual([]);
  } finally {
    formation.destroy();
    scene.dispose();
  }
});

it("阵列分母随所显示阵型的布局变化，分子只计当前有效供阵", async () => {
  const document = createWorldDocumentFromBlueprint(loadBlueprintFromFile(
    "src/tests/fixtures/blueprints/collections/req048/formation-layout-tier.schema7.json",
  ));
  const scene = createRenderTestScene({ document });
  scene.workspace.editor = scene.editor;
  const simulation = createSimulationHost(scene.workspace, { workerMode: "runtime", engineKind: "factorio-dense" });
  const input = { ...scene.input, simulation };
  const formation = new FormationPresentation();
  const sample = (nowMs: number, version = 1) => formation.sample(input, version, simulation.queries.getDocumentRuntimeStatus(), nowMs)
    .find(instance => instance.gridRect.x === 117 && instance.gridRect.y === 30);
  const fuel = (entityId: string) => simulation.actions.patchRuntimeSlot({ entityId,
    storageGroupId: CONSUMPTION_STORAGE_GROUP_ID, slotId: CONSUMPTION_SLOT_ID,
    itemType: "item_gas_xiranite", count: 3, ignoreStock: true });
  try {
    expect(sample(0)).toMatchObject({ visual: "heng", tier: 1, layoutTier: 1 });
    await simulation.actions.start();
    simulation.actions.pause();
    const topology = simulation.topology.getSnapshot();
    if (!topology) throw new Error("仿真拓扑尚未建立");
    const sync = async (second: number) => {
      expect((await simulation.internalActions.syncToTick(second * topology.standardTickRate + 1)).status).toBe("ready");
    };
    await sync(0);
    const unfed = sample(1);
    expect(unfed).toMatchObject({ visual: "heng", tier: 0, layoutTier: 1, incomingDirections: [], settlementOffsetSeconds: null });
    expect(simulation.queries.getPeriodicRegionRuntime(unfed!.key)).toMatchObject({ effect: "heng", layers: 0 });
    // AI-REMOVED 2026-12-12:
    // Reason: 供气只改变配置为衡的阵列阶数，旧断言要求单侧供气时变为明阵。
    // Trigger: 已选衡阵只有一侧运行时应为零阶衡。
    // Evidence: 无晦侧的两个供气步骤都未形成明晦配对。
    // Replacement: 下方断言保留衡阵外观、分母和静态零阶。
    // Risk: Low
    // Human Review: Required
    //
    // Original code:
    // expect(sample(2)).toMatchObject({ visual: "ming", tier: 1, layoutTier: 2, incomingDirections: ["left"] });
    // expect(sample(3)).toMatchObject({ visual: "ming", tier: 2, layoutTier: 2 });
    await fuel("west-forge");
    await sync(1);
    expect(sample(2)).toMatchObject({ visual: "heng", tier: 0, layoutTier: 1, incomingDirections: [], settlementOffsetSeconds: null });
    await fuel("east-forge");
    await sync(2);
    expect(sample(3)).toMatchObject({ visual: "heng", tier: 0, layoutTier: 1, incomingDirections: [], settlementOffsetSeconds: null });
    await fuel("north-forge");
    await sync(3);
    expect(sample(4)).toMatchObject({ visual: "heng", tier: 1, layoutTier: 1 });

    simulation.actions.stop();
    scene.editor.actions.patchEntityConfig("north-forge", { channelRecipes: { east: "r_magic_spawner_ming" } });
    expect(sample(5, 2)).toMatchObject({ visual: "ming", tier: 3, layoutTier: 3 });
  } finally {
    formation.destroy();
    simulation.dispose();
    scene.dispose();
  }
});

it("分影炉按实际有效供阵显示等级，换到高倍速时完整播放已开始的结算闪烁", async () => {
  const scene = createDualProjectionScene();
  scene.workspace.editor = scene.editor;
  const simulation = createSimulationHost(scene.workspace, { workerMode: "runtime", engineKind: "factorio-dense" });
  const input = { ...scene.input, simulation };
  const formation = new FormationPresentation(undefined, () => 1);
  const sample = (nowMs: number) => formation.sample(input, 1, simulation.queries.getDocumentRuntimeStatus(), nowMs);
  const settlementOffset = (nowMs: number) => sample(nowMs).find(instance => instance.visual === "ming")?.settlementOffsetSeconds ?? null;
  const sync = async (second: number) => {
    const topology = simulation.topology.getSnapshot();
    if (!topology) throw new Error("仿真拓扑尚未建立");
    expect((await simulation.internalActions.syncToTick(second * topology.standardTickRate + 1)).status).toBe("ready");
  };
  try {
    expect(sample(0)).toEqual(expect.arrayContaining([
      expect.objectContaining({ visual: "ming", tier: 1, layoutTier: 1, incomingDirections: ["left"], settlementOffsetSeconds: null }),
      expect.objectContaining({ visual: "hui", tier: 1, layoutTier: 1, incomingDirections: ["up"], settlementOffsetSeconds: null }),
    ]));
    await simulation.actions.start();
    simulation.actions.pause();
    await sync(0);
    const unfed = sample(1);
    expect(unfed).toEqual(expect.arrayContaining([
      expect.objectContaining({ visual: "ming", tier: 0, layoutTier: 1, incomingDirections: [], settlementOffsetSeconds: null }),
      expect.objectContaining({ visual: "hui", tier: 0, layoutTier: 1, incomingDirections: [], settlementOffsetSeconds: null }),
    ]));
    for (const effect of ["ming", "hui"] as const) {
      const region = unfed.find(instance => instance.visual === effect)!;
      expect(simulation.queries.getPeriodicRegionRuntime(region.key)).toMatchObject({ effect, layers: 0 });
    }
    await simulation.actions.patchRuntimeSlot({ entityId: "forge", storageGroupId: CONSUMPTION_STORAGE_GROUP_ID,
      slotId: CONSUMPTION_SLOT_ID, itemType: "item_gas_xiranite", count: 3, ignoreStock: true });
    simulation.actions.resume();
    await sync(1);
    sample(1000);
    await sync(8.75);
    sample(8750);
    await sync(9.75);
    const activeProjections = expect.arrayContaining([
      expect.objectContaining({ visual: "ming", tier: 1, layoutTier: 1, incomingDirections: ["left"] }),
      expect.objectContaining({ visual: "hui", tier: 1, layoutTier: 1, incomingDirections: ["up"] }),
    ]);
    expect(sample(9750)).toEqual(activeProjections);
    expect(settlementOffset(9750)).toBeCloseTo(-0.25);
    await sync(10.25);
    expect(settlementOffset(10250)).toBeCloseTo(0.25);
    const elapsedBeforeSpeedChange = sample(10250)[0]!.elapsedSeconds;

    simulation.actions.setSimulationSpeed(16);
    expect(settlementOffset(10250)).toBeCloseTo(0.25);
    // 高倍稀疏快照保留整数秒，分别观察上段结束前和结束后。
    await sync(22);
    expect(settlementOffset(10984.375)).toBeCloseTo(0.984375);
    expect(sample(10984.375)[0]!.elapsedSeconds - elapsedBeforeSpeedChange).toBeCloseTo(0.734375);
    await sync(23);
    expect(Math.abs(settlementOffset(11046.875) ?? Infinity)).toBeGreaterThanOrEqual(1);
    simulation.actions.pause();
    expect(sample(11046.875)).toEqual(activeProjections);
    expect(sample(11046.875)).toEqual(sample(15000));

    await simulation.actions.patchRuntimeSlot({ entityId: "forge", storageGroupId: CONSUMPTION_STORAGE_GROUP_ID,
      slotId: CONSUMPTION_SLOT_ID, itemType: null, count: 0, ignoreStock: false });
    await sync(40);
    expect(sample(16000)).toEqual(expect.arrayContaining([
      expect.objectContaining({ visual: "ming", tier: 0, layoutTier: 1, incomingDirections: [] }),
      expect.objectContaining({ visual: "hui", tier: 0, layoutTier: 1, incomingDirections: [] }),
    ]));
  } finally {
    formation.destroy();
    simulation.dispose();
    scene.dispose();
  }
});

it("结算闪烁开播后降速，尚未到达的同一个世界结算不再开播", async () => {
  const scene = createDualProjectionScene();
  scene.workspace.editor = scene.editor;
  const simulation = createSimulationHost(scene.workspace, { workerMode: "runtime", engineKind: "factorio-dense" });
  const input = { ...scene.input, simulation };
  const formation = new FormationPresentation(undefined, () => 1);
  const offsetAt = (nowMs: number) => formation.sample(input, 1, simulation.queries.getDocumentRuntimeStatus(), nowMs)
    .find(instance => instance.visual === "ming")?.settlementOffsetSeconds ?? null;
  try {
    offsetAt(0);
    await simulation.actions.start();
    simulation.actions.pause();
    const topology = simulation.topology.getSnapshot();
    if (!topology) throw new Error("仿真拓扑尚未建立");
    const sync = async (second: number) => {
      expect((await simulation.internalActions.syncToTick(second * topology.standardTickRate + 1)).status).toBe("ready");
    };
    await sync(0);
    offsetAt(1);
    await simulation.actions.patchRuntimeSlot({ entityId: "forge", storageGroupId: CONSUMPTION_STORAGE_GROUP_ID,
      slotId: CONSUMPTION_SLOT_ID, itemType: "item_gas_xiranite", count: 3, ignoreStock: true });
    simulation.actions.resume();
    await sync(1);
    offsetAt(1000);
    await sync(9.25);
    expect(offsetAt(9250)).toBeCloseTo(-0.75);

    simulation.actions.setSimulationSpeed(0.25);
    expect(offsetAt(9250)).toBeCloseTo(-0.75);
    await sync(9.5);
    expect(offsetAt(10250)).toBeCloseTo(0.25);
    await sync(9.75);
    const afterFirstClip = offsetAt(11500);
    expect(afterFirstClip === null || afterFirstClip < -1 || afterFirstClip >= 1).toBe(true);
    await sync(10);
    const atSettlement = offsetAt(12250);
    expect(atSettlement === null || atSettlement < -1 || atSettlement >= 1).toBe(true);
  } finally {
    formation.destroy();
    simulation.dispose();
    scene.dispose();
  }
});

it("仿真稳定落后于名义倍速时让真实结算对齐闪烁中点，并维持两秒播放时长", async () => {
  const scene = createDualProjectionScene();
  scene.workspace.editor = scene.editor;
  const simulation = createSimulationHost(scene.workspace, { workerMode: "runtime", engineKind: "factorio-dense" });
  const input = { ...scene.input, simulation };
  const formation = new FormationPresentation(undefined, () => 1);
  const sample = (nowMs: number) => formation.sample(input, 1, simulation.queries.getDocumentRuntimeStatus(), nowMs)
    .find(instance => instance.visual === "ming");
  try {
    sample(0);
    await simulation.actions.start();
    simulation.actions.pause();
    const topology = simulation.topology.getSnapshot();
    if (!topology) throw new Error("仿真拓扑尚未建立");
    expect((await simulation.internalActions.syncToTick(1)).status).toBe("ready");
    sample(1);
    await simulation.actions.patchRuntimeSlot({ entityId: "forge", storageGroupId: CONSUMPTION_STORAGE_GROUP_ID,
      slotId: CONSUMPTION_SLOT_ID, itemType: "item_gas_xiranite", count: 3, ignoreStock: true });
    simulation.actions.resume();
    expect(simulation.state.simulationSpeed).toBe(1);
    const offsets = new Map<number, number | null>();
    for (let quarter = 1; quarter <= 42; quarter++) {
      // Worker 每 500 墙钟毫秒实际推进一格标准刻，稳定达到名义速率的一半。
      const tick = quarter * topology.standardTickRate / 4 + 1;
      expect((await simulation.internalActions.syncToTick(tick)).status).toBe("ready");
      offsets.set(quarter, sample(quarter * 500)?.settlementOffsetSeconds ?? null);
    }
    expect(offsets.get(38)).toBeCloseTo(-1, 1);
    expect(offsets.get(39)).toBeCloseTo(-0.5, 1);
    expect(offsets.get(40)).toBeCloseTo(0, 1);
    expect(offsets.get(41)).toBeCloseTo(0.5, 1);
    expect(Math.abs(offsets.get(42) ?? Infinity)).toBeGreaterThanOrEqual(1);
  } finally {
    formation.destroy();
    simulation.dispose();
    scene.dispose();
  }
});
