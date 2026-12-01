import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createWorldDocument,
  type WorldDocument,
} from "@/domain/document/world-document";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import { createSnapshotStore } from "@/shared/snapshot/snapshot-store";
import { SimulationActionImpl } from "@/simulation/legacy/controller";
import { type SimulationWorkerBridge, type TimelineWorkerBridge } from "@/simulation/legacy/bridge-contract";
import { createTickSnapshot } from "@/simulation/legacy/create-tick-snapshot";
import { createSimulationMutableRuntimeState } from "@/simulation/legacy/runtime-state";
import { createLegacySimulationState } from "@/simulation/legacy/state";
import { createSimulationDocumentHash } from "@/simulation/topology/compiler";
import type { CompiledSimulationTopology, SimulationRuntimeStatus } from "@/simulation/contracts/types";
import type { SimulationRuntimeExport } from "@/simulation/legacy/runtime-export";

describe("simulation timeline actions", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts timeline prediction from the previous half-second boundary", async () => {
    const { state, presentation } = createLegacySimulationState();
    state.hasStarted = true;
    state.runningState = "start";
    presentation.currentSnapshot = createRuntimeExport(37).snapshot;
    state.currentPlaybackTickNumber = 37.8;

    const bridge = createSimulationBridge();
    const timelineBridge = createTimelineBridge();
    const action = new SimulationActionImpl({
      workspace: {} as WorkspaceContract,
      state,
      presentation,
      topology: createSnapshotStore<CompiledSimulationTopology | null>(null),
      bridge,
      createTimelineBridge: () => timelineBridge,
    });

    await action.enableTimeline();
    action.disableTimeline();

    expect(bridge.exportRuntimeState).toHaveBeenCalledWith(31);
    expect(timelineBridge.loadTimeline).toHaveBeenCalledWith(expect.objectContaining({
      startTimelineTickNumber: 3,
      runtimeExport: expect.objectContaining({
        runtimeState: expect.objectContaining({ tickNumber: 31 }),
      }),
    }));
  });

  it("checks minute safety sync on the tick-1 checkpoint phase without adding a marker", async () => {
    const { state, presentation } = createLegacySimulationState();
    state.hasStarted = true;
    state.runningState = "start";
    presentation.currentSnapshot = createRuntimeExport(1).snapshot;
    state.currentPlaybackTickNumber = 1;

    const bridge = createSimulationBridge();
    const timelineBridge = createTimelineBridge();
    const action = new SimulationActionImpl({
      workspace: {} as WorkspaceContract,
      state,
      presentation,
      topology: createSnapshotStore<CompiledSimulationTopology | null>(null),
      bridge,
      createTimelineBridge: () => timelineBridge,
    });

    await action.enableTimeline();
    vi.mocked(bridge.exportRuntimeState).mockClear();
    vi.mocked(timelineBridge.getTimelineCheckpoint).mockClear();

    await action.syncToTick(1200, 1200);
    await flushMicrotasks(2);
    expect(timelineBridge.getTimelineCheckpoint).not.toHaveBeenCalled();

    await action.syncToTick(1201, 1201);
    await flushMicrotasks(2);
    expect(bridge.exportRuntimeState).toHaveBeenCalledWith(1201);
    expect(timelineBridge.getTimelineCheckpoint).toHaveBeenCalledWith(120);
    expect(state.timeline.marks).toEqual([]);

    action.disableTimeline();
  });

  it("keeps timeline seeks blocked until the first prediction catches the playback cursor", async () => {
    vi.useFakeTimers();

    const { state, presentation } = createLegacySimulationState();
    state.hasStarted = true;
    state.runningState = "start";
    presentation.currentSnapshot = createRuntimeExport(100).snapshot;
    state.currentPlaybackTickNumber = 100;

    const firstLoad = createDeferred<Awaited<ReturnType<TimelineWorkerBridge["loadTimeline"]>>>();
    let availableToTimelineTickNumber = 13;
    const timelineBridge = createTimelineBridge({
      loadTimeline: vi.fn(() => firstLoad.promise),
      getTimelineStatus: vi.fn(async () => ({
        type: "timeline-status" as const,
        requestId: 2,
        status: createTimelineStatus(10, availableToTimelineTickNumber),
      })),
    });
    const action = new SimulationActionImpl({
      workspace: {} as WorkspaceContract,
      state,
      presentation,
      topology: createSnapshotStore<CompiledSimulationTopology | null>(null),
      bridge: createSimulationBridge(),
      createTimelineBridge: () => timelineBridge,
    });

    const enabling = action.enableTimeline();
    await flushMicrotasks(2);

    expect(state.timeline.readiness).toBe("preparing");
    await expect(action.seekTimelineToTick(10)).resolves.toBe(false);

    await action.syncToTick(135, 135);
    firstLoad.resolve({
      type: "timeline-loaded",
      requestId: 1,
      status: createTimelineStatus(10, 10),
    });
    await enabling;

    expect(state.timeline.cursorTickNumber).toBe(13.4);
    expect(state.timeline.readiness).toBe("catching-up");
    await expect(action.seekTimelineToTick(10)).resolves.toBe(false);

    await vi.advanceTimersByTimeAsync(250);

    expect(state.timeline.readiness).toBe("catching-up");

    availableToTimelineTickNumber = 14;
    await vi.advanceTimersByTimeAsync(250);

    expect(state.timeline.readiness).toBe("ready");
    await expect(action.seekTimelineToTick(10)).resolves.toBe(true);
    action.disableTimeline();
    expect(state.timeline.readiness).toBe("idle");
  });

  it("retries timeline prediction startup when the first runtime export is unavailable", async () => {
    vi.useFakeTimers();

    const { state, presentation } = createLegacySimulationState();
    state.hasStarted = true;
    state.runningState = "start";
    presentation.currentSnapshot = createRuntimeExport(0).snapshot;

    let exportCalls = 0;
    const bridge = createSimulationBridge({
      exportRuntimeState: vi.fn(async (tickNumber?: number) => {
        const exportTickNumber = tickNumber ?? 0;
        exportCalls += 1;
        if (exportCalls === 1) {
          return {
            type: "runtime-state-exported" as const,
            requestId: exportTickNumber,
            runtimeExport: null,
            status: createRuntimeStatus(exportTickNumber),
          };
        }

        return {
          type: "runtime-state-exported" as const,
          requestId: exportTickNumber,
          runtimeExport: createRuntimeExport(exportTickNumber),
          status: createRuntimeStatus(exportTickNumber),
        };
      }),
    });
    const timelineBridge = createTimelineBridge();
    const action = new SimulationActionImpl({
      workspace: {} as WorkspaceContract,
      state,
      presentation,
      topology: createSnapshotStore<CompiledSimulationTopology | null>(null),
      bridge,
      createTimelineBridge: () => timelineBridge,
    });

    await action.enableTimeline();
    expect(timelineBridge.loadTimeline).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(250);
    expect(timelineBridge.loadTimeline).toHaveBeenCalledTimes(1);
    action.disableTimeline();
  });

  it("keeps at most one timeline status refresh in flight", async () => {
    vi.useFakeTimers();

    const { state, presentation } = createLegacySimulationState();
    state.hasStarted = true;
    state.runningState = "start";
    presentation.currentSnapshot = createRuntimeExport(0).snapshot;

    const firstStatus = createDeferred<Awaited<ReturnType<TimelineWorkerBridge["getTimelineStatus"]>>>();
    const timelineBridge = createTimelineBridge({
      getTimelineStatus: vi.fn()
        .mockImplementationOnce(() => firstStatus.promise)
        .mockResolvedValue({
          type: "timeline-status" as const,
          requestId: 2,
          status: createTimelineStatus(0, 2),
        }),
    });
    const action = new SimulationActionImpl({
      workspace: {} as WorkspaceContract,
      state,
      presentation,
      topology: createSnapshotStore<CompiledSimulationTopology | null>(null),
      bridge: createSimulationBridge(),
      createTimelineBridge: () => timelineBridge,
    });

    await action.enableTimeline();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(timelineBridge.getTimelineStatus).toHaveBeenCalledTimes(1);

    firstStatus.resolve({
      type: "timeline-status",
      requestId: 1,
      status: createTimelineStatus(0, 1),
    });
    await vi.advanceTimersByTimeAsync(250);
    expect(timelineBridge.getTimelineStatus).toHaveBeenCalledTimes(2);
    action.disableTimeline();
  });

  it("falls back to the latest exportable aligned checkpoint", async () => {
    const { state, presentation } = createLegacySimulationState();
    state.hasStarted = true;
    state.runningState = "start";
    presentation.currentSnapshot = null;
    state.currentPlaybackTickNumber = 608;

    const bridge = createSimulationBridge({
      exportRuntimeState: vi.fn(async (tickNumber?: number) => {
        const exportTickNumber = tickNumber ?? 0;
        if (exportTickNumber === 591) {
          return {
            type: "runtime-state-exported" as const,
            requestId: exportTickNumber,
            runtimeExport: createRuntimeExport(exportTickNumber),
            status: createRuntimeStatus(595),
          };
        }

        return {
          type: "runtime-state-exported" as const,
          requestId: exportTickNumber,
          runtimeExport: null,
          status: createRuntimeStatus(595),
        };
      }),
    });
    const timelineBridge = createTimelineBridge();
    const action = new SimulationActionImpl({
      workspace: {} as WorkspaceContract,
      state,
      presentation,
      topology: createSnapshotStore<CompiledSimulationTopology | null>(null),
      bridge,
      createTimelineBridge: () => timelineBridge,
    });

    await action.enableTimeline();
    action.disableTimeline();

    expect(bridge.exportRuntimeState).toHaveBeenCalledWith(601);
    expect(bridge.exportRuntimeState).toHaveBeenCalledWith(591);
    expect(timelineBridge.loadTimeline).toHaveBeenCalledWith(expect.objectContaining({
      startTimelineTickNumber: 59,
      runtimeExport: expect.objectContaining({
        runtimeState: expect.objectContaining({ tickNumber: 591 }),
      }),
    }));
  });

  it("preserves the visible timeline prefix when restarting an existing timeline", async () => {
    const { state, presentation } = createLegacySimulationState();
    state.hasStarted = true;
    state.runningState = "start";
    presentation.currentSnapshot = createRuntimeExport(120).snapshot;
    state.currentPlaybackTickNumber = 120;

    const bridge = createSimulationBridge();
    const timelineBridge = createTimelineBridge();
    const action = new SimulationActionImpl({
      workspace: {} as WorkspaceContract,
      state,
      presentation,
      topology: createSnapshotStore<CompiledSimulationTopology | null>(null),
      bridge,
      createTimelineBridge: () => timelineBridge,
    });

    await action.enableTimeline();
    await action.patchRuntimeSlot({
      entityId: "entity:timeline-test",
      storageGroupId: "main",
      slotId: "slot",
      itemType: null,
      count: 0,
      ignoreStock: false,
    });
    action.disableTimeline();

    expect(timelineBridge.loadTimeline).toHaveBeenNthCalledWith(1, expect.objectContaining({
      startTimelineTickNumber: 11,
      retainedFromTimelineTickNumber: 11,
    }));
    expect(timelineBridge.loadTimeline).toHaveBeenNthCalledWith(2, expect.objectContaining({
      startTimelineTickNumber: 11,
      retainedFromTimelineTickNumber: 0,
    }));
  });

  it("retargets timeline prediction when playback scrolls beyond the default half-window anchor", async () => {
    const { state, presentation } = createLegacySimulationState();
    state.hasStarted = true;
    state.runningState = "start";
    presentation.currentSnapshot = createRuntimeExport(0).snapshot;
    state.currentPlaybackTickNumber = 0;

    const bridge = createSimulationBridge();
    const timelineBridge = createTimelineBridge();
    const action = new SimulationActionImpl({
      workspace: {} as WorkspaceContract,
      state,
      presentation,
      topology: createSnapshotStore<CompiledSimulationTopology | null>(null),
      bridge,
      createTimelineBridge: () => timelineBridge,
    });

    await action.enableTimeline();
    await action.syncToTick(3021, 3021);
    await flushMicrotasks(2);

    expect(state.timeline.windowStartTickNumber).toBeGreaterThan(0);
    expect(timelineBridge.retargetTimeline).toHaveBeenCalledWith({
      retainedFromTimelineTickNumber: 0,
      targetTimelineTickNumber: 2401,
    });
    action.disableTimeline();
  });

  it("keeps a forward seek between half and edge positions as the playback anchor", async () => {
    const { state, presentation } = createLegacySimulationState();
    state.hasStarted = true;
    state.runningState = "start";
    presentation.currentSnapshot = createRuntimeExport(0).snapshot;
    state.currentPlaybackTickNumber = 0;

    const bridge = createSimulationBridge();
    const timelineBridge = createTimelineBridge();
    const action = new SimulationActionImpl({
      workspace: {} as WorkspaceContract,
      state,
      presentation,
      topology: createSnapshotStore<CompiledSimulationTopology | null>(null),
      bridge,
      createTimelineBridge: () => timelineBridge,
    });

    await action.enableTimeline();
    await expect(action.seekTimelineToTick(420)).resolves.toBe(true);

    expect(state.timeline.cursorTickNumber).toBe(420);
    expect(state.timeline.windowStartTickNumber).toBe(0);

    await action.syncToTick(4211, 4211);
    await flushMicrotasks(2);

    expect(state.timeline.cursorTickNumber).toBe(421);
    expect(state.timeline.windowStartTickNumber).toBe(1);
    expect(timelineBridge.retargetTimeline).toHaveBeenLastCalledWith({
      retainedFromTimelineTickNumber: 0,
      targetTimelineTickNumber: 2400,
    });
    action.disableTimeline();
  });

  it("clears the custom playback anchor when seeking backward", async () => {
    const { state, presentation } = createLegacySimulationState();
    state.hasStarted = true;
    state.runningState = "start";
    presentation.currentSnapshot = createRuntimeExport(0).snapshot;
    state.currentPlaybackTickNumber = 0;

    const bridge = createSimulationBridge();
    const timelineBridge = createTimelineBridge();
    const action = new SimulationActionImpl({
      workspace: {} as WorkspaceContract,
      state,
      presentation,
      topology: createSnapshotStore<CompiledSimulationTopology | null>(null),
      bridge,
      createTimelineBridge: () => timelineBridge,
    });

    await action.enableTimeline();
    await expect(action.seekTimelineToTick(420)).resolves.toBe(true);
    await expect(action.seekTimelineToTick(200)).resolves.toBe(true);

    expect(state.timeline.cursorTickNumber).toBe(200);
    expect(state.timeline.windowStartTickNumber).toBe(0);

    await action.syncToTick(2011, 2011);
    expect(state.timeline.windowStartTickNumber).toBe(0);

    await action.syncToTick(3011, 3011);
    expect(state.timeline.windowStartTickNumber).toBe(1);
    action.disableTimeline();
  });

  it("anchors a seek beyond the right edge drag threshold at the edge position", async () => {
    const { state, presentation } = createLegacySimulationState();
    state.hasStarted = true;
    state.runningState = "start";
    presentation.currentSnapshot = createRuntimeExport(0).snapshot;
    state.currentPlaybackTickNumber = 0;

    const bridge = createSimulationBridge();
    const timelineBridge = createTimelineBridge();
    const action = new SimulationActionImpl({
      workspace: {} as WorkspaceContract,
      state,
      presentation,
      topology: createSnapshotStore<CompiledSimulationTopology | null>(null),
      bridge,
      createTimelineBridge: () => timelineBridge,
    });

    await action.enableTimeline();
    await expect(action.seekTimelineToTick(580)).resolves.toBe(true);

    expect(state.timeline.cursorTickNumber).toBe(580);
    expect(state.timeline.windowStartTickNumber).toBe(41);

    await action.syncToTick(5811, 5811);
    await flushMicrotasks(2);

    expect(state.timeline.cursorTickNumber).toBe(581);
    expect(state.timeline.windowStartTickNumber).toBe(42);
    expect(timelineBridge.retargetTimeline).toHaveBeenLastCalledWith({
      retainedFromTimelineTickNumber: 0,
      targetTimelineTickNumber: 2441,
    });
    action.disableTimeline();
  });

  it("keeps at most three visible windows of timeline history while playback retargets", async () => {
    const { state, presentation } = createLegacySimulationState();
    state.hasStarted = true;
    state.runningState = "start";
    presentation.currentSnapshot = createRuntimeExport(0).snapshot;
    state.currentPlaybackTickNumber = 0;

    const bridge = createSimulationBridge();
    const timelineBridge = createTimelineBridge();
    const action = new SimulationActionImpl({
      workspace: {} as WorkspaceContract,
      state,
      presentation,
      topology: createSnapshotStore<CompiledSimulationTopology | null>(null),
      bridge,
      createTimelineBridge: () => timelineBridge,
    });

    await action.enableTimeline();
    await action.syncToTick(66_001, 66_001);
    await flushMicrotasks(2);

    expect(state.timeline.windowStartTickNumber).toBe(6300);
    expect(timelineBridge.retargetTimeline).toHaveBeenLastCalledWith({
      retainedFromTimelineTickNumber: 4500,
      targetTimelineTickNumber: 8699,
    });
    action.disableTimeline();
  });

  it("scrolls the timeline window left when seeking inside the left edge history band", async () => {
    const { state, presentation } = createLegacySimulationState();
    state.hasStarted = true;
    state.runningState = "start";
    presentation.currentSnapshot = createRuntimeExport(0).snapshot;
    state.currentPlaybackTickNumber = 0;

    const bridge = createSimulationBridge();
    const timelineBridge = createTimelineBridge();
    const action = new SimulationActionImpl({
      workspace: {} as WorkspaceContract,
      state,
      presentation,
      topology: createSnapshotStore<CompiledSimulationTopology | null>(null),
      bridge,
      createTimelineBridge: () => timelineBridge,
    });

    await action.enableTimeline();
    state.timeline.availableFromTickNumber = 1000;
    state.timeline.availableToTickNumber = 2199;
    state.timeline.cursorTickNumber = 1700;
    state.timeline.windowStartTickNumber = 1600;

    await expect(action.seekTimelineToTick(1620)).resolves.toBe(true);

    expect(state.timeline.cursorTickNumber).toBe(1620);
    expect(state.timeline.windowStartTickNumber).toBe(1560);

    await action.syncToTick(16_301, 16_301);

    expect(state.timeline.cursorTickNumber).toBe(1630);
    expect(state.timeline.windowStartTickNumber).toBe(1560);
    action.disableTimeline();
  });

  it("allows the cursor to move below the left edge anchor at the retained history limit", async () => {
    const { state, presentation } = createLegacySimulationState();
    state.hasStarted = true;
    state.runningState = "start";
    presentation.currentSnapshot = createRuntimeExport(0).snapshot;
    state.currentPlaybackTickNumber = 0;

    const bridge = createSimulationBridge();
    const timelineBridge = createTimelineBridge();
    const action = new SimulationActionImpl({
      workspace: {} as WorkspaceContract,
      state,
      presentation,
      topology: createSnapshotStore<CompiledSimulationTopology | null>(null),
      bridge,
      createTimelineBridge: () => timelineBridge,
    });

    await action.enableTimeline();
    state.timeline.availableFromTickNumber = 1000;
    state.timeline.availableToTickNumber = 1599;
    state.timeline.cursorTickNumber = 1100;
    state.timeline.windowStartTickNumber = 1000;

    await expect(action.seekTimelineToTick(1020)).resolves.toBe(true);

    expect(state.timeline.cursorTickNumber).toBe(1020);
    expect(state.timeline.windowStartTickNumber).toBe(1000);
    action.disableTimeline();
  });

  it("reloads timeline prediction when playback rolls back outside the retained history range", async () => {
    const { state, presentation } = createLegacySimulationState();
    state.hasStarted = true;
    state.runningState = "start";
    presentation.currentSnapshot = createRuntimeExport(0).snapshot;
    state.currentPlaybackTickNumber = 0;

    const bridge = createSimulationBridge({
      getTickSnapshot: vi.fn(async (tickNumber: number) => ({
        type: "tick-snapshot-result" as const,
        requestId: tickNumber,
        result: {
          status: {
            status: "not-found" as const,
            reason: "cleared" as const,
            requestedTickNumber: tickNumber,
            retainedFromTick: 0,
            latestTickNumber: 0,
            bufferSize: 1,
          },
          currentTick: null,
        },
        status: createRuntimeStatus(0),
      })),
      getTickSnapshotRange: vi.fn(async (fromTickNumber, toTickNumber, generation) => ({
        type: "tick-snapshot-range-result" as const,
        requestId: fromTickNumber,
        result: {
          generation,
          fromTickNumber,
          toTickNumber,
          status: {
            status: "not-found" as const,
            reason: "cleared" as const,
            requestedTickNumber: fromTickNumber,
            retainedFromTick: 0,
            latestTickNumber: 0,
            bufferSize: 1,
          },
          snapshots: [],
        },
        status: createRuntimeStatus(0),
      })),
    });
    const timelineBridge = createTimelineBridge();
    const action = new SimulationActionImpl({
      workspace: {} as WorkspaceContract,
      state,
      presentation,
      topology: createSnapshotStore<CompiledSimulationTopology | null>(null),
      bridge,
      createTimelineBridge: () => timelineBridge,
    });

    await action.enableTimeline();
    state.timeline.availableFromTickNumber = 500;
    state.timeline.availableToTickNumber = 1099;
    state.timeline.windowStartTickNumber = 500;
    await action.advancePlaybackByDeltaMs(305_000);
    await flushMicrotasks(20);

    expect(state.timeline.cursorTickNumber).toBe(0);
    expect(timelineBridge.loadTimeline).toHaveBeenCalledTimes(2);
    action.disableTimeline();
  });

  it("jumps forward to the first retained aligned checkpoint when the previous boundary was cleared", async () => {
    const { state, presentation } = createLegacySimulationState();
    state.hasStarted = true;
    state.runningState = "start";
    presentation.currentSnapshot = createRuntimeExport(449).snapshot;
    state.currentPlaybackTickNumber = 450;

    const bridge = createSimulationBridge({
      exportRuntimeState: vi.fn(async (tickNumber?: number) => {
        const exportTickNumber = tickNumber ?? 0;
        if (exportTickNumber === 451) {
          return {
            type: "runtime-state-exported" as const,
            requestId: exportTickNumber,
            runtimeExport: createRuntimeExport(exportTickNumber),
            status: {
              ...createRuntimeStatus(627),
              retainedFromTick: 449,
            },
          };
        }

        return {
          type: "runtime-state-exported" as const,
          requestId: exportTickNumber,
          runtimeExport: null,
          status: {
            ...createRuntimeStatus(627),
            retainedFromTick: 449,
          },
        };
      }),
    });
    const timelineBridge = createTimelineBridge();
    const action = new SimulationActionImpl({
      workspace: {} as WorkspaceContract,
      state,
      presentation,
      topology: createSnapshotStore<CompiledSimulationTopology | null>(null),
      bridge,
      createTimelineBridge: () => timelineBridge,
    });

    await action.enableTimeline();
    action.disableTimeline();

    expect(bridge.exportRuntimeState).toHaveBeenCalledWith(441);
    expect(bridge.exportRuntimeState).toHaveBeenCalledWith(451);
    expect(timelineBridge.loadTimeline).toHaveBeenCalledWith(expect.objectContaining({
      startTimelineTickNumber: 45,
      runtimeExport: expect.objectContaining({
        runtimeState: expect.objectContaining({ tickNumber: 451 }),
      }),
    }));
  });

  it("applies the in-flight presentation frame and coalesces pending seeks to the latest tick", async () => {
    const firstFrameRange = createDeferred<Awaited<ReturnType<TimelineWorkerBridge["getTimelinePresentationFrameRange"]>>>();
    const { state, presentation } = createLegacySimulationState();
    state.hasStarted = true;
    state.runningState = "pause";
    presentation.currentSnapshot = createRuntimeExport(0).snapshot;

    const bridge = createSimulationBridge();
    const timelineBridge = createTimelineBridge({
      getTimelinePresentationFrameRange: vi.fn(() => firstFrameRange.promise),
    });
    const action = new SimulationActionImpl({
      workspace: {} as WorkspaceContract,
      state,
      presentation,
      topology: createSnapshotStore<CompiledSimulationTopology | null>(null),
      bridge,
      createTimelineBridge: () => timelineBridge,
    });

    await action.enableTimeline();

    const firstSeek = action.seekTimelineToTick(1);
    const secondSeek = action.seekTimelineToTick(2);
    const thirdSeek = action.seekTimelineToTick(3);
    await expect(secondSeek).resolves.toBe(false);

    firstFrameRange.resolve({
      type: "timeline-presentation-frame-range-result",
      requestId: 1,
      fromTimelineTickNumber: 0,
      toTimelineTickNumber: 2,
      frames: [1, 3].map((timelineTickNumber) => ({
        timelineTickNumber,
        snapshot: createRuntimeExport(resolveStandardTickNumberForTimelineTick(timelineTickNumber)).snapshot,
      })),
      status: createTimelineStatus(0, 3),
    });

    await expect(firstSeek).resolves.toBe(true);
    await expect(thirdSeek).resolves.toBe(true);

    expect(timelineBridge.getTimelinePresentationFrameRange).toHaveBeenCalledTimes(1);
    expect(timelineBridge.getTimelinePresentationFrameRange).toHaveBeenCalledWith(1, 2);
    expect(bridge.importRuntimeState).not.toHaveBeenCalled();
    expect(state.currentPlaybackTickNumber).toBe(31);
    expect(state.timeline.cursorTickNumber).toBe(3);

    action.resume();
    await vi.waitFor(() => {
      expect(bridge.importRuntimeState).toHaveBeenCalledTimes(1);
      expect(state.runningState).toBe("start");
    });

    expect(bridge.importRuntimeState).toHaveBeenLastCalledWith(expect.objectContaining({
      runtimeState: expect.objectContaining({ tickNumber: 31 }),
    }));
    action.disableTimeline();
  });

  it("restores the compiled document metadata when seeking to a timeline checkpoint", async () => {
    const documentBefore = createWorldDocument();
    const documentAfter = {
      ...documentBefore,
      documentKey: "document:after-timeline-edit",
    };
    const runtimeExportBefore = createRuntimeExport(
      1,
      createSimulationDocumentHash(documentBefore),
    );
    const { state, presentation } = createLegacySimulationState();
    state.hasStarted = true;
    state.runningState = "pause";
    presentation.currentSnapshot = runtimeExportBefore.snapshot;

    const bridge = createSimulationBridge({
      exportRuntimeState: vi.fn(async (tickNumber?: number) => ({
        type: "runtime-state-exported" as const,
        requestId: tickNumber ?? 0,
        runtimeExport: runtimeExportBefore,
        status: createRuntimeStatus(tickNumber ?? 0),
      })),
    });
    const timelineBridge = createTimelineBridge({
      getTimelinePresentationFrameRange: vi.fn(async (fromTimelineTickNumber, toTimelineTickNumber) => ({
        type: "timeline-presentation-frame-range-result" as const,
        requestId: fromTimelineTickNumber,
        fromTimelineTickNumber,
        toTimelineTickNumber,
        frames: [{
          timelineTickNumber: 0,
          snapshot: runtimeExportBefore.snapshot,
        }],
        status: createTimelineStatus(0, toTimelineTickNumber),
      })),
      getTimelineCheckpoint: vi.fn(async (timelineTickNumber: number) => ({
        type: "timeline-checkpoint-result" as const,
        requestId: timelineTickNumber,
        timelineTickNumber,
        runtimeExport: runtimeExportBefore,
        status: createTimelineStatus(0, timelineTickNumber),
      })),
    });
    const action = new SimulationActionImpl({
      workspace: {} as WorkspaceContract,
      state,
      presentation,
      topology: createSnapshotStore<CompiledSimulationTopology | null>(null),
      bridge,
      createTimelineBridge: () => timelineBridge,
    });
    const internals = action as unknown as {
      compiledSource: { document: WorldDocument | null; activitySignature: string | null };
    };
    internals.compiledSource.document = documentBefore;
    internals.compiledSource.activitySignature = "[]";

    await action.enableTimeline();
    internals.compiledSource.document = documentAfter;
    internals.compiledSource.activitySignature = "[\"after\"]";

    await expect(action.seekTimelineToTick(0)).resolves.toBe(true);

    expect(internals.compiledSource.document?.documentKey).toBe(documentBefore.documentKey);
    expect(internals.compiledSource.activitySignature).toBe("[]");
    action.disableTimeline();
  });

  it("syncs perf and detailed debug-data modes independently and keeps tick requests free of debug flags", async () => {
    const { state, presentation } = createLegacySimulationState();
    const bridge = createSimulationBridge();
    const action = new SimulationActionImpl({
      workspace: {} as WorkspaceContract,
      state,
      presentation,
      topology: createSnapshotStore<CompiledSimulationTopology | null>(null),
      bridge,
      getPerfEnabled: () => false,
    });
    const internals = action as unknown as {
      lastWorkerDebugEnabled: boolean | null;
      lastWorkerDebugDataEnabled: boolean | null;
    };
    internals.lastWorkerDebugEnabled = false;
    internals.lastWorkerDebugDataEnabled = false;

    await action.syncToTick(0);
    await action.syncToTick(1);
    expect(bridge.setDebugEnabled).not.toHaveBeenCalled();

    action.setDebugEnabled(true);
    action.setDebugEnabled(true);
    await action.syncToTick(2);
    expect(bridge.setDebugEnabled).toHaveBeenCalledTimes(1);
    expect(bridge.setDebugEnabled).toHaveBeenLastCalledWith(true);

    action.setDebugEnabled(false);
    await action.syncToTick(3);
    expect(bridge.setDebugEnabled).toHaveBeenCalledTimes(2);
    expect(bridge.setDebugEnabled).toHaveBeenLastCalledWith(false);

    action.setDebugDataEnabled(true);
    action.setDebugDataEnabled(true);
    expect(bridge.setDebugDataEnabled).toHaveBeenCalledTimes(1);
    expect(bridge.setDebugDataEnabled).toHaveBeenLastCalledWith(true);

    action.setDebugDataEnabled(false);
    expect(bridge.setDebugDataEnabled).toHaveBeenCalledTimes(2);
    expect(bridge.setDebugDataEnabled).toHaveBeenLastCalledWith(false);
    expect(vi.mocked(bridge.getTickSnapshot).mock.calls.every((call) => call.length === 3)).toBe(true);
  });
});

