import { resolveCompiledDeviceId, resolveRuntimeSlotPatch } from "../topology/runtime-slot-patch";
import { CropCultivationRuntime, type CultivationCheckpoint } from "../cultivation";
import { compileDeviceStates, DeviceStateRuntime, type DeviceStateCheckpoint } from "../device-state";
// AI-REMOVED 2026-10-14:
// Reason: 几何只在环境编译器处理。
// Trigger: 田块灌溉及旧配方结算、状态处理、新配方启动分离。
// Evidence: 当前 tick 调用链与编译阶段环境关系。
// Replacement: CompiledEnvironment
// Risk: Medium - 需验证状态转换边界和配方耗料。
// Human Review: Required
//
// Original code:
// import { resolveLocalRangeGridRect } from "@/shared/geometry/entity-range";

import { CHEAT_SOURCE_BATCH_SECONDS } from "@/shared/cheat-source";
// AI-REMOVED 2026-12-10:
// Reason: 每分钟窗口数由编译后端口的窗口时长计算。
// Trigger: 作弊口只使用一个 60 秒窗口。
// Evidence: 原常量只表达每分钟有六个 10 秒窗口。
// Replacement: compileAdmissionRuntime 中的 60 / windowSeconds。
// Risk: Low
// Human Review: Required
// Original code:
// import { ADMISSION_RATE_WINDOWS_PER_MINUTE } from "@/domain/registry";
import { REBUILDING_SUPPLY_PORT_DEFINITION_ID } from "@/shared/regional-rebuilding-depot";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import type {
  SimulationAdmissionCounterReset,
  SimulationRuntimeSlotPatch,
} from "@/domain/simulation/types/simulation-types";
// AI-REMOVED 2026-10-14:
// Reason: 几何只在环境编译器处理。
// Trigger: 田块灌溉及旧配方结算、状态处理、新配方启动分离。
// Evidence: 当前 tick 调用链与编译阶段环境关系。
// Replacement: CompiledEnvironment
// Risk: Medium - 需验证状态转换边界和配方耗料。
// Human Review: Required
//
// Original code:
// import { areGridRectsContaining } from "@/shared/geometry/power-range";

// AI-REMOVED 2026-10-14:
// Reason: 几何只在环境编译器处理。
// Trigger: 田块灌溉及旧配方结算、状态处理、新配方启动分离。
// Evidence: 当前 tick 调用链与编译阶段环境关系。
// Replacement: CompiledEnvironment
// Risk: Medium - 需验证状态转换边界和配方耗料。
// Human Review: Required
//
// Original code:
// import {
//   getRotatedGridFootprint,
// } from "@/shared/geometry/grid";


import type {
  BlueprintExecutionEngineOptions,
  CompiledSimulationDevice,
  CompiledSimulationTopology,
  RuntimeDeviceRecipeSnapshot,
  RuntimeDeviceSnapshot,
  RuntimeEnvironmentSnapshot,
  RuntimePeriodicRegionSnapshot,
} from "../contracts";
import {
  convertSimulationPhaseTickBetweenRates,
  convertSimulationPhaseTickBetweenRatesExact,
  resolveRecipePhaseTicks,
  FACTORIO_DENSE_STANDARD_TICK_RATE_PER_SECOND,
  FACTORIO_DENSE_LOW_STANDARD_TICK_RATE_PER_SECOND,
  isSimulationWholeSecondTick,
} from "../contracts";
import type { RegionWarehouseDeposit, RegionalWarehouseOutletTable } from "../regional";
import { FactorioDenseIndexSet } from "./factorio-dense-index-set";
import { RecipeRandom, selectProbabilisticRecipe, type RecipeRandomSource } from "../recipe-selection";
import { compilePeriodicEnvironment, periodicEnvironmentTimeUnits, settleRegionalRebuildingDepot,
  type PeriodicEnvironmentTransformation } from "../environment";
import { FactorioDenseRuntimeState } from "./factorio-dense-runtime-state";
import {
  FACTORIO_DENSE_RECIPE_ITEM_ANY,
  FACTORIO_DENSE_RECIPE_ITEM_DOMAIN,
  FACTORIO_DENSE_RECIPE_ITEM_EXACT,
  FACTORIO_DENSE_RECIPE_ITEM_SAME_AS_INPUT,
  compileFactorioDenseRecipePrograms,
  resolveFactorioDenseDeviceTransportPeriodTicks,
  type FactorioDenseRecipeChannelProgram,
  type FactorioDenseRecipeItemRule,
  type FactorioDenseRecipeProgram,
  type FactorioDenseRecipeProgramSet,
} from "./factorio-dense-recipe-program";
import {
  FACTORIO_DENSE_INDEX_NONE,
  createFactorioDenseTopologyLookup,
  type FactorioDenseTopologyLayout,
  type FactorioDenseTopologyLookup,
} from "./factorio-dense-topology";

export interface FactorioDenseKernelTransferBatch {
  readonly edgeIndexes: Uint32Array;
  readonly sourceSlotIndexes: Uint32Array;
  readonly targetSlotIndexes: Uint32Array;
  readonly itemIndexes: Uint32Array;
  readonly amounts: Float64Array;
}

export interface FactorioDenseKernelTickResult {
  readonly tickNumber: number;
  readonly transfers: FactorioDenseKernelTransferBatch;
}

export interface FactorioDenseRegionalKernelOptions {
  readonly baseId: string;
  readonly table: RegionalWarehouseOutletTable;
  readonly initialWarehouseCounts: Readonly<Record<string, number>>;
}

export interface FactorioDenseRegionalGrantResult {
  readonly result: FactorioDenseKernelTickResult;
  readonly deposits: readonly RegionWarehouseDeposit[];
}

export interface FactorioDenseWarehouseStatsDelta {
  readonly statsWindowReady: boolean;
  readonly changedItemIndexes: Uint32Array;
  readonly changedItemNumbers: Float64Array;
  readonly changedItemFlags: Uint8Array;
  readonly removedItemIndexes: Uint32Array;
}

export interface FactorioDenseWarehouseStatsBucket {
  readonly tickNumber: number;
  readonly produced: readonly (readonly [itemIndex: number, amount: number])[];
  readonly consumed: readonly (readonly [itemIndex: number, amount: number])[];
}

export interface FactorioDenseKernelCheckpoint {
  readonly deviceStates: DeviceStateCheckpoint;
  readonly cultivation: CultivationCheckpoint;
  readonly standardTickRate: number;
  readonly tickNumber: number;
  readonly transfers: FactorioDenseKernelTransferBatch;
  readonly slotItemIndexes: Int32Array;
  readonly slotCounts: Float64Array;
  readonly slotReserved: Float64Array;
  readonly slotFlags: Uint8Array;
  readonly componentItemIndexes: Int32Array;
  readonly deviceFlags: Uint8Array;
  readonly routingCursors: Uint32Array;
  readonly channelRecipeIndexes: Int32Array;
  readonly channelProgressTicks: Float64Array;
  readonly channelStates: Uint8Array;
  readonly channelRunIds: Uint32Array;
  readonly channelReservations: Array<readonly FactorioDenseRecipeReservation[] | null>;
  readonly channelInputItems: Array<readonly FactorioDenseRecipeInputItem[] | null>;
  readonly admissionCounts: Float64Array;
  readonly admissionWindowCounts: Float64Array;
  readonly admissionWindowStartTicks: Float64Array;
  readonly admissionPastWindowCounts: readonly (readonly number[])[];
  readonly admissionMoveTicks: readonly (readonly number[])[];
  readonly powerMode: "real" | "infinite";
  readonly warehouseCapacity: number | null;
  readonly powerConsumptionOverride: number | undefined;
  readonly baseBatteryJoules: number;
  readonly nextRecipeRunId: number;
  readonly waterPurifierManualRemainders: Float64Array;
  readonly cheatSourceItems: readonly (readonly [slotIndex: number, itemIndex: number])[];
  readonly warehouseStatsBuckets: readonly FactorioDenseWarehouseStatsBucket[];
  readonly warehouseProducedTotals: Float64Array;
  readonly warehouseConsumedTotals: Float64Array;
  readonly warehouseLastChangedTicks: Float64Array;
  readonly regionalResourceRemainderSixths: Float64Array;
}

interface FactorioDenseRecipeReservation {
  readonly slotIndex: number;
  readonly itemIndex: number;
  readonly amount: number;
  readonly ignoreStock: boolean;
}

interface FactorioDenseRecipeStartCandidate {
  readonly recipeIndex: number;
  readonly recipe: FactorioDenseRecipeProgram;
  readonly reservations: readonly FactorioDenseRecipeReservation[];
}

interface FactorioDenseRecipeInputItem {
  readonly itemIndex: number;
  readonly amount: number;
}

interface FactorioDenseRebuildingDepotRecipe {
  readonly periodSeconds: number;
  readonly inputs: readonly { readonly slotIndex: number; readonly itemIndex: number; readonly count: number }[];
}

interface FactorioDenseRecipeOutputPlacement {
  readonly slotIndex: number;
  readonly itemIndex: number;
  readonly amount: number;
}

interface FactorioDenseTransferAccumulator {
  readonly edgeIndexes: number[];
  readonly sourceSlotIndexes: number[];
  readonly targetSlotIndexes: number[];
  readonly itemIndexes: number[];
  readonly amounts: number[];
}

interface FactorioDenseAdmissionRuntime {
  readonly portIds: readonly string[];
  readonly portIndexesById: ReadonlyMap<string, number>;
  readonly portIndexesByDevice: ReadonlyMap<number, readonly number[]>;
  readonly portIndexesByWindow: ReadonlyMap<number, readonly number[]>;
  readonly windowSecondsByPortIndex: Uint8Array;
  readonly deviceIndexes: Uint32Array;
  readonly directDepositFlags: Uint8Array;
  readonly itemIndexes: Int32Array;
  readonly limits: Float64Array;
  readonly perWindowLimits: Float64Array;
  readonly counts: Float64Array;
  readonly windowCounts: Float64Array;
  readonly windowStartTicks: Float64Array;
  readonly pastWindowCounts: Array<number[]>;
  readonly moveTicks: Array<number[]>;
  readonly edgeTargetIndexes: Int32Array;
  readonly edgeSourceIndexes: Int32Array;
}

const CHANNEL_IDLE = 0;
const CHANNEL_RUNNING = 1;
const CHANNEL_WAITING_OUTPUT = 2;
const BASE_POWER_GENERATION_KW = 200;
const BASE_BATTERY_CAPACITY_J = 100_000_000;

export class FactorioDenseSimulationKernel {
  public readonly state: FactorioDenseRuntimeState;
  private recipePrograms: FactorioDenseRecipeProgramSet;
  private readonly deviceStates: DeviceStateRuntime;
  private readonly cultivation: CropCultivationRuntime;
  private readonly periodicEnvironment: PeriodicEnvironmentTransformation | null;
  private readonly rebuildingDepotRecipe: FactorioDenseRebuildingDepotRecipe | undefined;
  private readonly stateMachineByChannel: Int32Array;
  private readonly stateMachineByDevice: Int32Array | null;
  private readonly stateChannelIndexes: Uint32Array;
  private readonly stateRecipeIndexes: readonly Int32Array[];
  private readonly dirtyEnvironmentChannels: FactorioDenseIndexSet;
  private readonly activeEnvironmentProviders: Int32Array;
  private readonly lookup: FactorioDenseTopologyLookup;
  private readonly channelRecipeIndexes: Int32Array;
  private readonly channelProgressTicks: Float64Array;
  private readonly channelStates: Uint8Array;
  private readonly channelRunIds: Uint32Array;
  private readonly channelReservations: Array<readonly FactorioDenseRecipeReservation[] | null>;
  private readonly channelInputItems: Array<readonly FactorioDenseRecipeInputItem[] | null>;
  private readonly deviceTransportPeriods: Uint32Array;
  private readonly deviceStatusWarnings: Array<RuntimeDeviceSnapshot["statusWarning"]>;
  private readonly edgePhysicalConnectionIndexes: Uint32Array;
  private readonly physicalConnectionCount: number;
  private readonly usedPhysicalConnectionFlags: Uint8Array;
  private readonly higherPriorityPhysicalIndexesByEdgeIndex: readonly Uint32Array[];
  private readonly inputRoutingEdgeIndexesByGroupIndex: ReadonlyMap<number, Uint32Array>;
  /** 每条边目标端口的优先级组号；用于区分输入让位候选是更高优先级还是同级轮询。 */
  private readonly inputRoutingPriorityByEdgeIndex: Uint8Array;
  private readonly movedRoutingPortFlags: Uint8Array;
  private readonly routingBucketHeads: Int32Array;
  private readonly routingEdgeNextIndexes: Int32Array;
  private readonly maxRoutingGroupPortCount: number;
  private readonly warehouseSlotIndexesByItemIndex: Int32Array;
  private readonly warehouseItemIndexesByStorageIndex: Int32Array;
  private readonly warehouseStatsDirtyItemIndexes: FactorioDenseIndexSet;
  private readonly warehouseProducedTotals: Float64Array;
  private readonly warehouseConsumedTotals: Float64Array;
  private readonly warehouseLastChangedTicks: Float64Array;
  private readonly regionalResourceRemainderSixths: Float64Array;
  private readonly producerDeviceFlags: Uint8Array;
  private warehouseStatsWindowCapacity: number;
  private lastWarehouseStatsWindowReady = false;
  private readonly regionalOptions: FactorioDenseRegionalKernelOptions | null;
  private readonly regionalOutletIdsByEdgeIndex: readonly (string | null)[];
  private readonly regionalDeposits = new Map<number, number>();
  private regionalGateTransfers: FactorioDenseTransferAccumulator | null = null;
  private regionalGateEpochNumber: number | null = null;
  private readonly admission: FactorioDenseAdmissionRuntime;
  private readonly waterPurifierManualRemainders: Float64Array;
  private readonly cheatSourcesBySlotIndex = new Map<number, { itemsPerMinute: number; itemIndex: number }>();
  private cheatSourceItemsSnapshot: FactorioDenseKernelCheckpoint["cheatSourceItems"] | null = null;
  private warehouseStatsBuckets: FactorioDenseWarehouseStatsBucket[] = [];
  private currentTickProduced = new Map<number, number>();
  private currentTickConsumed = new Map<number, number>();
  private activeEnvironments: readonly RuntimeEnvironmentSnapshot[] = [];
  private powerMode: "real" | "infinite" = "infinite";
  private warehouseCapacity: number | null = null;
  private powerConsumptionOverride: number | undefined;
  private currentPowerGenerationValue = BASE_POWER_GENERATION_KW;
  private effectivePowerGeneration = BASE_POWER_GENERATION_KW;
  private powerOutage = false;
  private baseBatteryJoulesValue = BASE_BATTERY_CAPACITY_J;
  private nextRecipeRunId = 1;
  private currentTickNumber = 0;
  private currentTickTransfers = createEmptyFactorioDenseTransfers();

  public constructor(
    public topology: CompiledSimulationTopology,
    public readonly layout: FactorioDenseTopologyLayout,
    private readonly registry: RegistryContract,
    regionalOptions?: FactorioDenseRegionalKernelOptions,
    private readonly recipeRandom: RecipeRandomSource = new RecipeRandom(),
    private readonly onRecipeCompleted?: BlueprintExecutionEngineOptions["onRecipeCompleted"],
  ) {
    assertFactorioDenseKernelTopologySupported(topology, regionalOptions);
    this.regionalOptions = regionalOptions ?? null;
    this.lookup = createFactorioDenseTopologyLookup(layout.dictionary);
    this.state = new FactorioDenseRuntimeState(layout);
    for (const device of Object.values(topology.devices)) {
      const source = device.cheatSource;
      if (source === undefined) continue;
      const slotIndex = this.lookup.slotIndexById.get(source.slotId);
      if (slotIndex === undefined) continue;
      const itemIndex = source.itemId === null ? undefined : this.lookup.itemIndexById.get(source.itemId);
      this.cheatSourcesBySlotIndex.set(slotIndex, {
        itemsPerMinute: source.itemsPerMinute,
        itemIndex: itemIndex ?? FACTORIO_DENSE_INDEX_NONE,
      });
    }
    const rebuildingDepot = topology.regionalRebuildingDepot;
    if (rebuildingDepot !== undefined) {
      this.rebuildingDepotRecipe = {
        periodSeconds: rebuildingDepot.periodSeconds,
        inputs: rebuildingDepot.inputs.map(input => ({
          count: input.count,
          itemIndex: this.lookup.itemIndexById.get(input.itemId)!,
          slotIndex: this.lookup.slotIndexById.get(input.slotId)!,
        })),
      };
    }
    this.recipePrograms = compileFactorioDenseRecipePrograms(topology, layout, registry);
    const periodic = compilePeriodicEnvironment(topology, registry, slotId =>
      layout.dictionary.slotIds[layout.slotStorageIndexes[this.lookup.slotIndexById.get(slotId)!]!]!);
    this.periodicEnvironment = periodic?.createRuntime(recipeRandom, (slot, convert) => this.transformPeriodicSlot(slot, convert),
      ({ deviceId, channelId, recipes }) => {
        const deviceIndex = this.lookup.deviceIndexById.get(deviceId)!;
        const { deviceChannelOffsets, deviceChannelIndexes, channels } = this.recipePrograms;
        const indexes = deviceChannelIndexes.subarray(deviceChannelOffsets[deviceIndex], deviceChannelOffsets[deviceIndex + 1]);
        const index = indexes.find(i => channels[i]!.channelId === channelId)!;
        const channel = channels[index]!;
        return () => {
          if (this.channelStates[index] !== CHANNEL_RUNNING) return undefined;
          const program = this.getRunningProgram(channel);
          if (!this.hasDevicePower(deviceIndex) || !this.isDeviceConsumptionAuthorized(deviceIndex)
            || !this.recipePrograms.environment.satisfied(program.environmentBinding)) return undefined;
          return recipes.get(program.recipeId);
        };
      }) ?? null;
    this.deviceStates = new DeviceStateRuntime(compileDeviceStates(topology, registry));
    this.cultivation = new CropCultivationRuntime(topology, registry, this.deviceStates);
    this.stateMachineByChannel = new Int32Array(this.recipePrograms.channels.length).fill(-1);
    this.stateMachineByDevice = this.deviceStates.programs.length === 0 ? null : new Int32Array(layout.dictionary.deviceIds.length).fill(-1);
    this.stateChannelIndexes = new Uint32Array(this.deviceStates.programs.length);
    this.stateRecipeIndexes = this.deviceStates.programs.map((program, index) => {
      const deviceIndex = this.lookup.deviceIndexById.get(program.deviceId)!;
      const channel = this.recipePrograms.channels.find(entry => entry.deviceIndex === deviceIndex && entry.channelId === program.channelId)!;
      this.stateMachineByChannel[channel.index] = index;
      this.stateMachineByDevice![deviceIndex] = index;
      this.stateChannelIndexes[index] = channel.index;
      return Int32Array.from(program.states, state => {
        const candidate = state.enterRecipeId === null ? -1 : channel.candidates.findIndex(recipe => recipe.recipeId === state.enterRecipeId);
        if (state.enterRecipeId !== null && candidate < 0) throw new Error("Missing state recipe: " + state.enterRecipeId);
        return candidate;
      });
    });
    this.dirtyEnvironmentChannels = new FactorioDenseIndexSet(this.recipePrograms.channels.length);
    this.activeEnvironmentProviders = new Int32Array(this.recipePrograms.channels.length).fill(-1);
    this.channelRecipeIndexes = new Int32Array(this.recipePrograms.channels.length);
    this.channelRecipeIndexes.fill(FACTORIO_DENSE_INDEX_NONE);
    this.channelProgressTicks = new Float64Array(this.recipePrograms.channels.length);
    this.channelStates = new Uint8Array(this.recipePrograms.channels.length);
    this.deviceStatusWarnings = new Array<RuntimeDeviceSnapshot["statusWarning"]>(
      layout.dictionary.deviceIds.length,
    ).fill(undefined);
    this.channelRunIds = new Uint32Array(this.recipePrograms.channels.length);
    this.channelReservations = Array.from(
      { length: this.recipePrograms.channels.length },
      () => null,
    );
    this.channelInputItems = Array.from(
      { length: this.recipePrograms.channels.length },
      () => null,
    );
    this.deviceTransportPeriods = new Uint32Array(layout.dictionary.deviceIds.length);
    for (let deviceIndex = 0; deviceIndex < layout.dictionary.deviceIds.length; deviceIndex += 1) {
      const device = this.requireDevice(deviceIndex);
      this.deviceTransportPeriods[deviceIndex] = resolveFactorioDenseDeviceTransportPeriodTicks(
        topology,
        registry,
        device.definitionId,
      );
    }
    const physicalConnectionIndexById = new Map<string, number>();
    this.edgePhysicalConnectionIndexes = new Uint32Array(layout.dictionary.edgeIds.length);
    for (let edgeIndex = 0; edgeIndex < layout.dictionary.edgeIds.length; edgeIndex += 1) {
      const edgeId = layout.dictionary.edgeIds[edgeIndex]!;
      const physicalConnectionId = topology.transferEdges[edgeId]?.physicalConnectionId;
      if (physicalConnectionId === undefined) {
        throw new Error(`Dense kernel cannot resolve edge "${edgeId}".`);
      }
      let physicalIndex = physicalConnectionIndexById.get(physicalConnectionId);
      if (physicalIndex === undefined) {
        physicalIndex = physicalConnectionIndexById.size;
        physicalConnectionIndexById.set(physicalConnectionId, physicalIndex);
      }
      this.edgePhysicalConnectionIndexes[edgeIndex] = physicalIndex;
    }
    this.physicalConnectionCount = physicalConnectionIndexById.size;
    this.usedPhysicalConnectionFlags = new Uint8Array(this.physicalConnectionCount);
    this.higherPriorityPhysicalIndexesByEdgeIndex =
      this.compileHigherPriorityPhysicalIndexesByEdgeIndex();
    this.inputRoutingEdgeIndexesByGroupIndex =
      this.compileInputRoutingEdgeIndexesByGroupIndex();
    this.inputRoutingPriorityByEdgeIndex =
      this.compileInputRoutingPriorityByEdgeIndex();
    this.movedRoutingPortFlags = new Uint8Array(
      layout.routingGroupConnectedFlags.length,
    );
    this.maxRoutingGroupPortCount = this.resolveMaxRoutingGroupPortCount();
    this.routingBucketHeads = new Int32Array(
      this.maxRoutingGroupPortCount * this.maxRoutingGroupPortCount,
    );
    this.routingEdgeNextIndexes = new Int32Array(layout.dictionary.edgeIds.length);
    this.warehouseSlotIndexesByItemIndex = this.compileWarehouseSlotIndexes();
    this.warehouseItemIndexesByStorageIndex = this.compileWarehouseItemIndexesByStorage();
    this.warehouseStatsDirtyItemIndexes = new FactorioDenseIndexSet(
      layout.dictionary.itemIds.length,
    );
    this.warehouseProducedTotals = new Float64Array(layout.dictionary.itemIds.length);
    this.warehouseConsumedTotals = new Float64Array(layout.dictionary.itemIds.length);
    this.warehouseLastChangedTicks = new Float64Array(layout.dictionary.itemIds.length);
    this.regionalResourceRemainderSixths = new Float64Array(
      layout.dictionary.itemIds.length,
    );
    this.producerDeviceFlags = Uint8Array.from(
      layout.dictionary.deviceIds,
      (deviceId) => registry.queries
        .findEntityDefinition(topology.devices[deviceId]!.definitionId)
        ?.tags.includes("Producer") === true ? 1 : 0,
    );
    this.warehouseStatsWindowCapacity = Math.max(1, topology.standardTickRate * 60);
    this.regionalOutletIdsByEdgeIndex = this.compileRegionalOutletIdsByEdgeIndex();
    this.admission = this.compileAdmissionRuntime();
    this.waterPurifierManualRemainders = new Float64Array(
      layout.dictionary.deviceIds.length,
    );
    for (let componentIndex = 0; componentIndex < layout.dictionary.componentIds.length; componentIndex += 1) {
      this.refreshTransportComponent(componentIndex);
    }
    if (this.regionalOptions !== null) {
      this.setRegionalWarehouseCounts(this.regionalOptions.initialWarehouseCounts);
      this.state.clearDirtyState();
    }
  }

  public get tickNumber(): number {
    return this.currentTickNumber;
  }

  public get transfers(): FactorioDenseKernelTransferBatch {
    return this.currentTickTransfers;
  }

  public get environments(): readonly RuntimeEnvironmentSnapshot[] {
    return this.activeEnvironments;
  }

  /** 只读取当前运行态；面板按区域查找，不新增逐 tick 全量扫描。 */
  public get periodicRegionSnapshots(): readonly RuntimePeriodicRegionSnapshot[] {
    return this.periodicEnvironment?.snapshots(this.periodicTime()) ?? [];
  }

  public get currentPowerGeneration(): number {
    return this.currentPowerGenerationValue;
  }

  public get isPowerOutage(): boolean {
    return this.powerOutage;
  }

  public get baseBatteryJoules(): number {
    return this.baseBatteryJoulesValue;
  }

  public get baseBatteryCapacity(): number {
    return BASE_BATTERY_CAPACITY_J;
  }

  public get effectiveTotalPowerDemand(): number {
    return this.powerConsumptionOverride ?? this.topology.totalPowerDemand;
  }

