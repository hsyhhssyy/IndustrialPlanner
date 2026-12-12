import { mountCanvasSceneView, type CanvasInteractionController } from "@/app/canvas";
import type { SceneViewInput } from "@/domain/document/scene-view-input";
import type { SceneTimePolicy } from "@/domain/shared/scene-time";
import type { DragEvent } from "react";
import type { AppHost } from "@/app/host/app-host";
import type { LongPressState } from "@/app/input/gesture/adapter";
import type { GestureDiagnosticsSnapshot } from "@/app/input/gesture/diagnostics";
// AI-REMOVED 2026-09-12:
// Reason: CanvasPanel 不再读取领域状态中的运行时统计类型，性能诊断统一经 SimulationQuery 拉取。
// Trigger: 用户确认从公共 SimulationState contract 移除仿真计数。
// Evidence: SimulationRuntimeStatistics 已退役，getPerformanceDiagnostics 返回跨引擎统一读模型。
// Replacement: SimulationQuery.getPerformanceDiagnostics。
// Risk: Low。
// Human Review: Required
//
// Original code:
// import type { SimulationRuntimeStatistics } from "@/domain/simulation";
import { useViewportResizeAdapter } from "@/app/shell/canvas/viewport-resize-adapter";
import { SyncSaveIndicator } from "@/app/shell/layout/sync-save-indicator";
import { isTouchLandscapeScreenProfile } from "@/shared/browser/screen-profile";
import { resolveViewportRectFromWorldGridRect } from "@/shared/geometry/viewport-transform";
import { getRenderDiagnosticChannel, type RenderMemoryUsage } from "@/shared/render-diagnostics";
import { observer } from "mobx-react-lite";
import { useEffect, useId, useRef, useState } from "react";
// AI-REMOVED 2026-08-05:
// Reason: CanvasPanel 不再接收可交互的 topRightOverlay，避免 overlay 进入画布手势输入树。
// Trigger: 手机端折叠顶栏按钮的 pointer 被 CanvasPanel 捕获，导致 pointerup/click 无法到达按钮。
// Evidence: 真实触摸事件中 pointerdown 命中按钮后被 canvas-panel 的 document capture 拦截并重定向 pointerup。
// Replacement: WorkbenchApp 中与 CanvasPanel 并列的 workbench-floating-top-bar-controls。
// Risk: Low；WebDAV 保存状态与 FPS 仍由 CanvasPanel 内部独立渲染。
// Human Review: Required
//
// Original code:
// import type { KeyboardEvent, PointerEvent, ReactNode, WheelEvent } from "react";
import type { KeyboardEvent, PointerEvent, WheelEvent } from "react";
import styles from "@/app/shell/app-shell.module.scss";
import { cm } from "@/app/shell/shared/css-module-class";
// AI-REMOVED 2026-09-12:
// Reason: UI 不再从 timeline state 自行推导仿真缓存指标，避免 Dense 与 Legacy 语义分叉。
// Trigger: 用户要求所有仿真性能统计统一由 SimulationQuery 提供。
// Evidence: SimulationPerformanceDiagnosticsReadModel 已定义时间轴保留帧与生成速率。
// Replacement: SimulationQuery.getPerformanceDiagnostics。
// Risk: Low。
// Human Review: Required
//
// Original code:
// import {
//   calculateTimelineFrameRate,
//   countSavedTimelineFrames,
//   createTimelineFrameStatisticsSample,
//   type TimelineFrameStatisticsSample,
// } from "@/app/shell/canvas/timeline-frame-statistics";
import { preventTouchPointerCompatibilityMouseEvents } from "@/app/shell/shared/ui-shell-null-handlers";

// AI-CORRECTION 2026-09-12: 仿真指标改为统一 Query 读模型字段，FPS 仍由 UI 本地计数。
interface FpsSnapshot {
  fps: number;
  tps: number;
  targetTps: number;
  playbackBufferedFrameCount: number;
  runtimeRetainedStateCount: number;
  timelineRetainedFrameCount: number;
  timelineGeneratedFramePerSecond: number;
  memoryUsage?: RenderMemoryUsage;
}

