import { isDataMigrationFrozen } from "@/shared/data-migration";
import { createSnapshotSelector, shallowSnapshotEqual } from "@/shared/snapshot/snapshot-selector";
import { selectDocumentSimulation } from "@/shared/snapshot/world-document-selection";
import {
  createSimulationQueries,
  // AI-REMOVED 2026-12-10:
  // Reason: 查询层统一解析区域暗管状态源。
  // Trigger: 同地区基地切换需要同步展示已提交区域帧。
  // Evidence: 区域帧含所有设备，presentationIdentity 已有稳定的本地到执行 ID 映射。
  // Replacement: projection/query.ts。
  // Risk: Low
  // Human Review: Required
  // Original code:
  // resolveDarkPipeStatusSourceByDeviceId,
} from "@/simulation/projection";
import { registerSimulationSnapshotReader } from "../testkit";
import { action, comparer, reaction, runInAction } from "mobx";
import { resolveWarehouseCapacity } from "../environment";

import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import type { WorldDocument, WorldEntity } from "@/domain/document/world-document";
import type { SimulationAction } from "@/domain/simulation/simulation-action";
import type { SimulationContract } from "@/domain/simulation/simulation-contract";
import type { SimulationPerformanceDiagnosticsReadModel } from "@/domain/simulation";
// AI-REMOVED 2026-09-09:
// Reason: 明确状态归属并清理重组产生的重复声明。
// Trigger: Host / legacy 控制器重构。
// Evidence: 公共 Query 与子控制器已接管对应职责，原 import 或状态入口不再需要。
// Replacement: src/simulation/projection/query.ts
// Risk: Low
// Human Review: Required
// Original code:
// import type {
//   SimulationDeviceRuntimeChannelRecipeStatus,
//   SimulationDeviceRuntimeSlotItemReadModel,
//   SimulationDeviceRuntimeStatusReadModel,
//   WarehouseStatsReadModel,
// } from "@/domain/simulation/types/simulation-types";

// AI-REMOVED 2026-09-09:
// Reason: 明确状态归属并清理重组产生的重复声明。
// Trigger: Host / legacy 控制器重构。
// Evidence: 公共 Query 与子控制器已接管对应职责，原 import 或状态入口不再需要。
// Replacement: src/simulation/projection/query.ts
// Risk: Low
// Human Review: Required
// Original code:
// import { ADMISSION_RATE_WINDOWS_PER_MINUTE } from "@/domain/registry";

// AI-REMOVED 2026-09-08:
// Reason: Dense 不再私自合并基地内置实体，改用 Simulation 共享编译前文档入口。
// Trigger: Legacy 与 Dense 对 invalidPlacement 的处理不一致。
// Evidence: invalid-placement-compile 的 factorio-dense 矩阵分支把越界传送带编入拓扑。
// Replacement: src/simulation/simulation-document-preparation.ts
// Risk: Low
// Human Review: Required
//
// Original code:
// import { resolveBaseBuiltinEntities } from "@/domain/registry/types/base-definition";
import { SIMULATION_MODE } from "@/domain/shared/simulation-mode";
import { isDraftBase, isRegionalMember, WULING_DRAFT_ID } from "@/shared/simulation-engine";
import { createLogger } from "@/shared/logging/logger";
import {
  createSnapshotStore,
  type SnapshotStoreReadWrite,
} from "@/shared/snapshot/snapshot-store";
// AI-REMOVED 2026-09-16:
// Reason: 将两套引擎重复的供电覆盖算法收口至共享几何函数。
// Trigger: 独立蓝图验证必须与编辑器仿真使用相同供电规则。
// Evidence: legacy/controller-support 与 dense/host 采用相同矩形相交判定。
// Replacement: src/shared/geometry/power-range.ts collectPoweredEntityIds
// Risk: Low
// Human Review: Required
// Original code:
// import {
//   areGridRectsIntersecting,
//   resolveEntityGridRect,
//   resolvePowerRangeGridRect,
// } from "@/shared/geometry/power-range";
import { collectPoweredEntityIds } from "@/shared/geometry/power-range";
// AI-REMOVED 2026-09-09:
// Reason: 明确状态归属并清理重组产生的重复声明。
// Trigger: Host / legacy 控制器重构。
// Evidence: 公共 Query 与子控制器已接管对应职责，原 import 或状态入口不再需要。
// Replacement: src/simulation/projection/query.ts
// Risk: Low
// Human Review: Required
// Original code:
// import { buildDeviceGasCoverage } from "../projection";

// AI-REMOVED 2026-09-22:
// Reason: Dense 多基地与单基地统一支持完整速度档位，不再需要区域倍率白名单。
// Trigger: 用户撤销“多基地禁止 x4/x16”需求。
// Evidence: Dense 区域会话使用同一 kernel 与动态 standard tick rate 路径，x4/x16 无需单独拦截。
// Replacement: start 保留用户所选倍率；setSimulationSpeed 仅校验正数。
// Risk: Low
// Human Review: Required
//
// Original code:
// import { isRegionalSimulationSpeed } from "@/shared/regional-simulation-speed";
import {
  admitWorldDocumentForSimulation,
  type UnknownWorldEntityDefinitionIssue,
} from "@/shared/world-document-unknown-entities";

import type { SimulationInternalAction } from "../contracts";
import { FactorioDenseProjectionStore } from "./factorio-dense-frame-delta";
import {
  createFactorioDenseRegionalDocument,
} from "./factorio-dense-regional-document";
// AI-REMOVED 2026-09-20:
// Reason: 规范执行身份不再随当前基地变化，Host 无需为基地切换手工计算前后实体 ID。
// Trigger: ST2-RQ-036 将基地切换收敛为 Dense 内部展示投影替换。
// Evidence: createFactorioDensePresentationIdentity 从稳定规范拓扑确定性派生映射。
// Replacement: src/simulation/factorio-dense/factorio-dense-presentation-identity.ts
// Risk: Low
// Human Review: Required
//
// Original code:
// import { resolveFactorioDenseRegionalEntityId } from "./factorio-dense-regional-document";
import {
  createFactorioDenseOperatingStatusTopology,
  createFactorioDensePresentationIdentity,
  resolveFactorioDenseExecutionDeviceId,
  type FactorioDensePresentationIdentity,
} from "./factorio-dense-presentation-identity";
import type { FactorioDenseTopologyDictionary } from "./factorio-dense-topology";
import { createFactorioDenseEngineBridge, type FactorioDenseEngineBridge } from "./factorio-dense-engine-bridge";
// AI-REMOVED 2026-09-17:
// Reason: Dense 多基地改为单拓扑共享仓库，不再构建跨 Worker 仓库出货表。
// Trigger: 用户要求所有基地拼成一张大图并直接使用同一个仓库。
// Evidence: createFactorioDenseRegionalDocument + 单 FactorioDenseEngineBridge 初始化路径。
// Replacement: src/simulation/factorio-dense/factorio-dense-regional-document.ts
// Risk: Low；Legacy 区域模式仍保留原有仲裁器。
// Human Review: Required
//
// Original code:
// import { buildRegionalWarehouseOutletTable } from "../regional";
import type { CreateSimulationHostOptions, SimulationHost } from "../contracts";
import {
  createInitialSimulationRuntimeStatus,
  createInitialSimulationTimelineState,
  createSimulationStateReadWrite,
  SimulationPerformanceRateWindow,
  type SimulationStateReadWrite,
} from "../contracts";
import {
  convertSimulationPhaseTickBetweenRates,
  convertSimulationPhaseTickBetweenRatesExact,
  isSimulationWholeSecondTick,
  FACTORIO_DENSE_LOW_STANDARD_TICK_RATE_PER_SECOND,
  FACTORIO_DENSE_STANDARD_TICK_RATE_PER_SECOND,
} from "../contracts";
import { compileSimulationTopology, createSimulationDocumentHash } from "../topology";
import { createSimulationTopologyMigration } from "../topology";
import { appendSimulationBaseBuiltinEntities, prepareCurrentSimulationDocument } from "../topology";
import type {
  CompiledSimulationTopology,
  RegionalResourceSupplySetting,
  WarehouseStats,
  SimulationStartResult,
  SimulationTickPullStatus,
  SimulationTopologyMigration,
} from "../contracts";

let nextFactorioDenseSessionId = 1;
const FACTORIO_DENSE_TIMELINE_TICK_DURATION_SECONDS = 0.5;
const FACTORIO_DENSE_TIMELINE_RULER_DURATION_SECONDS = 300;
// AI-REMOVED 2026-09-19:
// Reason: Dense standard TPS 热切换后，时间轴半秒步长必须由当前 topology rate 推导，不能继续固定为 4 TPS 下的 2 ticks。
// Trigger: 用户要求 Dense 在 x4 及以上使用真实 4 / 2 standard TPS 动态切换。
// Evidence: 2 TPS 下半秒时间轴步长应为 1 tick；固定常量会把时间轴尺度放大一倍。
// Replacement: resolveFactorioDenseTimelineStepStandardTicks
// Risk: Low；目前 4 / 2 TPS 都能精确表示 0.5 秒步长。
// Human Review: Required
//
// Original code:
// const FACTORIO_DENSE_TIMELINE_STEP_STANDARD_TICKS =
//   FACTORIO_DENSE_STANDARD_TICK_RATE_PER_SECOND * FACTORIO_DENSE_TIMELINE_TICK_DURATION_SECONDS;
const FACTORIO_DENSE_TIMELINE_ORIGIN_STANDARD_TICK = 1;
const FACTORIO_DENSE_TIMELINE_CAPACITY_TICKS = 600;
const FACTORIO_DENSE_DYNAMIC_STANDARD_RATE_MINIMUM_SPEED = 4;
const FACTORIO_DENSE_BACKPRESSURE_WALL_SECONDS = 0.5;
const FACTORIO_DENSE_RATE_SAMPLE_SIMULATION_SECONDS = 2;
const FACTORIO_DENSE_HIGH_RATE_CAPACITY_MARGIN = 1.1;
const FACTORIO_DENSE_LOW_RATE_RECOVERY_MARGIN = 2.5;
const FACTORIO_DENSE_RATE_SAMPLE_WALL_MS = 1_000;
const FACTORIO_DENSE_RATE_SWITCH_HOLD_MS = 5_000;
const logger = createLogger("dense-simulation-runtime");

interface FactorioDenseActiveTopologySource {
  readonly initializationDocument: WorldDocument;
  readonly executionDocument: WorldDocument;
  readonly executionExcludedIssues: readonly UnknownWorldEntityDefinitionIssue[];
  readonly presentationDocument: WorldDocument | null;
  readonly presentationExcludedIssues: readonly UnknownWorldEntityDefinitionIssue[];
  readonly regionalResources?: readonly RegionalResourceSupplySetting[];
  readonly operatingStatusDeviceIds: readonly string[];
  readonly presentationIdentity: FactorioDensePresentationIdentity;
  readonly executionDictionary: FactorioDenseTopologyDictionary;
  readonly regionTag: string | null;
  readonly regionalDocuments: readonly WorldDocument[] | null;
  readonly presentations?: ReadonlyMap<string, {
    readonly signature: string;
    readonly identity: FactorioDensePresentationIdentity;
  }>;
}

const FACTORIO_DENSE_SPEED_OPTIONS: readonly number[] = Object.freeze([0.25, 1, 2, 4, 16]);

export function createFactorioDenseSimulationHost(
  workspace: WorkspaceContract,
  options: CreateSimulationHostOptions,
  runBlueprint: SimulationAction["runBlueprint"],
): SimulationHost {
  const topologyStore = createSnapshotStore<CompiledSimulationTopology | null>(null);
  const internalState = createSimulationStateReadWrite();
  const disposers: Array<() => void> = [];
  const bridge = createFactorioDenseEngineBridge(
    options.workerMode ?? "auto",
    workspace.registry,
  );
  const controller = new FactorioDenseSimulationController({
    workspace,
    options,
    topologyStore,
    state: internalState,
    bridge,
    runBlueprint,
  });
  const actions: SimulationContract["actions"] = controller;
  const host: SimulationHost = {
    engineKind: "factorio-dense",
    speedOptions: FACTORIO_DENSE_SPEED_OPTIONS,
    workspace,
    topology: topologyStore,
    internalState,
    internalActions: controller,
    get state() {
      return internalState;
    },
    actions,
    queries: createSimulationQueries({
      state: internalState,
      registryQueries: workspace.registry.queries,
      getTopology: () => controller.currentTopology,
      getOperatingStatusTopology: () => controller.currentOperatingStatusTopology,
      getOperatingExecutionIds: () => controller.currentRegionalOperatingExecutionIds,
      getPresentation: () => controller.currentProjection,
      getTotalPowerDemand: (_topology, projection) => internalState.regionalTotalPowerDemand
        ?? controller.currentPowerConsumptionOverride ?? projection.totalPowerDemand,
      getWarehouseStats: () => controller.currentWarehouseStats,
      getPerformanceDiagnostics: () => controller.getPerformanceDiagnostics(),
      getDebugDataEnabled: () => true,
    }),
    dispose: () => {
      while (disposers.length > 0) disposers.pop()?.();
      controller.dispose();
    },
  };
  disposers.push(registerSimulationSnapshotReader(host, () => controller.currentProjection?.materializeSnapshot() ?? null));
  // AI-REMOVED 2026-12-03:
  // Reason: 工作台稳定宿主负责发布仿真契约。
  // Trigger: ST3-RQ-017 地区切换需替换内部会话。
  // Evidence: createSimulationHost 在订阅 active document 前装配稳定入口。
  // Replacement: src/simulation/simulation-host.ts。
  // Risk: Low
  // Human Review: Required
  // Original code:
  // workspace.simulation = host;
  disposers.push(reaction(
    () => Object.entries(workspace.app?.state.settings.warehouseCapacityEnabledByRegion ?? {}),
    () => {
      void controller.refreshWarehouseCapacity().catch((error: unknown) => {
        logger.warn("Dense warehouse capacity update failed.", { error });
      });
    },
    { equals: comparer.structural },
  ));
  const documentStore = workspace.editor?.document;
  if (documentStore !== undefined) {
    disposers.push(createSnapshotSelector(documentStore, (document) => ({ ...selectDocumentSimulation(document), documentKey: document.documentKey }), shallowSnapshotEqual).subscribe(() => {
      const document = documentStore.getSnapshot();
      if (
        !controller.isDisposed && internalState.hasStarted && !isDataMigrationFrozen()
        && controller.hasSimulationRelevantDocumentChange(document)
      ) {
        void controller.refreshFromCurrentDocument().catch((error: unknown) => {
          if (!controller.isDisposed) logger.warn("Factorio Dense document refresh failed.", { error });
        });
      }
    }));
  }
  return host;
}

class FactorioDenseSimulationController implements SimulationAction, SimulationInternalAction {
  public readonly runBlueprint: SimulationAction["runBlueprint"];