function createSimulationBridge(
  overrides: Partial<SimulationWorkerBridge> = {},
): SimulationWorkerBridge {
  return {
    loadTopology: vi.fn(async () => ({
      type: "topology-loaded" as const,
      requestId: 1,
      result: { status: "started" as const, topologyId: "topology:timeline-test", diagnostics: [] },
      status: createRuntimeStatus(0),
    })),
    getTickSnapshot: vi.fn(async (tickNumber: number) => ({
      type: "tick-snapshot-result" as const,
      requestId: tickNumber,
      result: {
        status: {
          status: "ready" as const,
          retainedFromTick: tickNumber,
          latestTickNumber: tickNumber,
          bufferSize: 1,
        },
        currentTick: createRuntimeExport(tickNumber).snapshot,
      },
      status: createRuntimeStatus(tickNumber),
    })),
    getTickSnapshotRange: vi.fn(async (fromTickNumber, toTickNumber, generation) => ({
      type: "tick-snapshot-range-result" as const,
      requestId: fromTickNumber,
      result: {
        generation,
        fromTickNumber,
        toTickNumber,
        status: {
          status: "ready" as const,
          retainedFromTick: fromTickNumber,
          latestTickNumber: toTickNumber,
          bufferSize: toTickNumber - fromTickNumber + 1,
        },
        snapshots: Array.from(
          { length: toTickNumber - fromTickNumber + 1 },
          (_, index) => createRuntimeExport(fromTickNumber + index).snapshot,
        ),
      },
      status: createRuntimeStatus(toTickNumber),
    })),
    acknowledgePresentedTick: vi.fn(async (tickNumber, generation) => ({
      type: "presented-tick-acknowledged" as const,
      requestId: tickNumber,
      generation,
      acknowledgedTickNumber: tickNumber,
      status: createRuntimeStatus(tickNumber),
    })),
    setSimulationSpeed: vi.fn(async () => ({
      type: "simulation-speed-set" as const,
      requestId: 1,
      status: createRuntimeStatus(0),
    })),
    setDebugEnabled: vi.fn(async () => ({
      type: "debug-enabled-set" as const,
      requestId: 1,
      status: createRuntimeStatus(0),
    })),
    setDebugDataEnabled: vi.fn(async () => ({
      type: "debug-data-enabled-set" as const,
      requestId: 1,
      status: createRuntimeStatus(0),
    })),
    setPowerMode: vi.fn(async () => ({
      type: "power-mode-set" as const,
      requestId: 1,
      status: createRuntimeStatus(0),
    })),
    setPowerConsumptionOverride: vi.fn(async () => ({
      type: "power-consumption-override-set" as const,
      requestId: 1,
      status: createRuntimeStatus(0),
    })),
    patchRuntimeSlot: vi.fn(async () => ({
      type: "runtime-slot-patched" as const,
      requestId: 1,
      status: createRuntimeStatus(0),
    })),
    updateWarehouse: vi.fn(async (_change, tickNumber) => ({
      type: "warehouse-updated" as const,
      requestId: tickNumber,
      currentTick: createRuntimeExport(tickNumber).snapshot,
      status: createRuntimeStatus(tickNumber),
    })),
    resetAdmissionCounter: vi.fn(async () => ({
      type: "admission-counter-reset" as const,
      requestId: 1,
      status: createRuntimeStatus(0),
    })),
    getPerfReport: vi.fn(async () => ({
      type: "perf-report" as const,
      requestId: 1,
      report: null,
      status: createRuntimeStatus(0),
    })),
    exportRuntimeState: vi.fn(async (tickNumber?: number) => {
      const exportTickNumber = tickNumber ?? 0;
      return {
        type: "runtime-state-exported" as const,
        requestId: exportTickNumber,
        runtimeExport: createRuntimeExport(exportTickNumber),
        status: createRuntimeStatus(exportTickNumber),
      };
    }),
    importRuntimeState: vi.fn(async (runtimeExport: SimulationRuntimeExport) =>
      createImportResponse(runtimeExport)),
    dispose: vi.fn(),
    ...overrides,
  };
}

