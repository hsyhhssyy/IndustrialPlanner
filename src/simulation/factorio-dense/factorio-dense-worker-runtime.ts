import type { RegistryContract } from "@/domain/registry/registry-contract";

import { FactorioDenseFrameEmitter } from "./factorio-dense-frame-emitter";
import { RecipeRandom } from "../recipe-selection";
// AI-REMOVED 2026-09-17:
// Reason: Dense Worker 不再为区域 Epoch 收集中间 FrameDelta。
// Trigger: 单复合 kernel 直接发布普通播放帧。
// Evidence: prepareRegionalEpoch 已归档。
// Replacement: FactorioDenseFrameEmitter.emitTick in advance
// Risk: Low。
// Human Review: Required
//
// Original code:
// import type { FactorioDenseFrameDelta } from "./factorio-dense-frame-delta";
import {
  FactorioDenseSimulationKernel,
  type FactorioDenseKernelCheckpoint,
} from "./factorio-dense-simulation-kernel";
import { compileFactorioDenseTopologyLayout, type FactorioDenseTopologyLayout } from "./factorio-dense-topology";
import type { CompiledSimulationTopology } from "../contracts";
import {
  FactorioDenseMessageSequenceGate,
  type FactorioDenseProtocolIdentity,
  type FactorioDenseWorkerCommand,
  type FactorioDenseWorkerRequest,
  type FactorioDenseWorkerResponse,
} from "./factorio-dense-worker-protocol";

interface FactorioDenseWorkerSession {
  readonly identity: Pick<FactorioDenseProtocolIdentity, "sessionId" | "topologyVersion">;
  readonly gate: FactorioDenseMessageSequenceGate;
  readonly kernel: FactorioDenseSimulationKernel;
  readonly recipeRandom: RecipeRandom;
  emitter: FactorioDenseFrameEmitter;
  topology: CompiledSimulationTopology;
  readonly layout: FactorioDenseTopologyLayout;
  readonly checkpoints: Map<number, FactorioDenseKernelCheckpoint>;
  runningState: "start" | "pause" | "stop";
  simulationSpeed: number;
}

// AI-REMOVED 2026-09-04:
// Reason: Dense standard tick rate 改为 2 TPS 后，固定 20 tick 不再等于一秒。
// Trigger: ST2-RQ-024 要求所有 tick/second 换算基于 topology.standardTickRate。
// Evidence: checkpoint 判断现直接使用 session.topology.standardTickRate。
// Replacement: FactorioDenseWorkerRuntime.advance 中的 topology rate 判断。
// Risk: Low
// Human Review: Required
//
// Original code:
// const FACTORIO_DENSE_CHECKPOINT_INTERVAL_TICKS = 20;
const FACTORIO_DENSE_MAX_CHECKPOINTS = 900;

export class FactorioDenseWorkerRuntime {
  private session: FactorioDenseWorkerSession | null = null;

  public constructor(private readonly registry: RegistryContract) {}

  public handleRequest(request: FactorioDenseWorkerRequest): FactorioDenseWorkerResponse {
    try {
      if (request.type === "initialize-session") {
        return this.initialize(request);
      }

      const session = this.requireSession(request);
      session.gate.accept(request);
      switch (request.type) {
        case "switch-tick-rate":
          return this.switchTickRate(session, request);
        case "advance-budget":
          return this.advance(session, request);
        case "command-batch":
          return this.applyCommands(session, request);
        case "request-presentation-checkpoint":
          return this.createCheckpoint(session, request);
        case "switch-presentation":
          return this.switchPresentation(session, request);
        case "ensure-buffered-through":
          return this.ensureBufferedThrough(session, request);
        case "release-buffers":
          return this.createCommandAck(session, request, request.sequence);
      }
    } catch (error) {
      return createProtocolError(request, error);
    }
  }

  public reset(): void {
    this.session = null;
  }

