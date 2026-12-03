import type { CompiledSimulationTopology, RuntimeDeviceSnapshot, RuntimeNodeSnapshot } from "../contracts";
// AI-REMOVED 2026-09-03:
// Reason: Dense 帧必须读取 dense kernel 自己的电力真相，不能引用 legacy Runtime 常量并伪造满电状态。
// Trigger: ST2-RQ-023 电力 Contract 差分接入。
// Evidence: FactorioDenseSimulationKernel 已维护发电量、停电状态与电池电量。
// Replacement: FactorioDenseSimulationKernel power getters。
// Risk: Low。
// Human Review: Required
//
// Original code:
// import { BASE_BATTERY_CAPACITY_J } from "../runtime";
import {
  createEmptyFactorioDenseTransfers,
  type FactorioDenseKernelTickResult,
  type FactorioDenseSimulationKernel,
} from "./factorio-dense-simulation-kernel";
import {
  FRAME_STATUS_INITIAL,
  FRAME_STATUS_RUNNING,
  WAREHOUSE_CLEARED,
  WAREHOUSE_PATCHED,
  WAREHOUSE_UNCHANGED,
  type FactorioDenseFrameDelta,
} from "./factorio-dense-frame-delta";
import type { FactorioDenseRuntimeState } from "./factorio-dense-runtime-state";
import {
  // AI-REMOVED 2026-09-03:
  // Reason: Frame emitter 直接复制 runtime 中已编码的 item index，不需要空索引常量。
  // Trigger: TypeScript/ESLint 实现审计发现该导入无消费点。
  // Evidence: createFrame 只读取 componentItemIndexes 与 slotItemIndexes。
  // Replacement: None
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // FACTORIO_DENSE_INDEX_NONE,
  FACTORIO_DENSE_SIMULATION_PROTOCOL_VERSION,
  createFactorioDenseTopologyLookup,
  type FactorioDenseTopologyLayout,
  type FactorioDenseTopologyLookup,
} from "./factorio-dense-topology";

export class FactorioDenseFrameEmitter {
  private nextFrameSequence = 1;
  private readonly lookup: FactorioDenseTopologyLookup;
  private readonly presentationDeviceFlags: Uint8Array | null;
  private readonly presentationNodeFlags: Uint8Array | null;
  private readonly presentationSlotFlags: Uint8Array | null;
  private readonly presentationComponentFlags: Uint8Array | null;
  private readonly presentationEdgeFlags: Uint8Array | null;
  private readonly presentationRoutingCursorFlags: Uint8Array | null;

  public constructor(
    topology: CompiledSimulationTopology,
    private readonly layout: FactorioDenseTopologyLayout,
    private readonly session: {
      readonly sessionId: string;
      readonly topologyVersion: number;
    },
    presentationDeviceIds?: readonly string[],
    operatingStatusDeviceIds: readonly string[] = [],
  ) {
    if (
      topology.topologyId !== layout.dictionary.topologyId
      || topology.documentHash !== layout.dictionary.documentHash
    ) {
      throw new Error("Dense frame emitter topology identity mismatch.");
    }
    this.lookup = createFactorioDenseTopologyLookup(layout.dictionary);
    const presentation = compileFactorioDensePresentationFilter(
      topology,
      layout,
      this.lookup,
      presentationDeviceIds,
    );
    if (presentation !== null) {
      for (const deviceId of operatingStatusDeviceIds) {
        const deviceIndex = this.lookup.deviceIndexById.get(deviceId);
        if (deviceIndex === undefined) {
          throw new Error(`Dense operating status cannot resolve device "${deviceId}".`);
        }
        presentation.deviceFlags[deviceIndex] = 1;
      }
    }
    this.presentationDeviceFlags = presentation?.deviceFlags ?? null;
    this.presentationNodeFlags = presentation?.nodeFlags ?? null;
    this.presentationSlotFlags = presentation?.slotFlags ?? null;
    this.presentationComponentFlags = presentation?.componentFlags ?? null;
    this.presentationEdgeFlags = presentation?.edgeFlags ?? null;
    this.presentationRoutingCursorFlags = presentation?.routingCursorFlags ?? null;
  }