  public setWarehouseCapacity(capacity: number | null): boolean {
    if (capacity !== null && (!Number.isSafeInteger(capacity) || capacity <= 0)) {
      throw new Error(`Dense warehouse capacity is invalid: ${capacity}.`);
    }
    if (this.warehouseCapacity === capacity) return false;
    this.warehouseCapacity = capacity;
    if (capacity !== null) {
      for (let itemIndex = 0; itemIndex < this.warehouseSlotIndexesByItemIndex.length; itemIndex += 1) {
        const slotIndex = this.warehouseSlotIndexesByItemIndex[itemIndex]!;
        if (slotIndex === FACTORIO_DENSE_INDEX_NONE || this.state.resolveEffectiveIgnoreStock(slotIndex)) continue;
        const storageIndex = this.layout.slotStorageIndexes[slotIndex]!;
        if (this.state.slotCounts[storageIndex]! > capacity) {
          this.replaceWarehouseItemCount(slotIndex, itemIndex, capacity);
        }
      }
    }
    this.updateDeviceBlockStates();
    return true;
  }

  public setWarehouseItemStock(itemId: string, target: "full" | "empty"): boolean {
    const itemIndex = this.lookup.itemIndexById.get(itemId);
    if (this.warehouseCapacity === null || itemIndex === undefined) return false;
    const slotIndex = this.warehouseSlotIndexesByItemIndex[itemIndex]!;
    if (slotIndex === FACTORIO_DENSE_INDEX_NONE || this.state.resolveEffectiveIgnoreStock(slotIndex)) return false;
    this.replaceWarehouseItemCount(slotIndex, itemIndex, target === "full" ? this.warehouseCapacity : 0);
    this.updateDeviceBlockStates();
    return true;
  }

  private replaceWarehouseItemCount(slotIndex: number, itemIndex: number, count: number): void {
    const storageIndex = this.layout.slotStorageIndexes[slotIndex]!;
    if (this.state.slotCounts[storageIndex] === count) return;
    if (this.state.slotReserved[storageIndex]! > count) {
      for (const channel of this.recipePrograms.channels) {
        if (this.state.slotReserved[storageIndex]! <= count) break;
        if (this.channelReservations[channel.index]?.some((reservation) =>
          !reservation.ignoreStock && this.layout.slotStorageIndexes[reservation.slotIndex] === storageIndex
        )) {
          this.cancelChannelRecipe(channel.index);
        }
      }
    }
    this.state.writeSlot(slotIndex, {
      itemIndex: count > 0 ? itemIndex : FACTORIO_DENSE_INDEX_NONE,
      count,
      reserved: this.state.slotReserved[storageIndex]!,
      ignoreStock: false,
    });
    this.refreshTransportComponentForSlot(slotIndex);
  }

  public setPowerMode(powerMode: "real" | "infinite"): void {
    this.powerMode = powerMode;
    this.refreshPowerState(false);
    if (this.currentTickNumber > 0) this.updateDeviceBlockStates(false);
  }

  public setPowerConsumptionOverride(powerConsumptionOverride: number | undefined): void {
    if (
      powerConsumptionOverride !== undefined
      && (!Number.isFinite(powerConsumptionOverride) || powerConsumptionOverride < 0)
    ) {
      throw new Error(`Dense power consumption override is invalid: ${powerConsumptionOverride}.`);
    }
    this.powerConsumptionOverride = powerConsumptionOverride;
    this.refreshPowerState(false);
    if (this.currentTickNumber > 0) this.updateDeviceBlockStates(false);
  }

  public patchRuntimeSlot(patch: SimulationRuntimeSlotPatch): void {
    const deviceId = resolveCompiledDeviceId(this.topology, patch.entityId);
    if (deviceId === null) return;
    const deviceIndex = this.lookup.deviceIndexById.get(deviceId)!;
    const target = resolveRuntimeSlotPatch(this.topology, deviceId, patch,
      id => this.state.readSlot(this.lookup.slotIndexById.get(id)!).count > 0);
    if (!target) return;
    const targetSlotIndexes = target.views.map(id => this.lookup.slotIndexById.get(id)!);
    const stockView = this.lookup.slotIndexById.get(target.stockView)!;

    const itemIndex = patch.itemType === null
      ? FACTORIO_DENSE_INDEX_NONE
      : this.lookup.itemIndexById.get(patch.itemType);
    if (itemIndex === undefined) return;
    if (
      itemIndex !== FACTORIO_DENSE_INDEX_NONE
      && targetSlotIndexes.some((slotIndex) =>
        !this.canPatchSlotHoldItem(slotIndex, itemIndex)
      )
    ) {
      return;
    }

    if (patch.fillRemaining === true) {
      // 文档链接可代理到仓库或其它设备，补入仅适用于目标设备的本地实物槽。
      const views = new Set(target.views);
      const hasExternalLink = Object.values(this.topology.links).some(link =>
        link.id.startsWith("document-link:") && [...link.sourceSlotIds, ...link.targetSlotIds].some(id => views.has(id)));
      if (itemIndex === FACTORIO_DENSE_INDEX_NONE || hasExternalLink
        || targetSlotIndexes.some(slotIndex => {
          const slot = this.state.readSlot(slotIndex);
          return slot.ignoreStock || ((slot.count > 0 || slot.reserved > 0) && slot.itemIndex !== itemIndex);
        })) return;
      const stock = this.state.readSlot(stockView);
      const requested = Number.isFinite(patch.count) ? Math.trunc(patch.count) : 0;
      const amount = Math.min(requested, this.resolvePatchCapacity(stockView)) - stock.count;
      if (amount <= 0) return;
      this.state.produce(stockView, itemIndex, amount);
      this.refreshTransportComponentForSlot(stockView);
      this.updateDeviceBlockStates();
      return;
    }

    const source = this.cheatSourcesBySlotIndex.get(stockView);
    if (source !== undefined && source.itemIndex !== itemIndex) {
      source.itemIndex = itemIndex;
      this.cheatSourceItemsSnapshot = null;
    }
    const ignoreStock = source === undefined && itemIndex !== FACTORIO_DENSE_INDEX_NONE && patch.ignoreStock;
    this.cancelDeviceRecipes(deviceIndex);
    for (const slotIndex of targetSlotIndexes) {
      this.state.writeSlot(slotIndex, { itemIndex: FACTORIO_DENSE_INDEX_NONE, count: 0, reserved: 0, ignoreStock });
    }
    const count = itemIndex === FACTORIO_DENSE_INDEX_NONE ? 0 : Math.min(
      Math.max(0, Number.isFinite(patch.count) ? Math.trunc(patch.count) : 0), this.resolvePatchCapacity(stockView),
    );
    this.state.writeSlot(stockView, { itemIndex, count, reserved: 0, ignoreStock });
    for (const slotIndex of targetSlotIndexes) this.refreshTransportComponentForSlot(slotIndex);
    this.updateDeviceBlockStates();
  }

  public resetAdmissionCounter(reset: SimulationAdmissionCounterReset): void {
    const compiledDeviceId = this.topology.devices[reset.entityId] !== undefined
      ? reset.entityId
      : this.topology.devices[`device:${reset.entityId}`] !== undefined
        ? `device:${reset.entityId}`
        : this.topology.ordering.deviceOrder.find((deviceId) =>
            this.topology.devices[deviceId]?.sourceEntityId === reset.entityId
          );
    if (compiledDeviceId === undefined) return;
    const device = this.topology.devices[compiledDeviceId];
    if (device === undefined) return;
    const portId = device.portIds.find((candidatePortId) => {
      const port = this.topology.ports[candidatePortId];
      return port?.admissionRule !== null
        && port?.admissionRule !== undefined
        && port.portGroupId === reset.portGroupId
        && port.portDefinitionId === reset.portId;
    });
    if (portId === undefined) return;
    const admissionIndex = this.admission.portIndexesById.get(portId);
    if (admissionIndex === undefined) return;
    if (reset.scope === "rate-window") {
      this.admission.windowCounts[admissionIndex] = 0;
      this.admission.windowStartTicks[admissionIndex] = this.resolveAdmissionWindowStartTick(
        this.admission.windowSecondsByPortIndex[admissionIndex]!,
      );
      this.admission.pastWindowCounts[admissionIndex] = [];
      this.admission.moveTicks[admissionIndex] = [];
    } else {
      this.admission.counts[admissionIndex] = 0;
    }
    const deviceIndex = this.lookup.deviceIndexById.get(compiledDeviceId);
    if (deviceIndex !== undefined) this.state.dirtyDeviceIndexes.add(deviceIndex);
  }

  public createCheckpoint(): FactorioDenseKernelCheckpoint {
    // 多个检查点可以安全共享选品快照，库存变化独立记录。
    this.cheatSourceItemsSnapshot ??= Object.freeze(
      Array.from(this.cheatSourcesBySlotIndex, ([slotIndex, source]) =>
        Object.freeze([slotIndex, source.itemIndex] as const)),
    );
    return {
      deviceStates: this.deviceStates.checkpoint(),
      cultivation: this.cultivation.checkpoint(),
      standardTickRate: this.topology.standardTickRate,
      tickNumber: this.currentTickNumber,
      transfers: cloneFactorioDenseTransfers(this.currentTickTransfers),
      slotItemIndexes: this.state.slotItemIndexes.slice(),
      slotCounts: this.state.slotCounts.slice(),
      slotReserved: this.state.slotReserved.slice(),
      slotFlags: this.state.slotFlags.slice(),
      componentItemIndexes: this.state.componentItemIndexes.slice(),
      deviceFlags: this.state.deviceFlags.slice(),
      routingCursors: this.state.routingCursors.slice(),
      channelRecipeIndexes: this.channelRecipeIndexes.slice(),
      channelProgressTicks: this.channelProgressTicks.slice(),
      channelStates: this.channelStates.slice(),
      channelRunIds: this.channelRunIds.slice(),
      channelReservations: this.channelReservations.map((reservations) =>
        reservations?.map((reservation) => ({ ...reservation })) ?? null
      ),
      channelInputItems: this.channelInputItems.map((items) =>
        items?.map((item) => ({ ...item })) ?? null
      ),
      admissionCounts: this.admission.counts.slice(),
      admissionWindowCounts: this.admission.windowCounts.slice(),
      admissionWindowStartTicks: this.admission.windowStartTicks.slice(),
      admissionPastWindowCounts: this.admission.pastWindowCounts.map((counts) => [...counts]),
      admissionMoveTicks: this.admission.moveTicks.map((ticks) => [...ticks]),
      powerMode: this.powerMode,
      warehouseCapacity: this.warehouseCapacity,
      powerConsumptionOverride: this.powerConsumptionOverride,
      baseBatteryJoules: this.baseBatteryJoulesValue,
      nextRecipeRunId: this.nextRecipeRunId,
      waterPurifierManualRemainders: this.waterPurifierManualRemainders.slice(),
      cheatSourceItems: this.cheatSourceItemsSnapshot,
      warehouseStatsBuckets: this.warehouseStatsBuckets.map(cloneWarehouseStatsBucket),
      warehouseProducedTotals: this.warehouseProducedTotals.slice(),
      warehouseConsumedTotals: this.warehouseConsumedTotals.slice(),
      warehouseLastChangedTicks: this.warehouseLastChangedTicks.slice(),
      regionalResourceRemainderSixths: this.regionalResourceRemainderSixths.slice(),
    };
  }

  public restoreCheckpoint(checkpoint: FactorioDenseKernelCheckpoint): void {
    if (checkpoint.standardTickRate !== this.topology.standardTickRate) {
      throw new Error("Dense checkpoint time unit does not match the current standard tick rate.");
    }
    // AI-REMOVED 2026-12-06:
    // Reason: 明晦炉与分影明晦炉已恢复为 5 路 consumption-channel（6 / 7 通道布局），不再将 5 路耗气检查点压缩为单耗气通道旧布局。
    // Trigger: 恢复 magic_spawner_1/2 的 5 路并行耗气通道，废弃临时兼容重排路径。
    // Evidence: src/registry/entity-definition.ts 已恢复 createConsumptionRecipeChannels() 5 路通道定义。
    // Replacement: None
    // Risk: Low - 仅影响临时单耗气通道布局期间保存的历史检查点。
    // Human Review: Required
    //
    // Original code:
    // checkpoint = this.restoreLegacyFurnaceChannelLayout(checkpoint);
    this.assertCheckpointShape(checkpoint);
    this.deviceStates.restore(checkpoint.deviceStates);
    this.cultivation.restore(checkpoint.cultivation);
    this.currentTickNumber = checkpoint.tickNumber;
    this.currentTickTransfers = cloneFactorioDenseTransfers(checkpoint.transfers);
    this.state.slotItemIndexes.set(checkpoint.slotItemIndexes);
    this.state.slotCounts.set(checkpoint.slotCounts);
    this.state.slotReserved.set(checkpoint.slotReserved);
    this.state.slotFlags.set(checkpoint.slotFlags);
    this.state.componentItemIndexes.set(checkpoint.componentItemIndexes);
    this.state.deviceFlags.set(checkpoint.deviceFlags);
    this.state.routingCursors.set(checkpoint.routingCursors);
    this.channelRecipeIndexes.set(checkpoint.channelRecipeIndexes);
    this.channelProgressTicks.set(checkpoint.channelProgressTicks);
    this.channelStates.set(checkpoint.channelStates);
    this.channelRunIds.set(checkpoint.channelRunIds);
    for (let index = 0; index < this.channelReservations.length; index += 1) {
      this.channelReservations[index] = checkpoint.channelReservations[index]
        ?.map((reservation) => ({ ...reservation })) ?? null;
      this.channelInputItems[index] = checkpoint.channelInputItems[index]
        ?.map((item) => ({ ...item })) ?? null;
    }
    this.admission.counts.set(checkpoint.admissionCounts);
    this.admission.windowCounts.set(checkpoint.admissionWindowCounts);
    this.admission.windowStartTicks.set(checkpoint.admissionWindowStartTicks);
    for (let index = 0; index < this.admission.portIds.length; index += 1) {
      this.admission.pastWindowCounts[index] = [
        ...(checkpoint.admissionPastWindowCounts[index] ?? []),
      ];
      this.admission.moveTicks[index] = [...(checkpoint.admissionMoveTicks[index] ?? [])];
    }
    this.powerMode = checkpoint.powerMode;
    this.warehouseCapacity = checkpoint.warehouseCapacity ?? null;
    this.powerConsumptionOverride = checkpoint.powerConsumptionOverride;
    this.baseBatteryJoulesValue = checkpoint.baseBatteryJoules;
    this.nextRecipeRunId = checkpoint.nextRecipeRunId;
    this.rebuildStateEnvironment();
    this.waterPurifierManualRemainders.set(checkpoint.waterPurifierManualRemainders);
    for (const [slotIndex, itemIndex] of checkpoint.cheatSourceItems) {
      const source = this.cheatSourcesBySlotIndex.get(slotIndex);
      if (source !== undefined && source.itemIndex !== itemIndex) {
        source.itemIndex = itemIndex;
        this.cheatSourceItemsSnapshot = null;
      }
    }
    this.warehouseStatsBuckets = checkpoint.warehouseStatsBuckets.map(
      cloneWarehouseStatsBucket,
    );
    this.warehouseProducedTotals.set(checkpoint.warehouseProducedTotals);
    this.warehouseConsumedTotals.set(checkpoint.warehouseConsumedTotals);
    this.warehouseLastChangedTicks.set(checkpoint.warehouseLastChangedTicks);
    this.regionalResourceRemainderSixths.set(
      checkpoint.regionalResourceRemainderSixths,
    );
    this.currentTickProduced = new Map();
    this.currentTickConsumed = new Map();
    this.warehouseStatsDirtyItemIndexes.clear();
    this.refreshEnvironmentChannels();
    this.activeEnvironments = this.recipePrograms.environment.snapshots();
    this.refreshPowerState(false);
    this.updateDeviceBlockStates(false);
    this.periodicEnvironment?.seek(this.periodicTime());
    this.state.clearDirtyState();
  }

  /** 结构与库存保持原位；只换算当前频率定义的时长和历史时间坐标。 */
  public switchStandardTickRate(nextRate: number): void {
    const previousRate = this.topology.standardTickRate;
    if ((nextRate !== FACTORIO_DENSE_STANDARD_TICK_RATE_PER_SECOND
      && nextRate !== FACTORIO_DENSE_LOW_STANDARD_TICK_RATE_PER_SECOND)
      || !isSimulationWholeSecondTick(this.currentTickNumber, previousRate)
      || this.regionalGateTransfers !== null) {
      throw new Error(`Dense tick rate switch requires a committed whole-second boundary and 4/2 TPS; tick=${this.currentTickNumber}, rate=${nextRate}.`);
    }
    if (previousRate === nextRate) return;
    const scale = nextRate / previousRate;
    const convertTick = (tick: number) => convertSimulationPhaseTickBetweenRates(tick, previousRate, nextRate);
    this.recipePrograms = {
      ...this.recipePrograms,
      channels: this.recipePrograms.channels.map((channel) => ({
        ...channel,
        transportPeriodTicks: channel.transportPeriodTicks * scale,
        candidates: channel.candidates.map((recipe) => ({
          ...recipe, durationTicks: recipe.durationTicks * scale,
        })),
      })),
    };
    for (let index = 0; index < this.channelProgressTicks.length; index += 1) {
      // 断电等条件可能留下四分之一秒进度；Float64 保留半个低频 tick，不舍入。
      this.channelProgressTicks[index] = this.channelProgressTicks[index]! * scale;
    }
    for (let index = 0; index < this.deviceTransportPeriods.length; index += 1) {
      this.deviceTransportPeriods[index] = this.deviceTransportPeriods[index]! * scale;
    }
    for (let index = 0; index < this.admission.windowStartTicks.length; index += 1) {
      this.admission.windowStartTicks[index] = convertTick(this.admission.windowStartTicks[index]!);
      this.admission.moveTicks[index] = this.admission.moveTicks[index]!.map(convertTick);
    }
    this.warehouseStatsBuckets = this.warehouseStatsBuckets.map((bucket) => ({
      ...bucket, tickNumber: convertTick(bucket.tickNumber),
    }));
    for (let index = 0; index < this.warehouseLastChangedTicks.length; index += 1) {
      this.warehouseLastChangedTicks[index] = convertTick(this.warehouseLastChangedTicks[index]!);
    }
    this.warehouseStatsWindowCapacity = Math.max(1, nextRate * 60);
    this.currentTickNumber = convertTick(this.currentTickNumber);
    this.topology = { ...this.topology, standardTickRate: nextRate };
  }

  public restoreMigratedRuntime(
    previous: FactorioDenseSimulationKernel,
    resetDeviceIds: readonly string[],
  ): void {
    // AI-REMOVED 2026-09-19:
    // Reason: 该拦截使 topology 已有的 standard rate 配置无法用于运行中热切换。
    // Trigger: 用户要求 Dense 在 x4 及以上真实修改 standard TPS，不使用虚拟帧。
    // Evidence: tick 1 相位坐标换算可以精确识别 4 → 2 的合法边界；Dense Worker 迁移回归已覆盖 4 → 2 → 4 运行态保留。
    // Replacement: 下方 convertSimulationPhaseTickBetweenRatesExact 检查与全套 rate-aware 迁移。
    // Risk: 中；新增 rate-dependent 状态时必须同步扩展迁移缩放。
    // Human Review: Required
    //
    // Original code:
    // if (previous.topology.standardTickRate !== this.topology.standardTickRate) {
    //   throw new Error("Dense topology migration cannot change the standard tick rate.");
    // }
    const migratedTickNumber = convertSimulationPhaseTickBetweenRatesExact(
      previous.currentTickNumber,
      previous.topology.standardTickRate,
      this.topology.standardTickRate,
    );
    if (migratedTickNumber === null) {
      throw new Error(
        `Dense standard tick rate cannot switch from ${previous.topology.standardTickRate} to ${this.topology.standardTickRate} at tick ${previous.currentTickNumber}.`,
      );
    }

    const resetDevices = new Set(resetDeviceIds);
    const stateCheckpoint = this.deviceStates.checkpoint();
    const oldStates = new Map(previous.deviceStates.programs.map((program, index) => [program.deviceId, index]));
    this.deviceStates.programs.forEach((program, index) => {
      const oldIndex = oldStates.get(program.deviceId);
      if (oldIndex === undefined || resetDevices.has(program.deviceId)) return;
      const oldState = previous.deviceStates.programs[oldIndex]!.states[previous.deviceStates.indexes[oldIndex]!];
      if (!oldState) return;
      const nextState = program.states.findIndex(state => state.id === oldState.id);
      if (nextState < 0) return;
      stateCheckpoint.indexes[index] = nextState;
      stateCheckpoint.enteredSeconds[index] = previous.deviceStates.enteredSeconds[oldIndex]!;
      stateCheckpoint.timerStartedSeconds[index] = previous.deviceStates.timerStartedSeconds[oldIndex]!;
      stateCheckpoint.deadlineSeconds[index] = previous.deviceStates.deadlineSeconds[oldIndex]!;
    });
    this.deviceStates.restore(stateCheckpoint);
    this.cultivation.restoreSnapshots(Math.max(0, migratedTickNumber - 1) / this.topology.standardTickRate,
      id => resetDevices.has(id) ? undefined : previous.cultivation.snapshot(id));
    this.rebuildStateEnvironment();
    const preservedDeviceIds = new Set<string>();
    this.currentTickNumber = migratedTickNumber;
    // 迁移后的拓扑索引可能变化，旧帧的传输事件不能带入新拓扑。
    this.currentTickTransfers = createEmptyFactorioDenseTransfers();
    this.baseBatteryJoulesValue = previous.baseBatteryJoulesValue;
    this.nextRecipeRunId = previous.nextRecipeRunId;
    for (const [itemId, perMinute] of Object.entries(
      this.topology.regionalResourceSupply?.finitePerMinuteByItemId ?? {},
    )) {
      if (
        previous.topology.regionalResourceSupply?.finitePerMinuteByItemId[itemId]
        !== perMinute
      ) {
        continue;
      }
      const itemIndex = this.lookup.itemIndexById.get(itemId);
      const previousItemIndex = previous.lookup.itemIndexById.get(itemId);
      if (itemIndex === undefined || previousItemIndex === undefined) {
        continue;
      }
      this.regionalResourceRemainderSixths[itemIndex] =
        previous.regionalResourceRemainderSixths[previousItemIndex] ?? 0;
    }

    for (let deviceIndex = 0; deviceIndex < this.layout.dictionary.deviceIds.length; deviceIndex += 1) {
      const deviceId = this.layout.dictionary.deviceIds[deviceIndex]!;
      const previousDeviceIndex = previous.lookup.deviceIndexById.get(deviceId);
      const device = this.topology.devices[deviceId];
      if (
        resetDevices.has(deviceId)
        || previousDeviceIndex === undefined
        || device === undefined
      ) {
        continue;
      }
      preservedDeviceIds.add(deviceId);
      this.state.deviceFlags[deviceIndex] = previous.state.deviceFlags[previousDeviceIndex]!;
      this.waterPurifierManualRemainders[deviceIndex] =
        previous.waterPurifierManualRemainders[previousDeviceIndex] ?? 0;

      for (const nodeId of device.nodeIds) {
        const node = this.topology.nodes[nodeId];
        if (node === undefined) continue;
        for (const slotId of node.slotIds) {
          const slotIndex = this.lookup.slotIndexById.get(slotId);
          const previousSlotIndex = previous.lookup.slotIndexById.get(slotId);
          if (slotIndex === undefined || previousSlotIndex === undefined) continue;
          const source = this.cheatSourcesBySlotIndex.get(slotIndex);
          if (source !== undefined) {
            const previousSource = previous.cheatSourcesBySlotIndex.get(previousSlotIndex);
            if (previousSource === undefined) continue;
            const previousSourceItemId = previous.topology.devices[deviceId]?.cheatSource?.itemId;
            const previousItemIndex = mapFactorioDenseItemIndex(previous.layout, this.lookup, previousSource.itemIndex);
            // 嵌入场景重装时，运行中的换料选择也可能被写回新拓扑。
            if (previousSourceItemId !== device.cheatSource?.itemId && previousItemIndex !== source.itemIndex) continue;
            if (source.itemIndex !== previousItemIndex) {
              source.itemIndex = previousItemIndex;
              this.cheatSourceItemsSnapshot = null;
            }
          }
          const previousStorageIndex = previous.layout.slotStorageIndexes[previousSlotIndex]!;
          const previousOwnsStorage = previousStorageIndex === previousSlotIndex;
          const previousItemIndex = previousOwnsStorage
            ? previous.state.slotItemIndexes[previousSlotIndex]!
            : FACTORIO_DENSE_INDEX_NONE;
          this.state.slotItemIndexes[slotIndex] = mapFactorioDenseItemIndex(
            previous.layout,
            this.lookup,
            previousItemIndex,
          );
          this.state.slotCounts[slotIndex] = previousOwnsStorage
            ? previous.state.slotCounts[previousSlotIndex]!
            : 0;
          this.state.slotReserved[slotIndex] = 0;
          this.state.slotFlags[slotIndex] = this.layout.slotInitialFlags[slotIndex]!;
        }
      }
    }

    this.normalizeMigratedSlotAliases();
    this.restoreMigratedRecipeChannels(previous, preservedDeviceIds);
    this.restoreMigratedAdmissionCounters(previous, preservedDeviceIds);
    this.restoreMigratedRoutingCursors(previous, preservedDeviceIds);
    this.restoreMigratedWarehouseStats(previous);
    this.resetConflictingMigratedTransportComponents();
    this.refreshEnvironmentChannels();
    this.activeEnvironments = this.recipePrograms.environment.snapshots();
    this.refreshPowerState(false);
    this.updateDeviceBlockStates();
    this.periodicEnvironment?.seek(this.periodicTime());
    this.state.clearDirtyState();
  }

