import { runInAction } from "mobx";
import type { GameBlueprintExportResult } from "@/shared/game-blueprint-export";
import { buildLaunchBridgeUrl } from "../../shared/launch";
import type { AppHost } from "../host";
import {
  embedError,
  parseBlueprintEmbedOptions,
  type BlueprintEmbedOptions,
  type EmbedLayoutPosition,
} from "./blueprint-source";

export const BLUEPRINT_EMBED_CHANNEL = "industrial-planner:blueprint";

export interface BlueprintEmbedRegionControl {
  get(): boolean;
  set(show: boolean): void;
}

export interface BlueprintEmbedReportErrorOptions {
  readonly requestId?: string;
  readonly exportStarted?: boolean;
}

export interface BlueprintExportBridge {
  reportExportResult(result: GameBlueprintExportResult): void;
  reportError(error: unknown): void;
  dispose(): void;
}

interface NormalizedBridgeError {
  readonly code: string;
  readonly message: string;
}

function normalizeBridgeError(error: unknown): NormalizedBridgeError {
  const code = error !== null && typeof error === "object" && "code" in error && typeof error.code === "string"
    ? error.code : "LOAD_FAILED";
  return { code, message: error instanceof Error ? error.message : "蓝图加载失败。" };
}

function createParentChannelSession(
  target: Window,
  onMessage: (input: Record<string, unknown>) => void,
) {
  let parentOrigin: string | null = null;
  let disposed = false;

  const listener = (event: MessageEvent) => {
    if (disposed || target.parent === target || !target.parent || event.source !== target.parent || event.origin === "null" || !event.origin) return;
    if (parentOrigin !== null && event.origin !== parentOrigin) return;
    const message: unknown = event.data;
    if (message === null || typeof message !== "object" || Array.isArray(message)) return;
    const input = message as Record<string, unknown>;
    if (input.channel !== BLUEPRINT_EMBED_CHANNEL || input.version !== 1) return;
    if (input.type === "connect") {
      parentOrigin = event.origin;
    }
    onMessage(input);
  };

  target.addEventListener("message", listener);

  return {
    isDisposed: () => disposed,
    isConnected: () => parentOrigin !== null,
    send(type: string, extra: Record<string, unknown> = {}) {
      if (!disposed && parentOrigin !== null) {
        target.parent.postMessage({ channel: BLUEPRINT_EMBED_CHANNEL, version: 1, type, ...extra }, parentOrigin);
      }
    },
    dispose() {
      disposed = true;
      target.removeEventListener("message", listener);
    },
  };
}

export function applyBlueprintEmbedSettings(app: AppHost, options: Pick<BlueprintEmbedOptions, "view" | "animations">): void {
  runInAction(() => {
    app.internalState.settings.gameUseBlueprintStyleDeviceImages = options.view === "blueprint";
    app.internalState.settings.gamePlayDeviceAnimations = options.animations;
    app.internalState.settings.showGrassBackground = options.view === "3d-top";
    app.internalState.settings.gameAlwaysShowGridLines = options.view === "blueprint";
  });
}

/** 仅连接直接父页，用于专用官方蓝图导出页。 */
export function createBlueprintExportBridge(target: Window = window): BlueprintExportBridge {
  let cachedResult: GameBlueprintExportResult | null = null;
  let cachedError: NormalizedBridgeError | null = null;

  const sendExportResult = (result: GameBlueprintExportResult) => {
    session.send("exportResult", { blueprint: result.blueprint, issues: result.issues });
  };

  const session = createParentChannelSession(target, (input) => {
    if (input.type !== "connect") return;
    if (cachedResult !== null) {
      sendExportResult(cachedResult);
    } else if (cachedError !== null) {
      session.send("error", { error: cachedError });
    }
  });

  return {
    reportExportResult(result: GameBlueprintExportResult) {
      if (session.isDisposed() || cachedResult !== null || cachedError !== null) return;
      cachedResult = { blueprint: result.blueprint, issues: result.issues };
      sendExportResult(cachedResult);
    },
    reportError(error: unknown) {
      if (session.isDisposed() || cachedResult !== null || cachedError !== null) return;
      cachedError = normalizeBridgeError(error);
      session.send("error", { error: cachedError });
    },
    dispose() {
      session.dispose();
    },
  };
}

