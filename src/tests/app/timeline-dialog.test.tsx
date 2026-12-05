// @vitest-environment jsdom

import { runInAction } from "mobx";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type AppHost } from "@/app/host/app-host";
import { createAppTestHost } from "@/tests/helpers/app-test-workspace";
import { TimelineDialog } from "@/app/shell/dialogs/timeline-dialog";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import { createWorkspaceState } from "@/domain/document/workspace-state";
import { createRegistryContract } from "@/registry";

// AI-CORRECTION 2026-12-06: 地区多基地默认关闭；时间轴既有交互矩阵恢复默认 workbench AppHost，另用显式开启状态覆盖禁用入口。
// AI-REMOVED 2026-12-06:
// Reason: embed 模式只为上一轮错误地假设 Dense 地图自动开启多基地而添加。
// Trigger: 用户更正多基地基地开关默认关闭，时间轴在关闭时可用。
// Evidence: RegionalSettingsAsset 默认 multiBaseEnabled=false。
// Replacement: 时间轴矩阵使用普通 workbench；直接禁用测试显式 setMultiBaseEnabled(true)。
// Risk: Low
// Human Review: Required
// Original code:
// appHost = createAppTestHost(workspace, { mode: "embed" });
// const backgroundAppHost = createAppTestHost(backgroundWorkspace, { mode: "embed" });

function dispatchPointerEvent(
  target: Element,
  type: string,
  init: {
    readonly pointerId: number;
    readonly pointerType: string;
    readonly clientX: number;
    readonly clientY: number;
    readonly button?: number;
    readonly buttons?: number;
  },
): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    pointerId: { value: init.pointerId },
    pointerType: { value: init.pointerType },
    clientX: { value: init.clientX },
    clientY: { value: init.clientY },
    button: { value: init.button ?? 0 },
    buttons: { value: init.buttons ?? 0 },
  });
  target.dispatchEvent(event);
  return event;
}