  private readonly workspace: WorkspaceContract;
  private readonly options: CreateSimulationHostOptions;
  private readonly topologyStore: SnapshotStoreReadWrite<CompiledSimulationTopology | null>;
  private readonly state: SimulationStateReadWrite;
  private readonly bridge: FactorioDenseEngineBridge;
  private projection: FactorioDenseProjectionStore | null = null;
  private presentationIdentity: FactorioDensePresentationIdentity | null = null;
  private executionTopology: CompiledSimulationTopology | null = null;
  private denseSessionIdentity: {
    readonly sessionId: string;
    readonly topologyVersion: number;
  } | null = null;
  private operatingStatusTopology: CompiledSimulationTopology | null = null;
  // AI-REMOVED 2026-09-03:
  // Reason: Dense 物理状态与帧编码必须只存在于 Worker，Host 不能同时持有第二份运行时真相。
  // Trigger: ST2-RQ-023 Phase B 接入独立 dense Worker 协议。
  // Evidence: FactorioDenseEngineBridge 现统一承接 browser Worker 与测试 local runtime。
  // Replacement: src/simulation/factorio-dense/factorio-dense-engine-bridge.ts 与 dense-worker-runtime.ts
  // Risk: Low；runtime 测试模式仍通过同一协议同步执行。
  // Human Review: Required
  //
  // Original code:
  // private kernel: FactorioDenseSimulationKernel | null = null;
  // private emitter: FactorioDenseFrameEmitter | null = null;
  private topologyVersion = 0;
  private playbackRemainderTicks = 0;
  private playbackTargetTickNumber = 0;
  private playbackAdvanceInFlight: Promise<void> | null = null;
  private readonly playbackTickRateWindow = new SimulationPerformanceRateWindow();
  private pendingPlaybackPerformanceElapsedMs = 0;
  private pendingPlaybackPerformanceTicks = 0;
  private runtimeRetainedStateCount = 0;
  private primaryTickNumber = 0;
  private warehouseCapacity: number | null = null;
  private timelineBufferedThroughTick = 0;
  private compiledDocument: WorldDocument | null = null;
  private sourceDocumentSignature: string | null = null;
  private regionalRebuildActive = false;
  private topologyRefreshQueue: Promise<void> | null = null;
  private startInFlight: Promise<void> | null = null;
  private timelineEnableInFlight: Promise<void> | null = null;
  private timelinePresentationActive = false;
  private regionalTimelinePreview: FactorioDenseProjectionStore | null = null;
  private regionalPresentationRevision = 0;
  private activeTopologySource: FactorioDenseActiveTopologySource | null = null;
  private pendingStandardTickRate: number | null = null;
  private rateSampleWallTimeMs = 0;
  private rateSampleSimulationSeconds = 0;
  private rateSampleStartedAtMs = performance.now();
  private lastStandardRateSwitchAtMs = Number.NEGATIVE_INFINITY;
  private rateRecoveryWindows = 0;
  private lastAdvanceExecutionMs = 0;
  // AI-REMOVED 2026-09-17:
  // Reason: Dense Host 不再持有多 Worker 区域 Session、Epoch 帧缓存或主线程仓库统计。
  // Trigger: 用户要求 Dense 多基地合成单图并直接共享同一个仓库。
  // Evidence: startRegionalSimulation 只初始化 this.bridge；仓库统计来自 this.projection。
  // Replacement: createFactorioDenseRegionalDocument + FactorioDenseProjectionStore
  // Risk: Low。
  // Human Review: Required
  //
  // Original code:
  // private regionalSession: FactorioDenseRegionalSimulationSession | null = null;
  // private readonly regionalPlaybackDeltas = new Map<number, FactorioDenseFrameDelta>();
  // private readonly regionalWarehouseStatsByTick = new Map<number, WarehouseStats>();
  // private regionalWarehouseStats: WarehouseStats | null = null;
  // private regionalEpochInFlight: Promise<void> | null = null;
  private disposed = false;

  public constructor(input: {
    readonly workspace: WorkspaceContract;
    readonly options: CreateSimulationHostOptions;
    readonly topologyStore: SnapshotStoreReadWrite<CompiledSimulationTopology | null>;
    readonly state: SimulationStateReadWrite;
    readonly bridge: FactorioDenseEngineBridge;
    readonly runBlueprint: SimulationAction["runBlueprint"];
  }) {
    this.workspace = input.workspace;
    this.runBlueprint = input.runBlueprint;
    this.options = input.options;
    this.topologyStore = input.topologyStore;
    this.state = input.state;
    this.bridge = input.bridge;
  }

  public get isDisposed(): boolean { return this.disposed; }

  public get currentProjection(): FactorioDenseProjectionStore | null {
    return this.regionalTimelinePreview ?? this.projection;
  }

  public get currentTopology(): CompiledSimulationTopology | null {
    return this.topologyStore.getSnapshot();
  }

  public get currentOperatingStatusTopology(): CompiledSimulationTopology | null {
    return this.operatingStatusTopology;
  }

  public get currentRegionalOperatingExecutionIds(): ReadonlyMap<string, string> | undefined {
    return this.activeTopologySource?.presentations === undefined
      ? undefined
      : this.presentationIdentity?.executionDeviceIdByPresentationId;
  }

  public get simulationState(): SimulationStateReadWrite {
    return this.state;
  }

  public get currentPowerConsumptionOverride(): number | undefined {
    const sessionDocument = this.activeTopologySource?.initializationDocument;
    return normalizePowerConsumptionOverride(
      (sessionDocument ?? this.workspace.editor?.document.getSnapshot())
        ?.documentSettings.powerConsumptionOverride,
    );
  }

  public get currentWarehouseStats(): WarehouseStats | null {
    return this.currentProjection?.getWarehouseStats() ?? null;
  }

  public getPerformanceDiagnostics(): SimulationPerformanceDiagnosticsReadModel {
    const topology = this.topologyStore.getSnapshot();
    const tickRate = this.projection?.tickRate ?? topology?.standardTickRate ?? 0;
    return {
      tickPerSecond: this.playbackTickRateWindow.ratePerSecond,
      targetTickPerSecond: this.state.runningState === "start"
        ? this.state.simulationSpeed * tickRate
        : 0,
      playbackBufferedFrameCount: this.projection === null ? 0 : 1,
      runtimeRetainedStateCount: this.runtimeRetainedStateCount,
      timelineRetainedFrameCount: this.state.timeline.enabled
        ? this.runtimeRetainedStateCount
        : 0,
      timelineGeneratedFramePerSecond: 0,
    };
  }

  public hasSimulationRelevantDocumentChange(document: WorldDocument): boolean {
    // 区域视图按实际准入文档验签，包含当前 Editor 的无效放置过滤。
    if (this.regionalRebuildActive || this.activeTopologySource?.presentations !== undefined) return true;
    return this.sourceDocumentSignature !== createFactorioDenseSimulationSourceSignature(document);
  }

  public readonly start: SimulationContract["actions"]["start"] = () => {
    if (this.startInFlight !== null) return this.startInFlight;
    return runInAction(() => {
      const task = this.startSession().finally(() => {
        if (this.startInFlight === task) this.startInFlight = null;
      });
      this.startInFlight = task;
      return task;
    });
  };

  private async startSession(): Promise<void> {
    this.assertNotDisposed();
    const baseId = this.workspace.editor?.document.getSnapshot().baseId;
    const base = this.workspace.registry.baseDefinitions.find((definition) => definition.id === baseId);
    const simulationMode = this.workspace.app?.state.settings.regionalMultiBaseEnabled === true
      && (base === undefined || !isDraftBase(base))
      ? SIMULATION_MODE.regionalMultiBase
      : SIMULATION_MODE.singleBase;
    runInAction(() => {
      this.state.hasStarted = true;
      this.state.runningState = "starting";
      this.state.simulationMode = simulationMode;
      // AI-REMOVED 2026-09-22:
      // Reason: 多基地启动必须保留 x4/x16 等完整速度选择，不再把高倍率归一化为 x1。
      // Trigger: 用户要求所有模式均可使用完整速度。
      // Evidence: Dense 区域合图会话与单基地共用 Worker 速率控制和动态 standard tick rate。
      // Replacement: 保留 start 前已写入的 simulationSpeed。
      // Risk: Low
      // Human Review: Required
      //
      // Original code:
      // if (
      //   simulationMode === SIMULATION_MODE.regionalMultiBase
      //   && !isRegionalSimulationSpeed(this.state.simulationSpeed)
      // ) {
      //   this.state.simulationSpeed = 1;
      // }
    });
    if (this.state.simulationMode === SIMULATION_MODE.regionalMultiBase) {
      await this.enqueueFactorioDenseRuntimeTransition(() => this.startRegionalSimulation());
      return;
    }
    const result = await this.refreshFromCurrentDocument();
    if (result.status !== "started") {
      runInAction(() => {
        this.state.runningState = "stop";
      });
      throw new Error(result.error ?? "Dense simulation failed to start.");
    }
    await this.bridge.sendCommands([{ type: "start" }]);
    if (this.disposed) return;
    runInAction(() => {
      this.state.runningState = "start";
    });
  }

  // AI-REMOVED 2026-09-20:
  // Reason: Dense 会话模式必须在 start 时从 AppSettings 固化，外部不得预写 SimulationMode。
  // Trigger: ST2-RQ-035 将多基地用户选择收归 AppContract，并移除 main reaction。
  // Evidence: start 已在进入 starting 前读取 regionalMultiBaseEnabled 并归一化区域倍率。
  // Replacement: FactorioDenseSimulationController.start。
  // Risk: Medium；停止态 UI 与测试必须改读/改写 AppSettings，而不是调用 Simulation Action。
  // Human Review: Required
  //
  // Original code:
  // public readonly setRegionalMultiBaseEnabled: SimulationContract["actions"]["setRegionalMultiBaseEnabled"] = action((enabled) => {
  //   const simulationMode = enabled
  //     ? SIMULATION_MODE.regionalMultiBase
  //     : SIMULATION_MODE.singleBase;
  //   // AI-REMOVED 2026-09-17:
  //   // Reason: Dense 区域模式与时间轴已共用同一 Worker 缓冲区，不再存在两类会话冲突。
  //   // Trigger: 用户要求 Dense 时间轴直接读取更远 tick，并允许多基地使用同一机制。
  //   // Evidence: 区域模式已由 createFactorioDenseRegionalDocument 合并为普通单 kernel 会话。
  //   // Replacement: FactorioDenseSimulationController.enableTimeline
  //   // Risk: Low；App 层若仍保留旧禁用逻辑，需要后续获得跨模块授权后同步清理。
  //   // Human Review: Required
  //   //
  //   // Original code:
  //   // || (enabled && this.state.timeline.enabled)
  //   if (
  //     simulationMode === this.state.simulationMode
  //     || this.state.runningState !== "stop"
  //   ) return;
  //   if (enabled && !isRegionalSimulationSpeed(this.state.simulationSpeed)) {
  //     this.state.simulationSpeed = 1;
  //   }
  //   this.state.simulationMode = simulationMode;
  // });

  public readonly pause: SimulationContract["actions"]["pause"] = action(() => {
    if (this.state.runningState !== "start") return;
    this.state.runningState = "pause";
    this.sendCommands([{ type: "pause" }]);
  });

  public readonly resume: SimulationContract["actions"]["resume"] = action(() => {
    if (this.state.runningState !== "pause") return;
    this.state.runningState = "start";
    this.sendCommands([{ type: "resume" }]);
  });

  public readonly stop: SimulationContract["actions"]["stop"] = action(() => {
    this.reset();
    // AI-REMOVED 2026-09-08:
    // Reason: stop 只停止推进但保留 projection、topology 与迁移源，导致再次 start 迁移上次运行时数据。
    // Trigger: 用户报告新版求解器停止后未清理数据；公共 Host 生命周期矩阵已覆盖该行为。
    // Evidence: runtime-slot-patch 在 factorio-dense 下停止并重启后仍保留 patch 的 11 个铜矿。
    // Replacement: FactorioDenseSimulationController.reset（本方法上方调用）统一释放 Worker 会话与 Host 投影状态。
    // Risk: Low；stop 的公共契约本就要求下一次 start 从文档初始配置启动。
    // Human Review: Required
    //
    // Original code:
    // this.state.runningState = "stop";
    // this.playbackRemainderTicks = 0;
    // this.playbackTargetTickNumber = this.projection?.tickNumber ?? 0;
    // if (this.projection !== null && this.regionalSession === null) {
    //   this.sendCommands([{ type: "stop" }]);
    // }
    // this.disposeRegionalSession();
  });

  public readonly setSimulationSpeed: SimulationInternalAction["setSimulationSpeed"] = action((value) => {
    if (!Number.isFinite(value) || value <= 0) {
      throw new Error(`Dense simulation speed must be positive; received ${value}.`);
    }
    // AI-REMOVED 2026-09-22:
    // Reason: 区域模式与单基地模式使用相同速度集合，x4/x16 不再是非法倍率。
    // Trigger: 用户撤销区域模式专用倍率限制。
    // Evidence: 顶栏现始终展示完整档位，Host 必须与 UI 契约一致并实际接受选择。
    // Replacement: 上方仅保留有限正数校验。
    // Risk: Low
    // Human Review: Required
    //
    // Original code:
    // if (
    //   this.state.simulationMode === SIMULATION_MODE.regionalMultiBase
    //   && !isRegionalSimulationSpeed(value)
    // ) return;
    this.state.simulationSpeed = value;
    this.rateRecoveryWindows = 0;
    this.resetFactorioDenseRateSample();
    if (this.projection !== null) {
      void this.bridge.sendCommands([{ type: "set-speed", simulationSpeed: value }]).then(() => {
        if (
          this.state.simulationSpeed < FACTORIO_DENSE_DYNAMIC_STANDARD_RATE_MINIMUM_SPEED
          && this.projection !== null
        ) {
          this.requestFactorioDenseStandardTickRate(FACTORIO_DENSE_STANDARD_TICK_RATE_PER_SECOND);
        }
      }).catch((error: unknown) => this.publishRuntimeError(error));
    }
  });

  public readonly advancePlaybackByDeltaMs: SimulationContract["actions"]["advancePlaybackByDeltaMs"] = async (deltaMs) => {
    if (this.state.runningState !== "start" || !Number.isFinite(deltaMs) || deltaMs <= 0) {
      return;
    }
    const topology = this.topologyStore.getSnapshot();
    if (topology === null) return;
    this.pendingPlaybackPerformanceElapsedMs += deltaMs;
    this.playbackRemainderTicks += deltaMs / 1000
      * topology.standardTickRate
      * this.state.simulationSpeed;
    const wholeTicks = Math.floor(this.playbackRemainderTicks);
    if (wholeTicks <= 0) {
      if (this.playbackAdvanceInFlight === null) {
        this.flushPlaybackPerformanceWindow();
      }
      return;
    }
    this.playbackRemainderTicks -= wholeTicks;
    this.playbackTargetTickNumber = Math.max(
      this.playbackTargetTickNumber,
      this.projection?.tickNumber ?? 0,
    ) + wholeTicks;
    this.observeFactorioDensePlaybackBackpressure();
    const activeTopologyRefresh = this.topologyRefreshQueue;
    if (activeTopologyRefresh !== null) {
      await activeTopologyRefresh;
      if (this.state.runningState !== "start") return;
    }
    if (this.playbackAdvanceInFlight === null) {
      const drain = this.drainPlaybackAdvances();
      const tracked = drain.finally(() => {
        this.flushPlaybackPerformanceWindow();
        if (this.playbackAdvanceInFlight === tracked) {
          this.playbackAdvanceInFlight = null;
        }
      });
      this.playbackAdvanceInFlight = tracked;
    }
    await this.playbackAdvanceInFlight.catch(() => undefined);
  };

  public refreshWarehouseCapacity(): Promise<void> {
    return this.enqueueFactorioDenseRuntimeTransition(async () => {
      if (this.playbackAdvanceInFlight !== null) await this.playbackAdvanceInFlight;
      const baseId = this.activeTopologySource?.presentationDocument?.baseId;
      if (baseId === undefined || this.projection === null) return;
      const capacity = resolveWarehouseCapacity(this.workspace, baseId);
      if (capacity === this.warehouseCapacity) return;
      await this.applyWarehouseCommand({ type: "set-warehouse-capacity", capacity });
      this.warehouseCapacity = capacity;
    });
  }

  public readonly setWarehouseItemStock: SimulationContract["actions"]["setWarehouseItemStock"] = (itemId, target) => {
    return this.enqueueFactorioDenseRuntimeTransition(async () => {
      if (this.playbackAdvanceInFlight !== null) await this.playbackAdvanceInFlight;
      if (this.state.runningState !== "start" || this.projection === null || this.warehouseCapacity === null) return;
      await this.applyWarehouseCommand({ type: "set-warehouse-item-stock", itemId, target });
    });
  };

