// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { runInAction } from "mobx";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type AppHost } from "@/app/host/app-host";
import { createAppTestHost } from "@/tests/helpers/app-test-workspace";
import { SelectionInspectorSlot } from "@/app/shell/inspector/selection-inspector-slot";
import type { SimulationRunState } from "@/domain/simulation/types/simulation-types";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import { createWorkspaceState } from "@/domain/document/workspace-state";
import { createDummyWorldDocument } from "@/tests/helpers/dummy-document";
import type { WorldDocument } from "@/domain/document/world-document";
import { type EditorHost } from "@/editor/editor-host";
import { createEditorTestHost } from "@/tests/helpers/app-test-workspace";
import { createRegistryContract } from "@/registry";
import { createSnapshotStore } from "@/shared/snapshot/snapshot-store";
import { createInitialSimulationTimelineState } from "@/simulation/contracts";
import { createSimulationHost } from "@/simulation/simulation-host";
import { lookupText } from "@/shared/i18n";
import {
  createWorldDocumentFromBlueprint,
  loadBlueprintFromFile,
  resolveFirstTickNumberAtSimulationMilliseconds,
} from "@/tests/simulation/blueprint-test-helpers";

import { SIMULATION_RECIPE_STATUS_RUNTIME_INSPECTOR_KEY } from "@/app/shell/inspector/simulation-recipe-status-runtime-inspector";

function createWorkspace(): WorkspaceContract {
  return {
    state: createWorkspaceState(),
    registry: createRegistryContract(),
    app: null,
    editor: null,
    render: null,
    simulation: null,
    sync: null,
    audio: null,
    blueprintPlanner: null,
  };
}

function queryInspectorKeys(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll<HTMLElement>("[data-inspector-key]"))
    .map((element) => element.dataset.inspectorKey ?? "");
}

/** 创建一个包含有 recipeChannels 定义设备的 WorldDocument */
function createDummyWorldWithRecipeDevice(): WorldDocument {
  const doc = createDummyWorldDocument();
  return {
    ...doc,
    entities: {
      ...doc.entities,
      "dummy-recipe-device": {
        id: "dummy-recipe-device",
        definitionId: "mix_pool_1",
        position: { x: 1, y: 1 },
        rotation: 0,
        config: {},
        tags: [],
      },
    },
  };
}

/** 创建一个包含自动 recipe channel 定义设备的 WorldDocument */
function createDummyWorldWithAutoRecipeDevice(): WorldDocument {
  const doc = createDummyWorldDocument();
  return {
    ...doc,
    entities: {
      ...doc.entities,
      "dummy-auto-recipe-device": {
        id: "dummy-auto-recipe-device",
        definitionId: "grinder_1",
        position: { x: 1, y: 1 },
        rotation: 0,
        config: {},
        tags: [],
      },
    },
  };
}

function createDummyWorldWithLogisticsDevice(): WorldDocument {
  const doc = createDummyWorldDocument();
  return {
    ...doc,
    entities: {
      ...doc.entities,
      "dummy-logistics-device": {
        id: "dummy-logistics-device",
        definitionId: "belt_straight_1x1",
        position: { x: 1, y: 1 },
        rotation: 0,
        config: {},
        tags: [],
      },
    },
  };
}

function createDummyWorldWithMeteredDevice(): WorldDocument {
  const doc = createDummyWorldDocument();
  return {
    ...doc,
    entities: {
      ...doc.entities,
      "dummy-metered-device": {
        id: "dummy-metered-device",
        definitionId: "vaporizer_1",
        position: { x: 1, y: 1 },
        rotation: 0,
        config: {},
        tags: [],
      },
    },
  };
}

