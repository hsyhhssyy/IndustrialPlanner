import type { RegistryContract } from "@/domain/registry/registry-contract";
import {
  exportGameBlueprint,
  type GameBlueprintExportResult,
} from "@/shared/game-blueprint-export";
import { snapshotRegistryForWorker } from "@/shared/registry/registry-snapshot";
import type { BlueprintEmbedReportErrorOptions } from "./message-bridge";

export interface OfficialBlueprintExportWorkerLike {
  postMessage(message: unknown): void;
  terminate(): void;
  addEventListener(type: "message", listener: (event: MessageEvent<unknown>) => void): void;
  addEventListener(type: "error", listener: (event: ErrorEvent) => void): void;
  addEventListener(type: "messageerror", listener: () => void): void;
  removeEventListener(type: "message", listener: (event: MessageEvent<unknown>) => void): void;
  removeEventListener(type: "error", listener: (event: ErrorEvent) => void): void;
  removeEventListener(type: "messageerror", listener: () => void): void;
}

export interface RunOfficialBlueprintExportOptions {
  readonly input: unknown;
  readonly registry?: RegistryContract;
  readonly signal?: AbortSignal;
  readonly createWorker?: () => OfficialBlueprintExportWorkerLike;
  readonly getFallbackRegistry?: () => RegistryContract | Promise<RegistryContract>;
}

export interface SingleBlueprintOfficialExportBridge {
  reportExportResult(result: GameBlueprintExportResult): void;
  reportError(error: unknown, options?: BlueprintEmbedReportErrorOptions): void;
}

export interface CreateSingleBlueprintOfficialExportControllerOptions {
  readonly href: string;
  readonly bridge: SingleBlueprintOfficialExportBridge;
  readonly createWorker?: () => OfficialBlueprintExportWorkerLike;
}

export interface SingleBlueprintOfficialExportController {
  readonly requested: boolean;
  readonly started: boolean;
  startIfEligible(options: {
    readonly rawNativeBlueprintInput?: unknown;
    readonly registry?: RegistryContract;
  }): boolean;
  reportStartupError(error: unknown): void;
  waitForIdle(): Promise<void>;
  dispose(): void;
}

function createExportExecutionFailedResult(error: unknown, fallbackMessage = "官方蓝图导出执行失败。"): GameBlueprintExportResult {
  const message = error instanceof Error && error.message.trim().length > 0 ? error.message : fallbackMessage;
  return {
    blueprint: null,
    issues: [{
      code: "EXPORT_EXECUTION_FAILED",
      severity: "error",
      message,
    }],
  };
}

function createAbortError(signal?: AbortSignal): unknown {
  if (signal?.reason !== undefined) return signal.reason;
  return new DOMException("官方蓝图导出已取消。", "AbortError");
}

function isGameBlueprintExportResult(value: unknown): value is GameBlueprintExportResult {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Partial<GameBlueprintExportResult>;
  return "blueprint" in candidate && Array.isArray(candidate.issues);
}

async function runFallbackExport(
  input: unknown,
  resolveRegistry: () => RegistryContract | Promise<RegistryContract>,
  signal?: AbortSignal,
): Promise<GameBlueprintExportResult> {
  try {
    const activeRegistry = await resolveRegistry();
    signal?.throwIfAborted();
    return exportGameBlueprint(input, activeRegistry);
  } catch (error) {
    signal?.throwIfAborted();
    return createExportExecutionFailedResult(error);
  }
}