  private async applyWarehouseCommand(command: Parameters<FactorioDenseEngineBridge["sendCommands"]>[0][number]): Promise<void> {
    const projection = this.projection;
    const ack = await this.bridge.sendCommands([command]);
    if (this.projection !== projection) return;
    this.timelineBufferedThroughTick = ack.committedTickNumber;
    await this.restorePrimaryProjection();
    if (this.state.timeline.enabled) await this.ensureTimelineBuffer();
  }

  public readonly patchRuntimeSlot: SimulationContract["actions"]["patchRuntimeSlot"] = async (patch) => {
    if (this.state.runningState === "stop" || this.projection === null) return;
    const activeTopologyRefresh = this.topologyRefreshQueue;
    if (activeTopologyRefresh !== null) await activeTopologyRefresh;
    const executionDeviceId = this.presentationIdentity === null
      ? null
      : resolveFactorioDenseExecutionDeviceId(this.presentationIdentity, patch.entityId);
    await this.bridge.sendCommands([{
      type: "patch-runtime-slot",
      patch: executionDeviceId === null
        ? patch
        : { ...patch, entityId: executionDeviceId },
    }]);
    this.timelineBufferedThroughTick = this.primaryTickNumber;
    await this.syncToTick(this.primaryTickNumber);
    if (this.state.timeline.enabled) await this.ensureTimelineBuffer();
  };

  public readonly resetAdmissionCounter: SimulationContract["actions"]["resetAdmissionCounter"] = async (reset) => {
    if (this.state.runningState === "stop" || this.projection === null) return;
    const activeTopologyRefresh = this.topologyRefreshQueue;
    if (activeTopologyRefresh !== null) await activeTopologyRefresh;
    const executionDeviceId = this.presentationIdentity === null
      ? null
      : resolveFactorioDenseExecutionDeviceId(this.presentationIdentity, reset.entityId);
    await this.bridge.sendCommands([{
      type: "reset-admission-counter",
      reset: executionDeviceId === null
        ? reset
        : { ...reset, entityId: executionDeviceId },
    }]);
    this.timelineBufferedThroughTick = this.primaryTickNumber;
    await this.syncToTick(this.primaryTickNumber);
    if (this.state.timeline.enabled) await this.ensureTimelineBuffer();
  };

  public readonly enableTimeline: SimulationContract["actions"]["enableTimeline"] = () => {
    if (this.timelineEnableInFlight !== null) return this.timelineEnableInFlight;
    if (this.state.timeline.enabled && this.state.timeline.readiness === "ready") return Promise.resolve();
    const task: Promise<void> = Promise.resolve().then(() => this.initializeTimeline(isCurrent)).catch((error: unknown) => {
      if (isCurrent()) throw error;
    }).finally(() => {
      if (this.timelineEnableInFlight === task) this.timelineEnableInFlight = null;
    });
    const isCurrent = (): boolean => !this.disposed && this.timelineEnableInFlight === task;
    this.timelineEnableInFlight = task;
    return task;
  };

  private async initializeTimeline(isCurrent: () => boolean): Promise<void> {
    // AI-REMOVED 2026-09-17:
    // Reason: 区域多基地已是普通 Dense 单 Worker 会话，时间轴无需按 simulationMode 禁用。
    // Trigger: 用户要求 Dense 多基地时间轴不再开启额外 Worker。
    // Evidence: startRegionalSimulation 初始化同一个 this.bridge，seek 继续请求该 bridge 的检查点。
    // Replacement: 下方统一的 Dense timeline 初始化路径。
    // Risk: Low。
    // Human Review: Required
    //
    // Original code:
    // if (this.state.simulationMode !== "single-base") return;
    if (!isCurrent()) return;
    if (this.startInFlight !== null) await this.startInFlight;
    else if (!this.state.hasStarted || this.projection === null) await this.start();
    const activePlaybackAdvance = this.playbackAdvanceInFlight;
    if (activePlaybackAdvance !== null) await activePlaybackAdvance;
    if (!isCurrent() || this.projection === null) return;
    const currentTimelineTick = Math.max(
      0,
      Math.floor(
        (this.primaryTickNumber - FACTORIO_DENSE_TIMELINE_ORIGIN_STANDARD_TICK)
        / resolveFactorioDenseTimelineStepStandardTicks(this.requireCurrentStandardTickRate()),
      ),
    );
    runInAction(() => {
      this.state.timeline = {
        enabled: true,
        readiness: "preparing",
        tickDurationSeconds: FACTORIO_DENSE_TIMELINE_TICK_DURATION_SECONDS,
        rulerDurationSeconds: FACTORIO_DENSE_TIMELINE_RULER_DURATION_SECONDS,
        windowStartTickNumber: Math.max(0, currentTimelineTick - FACTORIO_DENSE_TIMELINE_CAPACITY_TICKS / 2),
        cursorTickNumber: currentTimelineTick,
        availableFromTickNumber: 0,
        availableToTickNumber: currentTimelineTick + FACTORIO_DENSE_TIMELINE_CAPACITY_TICKS,
        marks: [],
        isSeeking: false,
      };
    });
    try {
      await this.ensureTimelineBuffer();
      if (isCurrent()) runInAction(() => {
        this.state.timeline.readiness = "ready";
      });
    } catch (error) {
      if (isCurrent()) runInAction(() => {
        this.state.timeline.readiness = "idle";
      });
      throw error;
    }
  }

  public readonly disableTimeline: SimulationContract["actions"]["disableTimeline"] = action(() => {
    this.timelineEnableInFlight = null;
    this.state.timeline = createInitialSimulationTimelineState();
    if (this.timelinePresentationActive) {
      void this.restorePrimaryProjection();
    }
  });

  public readonly seekTimelineToTick: SimulationContract["actions"]["seekTimelineToTick"] = async (
    timelineTickNumber,
  ) => {
    if (
      !this.state.timeline.enabled
      || !Number.isSafeInteger(timelineTickNumber)
      || timelineTickNumber < this.state.timeline.availableFromTickNumber
      || timelineTickNumber > this.state.timeline.availableToTickNumber
    ) {
      return false;
    }
    runInAction(() => {
      this.state.timeline.isSeeking = true;
    });
    try {
      const standardTickNumber = FACTORIO_DENSE_TIMELINE_ORIGIN_STANDARD_TICK
        + timelineTickNumber * resolveFactorioDenseTimelineStepStandardTicks(
          this.requireCurrentStandardTickRate(),
        );
      const projection = this.projection;
      const revision = this.regionalPresentationRevision;
      const response = await this.bridge.requestPresentationCheckpoint(standardTickNumber);
      if (projection === null || this.projection !== projection) return false;
      if (this.activeTopologySource?.presentations !== undefined) {
        const preview = projection.readRegionalTimelineCheckpoint(response.delta);
        if (revision !== this.regionalPresentationRevision || !this.state.timeline.enabled) return false;
        this.regionalTimelinePreview = preview;
      } else {
        projection.replaceCheckpoint(response.delta);
      }
      this.runtimeRetainedStateCount = response.runtimeRetainedStateCount;
      this.timelinePresentationActive = true;
      // AI-REMOVED 2026-09-12:
      // Reason: 性能与电池读数不再由 SimulationState 发布，避免把诊断数据写入领域状态。
      // Trigger: 用户要求统一通过 SimulationQuery 每秒查询仿真性能诊断。
      // Evidence: presentation-checkpoint 已直接更新投影与 runtimeRetainedStateCount，查询可读取两者。
      // Replacement: FactorioDenseSimulationController.getPerformanceDiagnostics 与 FactorioDenseProjectionStore。
      // Risk: Low。
      // Human Review: Required
      //
      // Original code:
      // this.publishProjectionSnapshot();
      runInAction(() => {
        this.state.timeline.cursorTickNumber = timelineTickNumber;
        this.state.currentPlaybackTickNumber = standardTickNumber;
        this.state.timeline.isSeeking = false;
      });
      return true;
    } catch (error) {
      runInAction(() => {
        this.state.timeline.isSeeking = false;
      });
      throw error;
    }
  };

  public readonly refreshFromCurrentDocument: SimulationInternalAction["refreshFromCurrentDocument"] = () => {
    const document = this.workspace.editor?.document.getSnapshot();
    if (!this.regionalRebuildActive && document !== undefined && this.state.simulationMode === SIMULATION_MODE.regionalMultiBase) {
      const result = this.trySwitchRegionalPresentation(document);
      if (result !== null) return Promise.resolve(result);
    }
    return this.enqueueFactorioDenseRuntimeTransition(() => this.refreshFromCurrentDocumentNow());
  };

  private enqueueFactorioDenseRuntimeTransition<TResult>(
    operation: () => Promise<TResult>,
  ): Promise<TResult> {
    const queuedRefresh = this.topologyRefreshQueue;
    const refresh = queuedRefresh === null
      ? operation()
      : queuedRefresh.then(operation);
    const completion = refresh.then(
      () => undefined,
      () => undefined,
    );
    this.topologyRefreshQueue = completion;
    void completion.then(() => {
      if (this.topologyRefreshQueue === completion) {
        this.topologyRefreshQueue = null;
      }
    });
    return refresh;
  }

  private readonly refreshFromCurrentDocumentNow = async (): Promise<SimulationStartResult> => {
    this.assertNotDisposed();
    if (this.state.simulationMode === SIMULATION_MODE.regionalMultiBase) {
      return this.startRegionalSimulation();
    }
    const activePlaybackAdvance = this.playbackAdvanceInFlight;
    if (activePlaybackAdvance !== null) {
      await activePlaybackAdvance;
    }
    this.assertNotDisposed();
    const sourceDocument = this.workspace.editor?.document.getSnapshot();
    if (sourceDocument === undefined) {
      return this.failStart("Simulation cannot start before editor document is available.");
    }

    try {
      const admission = prepareFactorioDenseSimulationDocument({
        document: sourceDocument,
        workspace: this.workspace,
      });
      // AI-REMOVED 2026-11-28:
      // Reason: 供料运行副本和编译注册表不再由专用选项一并返回。
      // Trigger: ST3-RQ-005 要求实时单基地画布共用仿真外部条件。
      // Evidence: 运行态外部设备使用当前 Workspace 的真实定义。
      // Replacement: 下方通用回调，同一运行文档供呈现拓扑和执行拓扑。
      // Risk: Low
      // Human Review: Required
      // Original code:
      // const embedInput = this.options.getEmbedSupplySimulationInput?.(admission.document);
      // const presentationDocument = embedInput?.document ?? admission.document;
      // const registry = embedInput?.registry ?? this.workspace.registry;
      const presentationDocument = this.options.prepareSimulationDocument?.(admission.document) ?? admission.document;
      const registry = this.workspace.registry;
      const currentBase = registry.baseDefinitions.find(
        (definition) => definition.id === presentationDocument.baseId,
      );
      let resourceRegion = currentBase?.tag;
      if (currentBase !== undefined && isDraftBase(currentBase)) {
        // 武陵旧草稿箱沿用原地区资源键，草稿不继承正式地区的供给。
        resourceRegion = currentBase.id === WULING_DRAFT_ID ? "草稿箱" : undefined;
      }
      const regionalResources = this.resolveRegionalResources(resourceRegion);
      const standardTickRate = this.topologyStore.getSnapshot()?.standardTickRate
        ?? this.options.initialFactorioDenseTickRate
        ?? FACTORIO_DENSE_STANDARD_TICK_RATE_PER_SECOND;
      const compile = (document: WorldDocument) => compileSimulationTopology({
        document,
        registry,
        poweredEntityIds: computePoweredEntityIds(document, registry),
        simulationMode: this.state.simulationMode,
        activeActivityIds: this.options.getActiveActivityIds?.() ?? [],
        standardTickRate,
        ...(regionalResources === undefined ? {} : { regionalResources }),
      });
      const presentationTopology = appendUnknownEntityAdmissionDiagnostics(
        compile(presentationDocument),
        admission.excludedIssues,
      );
      const executionDocument = createFactorioDenseRegionalDocument({
        documents: [presentationDocument],
        registry,
      });
      const executionTopology = compile(executionDocument);
      const compileError = [
        ...presentationTopology.diagnostics,
        ...executionTopology.diagnostics,
      ].find((diagnostic) => diagnostic.severity === "error");
      if (compileError !== undefined) {
        return this.failRefresh(compileError.message, presentationTopology.diagnostics);
      }
      const presentationIdentity = createFactorioDensePresentationIdentity({
        baseId: presentationDocument.baseId,
        presentationTopology,
        executionTopology,
      });

      const previousTopology = this.executionTopology;
      const migration = this.compiledDocument === null
        || previousTopology === null
        || this.projection === null
        ? null
        : createSimulationTopologyMigration({
            previousDocument: this.compiledDocument,
            nextDocument: executionDocument,
            previousTopology,
            nextTopology: executionTopology,
            baseTickNumber: this.primaryTickNumber,
          });
      let migrationApplied = migration !== null;
      let initialized: {
        readonly identity: {
          readonly sessionId: string;
          readonly topologyVersion: number;
        };
        readonly response: Awaited<ReturnType<FactorioDenseEngineBridge["initialize"]>>;
      };
      try {
        initialized = await this.initializeFactorioDenseTopology({
          document: executionDocument,
          baseId: presentationDocument.baseId,
          topology: executionTopology,
          presentationIdentity,
          migration: migration ?? undefined,
        });
      } catch (migrationError) {
        if (migration === null) throw migrationError;
        migrationApplied = false;
        logger.warn("Dense topology migration failed; rebuilding the runtime explicitly.", {
          baseTickNumber: migration.baseTickNumber,
          resetDeviceIds: migration.resetDeviceIds,
          error: migrationError instanceof Error
            ? migrationError.message
            : String(migrationError),
        });
        initialized = await this.initializeFactorioDenseTopology({
          document: executionDocument,
          baseId: presentationDocument.baseId,
          topology: executionTopology,
          presentationIdentity,
        });
      }
      if (!migrationApplied && this.state.runningState === "start") {
        await this.bridge.sendCommands([{ type: "start" }]);
      }
      const { identity: session, response } = initialized;
      const projection = new FactorioDenseProjectionStore(
        response.layout.dictionary,
        session,
        presentationIdentity,
      );
      projection.apply(response.initialDelta);

      // AI-REMOVED 2026-09-03:
      // Reason: Host 不得在主线程构造 dense kernel/emitter；browser 与测试均走同一 Worker 协议。
      // Trigger: ST2-RQ-023 Phase B Worker 接线。
      // Evidence: bridge.initialize 返回 TopologyReady 与初始 FrameDelta。
      // Replacement: FactorioDenseWorkerRuntime.initialize。
      // Risk: Low。
      // Human Review: Required
      //
      // Original code:
      // const layout = compileFactorioDenseTopologyLayout(topology, this.workspace.registry);
      // const kernel = new FactorioDenseSimulationKernel(topology, layout, this.workspace.registry);
      // const emitter = new FactorioDenseFrameEmitter(topology, layout, session);
      // const projection = new FactorioDenseProjectionStore(layout.dictionary, session);
      // projection.apply(emitter.emitInitial(kernel));
      // this.kernel = kernel;
      // this.emitter = emitter;
      this.projection = projection;
      this.primaryTickNumber = response.initialDelta.tickNumber;
      this.timelineBufferedThroughTick = response.initialDelta.tickNumber;
      this.runtimeRetainedStateCount = response.runtimeRetainedStateCount;
      this.playbackTargetTickNumber = migrationApplied
        ? Math.max(this.playbackTargetTickNumber, response.initialDelta.tickNumber)
        : response.initialDelta.tickNumber;
      this.regionalTimelinePreview = null;
      this.timelinePresentationActive = false;
      this.compiledDocument = cloneWorldDocument(executionDocument);
      this.sourceDocumentSignature = createFactorioDenseSimulationSourceSignature(sourceDocument);
      this.executionTopology = executionTopology;
      this.presentationIdentity = presentationIdentity;
      this.denseSessionIdentity = session;
      this.operatingStatusTopology = createFactorioDenseOperatingStatusTopology(
        executionTopology,
        presentationIdentity,
      );
      this.topologyStore.setSnapshot(presentationTopology);
      this.activeTopologySource = {
        initializationDocument: cloneWorldDocument(executionDocument),
        executionDocument: cloneWorldDocument(executionDocument),
        executionExcludedIssues: [...admission.excludedIssues],
        presentationDocument: cloneWorldDocument(presentationDocument),
        presentationExcludedIssues: [...admission.excludedIssues],
        ...(regionalResources === undefined ? {} : { regionalResources: [...regionalResources] }),
        operatingStatusDeviceIds: [],
        presentationIdentity,
        executionDictionary: response.layout.dictionary,
        regionTag: null,
        regionalDocuments: null,
      };
      // AI-REMOVED 2026-09-12:
      // Reason: 性能与电池读数不再由 SimulationState 发布，初始化只需提交投影和运行态。
      // Trigger: 用户要求统一通过 SimulationQuery 每秒查询仿真性能诊断。
      // Evidence: projection 与 runtimeRetainedStateCount 已在 Host 内部就绪。
      // Replacement: FactorioDenseSimulationController.getPerformanceDiagnostics 与 FactorioDenseProjectionStore。
      // Risk: Low。
      // Human Review: Required
      //
      // Original code:
      // this.publishProjectionSnapshot();
      runInAction(() => {
        this.state.hasStarted = true;
        this.state.currentPlaybackTickNumber = response.initialDelta.tickNumber;
        this.state.runtimeStatus = {
          mode: "running",
          topologyId: presentationTopology.topologyId,
          documentHash: presentationTopology.documentHash,
          retainedFromTick: response.initialDelta.tickNumber,
          latestTickNumber: response.initialDelta.tickNumber,
          bufferSize: 1,
          maxBufferSize: 1,
          dynamicTickRate: presentationTopology.standardTickRate,
          error: null,
        };
      });
      return {
        status: "started",
        topologyId: presentationTopology.topologyId,
        diagnostics: presentationTopology.diagnostics,
      };
    } catch (error) {
      return this.failStart(error instanceof Error ? error.message : String(error));
    }
  };