function attachSimulationStub(
  workspace: WorkspaceContract,
  options: {
    state: SimulationRunState;
    runtimeStatus: ReturnType<NonNullable<WorkspaceContract["simulation"]>["queries"]["getDeviceRuntimeStatus"]>;
  },
) {
  const getDeviceRuntimeStatus = vi.fn(() => options.runtimeStatus);

  workspace.simulation = {
    engineKind: "factorio-dense",
    state: {
      runningState: options.state,
      simulationMode: "single-base",
      simulationSpeed: 1,
      // AI-REMOVED 2026-09-12:
      // Reason: SimulationState 测试桩同步移除已退役的 diagnostics 字段。
      // Trigger: 用户确认性能统计改由统一 Query 提供。
      // Evidence: SimulationState contract 已不再声明 statistics / bufferSize。
      // Replacement: queries.getPerformanceDiagnostics。
      // Risk: Low。
      // Human Review: Required
      //
      // Original code:
      // statistics: { tickPerSecond: 0, targetTickPerSecond: 0, baseBatteryJoules: 0, baseBatteryCapacity: 0 },
      // bufferSize: 0,
      timeline: createInitialSimulationTimelineState(),
    },
    topology: createSnapshotStore(null),
    queries: {
      getCurrentTickItemTransfers: () => [],
      getStatusRuntimeJson: () => JSON.stringify({
        state: {
          runningState: options.state,
          simulationSpeed: 1,
          currentPlaybackTickNumber: 0,
        },
        runtimeStatus: {
          mode: options.state === "start" ? "running" : "stopped",
          topologyId: null,
          documentHash: null,
          retainedFromTick: null,
          latestTickNumber: null,
          bufferSize: 0,
          maxBufferSize: 180,
          error: null,
        },
        currentTick: null,
      }),
      getPerformanceDiagnostics: () => ({
        tickPerSecond: 0,
        targetTickPerSecond: options.state === "start" ? 20 : 0,
        playbackBufferedFrameCount: 0,
        runtimeRetainedStateCount: 0,
        timelineRetainedFrameCount: 0,
        timelineGeneratedFramePerSecond: 0,
      }),
      getDocumentRuntimeStatus: () => ({
        tickNumber: null,
        standardTickRate: 20,
        tickRate: 20,
        totalPowerDemand: null,
        currentPowerGeneration: null,
        isPowerOutage: false,
        baseBatteryJoules: 0,
        baseBatteryCapacity: 0,
      }),
      getDeviceOperatingStatus: () => options.state === "stop" ? "closed" : "idle",
      getDeviceRuntimeStatus,
      getPipeFluidItemId: () => null,
      isPipeDeviceSlotOccupied: () => false,
      getActiveEnvironmentRanges: () => [],
      getPeriodicRegionRuntime: () => null,
      getRegionalRebuildingDepotInventory: () => null,
      getDeviceActiveGasItemIds: () => null,
      getWarehouseStats: () => null,
    },
    actions: {
      start: vi.fn(async () => {}),
      // AI-REMOVED 2026-09-20:
      // Reason: Simulation 公共 Action 不再允许外部写入会话模式。
      // Trigger: ST2-RQ-035 改为 start 从 AppSettings 固化模式。
      // Evidence: SimulationAction Contract 已移除该方法。
      // Replacement: AppSettings.regionalMultiBaseEnabled。
      // Risk: Low；本 mock 不调用该动作。
      // Human Review: Required
      //
      // Original code:
      // setRegionalMultiBaseEnabled: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      stop: vi.fn(),
      setSimulationSpeed: vi.fn(),
      advancePlaybackByDeltaMs: vi.fn(async () => {}),
      setWarehouseItemStock: vi.fn(async () => {}),
      patchRuntimeSlot: vi.fn(async () => {}),
      resetAdmissionCounter: vi.fn(async () => {}),
      enableTimeline: vi.fn(async () => {}),
      disableTimeline: vi.fn(),
      seekTimelineToTick: vi.fn(async () => false),
      runBlueprint: vi.fn(async () => { throw new Error("独立蓝图执行不属于本 UI 场景"); }),
    },
  } as NonNullable<WorkspaceContract["simulation"]>;

  return { getDeviceRuntimeStatus };
}