  public createWarehouseStatsDelta(
    includeAll: boolean,
    changedStorageIndexes: readonly number[],
  ): FactorioDenseWarehouseStatsDelta {
    const changedItemIndexes = new FactorioDenseIndexSet(this.layout.dictionary.itemIds.length);
    if (includeAll) {
      for (let itemIndex = 0; itemIndex < this.layout.dictionary.itemIds.length; itemIndex += 1) {
        if (this.shouldPresentWarehouseItem(itemIndex)) changedItemIndexes.add(itemIndex);
      }
      this.warehouseStatsDirtyItemIndexes.clear();
    } else {
      this.warehouseStatsDirtyItemIndexes.drain((itemIndex) => {
        changedItemIndexes.add(itemIndex);
      });
      for (const storageIndex of changedStorageIndexes) {
        const itemIndex = this.warehouseItemIndexesByStorageIndex[storageIndex]!;
        if (itemIndex !== FACTORIO_DENSE_INDEX_NONE) changedItemIndexes.add(itemIndex);
      }
    }

    const changed: number[] = [];
    changedItemIndexes.drain((itemIndex) => changed.push(itemIndex));
    changed.sort(compareNumbers);
    const patched: number[] = [];
    const numbers: number[] = [];
    const flags: number[] = [];
    const removed: number[] = [];
    const statsWindowReady = this.currentTickNumber >= this.warehouseStatsWindowCapacity;
    for (const itemIndex of changed) {
      if (!this.shouldPresentWarehouseItem(itemIndex)) {
        removed.push(itemIndex);
        continue;
      }
      const warehouse = this.readWarehouseItem(itemIndex);
      patched.push(itemIndex);
      numbers.push(
        statsWindowReady ? this.warehouseProducedTotals[itemIndex]! : 0,
        statsWindowReady ? this.warehouseConsumedTotals[itemIndex]! : 0,
        warehouse.count,
        this.warehouseLastChangedTicks[itemIndex]!,
      );
      flags.push(warehouse.infinite ? 1 : 0);
    }
    return {
      statsWindowReady,
      changedItemIndexes: Uint32Array.from(patched),
      changedItemNumbers: Float64Array.from(numbers),
      changedItemFlags: Uint8Array.from(flags),
      removedItemIndexes: Uint32Array.from(removed),
    };
  }

  public createDeviceSnapshot(deviceIndex: number): RuntimeDeviceSnapshot {
    const channelRecipes: Record<string, RuntimeDeviceRecipeSnapshot | null> = {};
    let firstRecipe: RuntimeDeviceRecipeSnapshot | null = null;
    const start = this.recipePrograms.deviceChannelOffsets[deviceIndex]!;
    const end = this.recipePrograms.deviceChannelOffsets[deviceIndex + 1]!;
    for (let offset = start; offset < end; offset += 1) {
      const channelIndex = this.recipePrograms.deviceChannelIndexes[offset]!;
      const channel = this.recipePrograms.channels[channelIndex]!;
      const recipe = this.createChannelRecipeSnapshot(channel);
      if (recipe !== null || this.channelRunIds[channelIndex] !== 0) {
        channelRecipes[channel.channelId] = recipe;
      }
      firstRecipe ??= recipe;
    }
    const statusWarning = this.deviceStatusWarnings[deviceIndex];
    return {
      deviceId: this.layout.dictionary.deviceIds[deviceIndex]!,
      block: this.state.deviceFlags[deviceIndex] !== 0,
      ...(statusWarning === undefined ? {} : { statusWarning }),
      recipe: firstRecipe,
      channelRecipes,
      admissionCounters: this.createAdmissionCounterSnapshots(deviceIndex),
      cultivation: this.cultivation.snapshot(this.layout.dictionary.deviceIds[deviceIndex]!),
      ...(this.stateMachineByDevice !== null && this.stateMachineByDevice[deviceIndex]! >= 0
        ? { deviceState: this.deviceStates.snapshot(this.stateMachineByDevice[deviceIndex]!) } : {}),
    };
  }

  public advanceToTick(
    targetTickNumber: number,
    onCommittedTick?: (result: FactorioDenseKernelTickResult) => void,
  ): FactorioDenseKernelTickResult | null {
    if (!Number.isSafeInteger(targetTickNumber) || targetTickNumber < this.currentTickNumber) {
      throw new Error(
        `Dense kernel cannot advance from tick ${this.currentTickNumber} to ${targetTickNumber}.`,
      );
    }

    let latestResult: FactorioDenseKernelTickResult | null = null;
    while (this.currentTickNumber < targetTickNumber) {
      this.currentTickNumber += 1;
      latestResult = this.advanceOneTick();
      onCommittedTick?.(latestResult);
    }
    return latestResult;
  }

  public prepareRegionalEpoch(
    epochNumber: number,
    onCommittedTick?: (result: FactorioDenseKernelTickResult) => void,
  ): {
    readonly tickNumber: number;
    readonly demandedOutletIds: readonly string[];
  } {
    const regional = this.requireRegionalOptions();
    if (this.regionalGateTransfers !== null) {
      throw new Error(`Dense regional gate is already paused at epoch ${this.regionalGateEpochNumber}.`);
    }
    const gateTickNumber = resolveRegionalGateTick(
      epochNumber,
      this.topology.standardTickRate,
    );
    if (gateTickNumber <= this.currentTickNumber) {
      throw new Error(`Dense regional epoch ${epochNumber} gate ${gateTickNumber} has already passed.`);
    }
    this.advanceToTick(gateTickNumber - 1, onCommittedTick);
    this.currentTickNumber = gateTickNumber;
    // 区域闸门尚未提交，不能把上一 tick 的传输标记为当前 tick 的展示数据。
    this.currentTickTransfers = createEmptyFactorioDenseTransfers();
    const transfers = createTransferAccumulator();
    this.beginTick(transfers);
    this.regionalGateTransfers = transfers;
    this.regionalGateEpochNumber = epochNumber;

    const demandedOutletIds: string[] = [];
    for (const outletId of regional.table.orderedOutletIds) {
      const outlet = regional.table.outletById[outletId];
      if (outlet?.baseId !== regional.baseId) continue;
      const edgeIndex = this.lookup.edgeIndexById.get(outlet.transferEdgeId);
      const itemIndex = this.lookup.itemIndexById.get(outlet.itemId);
      if (
        edgeIndex !== undefined
        && itemIndex !== undefined
        && this.canApplyRegionalOutlet(edgeIndex, itemIndex)
      ) {
        demandedOutletIds.push(outletId);
      }
    }
    return { tickNumber: gateTickNumber, demandedOutletIds };
  }

  public applyRegionalGrant(
    epochNumber: number,
    grantedOutletIds: readonly string[],
  ): FactorioDenseRegionalGrantResult {
    const regional = this.requireRegionalOptions();
    const transfers = this.regionalGateTransfers;
    if (transfers === null || this.regionalGateEpochNumber !== epochNumber) {
      throw new Error(`Dense regional gate is not paused at epoch ${epochNumber}.`);
    }
    for (const outletId of grantedOutletIds) {
      const outlet = regional.table.outletById[outletId];
      if (outlet?.baseId !== regional.baseId) {
        throw new Error(`Dense regional grant contains invalid outlet "${outletId}".`);
      }
      const edgeIndex = this.lookup.edgeIndexById.get(outlet.transferEdgeId);
      const itemIndex = this.lookup.itemIndexById.get(outlet.itemId);
      const sourceSlotIndex = this.lookup.slotIndexById.get(outlet.sourceCompiledSlotId);
      if (edgeIndex === undefined || itemIndex === undefined || sourceSlotIndex === undefined) {
        throw new Error(`Dense regional grant cannot resolve outlet "${outletId}".`);
      }
      const targetNodeIndex = this.layout.edgeTargetNodeIndexes[edgeIndex]!;
      const targetSlotIndex = this.selectTargetSlot(targetNodeIndex, itemIndex);
      if (targetSlotIndex === FACTORIO_DENSE_INDEX_NONE || !this.canApplyRegionalOutlet(edgeIndex, itemIndex)) {
        throw new Error(`Dense regional grant cannot be applied to outlet "${outletId}".`);
      }
      this.state.produce(targetSlotIndex, itemIndex, 1);
      this.refreshTransportComponentForSlot(targetSlotIndex);
      this.markRoutingPortsMoved(edgeIndex);
      this.recordAdmissionMove(edgeIndex);
      transfers.edgeIndexes.push(edgeIndex);
      transfers.sourceSlotIndexes.push(sourceSlotIndex);
      transfers.targetSlotIndexes.push(targetSlotIndex);
      transfers.itemIndexes.push(itemIndex);
      transfers.amounts.push(1);
    }
    this.rotateRoutingCursors();
    this.finishTick();
    const deposits = [...this.regionalDeposits.entries()]
      .filter(([, amount]) => amount > 0)
      .sort(compareNumberEntries)
      .map(([itemIndex, amount]) => ({
        itemId: this.layout.dictionary.itemIds[itemIndex]!,
        amount,
      }));
    this.regionalDeposits.clear();
    const result = createKernelTickResult(this.currentTickNumber, transfers);
    this.currentTickTransfers = result.transfers;
    return {
      result,
      deposits,
    };
  }

  public finalizeRegionalEpoch(
    epochNumber: number,
    nextWarehouseCounts: Readonly<Record<string, number>>,
  ): void {
    if (this.regionalGateEpochNumber !== epochNumber || this.regionalGateTransfers === null) {
      throw new Error(`Dense regional gate is not ready to finalize epoch ${epochNumber}.`);
    }
    this.setRegionalWarehouseCounts(nextWarehouseCounts);
    this.regionalGateTransfers = null;
    this.regionalGateEpochNumber = null;
  }

  private advanceOneTick(): FactorioDenseKernelTickResult {
    const transfers = createTransferAccumulator();
    this.beginTick(transfers);
    this.finishTick();
    const result = createKernelTickResult(this.currentTickNumber, transfers);
    this.currentTickTransfers = result.transfers;
    return result;
  }

  private beginTick(transfers: FactorioDenseTransferAccumulator): void {
    // AI-CORRECTION 2026-11-25: 统计清空必须早于周期区域补结算，
    // 否则降频遗留的到期转化会写入上一轮已提交的统计集合后又被本 tick 清空。
    this.currentTickProduced.clear();
    this.currentTickConsumed.clear();
    if (this.periodicEnvironment !== null) {
      const time = this.periodicTime();
      // 降频后可能留下仍在旧频率网格上的到期点，使用该时点最近已递交的库存。
      while (this.periodicEnvironment.nextBoundary < time) this.periodicEnvironment.settle(this.periodicEnvironment.nextBoundary);
    }
    this.applySingleBaseRegionalResourceSupply();
    this.normalizeAdmissionWindows();
    this.refreshPowerState(true);
    this.refreshEnvironmentChannels();
    this.activeEnvironments = this.recipePrograms.environment.snapshots();
    this.cultivation.advance(Math.max(0, this.currentTickNumber - 1) / this.topology.standardTickRate);
    this.flushCultivationChanges();
    this.advanceRunningRecipes();
    this.applyWaterPurifierManualOutput();
    this.applyCheatSourceBatches();

    this.moveExternalTransfers(transfers);
  }

  private finishTick(): void {
    this.settleWaitingRecipes();
    if (this.deviceStates.programs.length > 0) this.processDeviceStates();
    this.cultivation.refresh();
    this.flushCultivationChanges();
    this.refreshEnvironmentChannels();
    this.activeEnvironments = this.recipePrograms.environment.snapshots();
    this.startIdleRecipes();
    if (this.periodicEnvironment) this.periodicEnvironment.settle(this.periodicTime());
    const rebuildingDepotRecipe = this.rebuildingDepotRecipe;
    if (rebuildingDepotRecipe !== undefined) {
      settleRegionalRebuildingDepot(rebuildingDepotRecipe, this.currentTickNumber, this.topology.standardTickRate,
        ({ slotIndex, itemIndex }) => this.state.slotItemIndexes[slotIndex] === itemIndex
          ? this.state.slotCounts[slotIndex]! - this.state.slotReserved[slotIndex]!
          : 0,
        ({ slotIndex, itemIndex, count }) => {
          this.state.consume(slotIndex, itemIndex, count, false);
          this.recordWarehouseStat(this.currentTickConsumed, itemIndex, count);
        });
    }
    this.applyBlockageAutoClearance();
    this.refreshEnvironmentChannels();
    this.activeEnvironments = this.recipePrograms.environment.snapshots();
    this.updateDeviceBlockStates();
    this.commitWarehouseStatsTick();
  }

  private periodicTime(): number {
    return periodicEnvironmentTimeUnits(this.currentTickNumber, this.topology.standardTickRate);
  }

  private transformPeriodicSlot(slotId: string, transform: (itemId: string) => string): boolean {
    const storageIndex = this.lookup.slotIndexById.get(slotId)!;
    if (this.state.slotCounts[storageIndex] !== 1 || this.state.resolveEffectiveIgnoreStock(storageIndex)) return false;
    const oldIndex = this.state.slotItemIndexes[storageIndex]!;
    if (oldIndex === FACTORIO_DENSE_INDEX_NONE) return false;
    const oldId = this.layout.dictionary.itemIds[oldIndex]!;
    const newId = transform(oldId);
    if (newId === oldId) return true;
    const newIndex = this.lookup.itemIndexById.get(newId)!;

    if (this.state.slotReserved[storageIndex]! > 0) {
      const channelIndexes = new Set<number>();
      const start = this.layout.storageSlotViewOffsets[storageIndex]!;
      const end = this.layout.storageSlotViewOffsets[storageIndex + 1]!;
      for (let offset = start; offset < end; offset += 1) {
        const view = this.layout.storageSlotViewIndexes[offset]!;
        const device = this.layout.nodeDeviceIndexes[this.layout.slotNodeIndexes[view]!]!;
        for (let index = this.recipePrograms.deviceChannelOffsets[device]!;
          index < this.recipePrograms.deviceChannelOffsets[device + 1]!; index += 1) {
          channelIndexes.add(this.recipePrograms.deviceChannelIndexes[index]!);
        }
      }
      for (const channelIndex of channelIndexes) {
        const reservations = this.channelReservations[channelIndex];
        if (!reservations?.some(entry => !entry.ignoreStock && this.layout.slotStorageIndexes[entry.slotIndex] === storageIndex)) continue;
        const updated = reservations.map(entry => !entry.ignoreStock && this.layout.slotStorageIndexes[entry.slotIndex] === storageIndex
          ? { ...entry, itemIndex: newIndex } : entry);
        this.channelReservations[channelIndex] = updated;
        this.channelInputItems[channelIndex] = aggregateInputItems(updated);
        this.state.dirtyDeviceIndexes.add(this.recipePrograms.channels[channelIndex]!.deviceIndex);
      }
    }
    this.state.replaceSlotItem(storageIndex, newIndex);
    // 2026-11-25: 区域概率转化是非配方产出通道，按实际替换记录 1 件旧物品消耗与 1 件新物品产出，
    // 与配方统计共用同一分钟窗口；概率未命中或映射不匹配时上方已提前返回，不产生统计。
    this.recordWarehouseStat(this.currentTickConsumed, oldIndex, 1);
    this.recordWarehouseStat(this.currentTickProduced, newIndex, 1);
    return true;
  }

  /**
   * 单基地模式在与区域仓库一致的 10 秒边界提交有限地区资源。
   * 余量以六分之一物品为单位保存，避免浮点累计误差。
   */
  // AI-CORRECTION 2026-09-17: 单 kernel 区域模式与单基地模式共用本地资源供给；仅旧多 Worker Epoch 会话跳过此路径。

  private applySingleBaseRegionalResourceSupply(): void {
    if (this.regionalOptions !== null) {
      return;
    }
    const finiteRates = this.topology.regionalResourceSupply
      ?.finitePerMinuteByItemId ?? {};
    if (Object.keys(finiteRates).length === 0) {
      return;
    }

    const windowTicks = this.topology.standardTickRate * 10;
    if (
      this.currentTickNumber <= 1
      || (this.currentTickNumber - 1) % windowTicks !== 0
    ) {
      return;
    }

    for (const [itemId, perMinute] of Object.entries(finiteRates)) {
      const itemIndex = this.lookup.itemIndexById.get(itemId);
      if (itemIndex === undefined) {
        continue;
      }
      const numerator = this.regionalResourceRemainderSixths[itemIndex]!
        + perMinute;
      const amount = Math.floor(numerator / 6);
      this.regionalResourceRemainderSixths[itemIndex] = numerator % 6;
      if (amount <= 0) {
        continue;
      }

      const warehouseSlotIndex = this.warehouseSlotIndexesByItemIndex[itemIndex]!;
      if (warehouseSlotIndex === FACTORIO_DENSE_INDEX_NONE) {
        continue;
      }
      const acceptedAmount = Math.min(amount, this.getRemainingCapacity(warehouseSlotIndex));
      this.state.produce(warehouseSlotIndex, itemIndex, acceptedAmount);
      this.recordWarehouseStat(this.currentTickProduced, itemIndex, acceptedAmount);
    }
  }

  private advanceRunningRecipes(): void {
    let authorizationDeviceIndex = FACTORIO_DENSE_INDEX_NONE;
    let consumptionAuthorizedForFrame = true;
    for (const channel of this.recipePrograms.channels) {
      if (channel.deviceIndex !== authorizationDeviceIndex) {
        authorizationDeviceIndex = channel.deviceIndex;
        consumptionAuthorizedForFrame = this.isDeviceConsumptionAuthorized(
          channel.deviceIndex,
        );
      }
      if (this.channelStates[channel.index] !== CHANNEL_RUNNING) {
        continue;
      }
      const recipe = this.getRunningProgram(channel);
      if (
        (
          !channel.consumptionChannel
          && (
            !this.hasDevicePower(channel.deviceIndex)
            || !consumptionAuthorizedForFrame
          )
        )
        || !this.recipePrograms.environment.satisfied(recipe.environmentBinding)
      ) {
        continue;
      }

      this.channelProgressTicks[channel.index] =
        this.channelProgressTicks[channel.index]! + 1;
      this.state.dirtyDeviceIndexes.add(channel.deviceIndex);
      if (this.channelProgressTicks[channel.index]! < recipe.durationTicks) {
        continue;
      }

      this.channelProgressTicks[channel.index] = recipe.durationTicks;
      this.channelStates[channel.index] = CHANNEL_WAITING_OUTPUT;
      this.tryCompleteRecipe(channel, recipe);
    }
  }

  private settleWaitingRecipes(): void {
    for (const channel of this.recipePrograms.channels) {
      if (this.channelStates[channel.index] !== CHANNEL_WAITING_OUTPUT) {
        continue;
      }
      this.tryCompleteRecipe(channel, this.getRunningProgram(channel));
    }
  }

  private startIdleRecipes(): void {
    for (const channelIndex of this.recipePrograms.startChannelIndexes) {
      const channel = this.recipePrograms.channels[channelIndex]!;
      if (channel.startPolicy === "environment-demand" && !isSimulationWholeSecondTick(this.currentTickNumber, this.topology.standardTickRate)) continue;
      let requestedRecipeIndex = -1;
      if (channel.startPolicy === "state") {
        requestedRecipeIndex = this.resolveStateStartRecipeIndex(channel.index);
        if (requestedRecipeIndex < 0) continue;
      }
      if (
        this.channelStates[channel.index] !== CHANNEL_IDLE
        || !this.isDeviceTransferPhase(channel.deviceIndex)
        || (
          !channel.consumptionChannel
          && (
            !this.hasDevicePower(channel.deviceIndex)
            || !this.isDeviceConsumptionAuthorized(channel.deviceIndex)
          )
        )
      ) {
        continue;
      }
      const candidateStart = requestedRecipeIndex < 0 ? 0 : requestedRecipeIndex;
      const candidateEnd = requestedRecipeIndex < 0 ? channel.candidates.length : requestedRecipeIndex + 1;
      const executable = channel.hasProbabilityCandidates ? [] as FactorioDenseRecipeStartCandidate[] : null;
      let hasExecutableOrdinary = false;
      for (let recipeIndex = candidateStart; recipeIndex < candidateEnd; recipeIndex += 1) {
        const recipe = channel.candidates[recipeIndex]!;
        if (executable !== null && hasExecutableOrdinary && recipe.probability === undefined) continue;
        if (channel.startPolicy === "state" && recipeIndex !== requestedRecipeIndex) continue;
        if (!this.canSelectRecipeInputs(channel, recipe)) continue;
        const reservations = this.selectRecipeInputs(channel, recipe);
        if (reservations === null) {
          continue;
        }
        if (executable !== null) {
          executable.push({ recipeIndex, recipe, reservations });
          if (recipe.probability === undefined) hasExecutableOrdinary = true;
          continue;
        }
        this.commitRecipeStart(channel, recipeIndex, recipe, reservations);
        this.refreshEnvironmentChannels();
        break;
      }
      if (executable !== null && executable.length > 0) {
        const selected = selectProbabilisticRecipe(executable, candidate => candidate.recipe.probability, this.recipeRandom);
        this.commitRecipeStart(channel, selected.recipeIndex, selected.recipe, selected.reservations);
        this.refreshEnvironmentChannels();
      }
    }
  }

// AI-REMOVED 2026-11-02:
// Reason: Dense 与 Legacy 共用概率选择及随机能力，移除 Dense 私有副本。
// Trigger: ST2-RQ-046 Legacy 支持。
// Evidence: 两种引擎适用同一候选选择规则和固定种子算法。
// Replacement: src/simulation/recipe-selection/index.ts
// Risk: Low；随机状态仍由运行会话持有，不进入检查点。
// Human Review: Required
// Original code:
  //   private selectProbabilityRecipe(candidates: readonly FactorioDenseRecipeStartCandidate[]): FactorioDenseRecipeStartCandidate {
  //     if (candidates.length === 1) return candidates[0]!;
  //     let firstOrdinary: FactorioDenseRecipeStartCandidate | undefined;
  //     let maxProbability = 0;
  //     let totalProbability = 0;
  //     for (const candidate of candidates) {
  //       const probability = candidate.recipe.probability;
  //       if (probability === undefined) firstOrdinary ??= candidate;
  //       else {
  //         maxProbability = Math.max(maxProbability, probability);
  //         totalProbability += probability;
  //       }
  //     }
  //     if (maxProbability === 0) return firstOrdinary!;
  //     const sample = this.recipeRandom.next();
  //     // 混合且总概率不超过 1 时保留普通配方区间，半开边界归下一候选。
  //     if (firstOrdinary !== undefined && totalProbability <= 1) {
  //       let cumulative = 0;
  //       for (const candidate of candidates) {
  //         if (candidate.recipe.probability === undefined) continue;
  //         cumulative += candidate.recipe.probability;
  //         if (sample < cumulative) return candidate;
  //       }
  //       return firstOrdinary;
  //     }
  //     // 先按最大权重缩放，避免多个合法有限大值相加溢出。
  //     let scaledTotal = 0;
  //     for (const candidate of candidates) {
  //       if (candidate.recipe.probability !== undefined) scaledTotal += candidate.recipe.probability / maxProbability;
  //     }
  //     const target = sample * scaledTotal;
  //     let cumulative = 0;
  //     let lastProbability = candidates[0]!;
  //     for (const candidate of candidates) {
  //       if (candidate.recipe.probability === undefined) continue;
  //       lastProbability = candidate;
  //       cumulative += candidate.recipe.probability / maxProbability;
  //       if (target < cumulative) return candidate;
  //     }
  //     // 浮点尾差仅落到最后一个概率候选，不能落到普通配方或空闲。
  //     return lastProbability;
  //   }
  //

  private commitRecipeStart(
    channel: FactorioDenseRecipeChannelProgram,
    recipeIndex: number,
    recipe: FactorioDenseRecipeProgram,
    reservations: readonly FactorioDenseRecipeReservation[],
  ): void {
    const inputItems = aggregateInputItems(reservations);
    if (recipe.recipeType === "immediate-consume") {
      for (const reservation of reservations) {
        this.state.consume(
          reservation.slotIndex,
          reservation.itemIndex,
          reservation.amount,
          reservation.ignoreStock,
        );
        this.refreshTransportComponentForSlot(reservation.slotIndex);
      }
      this.channelReservations[channel.index] = [];
      if (channel.producer) this.recordWarehouseConsumption(inputItems);
    } else {
      for (const reservation of reservations) {
        if (!reservation.ignoreStock) {
          this.state.adjustReserved(reservation.slotIndex, reservation.amount);
        }
      }
      this.channelReservations[channel.index] = reservations;
    }
    this.channelInputItems[channel.index] = inputItems;
    this.channelRecipeIndexes[channel.index] = recipeIndex;
    this.channelProgressTicks[channel.index] = 0;
    this.channelStates[channel.index] = CHANNEL_RUNNING;
    if (recipe.environmentBinding.providerIndex >= 0) this.dirtyEnvironmentChannels.add(channel.index);
    this.channelRunIds[channel.index] = this.nextRecipeRunId;
    this.nextRecipeRunId += 1;
    this.state.dirtyDeviceIndexes.add(channel.deviceIndex);
  }