export async function runOfficialBlueprintExport(
  options: RunOfficialBlueprintExportOptions,
): Promise<GameBlueprintExportResult> {
  const { input, registry, signal, createWorker, getFallbackRegistry } = options;
  signal?.throwIfAborted();

  const resolveFallback = registry !== undefined
    ? () => registry
    : getFallbackRegistry;

  let worker: OfficialBlueprintExportWorkerLike;
  if (createWorker !== undefined) {
    try {
      worker = createWorker();
    } catch (error) {
      return createExportExecutionFailedResult(error);
    }
  } else if (typeof Worker === "function") {
    try {
      worker = new Worker(new URL("../../../blueprint-export-worker.ts", import.meta.url), { type: "module" });
    } catch (error) {
      if (resolveFallback !== undefined) {
        return runFallbackExport(input, resolveFallback, signal);
      }
      return createExportExecutionFailedResult(error);
    }
  } else if (resolveFallback !== undefined) {
    return runFallbackExport(input, resolveFallback, signal);
  } else {
    return createExportExecutionFailedResult(new Error("当前环境不支持 Web Worker，无法执行官方蓝图导出。"));
  }

  return await new Promise<GameBlueprintExportResult>((resolve, reject) => {
    let settled = false;

    const cleanup = () => {
      signal?.removeEventListener("abort", onAbort);
      worker.removeEventListener("message", onMessage);
      worker.removeEventListener("error", onError);
      worker.removeEventListener("messageerror", onMessageError);
    };

    const finish = (result: GameBlueprintExportResult) => {
      if (settled) return;
      settled = true;
      cleanup();
      worker.terminate();
      resolve(result);
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      worker.terminate();
      reject(createAbortError(signal));
    };

    const onMessage = (event: MessageEvent<unknown>) => {
      if (!isGameBlueprintExportResult(event.data)) {
        finish(createExportExecutionFailedResult(new Error("官方蓝图导出 Worker 返回了无效结果。")));
        return;
      }
      finish(event.data);
    };

    const onError = (event: ErrorEvent) => {
      finish(createExportExecutionFailedResult(new Error(event.message || "官方蓝图导出 Worker 执行失败。")));
    };

    const onMessageError = () => {
      finish(createExportExecutionFailedResult(new Error("官方蓝图导出结果无法读取。")));
    };

    signal?.addEventListener("abort", onAbort, { once: true });
    worker.addEventListener("message", onMessage);
    worker.addEventListener("error", onError);
    worker.addEventListener("messageerror", onMessageError);

    try {
      const registrySnapshot = registry !== undefined ? snapshotRegistryForWorker(registry) : undefined;
      worker.postMessage({
        input,
        ...(registrySnapshot === undefined ? {} : { registrySnapshot }),
      });
    } catch (error) {
      finish(createExportExecutionFailedResult(error));
    }
  });
}

function isSingleBlueprintOfficialExportRequested(href: string): boolean {
  try {
    const params = new URL(href).searchParams;
    return params.get("embed") === "blueprint" && params.getAll("exportOfficial").includes("1");
  } catch {
    return false;
  }
}

export function createSingleBlueprintOfficialExportController(
  options: CreateSingleBlueprintOfficialExportControllerOptions,
): SingleBlueprintOfficialExportController {
  const requested = isSingleBlueprintOfficialExportRequested(options.href);
  const abortController = new AbortController();
  let started = false;
  let disposed = false;
  let pendingTask: Promise<void> = Promise.resolve();

  return {
    get requested() {
      return requested;
    },
    get started() {
      return started;
    },
    startIfEligible({ rawNativeBlueprintInput, registry }) {
      if (disposed || started || !requested || rawNativeBlueprintInput === undefined) {
        return false;
      }
      started = true;
      pendingTask = runOfficialBlueprintExport({
        input: rawNativeBlueprintInput,
        registry,
        signal: abortController.signal,
        createWorker: options.createWorker,
      }).then((result) => {
        if (!disposed && !abortController.signal.aborted) {
          options.bridge.reportExportResult(result);
        }
      }).catch(() => undefined);
      return true;
    },
    reportStartupError(error: unknown) {
      if (disposed) return;
      if (requested) {
        options.bridge.reportError(error, { exportStarted: started });
        return;
      }
      options.bridge.reportError(error);
    },
    waitForIdle() {
      return pendingTask;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      abortController.abort();
    },
  };
}