function createTimelineBridge(
  overrides: Partial<TimelineWorkerBridge> = {},
): TimelineWorkerBridge {
  return {
    loadTimeline: vi.fn(async (options) => ({
      type: "timeline-loaded" as const,
      requestId: 1,
      status: createTimelineStatus(
        options.startTimelineTickNumber,
        options.startTimelineTickNumber,
      ),
    })),
    getTimelineStatus: vi.fn(async () => ({
      type: "timeline-status" as const,
      requestId: 1,
      status: createTimelineStatus(0, 0),
    })),
    retargetTimeline: vi.fn(async (options) => ({
      type: "timeline-retargeted" as const,
      requestId: 1,
      status: createTimelineStatus(
        options.retainedFromTimelineTickNumber,
        options.targetTimelineTickNumber,
      ),
    })),
    getTimelinePresentationFrame: vi.fn(async (timelineTickNumber: number) => ({
      type: "timeline-presentation-frame-result" as const,
      requestId: timelineTickNumber,
      timelineTickNumber,
      snapshot: createRuntimeExport(resolveStandardTickNumberForTimelineTick(timelineTickNumber)).snapshot,
      status: createTimelineStatus(0, timelineTickNumber),
    })),
    getTimelinePresentationFrameRange: vi.fn(async (fromTimelineTickNumber, toTimelineTickNumber) => ({
      type: "timeline-presentation-frame-range-result" as const,
      requestId: fromTimelineTickNumber,
      fromTimelineTickNumber,
      toTimelineTickNumber,
      frames: Array.from(
        { length: toTimelineTickNumber - fromTimelineTickNumber + 1 },
        (_, index) => {
          const timelineTickNumber = fromTimelineTickNumber + index;
          return {
            timelineTickNumber,
            snapshot: createRuntimeExport(resolveStandardTickNumberForTimelineTick(timelineTickNumber)).snapshot,
          };
        },
      ),
      status: createTimelineStatus(0, toTimelineTickNumber),
    })),
    getTimelineCheckpoint: vi.fn(async (timelineTickNumber: number) => ({
      type: "timeline-checkpoint-result" as const,
      requestId: timelineTickNumber,
      timelineTickNumber,
      runtimeExport: createRuntimeExport(resolveStandardTickNumberForTimelineTick(timelineTickNumber)),
      status: createTimelineStatus(0, timelineTickNumber),
    })),
    stopTimeline: vi.fn(async () => ({
      type: "timeline-stopped" as const,
      requestId: 1,
      status: createTimelineStatus(null, null),
    })),
    dispose: vi.fn(),
    ...overrides,
  };
}

