import type { GridRotation } from "@/domain/shared/grid";
import type {
  RuntimeDeviceSnapshot,
  RuntimeDiagnosticSnapshot,
  RuntimeNodeSnapshot,
  RuntimePeriodicRegionSnapshot,
  RuntimeTickSnapshot,
  WarehouseItemStats,
} from "../contracts";
// AI-REMOVED 2026-09-20:
// Reason: ProjectionStore 不再直接接收公开 topology，而是接收已经校验并包含 ID 映射的 FactorioDensePresentationIdentity。
// Trigger: ST2-RQ-036 需要规范执行 topology 与公开展示 topology 解耦。
// Evidence: constructor 的第三参数和全部公开 ID 投影均由 FactorioDensePresentationIdentity 提供。
// Replacement: FactorioDensePresentationIdentity
// Risk: Low
// Human Review: Required
//
// Original code:
// import type { CompiledSimulationTopology } from "../contracts";
import type { SimulationPresentationProjection } from "../projection";
import {
  FACTORIO_DENSE_INDEX_NONE,
  FACTORIO_DENSE_SIMULATION_PROTOCOL_VERSION,
  createFactorioDenseTopologyLookup,
  type FactorioDenseTopologyDictionary,
  type FactorioDenseTopologyLookup,
} from "./factorio-dense-topology";
import {
  projectFactorioDenseDeviceSnapshot,
  projectFactorioDenseGasDiffusionSnapshot,
  projectFactorioDenseNodeSnapshot,
  projectFactorioDensePeriodicRegionSnapshot,
  projectFactorioDenseRoutingKey,
  projectFactorioDenseSlotSnapshot,
  projectFactorioDenseTransferSnapshot,
  type FactorioDensePresentationIdentity,
} from "./factorio-dense-presentation-identity";

const SLOT_FLAG_IGNORE_STOCK = 1;
export const FRAME_STATUS_INITIAL = 0;
export const FRAME_STATUS_RUNNING = 1;
export const WAREHOUSE_UNCHANGED = 0;
export const WAREHOUSE_CLEARED = 1;
export const WAREHOUSE_PATCHED = 2;

export interface FactorioDenseFrameDelta {
  readonly protocolVersion: typeof FACTORIO_DENSE_SIMULATION_PROTOCOL_VERSION;
  readonly sessionId: string;
  readonly topologyVersion: number;
  readonly topologyId: string;
  readonly documentHash: string;
  readonly frameSequence: number;
  readonly fromTickNumber: number;
  readonly tickNumber: number;
  readonly standardTickRate: number;
  readonly tickRate: number;
  readonly status: typeof FRAME_STATUS_INITIAL | typeof FRAME_STATUS_RUNNING;
  readonly debugData?: string;
  readonly totalPowerDemand: number;
  readonly currentPowerGeneration: number;
  readonly isPowerOutage: boolean;
  readonly baseBatteryJoules: number;
  readonly baseBatteryCapacity: number;
  readonly changedSlotIndexes: Uint32Array;
  readonly changedSlotItemIndexes: Int32Array;
  readonly changedSlotNumbers: Float64Array;
  readonly changedSlotFlags: Uint8Array;
  readonly changedDeviceIndexes: Uint32Array;
  readonly changedDevices: readonly RuntimeDeviceSnapshot[];
  readonly changedNodeIndexes: Uint32Array;
  readonly changedNodes: readonly RuntimeNodeSnapshot[];
  readonly routingCursorKeys: readonly string[];
  readonly routingCursorValues: Float64Array;
  readonly removedRoutingCursorKeys: readonly string[];
  readonly changedComponentIndexes: Uint32Array;
  readonly changedComponentItemIndexes: Int32Array;
  readonly transferEdgeIndexes: Uint32Array;
  readonly transferSourceSlotIndexes: Uint32Array;
  readonly transferTargetSlotIndexes: Uint32Array;
  readonly transferItemIndexes: Uint32Array;
  readonly transferAmounts: Float64Array;
  readonly diagnostics: readonly RuntimeDiagnosticSnapshot[];
  readonly gasSourceDeviceIndexes: Uint32Array;
  readonly gasItemIndexes: Uint32Array;
  readonly gasGridRects: Float64Array;
  readonly gasRangeIds: readonly string[];
  readonly gasRotations: Uint16Array;
  /** 执行拓扑中的周期区域运行态；展示投影负责换成当前基地身份。 */
  readonly periodicRegions: readonly RuntimePeriodicRegionSnapshot[];
  readonly warehouseMode:
    | typeof WAREHOUSE_UNCHANGED
    | typeof WAREHOUSE_CLEARED
    | typeof WAREHOUSE_PATCHED;
  readonly warehouseStatsWindowReady: boolean;
  readonly changedWarehouseItemIndexes: Uint32Array;
  readonly changedWarehouseItemNumbers: Float64Array;
  readonly changedWarehouseItemFlags: Uint8Array;
  readonly removedWarehouseItemIndexes: Uint32Array;
}

export interface FactorioDenseProjectionReadModel extends SimulationPresentationProjection {
  readonly tickNumber: number | null;
  readonly frameSequence: number;
  materializeSnapshot(): RuntimeTickSnapshot;
}

export class FactorioDenseFrameDeltaEncoder {
  private readonly lookup: FactorioDenseTopologyLookup;
  private previous: RuntimeTickSnapshot | null = null;
  private nextFrameSequence = 1;

  public constructor(
    private readonly dictionary: FactorioDenseTopologyDictionary,
    private readonly session: {
      readonly sessionId: string;
      readonly topologyVersion: number;
    },
  ) {
    assertSessionIdentity(session);
    this.lookup = createFactorioDenseTopologyLookup(dictionary);
  }

