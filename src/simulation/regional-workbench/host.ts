import { observable, runInAction } from "mobx";
import type { WorldDocument } from "@/domain/document/world-document";
import type { SimulationContract } from "@/domain/simulation";
import { createLogger } from "@/shared/logging/logger";
import { resolveSimulationEngineForBase } from "@/shared/simulation-engine";
import { createSnapshotStore } from "@/shared/snapshot/snapshot-store";
import { createSimulationStateReadWrite, STANDARD_TICK_RATE_PER_SECOND, type CompiledSimulationTopology, type SimulationHostFactory } from "../contracts";
import { createSimulationQueries } from "../projection";
import { createRegionalWorkerClient } from "./worker-client";
import type { RegionalWorkerResponse } from "./worker-runtime";

const DEFAULT_REGIONAL_SPEED = 4;
const REGIONAL_SPEED_OPTIONS: readonly number[] = Object.freeze([DEFAULT_REGIONAL_SPEED, 16, 64, 128]);
const logger = createLogger("regional-simulation-host");

export const createRegionalSimulationHost: SimulationHostFactory = (workspace, _options, runBlueprint) => {
  const internalState = createSimulationStateReadWrite();
  runInAction(() => { internalState.simulationSpeed = DEFAULT_REGIONAL_SPEED; });
  const regional = observable.box<SimulationContract["state"]["regional"]>(undefined, { deep: false });
  const documentStore = workspace.editor?.document;
  let disposed = false;
  let runtime: {
    readonly client: ReturnType<typeof createRegionalWorkerClient>;
    readonly source: WorldDocument;
    pendingAdvance: boolean;
    accumulatedTicks: number;
  } | null = null;

  const stop = (): void => {
    const previous = runtime;
    runtime = null;
    previous?.client.dispose();
    runInAction(() => {
      internalState.runningState = "stop";
      regional.set(undefined);
    });
  };

  function publish(response: RegionalWorkerResponse): void {
    regional.set({ buildingCount: response.buildingCount, tickNumber: response.tickNumber });
  }

  const unsubscribe = documentStore?.subscribe((document) => {
    const source = runtime?.source;
    if (
      source !== undefined
      && (document.documentKey !== source.documentKey || document.entities !== source.entities)
    ) {
      stop();
    }
  });

  const setSimulationSpeed: SimulationContract["actions"]["setSimulationSpeed"] = (value) => {
    if (!REGIONAL_SPEED_OPTIONS.includes(value)) {
      throw new Error(`Unsupported regional simulation speed: ${value}.`);
    }
    runInAction(() => { internalState.simulationSpeed = value; });
  };
  const actions: SimulationContract["actions"] = {
    runBlueprint,
    async start() {
      if (disposed) throw new Error("Regional simulation host is disposed.");
      if (runtime !== null) return;
      const source = documentStore?.getSnapshot();
      if (source === undefined || resolveSimulationEngineForBase(workspace.registry.baseDefinitions, source.baseId) !== "regional") {
        throw new Error("The current base has no regional simulation engine.");
      }
      const definitionIds = Object.values(source.entities).map((entity) => entity.definitionId);
      const session = { client: createRegionalWorkerClient(workspace.registry), source, pendingAdvance: false, accumulatedTicks: 0 };
      runtime = session;
      runInAction(() => { internalState.runningState = "starting"; });
      try {
        const response = await session.client.request({ type: "regional-initialize", baseId: source.baseId, definitionIds });
        if (runtime !== session) return;
        runInAction(() => {
          publish(response);
          internalState.runningState = "start";
        });
      } catch (error) {
        if (runtime !== session) return;
        stop();
        throw error;
      }
    },
    pause: () => runInAction(() => {
      if (internalState.runningState === "start") internalState.runningState = "pause";
    }),
    resume: () => runInAction(() => {
      if (internalState.runningState === "pause") internalState.runningState = "start";
    }),
    stop,
    setSimulationSpeed,
    async advancePlaybackByDeltaMs(deltaMs) {
      const session = runtime;
      if (session === null || internalState.runningState !== "start" || !Number.isFinite(deltaMs) || deltaMs <= 0) return;
      const elapsedTicks = session.accumulatedTicks
        + (deltaMs / 1000) * STANDARD_TICK_RATE_PER_SECOND * internalState.simulationSpeed;
      if (elapsedTicks > Number.MAX_SAFE_INTEGER) return;
      session.accumulatedTicks = elapsedTicks;
      if (session.pendingAdvance) return;
      const steps = Math.floor(elapsedTicks) - (regional.get()?.tickNumber ?? 0);
      if (steps <= 0) return;

      session.pendingAdvance = true;
      try {
        const response = await session.client.request({ type: "regional-advance", steps });
        if (runtime === session) runInAction(() => publish(response));
      } catch (error) {
        if (runtime !== session) return;
        logger.warn("Regional simulation worker stopped.", { error });
        stop();
      } finally {
        session.pendingAdvance = false;
      }
    },
    setWarehouseItemStock: async () => {},
    patchRuntimeSlot: async () => {},
    resetAdmissionCounter: async () => {},
    enableTimeline: async () => {},
    disableTimeline: () => {},
    seekTimelineToTick: async () => false,
  };

  return {
    workspace,
    engineKind: "regional",
    speedOptions: REGIONAL_SPEED_OPTIONS,
    topology: createSnapshotStore<CompiledSimulationTopology | null>(null),
    internalState,
    state: {
      get runningState() { return internalState.runningState; },
      get simulationMode() { return internalState.simulationMode; },
      get simulationSpeed() { return internalState.simulationSpeed; },
      get timeline() { return internalState.timeline; },
      get regional() { return regional.get(); },
    },
    actions,
    queries: createSimulationQueries({
      state: internalState,
      registryQueries: workspace.registry.queries,
      getTopology: () => null,
      getOperatingStatusTopology: () => null,
      getPresentation: () => null,
      getTotalPowerDemand: () => null,
      getWarehouseStats: () => null,
      getPerformanceDiagnostics: () => ({
        tickPerSecond: 0,
        targetTickPerSecond: internalState.simulationSpeed * STANDARD_TICK_RATE_PER_SECOND,
        playbackBufferedFrameCount: 0,
        runtimeRetainedStateCount: runtime === null ? 0 : 1,
        timelineRetainedFrameCount: 0,
        timelineGeneratedFramePerSecond: 0,
      }),
      getDebugDataEnabled: () => false,
    }),
    internalActions: {
      refreshFromCurrentDocument: async () => ({ status: "failed", topologyId: null, diagnostics: [] }),
      syncToTick: async (tick) => ({
        status: "not-found", reason: "missing-topology", requestedTickNumber: tick,
        retainedFromTick: null, latestTickNumber: null, bufferSize: 0,
      }),
      setDebugEnabled: () => {},
      setDebugDataEnabled: () => {},
      setSimulationSpeed,
      reset: stop,
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      unsubscribe?.();
      stop();
    },
  };
};