  private async initializeFactorioDenseTopology(options: {
    readonly document: WorldDocument;
    readonly baseId: string;
    readonly topology: CompiledSimulationTopology;
    readonly presentationIdentity?: FactorioDensePresentationIdentity;
    readonly operatingStatusDeviceIds?: readonly string[];
    readonly migration?: SimulationTopologyMigration;
  }): Promise<{
    readonly identity: { readonly sessionId: string; readonly topologyVersion: number };
    readonly response: Awaited<ReturnType<FactorioDenseEngineBridge["initialize"]>>;
  }> {
    this.topologyVersion += 1;
    const identity = {
      sessionId: `factorio-dense-session-${nextFactorioDenseSessionId}`,
      topologyVersion: this.topologyVersion,
    } as const;
    nextFactorioDenseSessionId += 1;
    const warehouseCapacity = resolveWarehouseCapacity(this.workspace, options.baseId);
    const response = await this.bridge.initialize({
      identity,
      topology: options.topology,
      warehouseCapacity,
      perfEnabled: this.options.getPerfEnabled?.() ?? false,
      debugDataEnabled: this.options.getDebugDataEnabled?.() ?? false,
      powerMode: options.document.documentSettings.powerMode ?? "infinite",
      powerConsumptionOverride: normalizePowerConsumptionOverride(
        options.document.documentSettings.powerConsumptionOverride,
      ),
      ...(options.presentationIdentity === undefined
        ? {}
        : { presentationDeviceIds: options.presentationIdentity.executionDeviceIds }),
      ...(options.operatingStatusDeviceIds === undefined
        ? {}
        : { operatingStatusDeviceIds: options.operatingStatusDeviceIds }),
      ...(options.migration === undefined ? {} : { migration: options.migration }),
    });
    this.assertNotDisposed();
    this.warehouseCapacity = warehouseCapacity;
    return { identity, response };
  }

  public readonly syncToTick: SimulationInternalAction["syncToTick"] = async (tickNumber) => {
    this.assertNotDisposed();
    const activeTopologyRefresh = this.topologyRefreshQueue;
    if (activeTopologyRefresh !== null) await activeTopologyRefresh;
    const projection = this.projection;
    if (projection === null) {
      return createNotFoundTickStatus(tickNumber);
    }

    try {
      const response = await this.bridge.advanceToTick(tickNumber, Number.MAX_SAFE_INTEGER);
      if (this.projection !== projection) return createNotFoundTickStatus(tickNumber);
      this.lastAdvanceExecutionMs = response.type === "frame-delta" ? response.executionMs : 0;
      if (response.type === "presentation-checkpoint") {
        projection.replaceCheckpoint(response.delta);
      } else {
        projection.apply(response.delta);
      }
      this.primaryTickNumber = response.delta.tickNumber;
      this.runtimeRetainedStateCount = response.runtimeRetainedStateCount;
      this.regionalTimelinePreview = null;
      this.timelinePresentationActive = false;
      // AI-REMOVED 2026-09-12:
      // Reason: 性能与电池读数不再由 SimulationState 发布，推进结果直接留在 Host 投影和诊断采样器中。
      // Trigger: 用户要求统一通过 SimulationQuery 每秒查询仿真性能诊断。
      // Evidence: frame-delta 已更新 projection、primaryTickNumber 与 runtimeRetainedStateCount。
      // Replacement: FactorioDenseSimulationController.getPerformanceDiagnostics 与 FactorioDenseProjectionStore。
      // Risk: Low。
      // Human Review: Required
      //
      // Original code:
      // this.publishProjectionSnapshot();
      runInAction(() => {
        this.state.currentPlaybackTickNumber = tickNumber;
        this.state.runtimeStatus = {
          ...this.state.runtimeStatus,
          retainedFromTick: 0,
          latestTickNumber: Math.max(
            response.delta.tickNumber,
            this.timelineBufferedThroughTick,
          ),
          bufferSize: this.runtimeRetainedStateCount,
        };
      });
      return {
        status: "ready",
        retainedFromTick: 0,
        latestTickNumber: Math.max(
          response.delta.tickNumber,
          this.timelineBufferedThroughTick,
        ),
        bufferSize: this.runtimeRetainedStateCount,
      };
    } catch (error) {
      runInAction(() => {
        this.state.runtimeStatus = {
          ...this.state.runtimeStatus,
          mode: "error",
          error: error instanceof Error ? error.message : String(error),
        };
      });
      throw error;
    }
  };

  public readonly setDebugEnabled: SimulationInternalAction["setDebugEnabled"] = () => {};
  public readonly setDebugDataEnabled: SimulationInternalAction["setDebugDataEnabled"] = () => {};