  public encode(snapshot: RuntimeTickSnapshot): FactorioDenseFrameDelta {
    this.assertSnapshotIdentity(snapshot);
    const previous = this.previous;
    if (previous !== null && snapshot.tickNumber < previous.tickNumber) {
      throw new Error(
        `Dense frame encoder cannot move backwards from tick ${previous.tickNumber} to ${snapshot.tickNumber}.`,
      );
    }
    const changedSlotIndexes: number[] = [];
    const changedSlotItemIndexes: number[] = [];
    const changedSlotNumbers: number[] = [];
    const changedSlotFlags: number[] = [];

    for (let slotIndex = 0; slotIndex < this.dictionary.slotIds.length; slotIndex += 1) {
      const slotId = this.dictionary.slotIds[slotIndex]!;
      const value = snapshot.slots[slotId];
      if (value === undefined) {
        throw new Error(`Dense frame is missing slot "${slotId}".`);
      }
      if (previous !== null && areSlotSnapshotsEqual(value, previous.slots[slotId])) {
        continue;
      }

      changedSlotIndexes.push(slotIndex);
      changedSlotItemIndexes.push(this.resolveOptionalItemIndex(value.itemType));
      changedSlotNumbers.push(value.count, value.reserved);
      changedSlotFlags.push(value.ignoreStock ? SLOT_FLAG_IGNORE_STOCK : 0);
    }

    const changedDeviceIndexes: number[] = [];
    const changedDevices: RuntimeDeviceSnapshot[] = [];
    for (
      let deviceIndex = 0;
      deviceIndex < this.dictionary.deviceIds.length;
      deviceIndex += 1
    ) {
      const deviceId = this.dictionary.deviceIds[deviceIndex]!;
      const value = snapshot.devices[deviceId];
      if (value === undefined) {
        throw new Error(`Dense frame is missing device "${deviceId}".`);
      }
      if (previous !== null && areDeviceSnapshotsEqual(value, previous.devices[deviceId])) {
        continue;
      }
      changedDeviceIndexes.push(deviceIndex);
      changedDevices.push(value);
    }

    const changedNodeIndexes: number[] = [];
    const changedNodes: RuntimeNodeSnapshot[] = [];
    for (let nodeIndex = 0; nodeIndex < this.dictionary.nodeIds.length; nodeIndex += 1) {
      const nodeId = this.dictionary.nodeIds[nodeIndex]!;
      const value = snapshot.nodes[nodeId];
      if (value === undefined) {
        throw new Error(`Dense frame is missing node "${nodeId}".`);
      }
      if (previous !== null && areNodeSnapshotsEqual(value, previous.nodes[nodeId])) {
        continue;
      }
      changedNodeIndexes.push(nodeIndex);
      changedNodes.push(value);
    }

    const routingCursorKeys: string[] = [];
    const routingCursorValues: number[] = [];
    for (const key of Object.keys(snapshot.routingCursors).sort(compareStableIds)) {
      const value = snapshot.routingCursors[key]!;
      if (previous?.routingCursors[key] === value) {
        continue;
      }
      routingCursorKeys.push(key);
      routingCursorValues.push(value);
    }
    const removedRoutingCursorKeys = previous === null
      ? []
      : Object.keys(previous.routingCursors)
          .filter((key) => snapshot.routingCursors[key] === undefined)
          .sort(compareStableIds);

    const changedComponentIndexes: number[] = [];
    const changedComponentItemIndexes: number[] = [];
    for (
      let componentIndex = 0;
      componentIndex < this.dictionary.componentIds.length;
      componentIndex += 1
    ) {
      const componentId = this.dictionary.componentIds[componentIndex]!;
      const itemType = snapshot.transportComponentDomain[componentId] ?? null;
      if (
        previous !== null
        && (previous.transportComponentDomain[componentId] ?? null) === itemType
      ) {
        continue;
      }
      changedComponentIndexes.push(componentIndex);
      changedComponentItemIndexes.push(this.resolveOptionalItemIndex(itemType));
    }

    const transferEdgeIndexes: number[] = [];
    const transferSourceSlotIndexes: number[] = [];
    const transferTargetSlotIndexes: number[] = [];
    const transferItemIndexes: number[] = [];
    const transferAmounts: number[] = [];
    for (const transfer of snapshot.transfers) {
      transferEdgeIndexes.push(this.requireIndex(this.lookup.edgeIndexById, transfer.edgeId, "edge"));
      transferSourceSlotIndexes.push(
        this.requireIndex(this.lookup.slotIndexById, transfer.sourceSlotId, "slot"),
      );
      transferTargetSlotIndexes.push(
        this.requireIndex(this.lookup.slotIndexById, transfer.targetSlotId, "slot"),
      );
      transferItemIndexes.push(
        this.requireIndex(this.lookup.itemIndexById, transfer.itemType, "item"),
      );
      transferAmounts.push(transfer.amount);
    }

    const gasSourceDeviceIndexes: number[] = [];
    const gasItemIndexes: number[] = [];
    const gasGridRects: number[] = [];
    const gasRangeIds: string[] = [];
    const gasRotations: number[] = [];
    for (const diffusion of snapshot.environments) {
      gasRangeIds.push(diffusion.rangeId);
      gasRotations.push(diffusion.rotation);
      gasSourceDeviceIndexes.push(
        this.requireIndex(this.lookup.deviceIndexById, diffusion.sourceDeviceId, "device"),
      );
      gasItemIndexes.push(
        this.requireIndex(this.lookup.itemIndexById, diffusion.itemId, "item"),
      );
      gasGridRects.push(
        diffusion.gridRect.x,
        diffusion.gridRect.y,
        diffusion.gridRect.width,
        diffusion.gridRect.height,
      );
    }

    const warehouseDelta = encodeWarehouseDelta(snapshot, previous, this.lookup);
    const delta: FactorioDenseFrameDelta = {
      protocolVersion: FACTORIO_DENSE_SIMULATION_PROTOCOL_VERSION,
      sessionId: this.session.sessionId,
      topologyVersion: this.session.topologyVersion,
      topologyId: snapshot.topologyId,
      documentHash: snapshot.documentHash,
      frameSequence: this.nextFrameSequence,
      fromTickNumber: previous === null
        ? snapshot.tickNumber
        : Math.min(snapshot.tickNumber, previous.tickNumber + 1),
      tickNumber: snapshot.tickNumber,
      standardTickRate: snapshot.standardTickRate,
      tickRate: snapshot.tickRate,
      status: snapshot.status === "initial" ? FRAME_STATUS_INITIAL : FRAME_STATUS_RUNNING,
      ...(snapshot.debugData === undefined ? {} : { debugData: snapshot.debugData }),
      totalPowerDemand: snapshot.totalPowerDemand,
      currentPowerGeneration: snapshot.currentPowerGeneration,
      isPowerOutage: snapshot.isPowerOutage,
      baseBatteryJoules: snapshot.baseBatteryJoules,
      baseBatteryCapacity: snapshot.baseBatteryCapacity,
      changedSlotIndexes: Uint32Array.from(changedSlotIndexes),
      changedSlotItemIndexes: Int32Array.from(changedSlotItemIndexes),
      changedSlotNumbers: Float64Array.from(changedSlotNumbers),
      changedSlotFlags: Uint8Array.from(changedSlotFlags),
      changedDeviceIndexes: Uint32Array.from(changedDeviceIndexes),
      changedDevices,
      changedNodeIndexes: Uint32Array.from(changedNodeIndexes),
      changedNodes,
      routingCursorKeys,
      routingCursorValues: Float64Array.from(routingCursorValues),
      removedRoutingCursorKeys,
      changedComponentIndexes: Uint32Array.from(changedComponentIndexes),
      changedComponentItemIndexes: Int32Array.from(changedComponentItemIndexes),
      transferEdgeIndexes: Uint32Array.from(transferEdgeIndexes),
      transferSourceSlotIndexes: Uint32Array.from(transferSourceSlotIndexes),
      transferTargetSlotIndexes: Uint32Array.from(transferTargetSlotIndexes),
      transferItemIndexes: Uint32Array.from(transferItemIndexes),
      transferAmounts: Float64Array.from(transferAmounts),
      diagnostics: snapshot.diagnostics,
      periodicRegions: snapshot.periodicRegions.map(region => ({
        ...region,
        gridRect: { ...region.gridRect },
      })),
      gasSourceDeviceIndexes: Uint32Array.from(gasSourceDeviceIndexes),
      gasItemIndexes: Uint32Array.from(gasItemIndexes),
      gasGridRects: Float64Array.from(gasGridRects),
      gasRangeIds,
      gasRotations: Uint16Array.from(gasRotations),
      ...warehouseDelta,
    };

    this.previous = snapshot;
    this.nextFrameSequence += 1;
    return delta;
  }

  public reset(): void {
    this.previous = null;
    this.nextFrameSequence = 1;
  }

  private assertSnapshotIdentity(snapshot: RuntimeTickSnapshot): void {
    if (
      snapshot.topologyId !== this.dictionary.topologyId
      || snapshot.documentHash !== this.dictionary.documentHash
    ) {
      throw new Error(
        `Dense frame identity mismatch: expected ${this.dictionary.topologyId}/${this.dictionary.documentHash}, received ${snapshot.topologyId}/${snapshot.documentHash}.`,
      );
    }
  }

  private resolveOptionalItemIndex(itemId: string | null): number {
    return itemId === null
      ? FACTORIO_DENSE_INDEX_NONE
      : this.requireIndex(this.lookup.itemIndexById, itemId, "item");
  }

  private requireIndex(index: ReadonlyMap<string, number>, id: string, kind: string): number {
    const value = index.get(id);
    if (value === undefined) {
      throw new Error(`Dense frame cannot resolve ${kind} id "${id}".`);
    }
    return value;
  }
}

interface FactorioDensePresentationMaps {
  readonly presentationSlotIndexes: ReadonlyMap<string, number>;
  readonly presentationDeviceIndexes: ReadonlyMap<string, number>;
  readonly presentationNodeIndexes: ReadonlyMap<string, number>;
  readonly presentationDeviceIds: ReadonlySet<string> | null;
  readonly presentationSlotIds: ReadonlySet<string> | null;
  readonly presentationNodeIds: ReadonlySet<string> | null;
  readonly presentationEdgeIds: ReadonlySet<string> | null;
  readonly presentationComponentIds: ReadonlySet<string> | null;
}

export class FactorioDenseProjectionStore implements FactorioDenseProjectionReadModel {
  private readonly lookup: FactorioDenseTopologyLookup;
  private presentationMaps: FactorioDensePresentationMaps;
  private readonly regionalMaps = new WeakMap<FactorioDensePresentationIdentity, FactorioDensePresentationMaps>();
  private readonly slots: Array<RuntimeTickSnapshot["slots"][string] | null>;
  private readonly devices: Array<RuntimeDeviceSnapshot | null>;
  private readonly nodes: Array<RuntimeNodeSnapshot | null>;
  private readonly routingCursors: Record<string, number> = {};
  // 身份映射在当前投影生命周期内固定；包括不可见键的 null 结果也只解析一次。
  private readonly presentationRoutingKeys = new Map<string, string | null>();
  // 按 delta 分类失效；已返回的只读记录保留旧值，后续帧不会原地修改它们。
  private materializedSlots: RuntimeTickSnapshot["slots"] | null = null;
  private materializedDevices: RuntimeTickSnapshot["devices"] | null = null;
  private materializedNodes: RuntimeTickSnapshot["nodes"] | null = null;
  private materializedRoutingCursors: RuntimeTickSnapshot["routingCursors"] | null = null;
  private materializedComponentDomain: RuntimeTickSnapshot["transportComponentDomain"] | null = null;
  private readonly transportComponentDomain: Record<string, string | null> = {};
  private presentationIdentity: FactorioDensePresentationIdentity | null;
  private readonly emittedDeviceCount: number;
  private warehouseItems: Record<string, WarehouseItemStats> | null = null;
  private warehouseStatsWindowReady = false;
  private initialized = false;
  private currentFrameSequence = 0;
  private currentTickNumber = 0;
  private currentStandardTickRate = 0;
  private currentTickRate = 0;
  private currentStatus: RuntimeTickSnapshot["status"] = "initial";
  private currentDebugData: string | undefined;
  private currentTotalPowerDemand = 0;
  private currentPowerGenerationValue = 0;
  private currentIsPowerOutage = false;
  private baseBatteryJoulesValue = 0;
  private baseBatteryCapacityValue = 0;
  private transfers: RuntimeTickSnapshot["transfers"] = [];
  private diagnostics: RuntimeTickSnapshot["diagnostics"] = [];
  private environments: RuntimeTickSnapshot["environments"] = [];
  private periodicRegions: readonly RuntimePeriodicRegionSnapshot[] = [];