  private tryCompleteRecipe(
    channel: FactorioDenseRecipeChannelProgram,
    recipe: FactorioDenseRecipeProgram,
  ): boolean {
    if (!this.isDeviceTransferPhase(channel.deviceIndex)) {
      return false;
    }
    const reservations = this.channelReservations[channel.index] ?? [];
    const inputItems = this.channelInputItems[channel.index] ?? [];
    const placements = this.selectRecipeOutputs(
      channel,
      recipe,
      reservations,
      inputItems,
    );
    if (placements === null) {
      return false;
    }

    if (recipe.recipeType === "reserved-item") {
      for (const reservation of reservations) {
        if (!reservation.ignoreStock) {
          this.state.adjustReserved(reservation.slotIndex, -reservation.amount);
        }
        this.state.consume(
          reservation.slotIndex,
          reservation.itemIndex,
          reservation.amount,
          reservation.ignoreStock,
        );
        this.refreshTransportComponentForSlot(reservation.slotIndex);
      }
      if (channel.producer) this.recordWarehouseConsumption(inputItems);
    }
    for (const placement of placements) {
      if (recipe.warehouseOutput && this.regionalOptions !== null) this.recordRegionalDeposit(placement.itemIndex, placement.amount);
      else this.state.produce(placement.slotIndex, placement.itemIndex, placement.amount);
      this.refreshTransportComponentForSlot(placement.slotIndex);
    }
    if (channel.producer) {
      for (const placement of placements) {
        this.recordWarehouseStat(this.currentTickProduced, placement.itemIndex, placement.amount);
      }
    }
    if (recipe.warehouseSubmit) {
      this.submitDeviceInventoryToWarehouse(channel.deviceIndex);
    }

    if (this.stateMachineByDevice !== null) this.deviceStates.completed(this.stateMachineByChannel[channel.index]!, recipe.recipeId);
    if (recipe.environmentBinding.providerIndex >= 0) this.dirtyEnvironmentChannels.add(channel.index);
    this.onRecipeCompleted?.(this.currentTickNumber, this.layout.dictionary.deviceIds[channel.deviceIndex]!,
      channel.channelId, recipe.recipeId);
    this.channelRecipeIndexes[channel.index] = FACTORIO_DENSE_INDEX_NONE;
    this.channelProgressTicks[channel.index] = 0;
    this.channelStates[channel.index] = CHANNEL_IDLE;
    this.channelReservations[channel.index] = null;
    this.channelInputItems[channel.index] = null;
    this.state.dirtyDeviceIndexes.add(channel.deviceIndex);
    return true;
  }

  private resolveStateStartRecipeIndex(channelIndex: number): number {
    const machineIndex = this.stateMachineByChannel[channelIndex]!;
    return machineIndex < 0
      ? -1
      : this.stateRecipeIndexes[machineIndex]![this.deviceStates.indexes[machineIndex]!] ?? -1;
  }

  private canSelectRecipeInputs(
    channel: FactorioDenseRecipeChannelProgram,
    recipe: FactorioDenseRecipeProgram,
  ): boolean {
    const { environment } = this.recipePrograms;
    const { providerIndex } = recipe.environmentBinding;
    return (channel.startPolicy !== "environment-demand"
        || (providerIndex >= 0 && environment.providerDemand[providerIndex] !== 0))
      && environment.satisfied(recipe.environmentBinding)
      && !this.isRecipeAlreadyRunningOnSiblingChannel(channel, recipe.recipeId);
  }

  private selectRecipeInputs(
    channel: FactorioDenseRecipeChannelProgram,
    recipe: FactorioDenseRecipeProgram,
  ): readonly FactorioDenseRecipeReservation[] | null {
    const reservations: FactorioDenseRecipeReservation[] = [];
    const locallyTakenByStorageIndex = new Map<number, number>();
    for (const input of recipe.inputs) {
      let remaining = input.amount;
      for (const slotIndex of channel.ingredientSlotIndexes) {
        if (remaining <= 0) {
          break;
        }
        const storageIndex = this.layout.slotStorageIndexes[slotIndex]!;
        const itemIndex = this.state.slotItemIndexes[storageIndex]!;
        if (itemIndex === FACTORIO_DENSE_INDEX_NONE || !this.recipeRuleMatches(input, itemIndex)) {
          continue;
        }
        const ignoreStock = this.state.resolveEffectiveIgnoreStock(slotIndex);
        const available = ignoreStock
          ? Number.POSITIVE_INFINITY
          : this.state.slotCounts[storageIndex]!
            - this.state.slotReserved[storageIndex]!
            - (locallyTakenByStorageIndex.get(storageIndex) ?? 0);
        if (available <= 0) {
          continue;
        }
        const amount = Math.min(available, remaining);
        reservations.push({ slotIndex, itemIndex, amount, ignoreStock });
        locallyTakenByStorageIndex.set(
          storageIndex,
          (locallyTakenByStorageIndex.get(storageIndex) ?? 0) + amount,
        );
        remaining -= amount;
      }
      if (remaining > 0) {
        return null;
      }
    }
    return reservations;
  }

  private selectRecipeOutputs(
    channel: FactorioDenseRecipeChannelProgram,
    recipe: FactorioDenseRecipeProgram,
    reservations: readonly FactorioDenseRecipeReservation[],
    inputItems: readonly FactorioDenseRecipeInputItem[],
  ): readonly FactorioDenseRecipeOutputPlacement[] | null {
    const virtualItems = new Map<number, number>();
    const virtualCounts = new Map<number, number>();
    if (recipe.recipeType === "reserved-item") {
      for (const reservation of reservations) {
        if (reservation.ignoreStock) {
          continue;
        }
        const storageIndex = this.layout.slotStorageIndexes[reservation.slotIndex]!;
        const nextCount = this.readVirtualCount(storageIndex, virtualCounts)
          - reservation.amount;
        virtualCounts.set(storageIndex, nextCount);
        if (nextCount === 0) {
          virtualItems.set(storageIndex, FACTORIO_DENSE_INDEX_NONE);
        }
      }
    }

    if (recipe.warehouseOutput) {
      const placements: FactorioDenseRecipeOutputPlacement[] = [];
      for (const output of recipe.outputs) {
        const slotIndex = this.warehouseSlotIndexesByItemIndex[output.value]!;
        if (slotIndex === FACTORIO_DENSE_INDEX_NONE) return null;
        const storage = this.layout.slotStorageIndexes[slotIndex]!;
        const amount = this.cultivation.outputAmount(this.layout.dictionary.deviceIds[channel.deviceIndex]!, output.amount);
        const count = this.readVirtualCount(storage, virtualCounts) + amount;
        if (count > this.resolveSlotCapacity(slotIndex, storage)) return null;
        virtualCounts.set(storage, count);
        placements.push({ slotIndex, itemIndex: output.value, amount });
      }
      return placements;
    }
    const placements: FactorioDenseRecipeOutputPlacement[] = [];
    const firstInputItemIndex = inputItems[0]?.itemIndex ?? FACTORIO_DENSE_INDEX_NONE;
    for (const output of recipe.outputs) {
      const itemIndex = output.kind === FACTORIO_DENSE_RECIPE_ITEM_SAME_AS_INPUT
        ? firstInputItemIndex
        : output.value;
      if (itemIndex === FACTORIO_DENSE_INDEX_NONE) {
        return null;
      }
      for (let amount = 0; amount < output.amount; amount += 1) {
        const slotIndex = this.selectVirtualRecipeOutputSlot(
          channel.productSlotIndexes,
          itemIndex,
          virtualItems,
          virtualCounts,
        );
        if (slotIndex === FACTORIO_DENSE_INDEX_NONE) {
          return null;
        }
        const storageIndex = this.layout.slotStorageIndexes[slotIndex]!;
        virtualItems.set(storageIndex, itemIndex);
        virtualCounts.set(
          storageIndex,
          this.readVirtualCount(storageIndex, virtualCounts) + 1,
        );
        placements.push({ slotIndex, itemIndex, amount: 1 });
      }
    }
    return placements;
  }

  private moveExternalTransfers(output: {
    readonly edgeIndexes: number[];
    readonly sourceSlotIndexes: number[];
    readonly targetSlotIndexes: number[];
    readonly itemIndexes: number[];
    readonly amounts: number[];
  }): void {
    this.usedPhysicalConnectionFlags.fill(0);
    this.movedRoutingPortFlags.fill(0);
    this.prepareRoutingBuckets();
    let allowPriorityFallback = false;
    while (true) {
      let movedInPass = false;
      for (
        let sourceRank = 0;
        sourceRank < this.maxRoutingGroupPortCount;
        sourceRank += 1
      ) {
        for (
          let targetRank = 0;
          targetRank < this.maxRoutingGroupPortCount;
          targetRank += 1
        ) {
          const bucketIndex = sourceRank * this.maxRoutingGroupPortCount + targetRank;
          for (
            let edgeIndex = this.routingBucketHeads[bucketIndex]!;
            edgeIndex !== FACTORIO_DENSE_INDEX_NONE;
            edgeIndex = this.routingEdgeNextIndexes[edgeIndex]!
          ) {
            if (this.regionalOutletIdsByEdgeIndex[edgeIndex] !== null) {
              continue;
            }
            const physicalIndex = this.edgePhysicalConnectionIndexes[edgeIndex]!;
            if (
              this.usedPhysicalConnectionFlags[physicalIndex] !== 0
              || (!allowPriorityFallback
                && this.hasUnspentHigherPriorityPhysicalConnection(edgeIndex))
              || !this.canEdgeTransferAtCurrentPhase(edgeIndex)
            ) {
              continue;
            }
            const selection = this.selectTransfer(edgeIndex);
            if (
              selection === null
              || this.hasAvailableEarlierInput(edgeIndex, allowPriorityFallback)
            ) {
              continue;
            }
            const sourceStorageIndex = this.layout.slotStorageIndexes[
              selection.sourceSlotIndex
            ]!;
            const ignoreStock = this.state.resolveEffectiveIgnoreStock(
              selection.sourceSlotIndex,
            );
            this.state.consume(
              selection.sourceSlotIndex,
              selection.itemIndex,
              1,
              ignoreStock,
            );
            if (this.isRegionalWarehouseSlot(selection.targetSlotIndex)) {
              this.recordRegionalDeposit(selection.itemIndex, 1);
            } else {
              this.state.produce(selection.targetSlotIndex, selection.itemIndex, 1);
            }
            this.refreshTransportComponentForSlot(selection.sourceSlotIndex);
            this.refreshTransportComponentForSlot(selection.targetSlotIndex);
            if (
              !ignoreStock
              && this.state.slotCounts[sourceStorageIndex]!
                < this.state.slotReserved[sourceStorageIndex]!
            ) {
              throw new Error("Dense transfer consumed reserved recipe input.");
            }

            this.usedPhysicalConnectionFlags[physicalIndex] = 1;
            this.markRoutingPortsMoved(edgeIndex);
            this.recordAdmissionMove(edgeIndex);
            output.edgeIndexes.push(edgeIndex);
            output.sourceSlotIndexes.push(selection.sourceSlotIndex);
            output.targetSlotIndexes.push(selection.targetSlotIndex);
            output.itemIndexes.push(selection.itemIndex);
            output.amounts.push(1);
            movedInPass = true;
          }
        }
      }
      if (movedInPass) {
        allowPriorityFallback = false;
        continue;
      }
      if (!allowPriorityFallback) {
        allowPriorityFallback = true;
        continue;
      }
      break;
    }
    this.rotateRoutingCursors();

    // AI-REMOVED 2026-09-03:
    // Reason: 同一 Node 的不同物理端口可以在同一 tick 各接收一次；Node 级互斥会错误压低多端口设备吞吐。
    // Trigger: 新版求解器与旧求解器 Blueprint 差分，确认旧 Stage 3 允许同 Node 多条独立连接完成搬运。
    // Evidence: dual-oven-xiranite 的多路设备需要依赖端口容量与物理连接约束，而非 usedTargetNodes 全局互斥。
    // Replacement: usedPhysicalConnectionFlags + 槽位/共享容量检查。
    // Risk: Medium - 后续 Blueprint 差分继续覆盖多输入汇聚和共享容量。
    // Human Review: Required
    //
    // Original code:
    // const usedTargetNodes = new Uint8Array(this.layout.dictionary.nodeIds.length);
    // || usedTargetNodes[targetNodeIndex] !== 0
    // usedTargetNodes[targetNodeIndex] = 1;
  }

  private prepareRoutingBuckets(): void {
    this.routingBucketHeads.fill(FACTORIO_DENSE_INDEX_NONE);
    this.routingEdgeNextIndexes.fill(FACTORIO_DENSE_INDEX_NONE);
    // AI-REMOVED 2026-09-09:
    // Reason: 正序遍历配合链表头插会反转 topology edgeOrder，使同一物理端口绑定的存储槽按 6→1 选择。
    // Trigger: 协议存储箱三路同 tick 穿透必须只使用 storage_slot_1，Dense 实际从 storage_slot_6 开始。
    // Evidence: 定向测试在 1000ms 门禁 tick 的 transfer 指向 device:storage/node:storage_slot_6.input-view；edgeOrder 原本按槽组 1→6 编译。
    // Replacement: 下方逆序遍历后头插，保持 bucket 内 topology edgeOrder。
    // Risk: Medium；统一修正所有共享物理端口多 Node 边的选择顺序。
    // Human Review: Required
    //
    // Original code:
    // for (let edgeIndex = 0; edgeIndex < this.layout.dictionary.edgeIds.length; edgeIndex += 1) {
    for (
      let edgeIndex = this.layout.dictionary.edgeIds.length - 1;
      edgeIndex >= 0;
      edgeIndex -= 1
    ) {
      const sourceRank = this.resolveEdgeRoutingRank(edgeIndex, true);
      const targetRank = this.resolveEdgeRoutingRank(edgeIndex, false);
      const bucketIndex = sourceRank * this.maxRoutingGroupPortCount + targetRank;
      this.routingEdgeNextIndexes[edgeIndex] = this.routingBucketHeads[bucketIndex]!;
      this.routingBucketHeads[bucketIndex] = edgeIndex;
    }
  }

  private resolveEdgeRoutingRank(edgeIndex: number, source: boolean): number {
    const groupIndex = source
      ? this.layout.edgeSourceRoutingGroupIndexes[edgeIndex]!
      : this.layout.edgeTargetRoutingGroupIndexes[edgeIndex]!;
    const portIndex = source
      ? this.layout.edgeSourceRoutingPortIndexes[edgeIndex]!
      : this.layout.edgeTargetRoutingPortIndexes[edgeIndex]!;
    const portCount = this.layout.routingGroupPortOffsets[groupIndex + 1]!
      - this.layout.routingGroupPortOffsets[groupIndex]!;
    const cursor = this.state.routingCursors[groupIndex]! % portCount;
    return (portIndex - cursor + portCount) % portCount;
  }

  // AI-REMOVED 2026-10-07:
  // Reason: 旧候选表仅记录输出端高优先级连接，输入端跨组竞争遗漏优先级。
  // Trigger: 用户反馈汇流器自定义优先级在多种 1/5/9 组合下错误选路。
  // Evidence: 最小三路持续输入场景可复现低优先级独占；组内 rank 不包含组间优先级。
  // Replacement: 下方 compileHigherPriorityPhysicalIndexesByEdgeIndex 同时编译输入与输出约束。
  // Risk: 所有多输入节点共用此行为；断供回退、轮询和原输出优先级由回归覆盖。
  // Human Review: Required
  //
  // AI-CORRECTION 2026-10-07: 上述输入/输出统一等待方案已撤回；输出实现恢复原状，
  // 输入优先级由 compileInputRoutingEdgeIndexesByGroupIndex + hasAvailableEarlierInput 统一处理。
  // Original code:
  // private compileHigherPriorityPhysicalIndexesByEdgeIndex(): readonly Uint32Array[] {
  //   const physicalIndexesByRoutingLaneAndPriority = new Map<
  //     string,
  //     Map<number, Set<number>>
  //   >();
  //   for (let edgeIndex = 0; edgeIndex < this.layout.dictionary.edgeIds.length; edgeIndex += 1) {
  //     const edgeId = this.layout.dictionary.edgeIds[edgeIndex]!;
  //     const edge = this.topology.transferEdges[edgeId];
  //     const port = edge === undefined ? undefined : this.topology.ports[edge.sourcePortId];
  //     if (port === undefined) {
  //       continue;
  //     }
  //     const sourceNodeIndex = this.layout.edgeSourceNodeIndexes[edgeIndex]!;
  //     const laneKey = `${sourceNodeIndex}\u0000${port.kind}\u0000${port.isPipe ? 1 : 0}`;
  //     const physicalIndexesByPriority =
  //       physicalIndexesByRoutingLaneAndPriority.get(laneKey) ?? new Map();
  //     const physicalIndexes = physicalIndexesByPriority.get(port.priorityGroup) ?? new Set();
  //     physicalIndexes.add(this.edgePhysicalConnectionIndexes[edgeIndex]!);
  //     physicalIndexesByPriority.set(port.priorityGroup, physicalIndexes);
  //     physicalIndexesByRoutingLaneAndPriority.set(laneKey, physicalIndexesByPriority);
  //   }
  //
  //   return this.layout.dictionary.edgeIds.map((edgeId, edgeIndex) => {
  //     const edge = this.topology.transferEdges[edgeId];
  //     const port = edge === undefined ? undefined : this.topology.ports[edge.sourcePortId];
  //     if (edge === undefined || port === undefined) {
  //       return new Uint32Array(0);
  //     }
  //
  //     const physicalIndexes = new Set<number>();
  //     const sourceNodeIndex = this.layout.edgeSourceNodeIndexes[edgeIndex]!;
  //     const laneKey = `${sourceNodeIndex}\u0000${port.kind}\u0000${port.isPipe ? 1 : 0}`;
  //     const physicalIndexesByPriority =
  //       physicalIndexesByRoutingLaneAndPriority.get(laneKey);
  //     for (const [priorityGroup, candidatePhysicalIndexes] of
  //       physicalIndexesByPriority ?? []) {
  //       if (priorityGroup >= port.priorityGroup) {
  //         continue;
  //       }
  //       for (const physicalIndex of candidatePhysicalIndexes) {
  //         physicalIndexes.add(physicalIndex);
  //       }
  //     }
  //     return Uint32Array.from(physicalIndexes);
  //   });
  // }

  private compileHigherPriorityPhysicalIndexesByEdgeIndex(): readonly Uint32Array[] {
    // 输入与输出均先等待更高优先级的物理连接；无进展时由现有 fallback 放行。
    // 同优先级仍由独立轮询游标仲裁，不把连接扫描顺序当成优先级。
    // AI-CORRECTION 2026-10-07: 输入无货时统一放行会让 G9 越过仍有货的 G5；
    // 此表恢复仅约束输出，输入在 hasAvailableEarlierInput 中按当前可搬运性逐级选择。
    const physicalIndexesByRoutingLaneAndPriority = new Map<
      string,
      Map<number, Set<number>>
    >();
    for (let edgeIndex = 0; edgeIndex < this.layout.dictionary.edgeIds.length; edgeIndex += 1) {
      const edgeId = this.layout.dictionary.edgeIds[edgeIndex]!;
      const edge = this.topology.transferEdges[edgeId];
      const port = edge === undefined ? undefined : this.topology.ports[edge.sourcePortId];
      if (port === undefined) {
        continue;
      }
      const sourceNodeIndex = this.layout.edgeSourceNodeIndexes[edgeIndex]!;
      const laneKey = `${sourceNodeIndex}\u0000${port.kind}\u0000${port.isPipe ? 1 : 0}`;
      const physicalIndexesByPriority =
        physicalIndexesByRoutingLaneAndPriority.get(laneKey) ?? new Map();
      const physicalIndexes = physicalIndexesByPriority.get(port.priorityGroup) ?? new Set();
      physicalIndexes.add(this.edgePhysicalConnectionIndexes[edgeIndex]!);
      physicalIndexesByPriority.set(port.priorityGroup, physicalIndexes);
      physicalIndexesByRoutingLaneAndPriority.set(laneKey, physicalIndexesByPriority);
    }

    return this.layout.dictionary.edgeIds.map((edgeId, edgeIndex) => {
      const edge = this.topology.transferEdges[edgeId];
      const port = edge === undefined ? undefined : this.topology.ports[edge.sourcePortId];
      if (edge === undefined || port === undefined) {
        return new Uint32Array(0);
      }

      const physicalIndexes = new Set<number>();
      const sourceNodeIndex = this.layout.edgeSourceNodeIndexes[edgeIndex]!;
      const laneKey = `${sourceNodeIndex}\u0000${port.kind}\u0000${port.isPipe ? 1 : 0}`;
      const physicalIndexesByPriority =
        physicalIndexesByRoutingLaneAndPriority.get(laneKey);
      for (const [priorityGroup, candidatePhysicalIndexes] of
        physicalIndexesByPriority ?? []) {
        if (priorityGroup >= port.priorityGroup) {
          continue;
        }
        for (const physicalIndex of candidatePhysicalIndexes) {
          physicalIndexes.add(physicalIndex);
        }
      }
      return Uint32Array.from(physicalIndexes);
    });
  }

  private hasUnspentHigherPriorityPhysicalConnection(edgeIndex: number): boolean {
    return this.higherPriorityPhysicalIndexesByEdgeIndex[edgeIndex]?.some(
      (physicalIndex) => this.usedPhysicalConnectionFlags[physicalIndex] === 0,
    ) === true;
  }

  // AI-REMOVED 2026-10-07:
  // Reason: 输入竞争候选仅包含同一优先级组，跨组的高优先级输入无法阻止低优先级抢占。
  // Trigger: 汇流器 1/5/9 自定义优先级组合错误选路。
  // Evidence: 三路满载场景低优先级独占；最高优先级断供后仍需在剩余候选中择优。
  // Replacement: 下方同一输入 Node、端口类型和物流介质内的高优先级及同级候选表。
  // Risk: 输入仲裁为公共逻辑，须覆盖断供回退、放置顺序和既有输出优先级。
  // Human Review: Required
  //
  // Original code:
  // private compileInputRoutingEdgeIndexesByGroupIndex(): ReadonlyMap<number, Uint32Array> {
  //   const indexesByGroupIndex = new Map<number, number[]>();
  //   for (let edgeIndex = 0; edgeIndex < this.layout.dictionary.edgeIds.length; edgeIndex += 1) {
  //     const groupIndex = this.layout.edgeTargetRoutingGroupIndexes[edgeIndex]!;
  //     const portCount = this.layout.routingGroupPortOffsets[groupIndex + 1]!
  //       - this.layout.routingGroupPortOffsets[groupIndex]!;
  //     if (portCount <= 1) {
  //       continue;
  //     }
  //     const indexes = indexesByGroupIndex.get(groupIndex) ?? [];
  //     indexes.push(edgeIndex);
  //     indexesByGroupIndex.set(groupIndex, indexes);
  //   }
  //   return new Map([...indexesByGroupIndex].map(([groupIndex, indexes]) =>
  //     [groupIndex, Uint32Array.from(indexes)],
  //   ));
  // }

  private compileInputRoutingEdgeIndexesByGroupIndex(): ReadonlyMap<number, Uint32Array> {
    const indexesByLane = new Map<string, number[]>();
    const laneByGroupIndex = new Map<number, { readonly key: string; readonly priority: number }>();
    for (let edgeIndex = 0; edgeIndex < this.layout.dictionary.edgeIds.length; edgeIndex += 1) {
      const edgeId = this.layout.dictionary.edgeIds[edgeIndex]!;
      const edge = this.topology.transferEdges[edgeId];
      const port = edge === undefined ? undefined : this.topology.ports[edge.targetPortId];
      if (port === undefined) {
        continue;
      }
      const nodeIndex = this.layout.edgeTargetNodeIndexes[edgeIndex]!;
      const key = `${nodeIndex}\u0000${port.kind}\u0000${port.isPipe ? 1 : 0}`;
      const indexes = indexesByLane.get(key) ?? [];
      indexes.push(edgeIndex);
      indexesByLane.set(key, indexes);
      laneByGroupIndex.set(this.layout.edgeTargetRoutingGroupIndexes[edgeIndex]!, {
        key,
        priority: port.priorityGroup,
      });
    }

    const indexesByGroupIndex = new Map<number, Uint32Array>();
    for (const [groupIndex, lane] of laneByGroupIndex) {
      const indexes = indexesByLane.get(lane.key)!.filter((edgeIndex) => {
        const candidateGroup = this.layout.edgeTargetRoutingGroupIndexes[edgeIndex]!;
        return laneByGroupIndex.get(candidateGroup)!.priority <= lane.priority;
      });
      if (indexes.length > 1) {
        indexesByGroupIndex.set(groupIndex, Uint32Array.from(indexes));
      }
    }
    return indexesByGroupIndex;
  }

  private compileInputRoutingPriorityByEdgeIndex(): Uint8Array {
    const priorities = new Uint8Array(this.layout.dictionary.edgeIds.length);
    for (let edgeIndex = 0; edgeIndex < priorities.length; edgeIndex += 1) {
      const edge = this.topology.transferEdges[this.layout.dictionary.edgeIds[edgeIndex]!];
      const port = edge === undefined ? undefined : this.topology.ports[edge.targetPortId];
      priorities[edgeIndex] = port?.priorityGroup ?? 0;
    }
    return priorities;
  }