  public emitInitial(kernel: FactorioDenseSimulationKernel): FactorioDenseFrameDelta {
    const state = kernel.state;
    const slotIndexes = createPresentedIndexArray(
      this.layout.dictionary.slotIds.length,
      this.presentationSlotFlags,
    );
    const componentIndexes = Uint32Array.from(
      { length: this.layout.dictionary.componentIds.length },
      (_, index) => index,
    );
    const delta = this.createFrame({
      state,
      tickNumber: 0,
      status: FRAME_STATUS_INITIAL,
      kernel,
      slotIndexes,
      componentIndexes,
      routingCursorIndexes: createPresentedIndexArray(
        this.layout.dictionary.routingCursorKeys.length,
        this.presentationRoutingCursorFlags,
      ),
      deviceIndexes: createPresentedIndexArray(
        this.layout.dictionary.deviceIds.length,
        this.presentationDeviceFlags,
      ),
      transfers: createEmptyFactorioDenseTransfers(),
      includeStaticPresentation: true,
      warehouseMode: WAREHOUSE_PATCHED,
      changedStorageIndexes: [],
    });
    state.clearDirtyState();
    return delta;
  }

  public emitTick(kernel: FactorioDenseSimulationKernel, result: FactorioDenseKernelTickResult): FactorioDenseFrameDelta {
    const state = kernel.state;
    const dirtyStorageIndexes: number[] = [];
    state.dirtySlotIndexes.drain((index) => dirtyStorageIndexes.push(index));
    const slotIndexes: number[] = [];
    for (const storageIndex of dirtyStorageIndexes) {
      const start = this.layout.storageSlotViewOffsets[storageIndex]!;
      const end = this.layout.storageSlotViewOffsets[storageIndex + 1]!;
      for (let offset = start; offset < end; offset += 1) {
        slotIndexes.push(this.layout.storageSlotViewIndexes[offset]!);
      }
    }
    slotIndexes.sort(compareNumbers);
    const presentedSlotIndexes = filterPresentedIndexes(
      slotIndexes,
      this.presentationSlotFlags,
    );

    const componentIndexes: number[] = [];
    state.dirtyComponentIndexes.drain((index) => componentIndexes.push(index));
    componentIndexes.sort(compareNumbers);
    const presentedComponentIndexes = filterPresentedIndexes(
      componentIndexes,
      this.presentationComponentFlags,
    );
    const deviceIndexes: number[] = [];
    state.dirtyDeviceIndexes.drain((index) => deviceIndexes.push(index));
    deviceIndexes.sort(compareNumbers);
    const presentedDeviceIndexes = filterPresentedIndexes(
      deviceIndexes,
      this.presentationDeviceFlags,
    );
    state.activeDeviceIndexes.clear();
    const routingCursorIndexes: number[] = [];
    state.dirtyRoutingCursorIndexes.drain((index) => routingCursorIndexes.push(index));
    routingCursorIndexes.sort(compareNumbers);
    const presentedRoutingCursorIndexes = filterPresentedIndexes(
      routingCursorIndexes,
      this.presentationRoutingCursorFlags,
    );

    return this.createFrame({
      state,
      tickNumber: result.tickNumber,
      status: FRAME_STATUS_RUNNING,
      kernel,
      slotIndexes: Uint32Array.from(presentedSlotIndexes),
      componentIndexes: Uint32Array.from(presentedComponentIndexes),
      routingCursorIndexes: Uint32Array.from(presentedRoutingCursorIndexes),
      deviceIndexes: Uint32Array.from(presentedDeviceIndexes),
      transfers: filterPresentedTransfers(result.transfers, this.presentationEdgeFlags),
      includeStaticPresentation: false,
      warehouseMode: WAREHOUSE_PATCHED,
      changedStorageIndexes: dirtyStorageIndexes,
    });
  }

