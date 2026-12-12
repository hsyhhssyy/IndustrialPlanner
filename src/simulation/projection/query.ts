import type { SimulationQuery } from "@/domain/simulation/simulation-query";
import type { RegistryQuery } from "@/domain/registry";
import type {
  SimulationDeviceOperatingStatus,
  SimulationDeviceRuntimeChannelRecipeStatus,
  SimulationDeviceRuntimeSlotItemReadModel,
  SimulationDeviceRuntimeStatusReadModel,
  SimulationPeriodicRegionRuntimeReadModel,
  SimulationPerformanceDiagnosticsReadModel,
} from "@/domain/simulation/types/simulation-types";
import { PERIODIC_RANGE_TIME_UNITS_PER_SECOND } from "@/shared/periodic-range-conversion";
// AI-REMOVED 2026-12-10:
// Reason: 滚动分钟计数直接读取实际物品通过时刻。
// Trigger: 准入口支持 10 秒和 60 秒两种配额窗口。
// Evidence: 原计数公式假定六个 10 秒窗口。
// Replacement: 下方 admissionCounters 的 moveTicks 投影。
// Risk: Low
// Human Review: Required
// Original code:
// import { ADMISSION_RATE_WINDOWS_PER_MINUTE } from "@/domain/registry";
import {
  convertSimulationTicksToSeconds,
  type CompiledSimulationTopology,
  type RuntimeDeviceSnapshot,
  type SimulationStateReadWrite,
  type WarehouseStats,
} from "@/simulation/contracts";
import {
  DARK_PIPE_INLET_STORAGE_GROUP_ID,
  DARK_PIPE_OUTLET_STORAGE_GROUP_ID,
  resolveDarkPipeRole,
} from "@/shared/dark-pipe-link";
import type { SimulationPresentationProjection } from "./presentation-projection";
import { buildDeviceGasCoverage } from "./gas-coverage";

/** 引擎提供当前投影及会话汇总；Query 只负责构建公开读模型。 */
export interface SimulationQueryContext {
  readonly state: SimulationStateReadWrite;
  readonly registryQueries: RegistryQuery;
  getTopology(): CompiledSimulationTopology | null;
  getOperatingStatusTopology(): CompiledSimulationTopology | null;
  getOperatingExecutionIds?(): ReadonlyMap<string, string> | undefined;
  getPresentation(): SimulationPresentationProjection | null;
  getTotalPowerDemand(topology: CompiledSimulationTopology, presentation: SimulationPresentationProjection): number | null;
  getWarehouseStats(): WarehouseStats | null;
  getPerformanceDiagnostics(): SimulationPerformanceDiagnosticsReadModel;
  getDebugDataEnabled(): boolean;
  beforeReadDebugData?(): void;
}

interface RuntimeSlotLayoutEntry {
  readonly compiledSlotId: string;
  readonly groupIndex: number;
  readonly storageGroupId: string;
  readonly slotId: string;
  readonly viewRole: SimulationDeviceRuntimeSlotItemReadModel["viewRole"];
}

