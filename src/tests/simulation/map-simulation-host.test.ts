import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorldDocument } from "@/domain/document/world-document";
import { SIMULATION_MODE } from "@/domain/shared/simulation-mode";
import { writeWorldDocument } from "@/editor/document-storage";
import { createEditableSceneSource } from "@/editor/scene-source";
import { createRegistryContract } from "@/registry";
import { resolveSimulationEngineForBase } from "@/shared/simulation-engine";
import { createFactorioDenseSimulationHost } from "@/simulation/factorio-dense/host";
import { createSimulationHost, type CreateSimulationHostOptions, type MapSimulationSession } from "@/simulation/simulation-host";
import { createAppTestWorkspace, createEditorTestHost } from "../helpers/app-test-workspace";
import { createFakeIndexedDbFactory } from "../shared/fake-indexed-db";
import { createWorldDocumentFromBlueprint, loadBlueprintFromFile } from "./blueprint-test-helpers";
import { createBatchEngineFactory, testDeviceDefinitionId, testEngineKind, testRecipe } from "./map-simulation-test-engine";

const wuling = "wuling_protocol_core";
const valley = "valley4_protocol_core";
const draft = "draft_box";

function scene(baseId: string, entityId: string): WorldDocument {
  const blueprint = loadBlueprintFromFile("src/tests/fixtures/blueprints/simulation/belt-transport/scene-01-belt-transport-56e0e3f4.schema7.json");
  const document = createWorldDocumentFromBlueprint(blueprint);
  const belt = document.entities.belt!;
  return {
    ...document,
    baseId,
    documentKey: "map-switch:" + baseId,
    entities: { [entityId]: { ...belt, id: entityId, position: { x: 12, y: 12 } } },
    entityOrder: [entityId],
    slotLinks: [],
  };
}

function workspaceFor(
  initial?: WorldDocument,
  registry = createRegistryContract(),
  options: CreateSimulationHostOptions = {},
  multiBaseEnabled = false,
) {
  const { workspace, app } = createAppTestWorkspace(registry);
  if (multiBaseEnabled) app.regionalSettings.setMultiBaseEnabled(true);
  const editor = createEditorTestHost(workspace, { initialDocument: initial });
  const host = createSimulationHost(workspace, { workerMode: "runtime", ...options });
  return { workspace, app, editor, host, dispose: () => { host.dispose(); editor.dispose(); app.dispose(); } };
}

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((accept, fail) => { resolve = accept; reject = fail; });
  return { promise, resolve, reject };
}