  private initialize(
    request: Extract<FactorioDenseWorkerRequest, { readonly type: "initialize-session" }>,
  ): Extract<FactorioDenseWorkerResponse, { readonly type: "topology-ready" }> {
    const previousSession = this.session;
    if (request.migration !== undefined) {
      if (previousSession === null) {
        throw new Error("Dense topology migration requires an active previous session.");
      }
      if (request.migration.baseTickNumber !== previousSession.kernel.tickNumber) {
        throw new Error(
          `Dense topology migration anchor ${request.migration.baseTickNumber} does not match current tick ${previousSession.kernel.tickNumber}.`,
        );
      }
    }
    const identity = {
      sessionId: request.sessionId,
      topologyVersion: request.topologyVersion,
    } as const;
    const gate = new FactorioDenseMessageSequenceGate(identity);
    gate.accept(request);
    const layout = compileFactorioDenseTopologyLayout(request.topology, this.registry);
    const recipeRandom = request.migration !== undefined && previousSession !== null
      ? previousSession.recipeRandom : new RecipeRandom();
    const kernel = new FactorioDenseSimulationKernel(request.topology, layout, this.registry, undefined, recipeRandom);
    if (request.migration !== undefined && previousSession !== null) {
      kernel.restoreMigratedRuntime(
        previousSession.kernel,
        request.migration.resetDeviceIds,
      );
      // AI-REMOVED 2026-09-20:
      // Reason: Dense migration 不再接受因当前基地变化产生的跨设备 ID 映射。
      // Trigger: ST2-RQ-036 以稳定规范执行身份和 switch-presentation 取代迁移补偿。
      // Evidence: createFactorioDenseRegionalDocument 对单/多基地均生成稳定基地作用域 ID。
      // Replacement: FactorioDenseWorkerRuntime.switchPresentation
      // Risk: Low
      // Human Review: Required
      //
      // Original code:
      // request.migration.previousDeviceIdByNextDeviceId,
    }
    kernel.setWarehouseCapacity(request.warehouseCapacity ?? null);
    kernel.setPowerMode(request.powerMode);
    kernel.setPowerConsumptionOverride(request.powerConsumptionOverride);
    const emitter = new FactorioDenseFrameEmitter(
      request.topology,
      layout,
      identity,
      request.presentationDeviceIds,
      request.operatingStatusDeviceIds,
    );
    const initialDelta = request.migration === undefined
      ? emitter.emitInitial(kernel)
      : emitter.emitCheckpoint(kernel);
    this.session = {
      identity,
      gate,
      kernel,
      recipeRandom,
      emitter,
      topology: request.topology,
      layout,
      checkpoints: new Map([[kernel.tickNumber, kernel.createCheckpoint()]]),
      runningState: request.migration === undefined
        ? "stop"
        : (previousSession?.runningState ?? "stop"),
      simulationSpeed: request.migration === undefined
        ? 1
        : (previousSession?.simulationSpeed ?? 1),
    };
    return {
      ...createResponseIdentity(request),
      type: "topology-ready",
      layout,
      initialDelta,
      runtimeRetainedStateCount: this.session.checkpoints.size,
    };
  }

  private advance(
    session: FactorioDenseWorkerSession,
    request: Extract<FactorioDenseWorkerRequest, { readonly type: "advance-budget" }>,
  ): Extract<FactorioDenseWorkerResponse, { readonly type: "frame-delta" | "presentation-checkpoint" }> {
    if (!Number.isSafeInteger(request.targetTickNumber) || request.targetTickNumber < 0) {
      throw new Error(`Dense target tick must be a non-negative safe integer; received ${request.targetTickNumber}.`);
    }
    if (!Number.isFinite(request.wallTimeBudgetMs) || request.wallTimeBudgetMs < 0) {
      throw new Error(`Dense wall-time budget must be finite and non-negative; received ${request.wallTimeBudgetMs}.`);
    }
    if (request.targetTickNumber < session.kernel.tickNumber) {
      throw new Error(
        `Dense runtime cannot advance backwards from ${session.kernel.tickNumber} to ${request.targetTickNumber}.`,
      );
    }
    if (request.targetTickNumber === session.kernel.tickNumber) {
      return {
        ...createResponseIdentity(request),
        type: "presentation-checkpoint",
        delta: session.emitter.emitCheckpoint(session.kernel),
        bufferIds: new Uint32Array(),
        runtimeRetainedStateCount: session.checkpoints.size,
      };
    }

    const startedAtMs = performance.now();
    const result = session.kernel.advanceToTick(request.targetTickNumber, (committed) => {
      if (committed.tickNumber % session.topology.standardTickRate === 0) {
        this.retainCheckpoint(session, session.kernel.createCheckpoint());
      }
    });
    if (result === null) {
      throw new Error("Dense runtime advance did not produce a committed tick.");
    }
    const delta = session.emitter.emitTick(session.kernel, result);
    return {
      ...createResponseIdentity(request),
      type: "frame-delta",
      delta,
      executionMs: Math.max(0.001, performance.now() - startedAtMs),
      bufferIds: new Uint32Array(),
      runtimeRetainedStateCount: session.checkpoints.size,
    };
  }