  private hasAvailableEarlierInput(edgeIndex: number, allowPriorityFallback: boolean): boolean {
    const targetRank = this.resolveEdgeRoutingRank(edgeIndex, false);
    // AI-REMOVED 2026-10-07:
    // Reason: 组内首位不代表全局最高优先级，单端口组也必须检查更高优先级输入。
    // Trigger: 自定义优先级组被当作相同顺位竞争。
    // Evidence: 三组各只有一个端口时 targetRank 都为 0。
    // Replacement: 下方按高优先级候选和同级轮询位置共同检查。
    // Risk: Low；单输入节点没有竞争候选，仍直接通过。
    // Human Review: Required
    // Original code:
    // if (targetRank === 0) {
    //   return false;
    // }
    const groupIndex = this.layout.edgeTargetRoutingGroupIndexes[edgeIndex]!;
    const sourceRank = this.resolveEdgeRoutingRank(edgeIndex, true);
    const targetPriority = this.inputRoutingPriorityByEdgeIndex[edgeIndex]!;
    // 缓存可能在本轮扫描中途腾空；后续入口必须重新检查之前因满载而跳过的入口。
    // 仅让位于当前输出顺位之前的候选，保持输出调度顺序并避免互相等待。
    // AI-CORRECTION 2026-10-22: 上一行的顺位约束只适用于同级候选。更高优先级候选的
    // 候选表不含本入口，不会反向等待；若仍比较两个不同来源设备的输出顺位，
    // 来源为多出口分流器（游标常不在该出口）时高优先级入口会被跳过，低优先级入口抢先填满缓存。
    for (const earlierEdgeIndex of this.inputRoutingEdgeIndexesByGroupIndex.get(groupIndex) ?? []) {
      const isSamePriority = this.inputRoutingPriorityByEdgeIndex[earlierEdgeIndex] === targetPriority;
      if (
        (isSamePriority
          && ((this.layout.edgeTargetRoutingGroupIndexes[earlierEdgeIndex] === groupIndex
            && this.resolveEdgeRoutingRank(earlierEdgeIndex, false) >= targetRank)
            || this.resolveEdgeRoutingRank(earlierEdgeIndex, true) > sourceRank))
        || this.regionalOutletIdsByEdgeIndex[earlierEdgeIndex] !== null
        || this.usedPhysicalConnectionFlags[
          this.edgePhysicalConnectionIndexes[earlierEdgeIndex]!
        ] !== 0
        || (!allowPriorityFallback
          && this.hasUnspentHigherPriorityPhysicalConnection(earlierEdgeIndex))
        || !this.canEdgeTransferAtCurrentPhase(earlierEdgeIndex)
      ) {
        continue;
      }
      if (this.selectTransfer(earlierEdgeIndex) !== null) {
        return true;
      }
    }
    return false;
  }

  private markRoutingPortsMoved(edgeIndex: number): void {
    const sourceGroupIndex = this.layout.edgeSourceRoutingGroupIndexes[edgeIndex]!;
    const targetGroupIndex = this.layout.edgeTargetRoutingGroupIndexes[edgeIndex]!;
    const sourceOffset = this.layout.routingGroupPortOffsets[sourceGroupIndex]!
      + this.layout.edgeSourceRoutingPortIndexes[edgeIndex]!;
    const targetOffset = this.layout.routingGroupPortOffsets[targetGroupIndex]!
      + this.layout.edgeTargetRoutingPortIndexes[edgeIndex]!;
    this.movedRoutingPortFlags[sourceOffset] = 1;
    this.movedRoutingPortFlags[targetOffset] = 1;
  }

  private rotateRoutingCursors(): void {
    for (
      let groupIndex = 0;
      groupIndex < this.layout.dictionary.routingCursorKeys.length;
      groupIndex += 1
    ) {
      const start = this.layout.routingGroupPortOffsets[groupIndex]!;
      const end = this.layout.routingGroupPortOffsets[groupIndex + 1]!;
      const portCount = end - start;
      const cursor = this.state.routingCursors[groupIndex]! % portCount;
      let anyMoved = false;
      for (let portIndex = start; portIndex < end; portIndex += 1) {
        if (this.movedRoutingPortFlags[portIndex] !== 0) {
          anyMoved = true;
          break;
        }
      }
      if (!anyMoved) {
        continue;
      }

      let skipped = 0;
      for (let rank = 0; rank < portCount; rank += 1) {
        const portOffset = start + ((cursor + rank) % portCount);
        if (
          this.layout.routingGroupConnectedFlags[portOffset] === 0
          || this.movedRoutingPortFlags[portOffset] !== 0
        ) {
          skipped += 1;
          continue;
        }
        break;
      }
      const nextCursor = (cursor + skipped) % portCount;
      if (nextCursor !== cursor) {
        this.state.routingCursors[groupIndex] = nextCursor;
        this.state.dirtyRoutingCursorIndexes.add(groupIndex);
      }
    }
  }

  private resolveMaxRoutingGroupPortCount(): number {
    let maximum = 1;
    for (
      let groupIndex = 0;
      groupIndex < this.layout.dictionary.routingCursorKeys.length;
      groupIndex += 1
    ) {
      maximum = Math.max(
        maximum,
        this.layout.routingGroupPortOffsets[groupIndex + 1]!
          - this.layout.routingGroupPortOffsets[groupIndex]!,
      );
    }
    return maximum;
  }

  private selectTransfer(edgeIndex: number): {
    readonly sourceSlotIndex: number;
    readonly targetSlotIndex: number;
    readonly itemIndex: number;
  } | null {
    const sourceNodeIndex = this.layout.edgeSourceNodeIndexes[edgeIndex]!;
    const targetNodeIndex = this.layout.edgeTargetNodeIndexes[edgeIndex]!;
    const sourceStart = this.layout.nodeSlotOffsets[sourceNodeIndex]!;
    const sourceEnd = this.layout.nodeSlotOffsets[sourceNodeIndex + 1]!;
    // AI-REMOVED 2026-09-03:
    // Reason: 目标槽选择已集中到 selectTargetSlot，避免绕过 Node 内同物品单槽互斥语义。
    // Trigger: 武陵电池 Blueprint 中共享输入 Node 被同一液体占满多个槽，导致双产物配方永久阻塞。
    // Evidence: dense 运行态显示 mix_pool_1 的四个槽同时被 item_liquid_sewage 占满；旧 findInputSlotForItem 禁止该状态。
    // Replacement: selectTargetSlot。
    // Risk: Low - 仅移除重复的范围局部变量。
    // Human Review: Required
    //
    // Original code:
    // const targetStart = this.layout.nodeSlotOffsets[targetNodeIndex]!;
    // const targetEnd = this.layout.nodeSlotOffsets[targetNodeIndex + 1]!;

    for (let sourceOffset = sourceStart; sourceOffset < sourceEnd; sourceOffset += 1) {
      const sourceSlotIndex = this.layout.nodeSlotIndexes[sourceOffset]!;
      const sourceStorageIndex = this.layout.slotStorageIndexes[sourceSlotIndex]!;
      const itemIndex = this.state.slotItemIndexes[sourceStorageIndex]!;
      const ignoreStock = this.state.resolveEffectiveIgnoreStock(sourceSlotIndex);
      if (
        itemIndex === FACTORIO_DENSE_INDEX_NONE
        || (!ignoreStock
          && this.state.slotCounts[sourceStorageIndex]!
            - this.state.slotReserved[sourceStorageIndex]! <= 0)
        || !this.edgeAcceptsItem(edgeIndex, itemIndex)
        || !this.canAdmitItem(edgeIndex, itemIndex)
        || !this.canReleaseAdmittedItem(edgeIndex, itemIndex)
      ) {
        continue;
      }

      if (this.layout.nodeWarehouseSinkFlags[targetNodeIndex] !== 0) {
        const warehouseSlotIndex = this.warehouseSlotIndexesByItemIndex[itemIndex]!;
        if (
          warehouseSlotIndex !== FACTORIO_DENSE_INDEX_NONE
          && this.canTargetReceive(targetNodeIndex, warehouseSlotIndex, itemIndex)
        ) {
          return {
            sourceSlotIndex,
            targetSlotIndex: warehouseSlotIndex,
            itemIndex,
          };
        }
        continue;
      }

      const targetSlotIndex = this.selectTargetSlot(targetNodeIndex, itemIndex);
      if (targetSlotIndex !== FACTORIO_DENSE_INDEX_NONE) {
        return { sourceSlotIndex, targetSlotIndex, itemIndex };
      }
    }
    return null;
  }

  private selectTargetSlot(targetNodeIndex: number, itemIndex: number): number {
    const start = this.layout.nodeSlotOffsets[targetNodeIndex]!;
    const end = this.layout.nodeSlotOffsets[targetNodeIndex + 1]!;
    let firstEmptySlotIndex = FACTORIO_DENSE_INDEX_NONE;
    for (let offset = start; offset < end; offset += 1) {
      const slotIndex = this.layout.nodeSlotIndexes[offset]!;
      const storageIndex = this.layout.slotStorageIndexes[slotIndex]!;
      const currentItemIndex = this.state.slotItemIndexes[storageIndex]!;
      if (currentItemIndex === itemIndex) {
        return this.canTargetReceive(targetNodeIndex, slotIndex, itemIndex)
          ? slotIndex
          : FACTORIO_DENSE_INDEX_NONE;
      }
      if (
        firstEmptySlotIndex === FACTORIO_DENSE_INDEX_NONE
        && currentItemIndex === FACTORIO_DENSE_INDEX_NONE
        && this.canTargetReceive(targetNodeIndex, slotIndex, itemIndex)
      ) {
        firstEmptySlotIndex = slotIndex;
      }
    }
    return firstEmptySlotIndex;
  }

  private selectVirtualRecipeOutputSlot(
    productSlotIndexes: Uint32Array,
    itemIndex: number,
    virtualItems: ReadonlyMap<number, number>,
    virtualCounts: ReadonlyMap<number, number>,
  ): number {
    let offset = 0;
    while (offset < productSlotIndexes.length) {
      const nodeIndex = this.layout.slotNodeIndexes[productSlotIndexes[offset]!]!;
      let existingSlotIndex = FACTORIO_DENSE_INDEX_NONE;
      let firstEmptySlotIndex = FACTORIO_DENSE_INDEX_NONE;
      while (
        offset < productSlotIndexes.length
        && this.layout.slotNodeIndexes[productSlotIndexes[offset]!] === nodeIndex
      ) {
        const slotIndex = productSlotIndexes[offset]!;
        const storageIndex = this.layout.slotStorageIndexes[slotIndex]!;
        const currentItemIndex = virtualItems.get(storageIndex)
          ?? this.state.slotItemIndexes[storageIndex]!;
        if (currentItemIndex === itemIndex) {
          existingSlotIndex = slotIndex;
        } else if (
          firstEmptySlotIndex === FACTORIO_DENSE_INDEX_NONE
          && currentItemIndex === FACTORIO_DENSE_INDEX_NONE
          && this.getVirtualRemainingCapacity(
            slotIndex,
            itemIndex,
            virtualItems,
            virtualCounts,
          ) > 0
        ) {
          firstEmptySlotIndex = slotIndex;
        }
        offset += 1;
      }
      if (existingSlotIndex !== FACTORIO_DENSE_INDEX_NONE) {
        if (this.getVirtualRemainingCapacity(
          existingSlotIndex,
          itemIndex,
          virtualItems,
          virtualCounts,
        ) > 0) {
          return existingSlotIndex;
        }
        continue;
      }
      if (firstEmptySlotIndex !== FACTORIO_DENSE_INDEX_NONE) {
        return firstEmptySlotIndex;
      }
    }
    return FACTORIO_DENSE_INDEX_NONE;
  }

  private edgeAcceptsItem(edgeIndex: number, itemIndex: number): boolean {
    const excludeStart = this.layout.edgeExcludedItemOffsets[edgeIndex]!;
    const excludeEnd = this.layout.edgeExcludedItemOffsets[edgeIndex + 1]!;
    for (let offset = excludeStart; offset < excludeEnd; offset += 1) {
      if (this.layout.edgeExcludedItemIndexes[offset] === itemIndex) {
        return false;
      }
    }

    const kind = this.layout.edgeAcceptKinds[edgeIndex]!;
    const value = this.layout.edgeAcceptValues[edgeIndex]!;
    if (kind === 1) {
      return (this.layout.itemDomainFlags[itemIndex]! & value) !== 0;
    }
    return kind === 2 && value === itemIndex;
  }

  private canTargetReceive(
    _targetNodeIndex: number,
    targetSlotIndex: number,
    itemIndex: number,
  ): boolean {
    const targetStorageIndex = this.layout.slotStorageIndexes[targetSlotIndex]!;
    const lockItemIndex = this.layout.slotLockItemIndexes[targetSlotIndex]!;
    const currentItemIndex = this.state.slotItemIndexes[targetStorageIndex]!;
    if (
      (lockItemIndex !== FACTORIO_DENSE_INDEX_NONE && lockItemIndex !== itemIndex)
      || (this.layout.slotDomainFlags[targetSlotIndex]!
        & this.layout.itemDomainFlags[itemIndex]!) === 0
      || (currentItemIndex !== FACTORIO_DENSE_INDEX_NONE && currentItemIndex !== itemIndex)
      || this.getRemainingCapacity(targetSlotIndex) < 1
    ) {
      return false;
    }

    const componentIndex = this.layout.slotTransportComponentIndexes[targetSlotIndex]!;
    return componentIndex === FACTORIO_DENSE_INDEX_NONE
      || this.state.componentItemIndexes[componentIndex] === FACTORIO_DENSE_INDEX_NONE
      || this.state.componentItemIndexes[componentIndex] === itemIndex;
  }

  private resolveWarehouseCapacityForStorage(slotIndex: number, storageIndex: number): number | null {
    const itemIndex = this.warehouseItemIndexesByStorageIndex[storageIndex]!;
    if (itemIndex === FACTORIO_DENSE_INDEX_NONE) return null;
    const warehouseSlot = this.warehouseSlotIndexesByItemIndex[itemIndex]!;
    if (this.state.resolveEffectiveIgnoreStock(warehouseSlot)) {
      // 无限收货只属于普通仓库根槽，代理到该库存的设备视图仍按自身容量收货。
      return slotIndex === warehouseSlot ? Number.POSITIVE_INFINITY : null;
    }
    return this.warehouseCapacity;
  }

  private resolveSlotCapacity(slotIndex: number, storageIndex: number): number {
    const compiledCapacity = this.layout.slotCapacities[slotIndex]!;
    const warehouseCapacity = this.resolveWarehouseCapacityForStorage(slotIndex, storageIndex);
    if (warehouseCapacity === Number.POSITIVE_INFINITY) return warehouseCapacity;
    return warehouseCapacity === null ? compiledCapacity : Math.min(compiledCapacity, warehouseCapacity);
  }

  private getRemainingCapacity(slotIndex: number): number {
    const storageIndex = this.layout.slotStorageIndexes[slotIndex]!;
    const groupIndex = this.layout.slotCapacityGroupIndexes[storageIndex]!;
    if (groupIndex === FACTORIO_DENSE_INDEX_NONE) {
      return Math.max(
        0,
        this.resolveSlotCapacity(slotIndex, storageIndex) - this.state.slotCounts[storageIndex]!,
      );
    }
    const warehouseCapacity = this.resolveWarehouseCapacityForStorage(slotIndex, storageIndex);
    if (warehouseCapacity === Number.POSITIVE_INFINITY) return warehouseCapacity;
    let occupied = 0;
    const start = this.layout.capacityGroupSlotOffsets[groupIndex]!;
    const end = this.layout.capacityGroupSlotOffsets[groupIndex + 1]!;
    for (let offset = start; offset < end; offset += 1) {
      occupied += this.state.slotCounts[this.layout.capacityGroupSlotIndexes[offset]!]!;
    }
    const groupRemaining = this.layout.capacityGroupLimits[groupIndex]! - occupied;
    return Math.max(0, warehouseCapacity === null
      ? groupRemaining
      : Math.min(groupRemaining, warehouseCapacity - this.state.slotCounts[storageIndex]!));
  }

  private getVirtualRemainingCapacity(
    slotIndex: number,
    itemIndex: number,
    virtualItems: ReadonlyMap<number, number>,
    virtualCounts: ReadonlyMap<number, number>,
  ): number {
    const storageIndex = this.layout.slotStorageIndexes[slotIndex]!;
    const currentItemIndex = virtualItems.get(storageIndex)
      ?? this.state.slotItemIndexes[storageIndex]!;
    if (
      (currentItemIndex !== FACTORIO_DENSE_INDEX_NONE && currentItemIndex !== itemIndex)
      || (this.layout.slotLockItemIndexes[slotIndex] !== FACTORIO_DENSE_INDEX_NONE
        && this.layout.slotLockItemIndexes[slotIndex] !== itemIndex)
      || (this.layout.slotDomainFlags[slotIndex]!
        & this.layout.itemDomainFlags[itemIndex]!) === 0
    ) {
      return 0;
    }
    const componentIndex = this.layout.slotTransportComponentIndexes[slotIndex]!;
    if (
      componentIndex !== FACTORIO_DENSE_INDEX_NONE
      && this.state.componentItemIndexes[componentIndex] !== FACTORIO_DENSE_INDEX_NONE
      && this.state.componentItemIndexes[componentIndex] !== itemIndex
    ) {
      return 0;
    }

    const groupIndex = this.layout.slotCapacityGroupIndexes[storageIndex]!;
    if (groupIndex === FACTORIO_DENSE_INDEX_NONE) {
      return Math.max(
        0,
        this.resolveSlotCapacity(slotIndex, storageIndex)
          - this.readVirtualCount(storageIndex, virtualCounts),
      );
    }
    const warehouseCapacity = this.resolveWarehouseCapacityForStorage(slotIndex, storageIndex);
    if (warehouseCapacity === Number.POSITIVE_INFINITY) return warehouseCapacity;
    let occupied = 0;
    const start = this.layout.capacityGroupSlotOffsets[groupIndex]!;
    const end = this.layout.capacityGroupSlotOffsets[groupIndex + 1]!;
    for (let offset = start; offset < end; offset += 1) {
      occupied += this.readVirtualCount(
        this.layout.capacityGroupSlotIndexes[offset]!,
        virtualCounts,
      );
    }
    const groupRemaining = this.layout.capacityGroupLimits[groupIndex]! - occupied;
    return Math.max(0, warehouseCapacity === null
      ? groupRemaining
      : Math.min(groupRemaining, warehouseCapacity - this.readVirtualCount(storageIndex, virtualCounts)));
  }

  private readVirtualCount(
    storageIndex: number,
    virtualCounts: ReadonlyMap<number, number>,
  ): number {
    return virtualCounts.get(storageIndex) ?? this.state.slotCounts[storageIndex]!;
  }

  private recipeRuleMatches(rule: FactorioDenseRecipeItemRule, itemIndex: number): boolean {
    if (rule.kind === FACTORIO_DENSE_RECIPE_ITEM_ANY) {
      return true;
    }
    if (rule.kind === FACTORIO_DENSE_RECIPE_ITEM_DOMAIN) {
      return (this.layout.itemDomainFlags[itemIndex]! & rule.value) !== 0;
    }
    return rule.kind === FACTORIO_DENSE_RECIPE_ITEM_EXACT && rule.value === itemIndex;
  }

  private getRunningProgram(channel: FactorioDenseRecipeChannelProgram): FactorioDenseRecipeProgram {
    const recipeIndex = this.channelRecipeIndexes[channel.index]!;
    const recipe = channel.candidates[recipeIndex];
    if (recipeIndex === FACTORIO_DENSE_INDEX_NONE || recipe === undefined) {
      throw new Error(`Dense channel "${channel.channelId}" has invalid runtime recipe state.`);
    }
    return recipe;
  }

  private createChannelRecipeSnapshot(
    channel: FactorioDenseRecipeChannelProgram,
  ): RuntimeDeviceRecipeSnapshot | null {
    if (this.channelStates[channel.index] === CHANNEL_IDLE) {
      return null;
    }
    const recipe = this.getRunningProgram(channel);
    return {
      runId: `dense-recipe-run:${this.channelRunIds[channel.index]}`,
      recipeId: recipe.recipeId,
      recipeType: recipe.recipeType,
      progressTicks: this.channelProgressTicks[channel.index]!,
      durationTicks: recipe.durationTicks,
      isProgressing: this.isChannelProgressing(channel, recipe),
      state: this.channelStates[channel.index] === CHANNEL_RUNNING
        ? "running"
        : "waiting-output",
    };
  }

  private isChannelProgressing(
    channel: FactorioDenseRecipeChannelProgram,
    recipe: FactorioDenseRecipeProgram,
  ): boolean {
    return this.channelStates[channel.index] === CHANNEL_RUNNING
      && (
        channel.consumptionChannel
        || (
          this.hasDevicePower(channel.deviceIndex)
          && this.isDeviceConsumptionAuthorized(channel.deviceIndex)
        )
      )
      && (
        this.recipePrograms.environment.satisfied(recipe.environmentBinding)
      );
  }

  private isRecipeAlreadyRunningOnSiblingChannel(
    channel: FactorioDenseRecipeChannelProgram,
    recipeId: string,
  ): boolean {
    const device = this.requireDevice(channel.deviceIndex);
    // 消耗通道独立预留库存，普通生产通道仍遵守配方去重。
    if (channel.consumptionChannel || channel.projectionChannel || device.allowDuplicateRecipesAcrossChannels === true) {
      return false;
    }
    const start = this.recipePrograms.deviceChannelOffsets[channel.deviceIndex]!;
    const end = this.recipePrograms.deviceChannelOffsets[channel.deviceIndex + 1]!;
    for (let offset = start; offset < end; offset += 1) {
      const siblingIndex = this.recipePrograms.deviceChannelIndexes[offset]!;
      if (siblingIndex === channel.index || this.channelStates[siblingIndex] === CHANNEL_IDLE) {
        continue;
      }
      const sibling = this.recipePrograms.channels[siblingIndex]!;
      if (this.getRunningProgram(sibling).recipeId === recipeId) {
        return true;
      }
    }
    return false;
  }

  private isDeviceTransferPhase(deviceIndex: number): boolean {
    const period = this.deviceTransportPeriods[deviceIndex]!;
    return period === 0 || (this.currentTickNumber - 1) % period === 0;
  }

  private hasDevicePower(deviceIndex: number): boolean {
    const device = this.requireDevice(deviceIndex);
    return device.powerStatus !== "out-of-power-range"
      && !(
        this.powerMode === "real"
        && this.effectivePowerGeneration < this.effectiveTotalPowerDemand
        && device.requiresPower
      );
  }

  private isDeviceConsumptionAuthorized(deviceIndex: number): boolean {
    let hasConsumptionChannel = false;
    const start = this.recipePrograms.deviceChannelOffsets[deviceIndex]!;
    const end = this.recipePrograms.deviceChannelOffsets[deviceIndex + 1]!;
    for (let offset = start; offset < end; offset += 1) {
      const channelIndex = this.recipePrograms.deviceChannelIndexes[offset]!;
      const channel = this.recipePrograms.channels[channelIndex]!;
      if (!channel.consumptionChannel) {
        continue;
      }
      hasConsumptionChannel = true;
      if (this.channelStates[channelIndex] === CHANNEL_RUNNING) {
        return true;
      }
    }
    return !hasConsumptionChannel;
  }

  private canPatchSlotHoldItem(slotIndex: number, itemIndex: number): boolean {
    const lockItemIndex = this.layout.slotLockItemIndexes[slotIndex]!;
    return (lockItemIndex === FACTORIO_DENSE_INDEX_NONE || lockItemIndex === itemIndex)
      && (this.layout.slotDomainFlags[slotIndex]!
        & this.layout.itemDomainFlags[itemIndex]!) !== 0;
  }

  private resolvePatchCapacity(slotIndex: number): number {
    const storageIndex = this.layout.slotStorageIndexes[slotIndex]!;
    const groupIndex = this.layout.slotCapacityGroupIndexes[storageIndex]!;
    if (groupIndex === FACTORIO_DENSE_INDEX_NONE) {
      return this.resolveSlotCapacity(slotIndex, storageIndex);
    }
    const warehouseCapacity = this.resolveWarehouseCapacityForStorage(slotIndex, storageIndex);
    if (warehouseCapacity === Number.POSITIVE_INFINITY) return warehouseCapacity;
    let occupiedByOtherSlots = 0;
    const start = this.layout.capacityGroupSlotOffsets[groupIndex]!;
    const end = this.layout.capacityGroupSlotOffsets[groupIndex + 1]!;
    for (let offset = start; offset < end; offset += 1) {
      const candidateStorageIndex = this.layout.capacityGroupSlotIndexes[offset]!;
      if (candidateStorageIndex !== storageIndex) {
        occupiedByOtherSlots += this.state.slotCounts[candidateStorageIndex]!;
      }
    }
    const groupRemaining = this.layout.capacityGroupLimits[groupIndex]! - occupiedByOtherSlots;
    return Math.max(0, warehouseCapacity === null ? groupRemaining : Math.min(groupRemaining, warehouseCapacity));
  }

  private cancelDeviceRecipes(deviceIndex: number): void {
    const start = this.recipePrograms.deviceChannelOffsets[deviceIndex]!;
    const end = this.recipePrograms.deviceChannelOffsets[deviceIndex + 1]!;
    for (let offset = start; offset < end; offset += 1) {
      const channelIndex = this.recipePrograms.deviceChannelIndexes[offset]!;
      this.cancelChannelRecipe(channelIndex);
    }
    this.state.dirtyDeviceIndexes.add(deviceIndex);
  }