  public readonly reset: SimulationInternalAction["reset"] = action(() => {
    this.timelineEnableInFlight = null;
    if (this.state.timeline.readiness === "preparing") {
      this.state.timeline = createInitialSimulationTimelineState();
    }
    if (this.projection !== null) {
      this.sendCommands([{ type: "reset" }]);
    }
    this.projection = null;
    this.presentationIdentity = null;
    this.executionTopology = null;
    this.denseSessionIdentity = null;
    this.playbackRemainderTicks = 0;
    this.playbackTargetTickNumber = 0;
    this.playbackAdvanceInFlight = null;
    this.playbackTickRateWindow.reset();
    this.pendingPlaybackPerformanceElapsedMs = 0;
    this.pendingPlaybackPerformanceTicks = 0;
    this.runtimeRetainedStateCount = 0;
    this.primaryTickNumber = 0;
    this.timelineBufferedThroughTick = 0;
    this.compiledDocument = null;
    this.sourceDocumentSignature = null;
    this.regionalTimelinePreview = null;
    this.timelinePresentationActive = false;
    this.activeTopologySource = null;
    this.pendingStandardTickRate = null;
    this.lastStandardRateSwitchAtMs = Number.NEGATIVE_INFINITY;
    this.rateRecoveryWindows = 0;
    this.resetFactorioDenseRateSample();
    this.operatingStatusTopology = null;
    this.topologyStore.setSnapshot(null);
    this.state.runningState = "stop";
    this.state.hasStarted = false;
    if (this.disposed) {
      this.state.timeline = createInitialSimulationTimelineState();
      this.state.regionalTotalPowerDemand = null;
    }

    this.state.currentPlaybackTickNumber = 0;
    this.state.runtimeStatus = createInitialSimulationRuntimeStatus();
    // AI-REMOVED 2026-09-12:
    // Reason: SimulationState 不再承载性能诊断或电池投影，reset 只重置领域运行态。
    // Trigger: 用户确认移除 SimulationState.statistics，并改由统一 Query 读取。
    // Evidence: 性能采样器已在上方重置；电池值由 document runtime read model 查询投影。
    // Replacement: FactorioDenseSimulationController.getPerformanceDiagnostics 与 SimulationQuery.getDocumentRuntimeStatus。
    // Risk: Low。
    // Human Review: Required
    //
    // Original code:
    // this.state.statistics = {
    //   tickPerSecond: 0,
    //   targetTickPerSecond: 0,
    //   baseBatteryJoules: 0,
    //   baseBatteryCapacity: 0,
    // };
  });

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.reset();
    this.bridge.dispose();
  }

  private async startRegionalSimulation(): Promise<SimulationStartResult> {
    this.regionalRebuildActive = true;
    try {
      return await this.refreshRegionalTopology();
    } finally {
      this.regionalRebuildActive = false;
    }
  }

  private async refreshRegionalTopology(): Promise<SimulationStartResult> {
    const activePlaybackAdvance = this.playbackAdvanceInFlight;
    if (activePlaybackAdvance !== null) {
      await activePlaybackAdvance;
    }
    this.assertNotDisposed();
    const editor = this.workspace.editor;
    const sourceDocument = editor?.document.getSnapshot();
    if (editor === null || editor === undefined || sourceDocument === undefined) {
      return this.failRegionalStart(
        "Regional simulation requires an editor document provider.",
        { code: "editor-document-unavailable" },
      );
    }
    const currentBase = this.workspace.registry.baseDefinitions.find(
      (definition) => definition.id === sourceDocument.baseId,
    );
    if (currentBase === undefined) {
      return this.failRegionalStart(
        `Unknown current base "${sourceDocument.baseId}".`,
        {
          code: "unknown-current-base",
          currentBaseId: sourceDocument.baseId,
        },
      );
    }
    const cached = this.trySwitchRegionalPresentation(sourceDocument);
    if (cached !== null) return cached;
    const regionBases = this.workspace.registry.baseDefinitions.filter(
      (definition) => isRegionalMember(definition, currentBase),
    );
    // AI-REMOVED 2026-09-25:
    // Reason: Dense 合图和投影均支持一份基地文档，数量下限来自已退役的多 Worker 区域屏障。
    // Trigger: 单基地草稿箱在已开启区域模式时仍需启动仿真。
    // Evidence: createFactorioDenseRegionalDocument 仅拒绝空集合，且单基地合图已有测试覆盖。
    // Replacement: createFactorioDenseRegionalDocument 的非空文档校验；下方仍保留五基地上限。
    // Risk: 单基地区域合图需验证启动、投影和仓库行为。
    // Human Review: Required
    // Original code:
    // if (regionBases.length < 2) {
    //   return this.failRegionalStart(
    //     `区域 ${currentBase.tag} 至少需要两个基地才能启动多基地仿真。`,
    //     {
    //       code: "insufficient-regional-bases",
    //       currentBaseId: sourceDocument.baseId,
    //       regionBaseCount: regionBases.length,
    //       regionTag: currentBase.tag,
    //     },
    //   );
    // }
    // AI-CORRECTION 2026-11-25: 武陵新增旧水坝建设点后共有 6 个基地，用户授权将区域基地上限从 5 放宽到 6。
    // 原注释中的「五基地上限」指该数值；上限仍为硬准入校验，超出即拒绝区域启动。
    if (regionBases.length > 6) {
      return this.failRegionalStart(
        `区域 ${currentBase.tag} 包含 ${regionBases.length} 个基地，超过 6 个上限。`,
        {
          code: "regional-base-limit-exceeded",
          currentBaseId: sourceDocument.baseId,
          regionBaseCount: regionBases.length,
          regionTag: currentBase.tag,
        },
      );
    }

    // AI-REMOVED 2026-12-10:
    // Reason: 基地切换改为对已提交区域增量的同步投影。
    // Trigger: 同地区切换后首帧仍查询旧基地物品。
    // Evidence: 区域初始化已有各基地展示拓扑，推进帧使用稳定执行身份。
    // Replacement: refreshFromCurrentDocument / trySwitchRegionalPresentation。
    // Risk: Low
    // Human Review: Required
    // Original code:
    // const switchedPresentation = await this.trySwitchRegionalPresentation({
    //   sourceDocument,
    //   currentBaseId: currentBase.id,
    //   regionTag: currentBase.tag,
    // });
    // if (switchedPresentation !== null) return switchedPresentation;
    const regionalBaseIds = regionBases.map((definition) => definition.id);
    let startStage = "read-base-documents";
    logger.info("Dense regional simulation start requested.", {
      currentBaseId: sourceDocument.baseId,
      regionTag: currentBase.tag,
      regionalBaseIds,
    });
    try {
      const latestDocuments = await editor.queries.readLatestBaseDocuments(
        regionalBaseIds,
      );
      const admissions = regionBases.map((definition, index) =>
        prepareFactorioDenseSimulationDocument({
          document: definition.id === sourceDocument.baseId
            ? sourceDocument
            : (latestDocuments[index] ?? sourceDocument),
          workspace: this.workspace,
          useCurrentEditorPlacementState: definition.id === sourceDocument.baseId,
        })
      );
      const regionalResources = this.resolveRegionalResources(currentBase.tag);
      const standardTickRate = this.topologyStore.getSnapshot()?.standardTickRate
        ?? this.options.initialFactorioDenseTickRate
        ?? FACTORIO_DENSE_STANDARD_TICK_RATE_PER_SECOND;
      startStage = "compile-topologies";
      const topologies = admissions.map((admission, regionBaseOrderIndex) => ({
        baseId: admission.document.baseId,
        regionBaseOrderIndex,
        topology: appendUnknownEntityAdmissionDiagnostics(
          compileSimulationTopology({
            document: admission.document,
            registry: this.workspace.registry,
            poweredEntityIds: computePoweredEntityIds(
              admission.document,
              this.workspace.registry,
            ),
            simulationMode: SIMULATION_MODE.regionalMultiBase,
            activeActivityIds: this.options.getActiveActivityIds?.() ?? [],
            ...(regionalResources === undefined ? {} : { regionalResources }),
            standardTickRate,
          }),
          admission.excludedIssues,
        ),
      }));
      const compileFailure = topologies.flatMap((input) =>
        input.topology.diagnostics.map((diagnostic) => ({
          baseId: input.baseId,
          diagnostic,
        })))
        .find(({ diagnostic }) => diagnostic.severity === "error");
      if (compileFailure !== undefined) {
        return this.failRegionalStart(
          compileFailure.diagnostic.message,
          {
            code: "topology-compile-failed",
            currentBaseId: sourceDocument.baseId,
            failedBaseId: compileFailure.baseId,
            diagnostic: compileFailure.diagnostic,
          },
        );
      }
      const currentTopology = topologies.find(
        (input) => input.baseId === sourceDocument.baseId,
      )?.topology;
      if (currentTopology === undefined) {
        return this.failRegionalStart(
          `Dense regional current base "${sourceDocument.baseId}" is missing.`,
          {
            code: "regional-current-base-missing",
            currentBaseId: sourceDocument.baseId,
          },
        );
      }

      // AI-REMOVED 2026-09-17:
      // Reason: 多基地不再创建一组 Worker，也不再由主线程执行 Epoch 仓库仲裁。
      // Trigger: 用户要求所有基地合成一张大图并直接共享同一个仓库。
      // Evidence: 下方 regionalDocument/regionalTopology 只初始化一次 this.bridge；仓库由唯一隐藏仓库槽承载。
      // Replacement: createFactorioDenseRegionalDocument + initializeFactorioDenseTopology。
      // Risk: Medium；仓库写入从下一 Epoch 可见改为同一 kernel 内按正常 tick 阶段可见。
      // Human Review: Required
      //
      // Original code:
      // startStage = "validate-warehouse-admission";
      // const admission = buildRegionalWarehouseOutletTable({
      //   registry: this.workspace.registry,
      //   topologies,
      // });
      // if (!admission.ok || admission.table === null) {
      //   return this.failRegionalStart(
      //     admission.diagnostics.map((diagnostic) => diagnostic.message).join("\n"),
      //     {
      //       code: "regional-warehouse-admission-failed",
      //       currentBaseId: sourceDocument.baseId,
      //       diagnostics: admission.diagnostics,
      //     },
      //   );
      // }
      // this.topologyVersion += 1;
      // startStage = "initialize-workers";
      // const created = await FactorioDenseRegionalSimulationSession.create({
      //   sessionId: `dense-regional-${nextFactorioDenseSessionId}`,
      //   currentBaseId: sourceDocument.baseId,
      //   table: admission.table,
      //   bases: topologies.map((input) => {
      //     const document = admissions.find(
      //       (candidate) => candidate.document.baseId === input.baseId,
      //     )!.document;
      //     return {
      //       baseId: input.baseId,
      //       topology: input.topology,
      //       powerMode: document.documentSettings.powerMode ?? "infinite",
      //       powerConsumptionOverride: normalizePowerConsumptionOverride(
      //         document.documentSettings.powerConsumptionOverride,
      //       ),
      //     };
      //   }),
      //   registry: this.workspace.registry,
      //   workerMode: this.options.workerMode ?? "auto",
      // });
      // nextFactorioDenseSessionId += 1;
      // this.regionalSession = created.session;
      // this.projection = created.currentBasePresentationProjection;
      // this.primaryTickNumber = 0;
      // this.playbackTargetTickNumber = 0;
      // this.regionalWarehouseStats = createInitialRegionalWarehouseStats(
      //   currentTopology?.regionalResourceSupply,
      // );
      // startStage = "commit-first-epoch";
      // await this.fillOneRegionalEpoch();
      startStage = "compose-regional-document";
      const regionalDocument = createFactorioDenseRegionalDocument({
        documents: admissions.map((admission) => admission.document),
        registry: this.workspace.registry,
        // AI-REMOVED 2026-09-25:
        // Reason: Dense 合图直接解析已准备的区域文档。
        // Trigger: REQ-038 出口文档权威。
        // Evidence: createFactorioDenseRegionalDocument 不再接收外部关系表。
        // Replacement: dense-regional-document.ts。
        // Risk: 旧资产需先迁移。
        // Human Review: Required
        // Original code:
        // darkPipeLinks: this.options.getRegionalDarkPipeLinks?.(currentBase.tag) ?? [],
      });
      startStage = "compile-regional-topology";
      const regionalTopology = compileSimulationTopology({
        document: regionalDocument,
        registry: this.workspace.registry,
        poweredEntityIds: computePoweredEntityIds(regionalDocument, this.workspace.registry),
        simulationMode: SIMULATION_MODE.regionalMultiBase,
        activeActivityIds: this.options.getActiveActivityIds?.() ?? [],
        ...(regionalResources === undefined ? {} : { regionalResources }),
        standardTickRate,
      });
      const regionalCompileError = regionalTopology.diagnostics.find(
        (diagnostic) => diagnostic.severity === "error",
      );
      if (regionalCompileError !== undefined) {
        return this.failRegionalStart(
          regionalCompileError.message,
          {
            code: "regional-composite-topology-compile-failed",
            currentBaseId: sourceDocument.baseId,
            diagnostic: regionalCompileError,
          },
        );
      }

      const previousSource = this.activeTopologySource;
      const previousExecutionTopology = this.executionTopology;
      const migration = previousSource === null
        || previousExecutionTopology === null
        || previousSource.regionTag !== currentBase.tag
        ? null
        : createSimulationTopologyMigration({
            previousDocument: previousSource.executionDocument,
            nextDocument: regionalDocument,
            previousTopology: previousExecutionTopology,
            nextTopology: regionalTopology,
            baseTickNumber: this.primaryTickNumber,
          });

      // AI-REMOVED 2026-12-10:
      // Reason: 基地切换改为对已提交区域增量的同步投影。
      // Trigger: 同地区切换后首帧仍查询旧基地物品。
      // Evidence: 区域初始化已有各基地展示拓扑，推进帧使用稳定执行身份。
      // Replacement: 下方 presentations 复用各基地已编译拓扑。
      // Risk: Low
      // Human Review: Required
      // Original code:
      // const presentationIdentity = createFactorioDensePresentationIdentity({
      //   baseId: sourceDocument.baseId,
      //   presentationTopology: currentTopology,
      //   executionTopology: regionalTopology,
      // });
      //
      // const regionalStatusSourceByDeviceId = resolveDarkPipeStatusSourceByDeviceId(
      //   regionalTopology,
      // );
      // const currentDeviceIds = new Set(presentationIdentity.executionDeviceIds);
      // const operatingStatusDeviceIds = [...new Set(
      //   presentationIdentity.executionDeviceIds.flatMap((deviceId) => {
      //     const sourceDeviceId = regionalStatusSourceByDeviceId.get(deviceId);
      //     return sourceDeviceId === undefined || currentDeviceIds.has(sourceDeviceId)
      //       ? []
      //       : [sourceDeviceId];
      //   }),
      // )];
      const presentations = new Map(topologies.map(({ baseId, topology }, index) => {
        const identity = createFactorioDensePresentationIdentity({
          baseId, presentationTopology: topology, executionTopology: regionalTopology,
        });
        return [baseId, {
          signature: createFactorioDenseSimulationSourceSignature(admissions[index]!.document),
          identity,
        }] as const;
      }));
      const currentPresentation = presentations.get(sourceDocument.baseId)!;
      const presentationIdentity = currentPresentation.identity;
      // AI-REMOVED 2026-12-10:
      // Reason: 区域增量已覆盖所有跨基地暗管状态源。
      // Trigger: 同地区基地切换需要同步展示已提交区域帧。
      // Evidence: 区域帧含所有设备，presentationIdentity 已有稳定的本地到执行 ID 映射。
      // Replacement: 区域 FrameEmitter。
      // Risk: Low
      // Human Review: Required
      // Original code:
      // const operatingStatusDeviceIds = resolveFactorioDenseOperatingStatusDeviceIds(regionalTopology, presentationIdentity);
      startStage = "initialize-worker";
      const initialized = await this.initializeFactorioDenseTopology({
        document: regionalDocument,
        baseId: sourceDocument.baseId,
        topology: regionalTopology,
        ...(migration === null ? {} : { migration }),
      });
      const projection = new FactorioDenseProjectionStore(
        initialized.response.layout.dictionary,
        initialized.identity,
        presentationIdentity,
        [],
        true,
      );
      for (const entry of presentations.values()) projection.prepareRegionalPresentation(entry.identity);
      projection.apply(initialized.response.initialDelta);
      await this.bridge.sendCommands([{ type: "start" }]);
      this.projection = projection;
      this.primaryTickNumber = initialized.response.initialDelta.tickNumber;
      this.timelineBufferedThroughTick = initialized.response.initialDelta.tickNumber;
      this.runtimeRetainedStateCount = initialized.response.runtimeRetainedStateCount;
      this.playbackTargetTickNumber = migration === null
        ? initialized.response.initialDelta.tickNumber
        : Math.max(
            this.playbackTargetTickNumber,
            initialized.response.initialDelta.tickNumber,
          );
      this.regionalTimelinePreview = null;
      this.timelinePresentationActive = false;
      this.compiledDocument = null;
      this.sourceDocumentSignature = currentPresentation.signature;
      this.executionTopology = regionalTopology;
      this.presentationIdentity = presentationIdentity;
      this.denseSessionIdentity = initialized.identity;
      this.operatingStatusTopology = regionalTopology;
      this.topologyStore.setSnapshot(currentTopology);
      const currentAdmission = admissions.find(
        (admission) => admission.document.baseId === sourceDocument.baseId,
      );
      this.activeTopologySource = {
        initializationDocument: cloneWorldDocument(regionalDocument),
        executionDocument: cloneWorldDocument(regionalDocument),
        executionExcludedIssues: [],
        presentationDocument: cloneWorldDocument(
          currentAdmission?.document ?? sourceDocument,
        ),
        presentationExcludedIssues: [...(currentAdmission?.excludedIssues ?? [])],
        ...(regionalResources === undefined ? {} : { regionalResources: [...regionalResources] }),
        operatingStatusDeviceIds: [],
        presentationIdentity,
        executionDictionary: initialized.response.layout.dictionary,
        regionTag: currentBase.tag,
        presentations,
        regionalDocuments: admissions.map((admission) =>
          cloneWorldDocument(admission.document)
        ),
      };
      this.state.regionalTotalPowerDemand = null;
      // AI-REMOVED 2026-09-12:
      // Reason: regional 初始化不再向 SimulationState 发布性能与电池读数。
      // Trigger: 用户要求统一通过 SimulationQuery 每秒查询仿真性能诊断。
      // Evidence: regionalSession 与 projection 已保存查询所需的运行态。
      // Replacement: FactorioDenseSimulationController.getPerformanceDiagnostics 与 FactorioDenseProjectionStore。
      // Risk: Low。
      // Human Review: Required
      //
      // Original code:
      // this.publishProjectionSnapshot();
      runInAction(() => {
        this.state.hasStarted = true;
        this.state.runningState = "start";
        this.state.currentPlaybackTickNumber = initialized.response.initialDelta.tickNumber;
        this.state.runtimeStatus = {
          mode: "running",
          topologyId: currentTopology.topologyId,
          documentHash: currentTopology.documentHash,
          retainedFromTick: initialized.response.initialDelta.tickNumber,
          latestTickNumber: initialized.response.initialDelta.tickNumber,
          bufferSize: 1,
          maxBufferSize: 1,
          dynamicTickRate: currentTopology.standardTickRate,
          error: null,
        };
      });
      logger.info("Dense regional simulation started.", {
        currentBaseId: sourceDocument.baseId,
        regionTag: currentBase.tag,
        regionalBaseIds,
        executionTopologyId: regionalTopology.topologyId,
      });
      return {
        status: "started",
        topologyId: currentTopology.topologyId,
        diagnostics: currentTopology.diagnostics,
      };
    } catch (error) {
      return this.failRegionalStart(
        error instanceof Error ? error.message : String(error),
        {
          code: "regional-start-exception",
          currentBaseId: sourceDocument.baseId,
          regionTag: currentBase.tag,
          regionalBaseIds,
          stage: startStage,
        },
      );
    }
  }

  // AI-REMOVED 2026-12-10:
  // Reason: 基地切换改为对已提交区域增量的同步投影。
  // Trigger: 同地区切换后首帧仍查询旧基地物品。
  // Evidence: 区域初始化已有各基地展示拓扑，推进帧使用稳定执行身份。
  // Replacement: trySwitchRegionalPresentation 中同步替换展示映射。
  // Risk: Low
  // Human Review: Required
  // Original code:
  // private async trySwitchRegionalPresentation(options: {
  //   readonly sourceDocument: WorldDocument;
  //   readonly currentBaseId: string;
  //   readonly regionTag: string;
  // }): Promise<SimulationStartResult | null> {
  //   const source = this.activeTopologySource;
  //   const executionTopology = this.executionTopology;
  //   const sessionIdentity = this.denseSessionIdentity;
  //   if (
  //     source?.regionTag !== options.regionTag
  //     || source.regionalDocuments === null
  //     || executionTopology === null
  //     || sessionIdentity === null
  //   ) {
  //     return null;
  //   }
  //   const cachedDocument = source.regionalDocuments.find(
  //     (document) => document.baseId === options.currentBaseId,
  //   );
  //   if (cachedDocument === undefined) return null;
  //
  //   const admission = prepareFactorioDenseSimulationDocument({
  //     document: options.sourceDocument,
  //     workspace: this.workspace,
  //     useCurrentEditorPlacementState: true,
  //   });
  //   if (
  //     createSimulationDocumentHash(admission.document)
  //     !== createSimulationDocumentHash(cachedDocument)
  //   ) {
  //     return null;
  //   }
  //
  //   const presentationTopology = appendUnknownEntityAdmissionDiagnostics(
  //     compileSimulationTopology({
  //       document: admission.document,
  //       registry: this.workspace.registry,
  //       poweredEntityIds: computePoweredEntityIds(
  //         admission.document,
  //         this.workspace.registry,
  //       ),
  //       simulationMode: SIMULATION_MODE.regionalMultiBase,
  //       activeActivityIds: this.options.getActiveActivityIds?.() ?? [],
  //       ...(source.regionalResources === undefined
  //         ? {}
  //         : { regionalResources: source.regionalResources }),
  //       standardTickRate: executionTopology.standardTickRate,
  //     }),
  //     admission.excludedIssues,
  //   );
  //   const compileError = presentationTopology.diagnostics.find(
  //     (diagnostic) => diagnostic.severity === "error",
  //   );
  //   if (compileError !== undefined) {
  //     return this.failRefresh(compileError.message, presentationTopology.diagnostics);
  //   }
  //
  //   const presentationIdentity = createFactorioDensePresentationIdentity({
  //     baseId: options.currentBaseId,
  //     presentationTopology,
  //     executionTopology,
  //   });
  //   const operatingStatusDeviceIds = resolveFactorioDenseOperatingStatusDeviceIds(
  //     executionTopology,
  //     presentationIdentity,
  //   );
  //   const response = await this.bridge.switchPresentation({
  //     tickNumber: this.primaryTickNumber,
  //     presentationDeviceIds: presentationIdentity.executionDeviceIds,
  //     operatingStatusDeviceIds,
  //   });
  //   const projection = new FactorioDenseProjectionStore(
  //     source.executionDictionary,
  //     sessionIdentity,
  //     presentationIdentity,
  //     operatingStatusDeviceIds,
  //   );
  //   projection.apply(response.delta);
  //
  //   this.projection = projection;
  //   this.presentationIdentity = presentationIdentity;
  //   this.operatingStatusTopology = createFactorioDenseOperatingStatusTopology(
  //     executionTopology,
  //     presentationIdentity,
  //   );
  //   this.runtimeRetainedStateCount = response.runtimeRetainedStateCount;
  //   this.timelinePresentationActive = false;
  //   this.sourceDocumentSignature = createFactorioDenseSimulationSourceSignature(
  //     options.sourceDocument,
  //   );
  //   this.topologyStore.setSnapshot(presentationTopology);
  //   this.activeTopologySource = {
  //     ...source,
  //     presentationDocument: cloneWorldDocument(admission.document),
  //     presentationExcludedIssues: [...admission.excludedIssues],
  //     operatingStatusDeviceIds: [...operatingStatusDeviceIds],
  //     presentationIdentity,
  //   };
  //   runInAction(() => {
  //     this.state.currentPlaybackTickNumber = this.primaryTickNumber;
  //     this.state.runtimeStatus = {
  //       ...this.state.runtimeStatus,
  //       topologyId: presentationTopology.topologyId,
  //       documentHash: presentationTopology.documentHash,
  //       retainedFromTick: 0,
  //       latestTickNumber: Math.max(
  //         this.primaryTickNumber,
  //         this.timelineBufferedThroughTick,
  //       ),
  //       bufferSize: response.runtimeRetainedStateCount,
  //       dynamicTickRate: presentationTopology.standardTickRate,
  //       error: null,
  //     };
  //   });
  //   logger.info("Dense regional presentation switched without rebuilding the runtime.", {
  //     currentBaseId: options.currentBaseId,
  //     regionTag: options.regionTag,
  //     executionTopologyId: executionTopology.topologyId,
  //     tickNumber: response.delta.tickNumber,
  //   });
  //   return {
  //     status: "started",
  //     topologyId: presentationTopology.topologyId,
  //     diagnostics: presentationTopology.diagnostics,
  //   };
  // }
  private trySwitchRegionalPresentation(document: WorldDocument): SimulationStartResult | null {
    const source = this.activeTopologySource;
    const target = source?.presentations?.get(document.baseId);
    const projection = this.projection;
    if (source === null || target === undefined || projection === null || this.denseSessionIdentity === null) return null;
    const admission = prepareFactorioDenseSimulationDocument({
      document, workspace: this.workspace, useCurrentEditorPlacementState: true,
    });
    const signature = createFactorioDenseSimulationSourceSignature(admission.document);
    if (signature !== target.signature) return null;
    if (target.identity === this.presentationIdentity && this.sourceDocumentSignature === signature) {
      const topology = this.currentTopology!;
      return { status: "started", topologyId: topology.topologyId, diagnostics: topology.diagnostics };
    }

    const standardTickRate = this.requireCurrentStandardTickRate();
    const topology = target.identity.topology.standardTickRate === standardTickRate
      ? target.identity.topology : { ...target.identity.topology, standardTickRate };
    this.regionalPresentationRevision += 1;
    this.timelinePresentationActive = false;
    this.regionalTimelinePreview = null;
    projection.switchRegionalPresentation(target.identity);
    this.presentationIdentity = target.identity;
    this.sourceDocumentSignature = signature;
    this.activeTopologySource = {
      ...source,
      presentationIdentity: target.identity,
      presentationDocument: admission.document,
      presentationExcludedIssues: admission.excludedIssues,
    };
    runInAction(() => {
      this.state.currentPlaybackTickNumber = this.primaryTickNumber;
      this.state.timeline.isSeeking = false;
      this.state.runtimeStatus = {
        ...this.state.runtimeStatus,
        topologyId: topology.topologyId,
        documentHash: topology.documentHash,
      };
      this.topologyStore.setSnapshot(topology);
    });
    return { status: "started", topologyId: topology.topologyId, diagnostics: topology.diagnostics };
  }

  private failRegionalStart(
    message: string,
    context: Readonly<Record<string, unknown>>,
  ): SimulationStartResult {
    logger.error("Dense regional simulation start rejected.", {
      ...context,
      error: message,
    });
    runInAction(() => {
      this.state.runningState = "stop";
    });
    return this.failStart(message);
  }

  /*
   * AI-REMOVED 2026-09-17:
   * Reason: Dense Host 不再调度区域 Epoch 或聚合多个 Worker 的仓库结果。
   * Trigger: 用户要求 Dense 多基地改为单 Worker 合图和单共享仓库。
   * Evidence: startRegionalSimulation 只创建一个复合 topology 并初始化一个 bridge。
   * Replacement: FactorioDenseSimulationController.syncToTick
   * Risk: Low；Legacy 的区域 Epoch 实现在 src/simulation/legacy 中保留。
   * Human Review: Required
   *
   * Original code:
  private async fillOneRegionalEpoch(): Promise<void> {
    const session = this.regionalSession;
    if (session === null) return;
    if (this.regionalEpochInFlight !== null) {
      await this.regionalEpochInFlight;
      return;
    }
    const fill = session.runNextEpoch().then((committed) => {
      if (this.regionalSession !== session) return;
      for (const delta of committed.playbackDeltas) {
        this.regionalPlaybackDeltas.set(delta.tickNumber, delta);
      }
      this.regionalWarehouseStatsByTick.set(
        committed.gateTickNumber,
        committed.warehouseStats,
      );
      runInAction(() => {
        this.state.regionalTotalPowerDemand = committed.totalPowerDemand;
        this.state.runtimeStatus = {
          ...this.state.runtimeStatus,
          latestTickNumber: this.latestRegionalBufferedTick(),
          bufferSize: this.regionalPlaybackDeltas.size + 1,
        };
      });
    });
    this.regionalEpochInFlight = fill.finally(() => {
      if (this.regionalEpochInFlight === tracked) this.regionalEpochInFlight = null;
    });
    const tracked = this.regionalEpochInFlight;
    await tracked;
  }
   */

  private async drainPlaybackAdvances(): Promise<void> {
    while (this.state.runningState === "start") {
      // 拓扑刷新正在等待本轮播放结束；新批次必须让出，不能再反向等待刷新队列。
      if (this.topologyRefreshQueue !== null) return;
      const currentTickNumber = this.projection?.tickNumber ?? 0;
      let targetTickNumber = this.playbackTargetTickNumber;
      if (targetTickNumber <= currentTickNumber) return;
      const standardTickRate = this.requireCurrentStandardTickRate();
      // 有调速请求时停在下一个整秒，避免一次批量推进跨过所有合法切换点。
      if (this.pendingStandardTickRate !== null) {
        const nextWholeSecond = 1 + (Math.floor(Math.max(0, currentTickNumber - 1) / standardTickRate) + 1) * standardTickRate;
        targetTickNumber = Math.min(targetTickNumber, nextWholeSecond);
      }
      // AI-REMOVED 2026-10-04:
      // Reason: 主线程消息延迟不能计入 Worker 计算能力。
      // Trigger: 拖动与调速重编译导致频率震荡。
      // Evidence: 性能轨迹中的长任务均位于 Host 调速链。
      // Replacement: Worker 返回的 executionMs。
      // Risk: Low
      // Human Review: Required
      // Original code:
      // const advanceStartedAt = performance.now();
      await this.syncToTick(targetTickNumber);
      const advancedTicks = Math.max(
        0,
        this.primaryTickNumber - currentTickNumber,
      );
      this.pendingPlaybackPerformanceTicks += advancedTicks;
      this.observeFactorioDenseRateCapacity({
        standardTickRate,
        advancedTicks,
        wallTimeMs: this.lastAdvanceExecutionMs,
      });
      // 推进期间可能收到刷新请求；调速也复用该队列，须先结束本轮再由后续帧继续。
      if (this.topologyRefreshQueue !== null) return;
      await this.applyPendingFactorioDenseStandardTickRate();
    }
  }

  private observeFactorioDensePlaybackBackpressure(): void {
    const standardTickRate = this.projection?.standardTickRate;
    if (standardTickRate === null || standardTickRate === undefined) return;
    if (this.state.simulationSpeed < FACTORIO_DENSE_DYNAMIC_STANDARD_RATE_MINIMUM_SPEED) {
      this.requestFactorioDenseStandardTickRate(FACTORIO_DENSE_STANDARD_TICK_RATE_PER_SECOND);
      return;
    }
    if (standardTickRate !== FACTORIO_DENSE_STANDARD_TICK_RATE_PER_SECOND) return;
    const backlogTicks = Math.max(
      0,
      this.playbackTargetTickNumber - this.primaryTickNumber,
    );
    const backlogWallSeconds = backlogTicks
      / (standardTickRate * this.state.simulationSpeed);
    if (backlogWallSeconds >= FACTORIO_DENSE_BACKPRESSURE_WALL_SECONDS) {
      this.requestFactorioDenseStandardTickRate(FACTORIO_DENSE_LOW_STANDARD_TICK_RATE_PER_SECOND);
    }
  }

  private observeFactorioDenseRateCapacity(options: {
    readonly standardTickRate: number;
    readonly advancedTicks: number;
    readonly wallTimeMs: number;
  }): void {
    if (
      this.state.simulationSpeed < FACTORIO_DENSE_DYNAMIC_STANDARD_RATE_MINIMUM_SPEED
      || options.advancedTicks <= 0
      || options.wallTimeMs <= 0
    ) {
      return;
    }
    this.rateSampleWallTimeMs += options.wallTimeMs;
    this.rateSampleSimulationSeconds += options.advancedTicks / options.standardTickRate;
    if (this.rateSampleSimulationSeconds < FACTORIO_DENSE_RATE_SAMPLE_SIMULATION_SECONDS
      || performance.now() - this.rateSampleStartedAtMs < FACTORIO_DENSE_RATE_SAMPLE_WALL_MS) {
      return;
    }

    const simulationSecondsPerWallSecond = this.rateSampleSimulationSeconds
      / (this.rateSampleWallTimeMs / 1_000);
    const backlogTicks = Math.max(
      0,
      this.playbackTargetTickNumber - this.primaryTickNumber,
    );
    const backlogWallSeconds = backlogTicks
      / (options.standardTickRate * this.state.simulationSpeed);
    if (
      options.standardTickRate === FACTORIO_DENSE_STANDARD_TICK_RATE_PER_SECOND
      && simulationSecondsPerWallSecond
        < this.state.simulationSpeed * FACTORIO_DENSE_HIGH_RATE_CAPACITY_MARGIN
    ) {
      this.rateRecoveryWindows = 0;
      this.requestFactorioDenseStandardTickRate(FACTORIO_DENSE_LOW_STANDARD_TICK_RATE_PER_SECOND);
    } else if (
      options.standardTickRate === FACTORIO_DENSE_LOW_STANDARD_TICK_RATE_PER_SECOND
      && backlogWallSeconds < FACTORIO_DENSE_BACKPRESSURE_WALL_SECONDS / 2
      && simulationSecondsPerWallSecond
        >= this.state.simulationSpeed * FACTORIO_DENSE_LOW_RATE_RECOVERY_MARGIN
    ) {
      this.rateRecoveryWindows += 1;
      if (this.rateRecoveryWindows >= 2) this.requestFactorioDenseStandardTickRate(FACTORIO_DENSE_STANDARD_TICK_RATE_PER_SECOND);
    } else {
      this.rateRecoveryWindows = 0;
    }
    this.resetFactorioDenseRateSample();
  }

  private requestFactorioDenseStandardTickRate(standardTickRate: number): void {
    if (
      standardTickRate !== FACTORIO_DENSE_STANDARD_TICK_RATE_PER_SECOND
      && standardTickRate !== FACTORIO_DENSE_LOW_STANDARD_TICK_RATE_PER_SECOND
    ) {
      throw new Error(`Unsupported Dense standard tick rate ${standardTickRate}.`);
    }
    const currentStandardTickRate = this.projection?.standardTickRate;
    if (currentStandardTickRate === standardTickRate) {
      this.pendingStandardTickRate = null;
      return;
    }
    // 低于 x4 的显式倍率调整仍可立即请求恢复；自动调速按真实时间冷却。
    if (this.state.simulationSpeed >= FACTORIO_DENSE_DYNAMIC_STANDARD_RATE_MINIMUM_SPEED
      && performance.now() - this.lastStandardRateSwitchAtMs < FACTORIO_DENSE_RATE_SWITCH_HOLD_MS) return;
    this.pendingStandardTickRate = standardTickRate;
    if (this.playbackAdvanceInFlight === null) {
      void this.applyPendingFactorioDenseStandardTickRate().catch((error: unknown) => {
        this.publishRuntimeError(error);
      });
    }
  }

  private async applyPendingFactorioDenseStandardTickRate(): Promise<void> {
    const requestedStandardTickRate = this.pendingStandardTickRate;
    const currentStandardTickRate = this.projection?.standardTickRate;
    if (
      requestedStandardTickRate === null
      || currentStandardTickRate === null
      || currentStandardTickRate === undefined
    ) {
      return;
    }
    if (requestedStandardTickRate === currentStandardTickRate) {
      this.pendingStandardTickRate = null;
      return;
    }
    if (
      requestedStandardTickRate === FACTORIO_DENSE_LOW_STANDARD_TICK_RATE_PER_SECOND
      && this.state.simulationSpeed < FACTORIO_DENSE_DYNAMIC_STANDARD_RATE_MINIMUM_SPEED
    ) {
      this.pendingStandardTickRate = FACTORIO_DENSE_STANDARD_TICK_RATE_PER_SECOND;
      return;
    }
    if (
      !isSimulationWholeSecondTick(this.primaryTickNumber, currentStandardTickRate)
      || convertSimulationPhaseTickBetweenRatesExact(
        this.primaryTickNumber,
        currentStandardTickRate,
        requestedStandardTickRate,
      ) === null
    ) {
      return;
    }

    this.pendingStandardTickRate = null;
    await this.enqueueFactorioDenseRuntimeTransition(() =>
      this.switchFactorioDenseStandardTickRate(requestedStandardTickRate)
    );
  }

  // AI-REMOVED 2026-10-04:
  // Reason: 切换时间单位不改变设备与连接，不能重编译两份拓扑并重建 Worker 会话。
  // Trigger: 用户录制中 28 次调速长任务累计阻塞约 4.25 秒。
  // Evidence: Trace-20261004T205802 的 switchFactorioDenseStandardTickRate / compileSimulationTopology 调用链。
  // Replacement: 下方 switchFactorioDenseStandardTickRate 与 FactorioDenseWorkerRuntime.switchTickRate。
  // Risk: 旧频率检查点清空，以当前完整状态重建预测；真实库存、预占和进度原位保留。
  // Human Review: Required
  // Original code:
  //   private async switchFactorioDenseStandardTickRate(
  //     nextStandardTickRate: number,
  //   ): Promise<void> {
  //     const source = this.activeTopologySource;
  //     const previousExecutionTopology = this.operatingStatusTopology;
  //     const previousStandardTickRate = this.requireCurrentStandardTickRate();
  //     if (
  //       source === null
  //       || previousExecutionTopology === null
  //       || previousStandardTickRate === nextStandardTickRate
  //     ) {
  //       return;
  //     }
  //
  //     const compile = (document: WorldDocument) => compileSimulationTopology({
  //       document,
  //       registry: this.workspace.registry,
  //       poweredEntityIds: computePoweredEntityIds(document, this.workspace.registry),
  //       simulationMode: this.state.simulationMode,
  //       activeActivityIds: this.options.getActiveActivityIds?.() ?? [],
  //       standardTickRate: nextStandardTickRate,
  //       ...(source.regionalResources.length === 0
  //         ? {}
  //         : { regionalResources: source.regionalResources }),
  //     });
  //     const executionTopology = appendUnknownEntityAdmissionDiagnostics(
  //       compile(source.executionDocument),
  //       source.executionExcludedIssues,
  //     );
  //     const executionCompileError = executionTopology.diagnostics.find(
  //       (diagnostic) => diagnostic.severity === "error",
  //     );
  //     if (executionCompileError !== undefined) {
  //       throw new Error(executionCompileError.message);
  //     }
  //     const presentationTopology = source.presentationDocument === null
  //       ? null
  //       : appendUnknownEntityAdmissionDiagnostics(
  //           compile(source.presentationDocument),
  //           source.presentationExcludedIssues,
  //         );
  //     const presentationCompileError = presentationTopology?.diagnostics.find(
  //       (diagnostic) => diagnostic.severity === "error",
  //     );
  //     if (presentationCompileError !== undefined) {
  //       throw new Error(presentationCompileError.message);
  //     }
  //     if (presentationTopology === null || source.presentationDocument === null) {
  //       throw new Error("Dense standard tick rate transition requires a presentation topology.");
  //     }
  //     const presentationIdentity = createFactorioDensePresentationIdentity({
  //       baseId: source.presentationDocument.baseId,
  //       presentationTopology,
  //       executionTopology,
  //     });
  //     const operatingStatusDeviceIds = resolveFactorioDenseOperatingStatusDeviceIds(
  //       executionTopology,
  //       presentationIdentity,
  //     );
  //
  //     const migration = createSimulationTopologyMigration({
  //       previousDocument: source.executionDocument,
  //       nextDocument: source.executionDocument,
  //       previousTopology: previousExecutionTopology,
  //       nextTopology: executionTopology,
  //       baseTickNumber: this.primaryTickNumber,
  //     });
  //     if (migration === null) {
  //       throw new Error("Dense standard tick rate transition requires a migration source.");
  //     }
  //
  //     const initialized = await this.initializeFactorioDenseTopology({
  //       document: source.initializationDocument,
  //       topology: executionTopology,
  //       presentationIdentity,
  //       operatingStatusDeviceIds,
  //       migration,
  //     });
  //     // 初始化等待期间 RAF 仍会按旧频率累计墙钟目标；必须在提交新频率前读取最新值并一次换算。
  //     const previousPlaybackTarget = this.playbackTargetTickNumber;
  //     const previousPlaybackRemainder = this.playbackRemainderTicks;
  //     const projection = new FactorioDenseProjectionStore(
  //       initialized.response.layout.dictionary,
  //       initialized.identity,
  //       presentationIdentity,
  //       operatingStatusDeviceIds,
  //     );
  //     projection.apply(initialized.response.initialDelta);
  //
  //     const convertedPlaybackTarget = convertSimulationPhaseTickBetweenRates(
  //       previousPlaybackTarget,
  //       previousStandardTickRate,
  //       nextStandardTickRate,
  //     );
  //     const convertedWholeTarget = Math.floor(convertedPlaybackTarget);
  //     let convertedRemainder = previousPlaybackRemainder
  //       * nextStandardTickRate
  //       / previousStandardTickRate
  //       + convertedPlaybackTarget
  //       - convertedWholeTarget;
  //     let normalizedTarget = convertedWholeTarget;
  //     if (convertedRemainder >= 1) {
  //       const extraWholeTicks = Math.floor(convertedRemainder);
  //       normalizedTarget += extraWholeTicks;
  //       convertedRemainder -= extraWholeTicks;
  //     }
  //
  //     this.projection = projection;
  //     this.primaryTickNumber = initialized.response.initialDelta.tickNumber;
  //     this.timelineBufferedThroughTick = this.primaryTickNumber;
  //     this.runtimeRetainedStateCount = initialized.response.runtimeRetainedStateCount;
  //     this.playbackTargetTickNumber = Math.max(this.primaryTickNumber, normalizedTarget);
  //     this.playbackRemainderTicks = convertedRemainder;
  //     this.timelinePresentationActive = false;
  //     this.executionTopology = executionTopology;
  //     this.presentationIdentity = presentationIdentity;
  //     this.denseSessionIdentity = initialized.identity;
  //     this.operatingStatusTopology = createFactorioDenseOperatingStatusTopology(
  //       executionTopology,
  //       presentationIdentity,
  //     );
  //     const publishedTopology = presentationTopology;
  //     this.topologyStore.setSnapshot(publishedTopology);
  //     this.activeTopologySource = {
  //       ...source,
  //       operatingStatusDeviceIds: [...operatingStatusDeviceIds],
  //       presentationIdentity,
  //       executionDictionary: initialized.response.layout.dictionary,
  //     };
  //     this.resetFactorioDenseRateSample();
  //
  //     runInAction(() => {
  //       this.state.currentPlaybackTickNumber = this.primaryTickNumber;
  //       this.state.runtimeStatus = {
  //         mode: "running",
  //         topologyId: publishedTopology.topologyId,
  //         documentHash: publishedTopology.documentHash,
  //         retainedFromTick: this.primaryTickNumber,
  //         latestTickNumber: this.primaryTickNumber,
  //         bufferSize: this.runtimeRetainedStateCount,
  //         maxBufferSize: 1,
  //         dynamicTickRate: nextStandardTickRate,
  //         error: null,
  //       };
  //       if (this.state.timeline.enabled) {
  //         const timelineStepTicks = resolveFactorioDenseTimelineStepStandardTicks(
  //           nextStandardTickRate,
  //         );
  //         const cursorTickNumber = Math.max(
  //           0,
  //           Math.floor(
  //             (this.primaryTickNumber - FACTORIO_DENSE_TIMELINE_ORIGIN_STANDARD_TICK)
  //               / timelineStepTicks,
  //           ),
  //         );
  //         this.state.timeline = {
  //           ...this.state.timeline,
  //           readiness: "preparing",
  //           windowStartTickNumber: cursorTickNumber,
  //           cursorTickNumber,
  //           availableFromTickNumber: cursorTickNumber,
  //           availableToTickNumber: cursorTickNumber + FACTORIO_DENSE_TIMELINE_CAPACITY_TICKS,
  //           isSeeking: false,
  //         };
  //       }
  //     });
  //     if (this.state.timeline.enabled) {
  //       await this.ensureTimelineBuffer();
  //       runInAction(() => {
  //         this.state.timeline.readiness = "ready";
  //       });
  //     }
  //   }

  private async switchFactorioDenseStandardTickRate(nextStandardTickRate: number): Promise<void> {
    const projection = this.projection;
    const executionTopology = this.executionTopology;
    const presentationTopology = this.topologyStore.getSnapshot();
    const previousStandardTickRate = this.requireCurrentStandardTickRate();
    if (projection === null || executionTopology === null || presentationTopology === null
      || previousStandardTickRate === nextStandardTickRate) return;

    const switched = await this.bridge.switchTickRate(this.primaryTickNumber, nextStandardTickRate);
    // stop/reset 可以在 RPC 等待期间清理会话；迟到响应不得重新发布旧状态。
    if (this.projection !== projection || this.executionTopology !== executionTopology) return;
    const previousPlaybackTarget = this.playbackTargetTickNumber;
    const previousPlaybackRemainder = this.playbackRemainderTicks;
    projection.replaceCheckpoint(switched.delta);
    const convertedPlaybackTarget = convertSimulationPhaseTickBetweenRates(
      previousPlaybackTarget, previousStandardTickRate, nextStandardTickRate,
    );
    const convertedWholeTarget = Math.floor(convertedPlaybackTarget);
    const convertedRemainder = previousPlaybackRemainder * nextStandardTickRate / previousStandardTickRate
      + convertedPlaybackTarget - convertedWholeTarget;
    const extraWholeTicks = Math.floor(convertedRemainder);
    this.primaryTickNumber = switched.delta.tickNumber;
    this.timelineBufferedThroughTick = this.primaryTickNumber;
    this.runtimeRetainedStateCount = switched.runtimeRetainedStateCount;
    this.playbackTargetTickNumber = Math.max(this.primaryTickNumber, convertedWholeTarget + extraWholeTicks);
    this.playbackRemainderTicks = convertedRemainder - extraWholeTicks;
    this.regionalTimelinePreview = null;
    this.timelinePresentationActive = false;
    this.executionTopology = { ...executionTopology, standardTickRate: nextStandardTickRate };
    if (this.operatingStatusTopology !== null) {
      this.operatingStatusTopology = { ...this.operatingStatusTopology, standardTickRate: nextStandardTickRate };
    }
    const publishedTopology = { ...(this.topologyStore.getSnapshot() ?? presentationTopology), standardTickRate: nextStandardTickRate };
    this.topologyStore.setSnapshot(publishedTopology);
    this.lastStandardRateSwitchAtMs = performance.now();
    this.rateRecoveryWindows = 0;
    this.resetFactorioDenseRateSample();

    runInAction(() => {
      this.state.currentPlaybackTickNumber = this.primaryTickNumber;
      this.state.runtimeStatus = {
        mode: "running",
        topologyId: publishedTopology.topologyId,
        documentHash: publishedTopology.documentHash,
        retainedFromTick: this.primaryTickNumber,
        latestTickNumber: this.primaryTickNumber,
        bufferSize: this.runtimeRetainedStateCount,
        maxBufferSize: 1,
        dynamicTickRate: nextStandardTickRate,
        error: null,
      };
      if (this.state.timeline.enabled) {
        const timelineStepTicks = resolveFactorioDenseTimelineStepStandardTicks(
          nextStandardTickRate,
        );
        const cursorTickNumber = Math.max(
          0,
          Math.floor(
            (this.primaryTickNumber - FACTORIO_DENSE_TIMELINE_ORIGIN_STANDARD_TICK)
              / timelineStepTicks,
          ),
        );
        this.state.timeline = {
          ...this.state.timeline,
          readiness: "preparing",
          windowStartTickNumber: cursorTickNumber,
          cursorTickNumber,
          availableFromTickNumber: cursorTickNumber,
          availableToTickNumber: cursorTickNumber + FACTORIO_DENSE_TIMELINE_CAPACITY_TICKS,
          isSeeking: false,
        };
      }
    });
    if (this.state.timeline.enabled) {
      await this.ensureTimelineBuffer();
      runInAction(() => {
        this.state.timeline.readiness = "ready";
      });
    }
  }

  private requireCurrentStandardTickRate(): number {
    const standardTickRate = this.projection?.standardTickRate
      ?? this.topologyStore.getSnapshot()?.standardTickRate;
    if (standardTickRate === null || standardTickRate === undefined) {
      throw new Error("Dense standard tick rate is unavailable before initialization.");
    }
    return standardTickRate;
  }

  private resetFactorioDenseRateSample(): void {
    this.rateSampleWallTimeMs = 0;
    this.rateSampleSimulationSeconds = 0;
    this.rateSampleStartedAtMs = performance.now();
  }

  private flushPlaybackPerformanceWindow(): void {
    this.playbackTickRateWindow.record(
      this.pendingPlaybackPerformanceElapsedMs,
      this.pendingPlaybackPerformanceTicks,
    );
    this.pendingPlaybackPerformanceElapsedMs = 0;
    this.pendingPlaybackPerformanceTicks = 0;
  }

  /*
   * AI-REMOVED 2026-09-17:
   * Reason: Dense 播放投影直接消费唯一 Worker 的 FrameDelta，不再回放当前基地专属 Epoch 队列。
   * Trigger: 用户要求所有基地在同一张 Dense 图内持续运行。
   * Evidence: FactorioDenseFrameEmitter 的 presentation filter 直接生成当前基地展示切片。
   * Replacement: FactorioDenseSimulationController.syncToTick + FactorioDenseProjectionStore
   * Risk: Low。
   * Human Review: Required
   *
   * Original code:
  private async advanceRegionalPresentationToTick(targetTickNumber: number): Promise<void> {
    const projection = this.projection;
    if (projection === null || this.regionalSession === null) return;
    while (this.latestRegionalBufferedTick() < targetTickNumber) {
      await this.fillOneRegionalEpoch();
    }
    for (
      let tickNumber = (projection.tickNumber ?? 0) + 1;
      tickNumber <= targetTickNumber;
      tickNumber += 1
    ) {
      const delta = this.regionalPlaybackDeltas.get(tickNumber);
      if (delta === undefined) {
        throw new Error(`Dense regional playback is missing tick ${tickNumber}.`);
      }
      projection.apply(delta);
      this.regionalPlaybackDeltas.delete(tickNumber);
      const warehouseStats = this.regionalWarehouseStatsByTick.get(tickNumber);
      if (warehouseStats !== undefined) {
        this.regionalWarehouseStats = warehouseStats;
        this.regionalWarehouseStatsByTick.delete(tickNumber);
      }
    }
    this.primaryTickNumber = targetTickNumber;
    // AI-REMOVED 2026-09-12:
    // Reason: regional 播放推进不再向 SimulationState 发布性能与电池读数。
    // Trigger: 用户要求统一通过 SimulationQuery 每秒查询仿真性能诊断。
    // Evidence: projection、regionalSession 与播放缓存已保存查询所需的运行态。
    // Replacement: FactorioDenseSimulationController.getPerformanceDiagnostics 与 FactorioDenseProjectionStore。
    // Risk: Low。
    // Human Review: Required
    //
    // Original code:
    // this.publishProjectionSnapshot();
    runInAction(() => {
      this.state.currentPlaybackTickNumber = targetTickNumber;
      this.state.runtimeStatus = {
        ...this.state.runtimeStatus,
        retainedFromTick: targetTickNumber,
        latestTickNumber: Math.max(targetTickNumber, this.latestRegionalBufferedTick()),
        bufferSize: this.regionalPlaybackDeltas.size + 1,
      };
    });
  }

  private latestRegionalBufferedTick(): number {
    let latest = this.projection?.tickNumber ?? 0;
    for (const tickNumber of this.regionalPlaybackDeltas.keys()) {
      latest = Math.max(latest, tickNumber);
    }
    return latest;
  }

  private disposeRegionalSession(): void {
    this.regionalSession?.dispose();
    this.regionalSession = null;
    this.regionalEpochInFlight = null;
    this.regionalPlaybackDeltas.clear();
    this.regionalWarehouseStatsByTick.clear();
    this.regionalWarehouseStats = null;
    this.state.regionalTotalPowerDemand = null;
  }
   */

  // AI-REMOVED 2026-09-12:
  // Reason: 性能诊断不是领域状态，电池读数也已有 document runtime read model，禁止继续向 SimulationState 写入。
  // Trigger: 用户确认移除公共 contract 中的仿真计数，并由界面每秒调用统一 Query。
  // Evidence: SimulationQuery.getPerformanceDiagnostics 提供 Host 内部采样；getDocumentRuntimeStatus 提供电池投影。
  // Replacement: FactorioDenseSimulationController.getPerformanceDiagnostics 与 SimulationQuery.getDocumentRuntimeStatus。
  // Risk: Low；依赖 MobX statistics 变更通知的旧调用方必须改为主动轮询 Query。
  // Human Review: Required
  //
  // Original code:
  // private publishProjectionSnapshot(): void {
  //   const projection = this.projection;
  //   if (projection === null) return;
  //   runInAction(() => {
  //     // runtime 模式只供 engine/Blueprint 测试使用；browser dense 路径不物化 legacy snapshot。
  //     // AI-CORRECTION 2026-09-09: 两种模式都只发布投影统计；完整快照改由 testkit 按需读取。
  //     this.state.statistics = {
  //       tickPerSecond: 0,
  //       targetTickPerSecond: 0,
  //       baseBatteryJoules: projection.batteryJoules,
  //       baseBatteryCapacity: projection.batteryCapacity,
  //     };
  //   });
  // }

  private failStart(
    message: string,
    diagnostics: SimulationStartResult["diagnostics"] = [],
  ): SimulationStartResult {
    this.projection = null;
    this.presentationIdentity = null;
    this.executionTopology = null;
    this.denseSessionIdentity = null;
    this.compiledDocument = null;
    this.sourceDocumentSignature = null;
    this.runtimeRetainedStateCount = 0;
    this.timelineBufferedThroughTick = 0;
    this.activeTopologySource = null;
    this.pendingStandardTickRate = null;
    this.lastStandardRateSwitchAtMs = Number.NEGATIVE_INFINITY;
    this.rateRecoveryWindows = 0;
    this.resetFactorioDenseRateSample();
    this.operatingStatusTopology = null;
    this.topologyStore.setSnapshot(null);
    runInAction(() => {
      this.state.hasStarted = false;

      this.state.runtimeStatus = {
        ...createInitialSimulationRuntimeStatus(),
        mode: "error",
        error: message,
      };
    });
    return { status: "failed", topologyId: null, diagnostics, error: message };
  }

  private failRefresh(
    message: string,
    diagnostics: SimulationStartResult["diagnostics"],
  ): SimulationStartResult {
    const topology = this.topologyStore.getSnapshot();
    if (this.projection === null || topology === null) {
      return this.failStart(message, diagnostics);
    }
    runInAction(() => {
      this.state.runtimeStatus = {
        ...this.state.runtimeStatus,
        mode: "error",
        error: message,
      };
    });
    return {
      status: "failed",
      topologyId: topology.topologyId,
      diagnostics,
      error: message,
    };
  }

  private assertNotDisposed(): void {
    if (this.disposed) throw new Error("Dense simulation host has been disposed.");
  }

  private sendCommands(commands: Parameters<FactorioDenseEngineBridge["sendCommands"]>[0]): void {
    void this.bridge.sendCommands(commands).catch((error: unknown) => {
      this.publishRuntimeError(error);
    });
  }

  private publishRuntimeError(error: unknown): void {
    if (this.disposed) return;
    runInAction(() => {
      this.state.runtimeStatus = {
        ...this.state.runtimeStatus,
        mode: "error",
        error: error instanceof Error ? error.message : String(error),
      };
    });
  }

  private async restorePrimaryProjection(): Promise<void> {
    try {
      const response = await this.bridge.requestPresentationCheckpoint(this.primaryTickNumber);
      this.projection?.replaceCheckpoint(response.delta);
      this.runtimeRetainedStateCount = response.runtimeRetainedStateCount;
      this.regionalTimelinePreview = null;
      this.timelinePresentationActive = false;
      // AI-REMOVED 2026-09-12:
      // Reason: 恢复主投影不再向 SimulationState 发布性能与电池读数。
      // Trigger: 用户要求统一通过 SimulationQuery 每秒查询仿真性能诊断。
      // Evidence: presentation-checkpoint 已更新 projection 与 runtimeRetainedStateCount。
      // Replacement: FactorioDenseSimulationController.getPerformanceDiagnostics 与 FactorioDenseProjectionStore。
      // Risk: Low。
      // Human Review: Required
      //
      // Original code:
      // this.publishProjectionSnapshot();
      runInAction(() => {
        this.state.currentPlaybackTickNumber = this.primaryTickNumber;
      });
    } catch (error) {
      runInAction(() => {
        this.state.runtimeStatus = {
          ...this.state.runtimeStatus,
          mode: "error",
          error: error instanceof Error ? error.message : String(error),
        };
      });
    }
  }

  private async ensureTimelineBuffer(): Promise<void> {
    const projection = this.projection;
    if (!this.state.timeline.enabled || projection === null) return;
    const targetTickNumber = FACTORIO_DENSE_TIMELINE_ORIGIN_STANDARD_TICK
      + this.state.timeline.availableToTickNumber * resolveFactorioDenseTimelineStepStandardTicks(
        this.requireCurrentStandardTickRate(),
      );
    if (targetTickNumber <= this.timelineBufferedThroughTick) return;
    const response = await this.bridge.ensureBufferedThrough(targetTickNumber);
    if (this.projection !== projection) return;
    this.timelineBufferedThroughTick = response.bufferedThroughTickNumber;
    this.runtimeRetainedStateCount = response.runtimeRetainedStateCount;
    runInAction(() => {
      this.state.runtimeStatus = {
        ...this.state.runtimeStatus,
        retainedFromTick: 0,
        latestTickNumber: Math.max(
          this.primaryTickNumber,
          response.bufferedThroughTickNumber,
        ),
        bufferSize: response.runtimeRetainedStateCount,
        maxBufferSize: 900,
      };
    });
  }

  /** 未配置地区资源读取器或基地缺少地区归属时返回 undefined，以保留文档槽位原有的 ignoreStock。 */
  private resolveRegionalResources(
    regionTag: string | undefined,
  ): RegionalResourceSupplySetting[] | undefined {
    if (regionTag === undefined || this.options.getRegionalResourceSettings === undefined) {
      return undefined;
    }
    return normalizeRegionalResources(
      this.options.getRegionalResourceSettings(regionTag),
    );
  }
}