  public constructor(
    private readonly dictionary: FactorioDenseTopologyDictionary,
    private readonly session: {
      readonly sessionId: string;
      readonly topologyVersion: number;
    },
    presentationIdentity?: FactorioDensePresentationIdentity,
    operatingStatusDeviceIds: readonly string[] = [],
    private readonly regionalFrame = false,
  ) {
    assertSessionIdentity(session);
    this.lookup = createFactorioDenseTopologyLookup(dictionary);
    this.slots = Array.from({ length: dictionary.slotIds.length }, () => null);
    this.devices = Array.from({ length: dictionary.deviceIds.length }, () => null);
    this.nodes = Array.from({ length: dictionary.nodeIds.length }, () => null);
    this.presentationIdentity = presentationIdentity ?? null;
    this.presentationMaps = this.createPresentationMaps(presentationIdentity);
    if (this.regionalFrame && presentationIdentity !== undefined) this.regionalMaps.set(presentationIdentity, this.presentationMaps);
    this.emittedDeviceCount = presentationIdentity === undefined || this.regionalFrame
      ? this.dictionary.deviceIds.length
      : new Set([...presentationIdentity.executionDeviceIds, ...operatingStatusDeviceIds]).size;
    for (const componentId of dictionary.componentIds) {
      this.transportComponentDomain[componentId] = null;
    }
  }

  private projectedSlots = new WeakMap<RuntimeTickSnapshot["slots"][string], RuntimeTickSnapshot["slots"][string]>();
  private projectedDevices = new WeakMap<RuntimeDeviceSnapshot, RuntimeDeviceSnapshot>();
  private projectedNodes = new WeakMap<RuntimeNodeSnapshot, RuntimeNodeSnapshot>();
  private lastRegionalEvents: {
    transfers: RuntimeTickSnapshot["transfers"];
    environments: RuntimeTickSnapshot["environments"];
    periodicRegions: FactorioDenseFrameDelta["periodicRegions"];
  } | null = null;

  public switchRegionalPresentation(identity: FactorioDensePresentationIdentity): void {
    if (!this.regionalFrame) throw new Error("Dense projection requires a regional frame.");
    this.presentationIdentity = identity;
    this.presentationMaps = this.prepareRegionalPresentation(identity);
    this.projectedSlots = new WeakMap();
    this.projectedDevices = new WeakMap();
    this.projectedNodes = new WeakMap();
    this.presentationRoutingKeys.clear();
    this.materializedSlots = null;
    this.materializedDevices = null;
    this.materializedNodes = null;
    this.materializedComponentDomain = null;
    this.materializedRoutingCursors = null;
    if (this.lastRegionalEvents !== null) {
      this.projectEvents(this.lastRegionalEvents.transfers, this.lastRegionalEvents.environments, this.lastRegionalEvents.periodicRegions);
    }
  }

  public prepareRegionalPresentation(identity: FactorioDensePresentationIdentity): FactorioDensePresentationMaps {
    const cached = this.regionalMaps.get(identity);
    if (cached !== undefined) return cached;
    const maps = this.createPresentationMaps(identity);
    this.regionalMaps.set(identity, maps);
    return maps;
  }

  private createPresentationMaps(presentationIdentity?: FactorioDensePresentationIdentity): FactorioDensePresentationMaps {
    const presentationSlotIndexes = createPresentationIndex(
      this.lookup.slotIndexById, presentationIdentity?.executionSlotIdByPresentationId,
    );
    const presentationDeviceIndexes = createPresentationIndex(
      this.lookup.deviceIndexById, presentationIdentity?.executionDeviceIdByPresentationId,
    );
    const presentationNodeIndexes = createPresentationIndex(
      this.lookup.nodeIndexById, presentationIdentity?.executionNodeIdByPresentationId,
    );
    const presentationDeviceIds = presentationIdentity === undefined
      ? null
      : new Set(presentationIdentity.topology.ordering.deviceOrder);
    const presentationSlotIds = presentationIdentity === undefined
      ? null
      : new Set(presentationIdentity.topology.ordering.slotOrder);
    const presentationNodeIds = presentationIdentity === undefined
      ? null
      : new Set(presentationIdentity.topology.ordering.nodeOrder);
    const presentationEdgeIds = presentationIdentity === undefined
      ? null
      : new Set(presentationIdentity.topology.ordering.edgeOrder);
    const presentationComponentIds = presentationIdentity === undefined
      ? null
      : new Set(Object.keys(presentationIdentity.topology.transportComponents));
    return {
      presentationSlotIndexes,
      presentationDeviceIndexes,
      presentationNodeIndexes,
      presentationDeviceIds,
      presentationSlotIds,
      presentationNodeIds,
      presentationEdgeIds,
      presentationComponentIds,
    };
  }

  public get tickNumber(): number | null {
    return this.initialized ? this.currentTickNumber : null;
  }

  public get frameSequence(): number {
    return this.currentFrameSequence;
  }

  public get standardTickRate(): number | null {
    return this.initialized ? this.currentStandardTickRate : null;
  }

  public get tickRate(): number | null {
    return this.initialized ? this.currentTickRate : null;
  }

  public get status(): RuntimeTickSnapshot["status"] | null {
    return this.initialized ? this.currentStatus : null;
  }

  public get debugData(): string | undefined {
    return this.currentDebugData;
  }

  public get totalPowerDemand(): number | null {
    return this.initialized ? this.currentTotalPowerDemand : null;
  }

  public get currentPowerGeneration(): number | null {
    return this.initialized ? this.currentPowerGenerationValue : null;
  }

  public get isPowerOutage(): boolean {
    return this.currentIsPowerOutage;
  }

  public get baseBatteryJoules(): number {
    return this.baseBatteryJoulesValue;
  }

  public get baseBatteryCapacity(): number {
    return this.baseBatteryCapacityValue;
  }

  public get batteryJoules(): number {
    return this.baseBatteryJoules;
  }

  public get batteryCapacity(): number {
    return this.baseBatteryCapacity;
  }

  public apply(delta: FactorioDenseFrameDelta): void {
    this.validateDelta(delta);
    this.commitDelta(delta);
  }

  public readRegionalTimelineCheckpoint(delta: FactorioDenseFrameDelta): FactorioDenseProjectionStore {
    if (!this.regionalFrame || this.presentationIdentity === null) throw new Error("Dense timeline preview requires a regional frame.");
    const preview = new FactorioDenseProjectionStore(this.dictionary, this.session, this.presentationIdentity, [], true);
    preview.currentFrameSequence = this.currentFrameSequence;
    preview.replaceCheckpoint(delta);
    // 时间轴检查点与主帧共享 Worker 消息序号，但不覆盖主播放状态。
    this.currentFrameSequence = preview.currentFrameSequence;
    return preview;
  }

  public replaceCheckpoint(delta: FactorioDenseFrameDelta): void {
    this.validateDelta(delta, { allowBackwards: true, requireFullCoverage: true });
    this.materializedSlots = null;
    this.materializedDevices = null;
    this.materializedNodes = null;
    this.materializedRoutingCursors = null;
    this.materializedComponentDomain = null;
    this.slots.fill(null);
    this.devices.fill(null);
    this.nodes.fill(null);
    for (const key of Object.keys(this.routingCursors)) delete this.routingCursors[key];
    for (const componentId of this.dictionary.componentIds) {
      this.transportComponentDomain[componentId] = null;
    }
    this.warehouseItems = null;
    this.warehouseStatsWindowReady = false;
    this.commitDelta(delta);
  }

  private commitDelta(delta: FactorioDenseFrameDelta): void {
    this.applySlotChanges(delta);
    this.applyDeviceChanges(delta);
    this.applyNodeChanges(delta);
    this.applyRoutingCursorChanges(delta);
    this.applyComponentChanges(delta);
    this.applyWarehouseChanges(delta);

    this.currentFrameSequence = delta.frameSequence;
    this.currentTickNumber = delta.tickNumber;
    this.currentStandardTickRate = delta.standardTickRate;
    this.currentTickRate = delta.tickRate;
    this.currentStatus = delta.status === FRAME_STATUS_INITIAL ? "initial" : "running";
    this.currentDebugData = delta.debugData;
    this.currentTotalPowerDemand = delta.totalPowerDemand;
    this.currentPowerGenerationValue = delta.currentPowerGeneration;
    this.currentIsPowerOutage = delta.isPowerOutage;
    this.baseBatteryJoulesValue = delta.baseBatteryJoules;
    this.baseBatteryCapacityValue = delta.baseBatteryCapacity;
    const decodedTransfers = decodeTransfers(delta, this.dictionary);
    this.diagnostics = delta.diagnostics.map((diagnostic) => ({ ...diagnostic }));
    const decodedGasDiffusions = decodeGasDiffusions(delta, this.dictionary);
    if (this.regionalFrame) {
      this.lastRegionalEvents = { transfers: decodedTransfers, environments: decodedGasDiffusions, periodicRegions: delta.periodicRegions };
    }
    this.projectEvents(decodedTransfers, decodedGasDiffusions, delta.periodicRegions);
    this.initialized = true;
  }