function pollSimulationStats(appHost: AppHost): FpsSnapshot {
  const sim = appHost.workspace.simulation;
  const diagnostics = sim?.queries.getPerformanceDiagnostics();
  return {
    // fps 由 setInterval 回调中的 rAF 计数器填充，此处仅返回其他字段
    fps: 0,
    tps: diagnostics?.tickPerSecond ?? 0,
    targetTps: diagnostics?.targetTickPerSecond ?? 0,
    playbackBufferedFrameCount: diagnostics?.playbackBufferedFrameCount ?? 0,
    runtimeRetainedStateCount: diagnostics?.runtimeRetainedStateCount ?? 0,
    timelineRetainedFrameCount: diagnostics?.timelineRetainedFrameCount ?? 0,
    timelineGeneratedFramePerSecond: diagnostics?.timelineGeneratedFramePerSecond ?? 0,
  };
}

// AI-REMOVED 2026-08-05:
// Reason: CanvasPanel 的 topRightOverlay API 把普通 UI 错误纳入画布输入边界。
// Trigger: 折叠顶栏四个按钮在触摸设备上被 CanvasPanel setPointerCapture 接管。
// Evidence: topRightOverlay 是 CanvasPanel 中唯一由 Workbench 注入的可交互 ReactNode。
// Replacement: WorkbenchApp 中与 CanvasPanel 并列的 workbench-floating-top-bar-controls。
// Risk: Low
// Human Review: Required
//
// Original code:
// export const CanvasPanel = observer(function CanvasPanel({
//   appHost,
//   topRightOverlay,
// }: {
//   appHost: AppHost;
//   topRightOverlay?: ReactNode;
// }) {
export const CanvasPanel = observer(function CanvasPanel({ appHost, canvas = appHost.mainCanvas, scene, onDrop, scopedKeyboard = false, ariaLabel }: {
  appHost: AppHost;
  canvas?: CanvasInteractionController;
  scene?: { readonly input: SceneViewInput; readonly time: SceneTimePolicy };
  onDrop?: (event: DragEvent<HTMLElement>) => void;
  ariaLabel?: string;
  scopedKeyboard?: boolean;
}) {
  const t = appHost.actions.translate;
  const gestureAdapter = canvas.gestureAdapter;
  const gestureDiagnostics = appHost.gestureDiagnostics;
  const showGestureDiagnosticsWindow = canvas.canUseWorkbenchActions && appHost.state.settings.debugShowGestureDiagnosticsWindow;
  const showFps = canvas.canUseWorkbenchActions && appHost.state.settings.debugShowFps;
  const useCollapsedTopBarSavePosition = isTouchLandscapeScreenProfile(
    appHost.state.screenProfile,
  ) && appHost.state.workbench.topBarCollapsed;
  const rendererHostRef = useRef<HTMLDivElement | null>(null);
  const viewportSurfaceRef = useRef<HTMLDivElement | null>(null);
  const [, refreshBinding] = useState(0);
  const [sceneError, setSceneError] = useState<string | null>(null);
  const renderContainer = canvas.renderBinding?.container ?? null;
  const [longPressState, setLongPressState] = useState<LongPressState>(() =>
    gestureAdapter.getLongPressState(),
  );
  const [diagnosticsSnapshot, setDiagnosticsSnapshot] = useState<GestureDiagnosticsSnapshot>(() =>
    gestureDiagnostics.getSnapshot(),
  );
  const [fpsSnapshot, setFpsSnapshot] = useState<FpsSnapshot>(() =>
    pollSimulationStats(appHost),
  );
  const fpsFrameCountRef = useRef(0);
  // AI-REMOVED 2026-09-12:
  // Reason: 时间轴帧速率改由仿真内部高速采样，UI 无需保留上一份领域状态样本。
  // Trigger: 用户要求界面只按固定周期查询统一性能读模型。
  // Evidence: SimulationQuery.getPerformanceDiagnostics 已返回 timelineGeneratedFramePerSecond。
  // Replacement: SimulationPerformanceDiagnosticsReadModel.timelineGeneratedFramePerSecond。
  // Risk: Low。
  // Human Review: Required
  //
  // Original code:
  // const timelineFrameSampleRef = useRef<TimelineFrameStatisticsSample | null>(null);

  // AI-REMOVED 2026-11-12:
  // Reason: FPS 只能统计所属 View 的实际绘制，UI 不再独立维持 rAF。
  // Trigger: REQ-048 固定预览按需绘制。
  // Evidence: 独立计数器会在无渲染时持续唤醒并误报 FPS。
  // Replacement: renderBinding.subscribeFrames
  // Risk: Low；Human Review: Required
  //   // rAF 计数器：每帧递增
  //   useEffect(() => {
  //     let rafId: number;
  //     const tick = () => {
  //       fpsFrameCountRef.current += 1;
  //       rafId = requestAnimationFrame(tick);
  //     };
  //     rafId = requestAnimationFrame(tick);
  //     return () => cancelAnimationFrame(rafId);
  //   }, []);
  //
  useEffect(() => showFps ? canvas.renderBinding?.subscribeFrames(() => {
    fpsFrameCountRef.current += 1;
  }) : undefined, [canvas, renderContainer, showFps]);

  // 每秒轮询一次 simulation stats + FPS 帧计数
  // AI-CORRECTION 2026-12-04: FPS/TPS 面板在同一轮询内读取当前 View 的内存诊断。
  useEffect(() => {
    if (!showFps) return;
    const channel = getRenderDiagnosticChannel(canvas.view);
    const id = setInterval(() => {
      const fps = fpsFrameCountRef.current;
      fpsFrameCountRef.current = 0;
      const base = pollSimulationStats(appHost);
      setFpsSnapshot({ ...base, fps, memoryUsage: channel.getSurface()?.readMemoryUsage() });
    }, 1000);
    return () => {
      clearInterval(id);
    };
  }, [appHost, canvas, showFps]);

  useViewportResizeAdapter({
    view: canvas.view,
    viewportSurfaceRef,
  });
  useEffect(() => () => canvas.clearProblemFocus(), [canvas]);

  useEffect(() => {
    if (scene === undefined || appHost.workspace.render === null) return;
    const abort = new AbortController();
    let binding: Awaited<ReturnType<typeof mountCanvasSceneView>> | null = null;
    setSceneError(null);
    void mountCanvasSceneView({ renderer: appHost.workspace.render, input: scene.input, time: scene.time, signal: abort.signal })
      .then(next => {
        if (abort.signal.aborted) { next.dispose(); return; }
        binding = next; canvas.renderBinding = next; refreshBinding(value => value + 1);
      }).catch(error => { if (!abort.signal.aborted) setSceneError(error instanceof Error ? error.message : String(error)); });
    return () => { abort.abort(); binding?.dispose(); if (canvas.renderBinding === binding) canvas.renderBinding = null; };
  }, [canvas, scene, appHost]);

  useEffect(() => {
    if (!renderContainer) {
      return;
    }

    const rendererHost = rendererHostRef.current;
    if (!rendererHost) {
      return;
    }

    rendererHost.appendChild(renderContainer);

    return () => {
      if (renderContainer.parentElement === rendererHost) {
        rendererHost.removeChild(renderContainer);
      }
    };
  }, [renderContainer]);

  useEffect(() => {
    return gestureAdapter.subscribeLongPressState((state) => {
      const viewportRect = viewportSurfaceRef.current?.getBoundingClientRect();
      setLongPressState({
        ...state,
        position:
          state.position === null
            ? null
            : {
                x: state.position.x - (viewportRect?.left ?? 0),
                y: state.position.y - (viewportRect?.top ?? 0),
              },
      });
    });
  }, [gestureAdapter]);

  useEffect(() => {
    return gestureDiagnostics.subscribe(setDiagnosticsSnapshot);
  }, [gestureDiagnostics]);

  useEffect(() => {
    const handleWindowBlur = () => {
      gestureAdapter.handleBlur();
    };
    let releaseVisibility: (() => void) | null = null;
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") releaseVisibility ??= canvas.suspend();
      else { releaseVisibility?.(); releaseVisibility = null; }
    };

    window.addEventListener("blur", handleWindowBlur);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    handleVisibilityChange();

    return () => {
      window.removeEventListener("blur", handleWindowBlur);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      releaseVisibility?.();
      gestureAdapter.handleBlur();
    };
  }, [gestureAdapter, canvas]);

  const handlePointerDown = (event: PointerEvent<HTMLElement>) => {
    gestureAdapter.handlePointerDown(event);
  };
  const handlePointerMove = (event: PointerEvent<HTMLElement>) => {
    gestureAdapter.handlePointerMove(event);
  };
  const handlePointerUp = (event: PointerEvent<HTMLElement>) => {
    gestureAdapter.handlePointerUp(event);
  };

  // 通过原生 DOM document capture 阶段阻止来自 canvas-panel 内部的 touch/pen 事件
  // 合成 compat mouse/click 事件，避免 ghost click 穿透到后续渲染的 dialog。
  // React 合成事件系统的 preventDefault 无法可靠阻断浏览器原生 click 合成链。
  const canvasPanelRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const onNativePointer = (e: globalThis.PointerEvent) => {
      const el = canvasPanelRef.current;
      if (!el) return;
      if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
      if (!(e.target instanceof Node) || !el.contains(e.target)) return;
      e.preventDefault();
    };

    // 同时监听 touch 事件：Chromium 中 click 合成由 preventDefault on touchstart 控制，
    // 仅阻止 pointer 事件可能不足（尤其 page.tap() 先派发 touch 后合成 pointer）
    const onNativeTouch = (e: TouchEvent) => {
      const el = canvasPanelRef.current;
      if (!el || !e.cancelable) return;
      if (!(e.target instanceof Node) || !el.contains(e.target)) return;
      e.preventDefault();
    };

    document.addEventListener('pointerdown', onNativePointer, true);
    document.addEventListener('pointerup', onNativePointer, true);
    document.addEventListener('touchstart', onNativeTouch, true);
    document.addEventListener('touchend', onNativeTouch, true);
    return () => {
      document.removeEventListener('pointerdown', onNativePointer, true);
      document.removeEventListener('pointerup', onNativePointer, true);
      document.removeEventListener('touchstart', onNativeTouch, true);
      document.removeEventListener('touchend', onNativeTouch, true);
    };
  }, []);
  const handlePointerCancel = (event: PointerEvent<HTMLElement>) => {
    gestureAdapter.handlePointerCancel(event);
  };
  const handleLostPointerCapture = (event: PointerEvent<HTMLElement>) => {
    gestureAdapter.handleLostPointerCapture(event);
  };
  const handleWheel = (event: WheelEvent<HTMLElement>) => {
    gestureAdapter.handleWheel(event);
  };
  const handleBlur = () => {
    gestureAdapter.handleBlur();
  };

  return (
    <main
      ref={canvasPanelRef}
      className={cm(styles, "canvas-panel panel-surface")}
      onBlur={handleBlur}
      onLostPointerCapture={handleLostPointerCapture}
      onPointerCancel={handlePointerCancel}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onWheel={handleWheel}
      onKeyDown={event => {
        if (!scopedKeyboard) return;
        event.stopPropagation();
        if (gestureAdapter.handleKeyDown(event)) event.preventDefault();
        else if (canvas.gestureActionRouter.claimsBrowserDefaultForKeyboardEvent({ type: "key down", code: event.code,
          key: event.key, keyCode: event.keyCode, modifiers: { alt: event.altKey, ctrl: event.ctrlKey, meta: event.metaKey, shift: event.shiftKey }, sourceEvent: event.nativeEvent })) event.preventDefault();
      }}
      onKeyUp={event => { if (scopedKeyboard) { event.stopPropagation(); if (gestureAdapter.handleKeyUp(event)) event.preventDefault(); } }}
      onDragOver={onDrop === undefined ? undefined : event => event.preventDefault()}
      onDrop={onDrop}
      data-scene-id={canvas.view.id}
      role={scopedKeyboard ? "application" : undefined}
      aria-label={ariaLabel}
      tabIndex={0}
    >
      <div className={cm(styles, "canvas-stage")}>
        <div className={cm(styles, "canvas-viewport-surface")} ref={viewportSurfaceRef}>
          {renderContainer ? <div className={cm(styles, "renderer-host")} ref={rendererHostRef} /> : null}
          {renderContainer ? null : <div className={cm(styles, "canvas-placeholder")}>{t("status.ready")}</div>}
          {renderContainer ? <CanvasProblemFocusHighlight canvas={canvas} /> : null}
          <CanvasTouchHoldIndicator state={longPressState} />
          {sceneError === null ? null : <div role="alert">{sceneError}</div>}
          {canvas.canUseWorkbenchActions && appHost.state.settings.regionalMultiBaseEnabled
            && appHost.mainCanvas.state.activeTool === "dark-pipe-link"
            && appHost.regionalSettings.darkPipeLinkSaveFailed ? (
              <div className={cm(styles, "canvas-dark-pipe-error")} role="alert">
                {t("canvas.regionalDarkPipeSaveFailed")}
              </div>
            ) : null}
          {showGestureDiagnosticsWindow ? (
            <CanvasGestureDiagnosticsOverlay snapshot={diagnosticsSnapshot} />
          ) : null}
          {showFps ? <CanvasFpsOverlay snapshot={fpsSnapshot} /> : null}
          {/* AI-REMOVED 2026-08-05:
              Reason: 可交互顶栏按钮不能渲染在 CanvasPanel 的手势输入树内。
              Trigger: CanvasPanel 的 pointer capture 与 compat click 拦截导致手机端按钮失效。
              Evidence: pointerup 被重定向到 canvas-panel，且合成 click 被 preventDefault 抑制。
              Replacement: WorkbenchApp 中 CanvasPanel 后方的 sibling overlay。
              Risk: Low
              Human Review: Required

              Original code:
              {topRightOverlay} */}
          {canvas.canUseWorkbenchActions && appHost.workspace.sync !== null ? (
            <SyncSaveIndicator
              className={useCollapsedTopBarSavePosition
                ? "canvas-sync-save-indicator canvas-sync-save-indicator-collapsed"
                : "canvas-sync-save-indicator"}
              syncState={appHost.workspace.sync.state}
              translate={appHost.actions.translate}
            />
          ) : null}
        </div>
      </div>
    </main>
  );
});