export function createSimulationQueries(context: SimulationQueryContext): SimulationQuery {
  // 帧级缓存：topology 在同一帧内引用不变，shareCapSlotIds 只需计算一次。
  // BeltCargoDecoration 等 decoration 每帧对多个 entity 调用此方法时命中缓存。
  let cachedTopology: CompiledSimulationTopology | null = null;
  let cachedShareCapSlotIds: Set<string> | null = null;
  const cachedRuntimeSlotLayouts = new Map<string, readonly RuntimeSlotLayoutEntry[]>();
  const cachedRuntimeDeviceIds = new Map<string, string | null>();
  let cachedOperatingTopology: CompiledSimulationTopology | null = null;
  let cachedOperatingExecutionIds: ReadonlyMap<string, string> | undefined;
  let cachedOperatingPresentation: SimulationPresentationProjection | null = null;
  let cachedOperatingTickNumber: number | null = null;
  let cachedOperatingRunningState: SimulationStateReadWrite["runningState"] | null = null;
  let cachedOperatingPowerOutage = false;
  let cachedDarkPipeStatusSourceByDeviceId = new Map<string, string>();
  const cachedOperatingStatuses = new Map<string, {
    readonly snapshot: RuntimeDeviceSnapshot;
    readonly status: SimulationDeviceOperatingStatus;
  }>();
  return {
    getCurrentTickItemTransfers: () => {
      const topology = context.getTopology();
      const presentation = context.getPresentation();
      if (topology === null || presentation === null) return [];
      return presentation.getTransfers().flatMap((transfer) => {
        const edge = topology.transferEdges[transfer.edgeId];
        const source = edge === undefined ? undefined : topology.ports[edge.sourcePortId];
        const target = edge === undefined ? undefined : topology.ports[edge.targetPortId];
        if (!source || !target || source.isPipe || target.isPipe || transfer.amount <= 0) return [];
        const sourceDeviceId = topology.devices[source.deviceId]?.sourceEntityId;
        const targetDeviceId = topology.devices[target.deviceId]?.sourceEntityId;
        if (!sourceDeviceId || !targetDeviceId) return [];
        return [{ sourceDeviceId, targetDeviceId,
          itemId: transfer.itemType, amount: transfer.amount }];
      });
    },
    getStatusRuntimeJson: () => {
      context.beforeReadDebugData?.();
      const presentation = context.getPresentation();
      const state = context.state;
      return JSON.stringify({
        state: {
          runningState: state.runningState,
          simulationSpeed: state.simulationSpeed,
          currentPlaybackTickNumber: state.currentPlaybackTickNumber,
        },
        runtimeStatus: state.runtimeStatus,
        currentTick: presentation === null || presentation.tickNumber === null
          ? null
          : {
              tickNumber: presentation.tickNumber,
              standardTickRate: presentation.standardTickRate,
              tickRate: presentation.tickRate,
              status: presentation.status,
              totalPowerDemand: presentation.totalPowerDemand,
              transferCount: presentation.getTransfers().length,
              diagnosticCount: presentation.getDiagnostics().length,
              ...(context.getDebugDataEnabled() && presentation.debugData !== undefined
                ? { debugData: presentation.debugData } : {}),
            },
      });
    },
    getPerformanceDiagnostics: () => context.getPerformanceDiagnostics(),
    getDocumentRuntimeStatus: () => {
      const topology = context.getTopology();
      const presentation = context.getPresentation();
      if (topology === null || presentation === null) return null;
      return {
        tickNumber: presentation.tickNumber,
        standardTickRate: presentation.standardTickRate ?? topology.standardTickRate,
        tickRate: presentation.tickRate ?? topology.standardTickRate,
        totalPowerDemand: context.getTotalPowerDemand(topology, presentation),
        currentPowerGeneration: presentation.currentPowerGeneration,
        isPowerOutage: presentation.isPowerOutage,
        baseBatteryJoules: presentation.baseBatteryJoules,
        baseBatteryCapacity: presentation.baseBatteryCapacity,
      };
    },
    getDeviceOperatingStatus: (deviceId) => {
      const runningState = context.state.runningState;
      const topology = context.getTopology();
      const operatingStatusTopology = context.getOperatingStatusTopology();
      const presentation = context.getPresentation();
      const tickNumber = presentation?.tickNumber ?? null;
      if (topology === null || operatingStatusTopology === null
        || presentation === null || tickNumber === null) {
        return runningState === "stop" ? "closed" : null;
      }

      const operatingExecutionIds = context.getOperatingExecutionIds?.();
      const topologyChanged = cachedOperatingTopology !== operatingStatusTopology;
      if (topologyChanged
        || cachedOperatingExecutionIds !== operatingExecutionIds
        || cachedOperatingPresentation !== presentation
        || cachedOperatingTickNumber !== tickNumber
        || cachedOperatingRunningState !== runningState
        || cachedOperatingPowerOutage !== presentation.isPowerOutage) {
        cachedOperatingStatuses.clear();
        cachedOperatingTopology = operatingStatusTopology;
        cachedOperatingExecutionIds = operatingExecutionIds;
        cachedOperatingPresentation = presentation;
        cachedOperatingTickNumber = tickNumber;
        cachedOperatingRunningState = runningState;
        cachedOperatingPowerOutage = presentation.isPowerOutage;
        if (topologyChanged) {
          cachedDarkPipeStatusSourceByDeviceId = resolveDarkPipeStatusSourceByDeviceId(
            operatingStatusTopology,
          );
        }
      }

      const compiledDeviceId = operatingExecutionIds === undefined
        ? resolveCompiledDeviceId(operatingStatusTopology, deviceId)
        : operatingExecutionIds.get(deviceId) ?? operatingExecutionIds.get(`device:${deviceId}`) ?? null;
      if (compiledDeviceId === null) return null;
      const statusSourceDeviceId = cachedDarkPipeStatusSourceByDeviceId.get(compiledDeviceId)
        ?? compiledDeviceId;
      const device = operatingStatusTopology.devices[statusSourceDeviceId];
      const snapshot = presentation.getOperatingStatusDevice(statusSourceDeviceId);
      if (device === undefined || snapshot === null) return null;

      const cached = cachedOperatingStatuses.get(deviceId);
      if (cached?.snapshot === snapshot) return cached.status;
      const status = resolveDeviceOperatingStatus({
        device,
        snapshot,
        isPowerOutage: presentation.isPowerOutage,
        isIdleAsRunning: context.registryQueries.findEntityDefinition(device.definitionId)
          ?.isIdleAsRunning === true,
      });
      cachedOperatingStatuses.set(deviceId, { snapshot, status });
      return status;
    },
    getDeviceRuntimeStatus: (deviceId) => {
      const topology = context.getTopology();
      const presentation = context.getPresentation();
      if (topology !== cachedTopology) {
        cachedTopology = topology;
        cachedShareCapSlotIds = topology === null ? null : resolveShareCapSlotIds(topology);
        cachedRuntimeSlotLayouts.clear();
        cachedRuntimeDeviceIds.clear();
      }
      if (presentation === null) return null;
      return resolveDeviceRuntimeStatus({
        topology, deviceId, presentation, shareCapSlotIds: cachedShareCapSlotIds,
        runtimeCanProgress: context.state.runtimeStatus.mode === "running",
        slotLayouts: cachedRuntimeSlotLayouts,
        compiledDeviceIds: cachedRuntimeDeviceIds,
      });
    },
    getPipeFluidItemId: (deviceId) => {
      const presentation = context.getPresentation();
      if (presentation === null) return null;
      return resolvePipeFluidItemId({
        runningState: context.state.runningState,
        topology: context.getTopology(), deviceId, presentation,
      });
    },
    isPipeDeviceSlotOccupied: (deviceId) => {
      const topology = context.getTopology();
      const presentation = context.getPresentation();
      if (context.state.runningState === "stop" || topology === null
        || presentation === null || presentation.tickNumber === null) return false;
      const compiledId = resolveCompiledDeviceId(topology, deviceId);
      const device = compiledId === null ? undefined : topology.devices[compiledId];
      if (device === undefined || device.transportClass !== "strict-pipe") return false;
      // 遍历设备节点的 slot，有任意一个非空即视为占用。
      return device.nodeIds.some((nodeId) => topology.nodes[nodeId]?.slotIds.some((slotId) => {
        const slot = presentation.getSlot(slotId);
        return slot !== null && slot.itemType !== null;
      }) === true);
    },
    getActiveEnvironmentRanges: () => {
      const topology = context.getTopology();
      const presentation = context.getPresentation();
      if (topology === null || presentation === null) return [];
      return presentation.getGasDiffusions()
        .filter((diffusion) => topology.devices[diffusion.sourceDeviceId] !== undefined)
        .map((diffusion) => ({
          sourceDeviceId: diffusion.sourceDeviceId,
          rangeId: diffusion.rangeId,
          rotation: diffusion.rotation,
          itemId: diffusion.itemId,
          gridRect: { ...diffusion.gridRect },
        }));
    },
    getPeriodicRegionRuntime: (regionId): SimulationPeriodicRegionRuntimeReadModel | null => {
      const presentation = context.getPresentation();
      const region = presentation?.getPeriodicRegions()
        .find((candidate) => candidate.regionId === regionId);
      if (region === undefined) return null;
      return {
        regionId: region.regionId,
        effect: region.effect,
        layers: region.layers,
        progressSeconds: region.progressTimeUnits / PERIODIC_RANGE_TIME_UNITS_PER_SECOND,
        periodSeconds: region.periodTimeUnits / PERIODIC_RANGE_TIME_UNITS_PER_SECOND,
      };
    },
    getRegionalRebuildingDepotInventory: () => {
      const topology = context.getTopology();
      const depot = topology?.regionalRebuildingDepot;
      const presentation = context.getPresentation();
      if (context.state.runningState === "stop" || topology === null || depot === undefined
        || presentation === null || presentation.tickNumber === null) {
        return null;
      }
      const inventory = [];
      for (const { itemId, slotId } of depot.inputs) {
        const slot = topology.slots[slotId];
        const runtime = presentation.getSlot(slotId);
        if (slot === undefined || runtime === null) {
          return null;
        }
        inventory.push({ itemId, count: runtime.count, capacity: slot.capacity });
      }
      return inventory;
    },
    // AI-REMOVED 2026-09-17:
    // Reason: Dense 区域执行投影包含整张复合图，公开展示只能返回当前 topology 所属基地的气体范围。
    // Trigger: 用户明确要求气体扩散与空间判定不得跨基地，当前编辑基地单独生成展示投影。
    // Evidence: SimulationQueryContext.getTopology 在区域模式下保持当前基地拓扑。
    // Replacement: 上方按 topology.devices 过滤后的映射。
    // Risk: Low；单基地 topology 包含全部可见扩散源，行为不变。
    // Human Review: Required
    //
    // Original code:
    // getActiveGasDiffusionRanges: () => context.getPresentation()?.getGasDiffusions().map((diffusion) => ({
    //   sourceDeviceId: diffusion.sourceDeviceId,
    //   gasItemId: diffusion.gasItemId,
    //   gridRect: { ...diffusion.gridRect },
    // })) ?? [],
    getDeviceActiveGasItemIds: (deviceId) => {
      const topology = context.getTopology();
      const presentation = context.getPresentation();
      if (topology === null || presentation === null || presentation.tickNumber === null) return null;
      const diffusions = presentation.getGasDiffusions().filter(range => context.registryQueries.findItemDefinition(range.itemId)?.tags.includes("gas"));
      if (diffusions.length === 0) return null;
      const compiledId = resolveCompiledDeviceId(topology, deviceId);
      if (compiledId === null) return null;
      const itemIds = buildDeviceGasCoverage(topology, diffusions, context.registryQueries).get(compiledId);
      return itemIds === undefined ? null : [...itemIds];
    },
    getWarehouseStats: () => {
      const stats = context.getWarehouseStats();
      if (stats === null) return null;
      return {
        items: Object.fromEntries(Object.entries(stats.items).map(([itemId, item]) => [itemId, {
          producedPerMinute: item.producedPerMinute,
          consumedPerMinute: item.consumedPerMinute,
          warehouseCount: item.warehouseCount,
          infinite: item.infinite,
          lastChangedTick: item.lastChangedTick,
        }])),
        statsWindowReady: stats.statsWindowReady,
      };
    },
  };
}