  private cancelChannelRecipe(channelIndex: number): void {
    const channel = this.recipePrograms.channels[channelIndex]!;
    const reservations = this.channelReservations[channelIndex] ?? [];
    for (const reservation of reservations) {
      if (!reservation.ignoreStock) this.state.adjustReserved(reservation.slotIndex, -reservation.amount);
    }
    if (this.channelStates[channelIndex] !== CHANNEL_IDLE) {
      const recipe = this.getRunningProgram(channel);
      if (recipe.environmentBinding.providerIndex >= 0) this.dirtyEnvironmentChannels.add(channelIndex);
    }
    this.channelRecipeIndexes[channelIndex] = FACTORIO_DENSE_INDEX_NONE;
    this.channelProgressTicks[channelIndex] = 0;
    this.channelStates[channelIndex] = CHANNEL_IDLE;
    this.channelRunIds[channelIndex] = 0;
    this.channelReservations[channelIndex] = null;
    this.channelInputItems[channelIndex] = null;
    this.state.dirtyDeviceIndexes.add(channel.deviceIndex);
  }

  private normalizeMigratedSlotAliases(): void {
    for (let slotIndex = 0; slotIndex < this.layout.dictionary.slotIds.length; slotIndex += 1) {
      const storageIndex = this.layout.slotStorageIndexes[slotIndex]!;
      if (storageIndex === slotIndex) continue;
      const sourceCount = this.state.slotCounts[slotIndex]!;
      const sourceItemIndex = this.state.slotItemIndexes[slotIndex]!;
      if (sourceCount > 0 && sourceItemIndex !== FACTORIO_DENSE_INDEX_NONE) {
        if (this.state.slotItemIndexes[storageIndex] === FACTORIO_DENSE_INDEX_NONE) {
          this.state.slotItemIndexes[storageIndex] = sourceItemIndex;
        }
        this.state.slotCounts[storageIndex] = this.state.slotCounts[storageIndex]! + sourceCount;
      }
      this.state.slotItemIndexes[slotIndex] = FACTORIO_DENSE_INDEX_NONE;
      this.state.slotCounts[slotIndex] = 0;
      this.state.slotReserved[slotIndex] = 0;
    }
  }

  private restoreMigratedRecipeChannels(
    previous: FactorioDenseSimulationKernel,
    preservedDeviceIds: ReadonlySet<string>,
  ): void {
    for (const channel of this.recipePrograms.channels) {
      const deviceId = this.layout.dictionary.deviceIds[channel.deviceIndex]!;
      if (!preservedDeviceIds.has(deviceId)) continue;
      const previousDeviceIndex = previous.lookup.deviceIndexById.get(deviceId);
      if (previousDeviceIndex === undefined) continue;
      const previousChannel = previous.findRecipeChannel(
        previousDeviceIndex,
        channel.channelId,
      );
      if (
        previousChannel === null
        || previous.channelStates[previousChannel.index] === CHANNEL_IDLE
      ) {
        continue;
      }

      const previousRecipe = previous.getRunningProgram(previousChannel);
      const recipeIndex = channel.candidates.findIndex((candidate) =>
        candidate.recipeId === previousRecipe.recipeId
        && candidate.recipeType === previousRecipe.recipeType
        // AI-CORRECTION 2026-09-19: standard TPS 热切换会等比例改变 durationTicks；迁移兼容性必须比较真实持续秒数。
        && candidate.durationTicks * previous.topology.standardTickRate
          === previousRecipe.durationTicks * this.topology.standardTickRate
      );
      if (recipeIndex < 0) continue;
      const reservations = this.mapMigratedReservations(
        previous,
        previous.channelReservations[previousChannel.index] ?? [],
      );
      const inputItems = this.mapMigratedInputItems(
        previous,
        previous.channelInputItems[previousChannel.index] ?? [],
      );
      if (reservations === null || inputItems === null) continue;

      const reservedByStorageIndex = new Map<number, number>();
      for (const reservation of reservations) {
        if (reservation.ignoreStock) continue;
        const storageIndex = this.layout.slotStorageIndexes[reservation.slotIndex]!;
        reservedByStorageIndex.set(
          storageIndex,
          (reservedByStorageIndex.get(storageIndex) ?? 0) + reservation.amount,
        );
      }
      if ([...reservedByStorageIndex].some(([storageIndex, amount]) =>
        this.state.slotReserved[storageIndex]! + amount
          > this.state.slotCounts[storageIndex]!
      )) {
        continue;
      }

      this.channelRecipeIndexes[channel.index] = recipeIndex;
      this.channelProgressTicks[channel.index] =
        previous.channelProgressTicks[previousChannel.index]!
          * this.topology.standardTickRate
          / previous.topology.standardTickRate;
      this.channelStates[channel.index] = previous.channelStates[previousChannel.index]!;
      this.channelRunIds[channel.index] = previous.channelRunIds[previousChannel.index]!;
      this.channelReservations[channel.index] = reservations;
      this.channelInputItems[channel.index] = inputItems;
      for (const [storageIndex, amount] of reservedByStorageIndex) {
        this.state.slotReserved[storageIndex] =
          this.state.slotReserved[storageIndex]! + amount;
      }
    }
  }

  private findRecipeChannel(
    deviceIndex: number,
    channelId: string,
  ): FactorioDenseRecipeChannelProgram | null {
    const start = this.recipePrograms.deviceChannelOffsets[deviceIndex]!;
    const end = this.recipePrograms.deviceChannelOffsets[deviceIndex + 1]!;
    for (let offset = start; offset < end; offset += 1) {
      const channel = this.recipePrograms.channels[
        this.recipePrograms.deviceChannelIndexes[offset]!
      ];
      if (channel?.channelId === channelId) return channel;
    }
    return null;
  }

  private mapMigratedReservations(
    previous: FactorioDenseSimulationKernel,
    reservations: readonly FactorioDenseRecipeReservation[],
  ): readonly FactorioDenseRecipeReservation[] | null {
    const mapped: FactorioDenseRecipeReservation[] = [];
    for (const reservation of reservations) {
      const slotId = previous.layout.dictionary.slotIds[reservation.slotIndex];
      const slotIndex = slotId === undefined
        ? undefined
        : this.lookup.slotIndexById.get(slotId);
      const itemIndex = mapFactorioDenseItemIndex(
        previous.layout,
        this.lookup,
        reservation.itemIndex,
      );
      if (slotIndex === undefined || itemIndex === FACTORIO_DENSE_INDEX_NONE) return null;
      mapped.push({
        slotIndex,
        itemIndex,
        amount: reservation.amount,
        ignoreStock: reservation.ignoreStock,
      });
    }
    return mapped;
  }

  private mapMigratedInputItems(
    previous: FactorioDenseSimulationKernel,
    inputItems: readonly FactorioDenseRecipeInputItem[],
  ): readonly FactorioDenseRecipeInputItem[] | null {
    const mapped: FactorioDenseRecipeInputItem[] = [];
    for (const item of inputItems) {
      const itemIndex = mapFactorioDenseItemIndex(previous.layout, this.lookup, item.itemIndex);
      if (itemIndex === FACTORIO_DENSE_INDEX_NONE) return null;
      mapped.push({ itemIndex, amount: item.amount });
    }
    return mapped;
  }

  private restoreMigratedAdmissionCounters(
    previous: FactorioDenseSimulationKernel,
    preservedDeviceIds: ReadonlySet<string>,
  ): void {
    for (let index = 0; index < this.admission.portIds.length; index += 1) {
      const portId = this.admission.portIds[index]!;
      const port = this.topology.ports[portId];
      const previousPort = previous.topology.ports[portId];
      const previousIndex = previous.admission.portIndexesById.get(portId);
      const windowSeconds = this.admission.windowSecondsByPortIndex[index]!;
      this.admission.windowStartTicks[index] = this.resolveAdmissionWindowStartTick(windowSeconds);
      if (
        port === undefined
        || previousPort === undefined
        || previousIndex === undefined
        || !preservedDeviceIds.has(port.deviceId)
        || port.admissionRule?.itemId !== previousPort.admissionRule?.itemId
        || windowSeconds !== previous.admission.windowSecondsByPortIndex[previousIndex]
      ) {
        continue;
      }
      this.admission.counts[index] = previous.admission.counts[previousIndex]!;
      this.admission.windowCounts[index] = previous.admission.windowCounts[previousIndex]!;
      this.admission.windowStartTicks[index] =
        this.convertMigratedPhaseTick(
          previous,
          previous.admission.windowStartTicks[previousIndex]!,
        );
      this.admission.pastWindowCounts[index] = [
        ...(previous.admission.pastWindowCounts[previousIndex] ?? []),
      ];
      this.admission.moveTicks[index] = [
        ...(previous.admission.moveTicks[previousIndex] ?? []).map((tickNumber) =>
          this.convertMigratedPhaseTick(previous, tickNumber)
        ),
      ];
    }
  }

  private restoreMigratedWarehouseStats(previous: FactorioDenseSimulationKernel): void {
    const mapEntries = (
      entries: readonly (readonly [itemIndex: number, amount: number])[],
    ): readonly (readonly [itemIndex: number, amount: number])[] => entries.flatMap(
      ([previousItemIndex, amount]) => {
        const itemIndex = mapFactorioDenseItemIndex(previous.layout, this.lookup, previousItemIndex);
        return itemIndex === FACTORIO_DENSE_INDEX_NONE ? [] : [[itemIndex, amount] as const];
      },
    );
    this.warehouseStatsBuckets = previous.warehouseStatsBuckets.map((bucket) => ({
      tickNumber: this.convertMigratedPhaseTick(previous, bucket.tickNumber),
      produced: mapEntries(bucket.produced),
      consumed: mapEntries(bucket.consumed),
    }));
    for (let previousItemIndex = 0; previousItemIndex < previous.layout.dictionary.itemIds.length; previousItemIndex += 1) {
      const itemIndex = mapFactorioDenseItemIndex(previous.layout, this.lookup, previousItemIndex);
      if (itemIndex === FACTORIO_DENSE_INDEX_NONE) continue;
      this.warehouseProducedTotals[itemIndex] = previous.warehouseProducedTotals[previousItemIndex] ?? 0;
      this.warehouseConsumedTotals[itemIndex] = previous.warehouseConsumedTotals[previousItemIndex] ?? 0;
      this.warehouseLastChangedTicks[itemIndex] = this.convertMigratedPhaseTick(
        previous,
        previous.warehouseLastChangedTicks[previousItemIndex] ?? 0,
      );
    }
  }

  private convertMigratedPhaseTick(
    previous: FactorioDenseSimulationKernel,
    tickNumber: number,
  ): number {
    return convertSimulationPhaseTickBetweenRates(
      tickNumber,
      previous.topology.standardTickRate,
      this.topology.standardTickRate,
    );
  }

  private restoreMigratedRoutingCursors(
    previous: FactorioDenseSimulationKernel,
    preservedDeviceIds: ReadonlySet<string>,
  ): void {
    const previousIndexByKey = new Map(
      previous.layout.dictionary.routingCursorKeys.map((key, index) => [key, index]),
    );
    for (
      let index = 0;
      index < this.layout.dictionary.routingCursorKeys.length;
      index += 1
    ) {
      const key = this.layout.dictionary.routingCursorKeys[index]!;
      const nodeMarkerIndex = key.indexOf(":node:");
      const preservesDevice = nodeMarkerIndex > 0
        && preservedDeviceIds.has(key.slice(0, nodeMarkerIndex));
      const previousIndex = previousIndexByKey.get(key);
      if (!preservesDevice || previousIndex === undefined) continue;
      this.state.routingCursors[index] = previous.state.routingCursors[previousIndex]!;
    }
  }

  private resetConflictingMigratedTransportComponents(): void {
    for (
      let componentIndex = 0;
      componentIndex < this.layout.dictionary.componentIds.length;
      componentIndex += 1
    ) {
      const itemIndexes = new Set<number>();
      const slotStart = this.layout.componentSlotOffsets[componentIndex]!;
      const slotEnd = this.layout.componentSlotOffsets[componentIndex + 1]!;
      for (let offset = slotStart; offset < slotEnd; offset += 1) {
        const storageIndex = this.layout.componentSlotIndexes[offset]!;
        if (this.state.slotCounts[storageIndex]! > 0) {
          itemIndexes.add(this.state.slotItemIndexes[storageIndex]!);
        }
      }
      if (itemIndexes.size > 1) {
        const deviceStart = this.layout.componentDeviceOffsets[componentIndex]!;
        const deviceEnd = this.layout.componentDeviceOffsets[componentIndex + 1]!;
        for (let offset = deviceStart; offset < deviceEnd; offset += 1) {
          const deviceIndex = this.layout.componentDeviceIndexes[offset]!;
          this.cancelDeviceRecipes(deviceIndex);
          this.state.deviceFlags[deviceIndex] = 0;
        }
        for (let offset = slotStart; offset < slotEnd; offset += 1) {
          const storageIndex = this.layout.componentSlotIndexes[offset]!;
          this.state.slotItemIndexes[storageIndex] =
            this.layout.slotInitialItemIndexes[storageIndex]!;
          this.state.slotCounts[storageIndex] = this.layout.slotInitialCounts[storageIndex]!;
          this.state.slotReserved[storageIndex] = 0;
        }
      }
      this.refreshTransportComponent(componentIndex);
    }
  }

  private refreshPowerState(consumeBattery: boolean): void {
    let currentPowerGeneration = BASE_POWER_GENERATION_KW;
    for (const channel of this.recipePrograms.channels) {
      if (this.channelStates[channel.index] !== CHANNEL_RUNNING) {
        continue;
      }
      currentPowerGeneration += this.getRunningProgram(channel).powerOutput;
    }

    this.currentPowerGenerationValue = currentPowerGeneration;
    let effectiveGeneration = currentPowerGeneration;
    if (this.powerMode === "real") {
      const netPowerKilowatts = currentPowerGeneration - this.effectiveTotalPowerDemand;
      const netJoules = netPowerKilowatts * 1000 / this.topology.standardTickRate;
      if (consumeBattery && netJoules > 0) {
        this.baseBatteryJoulesValue = Math.min(
          BASE_BATTERY_CAPACITY_J,
          this.baseBatteryJoulesValue + netJoules,
        );
      } else if (netJoules < 0) {
        const deficit = -netJoules;
        if (this.baseBatteryJoulesValue >= deficit) {
          if (consumeBattery) {
            this.baseBatteryJoulesValue -= deficit;
          }
          effectiveGeneration = this.effectiveTotalPowerDemand;
        } else {
          if (consumeBattery) {
            this.baseBatteryJoulesValue = 0;
          }
        }
      }
    }
    this.effectivePowerGeneration = effectiveGeneration;
    const previousOutage = this.powerOutage;
    this.powerOutage = this.powerMode === "real"
      && effectiveGeneration < this.effectiveTotalPowerDemand;
    if (previousOutage !== this.powerOutage) {
      for (const index of this.recipePrograms.providerChannelIndexes) this.dirtyEnvironmentChannels.add(index);
    }
  }

  private canEdgeTransferAtCurrentPhase(edgeIndex: number): boolean {
    const sourceNodeIndex = this.layout.edgeSourceNodeIndexes[edgeIndex]!;
    const targetNodeIndex = this.layout.edgeTargetNodeIndexes[edgeIndex]!;
    return this.isDeviceTransferPhase(this.layout.nodeDeviceIndexes[sourceNodeIndex]!)
      && this.isDeviceTransferPhase(this.layout.nodeDeviceIndexes[targetNodeIndex]!);
  }

  private refreshTransportComponentForSlot(slotIndex: number): void {
    const componentIndex = this.layout.slotTransportComponentIndexes[slotIndex]!;
    if (componentIndex !== FACTORIO_DENSE_INDEX_NONE) {
      this.refreshTransportComponent(componentIndex);
    }
  }

  private refreshTransportComponent(componentIndex: number): void {
    let itemIndex = FACTORIO_DENSE_INDEX_NONE;
    const start = this.layout.componentSlotOffsets[componentIndex]!;
    const end = this.layout.componentSlotOffsets[componentIndex + 1]!;
    for (let offset = start; offset < end; offset += 1) {
      const storageIndex = this.layout.componentSlotIndexes[offset]!;
      if (this.state.slotCounts[storageIndex]! <= 0) {
        continue;
      }
      const candidate = this.state.slotItemIndexes[storageIndex]!;
      if (itemIndex !== FACTORIO_DENSE_INDEX_NONE && itemIndex !== candidate) {
        throw new Error(`Dense transport component ${componentIndex} contains mixed items.`);
      }
      itemIndex = candidate;
    }
    if (this.state.componentItemIndexes[componentIndex] !== itemIndex) {
      this.state.componentItemIndexes[componentIndex] = itemIndex;
      this.state.dirtyComponentIndexes.add(componentIndex);
    }
  }

  private applyCheatSourceBatches(): void {
    if (this.cheatSourcesBySlotIndex.size === 0) return;
    const periodTicks = CHEAT_SOURCE_BATCH_SECONDS * this.topology.standardTickRate;
    if ((this.currentTickNumber - 1) % periodTicks !== 0) return;
    for (const [slotIndex, { itemsPerMinute, itemIndex }] of this.cheatSourcesBySlotIndex) {
      if (itemIndex === FACTORIO_DENSE_INDEX_NONE) continue;
      const slot = this.state.readSlot(slotIndex);
      if (slot.itemIndex !== FACTORIO_DENSE_INDEX_NONE && slot.itemIndex !== itemIndex) continue;
      const amount = Math.min(itemsPerMinute, this.getRemainingCapacity(slotIndex));
      if (amount <= 0) continue;
      this.state.produce(slotIndex, itemIndex, amount);
      this.refreshTransportComponentForSlot(slotIndex);
    }
  }

  private applyWaterPurifierManualOutput(): void {
    for (let deviceIndex = 0; deviceIndex < this.layout.dictionary.deviceIds.length; deviceIndex += 1) {
      const device = this.requireDevice(deviceIndex);
      const config = device.waterPurifierNode;
      if (
        config === undefined
        || config === null
        || config.outputMode !== "manual-rate"
        || config.manualOutputPerMinute <= 0
        || !this.hasDevicePower(deviceIndex)
      ) {
        continue;
      }
      const total = this.waterPurifierManualRemainders[deviceIndex]!
        + config.manualOutputPerMinute / (this.topology.standardTickRate * 60);
      const requestedAmount = Math.floor(total);
      this.waterPurifierManualRemainders[deviceIndex] = total - requestedAmount;
      if (requestedAmount <= 0) continue;
      const itemIndex = this.lookup.itemIndexById.get(config.outputItemId);
      if (itemIndex === undefined) continue;
      const slotIndex = this.findDeviceSourceSlotIndex(
        deviceIndex,
        config.outputStorageGroupId,
        config.outputSlotId,
      );
      if (slotIndex === FACTORIO_DENSE_INDEX_NONE) continue;
      const acceptedAmount = Math.min(requestedAmount, this.getRemainingCapacity(slotIndex));
      if (acceptedAmount <= 0 || !this.canTargetReceive(
        this.layout.slotNodeIndexes[slotIndex]!,
        slotIndex,
        itemIndex,
      )) {
        continue;
      }
      this.state.produce(slotIndex, itemIndex, acceptedAmount);
      if (this.producerDeviceFlags[deviceIndex] !== 0) {
        this.recordWarehouseStat(this.currentTickProduced, itemIndex, acceptedAmount);
      }
      this.refreshTransportComponentForSlot(slotIndex);
    }
  }

  private applyBlockageAutoClearance(): void {
    for (let deviceIndex = 0; deviceIndex < this.layout.dictionary.deviceIds.length; deviceIndex += 1) {
      const device = this.requireDevice(deviceIndex);
      const clearance = device.blockageAutoClearance;
      if (clearance?.enabled !== true) continue;
      let blockedChannelCount = 0;
      const channelStart = this.recipePrograms.deviceChannelOffsets[deviceIndex]!;
      const channelEnd = this.recipePrograms.deviceChannelOffsets[deviceIndex + 1]!;
      for (let offset = channelStart; offset < channelEnd; offset += 1) {
        const channelIndex = this.recipePrograms.deviceChannelIndexes[offset]!;
        const channel = this.recipePrograms.channels[channelIndex]!;
        if (
          clearance.channelIds.includes(channel.channelId)
          && this.channelStates[channelIndex] === CHANNEL_WAITING_OUTPUT
        ) {
          blockedChannelCount += 1;
        }
      }
      if (blockedChannelCount < clearance.blockedChannelThreshold) continue;

      const clearedStorageIndexes = new Set<number>();
      for (const slotRef of clearance.slotRefs) {
        const slotIndexes = this.findDeviceSourceSlotIndexes(
          deviceIndex,
          slotRef.storageSlotGroupId,
          slotRef.slotId,
        );
        for (const slotIndex of slotIndexes) {
          if (this.state.resolveEffectiveIgnoreStock(slotIndex)) continue;
          const storageIndex = this.layout.slotStorageIndexes[slotIndex]!;
          if (clearedStorageIndexes.has(storageIndex)) continue;
          clearedStorageIndexes.add(storageIndex);
          this.state.writeSlot(slotIndex, {
            itemIndex: FACTORIO_DENSE_INDEX_NONE,
            count: 0,
            reserved: 0,
            ignoreStock: false,
          });
          this.refreshTransportComponentForSlot(slotIndex);
        }
      }
    }
  }

  private findDeviceSourceSlotIndex(
    deviceIndex: number,
    storageGroupId: string,
    sourceSlotId: string | null,
  ): number {
    return this.findDeviceSourceSlotIndexes(deviceIndex, storageGroupId, sourceSlotId)[0]
      ?? FACTORIO_DENSE_INDEX_NONE;
  }

  private findDeviceSourceSlotIndexes(
    deviceIndex: number,
    storageGroupId: string,
    sourceSlotId: string | null,
  ): number[] {
    const result: number[] = [];
    const nodeStart = this.layout.deviceNodeOffsets[deviceIndex]!;
    const nodeEnd = this.layout.deviceNodeOffsets[deviceIndex + 1]!;
    for (let nodeOffset = nodeStart; nodeOffset < nodeEnd; nodeOffset += 1) {
      const nodeIndex = this.layout.deviceNodeIndexes[nodeOffset]!;
      const nodeId = this.layout.dictionary.nodeIds[nodeIndex]!;
      const node = this.topology.nodes[nodeId];
      if (node?.sourceStorageSlotGroupId !== storageGroupId) continue;
      const slotStart = this.layout.nodeSlotOffsets[nodeIndex]!;
      const slotEnd = this.layout.nodeSlotOffsets[nodeIndex + 1]!;
      for (let slotOffset = slotStart; slotOffset < slotEnd; slotOffset += 1) {
        const slotIndex = this.layout.nodeSlotIndexes[slotOffset]!;
        const slot = this.topology.slots[this.layout.dictionary.slotIds[slotIndex]!];
        if (sourceSlotId === null || slot?.sourceSlotId === sourceSlotId) {
          result.push(slotIndex);
        }
      }
    }
    return result;
  }

  private compileAdmissionRuntime(): FactorioDenseAdmissionRuntime {
    const portIds = this.topology.ordering.portOrder.filter((portId) =>
      this.topology.ports[portId]?.admissionRule !== null
      && this.topology.ports[portId]?.admissionRule !== undefined
    );
    const portIndexesById = new Map(portIds.map((portId, index) => [portId, index]));
    const portIndexesByDevice = new Map<number, number[]>();
    const portIndexesByWindow = new Map<number, number[]>();
    const windowSecondsByPortIndex = new Uint8Array(portIds.length);
    const deviceIndexes = new Uint32Array(portIds.length);
    const directDepositFlags = new Uint8Array(portIds.length);
    const itemIndexes = new Int32Array(portIds.length);
    const limits = new Float64Array(portIds.length);
    const perWindowLimits = new Float64Array(portIds.length);
    const windowStartTicks = new Float64Array(portIds.length);
    windowStartTicks.fill(1);
    for (let index = 0; index < portIds.length; index += 1) {
      const port = this.topology.ports[portIds[index]!]!;
      const rule = port.admissionRule!;
      const deviceIndex = this.lookup.deviceIndexById.get(port.deviceId);
      if (deviceIndex === undefined) {
        throw new Error(`Dense admission port "${port.id}" references an unknown device.`);
      }
      deviceIndexes[index] = deviceIndex;
      const devicePortIndexes = portIndexesByDevice.get(deviceIndex) ?? [];
      devicePortIndexes.push(index);
      portIndexesByDevice.set(deviceIndex, devicePortIndexes);
      if (this.topology.regionalRebuildingDepot !== undefined
        && this.topology.devices[port.deviceId]?.definitionId === REBUILDING_SUPPLY_PORT_DEFINITION_ID) {
        directDepositFlags[index] = 1;
      }
      itemIndexes[index] = rule.itemId === null
        ? FACTORIO_DENSE_INDEX_NONE
        : (this.lookup.itemIndexById.get(rule.itemId) ?? FACTORIO_DENSE_INDEX_NONE);
      limits[index] = rule.limit ?? -1;
      const windowSeconds = rule.rateWindowSeconds ?? 10;
      windowSecondsByPortIndex[index] = windowSeconds;
      const windowPortIndexes = portIndexesByWindow.get(windowSeconds) ?? [];
      windowPortIndexes.push(index);
      portIndexesByWindow.set(windowSeconds, windowPortIndexes);
      perWindowLimits[index] = rule.perMinuteLimit === null
        ? -1
        : Math.floor(rule.perMinuteLimit / (60 / windowSeconds));
    }

    const admissionIndexByDeviceId = new Map<string, number>();
    for (let index = 0; index < portIds.length; index += 1) {
      const port = this.topology.ports[portIds[index]!]!;
      admissionIndexByDeviceId.set(port.deviceId, index);
    }
    const edgeTargetIndexes = new Int32Array(this.layout.dictionary.edgeIds.length);
    const edgeSourceIndexes = new Int32Array(this.layout.dictionary.edgeIds.length);
    edgeTargetIndexes.fill(FACTORIO_DENSE_INDEX_NONE);
    edgeSourceIndexes.fill(FACTORIO_DENSE_INDEX_NONE);
    for (let edgeIndex = 0; edgeIndex < this.layout.dictionary.edgeIds.length; edgeIndex += 1) {
      const edge = this.topology.transferEdges[this.layout.dictionary.edgeIds[edgeIndex]!];
      if (edge === undefined) continue;
      edgeTargetIndexes[edgeIndex] = portIndexesById.get(edge.targetPortId)
        ?? FACTORIO_DENSE_INDEX_NONE;
      const sourceDeviceId = this.topology.ports[edge.sourcePortId]?.deviceId;
      edgeSourceIndexes[edgeIndex] = sourceDeviceId === undefined
        ? FACTORIO_DENSE_INDEX_NONE
        : (admissionIndexByDeviceId.get(sourceDeviceId) ?? FACTORIO_DENSE_INDEX_NONE);
    }
    return {
      portIds,
      portIndexesById,
      portIndexesByDevice,
      portIndexesByWindow,
      windowSecondsByPortIndex,
      deviceIndexes,
      directDepositFlags,
      itemIndexes,
      limits,
      perWindowLimits,
      counts: new Float64Array(portIds.length),
      windowCounts: new Float64Array(portIds.length),
      windowStartTicks,
      pastWindowCounts: Array.from({ length: portIds.length }, () => []),
      moveTicks: Array.from({ length: portIds.length }, () => []),
      edgeTargetIndexes,
      edgeSourceIndexes,
    };
  }