function dispatchRangeInput(target: HTMLInputElement, value: number): Event {
  const descriptor = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  );
  descriptor?.set?.call(target, String(value));

  const event = new Event("input", { bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

function createTimelineReadinessWorkspace(
  readiness: "preparing" | "catching-up",
  seekTimelineToTick = vi.fn(async () => true),
): WorkspaceContract {
  return {
    state: createWorkspaceState(),
    registry: createRegistryContract(),
    app: null,
    editor: null,
    render: null,
    simulation: {
      engineKind: "factorio-dense",
      state: {
      runningState: "pause",
      simulationMode: "single-base",
        simulationSpeed: 1,
        // AI-REMOVED 2026-09-12:
        // Reason: timeline 测试状态同步移除已退役的 diagnostics 字段。
        // Trigger: 用户确认性能统计改由统一 Query 提供。
        // Evidence: SimulationState contract 已不再声明 statistics / bufferSize。
        // Replacement: SimulationQuery.getPerformanceDiagnostics。
        // Risk: Low。
        // Human Review: Required
        //
        // Original code:
        // statistics: {
        //   tickPerSecond: 0,
        //   targetTickPerSecond: 0,
        //   baseBatteryJoules: 0,
        //   baseBatteryCapacity: 0,
        // },
        // bufferSize: 1,
        timeline: {
          enabled: true,
          readiness,
          tickDurationSeconds: 0.5,
          rulerDurationSeconds: 300,
          windowStartTickNumber: 0,
          cursorTickNumber: 10,
          availableFromTickNumber: 0,
          availableToTickNumber: 5,
          marks: [],
          isSeeking: false,
        },
      },
      queries: {} as NonNullable<WorkspaceContract["simulation"]>["queries"],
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
        runBlueprint: vi.fn(async () => { throw new Error("独立蓝图执行不属于本 UI 场景"); }),
        seekTimelineToTick,
      },
    },
    sync: null,
    audio: null,
    blueprintPlanner: null,
  };
}

describe("TimelineDialog", () => {
  let container: HTMLDivElement;
  let root: Root;
  let appHost: AppHost | null;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    appHost = null;
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    appHost?.dispose();
    container.remove();
    localStorage.clear();
    sessionStorage.clear();
    Reflect.deleteProperty(document, "wasDiscarded");
    Reflect.deleteProperty(document, "visibilityState");
    document.documentElement.removeAttribute("data-app-theme");
    vi.unstubAllGlobals();
  });

  it("only seeks while the timeline playhead is being dragged", async () => {
    const seekTimelineToTick = vi.fn(async () => true);
    const workspace: WorkspaceContract = {
      state: createWorkspaceState(),
      registry: createRegistryContract(),
      app: null,
      editor: null,
      render: null,
      simulation: {
        engineKind: "factorio-dense",
        state: {
        runningState: "pause",
        simulationMode: "single-base",
          simulationSpeed: 1,
          // AI-REMOVED 2026-09-12:
          // Reason: timeline 测试状态同步移除已退役的 diagnostics 字段。
          // Trigger: 用户确认性能统计改由统一 Query 提供。
          // Evidence: SimulationState contract 已不再声明 statistics / bufferSize。
          // Replacement: SimulationQuery.getPerformanceDiagnostics。
          // Risk: Low。
          // Human Review: Required
          //
          // Original code:
          // statistics: {
          //   tickPerSecond: 0,
          //   targetTickPerSecond: 0,
          //   baseBatteryJoules: 0,
          //   baseBatteryCapacity: 0,
          // },
          // bufferSize: 501,
          timeline: {
            enabled: true,
            readiness: "ready",
            tickDurationSeconds: 0.5,
            rulerDurationSeconds: 300,
            windowStartTickNumber: 0,
            cursorTickNumber: 100,
            availableFromTickNumber: 0,
            availableToTickNumber: 500,
            marks: [],
            isSeeking: false,
          },
        },
        queries: {} as NonNullable<WorkspaceContract["simulation"]>["queries"],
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
          runBlueprint: vi.fn(async () => { throw new Error("独立蓝图执行不属于本 UI 场景"); }),
        seekTimelineToTick,
        },
      },
      sync: null,
      audio: null,
      blueprintPlanner: null,
    };
    appHost = createAppTestHost(workspace);

    runInAction(() => {
      appHost?.internalActions.openDialog("timeline");
    });

    act(() => {
      root.render(<TimelineDialog appHost={appHost!} />);
    });

    const input = container.querySelector(".timeline-ruler-input") as HTMLInputElement | null;
    expect(input).not.toBeNull();
    expect(input?.value).toBe("100");

    act(() => {
      dispatchRangeInput(input!, 300);
    });

    expect(seekTimelineToTick).not.toHaveBeenCalled();
    expect(input?.value).toBe("100");

    await act(async () => {
      dispatchPointerEvent(input!, "pointerdown", {
        pointerId: 1,
        pointerType: "mouse",
        clientX: 0,
        clientY: 0,
        button: 0,
        buttons: 1,
      });
      dispatchRangeInput(input!, 120);
      await Promise.resolve();
    });

    expect(seekTimelineToTick).toHaveBeenCalledTimes(1);
    expect(seekTimelineToTick).toHaveBeenLastCalledWith(120);

    act(() => {
      dispatchPointerEvent(input!, "pointerup", {
        pointerId: 1,
        pointerType: "mouse",
        clientX: 0,
        clientY: 0,
        buttons: 0,
      });
    });
  });

  it("shows only the preparation message before the first timeline frame is available", () => {
    const workspace = createTimelineReadinessWorkspace("preparing");
    appHost = createAppTestHost(workspace);

    runInAction(() => {
      appHost?.internalActions.openDialog("timeline");
    });

    act(() => {
      root.render(<TimelineDialog appHost={appHost!} />);
    });

    expect(container.textContent).toContain("正在准备时间轴，请稍后...");
    expect(container.querySelector(".timeline-ruler")).toBeNull();
    expect(container.querySelector(".timeline-ruler-input")).toBeNull();
  });

  it("restarts a persisted visible timeline after the browser discarded the page", () => {
    Object.defineProperty(document, "wasDiscarded", {
      configurable: true,
      value: false,
    });
    const backgroundWorkspace = createTimelineReadinessWorkspace("preparing");
    const backgroundAppHost = createAppTestHost(backgroundWorkspace);
    runInAction(() => {
      backgroundAppHost.internalState.workbench.dialogState.timeline.visible = true;
    });
    act(() => {
      root.render(<TimelineDialog appHost={backgroundAppHost} />);
    });
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    act(() => {
      root.unmount();
    });
    backgroundAppHost.dispose();
    root = createRoot(container);
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    Object.defineProperty(document, "wasDiscarded", {
      configurable: true,
      value: true,
    });

    const workspace = createTimelineReadinessWorkspace("preparing");
    const enableTimeline = vi.mocked(workspace.simulation!.actions.enableTimeline);
    Object.assign(workspace.simulation!.state.timeline, {
      enabled: false,
      readiness: "idle",
    });
    Object.assign(workspace.simulation!.state, {
      runningState: "stop",
    });
    appHost = createAppTestHost(workspace);

    runInAction(() => {
      appHost!.internalState.workbench.dialogState.timeline.visible = true;
    });

    act(() => {
      root.render(<TimelineDialog appHost={appHost!} />);
    });

    expect(enableTimeline).toHaveBeenCalledTimes(1);

    Object.assign(workspace.simulation!.state.timeline, {
      enabled: true,
      readiness: "ready",
    });
    act(() => {
      root.render(<TimelineDialog appHost={appHost!} />);
    });

    Object.assign(workspace.simulation!.state.timeline, {
      enabled: false,
      readiness: "idle",
    });
    act(() => {
      root.render(<TimelineDialog appHost={appHost!} />);
    });

    expect(enableTimeline).toHaveBeenCalledTimes(1);
  });

  it("keeps the timeline unavailable after the user explicitly stops simulation", () => {
    Object.defineProperty(document, "wasDiscarded", {
      configurable: true,
      value: false,
    });
    const workspace = createTimelineReadinessWorkspace("preparing");
    const enableTimeline = vi.mocked(workspace.simulation!.actions.enableTimeline);
    Object.assign(workspace.simulation!.state.timeline, {
      enabled: false,
      readiness: "idle",
    });
    Object.assign(workspace.simulation!.state, {
      runningState: "stop",
    });
    appHost = createAppTestHost(workspace);

    runInAction(() => {
      appHost!.internalState.workbench.dialogState.timeline.visible = true;
    });

    act(() => {
      root.render(<TimelineDialog appHost={appHost!} />);
    });

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    act(() => {
      root.unmount();
    });
    root = createRoot(container);
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    Object.defineProperty(document, "wasDiscarded", {
      configurable: true,
      value: true,
    });
    act(() => {
      root.render(<TimelineDialog appHost={appHost!} />);
    });

    expect(enableTimeline).not.toHaveBeenCalled();
    expect(container.textContent).toContain("时间轴不可用");
  });

  // AI-REMOVED 2026-12-06:
  // Reason: AppActionImpl.openDialog 不再单独拦截时间轴；防止用户入口冲突由顶栏禁用状态处理。
  // Trigger: 用户确认时间轴资格应由基地面板和仿真入口限制，要求移除新增的内部 action guard。
  // Evidence: 直接调用 internal action 不属于用户入口；保留该断言会固定已撤销的 action 层行为。
  // Replacement: 本文件继续覆盖时间轴 UI 和仿真恢复；基地面板入口由既有测试覆盖。
  // Risk: Low
  // Human Review: Required
  // Original code:
  // it("direct timeline dialog action cannot enable the timeline on a supported map", () => {
  //   const workspace = createTimelineReadinessWorkspace("preparing");
  //   Object.assign(workspace.simulation!.state, { runningState: "stop", simulationMode: "single-base" });
  //   const enableTimeline = vi.mocked(workspace.simulation!.actions.enableTimeline);
  //   appHost = createAppTestHost(workspace);
  //   expect(appHost.regionalSettings.multiBaseEnabled).toBe(false);
  //   appHost.regionalSettings.setMultiBaseEnabled(true);
  //   expect(appHost.state.settings.regionalMultiBaseEnabled).toBe(true);
  //   runInAction(() => { appHost?.internalActions.openDialog("timeline"); });
  //   expect(appHost.internalState.workbench.dialogState.timeline.visible).toBe(false);
  //   expect(enableTimeline).not.toHaveBeenCalled();
  // });

  it("renders the generated timeline prefix but disables dragging while it catches up", () => {
    const seekTimelineToTick = vi.fn(async () => true);
    const workspace = createTimelineReadinessWorkspace("catching-up", seekTimelineToTick);
    appHost = createAppTestHost(workspace);

    runInAction(() => {
      appHost?.internalActions.openDialog("timeline");
    });

    act(() => {
      root.render(<TimelineDialog appHost={appHost!} />);
    });

    const input = container.querySelector(".timeline-ruler-input") as HTMLInputElement | null;
    expect(input).not.toBeNull();
    expect(input?.disabled).toBe(true);

    act(() => {
      dispatchPointerEvent(input!, "pointerdown", {
        pointerId: 2,
        pointerType: "mouse",
        clientX: 0,
        clientY: 0,
        button: 0,
        buttons: 1,
      });
      dispatchRangeInput(input!, 3);
    });

    expect(seekTimelineToTick).not.toHaveBeenCalled();
  });
});
