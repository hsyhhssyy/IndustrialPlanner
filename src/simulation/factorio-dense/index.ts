export {
  FACTORIO_DENSE_INDEX_NONE,
  FACTORIO_DENSE_SIMULATION_PROTOCOL_VERSION,
  compileFactorioDenseTopologyLayout,
  createFactorioDenseTopologyDictionary,
  createFactorioDenseTopologyLookup,
  type FactorioDenseTopologyDictionary,
  type FactorioDenseTopologyLayout,
  type FactorioDenseTopologyLookup,
} from "./factorio-dense-topology";
export { FactorioDenseIndexSet } from "./factorio-dense-index-set";
export { FactorioDenseRuntimeState } from "./factorio-dense-runtime-state";
export {
  FactorioDenseSimulationKernel,
  type FactorioDenseKernelTickResult,
  type FactorioDenseKernelTransferBatch,
} from "./factorio-dense-simulation-kernel";
export { FactorioDenseFrameEmitter } from "./factorio-dense-frame-emitter";
// AI-REMOVED 2026-09-09:
// Reason: 按仿真引擎与状态所有权重组，原实现迁入明确的职责模块。
// Trigger: 用户授权抽离 dense / legacy 公共接口并重组 legacy。
// Evidence: 两个 Host 共用契约与投影，旧入口混合查询、Worker bridge 和 legacy 控制状态。
// Replacement: src/tests/simulation/factorio-dense-regional-base-port.ts
// Risk: 异步生命周期和查询语义需由双引擎回归验证。
// Human Review: Required
//
// Original code:
// export {
//   FactorioDenseLocalRegionalBasePort,
//   type FactorioDenseLocalRegionalBasePortOptions,
// } from "./factorio-dense-regional-base-port";

// AI-REMOVED 2026-09-17:
// Reason: Dense 不再公开多 Worker 区域 Session；区域合图完全封装在 Dense Host 内部。
// Trigger: 用户要求 Dense 多基地共享同一 Worker 与仓库。
// Evidence: createFactorioDenseSimulationHost 是唯一生产入口，内部使用 createFactorioDenseRegionalDocument。
// Replacement: createFactorioDenseSimulationHost
// Risk: Low；仓库内无活动调用方。
// Human Review: Required
//
// Original code:
// export {
//   FactorioDenseRegionalSimulationSession,
//   type FactorioDenseRegionalBaseInput,
//   type FactorioDenseRegionalCommittedEpoch,
// } from "./factorio-dense-regional-session";
export { FactorioDenseWorkerRuntime } from "./factorio-dense-worker-runtime";
export {
  createFactorioDenseEngineBridge,
  releaseFactorioDenseResponseBuffers,
  type FactorioDenseEngineBridge,
  type FactorioDenseEngineSessionIdentity,
} from "./factorio-dense-engine-bridge";
export {
  FactorioDenseFrameDeltaEncoder,
  FactorioDenseProjectionStore,
  FRAME_STATUS_INITIAL,
  FRAME_STATUS_RUNNING,
  WAREHOUSE_CLEARED,
  WAREHOUSE_PATCHED,
  WAREHOUSE_UNCHANGED,
  collectFactorioDenseFrameTransferables,
  type FactorioDenseFrameDelta,
  type FactorioDenseProjectionReadModel,
} from "./factorio-dense-frame-delta";
export {
  FactorioDenseMessageSequenceGate,
  collectFactorioDenseTopologyTransferables,
  type FactorioDenseProtocolIdentity,
  type FactorioDenseWorkerCommand,
  type FactorioDenseWorkerRequest,
  type FactorioDenseWorkerResponse,
} from "./factorio-dense-worker-protocol";

export { createFactorioDenseSimulationHost } from "./host";
export { createFactorioDenseBlueprintEngine } from "./blueprint-engine";