function createImportResponse(runtimeExport: SimulationRuntimeExport): Awaited<ReturnType<SimulationWorkerBridge["importRuntimeState"]>> {
  const tickNumber = runtimeExport.runtimeState.tickNumber;
  return {
    type: "runtime-state-imported" as const,
    requestId: tickNumber,
    result: {
      status: {
        status: "ready" as const,
        retainedFromTick: tickNumber,
        latestTickNumber: tickNumber,
        bufferSize: 1,
      },
      currentTick: runtimeExport.snapshot,
    },
    status: createRuntimeStatus(tickNumber),
  };
}

function createRuntimeStatus(tickNumber: number): SimulationRuntimeStatus {
  return {
    mode: "running",
    topologyId: "topology:timeline-test",
    documentHash: "hash:timeline-test",
    retainedFromTick: tickNumber,
    latestTickNumber: tickNumber,
    bufferSize: 1,
    maxBufferSize: 180,
    dynamicTickRate: 20,
    error: null,
  };
}

function createTimelineStatus(
  fromTickNumber: number | null,
  toTickNumber: number | null,
): Awaited<ReturnType<TimelineWorkerBridge["getTimelineStatus"]>>["status"] {
  return {
    enabled: fromTickNumber !== null && toTickNumber !== null,
    startTimelineTickNumber: fromTickNumber,
    availableFromTimelineTickNumber: fromTickNumber,
    availableToTimelineTickNumber: toTickNumber,
    capacityTimelineTicks: 600,
    stepStandardTicks: 10,
    dynamicTickRate: 2,
  };
}