export function resolveDeviceOperatingStatus(options: {
  device: CompiledSimulationTopology["devices"][string];
  snapshot: RuntimeDeviceSnapshot;
  isPowerOutage: boolean;
  isIdleAsRunning: boolean;
}): SimulationDeviceOperatingStatus {
  if (options.device.powerStatus === "out-of-power-range") return "not-in-power-net";
  if (options.device.requiresPower && options.isPowerOutage) return "no-power";

  let hasProgressingRecipe = false;
  for (const recipe of Object.values(options.snapshot.channelRecipes)) {
    if (recipe?.state === "waiting-output") return "blocked";
    hasProgressingRecipe ||= recipe?.state === "running" && recipe.isProgressing;
  }
  return hasProgressingRecipe || (options.isIdleAsRunning && !options.isPowerOutage)
    ? "normal"
    : "idle";
}



/**
 * 已直连暗管以出口运输配方作为整对设备的展示状态源。
 * 索引仅在 topology 变化时构建，逐设备状态查询不扫描 links。
 */
export function resolveDarkPipeStatusSourceByDeviceId(
  topology: CompiledSimulationTopology,
): Map<string, string> {
  const result = new Map<string, string>();
  for (const link of Object.values(topology.links)) {
    if (link.linkType !== "share-all") continue;
    const outletDeviceId = resolveDarkPipeLinkEndpointDeviceId({
      topology,
      slotIds: link.sourceSlotIds,
      expectedRole: "outlet",
      expectedStorageGroupId: DARK_PIPE_OUTLET_STORAGE_GROUP_ID,
    });
    const inletDeviceId = resolveDarkPipeLinkEndpointDeviceId({
      topology,
      slotIds: link.targetSlotIds,
      expectedRole: "inlet",
      expectedStorageGroupId: DARK_PIPE_INLET_STORAGE_GROUP_ID,
    });
    if (outletDeviceId === null || inletDeviceId === null) continue;
    result.set(outletDeviceId, outletDeviceId);
    result.set(inletDeviceId, outletDeviceId);
  }
  return result;
}

