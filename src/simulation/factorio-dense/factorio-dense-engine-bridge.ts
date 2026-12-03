import type { RegistryContract } from "@/domain/registry/registry-contract";
import { snapshotRegistryForWorker } from "@/shared/registry/registry-snapshot";
import {
  attachWorkerRuntime,
  type WorkerRuntimeAttachment,
} from "@/shared/worker/attach-worker-runtime";
import { ActiveTimeWatchdog } from "@/shared/worker/active-time-watchdog";
import { createLogger } from "@/shared/logging/logger";

import type { CompiledSimulationTopology, SimulationTopologyMigration } from "../contracts";
import { collectFactorioDenseFrameTransferables } from "./factorio-dense-frame-delta";
import { FACTORIO_DENSE_SIMULATION_PROTOCOL_VERSION } from "./factorio-dense-topology";
import { FactorioDenseWorkerRuntime } from "./factorio-dense-worker-runtime";
import type {
  FactorioDenseProtocolIdentity,
  FactorioDenseWorkerCommand,
  FactorioDenseWorkerRequest,
  FactorioDenseWorkerResponse,
} from "./factorio-dense-worker-protocol";

const FACTORIO_DENSE_RPC_SLOW_WARNING_MS = 5_000;
const FACTORIO_DENSE_RPC_TIMEOUT_MS = 30_000;
const FACTORIO_DENSE_INITIALIZE_TIMEOUT_MS = 90_000;
const logger = createLogger("dense-simulation-worker-bridge");

export interface FactorioDenseEngineSessionIdentity {
  readonly sessionId: string;
  readonly topologyVersion: number;
}

export interface FactorioDenseEngineBridge {
  switchTickRate(
    tickNumber: number,
    standardTickRate: number,
  ): Promise<Extract<FactorioDenseWorkerResponse, { readonly type: "presentation-checkpoint" }>>;
  initialize(options: {
    readonly identity: FactorioDenseEngineSessionIdentity;
    readonly topology: CompiledSimulationTopology;
    readonly perfEnabled: boolean;
    readonly debugDataEnabled: boolean;
    readonly powerMode: "real" | "infinite";
    readonly warehouseCapacity?: number | null;
    readonly powerConsumptionOverride: number | undefined;
    readonly presentationDeviceIds?: readonly string[];
    readonly operatingStatusDeviceIds?: readonly string[];
    readonly migration?: SimulationTopologyMigration;
  }): Promise<Extract<FactorioDenseWorkerResponse, { readonly type: "topology-ready" }>>;
  sendCommands(
    commands: readonly FactorioDenseWorkerCommand[],
  ): Promise<Extract<FactorioDenseWorkerResponse, { readonly type: "command-ack" }>>;
  advanceToTick(
    targetTickNumber: number,
    wallTimeBudgetMs: number,
  ): Promise<Extract<FactorioDenseWorkerResponse, {
    readonly type: "frame-delta" | "presentation-checkpoint";
  }>>;
  requestPresentationCheckpoint(
    tickNumber: number,
  ): Promise<Extract<FactorioDenseWorkerResponse, { readonly type: "presentation-checkpoint" }>>;
  switchPresentation(options: {
    readonly tickNumber: number;
    readonly presentationDeviceIds: readonly string[];
    readonly operatingStatusDeviceIds: readonly string[];
  }): Promise<Extract<FactorioDenseWorkerResponse, { readonly type: "presentation-checkpoint" }>>;
  ensureBufferedThrough(
    tickNumber: number,
  ): Promise<Extract<FactorioDenseWorkerResponse, { readonly type: "buffer-ready" }>>;
  dispose(): void;
}

export function createFactorioDenseEngineBridge(
  mode: "auto" | "runtime",
  registry: RegistryContract,
): FactorioDenseEngineBridge {
  return mode === "runtime" || typeof Worker === "undefined"
    ? new LocalFactorioDenseEngineBridge(registry)
    : new BrowserFactorioDenseEngineBridge(registry);
}

class LocalFactorioDenseEngineBridge implements FactorioDenseEngineBridge {
  private readonly runtime: FactorioDenseWorkerRuntime;
  private identity: FactorioDenseEngineSessionIdentity | null = null;
  private nextSequence = 1;
  private disposed = false;

  public constructor(registry: RegistryContract) {
    this.runtime = new FactorioDenseWorkerRuntime(registry);
  }