function resolveStandardTickNumberForTimelineTick(timelineTickNumber: number): number {
  return 1 + timelineTickNumber * 10;
}

function createRuntimeExport(
  tickNumber: number,
  documentHash = "hash:timeline-test",
): SimulationRuntimeExport {
  const topology = createEmptyTopology(documentHash);
  const runtimeState = createSimulationMutableRuntimeState(topology);
  runtimeState.tickNumber = tickNumber;
  runtimeState.lastAdvancedTickNumber = tickNumber;
  const snapshot = createTickSnapshot(topology, runtimeState, false, 0);
  return {
    topology,
    runtimeState,
    snapshot,
    powerMode: "real",
    powerConsumptionOverride: undefined,
  };
}

function createEmptyTopology(documentHash = "hash:timeline-test"): CompiledSimulationTopology {
  return {
    schemaVersion: 6,
    simulationMode: "single-base",
    topologyId: "topology:timeline-test",
    documentKey: "document:timeline-test",
    documentHash,
    registryHash: "registry:timeline-test",
    standardTickRate: 20,
    totalPowerDemand: 0,
    activeActivityIds: [],
    devices: {},
    nodes: {},
    slots: {},
    ports: {},
    links: {},
    physicalConnections: {},
    transferEdges: {},
    ordering: {
      deviceOrder: [],
      nodeOrder: [],
      slotOrder: [],
      portOrder: [],
      physicalConnectionOrder: [],
      edgeOrder: [],
    },
    transportComponents: {},
    diagnostics: [],
  };
}

function createDeferred<T>(): {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
} {
  let resolvePromise: ((value: T) => void) | null = null;
  const promise = new Promise<T>((resolve) => {
    resolvePromise = resolve;
  });

  return {
    promise,
    resolve: (value) => {
      resolvePromise?.(value);
    },
  };
}

async function flushMicrotasks(count: number): Promise<void> {
  for (let index = 0; index < count; index += 1) {
    await Promise.resolve();
  }
}