function resolveDarkPipeLinkEndpointDeviceId(options: {
  readonly topology: CompiledSimulationTopology;
  readonly slotIds: readonly string[];
  readonly expectedRole: "inlet" | "outlet";
  readonly expectedStorageGroupId: string;
}): string | null {
  let resolvedDeviceId: string | null = null;
  for (const slotId of options.slotIds) {
    const slot = options.topology.slots[slotId];
    if (slot?.sourceStorageSlotGroupId !== options.expectedStorageGroupId) continue;
    const node = options.topology.nodes[slot.nodeId];
    const device = node === undefined ? undefined : options.topology.devices[node.deviceId];
    if (device === undefined || resolveDarkPipeRole(device.definitionId) !== options.expectedRole) continue;
    if (resolvedDeviceId !== null && resolvedDeviceId !== device.id) return null;
    resolvedDeviceId = device.id;
  }
  return resolvedDeviceId;
}



function resolvePipeFluidItemId(options: {
  runningState: SimulationStateReadWrite["runningState"];
  topology: CompiledSimulationTopology | null;
  deviceId: string;
  presentation: SimulationPresentationProjection;
}): string | null {
  if (
    options.runningState === "stop"
    || options.topology === null
    || options.presentation.tickNumber === null
  ) {
    return null;
  }

  const device = options.topology.devices[options.deviceId]
    ?? options.topology.devices[`device:${options.deviceId}`];
  if (device === undefined || device.transportClass !== "strict-pipe") {
    return null;
  }

  const componentId = device.transportComponentId;
  if (componentId === null) {
    return null;
  }

  return options.presentation.getTransportComponentItemType(componentId);
}