const CanvasProblemFocusHighlight = observer(function CanvasProblemFocusHighlight({
  canvas,
}: { canvas: CanvasInteractionController }) {
  const highlight = canvas.problemFocusHighlight;
  if (highlight === null) return null;
  const { clientRect, center, gridCellPixelSize, displayRotation } = canvas.view.state;
  if (clientRect.width === 0 || clientRect.height === 0) return null;
  const rect = resolveViewportRectFromWorldGridRect({
    gridRect: highlight.bounds,
    viewportBounds: { left: 0, top: 0, width: clientRect.width, height: clientRect.height },
    viewportCenter: center,
    gridCellPixelSize,
    displayRotation,
  });
  if (rect === null) return null;

  return (
    <div className={cm(styles, "canvas-problem-focus-overlay")} aria-hidden="true">
      <div
        key={highlight.sequence}
        className={cm(styles, "canvas-problem-focus-outline")}
        data-focus-entity-id={highlight.entityId}
        style={{ ...rect, animationDuration: `${highlight.durationMs}ms` }}
      />
    </div>
  );
});

// AI-REMOVED 2026-05-21:
// Reason: 视口发光已改由 renderer 暴露的 container 内部 DOM overlay 承担，app shell 不再负责 renderer 视觉细节。
// Trigger: 用户要求 renderer 对外从 canvas 改成 div，并让 CSS 属于 renderer。
// Evidence: RenderContract.container 与 renderer-host.css 已接管 placement/marquee 全视口 glow。
// Replacement: src/renderer/renderer-host.tsx, src/renderer/renderer-host.css, src/renderer/scene/render-scene-orchestrator.ts
// Risk: Low
// Human Review: Required
//
// Original code:
// const CanvasPlacementGlowOverlay = observer(function CanvasPlacementGlowOverlay({
//   appHost,
//   show,
// }: {
//   appHost: AppHost;
//   show: boolean;
// }) {
//   if (!show) {
//     return null;
//   }
//
//   const activeTool = appHost.state.activeTool;
//   const logisticsKind = appHost.internalState.runtime.logisticsPlacement.kind;
//   const isSinglePlacement = activeTool === "single-placement";
//   const isLogisticsPlacement = activeTool === "logistics-placement" && logisticsKind !== null;
//
//   if (!isSinglePlacement && !isLogisticsPlacement) {
//     return null;
//   }
//
//   return <div className={cm(styles, "canvas-placement-glow-overlay")} />;
// });