  // AI-REMOVED 2026-12-10:
  // Reason: 准入口按时长预分组，只有窗口边界才访问对应端口。
  // Trigger: 作弊准入口引入 60 秒窗口并要求普通 tick 无逐口扫描。
  // Evidence: 旧实现每 tick 对全部准入口比较同一个 10 秒窗口起点。
  // Replacement: 下方使用 portIndexesByWindow 的 normalizeAdmissionWindows。
  // Risk: Low
  // Human Review: Required
  // Original code:
  // private normalizeAdmissionWindows(): void {
  //   const windowStartTick = this.resolveAdmissionWindowStartTick();
  //   const cutoff = this.currentTickNumber - this.topology.standardTickRate * 60;
  //   for (let index = 0; index < this.admission.portIds.length; index += 1) {
  //     if (this.admission.windowStartTicks[index] === windowStartTick) continue;
  //     const past = this.admission.pastWindowCounts[index]!;
  //     past.push(this.admission.windowCounts[index]!);
  //     if (past.length > ADMISSION_RATE_WINDOWS_PER_MINUTE) past.shift();
  //     this.admission.windowCounts[index] = 0;
  //     this.admission.windowStartTicks[index] = windowStartTick;
  //     this.admission.moveTicks[index] = this.admission.moveTicks[index]!
  //       .filter((tickNumber) => tickNumber > cutoff);
  //     this.state.dirtyDeviceIndexes.add(this.admission.deviceIndexes[index]!);
  //   }
  // }
  //
  // private resolveAdmissionWindowStartTick(): number {
  //   const windowTicks = Math.max(1, this.topology.standardTickRate * 10);
  //   return 1 + Math.floor(Math.max(0, this.currentTickNumber - 1) / windowTicks) * windowTicks;
  // }
  private normalizeAdmissionWindows(): void {
    const tickNumber = this.currentTickNumber;
    const ticksPerSecond = this.topology.standardTickRate;
    for (const [windowSeconds, portIndexes] of this.admission.portIndexesByWindow) {
      const windowTicks = windowSeconds * ticksPerSecond;
      if ((tickNumber - 1) % windowTicks !== 0) continue;
      const cutoff = tickNumber - ticksPerSecond * 60;
      const windowsPerMinute = 60 / windowSeconds;
      for (const index of portIndexes) {
        if (this.admission.windowStartTicks[index] === tickNumber) continue;
        const past = this.admission.pastWindowCounts[index]!;
        past.push(this.admission.windowCounts[index]!);
        if (past.length > windowsPerMinute) past.shift();
        this.admission.windowCounts[index] = 0;
        this.admission.windowStartTicks[index] = tickNumber;
        this.admission.moveTicks[index] = this.admission.moveTicks[index]!
          .filter((moveTick) => moveTick > cutoff);
        this.state.dirtyDeviceIndexes.add(this.admission.deviceIndexes[index]!);
      }
    }
  }

  private resolveAdmissionWindowStartTick(windowSeconds: number): number {
    const windowTicks = Math.max(1, this.topology.standardTickRate * windowSeconds);
    return 1 + Math.floor(Math.max(0, this.currentTickNumber - 1) / windowTicks) * windowTicks;
  }

  private canAdmitItem(edgeIndex: number, itemIndex: number): boolean {
    const admissionIndex = this.admission.edgeTargetIndexes[edgeIndex]!;
    if (admissionIndex === FACTORIO_DENSE_INDEX_NONE) return true;
    const ruleItemIndex = this.admission.itemIndexes[admissionIndex]!;
    if (ruleItemIndex === FACTORIO_DENSE_INDEX_NONE) return true;
    if (ruleItemIndex !== itemIndex) return false;
    const bufferedCount = this.admission.directDepositFlags[admissionIndex] === 0
      ? this.countBufferedAdmissionItems(admissionIndex, itemIndex)
      : 0;
    const limit = this.admission.limits[admissionIndex]!;
    if (
      limit >= 0
      && this.admission.counts[admissionIndex]! + bufferedCount >= limit
    ) {
      return false;
    }
    const perWindowLimit = this.admission.perWindowLimits[admissionIndex]!;
    return perWindowLimit < 0
      || bufferedCount < Math.max(
        0,
        perWindowLimit - this.admission.windowCounts[admissionIndex]!,
      );
  }

  private canReleaseAdmittedItem(edgeIndex: number, itemIndex: number): boolean {
    const admissionIndex = this.admission.edgeSourceIndexes[edgeIndex]!;
    if (admissionIndex === FACTORIO_DENSE_INDEX_NONE) return true;
    const ruleItemIndex = this.admission.itemIndexes[admissionIndex]!;
    if (ruleItemIndex === FACTORIO_DENSE_INDEX_NONE) return true;
    if (ruleItemIndex !== itemIndex) return false;
    const limit = this.admission.limits[admissionIndex]!;
    const perWindowLimit = this.admission.perWindowLimits[admissionIndex]!;
    return (limit < 0 || this.admission.counts[admissionIndex]! < limit)
      && (perWindowLimit < 0
        || this.admission.windowCounts[admissionIndex]! < perWindowLimit);
  }

  private countBufferedAdmissionItems(admissionIndex: number, itemIndex: number): number {
    const deviceIndex = this.admission.deviceIndexes[admissionIndex]!;
    const visitedStorageIndexes = new Set<number>();
    let count = 0;
    const nodeStart = this.layout.deviceNodeOffsets[deviceIndex]!;
    const nodeEnd = this.layout.deviceNodeOffsets[deviceIndex + 1]!;
    for (let nodeOffset = nodeStart; nodeOffset < nodeEnd; nodeOffset += 1) {
      const nodeIndex = this.layout.deviceNodeIndexes[nodeOffset]!;
      const slotStart = this.layout.nodeSlotOffsets[nodeIndex]!;
      const slotEnd = this.layout.nodeSlotOffsets[nodeIndex + 1]!;
      for (let slotOffset = slotStart; slotOffset < slotEnd; slotOffset += 1) {
        const storageIndex = this.layout.slotStorageIndexes[
          this.layout.nodeSlotIndexes[slotOffset]!
        ]!;
        if (visitedStorageIndexes.has(storageIndex)) continue;
        visitedStorageIndexes.add(storageIndex);
        if (this.state.slotItemIndexes[storageIndex] === itemIndex) {
          count += Math.max(0, this.state.slotCounts[storageIndex]!);
        }
      }
    }
    return count;
  }

  private recordAdmissionMove(edgeIndex: number): void {
    const targetIndex = this.admission.edgeTargetIndexes[edgeIndex]!;
    if (targetIndex !== FACTORIO_DENSE_INDEX_NONE && this.admission.directDepositFlags[targetIndex] === 1
      && this.admission.itemIndexes[targetIndex] !== FACTORIO_DENSE_INDEX_NONE) {
      this.incrementAdmissionCounter(targetIndex);
    }

    const admissionIndex = this.admission.edgeSourceIndexes[edgeIndex]!;
    if (admissionIndex === FACTORIO_DENSE_INDEX_NONE) return;
    this.incrementAdmissionCounter(admissionIndex);
  }

  private incrementAdmissionCounter(admissionIndex: number): void {
    this.admission.counts[admissionIndex] = this.admission.counts[admissionIndex]! + 1;
    this.admission.windowCounts[admissionIndex] =
      this.admission.windowCounts[admissionIndex]! + 1;
    this.admission.moveTicks[admissionIndex]!.push(this.currentTickNumber);
    this.state.dirtyDeviceIndexes.add(this.admission.deviceIndexes[admissionIndex]!);
  }

  private createAdmissionCounterSnapshots(
    deviceIndex: number,
  ): RuntimeDeviceSnapshot["admissionCounters"] {
    const result: RuntimeDeviceSnapshot["admissionCounters"] = {};
    // AI-REMOVED 2026-12-10:
    // Reason: 按设备查询快照不应遍历其他设备的端口。
    // Trigger: 作弊准入口与已有准入口共用仿真快照。
    // Evidence: 原循环逐个对比运行时准入口的 deviceIndex。
    // Replacement: compileAdmissionRuntime 生成的 portIndexesByDevice。
    // Risk: Low
    // Human Review: Required
    // Original code:
    // for (let index = 0; index < this.admission.portIds.length; index += 1) {
    //   if (this.admission.deviceIndexes[index] !== deviceIndex) continue;
    for (const index of this.admission.portIndexesByDevice.get(deviceIndex) ?? []) {
      const port = this.topology.ports[this.admission.portIds[index]!];
      const rule = port?.admissionRule;
      if (port === undefined || rule === null || rule === undefined) continue;
      result[`${port.portGroupId}:${port.portDefinitionId}`] = {
        portId: port.id,
        portGroupId: port.portGroupId,
        portDefinitionId: port.portDefinitionId,
        itemId: rule.itemId,
        limit: rule.limit,
        count: this.admission.counts[index]!,
        perMinuteLimit: rule.perMinuteLimit,
        rateWindowCount: this.admission.windowCounts[index]!,
        pastWindowCounts: [...this.admission.pastWindowCounts[index]!],
        moveTicks: [...this.admission.moveTicks[index]!],
      };
    }
    return result;
  }

  // AI-REMOVED 2026-12-06:
  // Reason: 明晦炉与分影明晦炉已恢复为 5 路 consumption-channel 布局，不再需要把 6 / 7 通道检查点降维重排到 2 / 3 通道。
  // Trigger: 恢复 magic_spawner_1/2 的 5 路并行耗气通道，废弃单耗气通道兼容层。
  // Evidence: src/registry/entity-definition.ts 已恢复 createConsumptionRecipeChannels() 全部 5 路通道声明。
  // Replacement: None
  // Risk: Low - 仅历史单耗气通道期间的临时检查点不再重排。
  // Human Review: Required
  //
  // Original code:
  // /** 旧 Dense 检查点按设备顺序平铺五个耗气槽和一个相位。只在精确命中旧布局时重排。 */
  // private restoreLegacyFurnaceChannelLayout(saved: FactorioDenseKernelCheckpoint): FactorioDenseKernelCheckpoint {
  //   if (saved.channelStates.length === this.channelStates.length) return saved;
  //   const indexes: number[] = [];
  //   const retired: number[] = [];
  //   const newPhaseRuns: number[] = [];
  //   let oldOffset = 0;
  //   for (const id of this.layout.dictionary.deviceIds) {
  //     const device = this.topology.devices[id]!;
  //     const channels = device.recipeChannels;
  //     const official = (device.definitionId === "magic_spawner_1" || device.definitionId === "magic_spawner_2")
  //       && channels[0]?.id === "consumption_1" && channels[1]?.id === "east"
  //       && (channels.length === 2 || (channels.length === 3 && channels[2]?.id === "south"));
  //     if (official) {
  //       // 保留一个已有气耗周期，其余旧并发预留退回原库存。
  //       const fuels = Array.from({ length: 5 }, (_, index) => oldOffset + index);
  //       const fuel = fuels.find(index => saved.channelStates[index] !== CHANNEL_IDLE) ?? oldOffset;
  //       retired.push(...fuels.filter(index => index !== fuel));
  //       indexes.push(fuel, oldOffset + 5);
  //       if (channels.length === 3) {
  //         if (saved.channelStates[oldOffset + 5] !== CHANNEL_IDLE) newPhaseRuns.push(indexes.length);
  //         indexes.push(oldOffset + 5);
  //       }
  //       oldOffset += 6;
  //     } else {
  //       for (let index = 0; index < channels.length; index++) indexes.push(oldOffset++);
  //     }
  //   }
  //   if (oldOffset !== saved.channelStates.length) return saved;
  //   const slotReserved = saved.slotReserved.slice();
  //   for (const index of retired) {
  //     for (const reservation of saved.channelReservations[index] ?? []) {
  //       if (reservation.ignoreStock) continue;
  //       const slot = this.layout.slotStorageIndexes[reservation.slotIndex]!;
  //       slotReserved[slot] = slotReserved[slot]! - reservation.amount;
  //     }
  //   }
  //   let nextRecipeRunId = saved.nextRecipeRunId;
  //   const channelRunIds = Uint32Array.from(indexes, index => saved.channelRunIds[index]!);
  //   for (const phase of newPhaseRuns) channelRunIds[phase] = nextRecipeRunId++;
  //   return { ...saved, slotReserved, channelRunIds, nextRecipeRunId,
  //     channelRecipeIndexes: Int32Array.from(indexes, index => saved.channelRecipeIndexes[index]!),
  //     channelProgressTicks: Float64Array.from(indexes, index => saved.channelProgressTicks[index]!),
  //     channelStates: Uint8Array.from(indexes, index => saved.channelStates[index]!),
  //     channelReservations: indexes.map(index => saved.channelReservations[index] ?? null),
  //     channelInputItems: indexes.map(index => saved.channelInputItems[index] ?? null),
  //   };
  // }

  private assertCheckpointShape(checkpoint: FactorioDenseKernelCheckpoint): void {
    if (!Number.isSafeInteger(checkpoint.tickNumber) || checkpoint.tickNumber < 0) {
      throw new Error(`Dense checkpoint tick is invalid: ${checkpoint.tickNumber}.`);
    }
    const expectedLengths: ReadonlyArray<readonly [number, number, string]> = [
      [checkpoint.slotItemIndexes.length, this.state.slotItemIndexes.length, "slot items"],
      [checkpoint.slotCounts.length, this.state.slotCounts.length, "slot counts"],
      [checkpoint.slotReserved.length, this.state.slotReserved.length, "slot reservations"],
      [checkpoint.slotFlags.length, this.state.slotFlags.length, "slot flags"],
      [
        checkpoint.componentItemIndexes.length,
        this.state.componentItemIndexes.length,
        "component items",
      ],
      [checkpoint.deviceFlags.length, this.state.deviceFlags.length, "device flags"],
      [checkpoint.routingCursors.length, this.state.routingCursors.length, "routing cursors"],
      [checkpoint.channelStates.length, this.channelStates.length, "channel states"],
      [checkpoint.admissionCounts.length, this.admission.counts.length, "admission counts"],
      [
        checkpoint.waterPurifierManualRemainders.length,
        this.waterPurifierManualRemainders.length,
        "water purifier remainders",
      ],
      [
        checkpoint.warehouseProducedTotals.length,
        this.warehouseProducedTotals.length,
        "warehouse produced totals",
      ],
      [
        checkpoint.regionalResourceRemainderSixths.length,
        this.regionalResourceRemainderSixths.length,
        "regional resource remainders",
      ],
      [
        checkpoint.warehouseConsumedTotals.length,
        this.warehouseConsumedTotals.length,
        "warehouse consumed totals",
      ],
      [
        checkpoint.warehouseLastChangedTicks.length,
        this.warehouseLastChangedTicks.length,
        "warehouse last changed ticks",
      ],
    ];
    for (const [actual, expected, label] of expectedLengths) {
      if (actual !== expected) {
        throw new Error(
          `Dense checkpoint ${label} length mismatch: expected ${expected}, received ${actual}.`,
        );
      }
    }
  }

  private compileWarehouseSlotIndexes(): Int32Array {
    const indexes = new Int32Array(this.layout.dictionary.itemIds.length);
    indexes.fill(FACTORIO_DENSE_INDEX_NONE);
    for (let slotIndex = 0; slotIndex < this.layout.dictionary.slotIds.length; slotIndex += 1) {
      const nodeIndex = this.layout.slotNodeIndexes[slotIndex]!;
      const device = this.requireDevice(this.layout.nodeDeviceIndexes[nodeIndex]!);
      const itemIndex = this.layout.slotLockItemIndexes[slotIndex]!;
      if (device.definitionId === "warehouse" && itemIndex !== FACTORIO_DENSE_INDEX_NONE) {
        indexes[itemIndex] = slotIndex;
      }
    }
    return indexes;
  }

  private compileWarehouseItemIndexesByStorage(): Int32Array {
    const indexes = new Int32Array(this.layout.storageSlotViewOffsets.length - 1);
    indexes.fill(FACTORIO_DENSE_INDEX_NONE);
    for (let itemIndex = 0; itemIndex < this.warehouseSlotIndexesByItemIndex.length; itemIndex += 1) {
      const slotIndex = this.warehouseSlotIndexesByItemIndex[itemIndex]!;
      if (slotIndex !== FACTORIO_DENSE_INDEX_NONE) {
        indexes[this.layout.slotStorageIndexes[slotIndex]!] = itemIndex;
      }
    }
    return indexes;
  }

  private compileRegionalOutletIdsByEdgeIndex(): readonly (string | null)[] {
    const result = Array<string | null>(this.layout.dictionary.edgeIds.length).fill(null);
    const regional = this.regionalOptions;
    if (regional === null) return result;
    for (const outletId of regional.table.outletsByBaseId[regional.baseId] ?? []) {
      const outlet = regional.table.outletById[outletId];
      const edgeIndex = outlet === undefined
        ? undefined
        : this.lookup.edgeIndexById.get(outlet.transferEdgeId);
      if (edgeIndex === undefined) {
        throw new Error(`Dense regional outlet "${outletId}" has no compiled edge.`);
      }
      result[edgeIndex] = outletId;
    }
    return result;
  }

  private canApplyRegionalOutlet(edgeIndex: number, itemIndex: number): boolean {
    if (
      !this.canEdgeTransferAtCurrentPhase(edgeIndex)
      || !this.edgeAcceptsItem(edgeIndex, itemIndex)
      || !this.canAdmitItem(edgeIndex, itemIndex)
      || !this.canReleaseAdmittedItem(edgeIndex, itemIndex)
    ) {
      return false;
    }
    const targetNodeIndex = this.layout.edgeTargetNodeIndexes[edgeIndex]!;
    return this.selectTargetSlot(targetNodeIndex, itemIndex) !== FACTORIO_DENSE_INDEX_NONE;
  }

  private isRegionalWarehouseSlot(slotIndex: number): boolean {
    return this.regionalOptions !== null
      && this.warehouseItemIndexesByStorageIndex[
        this.layout.slotStorageIndexes[slotIndex]!
      ] !== FACTORIO_DENSE_INDEX_NONE;
  }

  private recordRegionalDeposit(itemIndex: number, amount: number): void {
    this.regionalDeposits.set(
      itemIndex,
      (this.regionalDeposits.get(itemIndex) ?? 0) + amount,
    );
  }

  private setRegionalWarehouseCounts(counts: Readonly<Record<string, number>>): void {
    for (let itemIndex = 0; itemIndex < this.warehouseSlotIndexesByItemIndex.length; itemIndex += 1) {
      const slotIndex = this.warehouseSlotIndexesByItemIndex[itemIndex]!;
      if (slotIndex === FACTORIO_DENSE_INDEX_NONE) continue;
      const itemId = this.layout.dictionary.itemIds[itemIndex]!;
      this.state.writeSlot(slotIndex, {
        itemIndex,
        count: Math.max(0, counts[itemId] ?? 0),
        reserved: 0,
        ignoreStock: this.state.slotFlags[slotIndex] !== 0,
      });
    }
  }

  private requireRegionalOptions(): FactorioDenseRegionalKernelOptions {
    if (this.regionalOptions === null) {
      throw new Error("Dense regional runtime is not initialized.");
    }
    return this.regionalOptions;
  }

  private recordWarehouseConsumption(items: readonly FactorioDenseRecipeInputItem[]): void {
    for (const item of items) {
      this.recordWarehouseStat(this.currentTickConsumed, item.itemIndex, item.amount);
    }
  }

  private recordWarehouseStat(
    target: Map<number, number>,
    itemIndex: number,
    amount: number,
  ): void {
    if (amount <= 0) return;
    target.set(itemIndex, (target.get(itemIndex) ?? 0) + amount);
  }

  private commitWarehouseStatsTick(): void {
    if (this.currentTickProduced.size > 0 || this.currentTickConsumed.size > 0) {
      const produced = [...this.currentTickProduced.entries()].sort(compareNumberEntries);
      const consumed = [...this.currentTickConsumed.entries()].sort(compareNumberEntries);
      this.warehouseStatsBuckets.push({
        tickNumber: this.currentTickNumber,
        produced,
        consumed,
      });
      for (const [itemIndex, amount] of produced) {
        this.warehouseProducedTotals[itemIndex] =
          this.warehouseProducedTotals[itemIndex]! + amount;
        this.warehouseLastChangedTicks[itemIndex] = this.currentTickNumber;
        this.warehouseStatsDirtyItemIndexes.add(itemIndex);
      }
      for (const [itemIndex, amount] of consumed) {
        this.warehouseConsumedTotals[itemIndex] =
          this.warehouseConsumedTotals[itemIndex]! + amount;
        this.warehouseLastChangedTicks[itemIndex] = this.currentTickNumber;
        this.warehouseStatsDirtyItemIndexes.add(itemIndex);
      }
    }

    const cutoffTick = this.currentTickNumber - this.warehouseStatsWindowCapacity;
    while (
      this.warehouseStatsBuckets.length > 0
      && this.warehouseStatsBuckets[0]!.tickNumber <= cutoffTick
    ) {
      const removed = this.warehouseStatsBuckets.shift()!;
      for (const [itemIndex, amount] of removed.produced) {
        this.warehouseProducedTotals[itemIndex] = Math.max(
          0,
          this.warehouseProducedTotals[itemIndex]! - amount,
        );
        this.warehouseStatsDirtyItemIndexes.add(itemIndex);
      }
      for (const [itemIndex, amount] of removed.consumed) {
        this.warehouseConsumedTotals[itemIndex] = Math.max(
          0,
          this.warehouseConsumedTotals[itemIndex]! - amount,
        );
        this.warehouseStatsDirtyItemIndexes.add(itemIndex);
      }
    }

    // AI-CORRECTION 2026-11-25: 窗口就绪状态切换时必须重发全部已有统计条目。
    // 就绪前投影收到的是被强制为 0 的数值，若物品在就绪前已停止变化，
    // 增量投影会永久停留在 0，产出面板看不到这段产量。
    const windowReady = this.currentTickNumber >= this.warehouseStatsWindowCapacity;
    if (windowReady !== this.lastWarehouseStatsWindowReady) {
      this.lastWarehouseStatsWindowReady = windowReady;
      for (let itemIndex = 0; itemIndex < this.warehouseProducedTotals.length; itemIndex += 1) {
        if (
          this.warehouseProducedTotals[itemIndex]! > 0
          || this.warehouseConsumedTotals[itemIndex]! > 0
        ) {
          this.warehouseStatsDirtyItemIndexes.add(itemIndex);
        }
      }
    }
  }

  private shouldPresentWarehouseItem(itemIndex: number): boolean {
    const warehouse = this.readWarehouseItem(itemIndex);
    return warehouse.count > 0
      || warehouse.infinite
      || this.warehouseLastChangedTicks[itemIndex]! > 0;
  }

  private readWarehouseItem(
    itemIndex: number,
  ): { readonly count: number; readonly infinite: boolean } {
    const slotIndex = this.warehouseSlotIndexesByItemIndex[itemIndex]!;
    if (slotIndex === FACTORIO_DENSE_INDEX_NONE) return { count: 0, infinite: false };
    const storageIndex = this.layout.slotStorageIndexes[slotIndex]!;
    return {
      count: this.state.slotCounts[storageIndex]!,
      infinite: this.state.resolveEffectiveIgnoreStock(slotIndex),
    };
  }