  private applyCommands(
    session: FactorioDenseWorkerSession,
    request: Extract<FactorioDenseWorkerRequest, { readonly type: "command-batch" }>,
  ): Extract<FactorioDenseWorkerResponse, { readonly type: "command-ack" }> {
    for (const command of request.commands) {
      this.applyCommand(session, command);
    }
    return this.createCommandAck(session, request, request.sequence);
  }

  private switchTickRate(
    session: FactorioDenseWorkerSession,
    request: Extract<FactorioDenseWorkerRequest, { readonly type: "switch-tick-rate" }>,
  ): Extract<FactorioDenseWorkerResponse, { readonly type: "presentation-checkpoint" }> {
    if (request.tickNumber !== session.kernel.tickNumber) {
      throw new Error("Dense tick rate switch anchor does not match the committed tick.");
    }
    session.kernel.switchStandardTickRate(request.standardTickRate);
    session.topology = session.kernel.topology;
    // 旧检查点的 tick 坐标和预测区间失效；保留当前完整状态作为新时间单位的恢复锚点。
    session.checkpoints.clear();
    session.checkpoints.set(session.kernel.tickNumber, session.kernel.createCheckpoint());
    return {
      ...createResponseIdentity(request),
      type: "presentation-checkpoint",
      delta: session.emitter.emitCheckpoint(session.kernel),
      bufferIds: new Uint32Array(),
      runtimeRetainedStateCount: session.checkpoints.size,
    };
  }

  /*
   * AI-REMOVED 2026-09-17:
   * Reason: Dense Worker 不再执行多 Worker 区域 Epoch、仓库授权与最终提交。
   * Trigger: 用户要求 Dense 区域模式使用单复合 kernel 和同一仓库。
   * Evidence: FactorioDenseWorkerRequest 已移除对应 RPC；区域模式通过普通 advance-budget 推进。
   * Replacement: FactorioDenseWorkerRuntime.advance
   * Risk: Low；Legacy Worker Runtime 保留自己的区域协议。
   * Human Review: Required
   *
   * Original code:
  private prepareRegionalEpoch(
    session: FactorioDenseWorkerSession,
    request: Extract<FactorioDenseWorkerRequest, { readonly type: "prepare-regional-epoch" }>,
  ): Extract<FactorioDenseWorkerResponse, { readonly type: "regional-epoch-prepared" }> {
    const intermediateDeltas: FactorioDenseFrameDelta[] = [];
    const prepared = session.kernel.prepareRegionalEpoch(
      request.epochNumber,
      session.captureIntermediateRegionalFrames
        ? (result) => intermediateDeltas.push(session.emitter.emitTick(session.kernel, result))
        : undefined,
    );
    return {
      ...createResponseIdentity(request),
      type: "regional-epoch-prepared",
      epochNumber: request.epochNumber,
      ...prepared,
      intermediateDeltas,
    };
  }

  private applyRegionalGrant(
    session: FactorioDenseWorkerSession,
    request: Extract<FactorioDenseWorkerRequest, { readonly type: "apply-regional-grant" }>,
  ): Extract<FactorioDenseWorkerResponse, { readonly type: "regional-grant-applied" }> {
    const applied = session.kernel.applyRegionalGrant(
      request.epochNumber,
      request.grantedOutletIds,
    );
    session.pendingRegionalGrant = applied;
    return {
      ...createResponseIdentity(request),
      type: "regional-grant-applied",
      epochNumber: request.epochNumber,
      tickNumber: applied.result.tickNumber,
      deposits: applied.deposits,
    };
  }

  private finalizeRegionalEpoch(
    session: FactorioDenseWorkerSession,
    request: Extract<FactorioDenseWorkerRequest, { readonly type: "finalize-regional-epoch" }>,
  ): Extract<FactorioDenseWorkerResponse, { readonly type: "regional-epoch-finalized" }> {
    const applied = session.pendingRegionalGrant;
    const phaseTicks = resolveRecipePhaseTicks(session.topology.standardTickRate);
    if (
      applied === null
      || phaseTicks === null
      || applied.result.tickNumber !== 1 + request.epochNumber * phaseTicks
    ) {
      throw new Error(`Dense regional epoch ${request.epochNumber} has no applied grant.`);
    }
    session.kernel.finalizeRegionalEpoch(request.epochNumber, request.nextWarehouseCounts);
    const delta = session.emitter.emitTick(session.kernel, applied.result);
    session.pendingRegionalGrant = null;
    this.retainCheckpoint(session, session.kernel.createCheckpoint());
    return {
      ...createResponseIdentity(request),
      type: "regional-epoch-finalized",
      epochNumber: request.epochNumber,
      tickNumber: delta.tickNumber,
      delta,
      bufferIds: new Uint32Array(),
      runtimeRetainedStateCount: session.checkpoints.size,
    };
  }
   */