  private projectEvents(
    decodedTransfers: RuntimeTickSnapshot["transfers"],
    decodedGasDiffusions: RuntimeTickSnapshot["environments"],
    periodicRegions: FactorioDenseFrameDelta["periodicRegions"],
  ): void {
    this.transfers = this.presentationIdentity === null
      ? decodedTransfers
      : decodedTransfers.flatMap((transfer) => {
          const projected = projectFactorioDenseTransferSnapshot(
            this.presentationIdentity!,
            transfer,
          );
          return projected === null ? [] : [projected];
        });
    this.environments = this.presentationIdentity === null
      ? decodedGasDiffusions
      : decodedGasDiffusions.flatMap((diffusion) => {
          const projected = projectFactorioDenseGasDiffusionSnapshot(
            this.presentationIdentity!,
            diffusion,
          );
          return projected === null ? [] : [projected];
        });
    this.periodicRegions = this.presentationIdentity === null
      ? periodicRegions.map(region => ({ ...region, gridRect: { ...region.gridRect } }))
      : periodicRegions.flatMap((region) => {
          const projected = projectFactorioDensePeriodicRegionSnapshot(
            this.presentationIdentity!,
            region,
          );
          return projected === null ? [] : [projected];
        });
  }

  public getSlot(slotId: string): RuntimeTickSnapshot["slots"][string] | null {
    // AI-REMOVED 2026-09-25:
    // Reason: 将固定的可见性检查和两次 ID 查找合成为一次公开 ID 索引查找。
    // Trigger: Dense 性能退化；设备报告逐槽调用本方法。
    // Evidence: CPU profile after-index-cache；映射仅依赖当前 projection 的 identity 与 dictionary。
    // Replacement: presentationSlotIndexes，由构造函数一次生成。
    // Risk: Low；索引只含可见 ID，外部基地槽位仍返回 null。
    // Human Review: Required
    //
    // Original code:
    // if (this.presentationSlotIds !== null && !this.presentationSlotIds.has(slotId)) {
    //   return null;
    // }
    // const executionSlotId = this.presentationIdentity
    //   ?.executionSlotIdByPresentationId.get(slotId) ?? slotId;
    // const index = this.lookup.slotIndexById.get(executionSlotId);
    const index = this.presentationMaps.presentationSlotIndexes.get(slotId);
    const value = index === undefined ? null : this.slots[index] ?? null;
    if (value === null || !this.regionalFrame || this.presentationIdentity === null) return value;
    const cached = this.projectedSlots.get(value);
    if (cached !== undefined) return cached;
    const projected = projectFactorioDenseSlotSnapshot(this.presentationIdentity, value.slotId, value);
    if (projected !== null) this.projectedSlots.set(value, projected);
    return projected;
  }

  public getDevice(deviceId: string): RuntimeDeviceSnapshot | null {
    // AI-REMOVED 2026-09-25:
    // Reason: 固定身份映射无需逐设备重复解析。
    // Trigger: Dense 性能优化。
    // Evidence: identity 与 dictionary 在 projection 生命周期内固定。
    // Replacement: presentationDeviceIndexes。
    // Risk: Low；远端状态查询仍使用 getOperatingStatusDevice 的执行索引。
    // Human Review: Required
    //
    // Original code:
    // if (this.presentationDeviceIds !== null && !this.presentationDeviceIds.has(deviceId)) {
    //   return null;
    // }
    // const executionDeviceId = this.presentationIdentity
    //   ?.executionDeviceIdByPresentationId.get(deviceId) ?? deviceId;
    // const index = this.lookup.deviceIndexById.get(executionDeviceId);
    const index = this.presentationMaps.presentationDeviceIndexes.get(deviceId);
    const value = index === undefined ? null : this.devices[index] ?? null;
    if (value === null || !this.regionalFrame || this.presentationIdentity === null) return value;
    const cached = this.projectedDevices.get(value);
    if (cached !== undefined) return cached;
    const projected = projectFactorioDenseDeviceSnapshot(this.presentationIdentity, value.deviceId, value);
    if (projected !== null) this.projectedDevices.set(value, projected);
    return projected;
  }

  public getOperatingStatusDevice(deviceId: string): RuntimeDeviceSnapshot | null {
    const index = this.lookup.deviceIndexById.get(deviceId);
    return index === undefined ? null : this.devices[index] ?? null;
  }

  public getNode(nodeId: string): RuntimeNodeSnapshot | null {
    // AI-REMOVED 2026-09-25:
    // Reason: 固定身份映射无需逐节点重复解析。
    // Trigger: Dense 性能优化。
    // Evidence: identity 与 dictionary 在 projection 生命周期内固定。
    // Replacement: presentationNodeIndexes。
    // Risk: Low；索引只含可见节点。
    // Human Review: Required
    //
    // Original code:
    // if (this.presentationNodeIds !== null && !this.presentationNodeIds.has(nodeId)) {
    //   return null;
    // }
    // const executionNodeId = this.presentationIdentity
    //   ?.executionNodeIdByPresentationId.get(nodeId) ?? nodeId;
    // const index = this.lookup.nodeIndexById.get(executionNodeId);
    const index = this.presentationMaps.presentationNodeIndexes.get(nodeId);
    const value = index === undefined ? null : this.nodes[index] ?? null;
    if (value === null || !this.regionalFrame || this.presentationIdentity === null) return value;
    const cached = this.projectedNodes.get(value);
    if (cached !== undefined) return cached;
    const projected = projectFactorioDenseNodeSnapshot(this.presentationIdentity, value.nodeId, value);
    if (projected !== null) this.projectedNodes.set(value, projected);
    return projected;
  }

  public getTransportComponentItemType(componentId: string): string | null {
    if (
      this.presentationMaps.presentationComponentIds !== null
      && !this.presentationMaps.presentationComponentIds.has(componentId)
    ) {
      return null;
    }
    const executionComponentId = this.presentationIdentity
      ?.executionComponentIdByPresentationId.get(componentId) ?? componentId;
    return this.transportComponentDomain[executionComponentId] ?? null;
  }

  public getTransfers(): RuntimeTickSnapshot["transfers"] {
    return this.presentationMaps.presentationEdgeIds === null
      ? this.transfers
      : this.transfers.filter((transfer) => this.presentationMaps.presentationEdgeIds!.has(transfer.edgeId));
  }

  public getDiagnostics(): RuntimeTickSnapshot["diagnostics"] {
    return this.diagnostics;
  }

  public getGasDiffusions(): RuntimeTickSnapshot["environments"] {
    return this.presentationMaps.presentationDeviceIds === null
      ? this.environments
      : this.environments.filter((diffusion) =>
          this.presentationMaps.presentationDeviceIds!.has(diffusion.sourceDeviceId)
        );
  }

  public getPeriodicRegions(): readonly RuntimePeriodicRegionSnapshot[] {
    return this.periodicRegions;
  }

  public getWarehouseStats(): RuntimeTickSnapshot["warehouseStats"] {
    return this.warehouseItems === null
      ? null
      : {
          items: this.warehouseItems,
          statsWindowReady: this.warehouseStatsWindowReady,
        };
  }

  public materializeSnapshot(): RuntimeTickSnapshot {
    if (!this.initialized) {
      throw new Error("Dense projection store has not received an initial frame.");
    }

    return {
      topologyId: this.presentationIdentity?.topology.topologyId ?? this.dictionary.topologyId,
      documentHash: this.presentationIdentity?.topology.documentHash ?? this.dictionary.documentHash,
      tickNumber: this.currentTickNumber,
      standardTickRate: this.currentStandardTickRate,
      tickRate: this.currentTickRate,
      status: this.currentStatus,
      ...(this.currentDebugData === undefined ? {} : { debugData: this.currentDebugData }),
      totalPowerDemand: this.currentTotalPowerDemand,
      currentPowerGeneration: this.currentPowerGenerationValue,
      isPowerOutage: this.currentIsPowerOutage,
      baseBatteryJoules: this.baseBatteryJoulesValue,
      baseBatteryCapacity: this.baseBatteryCapacityValue,
      slots: this.materializedSlots ??= (this.presentationIdentity === null
        ? materializeIndexedRecord(
            this.dictionary.slotIds,
            this.slots,
            "slot",
            this.presentationMaps.presentationSlotIds,
          )
        : materializeProjectedIndexedRecord({
            presentationIds: this.presentationIdentity.topology.ordering.slotOrder,
            indexByPresentationId: this.presentationMaps.presentationSlotIndexes,
            values: this.slots,
            project: this.regionalFrame ? (id) => this.getSlot(id) : undefined,
            kind: "slot",
          })),
      devices: this.materializedDevices ??= (this.presentationIdentity === null
        ? materializeIndexedRecord(
            this.dictionary.deviceIds,
            this.devices,
            "device",
            this.presentationMaps.presentationDeviceIds,
          )
        : materializeProjectedIndexedRecord({
            presentationIds: this.presentationIdentity.topology.ordering.deviceOrder,
            indexByPresentationId: this.presentationMaps.presentationDeviceIndexes,
            values: this.devices,
            project: this.regionalFrame ? (id) => this.getDevice(id) : undefined,
            kind: "device",
          })),
      nodes: this.materializedNodes ??= (this.presentationIdentity === null
        ? materializeIndexedRecord(
            this.dictionary.nodeIds,
            this.nodes,
            "node",
            this.presentationMaps.presentationNodeIds,
          )
        : materializeProjectedIndexedRecord({
            presentationIds: this.presentationIdentity.topology.ordering.nodeOrder,
            indexByPresentationId: this.presentationMaps.presentationNodeIndexes,
            values: this.nodes,
            project: this.regionalFrame ? (id) => this.getNode(id) : undefined,
            kind: "node",
          })),
      transfers: this.getTransfers().map((transfer) => ({ ...transfer })),
      routingCursors: this.materializedRoutingCursors ??= (this.presentationIdentity === null
        ? filterRecordByDevicePrefix(this.routingCursors, this.presentationMaps.presentationDeviceIds)
        : projectRoutingCursorRecord(
            this.routingCursors,
            this.presentationIdentity,
            this.presentationRoutingKeys,
          )),
      transportComponentDomain: this.materializedComponentDomain ??= (this.presentationIdentity === null
        ? filterRecordByKey(this.transportComponentDomain, this.presentationMaps.presentationComponentIds)
        : projectTransportComponentRecord(
            this.transportComponentDomain,
            this.presentationIdentity,
          )),
      diagnostics: this.diagnostics.map((diagnostic) => ({ ...diagnostic })),
      environments: this.getGasDiffusions().map((diffusion) => ({
        ...diffusion,
        gridRect: { ...diffusion.gridRect },
      })),
      periodicRegions: this.getPeriodicRegions().map((region) => ({
        ...region,
        gridRect: { ...region.gridRect },
      })),
      warehouseStats: this.warehouseItems === null
        ? null
        : {
            items: Object.fromEntries(
              Object.entries(this.warehouseItems).map(([itemId, value]) => [
                itemId,
                { ...value },
              ]),
            ),
            statsWindowReady: this.warehouseStatsWindowReady,
          },
    };
  }

