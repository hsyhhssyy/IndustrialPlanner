import { observable, runInAction } from "mobx";
import type { SimulationContract, SimulationEngineKind } from "@/domain/simulation";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import { assertDataMigrationIdle } from "@/shared/data-migration";
import { isDraftBase, resolveSimulationEngineForBase } from "@/shared/simulation-engine";
import { BlueprintExecutionClient } from "./blueprint";
import { BLUEPRINT_RUNNERS } from "./blueprint-runners";
import {
  createSimulationStateReadWrite,
  type CreateSimulationHostOptions,
  type MapSimulationHost,
  type MapSimulationSession,
  type SimulationHost,
  type SimulationHostFactory,
  type SimulationStartResult,
  type SimulationTickPullStatus,
} from "./contracts";
import { createFactorioDenseSimulationHost } from "./factorio-dense/host";
import { createRegionalSimulationHost } from "./regional-workbench";

export type { SimulationEngineKind } from "@/domain/simulation/types/simulation-types";
export type {
  CreateSimulationHostOptions,
  MapSimulationHost,
  MapSimulationHostFactory,
  MapSimulationSession,
  SimulationHost,
  SimulationHostWorkerMode,
} from "./contracts";

const SIMULATION_ENGINE_REGISTRY = {
  "factorio-dense": createFactorioDenseSimulationHost,
  regional: createRegionalSimulationHost,
} satisfies Record<SimulationEngineKind, SimulationHostFactory>;

/** 所有公开可选的仿真引擎；测试矩阵与运行时入口共用这一份注册表。 */
// AI-CORRECTION 2026-12-12: 现有测试矩阵复用流水线独立执行器，区域实验通过工作台普通 Worker 验证。
export const SUPPORTED_SIMULATION_ENGINE_KINDS = Object.freeze(
  Object.keys(SIMULATION_ENGINE_REGISTRY) as SimulationEngineKind[],
);

export const SUPPORTED_BLUEPRINT_ENGINE_KINDS = Object.freeze(
  Object.keys(BLUEPRINT_RUNNERS) as SimulationEngineKind[],
);