  public emitCheckpoint(kernel: FactorioDenseSimulationKernel): FactorioDenseFrameDelta {
    const state = kernel.state;
    const delta = this.createFrame({
      state,
      tickNumber: kernel.tickNumber,
      status: kernel.tickNumber === 0 ? FRAME_STATUS_INITIAL : FRAME_STATUS_RUNNING,
      kernel,
      slotIndexes: createPresentedIndexArray(
        this.layout.dictionary.slotIds.length,
        this.presentationSlotFlags,
      ),
      componentIndexes: Uint32Array.from(
        { length: this.layout.dictionary.componentIds.length },
        (_, index) => index,
      ),
      routingCursorIndexes: createPresentedIndexArray(
        this.layout.dictionary.routingCursorKeys.length,
        this.presentationRoutingCursorFlags,
      ),
      deviceIndexes: createPresentedIndexArray(
        this.layout.dictionary.deviceIds.length,
        this.presentationDeviceFlags,
      ),
      transfers: filterPresentedTransfers(kernel.transfers, this.presentationEdgeFlags),
      includeStaticPresentation: true,
      warehouseMode: WAREHOUSE_PATCHED,
      changedStorageIndexes: [],
    });
    state.clearDirtyState();
    return delta;
  }

  private createFrame(options: {
    readonly state: FactorioDenseRuntimeState;
    readonly tickNumber: number;
    readonly status: typeof FRAME_STATUS_INITIAL | typeof FRAME_STATUS_RUNNING;
    readonly kernel: FactorioDenseSimulationKernel;
    readonly slotIndexes: Uint32Array;
    readonly componentIndexes: Uint32Array;
    readonly routingCursorIndexes: Uint32Array;
    readonly deviceIndexes: Uint32Array;
    readonly transfers: FactorioDenseKernelTickResult["transfers"];
    readonly includeStaticPresentation: boolean;
    readonly warehouseMode:
      | typeof WAREHOUSE_CLEARED
      | typeof WAREHOUSE_UNCHANGED
      | typeof WAREHOUSE_PATCHED;
    readonly changedStorageIndexes: readonly number[];
  }): FactorioDenseFrameDelta {
    const warehouseDelta = options.kernel.createWarehouseStatsDelta(
      options.includeStaticPresentation,
      options.changedStorageIndexes,
    );
    const slotItemIndexes = new Int32Array(options.slotIndexes.length);
    const slotNumbers = new Float64Array(options.slotIndexes.length * 2);
    const slotFlags = new Uint8Array(options.slotIndexes.length);
    for (let offset = 0; offset < options.slotIndexes.length; offset += 1) {
      const viewIndex = options.slotIndexes[offset]!;
      const storageIndex = this.layout.slotStorageIndexes[viewIndex]!;
      slotItemIndexes[offset] = options.state.slotItemIndexes[storageIndex]!;
      slotNumbers[offset * 2] = options.state.slotCounts[storageIndex]!;
      slotNumbers[offset * 2 + 1] = options.state.slotReserved[storageIndex]!;
      slotFlags[offset] = options.state.resolveEffectiveIgnoreStock(viewIndex) ? 1 : 0;
    }

    const componentItemIndexes = new Int32Array(options.componentIndexes.length);
    for (let offset = 0; offset < options.componentIndexes.length; offset += 1) {
      componentItemIndexes[offset] = options.state.componentItemIndexes[
        options.componentIndexes[offset]!
      ]!;
    }

    const deviceIndexes = options.deviceIndexes;
    const nodeIndexes = options.includeStaticPresentation
      ? createPresentedIndexArray(
          this.layout.dictionary.nodeIds.length,
          this.presentationNodeFlags,
        )
      : new Uint32Array();
    const frameSequence = this.nextFrameSequence;
    this.nextFrameSequence += 1;

    return {
      protocolVersion: FACTORIO_DENSE_SIMULATION_PROTOCOL_VERSION,
      sessionId: this.session.sessionId,
      topologyVersion: this.session.topologyVersion,
      topologyId: this.layout.dictionary.topologyId,
      documentHash: this.layout.dictionary.documentHash,
      frameSequence,
      fromTickNumber: options.tickNumber,
      tickNumber: options.tickNumber,
      standardTickRate: options.kernel.topology.standardTickRate,
      tickRate: options.kernel.topology.standardTickRate,
      status: options.status,
      totalPowerDemand: options.kernel.effectiveTotalPowerDemand,
      currentPowerGeneration: options.kernel.currentPowerGeneration,
      isPowerOutage: options.kernel.isPowerOutage,
      baseBatteryJoules: options.kernel.baseBatteryJoules,
      baseBatteryCapacity: options.kernel.baseBatteryCapacity,
      changedSlotIndexes: options.slotIndexes,
      changedSlotItemIndexes: slotItemIndexes,
      changedSlotNumbers: slotNumbers,
      changedSlotFlags: slotFlags,
      changedDeviceIndexes: deviceIndexes,
      changedDevices: Array.from(
        deviceIndexes,
        (index) => this.createDeviceSnapshot(options.kernel, index),
      ),
      changedNodeIndexes: nodeIndexes,
      changedNodes: Array.from(nodeIndexes, (index) => this.createNodeSnapshot(index)),
      routingCursorKeys: Array.from(
        options.routingCursorIndexes,
        (index) => this.layout.dictionary.routingCursorKeys[index]!,
      ),
      routingCursorValues: Float64Array.from(
        options.routingCursorIndexes,
        (index) => options.state.routingCursors[index]!,
      ),
      removedRoutingCursorKeys: [],
      changedComponentIndexes: options.componentIndexes,
      changedComponentItemIndexes: componentItemIndexes,
      // Worker 会转移帧缓冲区；发帧副本必须与内核及历史检查点保留的传输数据隔离。
      transferEdgeIndexes: options.transfers.edgeIndexes.slice(),
      transferSourceSlotIndexes: options.transfers.sourceSlotIndexes.slice(),
      transferTargetSlotIndexes: options.transfers.targetSlotIndexes.slice(),
      transferItemIndexes: options.transfers.itemIndexes.slice(),
      transferAmounts: options.transfers.amounts.slice(),
      diagnostics: [],
      ...this.createGasDiffusionDelta(options.kernel),
      periodicRegions: options.kernel.periodicRegionSnapshots.map(region => ({
        ...region,
        gridRect: { ...region.gridRect },
      })),
      warehouseMode: options.warehouseMode,
      warehouseStatsWindowReady: warehouseDelta.statsWindowReady,
      changedWarehouseItemIndexes: warehouseDelta.changedItemIndexes,
      changedWarehouseItemNumbers: warehouseDelta.changedItemNumbers,
      changedWarehouseItemFlags: warehouseDelta.changedItemFlags,
      removedWarehouseItemIndexes: warehouseDelta.removedItemIndexes,
    };
  }