function resolveFactorioDenseTimelineStepStandardTicks(standardTickRate: number): number {
  const stepTicks = standardTickRate * FACTORIO_DENSE_TIMELINE_TICK_DURATION_SECONDS;
  if (!Number.isSafeInteger(stepTicks) || stepTicks <= 0) {
    throw new Error(
      `Dense standard tick rate ${standardTickRate} cannot represent the timeline step.`,
    );
  }
  return stepTicks;
}

function createNotFoundTickStatus(tickNumber: number): SimulationTickPullStatus {
  return {
    status: "not-found",
    reason: "missing-topology",
    requestedTickNumber: tickNumber,
    retainedFromTick: null,
    latestTickNumber: null,
    bufferSize: 0,
  };
}

function normalizePowerConsumptionOverride(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : undefined;
}

function createFactorioDenseSimulationSourceSignature(document: WorldDocument): string {
  const powerMode = document.documentSettings.powerMode ?? "infinite";
  const powerConsumptionOverride = normalizePowerConsumptionOverride(
    document.documentSettings.powerConsumptionOverride,
  );
  return [
    document.documentKey,
    createSimulationDocumentHash(document),
    powerMode,
    powerConsumptionOverride ?? "default",
  ].join("|");
}

// AI-REMOVED 2026-09-20:
// Reason: 基地切换不再改变执行实体和仓库身份，因此不需要构造跨 ID topology migration。
// Trigger: ST2-RQ-036 要求当前基地仅作为投影，并保留原 Worker、kernel 与 checkpoint 缓冲。
// Evidence: createFactorioDenseRegionalDocument 已对所有基地使用稳定作用域 ID；trySwitchRegionalPresentation 只替换 FrameEmitter 与 Host 投影。
// Replacement: createFactorioDensePresentationIdentity + FactorioDenseEngineBridge.switchPresentation
// Risk: Low；真实文档变更仍使用稳定同 ID 的 createSimulationTopologyMigration。
// Human Review: Required
//
// Original code:
// function createFactorioDenseRegionalMigrationIdentity(options: {
//   readonly documents: readonly WorldDocument[];
//   readonly previousCurrentBaseId: string;
//   readonly nextCurrentBaseId: string;
// }): {
//   readonly previousEntityIdByNextEntityId: Readonly<Record<string, string>>;
//   readonly previousDeviceIdByNextDeviceId: Readonly<Record<string, string>>;
// } {
//   const previousEntityIdByNextEntityId: Record<string, string> = {};
//   const previousDeviceIdByNextDeviceId: Record<string, string> = {};
//   for (const document of options.documents) {
//     for (const entityId of document.entityOrder) {
//       const previousEntityId = resolveFactorioDenseRegionalEntityId(
//         document.baseId,
//         entityId,
//         options.previousCurrentBaseId,
//       );
//       const nextEntityId = resolveFactorioDenseRegionalEntityId(
//         document.baseId,
//         entityId,
//         options.nextCurrentBaseId,
//       );
//       if (previousEntityId === nextEntityId) continue;
//       previousEntityIdByNextEntityId[nextEntityId] = previousEntityId;
//       previousDeviceIdByNextDeviceId[`device:${nextEntityId}`] =
//         `device:${previousEntityId}`;
//     }
//   }
//
//   const previousWarehouseDeviceId = `device:warehouse:${options.previousCurrentBaseId}`;
//   const nextWarehouseDeviceId = `device:warehouse:${options.nextCurrentBaseId}`;
//   if (previousWarehouseDeviceId !== nextWarehouseDeviceId) {
//     previousDeviceIdByNextDeviceId[nextWarehouseDeviceId] = previousWarehouseDeviceId;
//   }
//   return {
//     previousEntityIdByNextEntityId,
//     previousDeviceIdByNextDeviceId,
//   };
// }