export function createSimulationHost(
  workspace: WorkspaceContract,
  options: CreateSimulationHostOptions & { readonly engineKind: SimulationEngineKind },
): SimulationHost;
export function createSimulationHost(workspace: WorkspaceContract, options?: CreateSimulationHostOptions): MapSimulationHost;
export function createSimulationHost(
  workspace: WorkspaceContract,
  options: CreateSimulationHostOptions = {},
): MapSimulationHost {
  const { registry } = workspace;
  const blueprints = new BlueprintExecutionClient(
    registry, options.workerMode ?? "auto", BLUEPRINT_RUNNERS, options.blueprintFactorioDenseTickRate,
  );
  const runBlueprint: SimulationContract["actions"]["runBlueprint"] = (request, signal) => blueprints.run(request, signal);
  if (options.engineKind !== undefined) {
    const host = SIMULATION_ENGINE_REGISTRY[options.engineKind](workspace, options, runBlueprint);
    const start = host.actions.start.bind(host.actions);
    const dispose = host.dispose;
    host.actions.start = async () => { assertDataMigrationIdle(); await start(); };
    host.dispose = () => {
      blueprints.dispose();
      dispose();
      if (workspace.simulation === host) workspace.simulation = null;
    };
    workspace.simulation = host;
    return host;
  }

  const active = observable.box<MapSimulationSession | null>(null, { deep: false });
  const stoppedState = createSimulationStateReadWrite();
  const currentState = () => active.get()?.state ?? stoppedState;
  const currentQueries = () => active.get()?.queries;
  const currentInternalActions = () => active.get()?.internalActions;
  let regionIdentity: string | undefined;
  let disposed = false;

  // 等待旧会话中的动作时，切图释放 Worker 导致的拒绝应随旧会话一起丢弃。
  async function perform<T>(operation: (session: MapSimulationSession) => Promise<T>, fallback: T): Promise<T> {
    const session = active.get();
    if (session === null) return fallback;
    try {
      const result = await operation(session);
      return session === active.get() ? result : fallback;
    } catch (error) {
      if (session !== active.get()) return fallback;
      throw error;
    }
  }

  const state: SimulationContract["state"] = {
    get runningState() { return currentState().runningState; },
    get simulationMode() { return currentState().simulationMode; },
    get simulationSpeed() { return currentState().simulationSpeed; },
    get timeline() { return currentState().timeline; },
    get regional() { return currentState().regional; },
  };
  const unavailableStart: SimulationStartResult = { status: "failed", topologyId: null, diagnostics: [] };
  const unsubscribe = (() => {
    try {
      return workspace.editor?.document.subscribe(({ baseId }) => {
        if (disposed) return;
        const base = registry.baseDefinitions.find((candidate) => candidate.id === baseId);
        const regionTag = base?.tag;
        // 无注册条目的基地也必须结束上一地区的会话。
        // 草稿箱拥有独立会话。同地区的正式基地共享地区会话。
        const identity = base === undefined || isDraftBase(base) ? `base:${baseId}` : `region:${regionTag}`;
        if (identity === regionIdentity) return;
        runInAction(() => {
          const previous = active.get();
          regionIdentity = undefined;
          active.set(null);
          previous?.dispose();
          const engineKind = resolveSimulationEngineForBase(registry.baseDefinitions, baseId);
          const createHost = options.resolveMapEngine === undefined
            ? (engineKind === null ? null : SIMULATION_ENGINE_REGISTRY[engineKind])
            : (regionTag === undefined ? null : options.resolveMapEngine(regionTag, baseId));
          active.set(createHost?.(workspace, options, runBlueprint) ?? null);
          regionIdentity = identity;
        });
      });
    } catch (error) {
      blueprints.dispose();
      throw error;
    }
  })();
  const host: MapSimulationHost = {
    workspace,
    get engineKind() { return active.get()?.engineKind ?? null; },
    get speedOptions() { return active.get()?.speedOptions; },
    state,
    actions: {
      runBlueprint,
      start: async () => {
        assertDataMigrationIdle();
        if (active.get() === null) throw new Error("The current map has no simulation engine.");
        await perform((session) => session.actions.start(), undefined);
      },
      pause: () => active.get()?.actions.pause(),
      resume: () => active.get()?.actions.resume(),
      stop: () => active.get()?.actions.stop(),
      setSimulationSpeed: (speed) => {
        const session = active.get();
        if (session === null) return;
        if (session.speedOptions !== undefined && !session.speedOptions.includes(speed)) {
          throw new Error(`Unsupported simulation speed: ${speed}.`);
        }
        session.actions.setSimulationSpeed(speed);
      },
      advancePlaybackByDeltaMs: (delta) => perform((session) => session.actions.advancePlaybackByDeltaMs(delta), undefined),
      setWarehouseItemStock: (item, target) => perform((session) => session.actions.setWarehouseItemStock(item, target), undefined),
      patchRuntimeSlot: (patch) => perform((session) => session.actions.patchRuntimeSlot(patch), undefined),
      resetAdmissionCounter: (reset) => perform((session) => session.actions.resetAdmissionCounter(reset), undefined),
      enableTimeline: () => perform((session) => {
        assertDataMigrationIdle();
        return session.actions.enableTimeline();
      }, undefined),
      disableTimeline: () => active.get()?.actions.disableTimeline(),
      seekTimelineToTick: (tick) => perform((session) => session.actions.seekTimelineToTick(tick), false),
    },
    queries: {
      getCurrentTickItemTransfers: () => currentQueries()?.getCurrentTickItemTransfers() ?? [],
      getStatusRuntimeJson: () => currentQueries()?.getStatusRuntimeJson() ?? "{}",
      getDocumentRuntimeStatus: () => currentQueries()?.getDocumentRuntimeStatus() ?? null,
      getPerformanceDiagnostics: () => currentQueries()?.getPerformanceDiagnostics() ?? {
        tickPerSecond: 0,
        targetTickPerSecond: 0,
        playbackBufferedFrameCount: 0,
        runtimeRetainedStateCount: 0,
        timelineRetainedFrameCount: 0,
        timelineGeneratedFramePerSecond: 0,
      },
      getDeviceOperatingStatus: (id) => currentQueries()?.getDeviceOperatingStatus(id) ?? null,
      getDeviceRuntimeStatus: (id) => currentQueries()?.getDeviceRuntimeStatus(id) ?? null,
      getPipeFluidItemId: (id) => currentQueries()?.getPipeFluidItemId(id) ?? null,
      isPipeDeviceSlotOccupied: (id) => currentQueries()?.isPipeDeviceSlotOccupied(id) ?? false,
      getActiveEnvironmentRanges: () => currentQueries()?.getActiveEnvironmentRanges() ?? [],
      getPeriodicRegionRuntime: (id) => currentQueries()?.getPeriodicRegionRuntime(id) ?? null,
      getRegionalRebuildingDepotInventory: () => currentQueries()?.getRegionalRebuildingDepotInventory() ?? null,
      getDeviceActiveGasItemIds: (id) => currentQueries()?.getDeviceActiveGasItemIds(id) ?? null,
      getWarehouseStats: () => currentQueries()?.getWarehouseStats() ?? null,
    },
    internalActions: {
      refreshFromCurrentDocument: () => perform((session) => session.internalActions?.refreshFromCurrentDocument()
        ?? Promise.resolve(unavailableStart), unavailableStart),
      syncToTick: (tick, playbackTick) => {
        const unavailable: SimulationTickPullStatus = {
          status: "not-found", reason: "missing-topology", requestedTickNumber: tick,
          retainedFromTick: null, latestTickNumber: null, bufferSize: 0,
        };
        return perform((session) => session.internalActions?.syncToTick(tick, playbackTick)
          ?? Promise.resolve(unavailable), unavailable);
      },
      setDebugEnabled: (value) => currentInternalActions()?.setDebugEnabled(value),
      setDebugDataEnabled: (value) => currentInternalActions()?.setDebugDataEnabled(value),
      setSimulationSpeed: (value) => currentInternalActions()?.setSimulationSpeed(value),
      reset: () => currentInternalActions()?.reset(),
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      unsubscribe?.();
      blueprints.dispose();
      runInAction(() => {
        const previous = active.get();
        active.set(null);
        previous?.dispose();
      });
      if (workspace.simulation === host) workspace.simulation = null;
    },
  };
  workspace.simulation = host;
  return host;
}
