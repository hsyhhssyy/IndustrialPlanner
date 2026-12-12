import { readSimulationSnapshot } from "@/simulation/testkit";
import { performance } from "node:perf_hooks";
import { createWorldDocumentFromBlueprint } from "./blueprint-test-helpers";
import type { BlueprintDocument } from "@/domain/document/blueprint-document";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import { createWorkspaceState } from "@/domain/document/workspace-state";
import type { WorldDocument } from "@/domain/document/world-document";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import type { SimulationDeviceRuntimeStatusReadModel } from "@/domain/simulation/types/simulation-types";
import { createSnapshotStore } from "@/shared/snapshot/snapshot-store";

import {
  createSimulationHost,
  SUPPORTED_SIMULATION_ENGINE_KINDS,
  type SimulationEngineKind,
} from "@/simulation/simulation-host";
// AI-REMOVED 2026-09-04:
// Reason: duration 模式不再预先把总时长换成固定 tick 预算，而是累计真实 tick 区间。
// Trigger: 用户要求未来强制动态 tickRate 时，预热结束不得依赖预设真实帧数或切换位置。
// Evidence: RuntimeTickSnapshot.tickRate 描述当前真实 tick 到下一真实 tick 的频率。
// Replacement: runBlueprintSimulation 的 elapsedSimulationSeconds 累计循环。
// Risk: Low；maxTickNumber 精确坐标模式仍保留原行为。
// Human Review: Required
//
// Original code:
// import { convertSimulationSecondsToTicksExact } from "@/simulation/tick-rate";
import type {
  CompiledSimulationTopology,
  RegionalResourceSupplySetting,
  RuntimeTickSnapshot,
  RuntimeTransferSnapshot,
} from "@/simulation/contracts/types";

type TransportClassSummary = "strict-belt" | "strict-pipe";

export const BLUEPRINT_SIMULATION_ENGINE_KINDS = SUPPORTED_SIMULATION_ENGINE_KINDS;

export interface RunBlueprintSimulationOptions {
  readonly blueprint: BlueprintDocument;
  readonly maxTickNumber?: number;
  /** 按引擎编译结果中的 standardTickRate 换算，避免绑定具体引擎 TPS。 */
  readonly maxDurationSeconds?: number;
  readonly registry: RegistryContract;
  /** 启用轻量性能统计，输出逐 tick 阶段耗时报告 */
  readonly perfEnabled?: boolean;
  readonly regionalResources?: readonly RegionalResourceSupplySetting[];
  /** 默认采用 Factorio Dense；测试可显式指定引擎。 */
  readonly engineKind?: SimulationEngineKind;
}

export interface BlueprintSimulationReport {
  readonly blueprint: {
    readonly blueprintId: string;
    readonly version: string;
    readonly name: string;
    readonly description: string;
    readonly baseId: string;
    readonly entityCount: number;
    readonly slotLinkCount: number;
  };
  readonly topology: {
    readonly topologyId: string;
    readonly documentHash: string;
    readonly standardTickRate: number;
    readonly totalPowerDemand: number;
    readonly diagnosticCount: number;
    readonly diagnostics: readonly CompiledSimulationTopology["diagnostics"][number][];
  };
  readonly execution: {
    readonly maxTickNumber: number;
    readonly totalTicksCaptured: number;
  };
  readonly ticks: readonly BlueprintSimulationTickReport[];
  readonly summary: BlueprintSimulationSummary;
}

export interface BlueprintSimulationTickReport {
  readonly tickNumber: number;
  /** 从初始快照起累计的仿真时间，不依赖具体引擎的 tick rate。 */
  readonly elapsedSimulationSeconds: number;
  readonly status: RuntimeTickSnapshot["status"];
  readonly totalPowerDemand: number;
  readonly transferCount: number;
  readonly diagnosticCount: number;
  readonly transfers: readonly RuntimeTransferSnapshot[];
  readonly diagnostics: readonly RuntimeTickSnapshot["diagnostics"][number][];
  readonly devices: Readonly<Record<string, SimulationDeviceRuntimeStatusReadModel>>;
  readonly warehouseStats: RuntimeTickSnapshot["warehouseStats"];
}