  private applyCommand(session: FactorioDenseWorkerSession, command: FactorioDenseWorkerCommand): void {
    switch (command.type) {
      case "start":
      case "resume":
        session.runningState = "start";
        return;
      case "pause":
        session.runningState = "pause";
        return;
      case "stop":
        session.runningState = "stop";
        return;
      case "reset":
        this.reset();
        return;
      case "set-speed":
        if (!Number.isFinite(command.simulationSpeed) || command.simulationSpeed < 0) {
          throw new Error(`Dense simulation speed is invalid: ${command.simulationSpeed}.`);
        }
        session.simulationSpeed = command.simulationSpeed;
        return;
      case "set-power-mode":
        session.kernel.setPowerMode(command.powerMode);
        this.invalidateBufferedFuture(session);
        return;
      case "set-power-consumption-override":
        session.kernel.setPowerConsumptionOverride(command.powerConsumptionOverride);
        this.invalidateBufferedFuture(session);
        return;
      case "set-warehouse-capacity":
        if (session.kernel.setWarehouseCapacity(command.capacity)) {
          this.invalidateBufferedFuture(session);
        }
        return;
      case "set-warehouse-item-stock":
        if (session.runningState === "start" && session.kernel.setWarehouseItemStock(command.itemId, command.target)) {
          this.invalidateBufferedFuture(session);
        }
        return;
      case "patch-runtime-slot":
        session.kernel.patchRuntimeSlot(command.patch);
        this.invalidateBufferedFuture(session);
        return;
      case "reset-admission-counter":
        session.kernel.resetAdmissionCounter(command.reset);
        this.invalidateBufferedFuture(session);
        return;
    }
  }

  private createCheckpoint(
    session: FactorioDenseWorkerSession,
    request: Extract<FactorioDenseWorkerRequest, {
      readonly type: "request-presentation-checkpoint" | "switch-presentation";
    }>,
  ): Extract<FactorioDenseWorkerResponse, { readonly type: "presentation-checkpoint" }> {
    if (!Number.isSafeInteger(request.tickNumber) || request.tickNumber < 0) {
      throw new Error(`Dense checkpoint tick is invalid: ${request.tickNumber}.`);
    }
    const presentationKernel = request.tickNumber === session.kernel.tickNumber
      ? session.kernel
      : this.rebuildKernelAtTick(session, request.tickNumber);
    return {
      ...createResponseIdentity(request),
      type: "presentation-checkpoint",
      delta: session.emitter.emitCheckpoint(presentationKernel),
      bufferIds: new Uint32Array(),
      runtimeRetainedStateCount: session.checkpoints.size,
    };
  }

  private switchPresentation(
    session: FactorioDenseWorkerSession,
    request: Extract<FactorioDenseWorkerRequest, { readonly type: "switch-presentation" }>,
  ): Extract<FactorioDenseWorkerResponse, { readonly type: "presentation-checkpoint" }> {
    session.emitter = new FactorioDenseFrameEmitter(
      session.topology,
      session.layout,
      session.identity,
      request.presentationDeviceIds,
      request.operatingStatusDeviceIds,
    );
    return this.createCheckpoint(session, request);
  }

  private ensureBufferedThrough(
    session: FactorioDenseWorkerSession,
    request: Extract<FactorioDenseWorkerRequest, { readonly type: "ensure-buffered-through" }>,
  ): Extract<FactorioDenseWorkerResponse, { readonly type: "buffer-ready" }> {
    if (!Number.isSafeInteger(request.tickNumber) || request.tickNumber < 0) {
      throw new Error(`Dense buffer target tick is invalid: ${request.tickNumber}.`);
    }
    let bufferedThroughTickNumber = session.kernel.tickNumber;
    for (const tickNumber of session.checkpoints.keys()) {
      bufferedThroughTickNumber = Math.max(bufferedThroughTickNumber, tickNumber);
    }
    if (request.tickNumber > bufferedThroughTickNumber) {
      const bufferKernel = this.rebuildKernelAtTick(session, bufferedThroughTickNumber);
      bufferKernel.advanceToTick(request.tickNumber, (committed) => {
        if (committed.tickNumber % session.topology.standardTickRate === 0) {
          this.retainCheckpoint(session, bufferKernel.createCheckpoint());
        }
      });
      this.retainCheckpoint(session, bufferKernel.createCheckpoint());
      bufferedThroughTickNumber = request.tickNumber;
    }
    return {
      ...createResponseIdentity(request),
      type: "buffer-ready",
      bufferedThroughTickNumber,
      runtimeRetainedStateCount: session.checkpoints.size,
    };
  }