function resolveDeviceRuntimeStatus(options: {
  topology: CompiledSimulationTopology | null;
  deviceId: string;
  presentation: SimulationPresentationProjection;
  shareCapSlotIds: Set<string> | null;
  runtimeCanProgress: boolean;
  slotLayouts: Map<string, readonly RuntimeSlotLayoutEntry[]>;
  compiledDeviceIds: Map<string, string | null>;
}): SimulationDeviceRuntimeStatusReadModel | null {
  const currentTickNumber = options.presentation.tickNumber;
  if (options.topology === null || currentTickNumber === null) {
    return null;
  }

  let compiledDeviceId = options.compiledDeviceIds.get(options.deviceId);
  if (compiledDeviceId === undefined) {
    compiledDeviceId = resolveCompiledDeviceId(options.topology, options.deviceId);
    options.compiledDeviceIds.set(options.deviceId, compiledDeviceId);
  }
  if (compiledDeviceId === null) {
    return null;
  }

  const deviceSnapshot = options.presentation.getDevice(compiledDeviceId);
  if (deviceSnapshot === null) {
    return null;
  }

  // AI-CORRECTION 2026-05-29: 新增 channelRecipes 映射所有 channel 运行时状态。
  const channelRecipes: Record<string, SimulationDeviceRuntimeChannelRecipeStatus | null> = {};
  if (deviceSnapshot.channelRecipes) {
    for (const [chId, chRecipe] of Object.entries(deviceSnapshot.channelRecipes)) {
      channelRecipes[chId] = chRecipe === null
        ? null
        : {
            channelId: chId,
            recipeId: chRecipe.recipeId,
            progressSeconds: convertSimulationTicksToSeconds(
              chRecipe.progressTicks,
              options.topology.standardTickRate,
            ),
            desiredSeconds: convertSimulationTicksToSeconds(
              chRecipe.durationTicks,
              options.topology.standardTickRate,
            ),
            isProgressing: chRecipe.isProgressing && options.runtimeCanProgress,
            state: chRecipe.state,
          };
    }
  }

  // AI-REMOVED 2026-05-30:
  // Reason: recipeId/progressSeconds/desiredSeconds 已从 SimulationDeviceRuntimeStatusReadModel 中移除。
  // Trigger: 接口字段迁移到 channelRecipes。
  // Evidence: 接口中已删除，所有调用方已迁移到 channelRecipes。
  // Replacement: channelRecipes
  // Risk: Low
  // Human Review: Not Required
  //
  // Original code:
  //   recipeId: deviceSnapshot.recipe?.recipeId ?? null,
  //   progressSeconds: deviceSnapshot.recipe === null
  //     ? null
  //     : convertSimulationTicksToSeconds(deviceSnapshot.recipe.progressTicks),
  //   desiredSeconds: deviceSnapshot.recipe === null
  //     ? null
  //     : convertSimulationTicksToSeconds(deviceSnapshot.recipe.durationTicks),
  return {
    channelRecipes,
    ...(deviceSnapshot.statusWarning === undefined ? {} : { statusWarning: deviceSnapshot.statusWarning }),
    ...(deviceSnapshot.deviceState === undefined ? {} : { deviceState: deviceSnapshot.deviceState }),
    ...(deviceSnapshot.cultivation === undefined ? {} : { cultivation: deviceSnapshot.cultivation }),
    // AI-REMOVED 2026-07-23:
    // Reason: 设备状态不再投影已删除的分钟计量 read model。
    // Trigger: Inspector 改为直接读取真实消耗槽。
    // Evidence: 下方 slotItems 已提供 count/reserved，channelRecipes 提供运行状态。
    // Replacement: slotItems + channelRecipes。
    // Risk: Low
    // Human Review: Required
    //
    // Original code:
    // meteredConsumption: deviceSnapshot.meteredConsumption === null
    //   ? null
    //   : {
    //       currentWindowCount: deviceSnapshot.meteredConsumption.currentCount,
    //       currentWindowItemId: deviceSnapshot.meteredConsumption.currentItemId,
    //       previousWindowCount: deviceSnapshot.meteredConsumption.previousWindowCount,
    //       previousWindowItemId: deviceSnapshot.meteredConsumption.previousWindowItemId
    //         ?? (deviceSnapshot.meteredConsumption.previousWindowCount > 0
    //           ? deviceSnapshot.meteredConsumption.activeEffectItemId
    //           : null)
    //         ?? null,
    //     },
    admissionCounters: Object.fromEntries(
      Object.entries(deviceSnapshot.admissionCounters ?? {}).map(([portRef, counter]) => {
        // AI-REMOVED 2026-12-10:
        // Reason: 滚动 60 秒计数与固定配额窗口独立。
        // Trigger: 作弊准入口按对齐的 60 秒窗口执行。
        // Evidence: moveTicks 已含窗口边界内外每件实际通过的时间。
        // Replacement: 直接从最近一次物品通过时刻向前数到滚动窗口下界。
        // Risk: Low
        // Human Review: Required
        // Original code:
        // const windowTicks = options.topology!.standardTickRate * 10;
        // // AI-CORRECTION 2026-08-04: 窗口对齐起点复用 resolveCounterWindowStartTick 逻辑（tick 1 相位）。
        // const currentWindowStartTick = options.topology!.standardTickRate > 0
        // ? 1 + Math.floor(Math.max(0, currentTickNumber - 1) / windowTicks) * windowTicks
        // : 1;
        // const cutoff = currentTickNumber - options.topology!.standardTickRate * 60;
        // // pastWindowCounts 存 6 个已完成窗口：[0]=最旧（可能部分超出 60s）, [1..5]=完整窗口。
        // // oneMinuteCount = 精算最旧窗口在 cutoff 内的部分 + 累加 [1..5] + 当前窗口。
        // const oldestWindowStart = currentWindowStartTick - ADMISSION_RATE_WINDOWS_PER_MINUTE * windowTicks;
        // const earliestFullWindowStart = currentWindowStartTick - (ADMISSION_RATE_WINDOWS_PER_MINUTE - 1) * windowTicks;
        // const oldestPartial = (counter.moveTicks ?? []).reduce(
        // (sum, t) => t >= oldestWindowStart && t < earliestFullWindowStart && t > cutoff ? sum + 1 : sum,
        // 0,
        // );
        // const fullWindowsSum = counter.pastWindowCounts.slice(1).reduce((sum, c) => sum + c, 0);
        // const oneMinuteCount = oldestPartial + fullWindowsSum + counter.rateWindowCount;
        const cutoff = currentTickNumber - options.topology!.standardTickRate * 60;
        const moves = counter.moveTicks ?? [];
        let oneMinuteCount = 0;
        for (let index = moves.length - 1; index >= 0 && moves[index]! > cutoff; index -= 1) {
          oneMinuteCount += 1;
        }
        return [
          portRef,
          {
            portGroupId: counter.portGroupId,
            portId: counter.portDefinitionId,
            itemType: counter.itemId,
            limit: counter.limit,
            count: counter.count,
            perMinuteLimit: counter.perMinuteLimit,
            rateWindowCount: counter.rateWindowCount,
            oneMinuteCount,
          },
        ] as const;
      }),
    ),
    powerStatus: options.topology.devices[compiledDeviceId]?.powerStatus ?? null,
    slotItems: resolveDeviceRuntimeSlotItems({
      topology: options.topology,
      compiledDeviceId,
      presentation: options.presentation,
      shareCapSlotIds: options.shareCapSlotIds,
      slotLayouts: options.slotLayouts,
    }),
  };
}