export interface BlueprintSimulationSummary {
  readonly maxTickNumber: number;
  readonly totalTicksCaptured: number;
  readonly totalTransferCount: number;
  readonly runtimeDiagnosticCount: number;
  readonly deviceInventoryChanges: readonly BlueprintSimulationDeviceInventoryChange[];
  readonly transportComponentThroughput: readonly BlueprintSimulationTransportThroughput[];
}

export interface BlueprintSimulationDeviceInventoryChange {
  readonly deviceId: string;
  readonly slotChanges: readonly BlueprintSimulationSlotInventoryChange[];
}

export interface BlueprintSimulationSlotInventoryChange {
  readonly storageGroupId: string;
  readonly slotId: string;
  readonly initialItemType: string | null;
  readonly finalItemType: string | null;
  readonly initialCount: number;
  readonly finalCount: number;
  readonly deltaCount: number;
  readonly initialReserved: number;
  readonly finalReserved: number;
  readonly deltaReserved: number;
}

export interface BlueprintSimulationTransportThroughput {
  readonly transportComponentId: string;
  readonly transportClass: TransportClassSummary;
  readonly compiledDeviceIds: readonly string[];
  readonly sourceEntityIds: readonly string[];
  readonly transferCount: number;
  readonly totalAmount: number;
  readonly itemAmounts: Readonly<Record<string, number>>;
}