  private createDeviceSnapshot(
    kernel: FactorioDenseSimulationKernel,
    deviceIndex: number,
  ): RuntimeDeviceSnapshot {
    return kernel.createDeviceSnapshot(deviceIndex);
  }

  private createGasDiffusionDelta(kernel: FactorioDenseSimulationKernel): Pick<
    FactorioDenseFrameDelta,
    "gasSourceDeviceIndexes" | "gasItemIndexes" | "gasGridRects" | "gasRangeIds" | "gasRotations"
  > {
    const rangeIds: string[] = [];
    const rotations: number[] = [];
    const sourceDeviceIndexes: number[] = [];
    const itemIndexes: number[] = [];
    const gridRects: number[] = [];
    for (const diffusion of kernel.environments) {
      const deviceIndex = this.lookup.deviceIndexById.get(diffusion.sourceDeviceId);
      const itemIndex = this.lookup.itemIndexById.get(diffusion.itemId);
      if (deviceIndex === undefined || itemIndex === undefined) {
        throw new Error("Dense gas diffusion references an unknown dictionary entry.");
      }
      if (
        this.presentationDeviceFlags !== null
        && this.presentationDeviceFlags[deviceIndex] !== 1
      ) {
        continue;
      }
      rangeIds.push(diffusion.rangeId);
      rotations.push(diffusion.rotation);
      sourceDeviceIndexes.push(deviceIndex);
      itemIndexes.push(itemIndex);
      gridRects.push(
        diffusion.gridRect.x,
        diffusion.gridRect.y,
        diffusion.gridRect.width,
        diffusion.gridRect.height,
      );
    }
    return {
      gasSourceDeviceIndexes: Uint32Array.from(sourceDeviceIndexes),
      gasItemIndexes: Uint32Array.from(itemIndexes),
      gasGridRects: Float64Array.from(gridRects),
      gasRangeIds: rangeIds,
      gasRotations: Uint16Array.from(rotations),
    };
  }

