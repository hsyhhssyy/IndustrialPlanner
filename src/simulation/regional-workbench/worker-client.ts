import type { RegistryContract } from "@/domain/registry";
import { snapshotRegistryForWorker } from "@/shared/registry/registry-snapshot";
import { attachWorkerRuntime, type WorkerRuntimeAttachment } from "@/shared/worker/attach-worker-runtime";
import type { RegionalWorkerRequest, RegionalWorkerResponse } from "./worker-runtime";

export function createRegionalWorkerClient(registry: RegistryContract) {
  const worker = new Worker(new URL("../simulation-worker.ts", import.meta.url), { type: "module" });
  let failure: Error | null = null;
  let pending: {
    readonly resolve: (response: RegionalWorkerResponse) => void;
    readonly reject: (error: Error) => void;
  } | null = null;

  function fail(error: Error): void {
    failure = error;
    const request = pending;
    pending = null;
    request?.reject(error);
  }

  let attachment: WorkerRuntimeAttachment;
  try {
    attachment = attachWorkerRuntime(worker, "simulation", {
      registrySnapshot: snapshotRegistryForWorker(registry),
      onFault: (fault) => fail(new Error(fault.message)),
    });
  } catch (error) {
    worker.terminate();
    throw error;
  }

  worker.onmessage = (event: MessageEvent<RegionalWorkerResponse>) => {
    const response = event.data;
    const request = pending;
    if (request === null || response.type !== "regional-state") return;
    pending = null;
    request.resolve(response);
  };
  worker.onerror = (event) => fail(new Error(event.message || "Regional simulation worker failed."));
  worker.onmessageerror = () => fail(new Error("Invalid regional simulation worker response."));

  return {
    // 每次播放独占一个 Worker，宿主收到回复后才会发下一条推进请求。
    request(message: RegionalWorkerRequest): Promise<RegionalWorkerResponse> {
      if (failure !== null) return Promise.reject(failure);
      return new Promise((resolve, reject) => {
        pending = { resolve, reject };
        try {
          worker.postMessage(message);
        } catch (error) {
          fail(error instanceof Error ? error : new Error(String(error)));
        }
      });
    },
    dispose(): void {
      fail(new Error("Regional simulation session stopped."));
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      attachment.dispose();
      worker.terminate();
    },
  };
}