/** 仅连接直接父页，Host 仍是状态和动作的唯一所有者。 */
export function createBlueprintEmbedBridge(target: Window = window) {
  let app: AppHost | null = null;
  let readLayout: (() => readonly EmbedLayoutPosition[]) | undefined;
  let regionControl: BlueprintEmbedRegionControl | undefined;
  let failure: { error: NormalizedBridgeError; exportStarted?: boolean } | null = null;
  let cachedExportResult: GameBlueprintExportResult | null = null;
  let queue: Promise<void> = Promise.resolve();
  let pending = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  let starting: Promise<void> | null = null;

  let lastHref: string | undefined;
  let cachedLaunchUrl: string | undefined;
  const readLaunchUrl = (): string | undefined => {
    let href: string | undefined;
    try {
      href = target.location?.href;
    } catch {
      return undefined;
    }
    if (typeof href !== "string" || href.length === 0) {
      return undefined;
    }
    if (href === lastHref) {
      return cachedLaunchUrl;
    }
    lastHref = href;
    try {
      const pageUrl = new URL(href);
      if (pageUrl.origin === "null") {
        cachedLaunchUrl = undefined;
        return undefined;
      }
      const options = parseBlueprintEmbedOptions(href);
      if (typeof options.blueprintUrl !== "string" || options.blueprintUrl.length === 0) {
        cachedLaunchUrl = undefined;
        return undefined;
      }
      cachedLaunchUrl = buildLaunchBridgeUrl(options.blueprintUrl, {
        baseUrl: pageUrl.origin,
      });
      return cachedLaunchUrl;
    } catch {
      cachedLaunchUrl = undefined;
      return undefined;
    }
  };

  const state = () => ({
    ready: app !== null,
    runningState: app?.workspace.simulation?.state.runningState ?? "stop",
    tickNumber: app?.workspace.simulation?.queries.getDocumentRuntimeStatus()?.tickNumber ?? null,
    view: app?.state.settings.gameUseBlueprintStyleDeviceImages ? "blueprint" : "3d-top",
    animations: app?.state.settings.gamePlayDeviceAnimations ?? false,
    showRegion: regionControl?.get() ?? false,
    viewport: app?.workspace.editor ? {
      center: { ...app.mainCanvas.view.state.center },
      gridSize: app.mainCanvas.view.state.gridSize,
    } : null,
  });
  const launchStatePayload = () => {
    const launchUrl = readLaunchUrl();
    return {
      state: state(),
      ...(launchUrl === undefined ? {} : { launchUrl }),
    };
  };
  const sendLayout = (movedIndex: number | null) => {
    if (app !== null && session.isConnected() && readLayout !== undefined) {
      session.send("layout", { movedIndex, layout: readLayout() });
    }
  };
  const sendExportResult = (result: GameBlueprintExportResult) => {
    session.send("exportResult", { blueprint: result.blueprint, issues: result.issues });
  };
  const reportError = (error: unknown, requestOrOptions?: string | BlueprintEmbedReportErrorOptions) => {
    if (session.isDisposed()) return;
    const options = typeof requestOrOptions === "string" ? { requestId: requestOrOptions } : requestOrOptions;
    const requestId = options?.requestId;
    const exportStarted = options?.exportStarted;
    const normalized = normalizeBridgeError(error);
    if (requestId === undefined) {
      failure = {
        error: normalized,
        ...(exportStarted === undefined ? {} : { exportStarted }),
      };
    }
    session.send("error", {
      error: normalized,
      ...(requestId === undefined ? {} : { requestId }),
      ...(exportStarted === undefined ? {} : { exportStarted }),
    });
  };
  const reportExportResult = (result: GameBlueprintExportResult) => {
    if (session.isDisposed() || cachedExportResult !== null) return;
    cachedExportResult = { blueprint: result.blueprint, issues: result.issues };
    sendExportResult(cachedExportResult);
  };
  const play = async () => {
    const simulation = app?.workspace.simulation;
    if (!simulation) throw embedError("NOT_READY", "蓝图尚未就绪。");
    if (simulation.engineKind === null) throw embedError("SIMULATION_FAILED", "此地图尚未配置仿真引擎。");
    if (simulation.state.runningState === "pause") simulation.actions.resume();
    else if (starting !== null) await starting;
    else if (simulation.state.runningState === "stop") {
      starting = simulation.actions.start();
      try { await starting; } finally { starting = null; }
    }
    if (!session.isDisposed() && simulation.state.runningState !== "start") throw embedError("SIMULATION_FAILED", "仿真未能启动，请检查蓝图运行条件。");
  };
  const execute = async (message: Record<string, unknown>) => {
    if (!app) throw embedError("NOT_READY", "蓝图尚未就绪。");
    const invalid = () => embedError("INVALID_COMMAND", "控制命令或参数无效。");
    switch (message.command) {
      case "start": await play(); break;
      case "pause":
        if (starting !== null) await starting;
        if (!session.isDisposed()) app.workspace.simulation?.actions.pause();
        break;
      case "setView":
        if (message.value !== "3d-top" && message.value !== "blueprint") throw invalid();
        applyBlueprintEmbedSettings(app, { view: message.value, animations: app.state.settings.gamePlayDeviceAnimations });
        break;
      case "setAnimations":
        if (typeof message.value !== "boolean") throw invalid();
        applyBlueprintEmbedSettings(app, {
          view: app.state.settings.gameUseBlueprintStyleDeviceImages ? "blueprint" : "3d-top", animations: message.value,
        });
        break;
      case "setShowRegion":
        if (typeof message.value !== "boolean") throw invalid();
        regionControl?.set(message.value);
        break;
      case "zoom":
        if (typeof message.step !== "number" || !Number.isFinite(message.step) || Math.abs(message.step) > 12) throw invalid();
        app.mainCanvas.view.actions.zoom(message.step);
        break;
      case "pan":
        if (typeof message.dx !== "number" || !Number.isFinite(message.dx) || Math.abs(message.dx) > 10_000
          || typeof message.dy !== "number" || !Number.isFinite(message.dy) || Math.abs(message.dy) > 10_000) throw invalid();
        app.mainCanvas.view.actions.moveViewportByClientPixelVector({
          startClientPixel: { x: 0, y: 0 }, endClientPixel: { x: message.dx, y: message.dy },
        });
        break;
      default: throw invalid();
    }
  };
  const session = createParentChannelSession(target, (input) => {
    if (input.type === "connect") {
      session.send(app ? "ready" : "state", launchStatePayload());
      sendLayout(null);
      if (failure) session.send("error", failure);
      if (cachedExportResult) sendExportResult(cachedExportResult);
      return;
    }
    if (!session.isConnected() || input.type !== "command" || typeof input.requestId !== "string"
      || !input.requestId || input.requestId.length > 128) return;
    const requestId = input.requestId;
    if (pending >= 32) {
      reportError(embedError("BUSY", "待处理命令过多，请稍后重试。"), requestId);
      return;
    }
    pending += 1;
    queue = queue.then(async () => {
      if (session.isDisposed()) return;
      try {
        await execute(input);
        session.send("result", { requestId, state: state() });
      } catch (error) { reportError(error, requestId); }
    }).finally(() => { pending -= 1; });
  });

  return {
    attach(host: AppHost, getLayout?: () => readonly EmbedLayoutPosition[], region?: BlueprintEmbedRegionControl) {
      if (session.isDisposed()) return;
      app = host;
      readLayout = getLayout;
      regionControl = region;
      failure = null;
      session.send("ready", launchStatePayload());
      sendLayout(null);
      if (timer === undefined) timer = setInterval(() => session.send("state", launchStatePayload()), 500);
    },
    play,
    reportError,
    reportExportResult,
    reportLayoutChange(movedIndex: number) {
      sendLayout(movedIndex);
    },
    reportSupplyUrl(url: string) {
      session.send("supplyUrl", { url });
    },
    dispose() {
      session.dispose();
      clearInterval(timer);
      app = null;
      readLayout = undefined;
      regionControl = undefined;
    },
  };
}