  private validateDelta(
    delta: FactorioDenseFrameDelta,
    options: {
      readonly allowBackwards?: boolean;
      readonly requireFullCoverage?: boolean;
    } = {},
  ): void {
    if (delta.protocolVersion !== FACTORIO_DENSE_SIMULATION_PROTOCOL_VERSION) {
      throw new Error(`Unsupported dense simulation protocol ${delta.protocolVersion}.`);
    }
    if (
      delta.sessionId !== this.session.sessionId
      || delta.topologyVersion !== this.session.topologyVersion
    ) {
      throw new Error("Dense projection session identity mismatch.");
    }
    if (
      delta.topologyId !== this.dictionary.topologyId
      || delta.documentHash !== this.dictionary.documentHash
    ) {
      throw new Error("Dense projection topology identity mismatch.");
    }
    if (delta.frameSequence !== this.currentFrameSequence + 1) {
      throw new Error(
        `Dense projection expected frame ${this.currentFrameSequence + 1}, received ${delta.frameSequence}.`,
      );
    }
    if (!Number.isSafeInteger(delta.tickNumber) || delta.tickNumber < 0) {
      throw new Error(`Dense projection received invalid tick ${delta.tickNumber}.`);
    }
    if (
      !Number.isSafeInteger(delta.fromTickNumber)
      || delta.fromTickNumber < 0
      || delta.fromTickNumber > delta.tickNumber
    ) {
      throw new Error(
        `Dense projection received invalid tick range ${delta.fromTickNumber}..${delta.tickNumber}.`,
      );
    }
    if (this.initialized && !options.allowBackwards && delta.tickNumber < this.currentTickNumber) {
      throw new Error(
        `Dense projection cannot move backwards from tick ${this.currentTickNumber} to ${delta.tickNumber}.`,
      );
    }
    assertParallelLengths(
      delta.changedSlotIndexes.length,
      delta.changedSlotItemIndexes.length,
      "slot item indexes",
    );
    assertParallelLengths(
      delta.changedSlotIndexes.length * 2,
      delta.changedSlotNumbers.length,
      "slot numbers",
    );
    assertParallelLengths(
      delta.changedSlotIndexes.length,
      delta.changedSlotFlags.length,
      "slot flags",
    );
    assertParallelLengths(
      delta.changedDeviceIndexes.length,
      delta.changedDevices.length,
      "devices",
    );
    assertParallelLengths(delta.changedNodeIndexes.length, delta.changedNodes.length, "nodes");
    assertParallelLengths(
      delta.routingCursorKeys.length,
      delta.routingCursorValues.length,
      "routing cursors",
    );
    assertParallelLengths(
      delta.changedComponentIndexes.length,
      delta.changedComponentItemIndexes.length,
      "component domains",
    );
    assertParallelLengths(
      delta.transferEdgeIndexes.length,
      delta.transferSourceSlotIndexes.length,
      "transfer source slots",
    );
    assertParallelLengths(
      delta.transferEdgeIndexes.length,
      delta.transferTargetSlotIndexes.length,
      "transfer target slots",
    );
    assertParallelLengths(
      delta.transferEdgeIndexes.length,
      delta.transferItemIndexes.length,
      "transfer items",
    );
    assertParallelLengths(
      delta.transferEdgeIndexes.length,
      delta.transferAmounts.length,
      "transfer amounts",
    );
    assertParallelLengths(
      delta.gasSourceDeviceIndexes.length,
      delta.gasItemIndexes.length,
      "gas items",
    );
    assertParallelLengths(delta.gasSourceDeviceIndexes.length, delta.gasRangeIds.length, "gas range IDs");
    assertParallelLengths(delta.gasSourceDeviceIndexes.length, delta.gasRotations.length, "gas rotations");
    assertParallelLengths(
      delta.gasSourceDeviceIndexes.length * 4,
      delta.gasGridRects.length,
      "gas grid rects",
    );
    assertParallelLengths(
      delta.changedWarehouseItemIndexes.length * 4,
      delta.changedWarehouseItemNumbers.length,
      "warehouse numbers",
    );
    assertParallelLengths(
      delta.changedWarehouseItemIndexes.length,
      delta.changedWarehouseItemFlags.length,
      "warehouse flags",
    );
    assertUniqueIndexes(delta.changedSlotIndexes, this.dictionary.slotIds.length, "slot");
    assertUniqueIndexes(delta.changedDeviceIndexes, this.dictionary.deviceIds.length, "device");
    assertUniqueIndexes(delta.changedNodeIndexes, this.dictionary.nodeIds.length, "node");
    assertUniqueIndexes(
      delta.changedComponentIndexes,
      this.dictionary.componentIds.length,
      "component",
    );
    assertUniqueIndexes(
      delta.changedWarehouseItemIndexes,
      this.dictionary.itemIds.length,
      "warehouse item",
    );
    assertUniqueIndexes(
      delta.removedWarehouseItemIndexes,
      this.dictionary.itemIds.length,
      "removed warehouse item",
    );

    if (!this.initialized || options.requireFullCoverage === true) {
      assertInitialFrameCoverage(
        delta.changedSlotIndexes,
        (this.regionalFrame ? undefined : this.presentationMaps.presentationSlotIds?.size) ?? this.dictionary.slotIds.length,
        "slots",
      );
      assertInitialFrameCoverage(
        delta.changedDeviceIndexes,
        this.emittedDeviceCount,
        "devices",
      );
      assertInitialFrameCoverage(
        delta.changedNodeIndexes,
        (this.regionalFrame ? undefined : this.presentationMaps.presentationNodeIds?.size) ?? this.dictionary.nodeIds.length,
        "nodes",
      );
      assertInitialFrameCoverage(
        delta.changedComponentIndexes,
        this.dictionary.componentIds.length,
        "components",
      );
    }

    for (let offset = 0; offset < delta.changedSlotIndexes.length; offset += 1) {
      assertOptionalDictionaryIndex(
        delta.changedSlotItemIndexes[offset]!,
        this.dictionary.itemIds.length,
        "slot item",
      );
      assertFiniteNonNegative(delta.changedSlotNumbers[offset * 2]!, "slot count");
      assertFiniteNonNegative(delta.changedSlotNumbers[offset * 2 + 1]!, "slot reserved");
    }
    for (let offset = 0; offset < delta.changedDeviceIndexes.length; offset += 1) {
      const deviceIndex = delta.changedDeviceIndexes[offset]!;
      const expectedId = this.dictionary.deviceIds[deviceIndex]!;
      const value = delta.changedDevices[offset]!;
      if (value.deviceId !== expectedId) {
        throw new Error(
          `Dense device delta id mismatch at ${deviceIndex}: expected "${expectedId}", received "${value.deviceId}".`,
        );
      }
    }
    for (let offset = 0; offset < delta.changedNodeIndexes.length; offset += 1) {
      const nodeIndex = delta.changedNodeIndexes[offset]!;
      const expectedId = this.dictionary.nodeIds[nodeIndex]!;
      const value = delta.changedNodes[offset]!;
      if (value.nodeId !== expectedId) {
        throw new Error(
          `Dense node delta id mismatch at ${nodeIndex}: expected "${expectedId}", received "${value.nodeId}".`,
        );
      }
    }
    for (const itemIndex of delta.changedComponentItemIndexes) {
      assertOptionalDictionaryIndex(
        itemIndex,
        this.dictionary.itemIds.length,
        "component item",
      );
    }
    assertRoutingCursorDelta(delta);
    assertTransferDelta(delta, this.dictionary);
    assertGasDelta(delta, this.dictionary);
    assertWarehouseDelta(delta, this.dictionary);
    assertFiniteNonNegative(delta.totalPowerDemand, "total power demand");
    assertFinitePositive(delta.standardTickRate, "standard tick rate");
    assertFinitePositive(delta.tickRate, "tick rate");
    assertFiniteNonNegative(delta.currentPowerGeneration, "current power generation");
    assertFiniteNonNegative(delta.baseBatteryJoules, "base battery joules");
    assertFiniteNonNegative(delta.baseBatteryCapacity, "base battery capacity");
  }