  public switchTickRate(tickNumber: number, standardTickRate: number): Promise<Extract<FactorioDenseWorkerResponse, { readonly type: "presentation-checkpoint" }>> {
    return Promise.resolve(this.expectResponse(this.runtime.handleRequest({
      ...this.createIdentity(), type: "switch-tick-rate", tickNumber, standardTickRate,
    }), "presentation-checkpoint"));
  }

  public initialize(options: {
    readonly identity: FactorioDenseEngineSessionIdentity;
    readonly topology: CompiledSimulationTopology;
    readonly perfEnabled: boolean;
    readonly debugDataEnabled: boolean;
    readonly powerMode: "real" | "infinite";
    readonly warehouseCapacity?: number | null;
    readonly powerConsumptionOverride: number | undefined;
    readonly presentationDeviceIds?: readonly string[];
    readonly operatingStatusDeviceIds?: readonly string[];
    readonly migration?: SimulationTopologyMigration;
  }): Promise<Extract<FactorioDenseWorkerResponse, { readonly type: "topology-ready" }>> {
    if (this.disposed) return Promise.reject(new Error("Factorio Dense engine bridge was disposed."));
    this.identity = options.identity;
    this.nextSequence = 1;
    return Promise.resolve(this.expectResponse(this.runtime.handleRequest({
      ...this.createIdentity(),
      type: "initialize-session",
      topology: options.topology,
      perfEnabled: options.perfEnabled,
      debugDataEnabled: options.debugDataEnabled,
      powerMode: options.powerMode,
      warehouseCapacity: options.warehouseCapacity,
      powerConsumptionOverride: options.powerConsumptionOverride,
      ...(options.presentationDeviceIds === undefined
        ? {}
        : { presentationDeviceIds: options.presentationDeviceIds }),
      ...(options.operatingStatusDeviceIds === undefined
        ? {}
        : { operatingStatusDeviceIds: options.operatingStatusDeviceIds }),
      ...(options.migration === undefined ? {} : { migration: options.migration }),
    }), "topology-ready"));
  }

  public sendCommands(
    commands: readonly FactorioDenseWorkerCommand[],
  ): Promise<Extract<FactorioDenseWorkerResponse, { readonly type: "command-ack" }>> {
    return Promise.resolve(this.expectResponse(this.runtime.handleRequest({
      ...this.createIdentity(),
      type: "command-batch",
      commands,
    }), "command-ack"));
  }

  public advanceToTick(
    targetTickNumber: number,
    wallTimeBudgetMs: number,
  ): Promise<Extract<FactorioDenseWorkerResponse, {
    readonly type: "frame-delta" | "presentation-checkpoint";
  }>> {
    const response = this.runtime.handleRequest({
      ...this.createIdentity(),
      type: "advance-budget",
      targetTickNumber,
      wallTimeBudgetMs,
    });
    if (response.type === "protocol-error") {
      throw createFactorioDenseProtocolError(response);
    }
    if (response.type !== "frame-delta" && response.type !== "presentation-checkpoint") {
      throw new Error(`Unexpected dense worker response "${response.type}".`);
    }
    return Promise.resolve(response);
  }

  public requestPresentationCheckpoint(
    tickNumber: number,
  ): Promise<Extract<FactorioDenseWorkerResponse, { readonly type: "presentation-checkpoint" }>> {
    return Promise.resolve(this.expectResponse(this.runtime.handleRequest({
      ...this.createIdentity(),
      type: "request-presentation-checkpoint",
      tickNumber,
    }), "presentation-checkpoint"));
  }

  public switchPresentation(options: {
    readonly tickNumber: number;
    readonly presentationDeviceIds: readonly string[];
    readonly operatingStatusDeviceIds: readonly string[];
  }): Promise<Extract<FactorioDenseWorkerResponse, { readonly type: "presentation-checkpoint" }>> {
    return Promise.resolve(this.expectResponse(this.runtime.handleRequest({
      ...this.createIdentity(),
      type: "switch-presentation",
      tickNumber: options.tickNumber,
      presentationDeviceIds: options.presentationDeviceIds,
      operatingStatusDeviceIds: options.operatingStatusDeviceIds,
    }), "presentation-checkpoint"));
  }