function resolveCompiledDeviceId(
  topology: CompiledSimulationTopology,
  deviceId: string,
): string | null {
  if (topology.devices[deviceId] !== undefined) {
    return deviceId;
  }

  const directCompiledId = `device:${deviceId}`;
  if (topology.devices[directCompiledId] !== undefined) {
    return directCompiledId;
  }

  return topology.ordering.deviceOrder.find((topologyDeviceId) =>
    topology.devices[topologyDeviceId]?.sourceEntityId === deviceId
    || `device:${topology.devices[topologyDeviceId]?.sourceEntityId}` === deviceId,
  ) ?? null;
}



function resolveShareCapSlotIds(
  topology: CompiledSimulationTopology,
): Set<string> {
  return new Set(
    Object.values(topology.links)
      .filter((link) => link.linkType === "share-cap")
      .flatMap((link) => [...link.sourceSlotIds, ...link.targetSlotIds]),
  );
}



function resolveDeviceRuntimeSlotItems(options: {
  topology: CompiledSimulationTopology;
  compiledDeviceId: string;
  presentation: SimulationPresentationProjection;
  shareCapSlotIds: Set<string> | null;
  slotLayouts: Map<string, readonly RuntimeSlotLayoutEntry[]>;
}): SimulationDeviceRuntimeSlotItemReadModel[] {
  let layout = options.slotLayouts.get(options.compiledDeviceId);
  if (layout === undefined) {
    layout = compileDeviceRuntimeSlotLayout(options);
    options.slotLayouts.set(options.compiledDeviceId, layout);
  }
  const slotItems: SimulationDeviceRuntimeSlotItemReadModel[] = [];
  const itemIndexesByGroup: Array<number | undefined> = [];
  for (const slot of layout) {
    const snapshot = options.presentation.getSlot(slot.compiledSlotId);
    if (snapshot === null) continue;
    const itemIndex = itemIndexesByGroup[slot.groupIndex];
    if (itemIndex === undefined) {
      const item: SimulationDeviceRuntimeSlotItemReadModel = {
        // AI-CORRECTION 2026-05-13: slotType removed. viewRole alone determines slot role for display.
        storageGroupId: slot.storageGroupId,
        slotId: slot.slotId,
        viewRole: slot.viewRole,
        itemType: snapshot.itemType,
        count: Math.max(0, snapshot.count),
        reserved: Math.max(0, snapshot.reserved),
        ignoreStock: snapshot.ignoreStock,
      };
      itemIndexesByGroup[slot.groupIndex] = slotItems.length;
      slotItems.push(item);
    } else {
      const existing = slotItems[itemIndex]!;
      slotItems[itemIndex] = {
        storageGroupId: slot.storageGroupId,
        slotId: slot.slotId,
        viewRole: slot.viewRole,
        itemType: existing.itemType ?? snapshot.itemType,
        count: Math.max(existing.count, snapshot.count),
        reserved: Math.max(existing.reserved, snapshot.reserved),
        ignoreStock: existing.ignoreStock || snapshot.ignoreStock,
      };
    }
  }
  return slotItems;
}