  private applySlotChanges(delta: FactorioDenseFrameDelta): void {
    if (delta.changedSlotIndexes.length > 0) this.materializedSlots = null;
    for (let offset = 0; offset < delta.changedSlotIndexes.length; offset += 1) {
      const slotIndex = delta.changedSlotIndexes[offset]!;
      const slotId = requireArrayEntry(this.dictionary.slotIds, slotIndex, "slot");
      const itemIndex = delta.changedSlotItemIndexes[offset]!;
      this.slots[slotIndex] = {
        slotId,
        itemType: itemIndex === FACTORIO_DENSE_INDEX_NONE
          ? null
          : requireArrayEntry(this.dictionary.itemIds, itemIndex, "item"),
        count: delta.changedSlotNumbers[offset * 2]!,
        reserved: delta.changedSlotNumbers[offset * 2 + 1]!,
        ignoreStock: (delta.changedSlotFlags[offset]! & SLOT_FLAG_IGNORE_STOCK) !== 0,
      };
      if (!this.regionalFrame && this.presentationIdentity !== null) {
        this.slots[slotIndex] = projectFactorioDenseSlotSnapshot(
          this.presentationIdentity,
          slotId,
          this.slots[slotIndex]!,
        ) ?? this.slots[slotIndex];
      }
    }
  }

  private applyDeviceChanges(delta: FactorioDenseFrameDelta): void {
    if (delta.changedDeviceIndexes.length > 0) this.materializedDevices = null;
    for (let offset = 0; offset < delta.changedDeviceIndexes.length; offset += 1) {
      const deviceIndex = delta.changedDeviceIndexes[offset]!;
      const expectedId = requireArrayEntry(this.dictionary.deviceIds, deviceIndex, "device");
      const value = delta.changedDevices[offset]!;
      if (value.deviceId !== expectedId) {
        throw new Error(
          `Dense device delta id mismatch at ${deviceIndex}: expected "${expectedId}", received "${value.deviceId}".`,
        );
      }
      this.devices[deviceIndex] = this.regionalFrame || this.presentationIdentity === null
        ? value
        : projectFactorioDenseDeviceSnapshot(this.presentationIdentity, expectedId, value) ?? value;
    }
  }

  private applyNodeChanges(delta: FactorioDenseFrameDelta): void {
    if (delta.changedNodeIndexes.length > 0) this.materializedNodes = null;
    for (let offset = 0; offset < delta.changedNodeIndexes.length; offset += 1) {
      const nodeIndex = delta.changedNodeIndexes[offset]!;
      const expectedId = requireArrayEntry(this.dictionary.nodeIds, nodeIndex, "node");
      const value = delta.changedNodes[offset]!;
      if (value.nodeId !== expectedId) {
        throw new Error(
          `Dense node delta id mismatch at ${nodeIndex}: expected "${expectedId}", received "${value.nodeId}".`,
        );
      }
      this.nodes[nodeIndex] = this.regionalFrame || this.presentationIdentity === null
        ? value
        : projectFactorioDenseNodeSnapshot(this.presentationIdentity, expectedId, value) ?? value;
    }
  }

  private applyRoutingCursorChanges(delta: FactorioDenseFrameDelta): void {
    if (delta.routingCursorKeys.length > 0 || delta.removedRoutingCursorKeys.length > 0) {
      this.materializedRoutingCursors = null;
    }
    for (const key of delta.removedRoutingCursorKeys) {
      delete this.routingCursors[key];
    }
    for (let offset = 0; offset < delta.routingCursorKeys.length; offset += 1) {
      this.routingCursors[delta.routingCursorKeys[offset]!] = delta.routingCursorValues[offset]!;
    }
  }

  private applyComponentChanges(delta: FactorioDenseFrameDelta): void {
    if (delta.changedComponentIndexes.length > 0) this.materializedComponentDomain = null;
    for (let offset = 0; offset < delta.changedComponentIndexes.length; offset += 1) {
      const componentId = requireArrayEntry(
        this.dictionary.componentIds,
        delta.changedComponentIndexes[offset]!,
        "component",
      );
      const itemIndex = delta.changedComponentItemIndexes[offset]!;
      this.transportComponentDomain[componentId] = itemIndex === FACTORIO_DENSE_INDEX_NONE
        ? null
        : requireArrayEntry(this.dictionary.itemIds, itemIndex, "item");
    }
  }

  private applyWarehouseChanges(delta: FactorioDenseFrameDelta): void {
    if (delta.warehouseMode === WAREHOUSE_UNCHANGED) {
      return;
    }
    if (delta.warehouseMode === WAREHOUSE_CLEARED) {
      this.warehouseItems = null;
      this.warehouseStatsWindowReady = false;
      return;
    }
    if (this.warehouseItems === null) {
      this.warehouseItems = {};
    }
    for (const itemIndex of delta.removedWarehouseItemIndexes) {
      delete this.warehouseItems[requireArrayEntry(this.dictionary.itemIds, itemIndex, "item")];
    }
    for (let offset = 0; offset < delta.changedWarehouseItemIndexes.length; offset += 1) {
      const itemId = requireArrayEntry(
        this.dictionary.itemIds,
        delta.changedWarehouseItemIndexes[offset]!,
        "item",
      );
      const numberOffset = offset * 4;
      this.warehouseItems[itemId] = {
        producedPerMinute: delta.changedWarehouseItemNumbers[numberOffset]!,
        consumedPerMinute: delta.changedWarehouseItemNumbers[numberOffset + 1]!,
        warehouseCount: delta.changedWarehouseItemNumbers[numberOffset + 2]!,
        lastChangedTick: delta.changedWarehouseItemNumbers[numberOffset + 3]!,
        infinite: delta.changedWarehouseItemFlags[offset] !== 0,
      };
    }
    this.warehouseStatsWindowReady = delta.warehouseStatsWindowReady;
  }
}

export function collectFactorioDenseFrameTransferables(delta: FactorioDenseFrameDelta): readonly ArrayBuffer[] {
  return [
    delta.changedSlotIndexes,
    delta.changedSlotItemIndexes,
    delta.changedSlotNumbers,
    delta.changedSlotFlags,
    delta.changedDeviceIndexes,
    delta.changedNodeIndexes,
    delta.routingCursorValues,
    delta.changedComponentIndexes,
    delta.changedComponentItemIndexes,
    delta.transferEdgeIndexes,
    delta.transferSourceSlotIndexes,
    delta.transferTargetSlotIndexes,
    delta.transferItemIndexes,
    delta.transferAmounts,
    delta.gasSourceDeviceIndexes,
    delta.gasItemIndexes,
    delta.gasGridRects,
    delta.gasRotations,
    delta.changedWarehouseItemIndexes,
    delta.changedWarehouseItemNumbers,
    delta.changedWarehouseItemFlags,
    delta.removedWarehouseItemIndexes,
  ].map((view) => requireTransferableArrayBuffer(view));
}

function requireTransferableArrayBuffer(view: ArrayBufferView): ArrayBuffer {
  if (!(view.buffer instanceof ArrayBuffer)) {
    throw new Error("Dense simulation protocol does not support SharedArrayBuffer.");
  }
  return view.buffer;
}

function encodeWarehouseDelta(
  snapshot: RuntimeTickSnapshot,
  previous: RuntimeTickSnapshot | null,
  lookup: FactorioDenseTopologyLookup,
): Pick<
  FactorioDenseFrameDelta,
  | "warehouseMode"
  | "warehouseStatsWindowReady"
  | "changedWarehouseItemIndexes"
  | "changedWarehouseItemNumbers"
  | "changedWarehouseItemFlags"
  | "removedWarehouseItemIndexes"
