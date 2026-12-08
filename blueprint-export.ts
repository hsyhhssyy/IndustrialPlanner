import type { RegistryContract } from "./src/domain/registry/registry-contract";
import {
  EMBED_BLUEPRINT_TIMEOUT_MS,
  createBlueprintExportBridge,
  fetchEmbedNativeBlueprintInput,
  parseBlueprintExportUrl,
  runOfficialBlueprintExport,
  type OfficialBlueprintExportWorkerLike,
} from "./src/app/embed";
import { createRegistryContract } from "./src/registry";

export interface StartBlueprintExportPageOptions {
  readonly target?: Window;
  readonly href?: string;
  readonly createWorker?: () => OfficialBlueprintExportWorkerLike;
  readonly registry?: RegistryContract;
  readonly timeoutMs?: number;
}

export interface BlueprintExportPageSession {
  readonly done: Promise<void>;
  dispose(): void;
}

let cachedBuiltinRegistry: RegistryContract | undefined;

function getBuiltinRegistry(): RegistryContract {
  cachedBuiltinRegistry ??= createRegistryContract();
  return cachedBuiltinRegistry;
}

export function startBlueprintExportPage(
  options: StartBlueprintExportPageOptions = {},
): BlueprintExportPageSession {
  const target = options.target ?? window;
  const href = options.href ?? target.location.href;
  const timeoutMs = options.timeoutMs ?? EMBED_BLUEPRINT_TIMEOUT_MS;
  // 先安装父页握手监听，确保早期或即刻到达的 connect 消息不会丢失。
  const bridge = createBlueprintExportBridge(target);
  const abort = new AbortController();
  let disposed = false;

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    abort.abort();
    bridge.dispose();
    target.removeEventListener("pagehide", onPageHide);
  };

  const onPageHide = (event: PageTransitionEvent) => {
    if (!event.persisted) dispose();
  };

  target.addEventListener("pagehide", onPageHide);

  const done = (async () => {
    try {
      const blueprintUrl = parseBlueprintExportUrl(href);
      const input = await fetchEmbedNativeBlueprintInput(blueprintUrl, abort.signal, timeoutMs);
      if (disposed || abort.signal.aborted) return;
      const result = await runOfficialBlueprintExport({
        input,
        registry: options.registry,
        signal: abort.signal,
        createWorker: options.createWorker,
        getFallbackRegistry: () => options.registry ?? getBuiltinRegistry(),
      });
      if (disposed || abort.signal.aborted) return;
      bridge.reportExportResult(result);
    } catch (error) {
      if (disposed || abort.signal.aborted) return;
      bridge.reportError(error);
    }
  })();

  return { done, dispose };
}

if (typeof window !== "undefined" && typeof document !== "undefined" && document.getElementById("blueprint-export-root") !== null) {
  const session = startBlueprintExportPage();
  if (import.meta.hot) {
    import.meta.hot.dispose(() => session.dispose());
  }
}