  private createNodeSnapshot(nodeIndex: number): RuntimeNodeSnapshot {
    return {
      nodeId: this.layout.dictionary.nodeIds[nodeIndex]!,
      result: "uncertain",
      resolveState: "unresolved",
      acceptedInputEdgeIds: [],
      acceptedOutputEdgeIds: [],
    };
  }
}

// AI-REMOVED 2026-09-05:
// Reason: 空传输批次由内核与帧生成器共用，迁移到内核模块统一创建。
// Trigger: 时间轴展示检查点必须保留目标 tick 的传输记录，并在初始化或拓扑迁移时清空。
// Evidence: emitCheckpoint 原来无条件调用本函数，导致 timeline-drag-render 的 transfers 非空断言失败。
// Replacement: dense-simulation-kernel.ts 的 createEmptyFactorioDenseTransfers。
// Risk: Low
// Human Review: Required
//
// Original code:
// function createEmptyTransfers(): FactorioDenseKernelTickResult["transfers"] {
//   return {
//     edgeIndexes: new Uint32Array(),
//     sourceSlotIndexes: new Uint32Array(),
//     targetSlotIndexes: new Uint32Array(),
//     itemIndexes: new Uint32Array(),
//     amounts: new Float64Array(),
//   };
// }

function compareNumbers(left: number, right: number): number {
  return left - right;
}