  public ensureBufferedThrough(
    tickNumber: number,
  ): Promise<Extract<FactorioDenseWorkerResponse, { readonly type: "buffer-ready" }>> {
    return Promise.resolve(this.expectResponse(this.runtime.handleRequest({
      ...this.createIdentity(),
      type: "ensure-buffered-through",
      tickNumber,
    }), "buffer-ready"));
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.runtime.reset();
    this.identity = null;
  }

  private createIdentity(): FactorioDenseProtocolIdentity {
    const identity = this.identity;
    if (identity === null) {
      throw new Error("Dense engine bridge is not initialized.");
    }
    const sequence = this.nextSequence;
    this.nextSequence += 1;
    return {
      protocolVersion: FACTORIO_DENSE_SIMULATION_PROTOCOL_VERSION,
      sessionId: identity.sessionId,
      topologyVersion: identity.topologyVersion,
      sequence,
    };
  }

  private expectResponse<TType extends FactorioDenseWorkerResponse["type"]>(
    response: FactorioDenseWorkerResponse,
    expectedType: TType,
  ): Extract<FactorioDenseWorkerResponse, { readonly type: TType }> {
    if (response.type === "protocol-error") {
      throw createFactorioDenseProtocolError(response);
    }
    if (response.type !== expectedType) {
      throw new Error(`Unexpected dense worker response "${response.type}".`);
    }
    return response as Extract<FactorioDenseWorkerResponse, { readonly type: TType }>;
  }
}

class BrowserFactorioDenseEngineBridge implements FactorioDenseEngineBridge {
  public switchTickRate(tickNumber: number, standardTickRate: number): Promise<Extract<FactorioDenseWorkerResponse, { readonly type: "presentation-checkpoint" }>> {
    return this.request({
      ...this.createIdentity(), type: "switch-tick-rate", tickNumber, standardTickRate,
    }, "presentation-checkpoint");
  }
  private readonly worker: Worker;
  private readonly runtimeAttachment: WorkerRuntimeAttachment;
  private identity: FactorioDenseEngineSessionIdentity | null = null;
  private nextSequence = 1;
  private disposed = false;
  private readonly pending = new Map<number, {
    readonly resolve: (response: FactorioDenseWorkerResponse) => void;
    readonly reject: (error: Error) => void;
    readonly watchdog: ActiveTimeWatchdog;
  }>();
  private readonly handleVisibilityChange = (): void => {
    const active = this.isPageActive();
    for (const pending of this.pending.values()) {
      pending.watchdog.setActive(active);
    }
  };

