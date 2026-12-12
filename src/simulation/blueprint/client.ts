import type { RegistryContract } from "@/domain/registry/registry-contract";
import type { SimulationBlueprintRunRequest, SimulationBlueprintRunReport, SimulationEngineKind } from "@/domain/simulation";
import { snapshotRegistryForWorker } from "@/shared/registry/registry-snapshot";
import { attachWorkerRuntime, type WorkerRuntimeAttachment } from "@/shared/worker/attach-worker-runtime";
import { resolveSimulationEngineForBase } from "@/shared/simulation-engine";
import type { BlueprintWorkerRequest, BlueprintWorkerResponse } from "./protocol";

export type BlueprintRunner = (
  registry: RegistryContract,
  request: SimulationBlueprintRunRequest,
  signal?: AbortSignal,
  factorioDenseTickRate?: 2 | 4,
) => Promise<SimulationBlueprintRunReport>;

/** 工作台拥有独立验证任务的生命周期；停止或切换主场景不影响这些任务。 */
export class BlueprintExecutionClient {
  private readonly active = new Set<AbortController>();
  private disposed = false;

  constructor(
    private readonly registry: RegistryContract,
    private readonly workerMode: "auto" | "runtime",
    private readonly runners: Readonly<Record<"factorio-dense", BlueprintRunner>>,
    private readonly factorioDenseTickRate?: 2 | 4,
  ) {}

  async run(request: SimulationBlueprintRunRequest, signal?: AbortSignal): Promise<SimulationBlueprintRunReport> {
    if (this.disposed) throw new Error("Simulation host is disposed.");
    const engineKind = resolveSimulationEngineForBase(this.registry.baseDefinitions, request.blueprint.baseId);
    if (engineKind === null) throw new Error(`Blueprint base "${request.blueprint.baseId}" has no simulation engine.`);
    if (engineKind !== "factorio-dense") {
      throw new Error(`The simulation engine for blueprint base "${request.blueprint.baseId}" does not support independent blueprint execution.`);
    }
    if (request.engine !== undefined && request.engine.kind !== engineKind) {
      throw new Error(`Blueprint engine "${request.engine.kind}" does not match base engine "${engineKind}".`);
    }
    const snapshot = structuredClone(request);
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
    this.active.add(controller);
    try {
      return this.workerMode === "runtime" || typeof Worker === "undefined"
        ? await this.runners[engineKind](this.registry, snapshot, controller.signal, this.factorioDenseTickRate)
        : await this.runWorker(snapshot, engineKind, controller.signal);
    } finally {
      signal?.removeEventListener("abort", abort);
      this.active.delete(controller);
    }
  }

  dispose(): void {
    this.disposed = true;
    for (const controller of this.active) controller.abort();
  }

  private async runWorker(request: SimulationBlueprintRunRequest, engineKind: SimulationEngineKind, signal: AbortSignal): Promise<SimulationBlueprintRunReport> {
    const startedAt = performance.now();
    let worker: Worker | null = null;
    let attachment: WorkerRuntimeAttachment | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let cancelTimer: ReturnType<typeof setTimeout> | undefined;
    let abort = () => {};
    const stoppedReport = (status: SimulationBlueprintRunReport["status"], message: string): SimulationBlueprintRunReport => ({
      status, engineKind, simulationSeconds: 0, observationSeconds: 0,
      elapsedMs: performance.now() - startedAt, probes: [], inventorySamples: [], deviceStatuses: [],
      diagnostics: [{ severity: status === "failed" ? "error" : "warning", code: "blueprint-worker-interrupted", message }],
    });
    try {
      if (signal.aborted) return stoppedReport("cancelled", "Blueprint execution was cancelled before startup.");
      worker = new Worker(new URL("../simulation-worker.ts", import.meta.url), { type: "module" });
      return await new Promise<SimulationBlueprintRunReport>((resolve, reject) => {
        const finish = (report: SimulationBlueprintRunReport) => resolve(report);
        attachment = attachWorkerRuntime(worker!, "simulation", {
          registrySnapshot: snapshotRegistryForWorker(this.registry),
          onFault: (fault) => finish(stoppedReport("failed", fault.message)),
        });
        worker!.addEventListener("message", (event: MessageEvent<BlueprintWorkerResponse>) => {
          if (event.data.type === "blueprint-completed") finish(event.data.report);
          if (event.data.type === "blueprint-rejected") reject(new Error(event.data.message));
        });
        worker!.addEventListener("error", (event) => finish(stoppedReport("failed", event.message)));
        worker!.addEventListener("messageerror", () => finish(stoppedReport("failed", "Invalid blueprint worker response.")));
        const send = (message: BlueprintWorkerRequest) => worker!.postMessage(message);
        abort = () => {
          send({ type: "cancel-blueprint" });
          cancelTimer = setTimeout(() => finish(stoppedReport("cancelled", "Cancelled worker did not return a report.")), 1000);
        };
        signal.addEventListener("abort", abort, { once: true });
        timer = setTimeout(() => finish(stoppedReport("timeout", "Blueprint worker exceeded its wall-clock budget.")), request.maxWallTimeMs + 1000);
        send({ type: "run-blueprint", request, engineKind,
          factorioDenseTickRate: request.engine?.ticksPerSecond ?? this.factorioDenseTickRate });
        if (signal.aborted) abort();
      });
    } finally {
      clearTimeout(timer);
      clearTimeout(cancelTimer);
      signal.removeEventListener("abort", abort);
      // Promise 回调内赋值，清理时始终读取当前 attachment。
      (attachment as WorkerRuntimeAttachment | null)?.dispose();
      worker?.terminate();
    }
  }
}
