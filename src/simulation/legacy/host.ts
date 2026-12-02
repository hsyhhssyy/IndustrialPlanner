import { isDataMigrationFrozen } from "@/shared/data-migration";
import { createSnapshotSelector, shallowSnapshotEqual } from "@/shared/snapshot/snapshot-selector";
import { selectDocumentSimulation } from "@/shared/snapshot/world-document-selection";
import { createLegacySimulationState } from "./state";
import { createSimulationQueries } from "@/simulation/projection";
import { registerSimulationSnapshotReader } from "../testkit";
import { createSimulationWorkerBridge } from "./worker-bridge";
import { createTimelineWorkerBridge } from "./timeline-bridge";
import type { SimulationHost, CreateSimulationHostOptions } from "@/simulation/contracts";
import { comparer, reaction } from "mobx";
import type { SimulationContract } from "@/domain/simulation/simulation-contract";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";

import {
  createSnapshotStore,
  type SnapshotStoreReadWrite,
} from "@/shared/snapshot/snapshot-store";

import { SimulationActionImpl } from "./controller";
import { type SimulationInternalAction } from "../contracts";

import type { CompiledSimulationTopology } from "../contracts";

import { LegacySnapshotPresentationProjection } from "./snapshot-projection";

export function createLegacySimulationHost(
  workspace: WorkspaceContract,
  options: CreateSimulationHostOptions = {},
): SimulationHost {
  const bridge = createSimulationWorkerBridge(options.workerMode ?? "auto", workspace.registry);
  const disposers: Array<() => void> = [];
  const topologyStore: SnapshotStoreReadWrite<CompiledSimulationTopology | null> = createSnapshotStore<CompiledSimulationTopology | null>(null);
  const { state: internalState, presentation: legacyPresentation } = createLegacySimulationState();
  const presentation = new LegacySnapshotPresentationProjection(
    () => legacyPresentation.currentSnapshot,
  );
  const actionImpl = new SimulationActionImpl({
    workspace,
    state: internalState,
    presentation: legacyPresentation,
    topology: topologyStore,
    bridge,
    createTimelineBridge: () => createTimelineWorkerBridge(options.workerMode ?? "auto", workspace.registry),
    getPerfEnabled: options.getPerfEnabled,
    getDebugDataEnabled: options.getDebugDataEnabled,
    getActiveActivityIds: options.getActiveActivityIds,
    prepareSimulationDocument: options.prepareSimulationDocument,
    getRegionalResourceSettings: options.getRegionalResourceSettings,
// AI-REMOVED 2026-09-25:
// Reason: 跨基地关系已迁入出口世界文档，移除 App 关系权威的装配和接口。
// Trigger: REQ-038 及用户授权修改 main。
// Evidence: Editor 文档集合与 listDocumentRegionalDarkPipeLinks 已统一提供当前关系。
// Replacement: src/simulation/legacy/regional.ts 从最新文档派生关系。
// Risk: Legacy 单基地和区域启动保护需回归。
// Human Review: Required
// Original code:
//     getRegionalDarkPipeLinks: options.getRegionalDarkPipeLinks,
    regionalWorkerMode: options.workerMode ?? "auto",
  });
  const actions: SimulationContract["actions"] = actionImpl;
  const internalActions: SimulationInternalAction = actionImpl;
  let currentTickDebugRefreshInFlight = false;

  if (options.getPerfEnabled !== undefined) {
    disposers.push(reaction(
      options.getPerfEnabled,
      (debugEnabled) => internalActions.setDebugEnabled(debugEnabled),
    ));
  }

  if (options.getDebugDataEnabled !== undefined) {
    disposers.push(reaction(
      options.getDebugDataEnabled,
      (debugDataEnabled) => internalActions.setDebugDataEnabled(debugDataEnabled),
    ));
  }

  disposers.push(reaction(
    () => Object.entries(workspace.app?.state.settings.warehouseCapacityEnabledByRegion ?? {}),
    () => {
      void actionImpl.syncWarehouseCapacity().catch((error: unknown) => {
        console.error("[SimHost] Failed to synchronize warehouse capacity.", error);
      });
    },
    { equals: comparer.structural },
  ));

  const requestPausedCurrentTickDebugRefresh = (): void => {
    const currentTickNumber = presentation.tickNumber;
    if (
      options.getDebugDataEnabled?.() !== true
      || internalState.runningState !== "pause"
      || internalState.regionalTotalPowerDemand !== null
      || currentTickNumber === null
      || presentation.debugData !== undefined
      || currentTickDebugRefreshInFlight
    ) {
      return;
    }

    currentTickDebugRefreshInFlight = true;
    void internalActions.syncToTick(currentTickNumber)
      .catch((error: unknown) => {
        console.error("[SimHost] Failed to refresh current tick debug data.", error);
      })
      .finally(() => {
        currentTickDebugRefreshInFlight = false;
      });
  };

  // 监听 documentSettings.powerMode 变化，自动同步到 worker。
  // editor.document 在 createSimulationHost 调用时已可用（main.tsx 中先创建 editor 再创建 simulation）。
  const editorDocument = workspace.editor?.document;
  if (editorDocument !== undefined) {
    let previousPowerMode = editorDocument.getSnapshot().documentSettings.powerMode ?? "infinite";
    let previousPowerConsumptionOverride: number | undefined =
      editorDocument.getSnapshot().documentSettings.powerConsumptionOverride;
    const unsubscribe = editorDocument.subscribe((doc) => {
      const currentPowerMode = doc.documentSettings.powerMode ?? "infinite";
      if (currentPowerMode !== previousPowerMode) {
        previousPowerMode = currentPowerMode;
        void bridge.setPowerMode(currentPowerMode).catch(() => undefined);
      }
      const currentOverride = doc.documentSettings.powerConsumptionOverride;
      if (currentOverride !== previousPowerConsumptionOverride) {
        previousPowerConsumptionOverride = currentOverride;
        void bridge.setPowerConsumptionOverride(
          typeof currentOverride === "number" && Number.isFinite(currentOverride) && currentOverride >= 0
            ? currentOverride
            : undefined,
        ).catch(() => undefined);
      }
    });
    disposers.push(unsubscribe);
  }

  const host: SimulationHost = {
    engineKind: "legacy",
    workspace,
    internalState,
    internalActions,
    get state() {
      return internalState;
    },
    topology: topologyStore,
    queries: createSimulationQueries({
      state: internalState,
      registryQueries: workspace.registry.queries,
      getTopology: () => topologyStore.getSnapshot(),
      getOperatingStatusTopology: () => topologyStore.getSnapshot(),
      getPresentation: () => presentation,
      getTotalPowerDemand: (topology) => {
        const override = workspace.editor?.document?.getSnapshot().documentSettings.powerConsumptionOverride;
        return internalState.regionalTotalPowerDemand
          ?? (typeof override === "number" && Number.isFinite(override) && override >= 0 ? override : topology.totalPowerDemand);
      },
      getWarehouseStats: () => presentation.getWarehouseStats(),
      getPerformanceDiagnostics: () => actionImpl.getPerformanceDiagnostics(),
      getDebugDataEnabled: () => options.getDebugDataEnabled?.() === true,
      beforeReadDebugData: requestPausedCurrentTickDebugRefresh,
    }),
    actions,
    dispose: () => {
      while (disposers.length > 0) {
        disposers.pop()?.();
      }
      actionImpl.disposeBlueprintRuns();
      internalActions.reset();
      bridge.dispose();
    },
  };

  disposers.push(registerSimulationSnapshotReader(host, () => legacyPresentation.currentSnapshot));
  workspace.simulation = host;

  const document = workspace.editor?.document;
  if (document !== undefined) {
    disposers.push(createSnapshotSelector(document, selectDocumentSimulation, shallowSnapshotEqual).subscribe(() => {
      if (internalState.hasStarted && !isDataMigrationFrozen()) {
        void internalActions.refreshFromCurrentDocument();
      }
    }));
  }

  return host;
}