export async function runBlueprintSimulation(
  options: RunBlueprintSimulationOptions,
): Promise<BlueprintSimulationReport> {
  const hasMaxTickNumber = options.maxTickNumber !== undefined;
  const hasMaxDurationSeconds = options.maxDurationSeconds !== undefined;
  if (hasMaxTickNumber === hasMaxDurationSeconds) {
    throw new Error("Expected exactly one of maxTickNumber or maxDurationSeconds.");
  }
  if (
    options.maxTickNumber !== undefined
    && (!Number.isInteger(options.maxTickNumber) || options.maxTickNumber < 0)
  ) {
    throw new Error(`Expected maxTickNumber to be a non-negative integer, received: ${options.maxTickNumber}`);
  }
  if (
    options.maxDurationSeconds !== undefined
    && (!Number.isFinite(options.maxDurationSeconds) || options.maxDurationSeconds <= 0)
  ) {
    throw new Error(`Expected maxDurationSeconds to be positive, received: ${options.maxDurationSeconds}`);
  }

  const tStart = performance.now();

  const document = createWorldDocumentFromBlueprint(options.blueprint);
  const workspace = createHeadlessWorkspace(document, options.registry);
  const engineKind = options.engineKind ?? resolveConfiguredSimulationEngineKind();
  const host = createSimulationHost(workspace, {
    engineKind,
    workerMode: "runtime",
    getPerfEnabled: options.perfEnabled ? () => true : undefined,
    ...(options.regionalResources === undefined
      ? {}
      : { getRegionalResourceSettings: () => options.regionalResources! }),
  });

  try {
    const tRefreshStart = performance.now();
    const startResult = await host.internalActions.refreshFromCurrentDocument();
    const tRefreshEnd = performance.now();
    console.log(`   [perf] 启动编译: ${(tRefreshEnd - tRefreshStart).toFixed(1)} ms`);

    const topology = host.topology.getSnapshot();

    if (startResult.status !== "started" || topology === null) {
      const error = startResult.error ?? host.internalState.runtimeStatus.error ?? "Unknown simulation startup failure.";
      throw new Error(`Failed to start blueprint simulation: ${error}`);
    }

    const sourceEntityIds = resolveSourceEntityIds(topology);
    const ticks: BlueprintSimulationTickReport[] = [];

    let tickSyncTotal = 0;
    let tickReportTotal = 0;
    let tickNumber = 0;
    let elapsedSimulationSeconds = 0;
    // AI-REMOVED 2026-09-08:
    // Reason: 逐区间累加浮点秒数会在整秒边界产生精度漂移。
    // Trigger: 60 秒吞吐窗口在 Legacy 下错误包含边界 tick，结果多计一次传输。
    // Evidence: tick 200 到 tick 1400 的理论窗口为 10..70 秒，累计值使 tick 200 小于理论 10 秒。
    // Replacement: 每个快照直接以 tickNumber / standardTickRate 计算标准时间坐标。
    // Risk: Low；standardTickRate 是本次编译拓扑固定的标准 tick 坐标基准。
    // Human Review: Required
    //
    // Original code:
    // let previousDurationSnapshot: RuntimeTickSnapshot | null = null;
    while (true) {
      const tTickStart = performance.now();
      const tickStatus = await host.internalActions.syncToTick(tickNumber);
      const tTickEnd = performance.now();
      tickSyncTotal += tTickEnd - tTickStart;
      if (tickStatus.status !== "ready") {
        throw new Error(formatUnavailableTickMessage(tickNumber, tickStatus));
      }

      const snapshot = readSimulationSnapshot(host);
      if (snapshot === null || snapshot.tickNumber !== tickNumber) {
        throw new Error(`Simulation produced no snapshot for tick ${tickNumber}.`);
      }

      elapsedSimulationSeconds = snapshot.tickNumber / snapshot.standardTickRate;
      if (!Number.isFinite(elapsedSimulationSeconds) || elapsedSimulationSeconds < 0) {
        throw new Error(
          `Simulation tick ${snapshot.tickNumber} exposes invalid standardTickRate=${snapshot.standardTickRate}.`,
        );
      }
      // AI-REMOVED 2026-09-08:
      // Reason: 逐区间累加浮点秒数会放大舍入误差，不能作为时间窗口的精确边界。
      // Trigger: Legacy 的暗管吞吐测试在 60 秒窗口中多计一个边界 tick。
      // Evidence: 累计得到的窗口起点略小于 10 秒，导致理论上应排除的 tick 200 被纳入。
      // Replacement: 上方以 snapshot.tickNumber / snapshot.standardTickRate 直接计算。
      // Risk: Low
      // Human Review: Required
      //
      // Original code:
      // if (previousDurationSnapshot !== null) {
      //   const intervalSeconds = (
      //     snapshot.tickNumber - previousDurationSnapshot.tickNumber
      //   ) / previousDurationSnapshot.standardTickRate;
      //   if (!Number.isFinite(intervalSeconds) || intervalSeconds <= 0) {
      //     throw new Error(
      //       `Simulation produced invalid interval ${previousDurationSnapshot.tickNumber}..${snapshot.tickNumber}.`,
      //     );
      //   }
      //   elapsedSimulationSeconds += intervalSeconds;
      // }

      const tReportStart = performance.now();
      ticks.push(createTickReport({
        host,
        snapshot,
        sourceEntityIds,
        elapsedSimulationSeconds,
      }));
      tickReportTotal += performance.now() - tReportStart;

      if (tickNumber > 0 && tickNumber % 600 === 0) {
        console.log(`   [perf] tick ${tickNumber}: sync累计=${tickSyncTotal.toFixed(0)}ms report累计=${tickReportTotal.toFixed(0)}ms`);
      }

      if (options.maxTickNumber !== undefined) {
        if (tickNumber >= options.maxTickNumber) {
          break;
        }
        // AI-REMOVED 2026-09-08:
        // Reason: 时间坐标不再依赖相邻快照。
        // Trigger: 修复累计秒数的浮点边界漂移。
        // Evidence: 当前快照的标准 tick 坐标已能独立确定 elapsedSimulationSeconds。
        // Replacement: snapshot.tickNumber / snapshot.standardTickRate。
        // Risk: Low
        // Human Review: Required
        //
        // Original code:
        // previousDurationSnapshot = snapshot;
        tickNumber += 1;
        continue;
      }

      if (elapsedSimulationSeconds >= options.maxDurationSeconds!) {
        break;
      }
      const standardStepTicks = snapshot.tickNumber === 0
        ? 1
        : snapshot.standardTickRate / snapshot.tickRate;
      if (!Number.isSafeInteger(standardStepTicks) || standardStepTicks <= 0) {
        throw new Error(
          `Simulation tick ${snapshot.tickNumber} exposes incompatible standardTickRate=${snapshot.standardTickRate} and tickRate=${snapshot.tickRate}.`,
        );
      }
      // AI-REMOVED 2026-09-08:
      // Reason: 时间坐标不再依赖相邻快照。
      // Trigger: 修复累计秒数的浮点边界漂移。
      // Evidence: 当前快照的标准 tick 坐标已能独立确定 elapsedSimulationSeconds。
      // Replacement: snapshot.tickNumber / snapshot.standardTickRate。
      // Risk: Low
      // Human Review: Required
      //
      // Original code:
      // previousDurationSnapshot = snapshot;
      tickNumber = snapshot.tickNumber + standardStepTicks;
    }

    const maxTick = ticks.at(-1)?.tickNumber ?? 0;

    const tTotal = performance.now() - tStart;
    console.log(`   [perf] 总耗时: ${tTotal.toFixed(0)}ms | sync=${tickSyncTotal.toFixed(0)}ms(${(tickSyncTotal/tTotal*100).toFixed(1)}%) report=${tickReportTotal.toFixed(0)}ms(${(tickReportTotal/tTotal*100).toFixed(1)}%) 其他=${(tTotal-tickSyncTotal-tickReportTotal).toFixed(0)}ms(${((tTotal-tickSyncTotal-tickReportTotal)/tTotal*100).toFixed(1)}%)`);

    return {
      blueprint: {
        blueprintId: options.blueprint.blueprintId,
        version: options.blueprint.version,
        name: options.blueprint.name,
        description: options.blueprint.description,
        baseId: options.blueprint.baseId,
        entityCount: options.blueprint.entityOrder.length,
        slotLinkCount: options.blueprint.slotLinks.length,
      },
      topology: {
        topologyId: topology.topologyId,
        documentHash: topology.documentHash,
        standardTickRate: topology.standardTickRate,
        totalPowerDemand: topology.totalPowerDemand,
        diagnosticCount: topology.diagnostics.length,
        diagnostics: [...topology.diagnostics],
      },
      execution: {
        maxTickNumber: maxTick,
        totalTicksCaptured: ticks.length,
      },
      ticks,
      summary: createSummary({
        topology,
        ticks,
        maxTickNumber: maxTick,
      }),
    };
  } finally {
    host.dispose();
  }
}

