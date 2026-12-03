import type { WorldEntity } from "@/domain/document/world-document";
import type { SimulationEngineKind } from "@/domain/simulation";
import { createSimulationStateReadWrite } from "@/simulation/contracts";
import type { MapSimulationHostFactory } from "@/simulation/simulation-host";

export const testEngineKind = "test-engine" as SimulationEngineKind;
export const testDeviceDefinitionId = "test-batch-producer";
export const testRecipe = { id: "test-batch-recipe", itemId: "test-batch-output", cycleTicks: 2, yield: 3 };
const tickRate = 4;

export function createBatchEngineFactory(waitForSeek: (tick: number) => Promise<void>): MapSimulationHostFactory {
  return (workspace, _options, runBlueprint) => {
    const state = createSimulationStateReadWrite();
    let elapsedMs = 0;
    let tick: number | null = null;
    let devices: Readonly<Record<string, WorldEntity>> = {};
    const stop = () => {
      state.runningState = "stop";
      tick = null;
    };
    return {
      engineKind: testEngineKind,
      state,
      actions: {
        runBlueprint,
        async start() {
          devices = workspace.editor!.document.getSnapshot().entities;
          elapsedMs = 0;
          tick = 0;
          state.runningState = "start";
        },
        pause: () => { state.runningState = "pause"; },
        resume: () => { state.runningState = "start"; },
        stop,
        setSimulationSpeed: (speed) => { state.simulationSpeed = speed; },
        async advancePlaybackByDeltaMs(deltaMs) {
          if (state.runningState !== "start") return;
          elapsedMs += deltaMs * state.simulationSpeed;
          tick = Math.floor(elapsedMs * tickRate / 1000);
        },
        async setWarehouseItemStock() {},
        async patchRuntimeSlot() {},
        async resetAdmissionCounter() {},
        async enableTimeline() {},
        disableTimeline() {},
        async seekTimelineToTick(target) {
          // 模拟已发出的请求仍返回旧会话的帧，供路由层验证迟到结果的隔离。
          await waitForSeek(target);
          tick = target;
          elapsedMs = target * 1000 / tickRate;
          return true;
        },
      },
      queries: {
        getCurrentTickItemTransfers: () => [],
        getStatusRuntimeJson: () => JSON.stringify({ tick }),
        getDocumentRuntimeStatus: () => tick === null ? null : ({
          tickNumber: tick, standardTickRate: tickRate, tickRate, totalPowerDemand: null,
          currentPowerGeneration: null, isPowerOutage: false, baseBatteryJoules: 0, baseBatteryCapacity: 0,
        }),
        getPerformanceDiagnostics: () => ({
          tickPerSecond: tickRate,
          targetTickPerSecond: tickRate * state.simulationSpeed,
          playbackBufferedFrameCount: 0,
          runtimeRetainedStateCount: 0,
          timelineRetainedFrameCount: 0,
          timelineGeneratedFramePerSecond: 0,
        }),
        getDeviceRuntimeStatus: (id) => {
          const device = devices[id];
          if (tick === null || device?.definitionId !== testDeviceDefinitionId || device.config.recipeId !== testRecipe.id) {
            return null;
          }
          return {
            powerStatus: "no-power-needed",
            channelRecipes: { batch: {
              channelId: "batch", recipeId: testRecipe.id,
              progressSeconds: (tick % testRecipe.cycleTicks) / tickRate,
              desiredSeconds: testRecipe.cycleTicks / tickRate,
              isProgressing: state.runningState === "start", state: "running",
            } },
            slotItems: [{
              storageGroupId: "batch", slotId: "output", viewRole: "output-view", itemType: testRecipe.itemId,
              count: Math.floor(tick / testRecipe.cycleTicks) * testRecipe.yield, reserved: 0, ignoreStock: false,
            }],
          };
        },
        getDeviceOperatingStatus: () => null,
        getPipeFluidItemId: () => null,
        isPipeDeviceSlotOccupied: () => false,
        getActiveEnvironmentRanges: () => [],
        getPeriodicRegionRuntime: () => null,
        getRegionalRebuildingDepotInventory: () => null,
        getDeviceActiveGasItemIds: () => null,
        getWarehouseStats: () => null,
      },
      dispose: stop,
    };
  };
}