// AI-REMOVED 2026-12-10:
// Reason: 区域帧已有全部设备，额外收集远端设备不再有消费者。
// Trigger: 同地区基地切换需要同步展示已提交区域帧。
// Evidence: 区域帧含所有设备，presentationIdentity 已有稳定的本地到执行 ID 映射。
// Replacement: 区域 FrameEmitter 与 projection/query.ts。
// Risk: Low
// Human Review: Required
// Original code:
// function resolveFactorioDenseOperatingStatusDeviceIds(
//   executionTopology: CompiledSimulationTopology,
//   presentationIdentity: FactorioDensePresentationIdentity,
// ): string[] {
//   const statusSourceByDeviceId = resolveDarkPipeStatusSourceByDeviceId(executionTopology);
//   const presentationDeviceIds = new Set(presentationIdentity.executionDeviceIds);
//   return [...new Set(presentationIdentity.executionDeviceIds.flatMap((deviceId) => {
//     const sourceDeviceId = statusSourceByDeviceId.get(deviceId);
//     return sourceDeviceId === undefined || presentationDeviceIds.has(sourceDeviceId)
//       ? []
//       : [sourceDeviceId];
//   }))];
// }

function cloneWorldDocument(document: WorldDocument): WorldDocument {
  return JSON.parse(JSON.stringify(document)) as WorldDocument;
}