export function resolveConfiguredSimulationEngineKind(): SimulationEngineKind {
  const configured = process.env.SIMULATION_TEST_ENGINE;
  if (configured === undefined || configured === "") {
    return "factorio-dense";
  }
  const engineKind = SUPPORTED_SIMULATION_ENGINE_KINDS.find(
    (candidate) => candidate === configured,
  );
  if (engineKind !== undefined) {
    return engineKind;
  }
  throw new Error(
    `Unsupported SIMULATION_TEST_ENGINE "${configured}"; expected one of: ${SUPPORTED_SIMULATION_ENGINE_KINDS.join(", ")}.`,
  );
}

export function createHeadlessWorkspace(documentSnapshot: WorldDocument, registry: RegistryContract): WorkspaceContract {
  const document = createSnapshotStore(documentSnapshot);

  return {
    state: createWorkspaceState(),
    registry,
    app: null,
    editor: {
      document,
      state: {} as never,
      queries: {} as never,
      actions: {} as never,
    },
    render: null,
    simulation: null,
    sync: null,
    audio: null,
    blueprintPlanner: null,
  };
}

function resolveSourceEntityIds(topology: CompiledSimulationTopology): string[] {
  const sourceEntityIds = new Set<string>();

  for (const compiledDeviceId of topology.ordering.deviceOrder) {
    const sourceEntityId = topology.devices[compiledDeviceId]?.sourceEntityId;
    if (sourceEntityId !== null && sourceEntityId !== undefined) {
      sourceEntityIds.add(sourceEntityId);
    }
  }

  return [...sourceEntityIds];
}

