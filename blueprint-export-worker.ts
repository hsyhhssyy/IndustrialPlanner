import type { RegistrySnapshot } from "./src/domain/registry/types/custom-registry";
import { createRegistryContract } from "./src/registry";
import {
  exportGameBlueprint,
  type GameBlueprintExportResult,
} from "./src/shared/game-blueprint-export";

export interface BlueprintExportWorkerRequest {
  readonly input: unknown;
  readonly registrySnapshot?: RegistrySnapshot;
}

const builtinRegistry = createRegistryContract();

const workerScope = globalThis as unknown as {
  onmessage: ((event: MessageEvent<BlueprintExportWorkerRequest>) => void) | null;
  postMessage(message: GameBlueprintExportResult): void;
};

workerScope.onmessage = (event) => {
  try {
    const request = event.data;
    const activeRegistry = request?.registrySnapshot !== undefined
      ? createRegistryContract(request.registrySnapshot)
      : builtinRegistry;
    workerScope.postMessage(exportGameBlueprint(request?.input, activeRegistry));
  } catch (error) {
    const message = error instanceof Error && error.message.trim().length > 0
      ? error.message
      : "官方蓝图导出执行失败。";
    workerScope.postMessage({
      blueprint: null,
      issues: [{
        code: "EXPORT_EXECUTION_FAILED",
        severity: "error",
        message,
      }],
    });
  }
};