// AI-REMOVED 2026-09-16:
// Reason: 将两套引擎重复的供电覆盖算法收口至共享几何函数。
// Trigger: 独立蓝图验证必须与编辑器仿真使用相同供电规则。
// Evidence: legacy/controller-support 与 dense/host 采用相同矩形相交判定。
// Replacement: src/shared/geometry/power-range.ts collectPoweredEntityIds
// Risk: Low
// Human Review: Required
// Original code:
// function computePoweredEntityIds(
//   document: WorldDocument,
//   registry: WorkspaceContract["registry"],
// ): Set<string> {
//   const definitionById = new Map(
//     registry.entityDefinitions.map((definition) => [definition.id, definition]),
//   );
//   const entities = resolveOrderedDocumentEntities(document);
//   const powerRangeRects = entities.flatMap((entity) => {
//     const definition = definitionById.get(entity.definitionId);
//     if (definition === undefined) return [];
//     const gridRect = resolvePowerRangeGridRect({ entity, definition });
//     return gridRect === null ? [] : [gridRect];
//   });
//   if (powerRangeRects.length === 0) return new Set();
//
//   return new Set(entities.flatMap((entity) => {
//     const definition = definitionById.get(entity.definitionId);
//     if (definition === undefined) return [];
//     const entityGridRect = resolveEntityGridRect({ entity, definition });
//     return powerRangeRects.some((powerRangeRect) =>
//       areGridRectsIntersecting(entityGridRect, powerRangeRect)
//     ) ? [entity.id] : [];
//   }));
// }
function computePoweredEntityIds(document: WorldDocument, registry: WorkspaceContract["registry"]): Set<string> {
  return collectPoweredEntityIds(resolveOrderedDocumentEntities(document), registry.entityDefinitions);
}

function resolveOrderedDocumentEntities(document: WorldDocument): WorldEntity[] {
  return document.entityOrder.flatMap((entityId) => {
    const entity = document.entities[entityId];
    return entity === undefined ? [] : [entity];
  });
}

// AI-REMOVED 2026-09-08:
// Reason: Dense 私有的基地内置实体合并会绕开 Legacy 的 invalidPlacement 过滤，现统一到共享入口。
// Trigger: invalid-placement-compile 的 factorio-dense 矩阵分支把越界传送带编入拓扑。
// Evidence: prepareFactorioDenseSimulationDocument 原先只调用该函数后执行未知定义准入。
// Replacement: src/simulation/simulation-document-preparation.ts
// Risk: Low；共享入口保留相同的内置实体顺序与覆盖语义。
// Human Review: Required
//
// Original code:
// function appendBaseBuiltinEntities(options: {
//   readonly document: WorldDocument;
//   readonly workspace: WorkspaceContract;
// }): WorldDocument {
//   const builtinEntities = resolveBaseBuiltinEntities({
//     baseDefinitions: options.workspace.registry.baseDefinitions,
//     baseId: options.document.baseId,
//   });
//   if (builtinEntities.length === 0) return options.document;
//   const builtinIds = new Set(builtinEntities.map((entity) => entity.id));
//   return {
//     ...options.document,
//     entities: {
//       ...options.document.entities,
//       ...Object.fromEntries(builtinEntities.map((entity) => [entity.id, entity])),
//     },
//     entityOrder: [
//       ...builtinEntities.map((entity) => entity.id),
//       ...options.document.entityOrder.filter((entityId) => !builtinIds.has(entityId)),
//     ],
//   };
// }

function prepareFactorioDenseSimulationDocument(options: {
  readonly document: WorldDocument;
  readonly workspace: WorkspaceContract;
  readonly useCurrentEditorPlacementState?: boolean;
}): ReturnType<typeof admitWorldDocumentForSimulation> {
  const document = options.useCurrentEditorPlacementState === false
    ? appendSimulationBaseBuiltinEntities(options)
    : prepareCurrentSimulationDocument(options);
  const admission = admitWorldDocumentForSimulation({
    document,
    entityDefinitions: options.workspace.registry.entityDefinitions,
  });
  if (admission.excludedIssues.length > 0) {
    logger.warn("Dense simulation ignored unknown document entities.", {
      baseId: options.document.baseId,
      ignoredEntityCount: admission.excludedIssues.length,
      ignoredEntities: admission.excludedIssues.map((issue) => ({
        entityId: issue.entityId,
        definitionId: issue.definitionId,
        position: issue.position,
        relatedSlotLinkCount: issue.relatedSlotLinkCount,
      })),
    });
  }
  return admission;
}

function appendUnknownEntityAdmissionDiagnostics(
  topology: CompiledSimulationTopology,
  excludedIssues: readonly UnknownWorldEntityDefinitionIssue[],
): CompiledSimulationTopology {
  if (excludedIssues.length === 0) return topology;

  return {
    ...topology,
    diagnostics: [
      ...excludedIssues.map((issue) => ({
        severity: "warning" as const,
        code: "ignored-unknown-entity-definition",
        message: `Ignored unknown entity "${issue.entityId}" with missing definition "${issue.definitionId}".`,
        entityId: issue.entityId,
        definitionId: issue.definitionId,
      })),
      ...topology.diagnostics,
    ],
  };
}

function normalizeRegionalResources(
  settings: readonly RegionalResourceSupplySetting[],
): RegionalResourceSupplySetting[] {
  return [...settings]
    .map((setting) => ({ ...setting }))
    .sort((left, right) => left.itemId.localeCompare(right.itemId));
}

// AI-REMOVED 2026-09-17:
// Reason: 单 kernel 区域会话的仓库统计直接由唯一隐藏仓库生成，不再需要 Host 构造区域初始统计。
// Trigger: 用户要求多基地直接共享同一个仓库，删除主线程仓库同步设施。
// Evidence: FactorioDenseFrameEmitter.createWarehouseStatsDelta 已覆盖初始帧与后续差分。
// Replacement: FactorioDenseProjectionStore.getWarehouseStats
// Risk: Low。
// Human Review: Required
//
// Original code:
// function createInitialRegionalWarehouseStats(
//   supply: CompiledRegionalResourceSupply | undefined,
// ): WarehouseStats {
//   const items: Record<string, {
//     producedPerMinute: number;
//     consumedPerMinute: number;
//     warehouseCount: number;
//     infinite: boolean;
//     lastChangedTick: number;
//   }> = {};
//   for (const itemId of supply?.infiniteItemIds ?? []) {
//     items[itemId] = {
//       producedPerMinute: 0,
//       consumedPerMinute: 0,
//       warehouseCount: 0,
//       infinite: true,
//       lastChangedTick: 0,
//     };
//   }
//   for (const [itemId, perMinute] of Object.entries(
//     supply?.finitePerMinuteByItemId ?? {},
//   )) {
//     const current = items[itemId];
//     items[itemId] = {
//       producedPerMinute: perMinute,
//       consumedPerMinute: current?.consumedPerMinute ?? 0,
//       warehouseCount: current?.warehouseCount ?? 0,
//       infinite: current?.infinite ?? false,
//       lastChangedTick: current?.lastChangedTick ?? 0,
//     };
//   }
//   return { items, statsWindowReady: false };
// }
