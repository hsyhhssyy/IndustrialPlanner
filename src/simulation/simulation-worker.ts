import { createRegistryContract } from "@/registry";
import type { RegistryContract } from "@/domain/registry";
import { resolveSimulationEngineForBase } from "@/shared/simulation-engine";
import type { BlueprintWorkerRequest, BlueprintWorkerResponse } from "./blueprint";
import { BLUEPRINT_RUNNERS } from "./blueprint-runners";
import { installWorkerEndpoint } from "@/shared/worker/worker-endpoint";

import { FactorioDenseWorkerRuntime } from "./factorio-dense/factorio-dense-worker-runtime";
import { collectFactorioDenseFrameTransferables } from "./factorio-dense/factorio-dense-frame-delta";
import { type FactorioDenseWorkerRequest, type FactorioDenseWorkerResponse } from "./factorio-dense/factorio-dense-worker-protocol";
import { createRegionalWorkerRuntime, type RegionalWorkerRequest, type RegionalWorkerResponse } from "./regional-workbench/worker-runtime";

let registry: RegistryContract | undefined;
let runtime: FactorioDenseWorkerRuntime | undefined;
let regionalRuntime: ReturnType<typeof createRegionalWorkerRuntime> | undefined;
let blueprintAbortController: AbortController | null = null;
const workerScope = globalThis as unknown as {
  postMessage(response: FactorioDenseWorkerResponse | BlueprintWorkerResponse | RegionalWorkerResponse, transfer?: Transferable[]): void;
};

installWorkerEndpoint({
  workerKind: "simulation",
  handleMessage: async (event, registrySnapshot) => {
    const message = event.data as FactorioDenseWorkerRequest | BlueprintWorkerRequest | RegionalWorkerRequest;
    if (message.type === "cancel-blueprint") {
      blueprintAbortController?.abort();
      return;
    }
    const activeRegistry = registry ??= createRegistryContract(registrySnapshot);
    if (message.type === "run-blueprint") {
      if (blueprintAbortController !== null) throw new Error("Blueprint worker is already running.");
      const engineKind = resolveSimulationEngineForBase(activeRegistry.baseDefinitions, message.request.blueprint.baseId);
      if (engineKind !== "factorio-dense" || engineKind !== message.engineKind) {
        throw new Error("Blueprint worker base has no matching simulation engine.");
      }
      const controller = new AbortController();
      blueprintAbortController = controller;
      try {
        const report = await BLUEPRINT_RUNNERS[engineKind](
          activeRegistry, message.request, controller.signal, message.factorioDenseTickRate,
        );
        workerScope.postMessage({ type: "blueprint-completed", report });
      } catch (error) {
        workerScope.postMessage({
          type: "blueprint-rejected",
          message: error instanceof Error ? error.message : String(error),
        });
      } finally {
        blueprintAbortController = null;
      }
      return;
    }
    if (message.type === "regional-initialize" || message.type === "regional-advance") {
      regionalRuntime ??= createRegionalWorkerRuntime(activeRegistry);
      workerScope.postMessage(regionalRuntime(message));
      return;
    }
    runtime ??= new FactorioDenseWorkerRuntime(activeRegistry);
    const response = runtime.handleRequest(message);
    workerScope.postMessage(response, collectResponseTransferables(response));
  },
});

function collectResponseTransferables(response: FactorioDenseWorkerResponse): Transferable[] {
  if (response.type === "topology-ready") {
    return [...collectFactorioDenseFrameTransferables(response.initialDelta)];
  }
  if (response.type === "frame-delta" || response.type === "presentation-checkpoint") {
    return [...collectFactorioDenseFrameTransferables(response.delta), response.bufferIds.buffer];
  }
  // AI-REMOVED 2026-09-17:
  // Reason: Dense Worker 不再返回区域 Epoch 帧，区域合图使用普通帧与检查点响应。
  // Trigger: 用户要求 Dense 多基地使用单 Worker 与单共享仓库。
  // Evidence: FactorioDenseWorkerResponse 已移除 regional-epoch-* variants。
  // Replacement: 上方 frame-delta / presentation-checkpoint 分支。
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
  //   return [...collectFactorioDenseFrameTransferables(response.delta), response.bufferIds.buffer];
  // }
  return [];
}