describe("按地图绑定仿真会话", () => {
  beforeEach(() => { vi.stubGlobal("indexedDB", createFakeIndexedDbFactory()); });
  afterEach(() => {
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it.each([
    [wuling, "武陵", valley, "四号谷地", false],
    [valley, "四号谷地", wuling, "武陵", false],
    [wuling, "武陵", valley, "四号谷地", true],
    [valley, "四号谷地", wuling, "武陵", true],
  ])("从 %s（%s）切到 %s（%s），暂停=%s，须重新启动", async (source, sourceRegion, target, targetRegion, paused) => {
    await writeWorldDocument(scene(target, "target-belt"));
    const { workspace, editor, host, dispose } = workspaceFor(scene(source, "source-belt"));
    const controls = host.actions;
    const queries = host.queries;
    try {
      await editor.internalDocuments.ready();
      const regionOf = (baseId: string) => workspace.registry.baseDefinitions.find((base) => base.id === baseId)?.tag;
      expect([regionOf(source), regionOf(target)]).toEqual([sourceRegion, targetRegion]);
      expect(host.engineKind).toBe("factorio-dense");
      await controls.start();
      expect(host.state.runningState).toBe("start");
      await controls.advancePlaybackByDeltaMs(1_000);
      expect(queries.getDocumentRuntimeStatus()!.tickNumber).toBeGreaterThan(1);
      expect(queries.getDeviceRuntimeStatus("source-belt")).not.toBeNull();
      if (paused) controls.pause();
      expect(host.state.runningState).toBe(paused ? "pause" : "start");

      await expect(editor.actions.loadLatestBaseDocument(target)).resolves.toBe(true);

      expect(host.engineKind).toBe("factorio-dense");
      expect(host.state.runningState).toBe("stop");
      expect(queries.getDeviceRuntimeStatus("source-belt")).toBeNull();
      const stopped = queries.getDocumentRuntimeStatus();
      for (let i = 0; i < 5; i++) await controls.advancePlaybackByDeltaMs(500);
      expect(queries.getDocumentRuntimeStatus()).toEqual(stopped);

      await controls.start();
      await controls.advancePlaybackByDeltaMs(1_000);
      expect(host.state.runningState).toBe("start");
      expect(queries.getDocumentRuntimeStatus()!.tickNumber).toBeGreaterThan(1);
      expect(queries.getDeviceRuntimeStatus("target-belt")).not.toBeNull();
      expect(queries.getDeviceRuntimeStatus("source-belt")).toBeNull();
    } finally {
      try { await editor.internalDocuments.flush(); } finally { dispose(); }
    }
  });

  it("目标地区的工厂抛错后清空会话，返回原地区时可重建停止态会话", async () => {
    await writeWorldDocument(scene(valley, "target-belt"));
    const failure = new Error("目标地区仿真初始化失败");
    const createSourceEngine = vi.fn(createFactorioDenseSimulationHost);
    const { editor, host, dispose } = workspaceFor(scene(wuling, "source-belt"), undefined, {
      resolveMapEngine: (_regionTag, baseId) => baseId === valley
        ? () => { throw failure; }
        : createSourceEngine,
    });
    const logError = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      await editor.internalDocuments.ready();
      await host.actions.start();
      expect(host.queries.getDeviceRuntimeStatus("source-belt")).not.toBeNull();

      await expect(editor.actions.loadLatestBaseDocument(valley)).resolves.toBe(true);
      expect(editor.document.getSnapshot().baseId).toBe(valley);
      expect(logError).toHaveBeenCalledWith("Snapshot listener failed", failure);
      expect(host.engineKind).toBeNull();
      expect(host.state.runningState).toBe("stop");
      expect(host.queries.getDocumentRuntimeStatus()).toBeNull();
      await expect(host.actions.start()).rejects.toThrow("no simulation engine");

      await expect(editor.actions.loadLatestBaseDocument(wuling)).resolves.toBe(true);
      expect(createSourceEngine).toHaveBeenCalledTimes(2);
      expect(host.engineKind).toBe("factorio-dense");
      expect(host.state.runningState).toBe("stop");
      await host.actions.start();
      expect(host.queries.getDeviceRuntimeStatus("source-belt")).not.toBeNull();
    } finally {
      logError.mockRestore();
      try { await editor.internalDocuments.flush(); } finally { dispose(); }
    }
  });

  it("初始工厂抛错时向调用方报告原错误，工作区不发布仿真宿主", async () => {
    const { workspace, app } = createAppTestWorkspace();
    const editor = createEditorTestHost(workspace, { initialDocument: scene(valley, "unavailable-belt") });
    const failure = new Error("初始仿真会话创建失败");
    try {
      await editor.internalDocuments.ready();
      expect(() => createSimulationHost(workspace, {
        workerMode: "runtime",
        resolveMapEngine: () => () => { throw failure; },
      })).toThrow(failure);
      expect(workspace.simulation).toBeNull();
    } finally {
      try { await editor.internalDocuments.flush(); } finally { editor.dispose(); app.dispose(); }
    }
  });

  it("同地区切换基地视图后继续推进区域会话", async () => {
    const otherBase = "wuling_agricultural_land";
    await writeWorldDocument(scene(otherBase, "viewed-belt"));
    const { editor, host, dispose } = workspaceFor(scene(wuling, "initial-belt"), undefined, {}, true);
    try {
      await editor.internalDocuments.ready();
      await host.actions.start();
      expect(host.state.simulationMode).toBe(SIMULATION_MODE.regionalMultiBase);
      await host.actions.advancePlaybackByDeltaMs(1_000);
      const tickBeforeSwitch = host.queries.getDocumentRuntimeStatus()!.tickNumber!;
      expect(tickBeforeSwitch).toBeGreaterThan(1);
      expect(host.queries.getDeviceRuntimeStatus("initial-belt")).not.toBeNull();

      await expect(editor.actions.loadLatestBaseDocument(otherBase)).resolves.toBe(true);
      await vi.waitFor(() => {
        expect(host.queries.getDeviceRuntimeStatus("viewed-belt")).not.toBeNull();
      });
      expect(host.state.runningState).toBe("start");
      expect(host.queries.getDocumentRuntimeStatus()?.tickNumber).toBe(tickBeforeSwitch);
      await host.actions.advancePlaybackByDeltaMs(1_000);
      expect(host.queries.getDocumentRuntimeStatus()?.tickNumber).toBeGreaterThan(tickBeforeSwitch);
    } finally {
      try { await editor.internalDocuments.flush(); } finally { dispose(); }
    }
  });

  // AI-REMOVED 2026-12-05:
  // Reason: 同地区多基地仿真不再由实验开关与持久化用户设置开启。
  // Trigger: 用户要求支持地图上的多基地功能恒开启并移除选项。
  // Evidence: AppHost 当前地区资格由地图引擎路由直接派生。
  // Replacement: 同地区切换用例直接使用支持地图验证会话复用。
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // runInAction(() => { regionalSimulationUiState.experimentalEnabled = true; });
  // app.regionalSettings.setMultiBaseEnabled(true);

  // AI-CORRECTION 2026-12-06: 地区开关的持久化能力已由用户确认保留。上方测试通过 workspaceFor 的真实 setter 在 Editor 首次发布前显式选中多基地；实验开关不参与。

  it("草稿箱使用 Factorio，未配置地区保留可重新打开的编辑并禁用仿真", async () => {
    const registry = createRegistryContract();
    const unconfigured = "unconfigured-base";
    registry.baseDefinitions = [...registry.baseDefinitions, { ...registry.baseDefinitions[0]!, id: unconfigured, tag: "测试地区" }];
    let workbench = workspaceFor(scene(draft, "draft-belt"), registry);
    try {
      const { editor, host } = workbench;
      await editor.internalDocuments.ready();
      await host.actions.start();
      expect(host.engineKind).toBe("factorio-dense");
      expect(host.queries.getDeviceRuntimeStatus("draft-belt")).not.toBeNull();

      await expect(editor.actions.loadLatestBaseDocument(unconfigured)).resolves.toBe(true);
      expect(host.state.runningState).toBe("stop");
      expect(host.engineKind).toBeNull();
      await expect(host.actions.start()).rejects.toThrow("no simulation engine");
      editor.actions.writeDocumentSettings({ powerMode: "real" });
      const beforePlacement = editor.document.getSnapshot();
      editor.actions.createSinglePlacementDraft({ definitionId: "belt_straight_1x1", centerGridPoint: { x: 12, y: 12 } });
      expect(editor.actions.applyPlacementDraft()).toBe(true);
      const edited = editor.document.getSnapshot();
      const placedId = edited.entityOrder.find((id) => !(id in beforePlacement.entities))!;
      expect(edited.entities[placedId]?.definitionId).toBe("belt_straight_1x1");
      await editor.internalHistory.flush();
      await editor.internalDocuments.flush();
      await expect(editor.actions.loadLatestBaseDocument(draft)).resolves.toBe(true);
      await editor.internalDocuments.flush();
      workbench.dispose();

      workbench = workspaceFor(undefined, registry);
      await workbench.editor.internalDocuments.ready();
      expect(workbench.editor.document.getSnapshot().baseId).toBe(draft);
      await expect(workbench.editor.actions.loadLatestBaseDocument(unconfigured)).resolves.toBe(true);
      const restored = workbench.editor.document.getSnapshot();
      expect(restored.documentKey).toBe(edited.documentKey);
      expect(restored.documentSettings.powerMode).toBe("real");
      expect(restored.entities[placedId]).toEqual(edited.entities[placedId]);
      expect(workbench.host.engineKind).toBeNull();
      await expect(workbench.host.actions.start()).rejects.toThrow("no simulation engine");
      expect(workbench.host.queries.getDocumentRuntimeStatus()).toBeNull();
    } finally {
      try { await workbench.editor.internalDocuments.flush(); } finally { workbench.dispose(); }
    }
  });

  it("第二引擎按地图运行独立设备配方，迟到响应与连续切图遵循最终发布的地图", async () => {
    const registry = createRegistryContract();
    const alternateBase = "batch-test-base";
    const alternateRegion = "批次测试地区";
    registry.baseDefinitions = [...registry.baseDefinitions, { ...registry.baseDefinitions[0]!, id: alternateBase, tag: alternateRegion }];
    const alternate = scene(alternateBase, "factorio-belt");
    const belt = alternate.entities["factorio-belt"]!;
    alternate.entities["factorio-belt"] = { ...belt, config: { recipeId: testRecipe.id } };
    alternate.entities.producer = { ...belt, id: "producer", definitionId: testDeviceDefinitionId,
      position: { x: 18, y: 18 }, config: { recipeId: testRecipe.id } };
    alternate.entities["invalid-recipe"] = { ...alternate.entities.producer, id: "invalid-recipe",
      position: { x: 24, y: 24 }, config: { recipeId: "invalid-recipe" } };
    alternate.entityOrder.push("producer", "invalid-recipe");
    await writeWorldDocument(alternate);
    await writeWorldDocument(scene(valley, "final-belt"));

    const lateFrame = deferred();
    const lateFailure = deferred();
    const seekError = new Error("test engine request failed");
    const createBatchEngine = createBatchEngineFactory((tick) => {
      if (tick === 90) return lateFrame.promise;
      if (tick === 91) return lateFailure.promise;
      return Promise.reject(seekError);
    });
    let alternateSession: MapSimulationSession | undefined;
    const options: CreateSimulationHostOptions = {
      resolveMapEngine: (regionTag, baseId) => {
        if (regionTag === alternateRegion) return (...args) => {
          alternateSession = createBatchEngine(...args);
          return alternateSession;
        };
        return resolveSimulationEngineForBase(registry.baseDefinitions, baseId) === "factorio-dense"
          ? createFactorioDenseSimulationHost : null;
      },
    };
    let workbench = workspaceFor(scene(wuling, "source-belt"), registry, options);
    const canvas = createEditableSceneSource("workbench", workbench.editor);
    try {
      const { editor, host } = workbench;
      const controls = host.actions;
      const queries = host.queries;
      await editor.internalDocuments.ready();
      await controls.start();
      expect(host.engineKind).toBe("factorio-dense");
      expect(queries.getDeviceRuntimeStatus("source-belt")).not.toBeNull();

      await expect(editor.actions.loadLatestBaseDocument(alternateBase)).resolves.toBe(true);
      expect(canvas.source.snapshot.getSnapshot().document.baseId).toBe(alternateBase);
      expect(host.engineKind).toBe(testEngineKind);
      expect(host.state.runningState).toBe("stop");
      await controls.advancePlaybackByDeltaMs(1_000);
      expect(queries.getDocumentRuntimeStatus()).toBeNull();
      await controls.start();
      await controls.advancePlaybackByDeltaMs(250);
      const producer = () => queries.getDeviceRuntimeStatus("producer");
      expect(producer()?.channelRecipes.batch).toMatchObject({ recipeId: testRecipe.id, progressSeconds: 0.25 });
      expect(producer()?.slotItems[0]?.count).toBe(0);
      await controls.advancePlaybackByDeltaMs(250);
      expect(producer()?.slotItems[0]).toMatchObject({ itemType: testRecipe.itemId, count: 3 });
      expect(queries.getDeviceRuntimeStatus("factorio-belt")).toBeNull();
      expect(queries.getDeviceRuntimeStatus("invalid-recipe")).toBeNull();
      await expect(controls.seekTimelineToTick(89)).rejects.toBe(seekError);
      const previous = alternateSession!;
      const oldFrame = controls.seekTimelineToTick(90);
      const oldError = controls.seekTimelineToTick(91);

      await expect(Promise.all([
        editor.actions.loadLatestBaseDocument(draft),
        editor.actions.loadLatestBaseDocument(valley),
      ])).resolves.toEqual([false, true]);
      expect(canvas.source.snapshot.getSnapshot().document.baseId).toBe(valley);
      expect(host.engineKind).toBe("factorio-dense");
      expect(host.state.runningState).toBe("stop");
      expect(previous.state.runningState).toBe("stop");
      await controls.start();
      expect(queries.getDeviceRuntimeStatus("final-belt")).not.toBeNull();
      const finalFrame = queries.getDocumentRuntimeStatus();

      lateFrame.resolve();
      lateFailure.reject(seekError);
      await expect(Promise.all([oldFrame, oldError])).resolves.toEqual([false, false]);
      expect(previous.queries.getDocumentRuntimeStatus()?.tickNumber).toBe(90);
      expect(queries.getDocumentRuntimeStatus()).toEqual(finalFrame);
      expect(producer()).toBeNull();
      await controls.advancePlaybackByDeltaMs(1_000);
      expect(queries.getDocumentRuntimeStatus()!.tickNumber).toBeGreaterThan(finalFrame!.tickNumber!);

      await expect(editor.actions.loadLatestBaseDocument(alternateBase)).resolves.toBe(true);
      await editor.internalDocuments.flush();
      canvas.dispose();
      workbench.dispose();
      workbench = workspaceFor(undefined, registry, options);
      const restoredCanvas = createEditableSceneSource("restored-workbench", workbench.editor);
      try {
        await workbench.editor.internalDocuments.ready();
        expect(restoredCanvas.source.snapshot.getSnapshot().document.baseId).toBe(alternateBase);
        expect(workbench.host.engineKind).toBe(testEngineKind);
        expect(workbench.host.state.runningState).toBe("stop");
        await workbench.host.actions.start();
        await workbench.host.actions.advancePlaybackByDeltaMs(500);
        expect(workbench.host.queries.getDeviceRuntimeStatus("producer")?.slotItems[0]?.count).toBe(3);
      } finally {
        restoredCanvas.dispose();
      }
    } finally {
      lateFrame.resolve();
      lateFailure.resolve();
      canvas.dispose();
      try { await workbench.editor.internalDocuments.flush(); } finally { workbench.dispose(); }
    }
  });
});