  private submitDeviceInventoryToWarehouse(deviceIndex: number): void {
    const visitedStorageIndexes = new Set<number>();
    const nodeStart = this.layout.deviceNodeOffsets[deviceIndex]!;
    const nodeEnd = this.layout.deviceNodeOffsets[deviceIndex + 1]!;
    for (let nodeOffset = nodeStart; nodeOffset < nodeEnd; nodeOffset += 1) {
      const nodeIndex = this.layout.deviceNodeIndexes[nodeOffset]!;
      const slotStart = this.layout.nodeSlotOffsets[nodeIndex]!;
      const slotEnd = this.layout.nodeSlotOffsets[nodeIndex + 1]!;
      for (let slotOffset = slotStart; slotOffset < slotEnd; slotOffset += 1) {
        const slotIndex = this.layout.nodeSlotIndexes[slotOffset]!;
        const storageIndex = this.layout.slotStorageIndexes[slotIndex]!;
        if (visitedStorageIndexes.has(storageIndex)) {
          continue;
        }
        visitedStorageIndexes.add(storageIndex);
        const itemIndex = this.state.slotItemIndexes[storageIndex]!;
        const count = this.state.slotCounts[storageIndex]!;
        const warehouseSlotIndex = itemIndex === FACTORIO_DENSE_INDEX_NONE
          ? FACTORIO_DENSE_INDEX_NONE
          : this.warehouseSlotIndexesByItemIndex[itemIndex]!;
        if (
          itemIndex === FACTORIO_DENSE_INDEX_NONE
          || count <= 0
          || warehouseSlotIndex === FACTORIO_DENSE_INDEX_NONE
          || this.layout.slotStorageIndexes[warehouseSlotIndex] === storageIndex
          || this.state.resolveEffectiveIgnoreStock(slotIndex)
        ) {
          continue;
        }
        const submittedCount = Math.min(
          count - this.state.slotReserved[storageIndex]!,
          this.getRemainingCapacity(warehouseSlotIndex),
        );
        if (submittedCount <= 0) continue;
        this.state.consume(slotIndex, itemIndex, submittedCount, false);
        if (this.regionalOptions === null) {
          this.state.produce(warehouseSlotIndex, itemIndex, submittedCount);
        } else {
          this.recordRegionalDeposit(itemIndex, submittedCount);
        }
        this.refreshTransportComponentForSlot(slotIndex);
      }
    }
  }

  // AI-REMOVED 2026-10-14:
// Reason: 全量频道和几何扫描改为编译关系与增量覆盖计数。
// Trigger: 田块灌溉及旧配方结算、状态处理、新配方启动分离。
// Evidence: 当前 tick 调用链与编译阶段环境关系。
// Replacement: CompiledEnvironment
// Risk: Medium - 需验证状态转换边界和配方耗料。
// Human Review: Required
//
// Original code:
// private collectActiveGasDiffusions(): readonly RuntimeEnvironmentSnapshot[] {
//     const result: RuntimeEnvironmentSnapshot[] = [];
//     const seen = new Set<string>();
//     for (const channel of this.recipePrograms.channels) {
//       if (this.channelStates[channel.index] !== CHANNEL_RUNNING) {
//         continue;
//       }
//       const output = this.getRunningProgram(channel).environmentOutput;
//       if (output === null) {
//         continue;
//       }
//       const device = this.requireDevice(channel.deviceIndex);
//       const gridRect = resolveDeviceRangeRect(device, output.localRect);
//       if (gridRect === null) {
//         continue;
//       }
//       const key = `${channel.deviceIndex}:${output.itemIndex}:${output.rangeId}`;
//       if (seen.has(key)) {
//         continue;
//       }
//       seen.add(key);
//       result.push({
//         sourceDeviceId: device.id,
//         rangeId: output.rangeId,
//         rotation: device.rotation!,
//         itemId: this.layout.dictionary.itemIds[output.itemIndex]!,
//         gridRect,
//       });
//     }
//     return result;
//   }


  // AI-REMOVED 2026-10-14:
// Reason: 全量频道和几何扫描改为编译关系与增量覆盖计数。
// Trigger: 田块灌溉及旧配方结算、状态处理、新配方启动分离。
// Evidence: 当前 tick 调用链与编译阶段环境关系。
// Replacement: CompiledEnvironment
// Risk: Medium - 需验证状态转换边界和配方耗料。
// Human Review: Required
//
// Original code:
// private isDeviceCoveredByGas(deviceIndex: number, gasItemIndex: number): boolean {
//     const deviceRect = resolveDeviceGridRect(this.requireDevice(deviceIndex));
//     if (deviceRect === null) {
//       return false;
//     }
//     const itemId = this.layout.dictionary.itemIds[gasItemIndex]!;
//     return this.activeEnvironments.some((diffusion) =>
//       diffusion.itemId === itemId
//       && areGridRectsContaining(diffusion.gridRect, deviceRect)
//     );
//   }



  private processDeviceStates(): void {
    const seconds = Math.max(0, this.currentTickNumber - 1) / this.topology.standardTickRate;
    this.deviceStates.process(seconds, (machine, previous, next) => {
      this.cultivation.stateChanged(machine, next);
      const channel = this.recipePrograms.channels[this.stateChannelIndexes[machine]!]!;
      const oldRecipe = previous < 0 ? undefined : channel.candidates[this.stateRecipeIndexes[machine]![previous]!];
      const newRecipe = channel.candidates[this.stateRecipeIndexes[machine]![next]!];
      if (oldRecipe) this.recipePrograms.environment.demand(oldRecipe.environmentBinding, -1);
      // 离开状态先释放本频道未完成的过程配方；同 tick 中间状态不启动配方。
      if (previous >= 0) this.cancelChannelRecipe(channel.index);
      if (newRecipe) this.recipePrograms.environment.demand(newRecipe.environmentBinding, 1);
      this.state.dirtyDeviceIndexes.add(channel.deviceIndex);
    });
  }

  private flushCultivationChanges(): void {
    for (const id of this.cultivation.changedDevices) this.state.dirtyDeviceIndexes.add(this.lookup.deviceIndexById.get(id)!);
    this.cultivation.changedDevices.clear();
  }

  private refreshEnvironmentChannels(): void {
    this.dirtyEnvironmentChannels.drain(index => {
      const channel = this.recipePrograms.channels[index]!;
      const previous = this.activeEnvironmentProviders[index]!;
      const next = this.channelStates[index] === CHANNEL_RUNNING && (channel.consumptionChannel || this.hasDevicePower(channel.deviceIndex))
        ? this.getRunningProgram(channel).environmentBinding.providerIndex : -1;
      if (previous === next) return;
      this.recipePrograms.environment.activate(previous, false);
      this.recipePrograms.environment.activate(next, true);
      this.activeEnvironmentProviders[index] = next;
    });
  }

  private rebuildStateEnvironment(): void {
    this.recipePrograms.environment.reset();
    this.activeEnvironmentProviders.fill(-1);
    for (let machine = 0; machine < this.deviceStates.programs.length; machine++) {
      const state = this.deviceStates.indexes[machine]!;
      if (state < 0) continue;
      const channel = this.recipePrograms.channels[this.stateChannelIndexes[machine]!]!;
      const recipe = channel.candidates[this.stateRecipeIndexes[machine]![state]!];
      if (recipe) this.recipePrograms.environment.demand(recipe.environmentBinding, 1);
    }
    for (const channel of this.recipePrograms.providerChannelIndexes) this.dirtyEnvironmentChannels.add(channel);
  }

  private updateDeviceBlockStates(refreshBlockState = true): void {
    for (let deviceIndex = 0; deviceIndex < this.layout.dictionary.deviceIds.length; deviceIndex += 1) {
      const start = this.recipePrograms.deviceChannelOffsets[deviceIndex]!;
      const end = this.recipePrograms.deviceChannelOffsets[deviceIndex + 1]!;
      if (start === end) {
        continue;
      }
      let hasRunning = false;
      let hasWaiting = false;
      let hasActiveProductionRecipe = false;
      let hasBlockedOutput = false;
      let hasRequestedWork = false;
      for (let offset = start; offset < end; offset += 1) {
        const channelIndex = this.recipePrograms.deviceChannelIndexes[offset]!;
        const channel = this.recipePrograms.channels[channelIndex]!;
        hasRequestedWork ||= channel.startPolicy !== "environment-demand"
          || channel.candidates.some(recipe => recipe.environmentBinding.providerIndex >= 0
            && this.recipePrograms.environment.providerDemand[recipe.environmentBinding.providerIndex]! > 0);
        const state = this.channelStates[channelIndex];
        hasRunning ||= state === CHANNEL_RUNNING;
        hasWaiting ||= state === CHANNEL_WAITING_OUTPUT;
        hasActiveProductionRecipe ||= !channel.consumptionChannel && state !== CHANNEL_IDLE;
        if (state === CHANNEL_WAITING_OUTPUT && !hasBlockedOutput) {
          // 等待搬运相位也会保留 waiting-output，只有当前产物无处放置才显示堵塞。
          hasBlockedOutput = this.selectRecipeOutputs(
            channel,
            this.getRunningProgram(channel),
            this.channelReservations[channelIndex] ?? [],
            this.channelInputItems[channelIndex] ?? [],
          ) === null;
        }
      }
      const machine = this.stateMachineByDevice?.[deviceIndex] ?? -1;
      const currentState = machine < 0 ? -1 : this.deviceStates.indexes[machine]!;
      const waitingForTime = currentState >= 0 && Number.isFinite(this.deviceStates.deadlineSeconds[machine]!);
      if (refreshBlockState) {
        this.state.setDeviceBlocked(deviceIndex, hasWaiting || (!hasRunning && !waitingForTime && hasRequestedWork));
      }

      let statusWarning: RuntimeDeviceSnapshot["statusWarning"];
      if (this.currentTickNumber > 0) {
        statusWarning = hasBlockedOutput ? "blocked-output"
          : !hasActiveProductionRecipe && this.isDeviceMissingConsumption(deviceIndex, start, end)
          ? "missing-device-consumption"
          : undefined;
      }
      if (this.deviceStatusWarnings[deviceIndex] !== statusWarning) {
        this.deviceStatusWarnings[deviceIndex] = statusWarning;
        this.state.dirtyDeviceIndexes.add(deviceIndex);
      }
    }
  }

  private isDeviceMissingConsumption(deviceIndex: number, start: number, end: number): boolean {
    if (this.requireDevice(deviceIndex).consumptionChannelCount === 0
      || !this.hasDevicePower(deviceIndex)
      || this.isDeviceConsumptionAuthorized(deviceIndex)) return false;

    let hasReadyProductionRecipe = false;
    for (let offset = start; offset < end; offset += 1) {
      const channel = this.recipePrograms.channels[this.recipePrograms.deviceChannelIndexes[offset]!]!;
      if (channel.startPolicy === "state") {
        const recipe = channel.candidates[this.resolveStateStartRecipeIndex(channel.index)];
        if (recipe !== undefined && this.canSelectRecipeInputs(channel, recipe)
          && this.selectRecipeInputs(channel, recipe) !== null) {
          hasReadyProductionRecipe = true;
        }
        continue;
      }

      const hasReadyRecipe = channel.candidates.some(recipe => this.canSelectRecipeInputs(channel, recipe)
        && this.selectRecipeInputs(channel, recipe) !== null);
      if (channel.consumptionChannel && hasReadyRecipe) return false;
      hasReadyProductionRecipe ||= hasReadyRecipe;
    }
    return hasReadyProductionRecipe;
  }

  private requireDevice(deviceIndex: number): CompiledSimulationDevice {
    const deviceId = this.layout.dictionary.deviceIds[deviceIndex];
    const device = deviceId === undefined ? undefined : this.topology.devices[deviceId];
    if (device === undefined) {
      throw new Error(`Dense kernel cannot resolve device index ${deviceIndex}.`);
    }
    return device;
  }
}

function aggregateInputItems(
  reservations: readonly FactorioDenseRecipeReservation[],
): readonly FactorioDenseRecipeInputItem[] {
  const amountByItemIndex = new Map<number, number>();
  for (const reservation of reservations) {
    amountByItemIndex.set(
      reservation.itemIndex,
      (amountByItemIndex.get(reservation.itemIndex) ?? 0) + reservation.amount,
    );
  }
  return [...amountByItemIndex].map(([itemIndex, amount]) => ({ itemIndex, amount }));
}

function cloneWarehouseStatsBucket(
  bucket: FactorioDenseWarehouseStatsBucket,
): FactorioDenseWarehouseStatsBucket {
  return {
    tickNumber: bucket.tickNumber,
    produced: bucket.produced.map(([itemIndex, amount]) => [itemIndex, amount]),
    consumed: bucket.consumed.map(([itemIndex, amount]) => [itemIndex, amount]),
  };
}

function compareNumberEntries(
  left: readonly [number, number],
  right: readonly [number, number],
): number {
  return left[0] - right[0];
}

function compareNumbers(left: number, right: number): number {
  return left - right;
}

function createTransferAccumulator(): FactorioDenseTransferAccumulator {
  return {
    edgeIndexes: [],
    sourceSlotIndexes: [],
    targetSlotIndexes: [],
    itemIndexes: [],
    amounts: [],
  };
}

export function createEmptyFactorioDenseTransfers(): FactorioDenseKernelTransferBatch {
  return {
    edgeIndexes: new Uint32Array(),
    sourceSlotIndexes: new Uint32Array(),
    targetSlotIndexes: new Uint32Array(),
    itemIndexes: new Uint32Array(),
    amounts: new Float64Array(),
  };
}

function cloneFactorioDenseTransfers(transfers: FactorioDenseKernelTransferBatch): FactorioDenseKernelTransferBatch {
  return {
    edgeIndexes: transfers.edgeIndexes.slice(),
    sourceSlotIndexes: transfers.sourceSlotIndexes.slice(),
    targetSlotIndexes: transfers.targetSlotIndexes.slice(),
    itemIndexes: transfers.itemIndexes.slice(),
    amounts: transfers.amounts.slice(),
  };
}

function createKernelTickResult(
  tickNumber: number,
  transfers: FactorioDenseTransferAccumulator,
): FactorioDenseKernelTickResult {
  return {
    tickNumber,
    transfers: {
      edgeIndexes: Uint32Array.from(transfers.edgeIndexes),
      sourceSlotIndexes: Uint32Array.from(transfers.sourceSlotIndexes),
      targetSlotIndexes: Uint32Array.from(transfers.targetSlotIndexes),
      itemIndexes: Uint32Array.from(transfers.itemIndexes),
      amounts: Float64Array.from(transfers.amounts),
    },
  };
}

function resolveRegionalGateTick(epochNumber: number, standardTickRate: number): number {
  if (!Number.isSafeInteger(epochNumber) || epochNumber < 0) {
    throw new Error(`Dense regional epoch must be a non-negative safe integer: ${epochNumber}.`);
  }
  const phaseTicks = resolveRecipePhaseTicks(standardTickRate);
  if (phaseTicks === null) {
    throw new Error(`Dense standard tick rate ${standardTickRate} cannot represent a recipe phase.`);
  }
  return 1 + epochNumber * phaseTicks;
}

// AI-REMOVED 2026-10-14:
// Reason: 田块状态机与环境需求统一处理
// Trigger: 田块灌溉及旧配方结算、状态处理、新配方启动分离。
// Evidence: 当前 tick 调用链与编译阶段环境关系。
// Replacement: CompiledEnvironment
// Risk: Medium - 需验证状态转换边界和配方耗料。
// Human Review: Required
//
// Original code:
// function resolveDeviceGridRect(
//   device: CompiledSimulationDevice,
// ): RuntimeEnvironmentSnapshot["gridRect"] | null {
//   if (device.position === null || device.rotation === null || device.footprint === null) {
//     return null;
//   }
//   const footprint = getRotatedGridFootprint(device.footprint, device.rotation);
//   return {
//     x: device.position.x,
//     y: device.position.y,
//     width: footprint.width,
//     height: footprint.height,
//   };
// }


// AI-REMOVED 2026-10-13:
// Reason: 统一设备范围声明、几何和交互处理，替代中心正方形专用实现。
// Trigger: 洒水机和定向离体区域支持。
// Evidence: Search-First 确认旧电力、气体各自重复计算范围。
// Replacement: resolveDeviceRangeRect。
// Risk: 保持既有供电与气体规则，需范围回归验证。
// Human Review: Required
// Original code:
// function resolveDeviceCenteredRangeRect(
//   device: CompiledSimulationDevice,
//   range: number,
// ): RuntimeGasDiffusionSnapshot["gridRect"] | null {
//   if (device.position === null || device.rotation === null || device.footprint === null) {
//     return null;
//   }
//   const footprint = getRotatedGridFootprint(device.footprint, device.rotation);
//   const center = getGridFootprintCenterCells(device.position, footprint);
//   const halfRange = range / 2;
//   return {
//     x: center.x - halfRange,
//     y: center.y - halfRange,
//     width: range,
//     height: range,
//   };
// }
// AI-REMOVED 2026-10-14:
// Reason: 田块状态机与环境需求统一处理
// Trigger: 田块灌溉及旧配方结算、状态处理、新配方启动分离。
// Evidence: 当前 tick 调用链与编译阶段环境关系。
// Replacement: CompiledEnvironment
// Risk: Medium - 需验证状态转换边界和配方耗料。
// Human Review: Required
//
// Original code:
// function resolveDeviceRangeRect(
//   device: CompiledSimulationDevice,
//   localRect: RuntimeEnvironmentSnapshot["gridRect"],
// ): RuntimeEnvironmentSnapshot["gridRect"] | null {
//   if (device.position === null || device.rotation === null || device.footprint === null) return null;
//   return resolveLocalRangeGridRect(device.position, device.footprint, device.rotation, localRect);
// }


function mapFactorioDenseItemIndex(
  previousLayout: FactorioDenseTopologyLayout,
  nextLookup: FactorioDenseTopologyLookup,
  previousItemIndex: number,
): number {
  if (previousItemIndex === FACTORIO_DENSE_INDEX_NONE) return FACTORIO_DENSE_INDEX_NONE;
  const itemId = previousLayout.dictionary.itemIds[previousItemIndex];
  if (itemId === undefined) return FACTORIO_DENSE_INDEX_NONE;
  return nextLookup.itemIndexById.get(itemId) ?? FACTORIO_DENSE_INDEX_NONE;
}

// AI-REMOVED 2026-09-20:
// Reason: kernel migration 不再为当前基地切换重写设备作用域 ID；规范执行 ID 在会话内恒定。
// Trigger: ST2-RQ-036 要求基地切换保留同一 kernel 与 checkpoint 缓冲。
// Evidence: Host 的纯展示切换改用 FactorioDenseWorkerRuntime.switchPresentation。
// Replacement: src/simulation/factorio-dense/factorio-dense-presentation-identity.ts
// Risk: Low；真实 topology migration 继续按相同设备 ID 保留 Runtime。
// Human Review: Required
//
// Original code:
// function remapDeviceScopedId(
//   id: string,
//   sourceDeviceId: string,
//   targetDeviceId: string,
// ): string {
//   if (id === sourceDeviceId) return targetDeviceId;
//   const separator = id[sourceDeviceId.length];
//   return id.startsWith(sourceDeviceId) && (separator === ":" || separator === "/")
//     ? `${targetDeviceId}${id.slice(sourceDeviceId.length)}`
//     : id;
// }
//
// function invertDeviceIdMap(
//   sourceDeviceIdByTargetDeviceId: ReadonlyMap<string, string>,
// ): ReadonlyMap<string, string> {
//   return new Map(
//     [...sourceDeviceIdByTargetDeviceId].map(([targetDeviceId, sourceDeviceId]) => [
//       sourceDeviceId,
//       targetDeviceId,
//     ]),
//   );
// }
//
// function remapScopedIdByDeviceMap(
//   id: string,
//   targetDeviceIdBySourceDeviceId: ReadonlyMap<string, string>,
// ): string {
//   const sourceDeviceIds = [...targetDeviceIdBySourceDeviceId.keys()]
//     .sort((left, right) => right.length - left.length);
//   for (const sourceDeviceId of sourceDeviceIds) {
//     const separator = id[sourceDeviceId.length];
//     if (
//       id !== sourceDeviceId
//       && (!id.startsWith(sourceDeviceId) || (separator !== ":" && separator !== "/"))
//     ) continue;
//     return remapDeviceScopedId(
//       id,
//       sourceDeviceId,
//       targetDeviceIdBySourceDeviceId.get(sourceDeviceId)!,
//     );
//   }
//   return id;
// }

function assertFactorioDenseKernelTopologySupported(
  topology: CompiledSimulationTopology,
  regionalOptions: FactorioDenseRegionalKernelOptions | undefined,
): void {
  // AI-REMOVED 2026-09-17:
  // Reason: Dense 区域模式已合并为单拓扑、单 kernel、单共享仓库，不再强制启用 Epoch 仓库协议。
  // Trigger: 用户要求多基地在同一 Worker 的一张大图中运行，并直接共享同一仓库。
  // Evidence: createFactorioDenseRegionalDocument 将所有基地编译进同一拓扑，普通 Dense 仓库槽即区域唯一仓库。
  // Replacement: src/simulation/factorio-dense/factorio-dense-regional-document.ts
  // Risk: Low；旧 FactorioDenseRegionalSimulationSession 仍可显式传 regionalOptions 运行，但 Host 不再使用。
  // AI-CORRECTION 2026-09-17: FactorioDenseRegionalSimulationSession 已在本次收敛中归档；regionalOptions 暂仅由历史算法回归测试直接使用，不再接入 Worker 协议。
  // Human Review: Required
  //
  // Original code:
  // if (topology.simulationMode === "regional-multi-base" && regionalOptions === undefined) {
  //   throw new Error("Dense regional topology requires an explicit regional runtime configuration.");
  // }
  if (topology.simulationMode === "single-base" && regionalOptions !== undefined) {
    throw new Error("Dense single-base topology cannot use a regional runtime configuration.");
  }

  const connectedDeviceIds = new Set<string>();
  for (const edgeId of topology.ordering.edgeOrder) {
    const edge = topology.transferEdges[edgeId];
    if (edge === undefined) {
      continue;
    }
    const sourceDeviceId = topology.nodes[edge.sourceNodeId]?.deviceId;
    const targetDeviceId = topology.nodes[edge.targetNodeId]?.deviceId;
    if (sourceDeviceId !== undefined) connectedDeviceIds.add(sourceDeviceId);
    if (targetDeviceId !== undefined) connectedDeviceIds.add(targetDeviceId);

    // AI-REMOVED 2026-09-03:
    // Reason: Dense kernel 已维护准入口总量、十秒窗口、输入预取与输出提交计数。
    // Trigger: ST2-RQ-023 要求覆盖 runtime action 与 admission counter Contract。
    // Evidence: compileAdmissionRuntime/canAdmitItem/canReleaseAdmittedItem/recordAdmissionMove。
    // Replacement: FactorioDenseAdmissionRuntime。
    // Risk: Medium；由准入口差分测试继续验证窗口边界。
    // Human Review: Required
    //
    // Original code:
    // const targetPort = topology.ports[edge.targetPortId];
    // if (targetPort?.admissionRule !== null && targetPort?.admissionRule !== undefined) {
    //   throw new Error("Dense kernel milestone 1 does not support admission rules.");
    // }
  }

  for (const deviceId of connectedDeviceIds) {
    const device = topology.devices[deviceId];
    if (device === undefined) {
      continue;
    }
    // AI-REMOVED 2026-09-03:
    // Reason: factorio-dense 已拥有独立的配方程序编译器与运行时状态机，不再需要拒绝配方设备。
    // Trigger: 新版求解器运行完整 Blueprint project 时，全部生产蓝图在启动阶段被旧能力门禁拒绝。
    // Evidence: RUN_DIR .temp/full-check/runs/20260903-114639-1052621 的 Blueprint 日志。
    // Replacement: compileFactorioDenseRecipePrograms + FactorioDenseSimulationKernel recipe lifecycle。
    // Risk: Medium；后续 Blueprint 差分继续验证配方选择、物流相位和阻塞语义。
    // Human Review: Required
    //
    // Original code:
    // const requiresRecipeRuntime = device.recipeChannels.some(
    //   (channel) => !channel.manualRecipeOnly || channel.defaultRecipeId !== null,
    // );
    // if (requiresRecipeRuntime) {
    //   throw new Error(
    //     `Dense kernel milestone 1 does not support recipe device "${device.definitionId}".`,
    //   );
    // }
    // AI-REMOVED 2026-09-03:
    // Reason: Dense kernel 已实现净水器手动产出余数与堵塞自动清理行为。
    // Trigger: ST2-RQ-023 要求在开放实验选项前覆盖现有设备行为。
    // Evidence: applyWaterPurifierManualOutput/applyBlockageAutoClearance。
    // Replacement: FactorioDenseSimulationKernel 对应方法。
    // Risk: Medium；由设备行为差分测试验证容量与停电边界。
    // Human Review: Required
    //
    // Original code:
    // if (device.blockageAutoClearance?.enabled === true || device.waterPurifierNode != null) {
    //   throw new Error(
    //     `Dense kernel milestone 1 does not support active device behavior on "${device.definitionId}".`,
    //   );
    // }
  }
}

// AI-REMOVED 2026-11-26:
// Reason: ST3-RQ-002 区域钟只触发已绑定行为，按当前阵型、原料和层数结算。
// Trigger: 阵列四层必成、双口独立和跨读者单一配方来源的已确认需求。
// Evidence: 此文件的原有声明或消费者引用已迁入下述实现，回归清单见 ST3-RQ-002 执行日志。
// Replacement: simulation/environment/formation-transfer.ts 与 compile-periodic-environment.ts
// Risk: 恢复历史逻辑会同时启用两条业务路径。
// Human Review: Required
//
// Original code:
//     if (channel.consumptionChannel || device.allowDuplicateRecipesAcrossChannels === true) {