  private rebuildKernelAtTick(
    session: FactorioDenseWorkerSession,
    tickNumber: number,
  ): FactorioDenseSimulationKernel {
    let checkpoint = session.checkpoints.get(0);
    for (const [candidateTickNumber, candidate] of session.checkpoints) {
      if (
        candidateTickNumber <= tickNumber
        && (checkpoint === undefined || candidateTickNumber > checkpoint.tickNumber)
      ) {
        checkpoint = candidate;
      }
    }
    if (session.kernel.tickNumber <= tickNumber) {
      const current = session.kernel.createCheckpoint();
      if (checkpoint === undefined || current.tickNumber > checkpoint.tickNumber) {
        checkpoint = current;
      }
    }
    if (checkpoint === undefined) {
      throw new Error(`Dense checkpoint ${tickNumber} is outside retained history.`);
    }
    const kernel = new FactorioDenseSimulationKernel(session.topology, session.layout, this.registry, undefined, session.recipeRandom);
    kernel.restoreCheckpoint(checkpoint);
    kernel.advanceToTick(tickNumber);
    return kernel;
  }

  private retainCheckpoint(
    session: FactorioDenseWorkerSession,
    checkpoint: FactorioDenseKernelCheckpoint,
  ): void {
    session.checkpoints.set(checkpoint.tickNumber, checkpoint);
    while (session.checkpoints.size > FACTORIO_DENSE_MAX_CHECKPOINTS) {
      const oldestTickNumber = session.checkpoints.keys().next().value as number | undefined;
      if (oldestTickNumber === undefined) break;
      if (oldestTickNumber === 0 && session.checkpoints.size > 1) {
        const secondTickNumber = [...session.checkpoints.keys()][1];
        if (secondTickNumber === undefined) break;
        session.checkpoints.delete(secondTickNumber);
      } else {
        session.checkpoints.delete(oldestTickNumber);
      }
    }
  }

  private invalidateBufferedFuture(session: FactorioDenseWorkerSession): void {
    const currentTickNumber = session.kernel.tickNumber;
    for (const tickNumber of session.checkpoints.keys()) {
      if (tickNumber > currentTickNumber) {
        session.checkpoints.delete(tickNumber);
      }
    }
    session.checkpoints.set(currentTickNumber, session.kernel.createCheckpoint());
  }

  private createCommandAck(
    session: FactorioDenseWorkerSession,
    request: FactorioDenseWorkerRequest,
    acknowledgedRequestSequence: number,
  ): Extract<FactorioDenseWorkerResponse, { readonly type: "command-ack" }> {
    return {
      ...createResponseIdentity(request),
      type: "command-ack",
      acknowledgedRequestSequence,
      committedTickNumber: session.kernel.tickNumber,
    };
  }

  private requireSession(_request: FactorioDenseWorkerRequest): FactorioDenseWorkerSession {
    const session = this.session;
    if (session === null) {
      throw new Error("Dense worker session is not initialized.");
    }
    return session;
  }
}

function createResponseIdentity(request: FactorioDenseWorkerRequest): FactorioDenseProtocolIdentity {
  return {
    protocolVersion: request.protocolVersion,
    sessionId: request.sessionId,
    topologyVersion: request.topologyVersion,
    sequence: request.sequence,
  };
}

function createProtocolError(
  request: FactorioDenseWorkerRequest,
  error: unknown,
): Extract<FactorioDenseWorkerResponse, { readonly type: "protocol-error" }> {
  const message = error instanceof Error ? error.message : String(error);
  return {
    ...createResponseIdentity(request),
    type: "protocol-error",
    code: classifyProtocolError(message),
    message,
    failedRequestSequence: request.sequence,
  };
}

function classifyProtocolError(
  message: string,
): Extract<FactorioDenseWorkerResponse, { readonly type: "protocol-error" }>["code"] {
  if (message.includes("protocol version")) return "protocol-version";
  if (message.includes("session mismatch") || message.includes("not initialized")) {
    return "session-mismatch";
  }
  if (message.includes("topology version")) return "topology-version";
  if (message.includes("sequence gap")) return "sequence-gap";
  if (message.includes("invalid") || message.includes("must be")) return "invalid-payload";
  return "runtime-failure";
}