function createTickReport(options: {
  readonly host: ReturnType<typeof createSimulationHost>;
  readonly snapshot: RuntimeTickSnapshot;
  readonly sourceEntityIds: readonly string[];
  readonly elapsedSimulationSeconds: number;
}): BlueprintSimulationTickReport {
  const devices: Record<string, SimulationDeviceRuntimeStatusReadModel> = {};

  for (const deviceId of options.sourceEntityIds) {
    const status = options.host.queries.getDeviceRuntimeStatus(deviceId);
    if (status === null) {
      continue;
    }

    devices[deviceId] = {
      slotItems: status.slotItems.map((slotItem) => ({ ...slotItem })),
      channelRecipes: { ...status.channelRecipes },
      ...(status.statusWarning === undefined ? {} : { statusWarning: status.statusWarning }),
      ...(status.deviceState === undefined ? {} : { deviceState: { ...status.deviceState } }),
      ...(status.cultivation === undefined ? {} : { cultivation: { ...status.cultivation } }),
      admissionCounters: Object.fromEntries(
        Object.entries(status.admissionCounters ?? {}).map(([key, counter]) => [
          key,
          { ...counter },
        ]),
      ),
      // AI-REMOVED 2026-07-23:
      // Reason: 蓝图报告不再复制已删除的固定窗口计量快照。
      // Trigger: 消耗状态迁移到 slotItems 与 channelRecipes。
      // Evidence: 上方两项已经完整复制新机制持久状态的只读投影。
      // Replacement: slotItems + channelRecipes。
      // Risk: Low
      // Human Review: Required
      //
      // Original code:
      // meteredConsumption: clone(status.meteredConsumption),
      // AI-CORRECTION 2026-05-30: recipeId/progressSeconds/desiredSeconds 已从 readmodel 删除，
      //   改为从 channelRecipes 获取。此处仅做浅拷贝传递给测试断言。
      powerStatus: status.powerStatus,
    };
  }

  return {
    tickNumber: options.snapshot.tickNumber,
    elapsedSimulationSeconds: options.elapsedSimulationSeconds,
    status: options.snapshot.status,
    totalPowerDemand: options.snapshot.totalPowerDemand,
    transferCount: options.snapshot.transfers.length,
    diagnosticCount: options.snapshot.diagnostics.length,
    transfers: options.snapshot.transfers.map((transfer) => ({ ...transfer })),
    diagnostics: options.snapshot.diagnostics.map((diagnostic) => ({ ...diagnostic })),
    devices,
    warehouseStats: options.snapshot.warehouseStats === null
      ? null
      : {
          items: Object.fromEntries(
            Object.entries(options.snapshot.warehouseStats.items).map(([itemId, stats]) => [
              itemId,
              { ...stats },
            ]),
          ),
          statsWindowReady: options.snapshot.warehouseStats.statsWindowReady,
        },
  };
}