function compileDeviceRuntimeSlotLayout(options: {
  topology: CompiledSimulationTopology;
  compiledDeviceId: string;
  shareCapSlotIds: Set<string> | null;
}): readonly RuntimeSlotLayoutEntry[] {
  const device = options.topology.devices[options.compiledDeviceId];
  if (device === undefined) {
    return [];
  }

  const shareCapSlotIds = options.shareCapSlotIds ?? new Set<string>();
  const groupIndexes = new Map<string, number>();
  const layout: RuntimeSlotLayoutEntry[] = [];
  for (const nodeId of device.nodeIds) {
    const node = options.topology.nodes[nodeId];
    if (node === undefined) {
      continue;
    }

    for (const compiledSlotId of node.slotIds) {
      const compiledSlot = options.topology.slots[compiledSlotId];
      if (compiledSlot === undefined) {
        continue;
      }

      const isShareCapSlot = shareCapSlotIds.has(compiledSlotId);
      const storageGroupId = compiledSlot.sourceStorageSlotGroupId ?? "synthetic";
      const sourceSlotId = compiledSlot.sourceSlotId ?? compiledSlot.id;
      const realSlotKey = isShareCapSlot
        ? compiledSlotId
        : `${storageGroupId}:${sourceSlotId}`;
      let groupIndex = groupIndexes.get(realSlotKey);
      if (groupIndex === undefined) {
        groupIndex = groupIndexes.size;
        groupIndexes.set(realSlotKey, groupIndex);
      }
      layout.push({
        compiledSlotId,
        groupIndex,
        // AI-CORRECTION 2026-05-13: slotType removed. viewRole alone determines slot role for display.
        storageGroupId,
        slotId: sourceSlotId,
        viewRole: isShareCapSlot ? node.viewRole : "single-view",
      });
    }
  }

  return layout;
}