function compileFactorioDensePresentationFilter(
  topology: CompiledSimulationTopology,
  layout: FactorioDenseTopologyLayout,
  lookup: FactorioDenseTopologyLookup,
  presentationDeviceIds: readonly string[] | undefined,
): {
  readonly deviceFlags: Uint8Array;
  readonly nodeFlags: Uint8Array;
  readonly slotFlags: Uint8Array;
  readonly componentFlags: Uint8Array;
  readonly edgeFlags: Uint8Array;
  readonly routingCursorFlags: Uint8Array;
} | null {
  if (presentationDeviceIds === undefined) return null;
  const deviceFlags = new Uint8Array(layout.dictionary.deviceIds.length);
  for (const deviceId of presentationDeviceIds) {
    const deviceIndex = lookup.deviceIndexById.get(deviceId);
    if (deviceIndex === undefined) {
      throw new Error(`Dense presentation cannot resolve device "${deviceId}".`);
    }
    deviceFlags[deviceIndex] = 1;
  }
  const nodeFlags = new Uint8Array(layout.dictionary.nodeIds.length);
  for (let nodeIndex = 0; nodeIndex < nodeFlags.length; nodeIndex += 1) {
    nodeFlags[nodeIndex] = deviceFlags[layout.nodeDeviceIndexes[nodeIndex]!]!;
  }
  const slotFlags = new Uint8Array(layout.dictionary.slotIds.length);
  for (let slotIndex = 0; slotIndex < slotFlags.length; slotIndex += 1) {
    slotFlags[slotIndex] = nodeFlags[layout.slotNodeIndexes[slotIndex]!]!;
  }
  const componentFlags = new Uint8Array(layout.dictionary.componentIds.length);
  for (let componentIndex = 0; componentIndex < componentFlags.length; componentIndex += 1) {
    const start = layout.componentDeviceOffsets[componentIndex]!;
    const end = layout.componentDeviceOffsets[componentIndex + 1]!;
    for (let offset = start; offset < end; offset += 1) {
      if (deviceFlags[layout.componentDeviceIndexes[offset]!] === 1) {
        componentFlags[componentIndex] = 1;
        break;
      }
    }
  }
  const edgeFlags = new Uint8Array(layout.dictionary.edgeIds.length);
  for (let edgeIndex = 0; edgeIndex < edgeFlags.length; edgeIndex += 1) {
    const sourceDeviceIndex = layout.nodeDeviceIndexes[
      layout.edgeSourceNodeIndexes[edgeIndex]!
    ]!;
    const targetDeviceIndex = layout.nodeDeviceIndexes[
      layout.edgeTargetNodeIndexes[edgeIndex]!
    ]!;
    edgeFlags[edgeIndex] = deviceFlags[sourceDeviceIndex] === 1
      && deviceFlags[targetDeviceIndex] === 1
      ? 1
      : 0;
  }
  const presentationDeviceIdSet = new Set(presentationDeviceIds);
  const routingCursorFlags = Uint8Array.from(
    layout.dictionary.routingCursorKeys,
    (key) => topology.ordering.deviceOrder.some((deviceId) =>
      presentationDeviceIdSet.has(deviceId) && key.startsWith(`${deviceId}:node:`)
    ) ? 1 : 0,
  );
  return {
    deviceFlags,
    nodeFlags,
    slotFlags,
    componentFlags,
    edgeFlags,
    routingCursorFlags,
  };
}

function filterPresentedIndexes(
  indexes: readonly number[],
  flags: Uint8Array | null,
): readonly number[] {
  return flags === null ? indexes : indexes.filter((index) => flags[index] === 1);
}

function createPresentedIndexArray(
  length: number,
  flags: Uint8Array | null,
): Uint32Array {
  if (flags === null) {
    return Uint32Array.from({ length }, (_, index) => index);
  }
  const indexes: number[] = [];
  for (let index = 0; index < length; index += 1) {
    if (flags[index] === 1) indexes.push(index);
  }
  return Uint32Array.from(indexes);
}

function filterPresentedTransfers(
  transfers: FactorioDenseKernelTickResult["transfers"],
  edgeFlags: Uint8Array | null,
): FactorioDenseKernelTickResult["transfers"] {
  if (edgeFlags === null) return transfers;
  const edgeIndexes: number[] = [];
  const sourceSlotIndexes: number[] = [];
  const targetSlotIndexes: number[] = [];
  const itemIndexes: number[] = [];
  const amounts: number[] = [];
  for (let offset = 0; offset < transfers.edgeIndexes.length; offset += 1) {
    if (edgeFlags[transfers.edgeIndexes[offset]!] !== 1) continue;
    edgeIndexes.push(transfers.edgeIndexes[offset]!);
    sourceSlotIndexes.push(transfers.sourceSlotIndexes[offset]!);
    targetSlotIndexes.push(transfers.targetSlotIndexes[offset]!);
    itemIndexes.push(transfers.itemIndexes[offset]!);
    amounts.push(transfers.amounts[offset]!);
  }
  return {
    edgeIndexes: Uint32Array.from(edgeIndexes),
    sourceSlotIndexes: Uint32Array.from(sourceSlotIndexes),
    targetSlotIndexes: Uint32Array.from(targetSlotIndexes),
    itemIndexes: Uint32Array.from(itemIndexes),
    amounts: Float64Array.from(amounts),
  };
}