function createSummary(options: {
  readonly topology: CompiledSimulationTopology;
  readonly ticks: readonly BlueprintSimulationTickReport[];
  readonly maxTickNumber: number;
}): BlueprintSimulationSummary {
  return {
    maxTickNumber: options.maxTickNumber,
    totalTicksCaptured: options.ticks.length,
    totalTransferCount: options.ticks.reduce((total, tick) => total + tick.transferCount, 0),
    runtimeDiagnosticCount: options.ticks.reduce((total, tick) => total + tick.diagnosticCount, 0),
    deviceInventoryChanges: createDeviceInventoryChanges(options.ticks),
    transportComponentThroughput: createTransportComponentThroughput({
      topology: options.topology,
      ticks: options.ticks,
    }),
  };
}

function createDeviceInventoryChanges(
  ticks: readonly BlueprintSimulationTickReport[],
): BlueprintSimulationDeviceInventoryChange[] {
  const initialTick = ticks[0];
  const finalTick = ticks.at(-1);

  if (initialTick === undefined || finalTick === undefined) {
    return [];
  }

  const deviceIds = new Set<string>([
    ...Object.keys(initialTick.devices),
    ...Object.keys(finalTick.devices),
  ]);
  const changes: BlueprintSimulationDeviceInventoryChange[] = [];

  for (const deviceId of deviceIds) {
    const initialStatus = initialTick.devices[deviceId];
    const finalStatus = finalTick.devices[deviceId];
    const slotKeys = new Set<string>([
      ...resolveSlotKeys(initialStatus),
      ...resolveSlotKeys(finalStatus),
    ]);
    const slotChanges: BlueprintSimulationSlotInventoryChange[] = [];

    for (const slotKey of slotKeys) {
      const initialSlot = initialStatus === undefined ? undefined : createSlotItemMap(initialStatus)[slotKey];
      const finalSlot = finalStatus === undefined ? undefined : createSlotItemMap(finalStatus)[slotKey];
      const initialItemType = initialSlot?.itemType ?? null;
      const finalItemType = finalSlot?.itemType ?? null;
      const initialCount = initialSlot?.count ?? 0;
      const finalCount = finalSlot?.count ?? 0;
      const initialReserved = initialSlot?.reserved ?? 0;
      const finalReserved = finalSlot?.reserved ?? 0;

      if (
        initialItemType === finalItemType
        && initialCount === finalCount
        && initialReserved === finalReserved
      ) {
        continue;
      }

      const [storageGroupId, slotId] = slotKey.split(":");
      if (storageGroupId === undefined || slotId === undefined) {
        continue;
      }

      slotChanges.push({
        storageGroupId,
        slotId,
        initialItemType,
        finalItemType,
        initialCount,
        finalCount,
        deltaCount: finalCount - initialCount,
        initialReserved,
        finalReserved,
        deltaReserved: finalReserved - initialReserved,
      });
    }

    if (slotChanges.length > 0) {
      changes.push({
        deviceId,
        slotChanges,
      });
    }
  }

  return changes.sort((left, right) => left.deviceId.localeCompare(right.deviceId));
}

function createTransportComponentThroughput(options: {
  readonly topology: CompiledSimulationTopology;
  readonly ticks: readonly BlueprintSimulationTickReport[];
}): BlueprintSimulationTransportThroughput[] {
  const throughputByComponentId = new Map<string, {
    transportClass: TransportClassSummary;
    compiledDeviceIds: string[];
    sourceEntityIds: string[];
    transferCount: number;
    totalAmount: number;
    itemAmounts: Record<string, number>;
  }>();

  for (const tick of options.ticks) {
    for (const transfer of tick.transfers) {
      const components = resolveTransportComponentsForTransfer(options.topology, transfer);
      for (const component of components) {
        const existing = throughputByComponentId.get(component.transportComponentId);
        if (existing === undefined) {
          throughputByComponentId.set(component.transportComponentId, {
            transportClass: component.transportClass,
            compiledDeviceIds: [...component.compiledDeviceIds],
            sourceEntityIds: [...component.sourceEntityIds],
            transferCount: 1,
            totalAmount: transfer.amount,
            itemAmounts: {
              [transfer.itemType]: transfer.amount,
            },
          });
          continue;
        }

        existing.transferCount += 1;
        existing.totalAmount += transfer.amount;
        existing.itemAmounts[transfer.itemType] = (existing.itemAmounts[transfer.itemType] ?? 0) + transfer.amount;
      }
    }
  }

  return [...throughputByComponentId.entries()]
    .map(([transportComponentId, value]) => ({
      transportComponentId,
      transportClass: value.transportClass,
      compiledDeviceIds: value.compiledDeviceIds,
      sourceEntityIds: value.sourceEntityIds,
      transferCount: value.transferCount,
      totalAmount: value.totalAmount,
      itemAmounts: value.itemAmounts,
    }))
    .sort((left, right) => right.totalAmount - left.totalAmount);
}