  public constructor(registry: RegistryContract) {
    this.worker = new Worker(new URL("../simulation-worker.ts", import.meta.url), {
      type: "module",
    });
    this.runtimeAttachment = attachWorkerRuntime(this.worker, "simulation", {
      registrySnapshot: snapshotRegistryForWorker(registry),
      onFault: (fault) => {
        this.rejectAll(new Error(`Dense simulation worker failed: ${fault.message}`));
      },
    });
    this.worker.addEventListener("message", this.handleMessage);
    this.worker.addEventListener("error", this.handleError);
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", this.handleVisibilityChange);
    }
  }

  public async initialize(options: {
    readonly identity: FactorioDenseEngineSessionIdentity;
    readonly topology: CompiledSimulationTopology;
    readonly perfEnabled: boolean;
    readonly debugDataEnabled: boolean;
    readonly powerMode: "real" | "infinite";
    readonly warehouseCapacity?: number | null;
    readonly powerConsumptionOverride: number | undefined;
    readonly presentationDeviceIds?: readonly string[];
    readonly operatingStatusDeviceIds?: readonly string[];
    readonly migration?: SimulationTopologyMigration;
  }): Promise<Extract<FactorioDenseWorkerResponse, { readonly type: "topology-ready" }>> {
    if (this.disposed) throw new Error("Factorio Dense engine bridge was disposed.");
    this.rejectAll(new Error("Dense simulation session was replaced by a newer topology."));
    this.identity = options.identity;
    this.nextSequence = 1;
    return this.request({
      ...this.createIdentity(),
      type: "initialize-session",
      topology: options.topology,
      perfEnabled: options.perfEnabled,
      debugDataEnabled: options.debugDataEnabled,
      powerMode: options.powerMode,
      warehouseCapacity: options.warehouseCapacity,
      powerConsumptionOverride: options.powerConsumptionOverride,
      ...(options.presentationDeviceIds === undefined
        ? {}
        : { presentationDeviceIds: options.presentationDeviceIds }),
      ...(options.operatingStatusDeviceIds === undefined
        ? {}
        : { operatingStatusDeviceIds: options.operatingStatusDeviceIds }),
      ...(options.migration === undefined ? {} : { migration: options.migration }),
    }, "topology-ready");
  }

  public sendCommands(
    commands: readonly FactorioDenseWorkerCommand[],
  ): Promise<Extract<FactorioDenseWorkerResponse, { readonly type: "command-ack" }>> {
    return this.request({
      ...this.createIdentity(),
      type: "command-batch",
      commands,
    }, "command-ack");
  }

  public async advanceToTick(
    targetTickNumber: number,
    wallTimeBudgetMs: number,
  ): Promise<Extract<FactorioDenseWorkerResponse, {
    readonly type: "frame-delta" | "presentation-checkpoint";
  }>> {
    const response = await this.requestAny({
      ...this.createIdentity(),
      type: "advance-budget",
      targetTickNumber,
      wallTimeBudgetMs,
    });
    if (response.type !== "frame-delta" && response.type !== "presentation-checkpoint") {
      throw new Error(`Unexpected dense worker response "${response.type}".`);
    }
    return response;
  }

  public requestPresentationCheckpoint(
    tickNumber: number,
  ): Promise<Extract<FactorioDenseWorkerResponse, { readonly type: "presentation-checkpoint" }>> {
    return this.request({
      ...this.createIdentity(),
      type: "request-presentation-checkpoint",
      tickNumber,
    }, "presentation-checkpoint");
  }

  public switchPresentation(options: {
    readonly tickNumber: number;
    readonly presentationDeviceIds: readonly string[];
    readonly operatingStatusDeviceIds: readonly string[];
  }): Promise<Extract<FactorioDenseWorkerResponse, { readonly type: "presentation-checkpoint" }>> {
    return this.request({
      ...this.createIdentity(),
      type: "switch-presentation",
      tickNumber: options.tickNumber,
      presentationDeviceIds: options.presentationDeviceIds,
      operatingStatusDeviceIds: options.operatingStatusDeviceIds,
    }, "presentation-checkpoint");
  }

  public ensureBufferedThrough(
    tickNumber: number,
  ): Promise<Extract<FactorioDenseWorkerResponse, { readonly type: "buffer-ready" }>> {
    return this.request({
      ...this.createIdentity(),
      type: "ensure-buffered-through",
      tickNumber,
    }, "buffer-ready");
  }

  public dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.rejectAll(new Error("Dense simulation worker disposed."));
    this.worker.removeEventListener("message", this.handleMessage);
    this.worker.removeEventListener("error", this.handleError);
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", this.handleVisibilityChange);
    }
    this.runtimeAttachment.dispose();
    this.worker.terminate();
    this.identity = null;
  }

  private readonly handleMessage = (event: MessageEvent<FactorioDenseWorkerResponse>): void => {
    const response = event.data;
    const identity = this.identity;
    if (
      identity === null
      || response.sessionId !== identity.sessionId
      || response.topologyVersion !== identity.topologyVersion
    ) {
      return;
    }
    const pending = this.pending.get(response.sequence);
    if (pending === undefined) {
      return;
    }
    this.pending.delete(response.sequence);
    pending.watchdog.complete();
    if (response.type === "protocol-error") {
      pending.reject(createFactorioDenseProtocolError(response));
      return;
    }
    if (
      response.protocolVersion !== FACTORIO_DENSE_SIMULATION_PROTOCOL_VERSION
    ) {
      pending.reject(new Error("Dense worker response identity mismatch."));
      return;
    }
    pending.resolve(response);
  };

  private readonly handleError = (event: ErrorEvent): void => {
    this.rejectAll(new Error(`Dense simulation worker crashed: ${event.message || "Unknown error"}`));
  };

  private request<TType extends FactorioDenseWorkerResponse["type"]>(
    request: FactorioDenseWorkerRequest,
    expectedType: TType,
  ): Promise<Extract<FactorioDenseWorkerResponse, { readonly type: TType }>> {
    return this.requestAny(request).then((response) => {
      if (response.type !== expectedType) {
        throw new Error(`Unexpected dense worker response "${response.type}".`);
      }
      return response as Extract<FactorioDenseWorkerResponse, { readonly type: TType }>;
    });
  }

  private requestAny(request: FactorioDenseWorkerRequest): Promise<FactorioDenseWorkerResponse> {
    return new Promise((resolve, reject) => {
      const timeoutMs = request.type === "initialize-session"
        ? FACTORIO_DENSE_INITIALIZE_TIMEOUT_MS
        : FACTORIO_DENSE_RPC_TIMEOUT_MS;
      const createDiagnostic = (activeElapsedMs: number): Readonly<Record<string, unknown>> => ({
        operation: request.type,
        sessionId: request.sessionId,
        topologyVersion: request.topologyVersion,
        sequence: request.sequence,
        activeElapsedMs: Math.round(activeElapsedMs),
      });
      const watchdog = new ActiveTimeWatchdog({
        slowWarningMs: FACTORIO_DENSE_RPC_SLOW_WARNING_MS,
        timeoutMs,
        initiallyActive: this.isPageActive(),
        onSlow: (activeElapsedMs) => {
          logger.warn("Dense worker RPC is slow.", createDiagnostic(activeElapsedMs));
        },
        onTimeout: (activeElapsedMs) => {
          const pending = this.pending.get(request.sequence);
          if (pending === undefined) return;
          this.pending.delete(request.sequence);
          const diagnostic = createDiagnostic(activeElapsedMs);
          logger.error("Dense worker RPC timed out.", diagnostic);
          pending.reject(new Error(
            `Dense worker request "${request.type}" timed out after ${Math.round(activeElapsedMs)}ms.`,
          ));
        },
      });
      this.pending.set(request.sequence, { resolve, reject, watchdog });
      try {
        this.worker.postMessage(request);
      } catch (error) {
        watchdog.complete();
        this.pending.delete(request.sequence);
        reject(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  private createIdentity(): FactorioDenseProtocolIdentity {
    const identity = this.identity;
    if (identity === null) {
      throw new Error("Dense engine bridge is not initialized.");
    }
    const sequence = this.nextSequence;
    this.nextSequence += 1;
    return {
      protocolVersion: FACTORIO_DENSE_SIMULATION_PROTOCOL_VERSION,
      sessionId: identity.sessionId,
      topologyVersion: identity.topologyVersion,
      sequence,
    };
  }

  private rejectAll(error: Error): void {
    for (const pending of this.pending.values()) {
      pending.watchdog.complete();
      pending.reject(error);
    }
    this.pending.clear();
  }

  private isPageActive(): boolean {
    return typeof document === "undefined" || document.visibilityState === "visible";
  }
}

export function releaseFactorioDenseResponseBuffers(response: FactorioDenseWorkerResponse): ArrayBuffer[] {
  if (response.type === "topology-ready") {
    return [...collectFactorioDenseFrameTransferables(response.initialDelta)];
  }
  if (response.type === "frame-delta" || response.type === "presentation-checkpoint") {
    return [...collectFactorioDenseFrameTransferables(response.delta)];
  }
  // AI-REMOVED 2026-09-17:
  // Reason: Dense 不再产生区域 Epoch 响应及其中间帧缓冲。
  // Trigger: 区域模式已使用普通 frame-delta / presentation-checkpoint。
  // Evidence: FactorioDenseWorkerResponse 已移除 regional-epoch-* variants。
  // Replacement: 上方统一帧响应分支。
  // Risk: Low。
  // Human Review: Required
  //
  // Original code:
  // if (response.type === "regional-epoch-prepared") {
  //   return response.intermediateDeltas.flatMap((delta) => [
  //     ...collectFactorioDenseFrameTransferables(delta),
  //   ]);
  // }
  // if (response.type === "regional-epoch-finalized") {
  //   return [...collectFactorioDenseFrameTransferables(response.delta)];
  // }
  return [];
}

function createFactorioDenseProtocolError(
  response: Extract<FactorioDenseWorkerResponse, { readonly type: "protocol-error" }>,
): Error {
  return new Error(`Dense simulation protocol ${response.code}: ${response.message}`);
}

/*
 * AI-REMOVED 2026-09-17:
 * Reason: FactorioDenseEngineBridge 不再暴露多 Worker 区域仓库 Epoch RPC，也不再接受区域仓库初始化配置。
 * Trigger: 用户要求 Dense 多基地使用一份复合拓扑、一个 Worker 和一个共享仓库。
 * Evidence: FactorioDenseSimulationController 只调用 initialize/advance/checkpoint/buffer/command；FactorioDenseWorkerRequest 已移除旧消息。
 * Replacement: initialize(topology + presentationDeviceIds), advanceToTick, ensureBufferedThrough
 * Risk: Low；Legacy Bridge 仍保留独立区域协议。
 * Human Review: Required
 * AI-CORRECTION 2026-09-18: initialize 现可额外携带 operatingStatusDeviceIds，只投影暗管联动所需的远端设备状态。
 *
 * Original code:
import type { RegionalWarehouseOutletTable } from "../regional";

readonly regional?: {
  readonly baseId: string;
  readonly table: RegionalWarehouseOutletTable;
  readonly initialWarehouseCounts: Readonly<Record<string, number>>;
  readonly captureIntermediateFrames: boolean;
};

prepareRegionalEpoch(
  epochNumber: number,
): Promise<Extract<FactorioDenseWorkerResponse, { readonly type: "regional-epoch-prepared" }>>;
applyRegionalGrant(
  epochNumber: number,
  grantedOutletIds: readonly string[],
): Promise<Extract<FactorioDenseWorkerResponse, { readonly type: "regional-grant-applied" }>>;
finalizeRegionalEpoch(
  epochNumber: number,
  nextWarehouseCounts: Readonly<Record<string, number>>,
): Promise<Extract<FactorioDenseWorkerResponse, { readonly type: "regional-epoch-finalized" }>>;

...(options.regional === undefined ? {} : { regional: options.regional }),

// LocalFactorioDenseEngineBridge:
public prepareRegionalEpoch(
  epochNumber: number,
): Promise<Extract<FactorioDenseWorkerResponse, { readonly type: "regional-epoch-prepared" }>> {
  return Promise.resolve(this.expectResponse(this.runtime.handleRequest({
    ...this.createIdentity(),
    type: "prepare-regional-epoch",
    epochNumber,
  }), "regional-epoch-prepared"));
}

public applyRegionalGrant(
  epochNumber: number,
  grantedOutletIds: readonly string[],
): Promise<Extract<FactorioDenseWorkerResponse, { readonly type: "regional-grant-applied" }>> {
  return Promise.resolve(this.expectResponse(this.runtime.handleRequest({
    ...this.createIdentity(),
    type: "apply-regional-grant",
    epochNumber,
    grantedOutletIds,
  }), "regional-grant-applied"));
}

public finalizeRegionalEpoch(
  epochNumber: number,
  nextWarehouseCounts: Readonly<Record<string, number>>,
): Promise<Extract<FactorioDenseWorkerResponse, { readonly type: "regional-epoch-finalized" }>> {
  return Promise.resolve(this.expectResponse(this.runtime.handleRequest({
    ...this.createIdentity(),
    type: "finalize-regional-epoch",
    epochNumber,
    nextWarehouseCounts,
  }), "regional-epoch-finalized"));
}

// BrowserFactorioDenseEngineBridge:
public prepareRegionalEpoch(
  epochNumber: number,
): Promise<Extract<FactorioDenseWorkerResponse, { readonly type: "regional-epoch-prepared" }>> {
  return this.request({
    ...this.createIdentity(),
    type: "prepare-regional-epoch",
    epochNumber,
  }, "regional-epoch-prepared");
}

public applyRegionalGrant(
  epochNumber: number,
  grantedOutletIds: readonly string[],
): Promise<Extract<FactorioDenseWorkerResponse, { readonly type: "regional-grant-applied" }>> {
  return this.request({
    ...this.createIdentity(),
    type: "apply-regional-grant",
    epochNumber,
    grantedOutletIds,
  }, "regional-grant-applied");
}

public finalizeRegionalEpoch(
  epochNumber: number,
  nextWarehouseCounts: Readonly<Record<string, number>>,
): Promise<Extract<FactorioDenseWorkerResponse, { readonly type: "regional-epoch-finalized" }>> {
  return this.request({
    ...this.createIdentity(),
    type: "finalize-regional-epoch",
    epochNumber,
    nextWarehouseCounts,
  }, "regional-epoch-finalized");
}
 */