function formatMemoryUsage(bytes: number | null | undefined): string {
  if (bytes == null) return "—";
  return (bytes / (1024 * 1024)).toFixed(2) + " MiB";
}

function CanvasFpsOverlay({
  snapshot,
}: {
  snapshot: FpsSnapshot;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const bodyId = useId();
  const toggleLabel = collapsed ? "Show" : "Hide";

  const handleTogglePointerUp = (event: PointerEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    setCollapsed((value) => !value);
  };
  const stopTogglePointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    preventTouchPointerCompatibilityMouseEvents(event);
    event.stopPropagation();
  };
  const stopToggleInputPropagation = (
    event: PointerEvent<HTMLButtonElement> | KeyboardEvent<HTMLButtonElement>,
  ) => {
    event.stopPropagation();
  };

  return (
    <section
      className={cm(styles, `canvas-fps${collapsed ? " is-collapsed" : ""}`)}
      aria-label="fps diagnostics"
    >
      <div className={cm(styles, "canvas-fps-header")}>
        <div className={cm(styles, "canvas-fps-header-copy")}>
          {collapsed ? (
            <>
              <span>FPS</span>
              <strong>{snapshot.fps}</strong>
            </>
          ) : (
            <span>性能统计</span>
          )}
        </div>
        <button
          aria-controls={bodyId}
          aria-expanded={!collapsed}
          className={cm(styles, "canvas-fps-toggle")}
          onKeyDown={stopToggleInputPropagation}
          onKeyUp={stopToggleInputPropagation}
          onPointerCancel={stopToggleInputPropagation}
          onPointerDown={stopTogglePointerDown}
          onPointerMove={stopToggleInputPropagation}
          onPointerUp={handleTogglePointerUp}
          type="button"
        >
          {toggleLabel}
        </button>
      </div>
      {collapsed ? null : (
        <div className={cm(styles, "canvas-fps-body")} id={bodyId}>
          <table className={cm(styles, "canvas-fps-table")}>
            <tbody>
              <tr>
                <th>帧率</th>
                <td>{snapshot.fps}</td>
              </tr>
              <tr>
                <th>实际Tick/秒</th>
                <td>{snapshot.tps.toFixed(1)}</td>
              </tr>
              <tr>
                <th>目标Tick/秒</th>
                <td>{snapshot.targetTps}</td>
              </tr>
              <tr>
                <th>播放帧缓存</th>
                <td>{snapshot.playbackBufferedFrameCount}</td>
              </tr>
              <tr>
                <th>运行时保留状态</th>
                <td>{snapshot.runtimeRetainedStateCount}</td>
              </tr>
              <tr>
                <th>时间轴保存帧</th>
                <td>{snapshot.timelineRetainedFrameCount}</td>
              </tr>
              <tr>
                <th>时间轴预计算帧/秒</th>
                <td>{snapshot.timelineGeneratedFramePerSecond.toFixed(1)}</td>
              </tr>
              <tr>
                <th>JS 堆内存</th>
                <td>{formatMemoryUsage(snapshot.memoryUsage?.jsHeapUsedBytes)}</td>
              </tr>
              <tr>
                <th>纹理显存估算</th>
                <td>{formatMemoryUsage(snapshot.memoryUsage?.textureBytes)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function CanvasGestureDiagnosticsOverlay({
  snapshot,
}: {
  snapshot: GestureDiagnosticsSnapshot;
}) {
  const [collapsed, setCollapsed] = useState(false);
  const bodyId = useId();
  const latest = snapshot.latestEvent;
  const pressedKeys = Array.from(snapshot.keyboard.pressedKeys);
  const toggleLabel = collapsed ? "Show" : "Hide";

  const handleTogglePointerUp = (event: PointerEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    setCollapsed((value) => !value);
  };
  const stopTogglePointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    preventTouchPointerCompatibilityMouseEvents(event);
    event.stopPropagation();
  };
  const stopToggleInputPropagation = (
    event: PointerEvent<HTMLButtonElement> | KeyboardEvent<HTMLButtonElement>,
  ) => {
    event.stopPropagation();
  };

  return (
    <section
      className={cm(styles, `canvas-gesture-diagnostics${collapsed ? " is-collapsed" : ""}`)}
      aria-label="gesture diagnostics"
    >
      <div className={cm(styles, "canvas-gesture-diagnostics-header")}>
        <div className={cm(styles, "canvas-gesture-diagnostics-header-copy")}>
          <span>Gesture</span>
          <strong>{latest?.type ?? "idle"}</strong>
        </div>
        <button
          aria-controls={bodyId}
          aria-expanded={!collapsed}
          className={cm(styles, "canvas-gesture-diagnostics-toggle")}
          onKeyDown={stopToggleInputPropagation}
          onKeyUp={stopToggleInputPropagation}
          onPointerCancel={stopToggleInputPropagation}
          onPointerDown={stopTogglePointerDown}
          onPointerMove={stopToggleInputPropagation}
          onPointerUp={handleTogglePointerUp}
          type="button"
        >
          {toggleLabel}
        </button>
      </div>
      {collapsed ? null : (
        <div className={cm(styles, "canvas-gesture-diagnostics-body")} id={bodyId}>
          <dl className={cm(styles, "canvas-gesture-diagnostics-grid")}>
            <div>
              <dt>ID</dt>
              <dd>{latest?.gestureId ?? "-"}</dd>
            </div>
            <div>
              <dt>Position</dt>
              <dd>{latest?.position ? formatPoint(latest.position) : "-"}</dd>
            </div>
            <div>
              <dt>Delta</dt>
              <dd>{latest?.delta ? formatPoint(latest.delta) : "-"}</dd>
            </div>
            <div>
              <dt>Entity</dt>
              <dd>{latest?.pointerEntityId ?? "-"}</dd>
            </div>
            <div>
              <dt>Keys</dt>
              <dd>{pressedKeys.length > 0 ? pressedKeys.join(" + ") : "-"}</dd>
            </div>
          </dl>
          <ol className={cm(styles, "canvas-gesture-diagnostics-events")}>
            {snapshot.events.slice(0, 4).map((event) => (
              <li key={event.sequence}>
                <span>{event.type}</span>
                <small>{event.detail}</small>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
}

function formatPoint(point: { readonly x: number; readonly y: number }): string {
  return `${Math.round(point.x)}, ${Math.round(point.y)}`;
}

function CanvasTouchHoldIndicator({ state }: { state: LongPressState }) {
  if (!state.visible || state.position === null) {
    return null;
  }

  const progress = Math.max(0, Math.min(1, state.progress));
  const left = state.position.x - 12;
  const top = state.position.y - 12;
  const animationDuration = `${state.durationMs}ms`;
  const animationDelay = `-${progress * state.durationMs}ms`;
  const progressDashOffset = 100.53 * (1 - progress);

  return (
    <div
      className={cm(styles, "canvas-touch-hold-indicator")}
      key={state.startedAt ?? "ready"}
      style={{ left, top }}
    >
      <svg className={cm(styles, "canvas-touch-hold-indicator-ring")} viewBox="0 0 40 40">
        <circle
          className={cm(styles, "canvas-touch-hold-indicator-track")}
          cx="20"
          cy="20"
          r="16"
        />
        <circle
          className={cm(styles, "canvas-touch-hold-indicator-progress")}
          cx="20"
          cy="20"
          r="16"
          style={{
            animationDelay,
            animationDuration,
            strokeDasharray: 100.53,
            strokeDashoffset: progressDashOffset,
          }}
        />
      </svg>
      <div className={cm(styles, "canvas-touch-hold-indicator-core")} />
    </div>
  );
}