function resolveTransportComponentsForTransfer(
  topology: CompiledSimulationTopology,
  transfer: RuntimeTransferSnapshot,
): Array<{
  transportComponentId: string;
  transportClass: TransportClassSummary;
  compiledDeviceIds: readonly string[];
  sourceEntityIds: readonly string[];
}> {
  const compiledDeviceIds = [
    resolveCompiledDeviceIdBySlotId(topology, transfer.sourceSlotId),
    resolveCompiledDeviceIdBySlotId(topology, transfer.targetSlotId),
  ];
  const components = new Map<string, {
    transportComponentId: string;
    transportClass: TransportClassSummary;
    compiledDeviceIds: readonly string[];
    sourceEntityIds: readonly string[];
  }>();

  for (const compiledDeviceId of compiledDeviceIds) {
    if (compiledDeviceId === null) {
      continue;
    }

    const device = topology.devices[compiledDeviceId];
    if (device === undefined || !isTransportClass(device.transportClass)) {
      continue;
    }

    const transportComponentId = device.transportComponentId ?? device.id;
    const component = topology.transportComponents[transportComponentId];
    const componentDeviceIds = component?.deviceIds ?? [device.id];
    const sourceEntityIds = componentDeviceIds
      .map((deviceId) => topology.devices[deviceId]?.sourceEntityId ?? null)
      .filter((deviceId): deviceId is string => deviceId !== null);

    components.set(transportComponentId, {
      transportComponentId,
      transportClass: device.transportClass,
      compiledDeviceIds: [...componentDeviceIds],
      sourceEntityIds,
    });
  }

  return [...components.values()];
}

function resolveCompiledDeviceIdBySlotId(
  topology: CompiledSimulationTopology,
  slotId: string,
): string | null {
  const slot = topology.slots[slotId];
  if (slot === undefined) {
    return null;
  }

  const node = topology.nodes[slot.nodeId];
  return node?.deviceId ?? null;
}

function isTransportClass(value: string): value is TransportClassSummary {
  return value === "strict-belt" || value === "strict-pipe";
}

function resolveSlotKeys(
  status: SimulationDeviceRuntimeStatusReadModel | undefined,
): string[] {
  if (status === undefined) {
    return [];
  }

  return status.slotItems.map((slotItem) => `${slotItem.storageGroupId}:${slotItem.slotId}`);
}

function createSlotItemMap(
  status: SimulationDeviceRuntimeStatusReadModel,
): Record<string, SimulationDeviceRuntimeStatusReadModel["slotItems"][number]> {
  const slotMap: Record<string, SimulationDeviceRuntimeStatusReadModel["slotItems"][number]> = {};

  for (const slotItem of status.slotItems) {
    slotMap[`${slotItem.storageGroupId}:${slotItem.slotId}`] = slotItem;
  }

  return slotMap;
}

function formatUnavailableTickMessage(
  tickNumber: number,
  status: { readonly status: string; readonly reason?: string },
): string {
  if (status.status === "not-found" && status.reason !== undefined) {
    return `Simulation could not retain tick ${tickNumber}: ${status.reason}.`;
  }

  return `Simulation could not produce tick ${tickNumber}: ${status.status}.`;
}