describe("SelectionInspectorSlot", () => {
  let container: HTMLDivElement;
  let root: Root;
  let appHost: AppHost | null;
  let editorHost: EditorHost | null;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    appHost = null;
    editorHost = null;
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });

    appHost?.dispose();
    editorHost?.dispose();
    container.remove();
    localStorage.clear();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("mounts the default slot-config inspector for a storage device selection", () => {
    const workspace = createWorkspace();
    editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    editorHost.internalState.collections.selection.replace(["dummy-entity-2"]);
    const currentAppHost = createAppTestHost(workspace);
    appHost = currentAppHost;

    act(() => {
      root.render(
        <SelectionInspectorSlot
          appHost={currentAppHost}
          translate={(key) => key}
        />,
      );
    });

    expect(container.querySelector("[data-selection-inspector-slot]")).not.toBeNull();

    act(() => {
      vi.advanceTimersByTime(50);
    });

    expect(queryInspectorKeys(container)).toEqual([
      "problem-inspector",
      "slot-config",
      "submit-to-warehouse",
      "port-priority-group",
    ]);
    expect(container.querySelector("[data-slot-config-group='storage_slot_1']")).not.toBeNull();
    const firstSlotTile = container.querySelector<HTMLElement>("[data-slot-action='open-slot-editor']");
    expect(firstSlotTile?.dataset.slotNumber).toBe("1");
    expect(firstSlotTile?.textContent).not.toContain("slot_1");
  });

  it("两个重建供应端口的共用 Inspector 读取公开库存并显示三行只读数量", async () => {
    const workspace = createWorkspace();
    const blueprint = loadBlueprintFromFile("src/tests/fixtures/blueprints/simulation/regional-rebuilding-depot/regional-a.schema7.json");
    editorHost = createEditorTestHost(workspace, {
      persistence: "memory", initialDocument: createWorldDocumentFromBlueprint(blueprint),
    });
    const editor = editorHost;
    const currentAppHost = createAppTestHost(workspace);
    appHost = currentAppHost;
    const simulation = createSimulationHost(workspace, { engineKind: "factorio-dense", workerMode: "runtime" });
    workspace.simulation = simulation;
    const panel = () => container.querySelector<HTMLElement>("[data-inspector-key='regional-rebuilding-depot']");
    const rows = () => [...(panel()?.querySelectorAll("dl > div") ?? [])].map((row) => ({
      label: row.querySelector("dt")?.textContent,
      amount: row.querySelector("dd")?.textContent,
    }));
    const expected = (counts: readonly number[]) => {
      const format = (count: number) => count.toLocaleString(currentAppHost.state.settings.locale);
      return ["铜封明壤元件", "铜封重装组件", "辉铜能量块"].map((label, index) => ({
        label, amount: `${format(counts[index]!)} / ${format(8_000)}`,
      }));
    };

    try {
      editor.internalState.collections.selection.replace(["port"]);
      act(() => {
        root.render(<SelectionInspectorSlot
          appHost={currentAppHost}
          translate={(key) => lookupText("zh-CN", key) ?? key}
        />);
      });
      expect(rows()).toEqual(expected([0, 0, 0]));
      expect(panel()?.querySelector("input, select, [contenteditable=true]")).toBeNull();

      await act(async () => {
        await simulation.actions.start();
        simulation.actions.pause();
        const boundary = resolveFirstTickNumberAtSimulationMilliseconds(
          simulation.queries.getDocumentRuntimeStatus()!.standardTickRate, 10_000,
        );
        expect((await simulation.internalActions.syncToTick(boundary - 1)).status).toBe("ready");
        vi.advanceTimersByTime(50);
      });
      expect(rows()).toEqual(expected([5, 5, 10]));

      act(() => {
        editor.internalState.collections.selection.replace(["supplemental-port"]);
        vi.advanceTimersByTime(50);
      });
      expect(container.querySelector("[data-selection-inspector-slot]")?.getAttribute("data-selected-entity-id"))
        .toBe("supplemental-port");
      expect(rows()).toEqual(expected([5, 5, 10]));

      await act(async () => {
        const boundary = resolveFirstTickNumberAtSimulationMilliseconds(
          simulation.queries.getDocumentRuntimeStatus()!.standardTickRate, 10_000,
        );
        expect((await simulation.internalActions.syncToTick(boundary)).status).toBe("ready");
        vi.advanceTimersByTime(50);
      });
      expect(rows()).toEqual(expected([0, 0, 0]));
    } finally {
      simulation.dispose();
      workspace.simulation = null;
    }
  });

  it("renders the current logistics item as an icon and name without quantity or edit controls", () => {
    const workspace = createWorkspace();
    editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldWithLogisticsDevice());
    editorHost.internalState.collections.selection.replace(["dummy-logistics-device"]);
    attachSimulationStub(workspace, {
      state: "start",
      runtimeStatus: {
        slotItems: [
          {
            storageGroupId: "item_buffer",
            slotId: "slot_0",
            viewRole: "input-view",
            itemType: "item_copper_ore",
            count: 1,
            reserved: 0,
            ignoreStock: false,
          },
          {
            storageGroupId: "item_buffer",
            slotId: "slot_1",
            viewRole: "output-view",
            itemType: "item_copper_ore",
            count: 1,
            reserved: 0,
            ignoreStock: false,
          },
          {
            storageGroupId: "item_buffer",
            slotId: "slot_2",
            viewRole: "output-view",
            itemType: "item_liquid_acid",
            count: 0,
            reserved: 0,
            ignoreStock: false,
          },
        ],
        channelRecipes: {},
        powerStatus: "no-power-needed",
      },
    });
    const currentAppHost = createAppTestHost(workspace);
    appHost = currentAppHost;

    act(() => {
      root.render(
        <SelectionInspectorSlot
          appHost={currentAppHost}
          translate={(key) => key === "registry.item.item_copper_ore.name" ? "测试铜矿" : key}
        />,
      );
      vi.advanceTimersByTime(50);
    });

    const panel = container.querySelector<HTMLElement>("[data-inspector-key='logistics-item']");

    expect(panel).not.toBeNull();
    expect(panel?.textContent).toContain("物流物品");
    expect(panel?.textContent).toContain("测试铜矿");
    expect(panel?.textContent).not.toContain("item_liquid_acid");
    expect(panel?.textContent).not.toContain("1");
    expect(panel?.querySelectorAll("[data-item-id='item_copper_ore']")).toHaveLength(1);
    expect(panel?.querySelector("[data-item-id='item_copper_ore'] img")).not.toBeNull();
    expect(panel?.querySelectorAll("button")).toHaveLength(1);
    expect(panel?.querySelector("input, select, textarea")).toBeNull();
  });

  it("renders the real consumption slot count multiplied by six on a 0-30 ruler", () => {
    const workspace = createWorkspace();
    editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldWithMeteredDevice());
    editorHost.internalState.collections.selection.replace(["dummy-metered-device"]);
    attachSimulationStub(workspace, {
      state: "start",
      runtimeStatus: {
        slotItems: [{
          storageGroupId: "consume_buffer",
          slotId: "consume_slot",
          viewRole: "input-view",
          itemType: "item_gas_acid",
          count: 4,
          reserved: 4,
          ignoreStock: false,
        }],
        channelRecipes: {},
        powerStatus: "in-power-range",
      },
    });
    const currentAppHost = createAppTestHost(workspace);
    appHost = currentAppHost;

    act(() => {
      root.render(
        <SelectionInspectorSlot
          appHost={currentAppHost}
          translate={(key) => key}
        />,
      );
      vi.advanceTimersByTime(50);
    });

    const panel = container.querySelector<HTMLElement>("[data-inspector-key='metered-consumption']");
    const ruler = panel?.querySelector<HTMLElement>("[role='meter']");
    const cursor = panel?.querySelector<HTMLElement>("[data-metered-consumption-cursor='24']");
    const threshold = panel?.querySelector<HTMLElement>("[data-metered-consumption-threshold='6']");
    const itemIcon = panel?.querySelector<HTMLElement>(
      "[data-metered-consumption-item-id='item_gas_acid']",
    );

    expect(panel?.textContent).toContain("运行消耗");
    expect(itemIcon?.querySelector("img")?.getAttribute("src")).toContain(
      "item-icons/item_gas_acid.webp",
    );
    expect(ruler?.getAttribute("aria-valuemin")).toBe("0");
    expect(ruler?.getAttribute("aria-valuemax")).toBe("30");
    expect(ruler?.getAttribute("aria-valuenow")).toBe("24");
    expect(ruler?.dataset.consumptionSlotCount).toBe("4");
    expect(cursor?.style.left).toBe("80%");
    expect(threshold?.style.left).toBe("20%");
    expect(container.querySelector("[data-inspector-key='slot-config']")).toBeNull();
    expect(container.querySelector(
      `[data-inspector-key='${SIMULATION_RECIPE_STATUS_RUNTIME_INSPECTOR_KEY}']`,
    )).toBeNull();

    act(() => {
      runInAction(() => {
        currentAppHost.internalState.settings.debugMode = true;
      });
      root.render(
        <SelectionInspectorSlot
          appHost={currentAppHost}
          translate={(key) => key}
        />,
      );
    });

    expect(container.querySelector("[data-slot-config-group='consume_buffer']")).not.toBeNull();
    expect(container.querySelector(
      `[data-inspector-key='${SIMULATION_RECIPE_STATUS_RUNTIME_INSPECTOR_KEY}']`,
    )).not.toBeNull();
  });

  it("fires the consumption priming button to refill the slot to 5", async () => {
    const workspace = createWorkspace();
    editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldWithMeteredDevice());
    editorHost.internalState.collections.selection.replace(["dummy-metered-device"]);
    attachSimulationStub(workspace, {
      state: "start",
      runtimeStatus: {
        slotItems: [{
          storageGroupId: "consume_buffer",
          slotId: "consume_slot",
          viewRole: "input-view",
          itemType: "item_gas_acid",
          count: 2,
          reserved: 2,
          ignoreStock: false,
        }],
        channelRecipes: {},
        powerStatus: "in-power-range",
      },
    });
    const currentAppHost = createAppTestHost(workspace);
    appHost = currentAppHost;

    act(() => {
      root.render(
        <SelectionInspectorSlot
          appHost={currentAppHost}
          translate={(key) => key}
        />,
      );
      vi.advanceTimersByTime(50);
    });

    const panel = container.querySelector<HTMLElement>("[data-inspector-key='metered-consumption']");
    expect(panel).not.toBeNull();

    const fireButton = panel!.querySelector<HTMLButtonElement>("[aria-label='启动消耗']");
    expect(fireButton).not.toBeNull();
    expect(fireButton!.textContent).toContain("启动");

    act(() => {
      fireButton!.click();
    });

    expect(workspace.simulation?.actions.patchRuntimeSlot).toHaveBeenCalledWith({
      entityId: "dummy-metered-device",
      storageGroupId: "consume_buffer",
      slotId: "consume_slot",
      itemType: "item_gas_acid",
      count: 5,
      ignoreStock: false,
    });
  });

  it("hides on multi selection and remounts after narrowing back to one entity", () => {
    const workspace = createWorkspace();
    editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    editorHost.internalState.collections.selection.replace(["dummy-entity-2"]);
    const currentAppHost = createAppTestHost(workspace);
    appHost = currentAppHost;

    act(() => {
      root.render(
        <SelectionInspectorSlot
          appHost={currentAppHost}
          translate={(key) => key}
        />,
      );
    });

    act(() => {
      vi.advanceTimersByTime(100);
    });

    expect(container.querySelector("[data-slot-config-group='storage_slot_1']")).not.toBeNull();

    editorHost.internalState.collections.selection.replace([
      "dummy-entity-2",
      "dummy-entity-3",
    ]);

    act(() => {
      vi.advanceTimersByTime(50);
    });

    expect(container.querySelector("[data-selection-inspector-slot]")).toBeNull();

    editorHost.internalState.collections.selection.replace(["dummy-entity-2"]);

    act(() => {
      vi.advanceTimersByTime(50);
    });

    expect(container.querySelector("[data-slot-config-group='storage_slot_1']")).not.toBeNull();
  });

  it("mounts the simulation recipe status inspector per channel for a device with recipeChannels while simulation is running", () => {
    const workspace = createWorkspace();
    editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldWithRecipeDevice());
    editorHost.internalState.collections.selection.replace(["dummy-recipe-device"]);
    const { getDeviceRuntimeStatus } = attachSimulationStub(workspace, {
      state: "start",
      runtimeStatus: {
        slotItems: [],
        channelRecipes: {},
        powerStatus: "in-power-range",
      },
    });
    const currentAppHost = createAppTestHost(workspace);
    appHost = currentAppHost;

    act(() => {
      root.render(
        <SelectionInspectorSlot
          appHost={currentAppHost}
          translate={(key) => key}
        />,
      );
    });

    act(() => {
      vi.advanceTimersByTime(50);
    });

    expect(getDeviceRuntimeStatus).toHaveBeenCalledWith("dummy-recipe-device");
    // item_port_mix_pool_1 有 4 个 recipeChannel: ch1-ch4
    // AI-CORRECTION 2026-05-29: 新组件不再按 channel 生成独立 article，
    // 改为单个 article 内部分区展示。
    expect(queryInspectorKeys(container)).toContain(
      SIMULATION_RECIPE_STATUS_RUNTIME_INSPECTOR_KEY,
    );
    expect(container.textContent).toContain("productionPlanning.addRecipe");
    // AI-REMOVED 2026-06-01:
    // Reason: 添加配方按钮已按 UI 要求移除说明文案。
    // Trigger: 用户要求“把添加配方按钮下面的说明去掉”。
    // Evidence: SimulationRecipeStatusRuntimeInspector 不再渲染 productionPlanning.recipeStatusEmptyHint。
    // Replacement: 上一行只断言 productionPlanning.addRecipe 入口存在。
    // Risk: Low
    // Human Review: Required
    //
    // Original code:
    // expect(container.textContent).toContain("productionPlanning.recipeStatusEmptyHint");
  });

  it("renders auto recipe channels as read-only in the recipe status inspector", () => {
    const workspace = createWorkspace();
    editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldWithAutoRecipeDevice());
    editorHost.internalState.collections.selection.replace(["dummy-auto-recipe-device"]);
    attachSimulationStub(workspace, {
      state: "start",
      runtimeStatus: {
        slotItems: [],
        channelRecipes: {
          default: {
            channelId: "default",
            recipeId: "r_crusher_originium_powder_basic",
            progressSeconds: 1,
            desiredSeconds: 2,
            isProgressing: true,
            state: "running",
          },
        },
        powerStatus: "in-power-range",
      },
    });
    const currentAppHost = createAppTestHost(workspace);
    appHost = currentAppHost;

    act(() => {
      root.render(
        <SelectionInspectorSlot
          appHost={currentAppHost}
          translate={(key) => key}
        />,
      );
    });

    act(() => {
      vi.advanceTimersByTime(50);
    });

    expect(queryInspectorKeys(container)).toContain(
      SIMULATION_RECIPE_STATUS_RUNTIME_INSPECTOR_KEY,
    );
    expect(container.querySelector("[title='productionPlanning.autoRecipeReadonly']")).not.toBeNull();
    expect(container.querySelector("button[aria-label='productionPlanning.remove']")).toBeNull();
  });

  it("mounts the simulation recipe status inspector outside stop state", () => {
    const workspace = createWorkspace();
    editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldWithRecipeDevice());
    editorHost.internalState.collections.selection.replace(["dummy-recipe-device"]);
    const { getDeviceRuntimeStatus } = attachSimulationStub(workspace, {
      state: "pause",
      runtimeStatus: {
        slotItems: [],
        channelRecipes: {},
        powerStatus: "in-power-range",
      },
    });
    const currentAppHost = createAppTestHost(workspace);
    appHost = currentAppHost;

    act(() => {
      root.render(
        <SelectionInspectorSlot
          appHost={currentAppHost}
          translate={(key) => key}
        />,
      );
    });

    act(() => {
      vi.advanceTimersByTime(50);
    });

    expect(queryInspectorKeys(container)).toContain(
      SIMULATION_RECIPE_STATUS_RUNTIME_INSPECTOR_KEY,
    );
    expect(getDeviceRuntimeStatus).toHaveBeenCalledWith("dummy-recipe-device");
  });
});