> {
  if (snapshot.warehouseStats === null) {
    return {
      warehouseMode: previous?.warehouseStats === null ? WAREHOUSE_UNCHANGED : WAREHOUSE_CLEARED,
      warehouseStatsWindowReady: false,
      changedWarehouseItemIndexes: new Uint32Array(),
      changedWarehouseItemNumbers: new Float64Array(),
      changedWarehouseItemFlags: new Uint8Array(),
      removedWarehouseItemIndexes: new Uint32Array(),
    };
  }

  const changedItemIndexes: number[] = [];
  const changedItemNumbers: number[] = [];
  const changedItemFlags: number[] = [];
  const warehouseEntries = Object.entries(snapshot.warehouseStats.items)
    .sort(([leftId], [rightId]) => compareStableIds(leftId, rightId));
  for (const [itemId, stats] of warehouseEntries) {
    if (areWarehouseItemStatsEqual(stats, previous?.warehouseStats?.items[itemId])) {
      continue;
    }
    const itemIndex = lookup.itemIndexById.get(itemId);
    if (itemIndex === undefined) {
      throw new Error(`Dense warehouse delta cannot resolve item id "${itemId}".`);
    }
    changedItemIndexes.push(itemIndex);
    changedItemNumbers.push(
      stats.producedPerMinute,
      stats.consumedPerMinute,
      stats.warehouseCount,
      stats.lastChangedTick,
    );
    changedItemFlags.push(stats.infinite ? 1 : 0);
  }

  const removedItemIndexes: number[] = [];
  if (previous?.warehouseStats !== null && previous?.warehouseStats !== undefined) {
    for (const itemId of Object.keys(previous.warehouseStats.items).sort(compareStableIds)) {
      if (snapshot.warehouseStats.items[itemId] !== undefined) {
        continue;
      }
      const itemIndex = lookup.itemIndexById.get(itemId);
      if (itemIndex === undefined) {
        throw new Error(`Dense warehouse delta cannot resolve removed item id "${itemId}".`);
      }
      removedItemIndexes.push(itemIndex);
    }
  }

  const windowChanged = previous?.warehouseStats?.statsWindowReady
    !== snapshot.warehouseStats.statsWindowReady;
  const changed = previous?.warehouseStats === null
    || previous?.warehouseStats === undefined
    || windowChanged
    || changedItemIndexes.length > 0
    || removedItemIndexes.length > 0;
  return {
    warehouseMode: changed ? WAREHOUSE_PATCHED : WAREHOUSE_UNCHANGED,
    warehouseStatsWindowReady: snapshot.warehouseStats.statsWindowReady,
    changedWarehouseItemIndexes: Uint32Array.from(changedItemIndexes),
    changedWarehouseItemNumbers: Float64Array.from(changedItemNumbers),
    changedWarehouseItemFlags: Uint8Array.from(changedItemFlags),
    removedWarehouseItemIndexes: Uint32Array.from(removedItemIndexes),
  };
}

function decodeTransfers(
  delta: FactorioDenseFrameDelta,
  dictionary: FactorioDenseTopologyDictionary,
): RuntimeTickSnapshot["transfers"] {
  return Array.from({ length: delta.transferEdgeIndexes.length }, (_, offset) => ({
    edgeId: requireArrayEntry(dictionary.edgeIds, delta.transferEdgeIndexes[offset]!, "edge"),
    sourceSlotId: requireArrayEntry(
      dictionary.slotIds,
      delta.transferSourceSlotIndexes[offset]!,
      "slot",
    ),
    targetSlotId: requireArrayEntry(
      dictionary.slotIds,
      delta.transferTargetSlotIndexes[offset]!,
      "slot",
    ),
    itemType: requireArrayEntry(
      dictionary.itemIds,
      delta.transferItemIndexes[offset]!,
      "item",
    ),
    amount: delta.transferAmounts[offset]!,
  }));
}

function decodeGasDiffusions(
  delta: FactorioDenseFrameDelta,
  dictionary: FactorioDenseTopologyDictionary,
): RuntimeTickSnapshot["environments"] {
  return Array.from({ length: delta.gasSourceDeviceIndexes.length }, (_, offset) => ({
    sourceDeviceId: requireArrayEntry(
      dictionary.deviceIds,
      delta.gasSourceDeviceIndexes[offset]!,
      "device",
    ),
    itemId: requireArrayEntry(dictionary.itemIds, delta.gasItemIndexes[offset]!, "item"),
    rangeId: delta.gasRangeIds[offset]!,
    rotation: delta.gasRotations[offset]! as GridRotation,
    gridRect: {
      x: delta.gasGridRects[offset * 4]!,
      y: delta.gasGridRects[offset * 4 + 1]!,
      width: delta.gasGridRects[offset * 4 + 2]!,
      height: delta.gasGridRects[offset * 4 + 3]!,
    },
  }));
}

function materializeIndexedRecord<T>(
  ids: readonly string[],
  values: readonly (T | null)[],
  kind: string,
  presentationIds: ReadonlySet<string> | null = null,
): Record<string, T> {
  const result: Record<string, T> = {};
  for (let index = 0; index < ids.length; index += 1) {
    const id = ids[index]!;
    if (presentationIds !== null && !presentationIds.has(id)) continue;
    const value = values[index];
    if (value === null || value === undefined) {
      throw new Error(`Dense projection has no ${kind} value for "${id}".`);
    }
    result[id] = value;
  }
  return result;
}

function createPresentationIndex(
  executionIndexById: ReadonlyMap<string, number>,
  executionIdByPresentationId: ReadonlyMap<string, string> | undefined,
): ReadonlyMap<string, number> {
  if (executionIdByPresentationId === undefined) return executionIndexById;
  const indexes = new Map<string, number>();
  for (const [presentationId, executionId] of executionIdByPresentationId) {
    const index = executionIndexById.get(executionId);
    if (index !== undefined) indexes.set(presentationId, index);
  }
  return indexes;
}

function materializeProjectedIndexedRecord<T>(options: {
  readonly presentationIds: readonly string[];
  readonly indexByPresentationId: ReadonlyMap<string, number>;
  readonly project: ((id: string) => T | null) | undefined;
  readonly values: readonly (T | null)[];
  readonly kind: string;
}): Record<string, T> {
  // AI-REMOVED 2026-09-25:
  // Reason: 拓扑 ID 索引在投影生命周期内固定，不应在每次物化槽、设备和节点时重建。
  // Trigger: Dense 性能退化调查。
  // Evidence: materializeSnapshot 每帧调用本函数三次；FactorioDenseProjectionStore.lookup 已持有相同索引。
  // Replacement: options.executionIndexById 复用 FactorioDenseProjectionStore.lookup。
  // AI-CORRECTION 2026-09-25: 进一步在构造时合成为 indexByPresentationId，逐帧只查一次索引。
  // Risk: Low；索引随新投影构造，拓扑切换不共享旧索引。
  // Human Review: Required
  //
  // Original code:
  // const executionIndexById = new Map(
  //   options.executionIds.map((id, index) => [id, index] as const),
  // );
  const result: Record<string, T> = {};
  for (const presentationId of options.presentationIds) {
    // AI-REMOVED 2026-09-25:
    // Reason: 两级固定身份映射已在投影构造时合并。
    // Trigger: Dense 快照物化性能优化。
    // Evidence: CPU profile after-index-cache 中本函数占 2.68 秒。
    // Replacement: options.indexByPresentationId。
    // Risk: Low
    // Human Review: Required
    //
    // Original code:
    // const executionId = options.executionIdByPresentationId.get(presentationId);
    // const executionIndex = executionId === undefined
    //   ? undefined
    //   : executionIndexById.get(executionId);
    const executionIndex = options.indexByPresentationId.get(presentationId);
    const value = options.project !== undefined ? options.project(presentationId)
      : executionIndex === undefined ? undefined : options.values[executionIndex];
    if (value === null || value === undefined) {
      throw new Error(
        `Dense projection has no ${options.kind} value for "${presentationId}".`,
      );
    }
    result[presentationId] = value;
  }
  return result;
}

function projectRoutingCursorRecord<T>(
  values: Readonly<Record<string, T>>,
  identity: FactorioDensePresentationIdentity,
  presentationKeys: Map<string, string | null>,
): Record<string, T> {
  const result: Record<string, T> = {};
  for (const executionKey of Object.keys(values)) {
    let presentationKey = presentationKeys.get(executionKey);
    if (presentationKey === undefined) {
      presentationKey = projectFactorioDenseRoutingKey(identity, executionKey);
      presentationKeys.set(executionKey, presentationKey);
    }
    if (presentationKey !== null) result[presentationKey] = values[executionKey]!;
  }
  return result;
}

function projectTransportComponentRecord<T>(
  values: Readonly<Record<string, T>>,
  identity: FactorioDensePresentationIdentity,
): Record<string, T> {
  return Object.fromEntries(
    [...identity.executionComponentIdByPresentationId].map(
      ([presentationId, executionId]) => [presentationId, values[executionId]] as const,
    ).filter((entry): entry is readonly [string, T] => entry[1] !== undefined),
  );
}

function filterRecordByKey<T>(
  values: Readonly<Record<string, T>>,
  presentationIds: ReadonlySet<string> | null,
): Record<string, T> {
  return presentationIds === null
    ? { ...values }
    : Object.fromEntries(
        Object.entries(values).filter(([key]) => presentationIds.has(key)),
      );
}

function filterRecordByDevicePrefix<T>(
  values: Readonly<Record<string, T>>,
  presentationDeviceIds: ReadonlySet<string> | null,
): Record<string, T> {
  if (presentationDeviceIds === null) return { ...values };
  return Object.fromEntries(Object.entries(values).filter(([key]) =>
    [...presentationDeviceIds].some((deviceId) => key.startsWith(`${deviceId}:node:`))
  ));
}