// AI-REMOVED 2026-09-25:
// Reason: 节点遍历、真实槽位分组和展示元数据仅依赖拓扑，不应在每次设备查询中重建。
// Trigger: Dense 性能退化优化，要求运行结果完全一致。
// Evidence: after-index-cache CPU profile 中 resolveDeviceRuntimeSlotItems 占 2.71 秒；重复分组还产生临时 Map 和字符串。
// Replacement: compileDeviceRuntimeSlotLayout 按 topology 缓存布局；resolveDeviceRuntimeSlotItems 逐次读取实时值。
// Risk: 缓存依赖 topology 引用变化；拓扑更新时必须清空，输出顺序仍按首个可见槽位确定。
// Human Review: Required
//
// Original code:
// function resolveDeviceRuntimeSlotItems(options: {
//   topology: CompiledSimulationTopology;
//   compiledDeviceId: string;
//   presentation: SimulationPresentationProjection;
//   shareCapSlotIds: Set<string> | null;
// }): SimulationDeviceRuntimeSlotItemReadModel[] {
//   const device = options.topology.devices[options.compiledDeviceId];
//   if (device === undefined) {
//     return [];
//   }
//
//   const shareCapSlotIds = options.shareCapSlotIds ?? new Set<string>();
//   const slotItemsByRealSlotKey = new Map<string, SimulationDeviceRuntimeSlotItemReadModel>();
//   for (const nodeId of device.nodeIds) {
//     const node = options.topology.nodes[nodeId];
//     if (node === undefined) {
//       continue;
//     }
//
//     for (const compiledSlotId of node.slotIds) {
//       const compiledSlot = options.topology.slots[compiledSlotId];
//       const slotSnapshot = options.presentation.getSlot(compiledSlotId);
//       if (compiledSlot === undefined || slotSnapshot === null) {
//         continue;
//       }
//
//       const isShareCapSlot = shareCapSlotIds.has(compiledSlotId);
//       const storageGroupId = compiledSlot.sourceStorageSlotGroupId ?? "synthetic";
//       const sourceSlotId = compiledSlot.sourceSlotId ?? compiledSlot.id;
//       const realSlotKey = isShareCapSlot
//         ? compiledSlotId
//         : `${storageGroupId}:${sourceSlotId}`;
//       const existing = slotItemsByRealSlotKey.get(realSlotKey);
//       slotItemsByRealSlotKey.set(realSlotKey, {
//         // AI-CORRECTION 2026-05-13: slotType removed. viewRole alone determines slot role for display.
//         storageGroupId,
//         slotId: sourceSlotId,
//         viewRole: isShareCapSlot ? node.viewRole : "single-view",
//         itemType: existing?.itemType ?? slotSnapshot.itemType,
//         count: Math.max(existing?.count ?? 0, slotSnapshot.count),
//         reserved: Math.max(existing?.reserved ?? 0, slotSnapshot.reserved),
//         ignoreStock: (existing?.ignoreStock ?? false) || slotSnapshot.ignoreStock,
//       });
//     }
//   }
//
//   return [...slotItemsByRealSlotKey.values()];
// }

// AI-REMOVED 2026-11-26:
// Reason: ST3-RQ-002 区域钟只触发已绑定行为，按当前阵型、原料和层数结算。
// Trigger: 阵列四层必成、双口独立和跨读者单一配方来源的已确认需求。
// Evidence: 此文件的原有声明或消费者引用已迁入下述实现，回归清单见 ST3-RQ-002 执行日志。
// Replacement: simulation/environment/formation-transfer.ts 与 compile-periodic-environment.ts
// Risk: 恢复历史逻辑会同时启用两条业务路径。
// Human Review: Required
//
// Original code:
//         probability: region.probability,