function requireArrayEntry<T>(
  values: readonly T[],
  index: number,
  kind: string,
): T {
  if (!Number.isSafeInteger(index) || index < 0 || index >= values.length) {
    throw new Error(`Dense ${kind} index ${index} is outside [0, ${Math.max(0, values.length - 1)}].`);
  }
  return values[index]!;
}

function assertParallelLengths(expected: number, actual: number, label: string): void {
  if (expected !== actual) {
    throw new Error(`Dense frame ${label} length ${actual} does not match ${expected}.`);
  }
}

function assertSessionIdentity(session: {
  readonly sessionId: string;
  readonly topologyVersion: number;
}): void {
  if (session.sessionId.length === 0) {
    throw new Error("Dense simulation session id cannot be empty.");
  }
  if (!Number.isSafeInteger(session.topologyVersion) || session.topologyVersion < 1) {
    throw new Error(
      `Dense simulation topology version must be a positive safe integer; received ${session.topologyVersion}.`,
    );
  }
}

function assertUniqueIndexes(
  indexes: Uint32Array,
  capacity: number,
  kind: string,
): void {
  const seen = new Uint8Array(capacity);
  for (const index of indexes) {
    assertDictionaryIndex(index, capacity, kind);
    if (seen[index] !== 0) {
      throw new Error(`Dense frame contains duplicate ${kind} index ${index}.`);
    }
    seen[index] = 1;
  }
}

function assertInitialFrameCoverage(
  indexes: Uint32Array,
  capacity: number,
  kind: string,
): void {
  if (indexes.length !== capacity) {
    throw new Error(
      `Dense initial frame must contain all ${capacity} ${kind}; received ${indexes.length}.`,
    );
  }
}

function assertOptionalDictionaryIndex(index: number, capacity: number, kind: string): void {
  if (index === FACTORIO_DENSE_INDEX_NONE) {
    return;
  }
  assertDictionaryIndex(index, capacity, kind);
}

function assertDictionaryIndex(index: number, capacity: number, kind: string): void {
  if (!Number.isSafeInteger(index) || index < 0 || index >= capacity) {
    throw new Error(
      `Dense ${kind} index ${index} is outside [0, ${Math.max(0, capacity - 1)}].`,
    );
  }
}

function assertFiniteNonNegative(value: number, label: string): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`Dense frame ${label} must be finite and non-negative; received ${value}.`);
  }
}

function assertFinitePositive(value: number, label: string): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Dense frame ${label} must be finite and positive; received ${value}.`);
  }
}

function assertRoutingCursorDelta(delta: FactorioDenseFrameDelta): void {
  const changedKeys = new Set<string>();
  for (let offset = 0; offset < delta.routingCursorKeys.length; offset += 1) {
    const key = delta.routingCursorKeys[offset]!;
    if (changedKeys.has(key)) {
      throw new Error(`Dense frame contains duplicate routing cursor key "${key}".`);
    }
    changedKeys.add(key);
    assertFiniteNonNegative(delta.routingCursorValues[offset]!, "routing cursor");
  }

  const removedKeys = new Set<string>();
  for (const key of delta.removedRoutingCursorKeys) {
    if (removedKeys.has(key)) {
      throw new Error(`Dense frame contains duplicate removed routing cursor key "${key}".`);
    }
    if (changedKeys.has(key)) {
      throw new Error(`Dense frame both changes and removes routing cursor key "${key}".`);
    }
    removedKeys.add(key);
  }
}

function assertTransferDelta(
  delta: FactorioDenseFrameDelta,
  dictionary: FactorioDenseTopologyDictionary,
): void {
  for (let offset = 0; offset < delta.transferEdgeIndexes.length; offset += 1) {
    requireArrayEntry(dictionary.edgeIds, delta.transferEdgeIndexes[offset]!, "edge");
    requireArrayEntry(
      dictionary.slotIds,
      delta.transferSourceSlotIndexes[offset]!,
      "source slot",
    );
    requireArrayEntry(
      dictionary.slotIds,
      delta.transferTargetSlotIndexes[offset]!,
      "target slot",
    );
    requireArrayEntry(dictionary.itemIds, delta.transferItemIndexes[offset]!, "transfer item");
    assertFiniteNonNegative(delta.transferAmounts[offset]!, "transfer amount");
  }
}

function assertGasDelta(
  delta: FactorioDenseFrameDelta,
  dictionary: FactorioDenseTopologyDictionary,
): void {
  for (let offset = 0; offset < delta.gasSourceDeviceIndexes.length; offset += 1) {
    requireArrayEntry(
      dictionary.deviceIds,
      delta.gasSourceDeviceIndexes[offset]!,
      "gas source device",
    );
    requireArrayEntry(dictionary.itemIds, delta.gasItemIndexes[offset]!, "gas item");
    if (!delta.gasRangeIds[offset] || ![0, 90, 180, 270].includes(delta.gasRotations[offset]!)) {
      throw new Error("Dense frame contains invalid gas range identity or rotation.");
    }
    for (let rectOffset = 0; rectOffset < 4; rectOffset += 1) {
      const value = delta.gasGridRects[offset * 4 + rectOffset]!;
      if (!Number.isFinite(value)) {
        throw new Error(`Dense frame gas grid rect must be finite; received ${value}.`);
      }
    }
  }
}

function assertWarehouseDelta(
  delta: FactorioDenseFrameDelta,
  dictionary: FactorioDenseTopologyDictionary,
): void {
  if (
    delta.warehouseMode !== WAREHOUSE_UNCHANGED
    && delta.warehouseMode !== WAREHOUSE_CLEARED
    && delta.warehouseMode !== WAREHOUSE_PATCHED
  ) {
    throw new Error(`Dense frame contains invalid warehouse mode ${delta.warehouseMode}.`);
  }
  if (
    delta.warehouseMode !== WAREHOUSE_PATCHED
    && (
      delta.changedWarehouseItemIndexes.length !== 0
      || delta.removedWarehouseItemIndexes.length !== 0
    )
  ) {
    throw new Error("Dense frame cannot carry warehouse changes without patched mode.");
  }

  const changedItems = new Set(delta.changedWarehouseItemIndexes);
  for (const itemIndex of delta.removedWarehouseItemIndexes) {
    if (changedItems.has(itemIndex)) {
      throw new Error(`Dense frame both changes and removes warehouse item index ${itemIndex}.`);
    }
  }
  for (let offset = 0; offset < delta.changedWarehouseItemIndexes.length; offset += 1) {
    requireArrayEntry(
      dictionary.itemIds,
      delta.changedWarehouseItemIndexes[offset]!,
      "warehouse item",
    );
    const numberOffset = offset * 4;
    assertFiniteNonNegative(
      delta.changedWarehouseItemNumbers[numberOffset]!,
      "warehouse produced per minute",
    );
    assertFiniteNonNegative(
      delta.changedWarehouseItemNumbers[numberOffset + 1]!,
      "warehouse consumed per minute",
    );
    assertFiniteNonNegative(
      delta.changedWarehouseItemNumbers[numberOffset + 2]!,
      "warehouse count",
    );
    assertFiniteNonNegative(
      delta.changedWarehouseItemNumbers[numberOffset + 3]!,
      "warehouse last changed tick",
    );
  }
}

function compareStableIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function areSlotSnapshotsEqual(
  left: RuntimeTickSnapshot["slots"][string],
  right: RuntimeTickSnapshot["slots"][string] | undefined,
): boolean {
  return right !== undefined
    && left.itemType === right.itemType
    && left.count === right.count
    && left.reserved === right.reserved
    && left.ignoreStock === right.ignoreStock;
}

function areDeviceSnapshotsEqual(
  left: RuntimeDeviceSnapshot,
  right: RuntimeDeviceSnapshot | undefined,
): boolean {
  return right !== undefined
    && left.block === right.block
    && left.statusWarning === right.statusWarning
    && areJsonCompatibleValuesEqual(left.deviceState, right.deviceState)
    && areJsonCompatibleValuesEqual(left.cultivation, right.cultivation)
    && areJsonCompatibleValuesEqual(left.recipe, right.recipe)
    && areJsonCompatibleValuesEqual(left.channelRecipes, right.channelRecipes)
    && areJsonCompatibleValuesEqual(left.admissionCounters, right.admissionCounters);
}

function areNodeSnapshotsEqual(
  left: RuntimeNodeSnapshot,
  right: RuntimeNodeSnapshot | undefined,
): boolean {
  return right !== undefined
    && left.result === right.result
    && left.resolveState === right.resolveState
    && left.blockReason === right.blockReason
    && areStringArraysEqual(left.acceptedInputEdgeIds, right.acceptedInputEdgeIds)
    && areStringArraysEqual(left.acceptedOutputEdgeIds, right.acceptedOutputEdgeIds);
}

function areWarehouseItemStatsEqual(
  left: WarehouseItemStats,
  right: WarehouseItemStats | undefined,
): boolean {
  return right !== undefined
    && left.producedPerMinute === right.producedPerMinute
    && left.consumedPerMinute === right.consumedPerMinute
    && left.warehouseCount === right.warehouseCount
    && left.infinite === right.infinite
    && left.lastChangedTick === right.lastChangedTick;
}

function areStringArraysEqual(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function areJsonCompatibleValuesEqual(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}
