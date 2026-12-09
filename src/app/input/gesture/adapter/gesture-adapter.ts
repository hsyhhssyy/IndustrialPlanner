import type {
  BeginUiButtonHoldFeedbackOptions,
  GestureDelta,
  GestureEndReason,
  GestureEvent,
  GestureEventType,
  GestureKeyboardEventLike,
  GestureListener,
  GestureModifiers,
  GesturePointerEventLike,
  GesturePosition,
  GestureUiButtonMouseTapEventLike,
  GestureUiButtonPressEventLike,
  GestureUiButtonTouchTapEventLike,
  GestureWheelEventLike,
  KeyboardSnapshot,
  KeyboardSnapshotListener,
  LongPressState,
  LongPressStateListener,
  UiButtonHoldState,
  UiButtonHoldStateListener,
  UiButtonPointerKind,
} from "./types";
import { reaction, type IReactionDisposer } from "mobx";
import type { WorldEntity } from "@/domain/document/world-document";
import type { ActiveTool } from "@/domain/app/types/app-types";
import type { EditorViewContract } from "@/domain/editor/editor-view-contract";
import type { EditorViewState } from "@/domain/editor/editor-view-state";
import type { GridPoint } from "@/domain/shared/grid";
import { DEBUG_PERFORMANCE_STATISTICS_PERIOD_MS } from "@/shared/debug-performance-statistics";

const TOUCH_LONG_PRESS_MS = 500;
const TOUCH_LONG_PRESS_INDICATOR_DELAY_MS = 200;
const TOUCH_MOVE_SLOP_PX = 8;
const MOUSE_DRAG_SLOP_PX = 8;
const PINCH_DISTANCE_THRESHOLD_PX = 2;
const ROTATE_ANGLE_THRESHOLD_DEGREES = 15;
const TWO_FINGER_MOVE_THRESHOLD_PX = 2;
const WHEEL_ACCUMULATE_THRESHOLD = 1;
const DOUBLE_TAP_MS = 300;
const DOUBLE_TAP_SLOP_PX = 12;
const WHEEL_LINE_HEIGHT_PX = 16;
const WHEEL_PAGE_HEIGHT_PX = 800;

const MOVE_EVENT_TYPES: ReadonlySet<GestureEventType> = new Set([
  "mouse dragmove",
  "mouse move",
  "touch dragmove",
]);

const GESTURE_PERF_LOG_WINDOW_MS = DEBUG_PERFORMANCE_STATISTICS_PERIOD_MS

interface GestureRafPerfWindow {
  startedAtMs: number
  tickCount: number
  flushCount: number
  dispatchCount: number
  totalTickSelfMs: number
  totalFlushSelfMs: number
  totalDispatchSelfMs: number
  maxTickMs: number
  maxFlushMs: number
  maxDispatchMs: number
  eventTypeCounts: Map<string, number>
  moduleTimingsMs: Map<string, number>
}

function getDebugMode(canvas: GestureAdapterCanvas): boolean { return canvas.debugMode; }

function resetGestureRafPerfWindow(window: GestureRafPerfWindow, nowMs: number): void {
  window.startedAtMs = nowMs
  window.tickCount = 0
  window.flushCount = 0
  window.dispatchCount = 0
  window.totalTickSelfMs = 0
  window.totalFlushSelfMs = 0
  window.totalDispatchSelfMs = 0
  window.maxTickMs = 0
  window.maxFlushMs = 0
  window.maxDispatchMs = 0
  window.eventTypeCounts.clear()
  window.moduleTimingsMs.clear()
}

function flushGestureRafPerfLogIfReady(
  canvas: GestureAdapterCanvas,
  window: GestureRafPerfWindow,
  nowMs: number,
  activeTool: string,
): void {
  const windowMs = nowMs - window.startedAtMs
  if (windowMs < GESTURE_PERF_LOG_WINDOW_MS) {
    return
  }

  console.debug("[gesture-raf-perf] " + JSON.stringify({
    windowMs: roundPerfValue(windowMs),
    activeTool,
    ticks: window.tickCount,
    flushes: window.flushCount,
    dispatches: window.dispatchCount,
    eventTypes: Object.fromEntries(
      Array.from(window.eventTypeCounts.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 8),
    ),
    modules: Object.fromEntries(
      Array.from(window.moduleTimingsMs.entries())
        .sort((a, b) => b[1] - a[1]),
    ),
    avgTickMs: safeAveragePerf(window.totalTickSelfMs, window.tickCount),
    avgFlushMs: safeAveragePerf(window.totalFlushSelfMs, window.flushCount),
    avgDispatchMs: safeAveragePerf(window.totalDispatchSelfMs, window.dispatchCount),
    maxTickMs: roundPerfValue(window.maxTickMs),
    maxFlushMs: roundPerfValue(window.maxFlushMs),
    maxDispatchMs: roundPerfValue(window.maxDispatchMs),
    totalTickMs: roundPerfValue(window.totalTickSelfMs),
  }))
  resetGestureRafPerfWindow(window, nowMs)
}

function roundPerfValue(value: number): number {
  return Math.round(value * 100) / 100
}

function safeAveragePerf(total: number, count: number): number {
  if (count <= 0) {
    return 0
  }

  return roundPerfValue(total / count)
}

type TimerHandle = ReturnType<typeof setTimeout>;

interface GestureAdapterThresholds {
  readonly touchLongPressMs: number;
  readonly touchMoveSlopPx: number;
  readonly mouseDragSlopPx: number;
  readonly pinchDistanceThresholdPx: number;
  readonly rotateAngleThresholdDegrees: number;
  readonly twoFingerMoveThresholdPx: number;
  readonly wheelAccumulateThreshold: number;
  readonly doubleTapMs: number;
  readonly doubleTapSlopPx: number;
}

export interface GestureAdapterOptions {
  readonly thresholds?: Partial<GestureAdapterThresholds>;
  queryLongPressAcceptance?: (gridHasEntity: boolean) => boolean;
  readonly onFrameDemand?: () => void;
  readonly onCancel?: () => void;
  readonly onAcquireInput?: () => void;
}

// AI-REMOVED 2026-11-12:
// Reason: 输入适配器依赖所属画布的窄接口，退出工作台单例读取。
// Trigger: REQ-048 D7。
// Evidence: 命中检测、工具切换和悬浮清理由同一画布提供。
// Replacement: GestureAdapterCanvas
// Risk: 所有适配器构造点须同步迁移。
// Human Review: Required
// Original code:
// export interface GestureAdapterAppHost {
//   readonly mainCanvas: { readonly view: EditorViewContract };
//   readonly workspace: {
//     readonly editor: {
//       readonly queries: {
//         findEntityAtClientPixelPoint: (position: GesturePosition, viewport: EditorViewState) => WorldEntity | null;
//       };
//       readonly actions: {
//         clearHoverPoint(): void;
//       };
//     } | null;
//   };
//   readonly internalState: {
//     activeTool: ActiveTool;
//   };
// }
export interface GestureAdapterCanvas {
 readonly isInputSuspended: boolean;
 readonly isCommandInputSuspended: boolean;
 readonly view: EditorViewContract;
 readonly editor: { readonly queries: { findEntityAtClientPixelPoint(position: GesturePosition, viewport: EditorViewState): WorldEntity | null; }; readonly actions: { clearHoverPoint(): void; }; } | null;
 readonly state: { readonly activeTool: ActiveTool };
 readonly debugMode: boolean;
}

interface MouseSession {
  readonly gestureId: string;
  readonly pointerId: number;
  readonly originButton: number;
  readonly pressButtons: number;
  readonly pressModifiers: GestureModifiers;
  readonly pressStartedAt: number;
  readonly startPosition: GesturePosition;
  readonly startGridCell: GridPoint | null;
  lastPosition: GesturePosition;
  longPressIndicatorTimer: TimerHandle | null;
  longPressTimer: TimerHandle | null;
  longPress: boolean;
  state: "pressed" | "dragging";
  payload: unknown | null;
}

interface LongPressTrackingSession {
  readonly pressStartedAt: number;
  lastPosition: GesturePosition;
  longPressIndicatorTimer: TimerHandle | null;
  longPressTimer: TimerHandle | null;
  longPress: boolean;
}

interface TouchPoint {
  readonly id: number;
  readonly startPosition: GesturePosition;
  position: GesturePosition;
  lastPosition: GesturePosition;
}

interface TouchSession {
  readonly gestureId: string;
  primaryId: number;
  readonly pressModifiers: GestureModifiers;
  readonly pressStartedAt: number;
  readonly startPosition: GesturePosition;
  lastPosition: GesturePosition;
  state: "pending-long-press" | "drag-ready" | "dragging" | "multi-touch";
  longPressIndicatorTimer: TimerHandle | null;
  longPressTimer: TimerHandle | null;
  longPress: boolean;
  payload: unknown | null;
}

interface MultiTouchSnapshot {
  readonly distance: number;
  readonly angleDegrees: number;
  readonly center: GesturePosition;
}

type TapKind = "mouse" | "touch";

interface UnconsumedTapCandidate {
  readonly kind: TapKind;
  readonly endedAtMs: number;
  readonly position: GesturePosition;
}

interface UiButtonPressSession {
  readonly gestureId: string;
  readonly uiButtonId: string;
  readonly pointerId: number;
  readonly pointerKind: UiButtonPointerKind;
  readonly button: number;
  readonly modifiers: GestureModifiers;
}

export class GestureAdapter {
  private readonly canvas: GestureAdapterCanvas;
  private readonly thresholds: GestureAdapterThresholds;
  private adapterOptions: GestureAdapterOptions;
  private readonly now = () => performance.now();
  private readonly scheduleTimeout = (callback: () => void, delayMs: number): TimerHandle =>
    setTimeout(callback, delayMs);
  private readonly cancelTimeout = (handle: TimerHandle): void => {
    clearTimeout(handle);
  };
  private readonly gestureListeners = new Set<GestureListener>();
  private readonly keyboardListeners = new Set<KeyboardSnapshotListener>();
  private readonly longPressListeners = new Set<LongPressStateListener>();
  private readonly uiButtonHoldListeners = new Set<UiButtonHoldStateListener>();
  private readonly unsubscribeActiveToolReaction: IReactionDisposer;
  private readonly pressedKeys = new Set<string>();
  private readonly pointerCaptureTargets = new Map<number, NonNullable<GesturePointerEventLike["currentTarget"]>>();
  private mouseSession: MouseSession | null = null;
  private lastMousePosition: GesturePosition | null = null;
  private touchSession: TouchSession | null = null;
  private readonly activeTouches = new Map<number, TouchPoint>();
  private multiTouchSnapshot: MultiTouchSnapshot | null = null;
  private lastGestureIndex = 0;
  private pendingMergedMove: {
    event: GestureEvent;
    key: string;
    mergedCount: number;
    initialPosition: GesturePosition;
  } | null = null;

  // AI-REMOVED 2026-11-12:
  // Reason: 输入由所属画布按需驱动，不自建常驻动画循环。
  // Trigger: REQ-048 显式驱动及生命周期约定。
  // Evidence: 只有合并移动和按住平移需要下一帧。
  // Replacement: CanvasInteractionController.inputDriver
  // Risk: 需验证失焦、取消和连续按键。
  // Human Review: Required
  // Original code:
  // private rafId: number | null = null;

  private gestureRafPerfWindow: GestureRafPerfWindow | null = null;
  private gestureRafPreviousTickEndedAtMs: number | null = null;
  private wheelAccumulator = 0;
  private wheelDirection: 1 | -1 | 0 = 0;
  private lastUnconsumedTap: UnconsumedTapCandidate | null = null;
  private readonly uiButtonPressSessions = new Map<number, UiButtonPressSession>();
  private keyboardSnapshot: KeyboardSnapshot = {
    pressedKeys: new Set<string>(),
    lastCode: null,
    lastKey: null,
    lastKeyCode: null,
    modifiers: {
      alt: false,
      ctrl: false,
      meta: false,
      shift: false,
    },
  };
  private longPressState: LongPressState = {
    visible: false,
    position: null,
    startedAt: null,
    durationMs: TOUCH_LONG_PRESS_MS,
    progress: 0,
  };
  private uiButtonHoldState: UiButtonHoldState = {
    visible: false,
    uiButtonId: null,
    gestureId: null,
    startedAt: null,
    durationMs: 0,
  };

  public constructor(canvas: GestureAdapterCanvas, options: GestureAdapterOptions = {}) {
    this.canvas = canvas;
    this.adapterOptions = options;
    this.thresholds = {
      touchLongPressMs: options.thresholds?.touchLongPressMs ?? TOUCH_LONG_PRESS_MS,
      touchMoveSlopPx: options.thresholds?.touchMoveSlopPx ?? TOUCH_MOVE_SLOP_PX,
      mouseDragSlopPx: options.thresholds?.mouseDragSlopPx ?? MOUSE_DRAG_SLOP_PX,
      pinchDistanceThresholdPx:
        options.thresholds?.pinchDistanceThresholdPx ?? PINCH_DISTANCE_THRESHOLD_PX,
      rotateAngleThresholdDegrees:
        options.thresholds?.rotateAngleThresholdDegrees ?? ROTATE_ANGLE_THRESHOLD_DEGREES,
      twoFingerMoveThresholdPx:
        options.thresholds?.twoFingerMoveThresholdPx ?? TWO_FINGER_MOVE_THRESHOLD_PX,
      wheelAccumulateThreshold:
        options.thresholds?.wheelAccumulateThreshold ?? WHEEL_ACCUMULATE_THRESHOLD,
      doubleTapMs: options.thresholds?.doubleTapMs ?? DOUBLE_TAP_MS,
      doubleTapSlopPx: options.thresholds?.doubleTapSlopPx ?? DOUBLE_TAP_SLOP_PX,
    };
    this.longPressState = {
      ...this.longPressState,
      durationMs: this.thresholds.touchLongPressMs,
    };
    this.unsubscribeActiveToolReaction = reaction(
      () => this.canvas.state.activeTool,
      (activeTool, previousActiveTool) => {
        if (activeTool === previousActiveTool) {
          return;
        }

        this.dispatchActiveToolEvents(previousActiveTool, activeTool);
      },
    );
    this.gestureRafPerfWindow = getDebugMode(canvas)
      ? {
        startedAtMs: 0,
        tickCount: 0,
        flushCount: 0,
        dispatchCount: 0,
        totalTickSelfMs: 0,
        totalFlushSelfMs: 0,
        totalDispatchSelfMs: 0,
        maxTickMs: 0,
        maxFlushMs: 0,
        maxDispatchMs: 0,
        eventTypeCounts: new Map(),
        moduleTimingsMs: new Map(),
      }
      : null

    // AI-REMOVED 2026-11-12:
    // Reason: 输入由所属画布按需驱动，不自建常驻动画循环。
    // Trigger: REQ-048 显式驱动及生命周期约定。
    // Evidence: 只有合并移动和按住平移需要下一帧。
    // Replacement: CanvasInteractionController.inputDriver
    // Risk: 需验证失焦、取消和连续按键。
    // Human Review: Required
    // Original code:
    // this.startRafLoop();

  }

  public subscribe(listener: GestureListener): () => void {
    this.gestureListeners.add(listener);
    return () => {
      this.gestureListeners.delete(listener);
    };
  }

  public subscribeKeyboardSnapshot(listener: KeyboardSnapshotListener): () => void {
    this.keyboardListeners.add(listener);
    listener(this.keyboardSnapshot);
    return () => {
      this.keyboardListeners.delete(listener);
    };
  }

  public subscribeLongPressState(listener: LongPressStateListener): () => void {
    this.longPressListeners.add(listener);
    listener(this.longPressState);
    return () => {
      this.longPressListeners.delete(listener);
    };
  }

  public subscribeUiButtonHoldState(listener: UiButtonHoldStateListener): () => void {
    this.uiButtonHoldListeners.add(listener);
    listener(this.uiButtonHoldState);
    return () => {
      this.uiButtonHoldListeners.delete(listener);
    };
  }

  public getKeyboardSnapshot(): KeyboardSnapshot {
    return this.keyboardSnapshot;
  }

  public getLongPressState(): LongPressState {
    return this.longPressState;
  }

  public getUiButtonHoldState(): UiButtonHoldState {
    return this.uiButtonHoldState;
  }

  public handlePointerDown(event: GesturePointerEventLike): void {
    if (this.canvas.isInputSuspended) return;
    this.adapterOptions.onAcquireInput?.();
    const pointerKind = getPointerKind(event.pointerType);
    if (pointerKind === "unknown") {
      return;
    }

    event.currentTarget?.focus?.({ preventScroll: true });
    event.currentTarget?.setPointerCapture?.(event.pointerId);
    if (event.currentTarget?.setPointerCapture !== undefined) this.pointerCaptureTargets.set(event.pointerId, event.currentTarget);

    if (pointerKind === "mouse") {
      this.startMouseSession(event);
      return;
    }

    this.startOrJoinTouchSession(event);
  }

  public handlePointerMove(event: GesturePointerEventLike): void {
    if (this.canvas.isInputSuspended) return;
    const pointerKind = getPointerKind(event.pointerType);
    if (pointerKind === "unknown") {
      return;
    }

    if (pointerKind === "mouse") {
      this.handleMouseMove(event);
      return;
    }

    this.handleTouchMove(event);
  }

  public handlePointerUp(event: GesturePointerEventLike): void {
    this.pointerCaptureTargets.delete(event.pointerId);
    if (this.canvas.isInputSuspended) return;
    const pointerKind = getPointerKind(event.pointerType);
    if (pointerKind === "unknown") {
      return;
    }

    event.currentTarget?.releasePointerCapture?.(event.pointerId);

    if (pointerKind === "mouse") {
      this.endMouseSession(event, "release");
      return;
    }

    this.endTouchPointer(event, "release");
  }

  public handlePointerCancel(event: GesturePointerEventLike): void {
    this.pointerCaptureTargets.delete(event.pointerId);
    const pointerKind = getPointerKind(event.pointerType);
    if (pointerKind === "unknown") {
      return;
    }

    event.currentTarget?.releasePointerCapture?.(event.pointerId);

    if (pointerKind === "mouse") {
      this.endMouseSession(event, "cancel");
      return;
    }

    this.endTouchPointer(event, "cancel");
  }

  public handleLostPointerCapture(event: GesturePointerEventLike): void {
    this.pointerCaptureTargets.delete(event.pointerId);
    const pointerKind = getPointerKind(event.pointerType);
    if (pointerKind === "mouse") {
      this.endMouseSession(event, "cancel");
      return;
    }

    if (pointerKind === "touch") {
      this.endTouchPointer(event, "cancel");
    }
  }

  public handleWheel(event: GestureWheelEventLike): void {
    if (this.canvas.isInputSuspended) return;
    this.adapterOptions.onAcquireInput?.();
    if (event.deltaY === 0) {
      return;
    }

    this.lastUnconsumedTap = null;
    const normalizedDelta = normalizeWheelDeltaY(event);
    const direction: 1 | -1 = normalizedDelta > 0 ? 1 : -1;
    if (this.wheelDirection !== direction) {
      this.wheelAccumulator = 0;
      this.wheelDirection = direction;
    }

    this.wheelAccumulator += normalizedDelta;
    if (Math.abs(this.wheelAccumulator) < this.thresholds.wheelAccumulateThreshold) {
      return;
    }

    const accumulatedDelta = this.wheelAccumulator;
    this.wheelAccumulator = 0;
    this.dispatchGesture({
      type: direction > 0 ? "wheel down" : "wheel up",
      gestureId: this.nextGestureId("wheel"),
      deltaY: event.deltaY,
      normalizedDelta: accumulatedDelta,
      position: getPosition(event),
      modifiers: getModifiers(event),
      sourceEvent: event,
    });
  }

  public handleKeyDown(event: GestureKeyboardEventLike): boolean {
    if (this.canvas.isCommandInputSuspended) return false;
    this.adapterOptions.onAcquireInput?.();
    const code = getKeyboardCode(event);
    if (code !== null) {
      this.pressedKeys.add(code);
    }

    this.publishKeyboardSnapshot(event);
    return this.dispatchGesture(
      createKeyboardGestureEvent("key down", event, this.nextGestureId("key")),
    );
  }

  public handleKeyUp(event: GestureKeyboardEventLike): boolean {
    if (this.canvas.isCommandInputSuspended) return false;
    const code = getKeyboardCode(event);
    if (code !== null) {
      this.pressedKeys.delete(code);
    }

    this.publishKeyboardSnapshot(event);
    return this.dispatchGesture(
      createKeyboardGestureEvent("key up", event, this.nextGestureId("key")),
    );
  }

  public handleUiButtonTouchTap(event: GestureUiButtonTouchTapEventLike): void {
    if (this.canvas.isCommandInputSuspended) return;
    this.adapterOptions.onAcquireInput?.();
    this.dispatchGesture({
      type: "ui-button-touch-tap",
      gestureId: this.nextGestureId("ui-button-touch"),
      uiButtonId: event.uiButtonId,
      modifiers: getModifiers(event),
      sourceEvent: event.sourceEvent ?? event,
    });
  }

  public handleUiButtonMouseTap(event: GestureUiButtonMouseTapEventLike): void {
    if (this.canvas.isCommandInputSuspended) return;
    this.adapterOptions.onAcquireInput?.();
    this.dispatchGesture({
      type: "ui-button-mouse-tap",
      gestureId: this.nextGestureId("ui-button-mouse"),
      uiButtonId: event.uiButtonId,
      button: event.button,
      modifiers: getModifiers(event),
      sourceEvent: event.sourceEvent ?? event,
    });
  }

  public handleUiButtonPressStart(event: GestureUiButtonPressEventLike): void {
    if (this.canvas.isInputSuspended) return;
    this.adapterOptions.onAcquireInput?.();
    const pointerKind = getPointerKind(event.pointerType);
    if (pointerKind === "unknown") {
      return;
    }

    const existingSession = this.uiButtonPressSessions.get(event.pointerId);
    if (existingSession !== undefined) {
      this.dispatchUiButtonPressEnd(existingSession, "cancel", event.sourceEvent ?? event);
    }

    const session: UiButtonPressSession = {
      gestureId: this.nextGestureId("ui-button-press"),
      uiButtonId: event.uiButtonId,
      pointerId: event.pointerId,
      pointerKind,
      button: event.button,
      modifiers: getModifiers(event),
    };
    this.uiButtonPressSessions.set(event.pointerId, session);
    this.dispatchGesture({
      type: "ui-button-press-start",
      gestureId: session.gestureId,
      uiButtonId: session.uiButtonId,
      pointerId: session.pointerId,
      pointerKind: session.pointerKind,
      button: session.button,
      modifiers: session.modifiers,
      sourceEvent: event.sourceEvent ?? event,
    });
  }

  public handleUiButtonPressEnd(
    event: GestureUiButtonPressEventLike,
    reason: GestureEndReason,
  ): void {
    const session = this.uiButtonPressSessions.get(event.pointerId);
    if (session === undefined || session.uiButtonId !== event.uiButtonId) {
      return;
    }

    this.dispatchUiButtonPressEnd(session, reason, event.sourceEvent ?? event, getModifiers(event));
  }

  public isUiButtonPressActive(gestureId: string): boolean {
    for (const session of this.uiButtonPressSessions.values()) {
      if (session.gestureId === gestureId) {
        return true;
      }
    }

    return false;
  }

  public beginUiButtonHoldFeedback(options: BeginUiButtonHoldFeedbackOptions): void {
    this.setUiButtonHoldState({
      visible: true,
      uiButtonId: options.uiButtonId,
      gestureId: options.gestureId,
      startedAt: this.now(),
      durationMs: Math.max(0, options.durationMs),
    });
  }

  public endUiButtonHoldFeedback(gestureId: string): void {
    if (this.uiButtonHoldState.gestureId !== gestureId) {
      return;
    }

    this.resetUiButtonHoldState();
  }

  public needsFrame(): boolean { return this.pendingMergedMove !== null; }

  public advanceFrame(timeMs: number): void {
    const perfWindow = this.gestureRafPerfWindow;
    const startedAt = performance.now();
    const hadMove = this.pendingMergedMove !== null;
    this.flushPendingMergedMove();
    if (perfWindow !== null) {
      if (perfWindow.startedAtMs === 0) perfWindow.startedAtMs = timeMs;
      const duration = performance.now() - startedAt;
      perfWindow.tickCount++;
      perfWindow.totalTickSelfMs += duration;
      perfWindow.maxTickMs = Math.max(perfWindow.maxTickMs, duration);
      if (hadMove) perfWindow.flushCount++;
      flushGestureRafPerfLogIfReady(this.canvas, perfWindow, timeMs, this.canvas.state.activeTool);
    }
  }

  public handleBlur(): void {
    // 2026-11-12：先向当前手势发出取消，再清理 router claim，避免取消落到其他模块。
    // AI-REMOVED 2026-11-12:
    // Reason: 取消输入不得补交尚未分发的移动。
    // Trigger: REQ-048 挂起与失焦取消语义。
    // Evidence: 旧 flush 会在取消后推进拖动位置。
    // Replacement: 清空 pendingMergedMove。
    // Risk: Low
    // Human Review: Required
    // Original code:
    // this.flushPendingMergedMove();
    this.pendingMergedMove = null;
    this.cancelAllPointerSessions();
    this.cancelAllUiButtonPressSessions();
    this.adapterOptions.onCancel?.();
    this.clearPressedKeys();
    this.resetUiButtonHoldState();
  }

  public handleVisibilityChange(hidden: boolean): void {
    if (hidden) {
      this.handleBlur();
    }
  }

  public dispose(): void {

    // AI-REMOVED 2026-11-12:
    // Reason: 输入由所属画布按需驱动，不自建常驻动画循环。
    // Trigger: REQ-048 显式驱动及生命周期约定。
    // Evidence: 只有合并移动和按住平移需要下一帧。
    // Replacement: CanvasInteractionController.inputDriver
    // Risk: 需验证失焦、取消和连续按键。
    // Human Review: Required
    // Original code:
    // this.stopRafLoop();

    // AI-REMOVED 2026-11-12:
    // Reason: 取消输入不得补交尚未分发的移动。
    // Trigger: REQ-048 挂起与失焦取消语义。
    // Evidence: 旧 flush 会在取消后推进拖动位置。
    // Replacement: 清空 pendingMergedMove。
    // Risk: Low
    // Human Review: Required
    // Original code:
    // this.flushPendingMergedMove();
    this.pendingMergedMove = null;
    this.unsubscribeActiveToolReaction();
    this.cancelAllPointerSessions();
    this.cancelAllUiButtonPressSessions();
    this.adapterOptions.onCancel?.();
    this.clearPressedKeys();
    this.resetUiButtonHoldState();
    this.gestureListeners.clear();
    this.keyboardListeners.clear();
    this.longPressListeners.clear();
    this.uiButtonHoldListeners.clear();
  }

  private startMouseSession(event: GesturePointerEventLike): void {
    const position = getPosition(event);
    const pressStartedAt = this.now();
    const session: MouseSession = {
      gestureId: this.nextGestureId("mouse"),
      pointerId: event.pointerId,
      originButton: event.button,
      pressButtons: event.buttons,
      pressModifiers: getModifiers(event),
      pressStartedAt,
      startPosition: position,
      startGridCell: this.canvas.view.queries.findGridCellForClientPixelPoint(position),
      lastPosition: position,
      longPressIndicatorTimer: null,
      longPressTimer: null,
      longPress: false,
      state: "pressed",
      payload: null,
    };
    this.mouseSession = session;
    this.scheduleLongPressTimers(session, {
      isActive: () => this.mouseSession === session && session.state === "pressed",
      onLongPress: () => {
        this.dispatchGesture({
          type: "mouse-long-press-ready",
          gestureId: session.gestureId,
          button: session.originButton,
          buttons: session.pressButtons,
          position: session.lastPosition,
          pointerEntity: this.resolvePointerEntityAt(session.lastPosition),
          modifiers: session.pressModifiers,
          sourceEvent: null,
        });
      },
    });
    this.lastMousePosition = position;
  }

  private handleMouseMove(event: GesturePointerEventLike): void {
    const position = getPosition(event);
    const session = this.mouseSession;
    if (session === null || session.pointerId !== event.pointerId) {
      const delta = getDelta(this.lastMousePosition, position);
      this.lastMousePosition = position;
      this.dispatchGesture({
        type: "mouse move",
        gestureId: this.nextGestureId("mouse-move"),
        buttons: event.buttons,
        position,
        delta,
        modifiers: getModifiers(event),
        sourceEvent: event,
      });
      return;
    }

    if (session.state === "pressed") {
      if (distance(session.startPosition, position) < this.thresholds.mouseDragSlopPx) {
        session.lastPosition = position;
        this.syncLongPressPosition(session);
        return;
      }

      this.clearLongPressTimers(session);
      this.hideLongPressState();
      session.state = "dragging";
      session.lastPosition = position;
      this.lastUnconsumedTap = null;
      this.dispatchGesture({
        type: "mouse dragstart",
        gestureId: session.gestureId,
        payload: session.payload,
        originButton: session.originButton,
        button: event.button,
        buttons: event.buttons,
        position,
        startPosition: session.startPosition,
        startGridCell: session.startGridCell,
        longPress: session.longPress,
        pointerEntity: this.resolvePointerEntityAt(position),
        modifiers: getModifiers(event),
        sourceEvent: event,
      });
      return;
    }

    const delta = getDelta(session.lastPosition, position);
    session.lastPosition = position;
    this.dispatchGesture({
      type: "mouse dragmove",
      gestureId: session.gestureId,
      payload: session.payload,
      originButton: session.originButton,
      buttons: event.buttons,
      position,
      delta,
      longPress: session.longPress,
      modifiers: getModifiers(event),
      sourceEvent: event,
    });
  }

  private endMouseSession(event: GesturePointerEventLike, reason: GestureEndReason): void {
    const session = this.mouseSession;
    const position = getPosition(event);
    this.lastMousePosition = position;
    if (session === null || session.pointerId !== event.pointerId) {
      return;
    }
    this.flushPendingMergedMove();

    this.clearLongPressTimers(session);
    this.hideLongPressState();

    if (session.state === "dragging") {
      this.dispatchGesture({
        type: "mouse dragend",
        gestureId: session.gestureId,
        payload: session.payload,
        originButton: session.originButton,
        releaseButton: event.button,
        button: event.button,
        buttons: event.buttons,
        position,
        reason,
        longPress: session.longPress,
        modifiers: getModifiers(event),
        sourceEvent: event,
      });
    } else if (reason === "release") {
      const tapEvent: Extract<GestureEvent, { type: "mouse tap" }> = {
        type: "mouse tap",
        gestureId: session.gestureId,
        button: event.button,
        buttons: event.buttons,
        position,
        longPress: session.longPress,
        pointerEntity: this.resolvePointerEntityAt(position),
        modifiers: getModifiers(event),
        sourceEvent: event,
      };
      const consumed = this.dispatchGesture(tapEvent);
      this.dispatchDoubleTapIfNeeded("mouse", tapEvent, consumed);
    }

    this.mouseSession = null;
  }

  private startOrJoinTouchSession(event: GesturePointerEventLike): void {
    const position = getPosition(event);
    this.activeTouches.set(event.pointerId, {
      id: event.pointerId,
      startPosition: position,
      position,
      lastPosition: position,
    });

    if (this.touchSession === null) {
      const pressStartedAt = this.now();
      const session: TouchSession = {
        gestureId: this.nextGestureId("touch"),
        primaryId: event.pointerId,
        pressModifiers: getModifiers(event),
        pressStartedAt,
        startPosition: position,
        lastPosition: position,
        state: "pending-long-press",
        longPressIndicatorTimer: null,
        longPressTimer: null,
        longPress: false,
        payload: null,
      };
      this.touchSession = session;
      this.scheduleLongPressTimers(session, {
        isActive: () => this.touchSession === session && session.state === "pending-long-press",
        onLongPress: () => {
          session.state = "drag-ready";
          this.dispatchGesture({
            type: "tap-long-press-ready",
            gestureId: session.gestureId,
            primaryId: session.primaryId,
            position: session.lastPosition,
            activeTouchCount: this.activeTouches.size,
            pointerEntity: this.resolvePointerEntityAt(session.lastPosition),
            modifiers: session.pressModifiers,
            sourceEvent: null,
          });
        },
      });
    } else if (this.activeTouches.size > 1) {
      this.transitionTouchSessionToMultiTouch(this.touchSession, event);
    }

    this.resetMultiTouchSnapshot();
  }

  private handleTouchMove(event: GesturePointerEventLike): void {
    const touch = this.activeTouches.get(event.pointerId);
    if (touch === undefined) {
      return;
    }

    const position = getPosition(event);
    touch.lastPosition = touch.position;
    touch.position = position;

    const session = this.touchSession;
    if (session !== null && session.primaryId === event.pointerId) {
      this.handlePrimaryTouchMove(event, session, touch);
    }

    this.dispatchMultiTouchGestures(event);
  }

  private handlePrimaryTouchMove(
    event: GesturePointerEventLike,
    session: TouchSession,
    touch: TouchPoint,
  ): void {
    if (session.state === "multi-touch") {
      return;
    }

    const position = touch.position;
    if (session.state === "pending-long-press") {
      if (distance(session.startPosition, position) <= this.thresholds.touchMoveSlopPx) {
        session.lastPosition = position;
        this.syncLongPressPosition(session);
        return;
      }

      this.clearLongPressTimers(session);
      this.hideLongPressState();
      session.state = "drag-ready";
      session.longPress = false;
    }

    if (session.state === "drag-ready") {
      const delta = getDelta(session.lastPosition, position);
      session.lastPosition = position;
      if (delta.x === 0 && delta.y === 0) {
        return;
      }

      if (!session.longPress && this.activeTouches.size !== 1) {
        return;
      }

      this.hideLongPressState();
      session.state = "dragging";
      this.lastUnconsumedTap = null;
      this.dispatchGesture({
        type: "touch dragstart",
        gestureId: session.gestureId,
        payload: session.payload,
        primaryId: session.primaryId,
        position,
        startPosition: session.startPosition,
        activeTouchCount: this.activeTouches.size,
        longPress: session.longPress,
        pointerEntity: this.resolvePointerEntityAt(position),
        modifiers: getModifiers(event),
        sourceEvent: event,
      });
      return;
    }

    const delta = getDelta(session.lastPosition, position);
    session.lastPosition = position;
    if (!session.longPress && this.activeTouches.size !== 1) {
      return;
    }

    this.dispatchGesture({
      type: "touch dragmove",
      gestureId: session.gestureId,
      payload: session.payload,
      primaryId: session.primaryId,
      position,
      delta,
      activeTouchCount: this.activeTouches.size,
      longPress: session.longPress,
      modifiers: getModifiers(event),
      sourceEvent: event,
    });
  }

  private endTouchPointer(event: GesturePointerEventLike, reason: GestureEndReason): void {
    const session = this.touchSession;
    const touch = this.activeTouches.get(event.pointerId);
    if (touch !== undefined) {
      touch.lastPosition = touch.position;
      touch.position = getPosition(event);
    }
    this.activeTouches.delete(event.pointerId);

    if (session === null) {
      this.resetMultiTouchSnapshot();
      return;
    }
    this.flushPendingMergedMove();

    if (this.activeTouches.size > 0) {
      if (session.state !== "multi-touch" && session.primaryId === event.pointerId) {
        this.rebindPrimaryTouch(session);
      }
      this.resetMultiTouchSnapshot();
      return;
    }

    this.clearLongPressTimers(session);
    this.hideLongPressState();

    if (
      reason === "release" &&
      (session.state === "pending-long-press" || (session.state === "drag-ready" && session.longPress))
    ) {
      const position = getPosition(event);
      const tapEvent: Extract<GestureEvent, { type: "touch tap" }> = {
        type: "touch tap",
        gestureId: session.gestureId,
        primaryId: session.primaryId,
        position,
        longPress: session.longPress,
        pointerEntity: this.resolvePointerEntityAt(position),
        modifiers: getModifiers(event),
        sourceEvent: event,
      };
      const consumed = this.dispatchGesture(tapEvent);
      this.dispatchDoubleTapIfNeeded("touch", tapEvent, consumed);
    } else if (session.state === "dragging") {
      this.dispatchGesture({
        type: "touch dragend",
        gestureId: session.gestureId,
        payload: session.payload,
        primaryId: session.primaryId,
        position: getPosition(event),
        reason,
        longPress: session.longPress,
        modifiers: getModifiers(event),
        sourceEvent: event,
      });
    }

    this.touchSession = null;
    this.multiTouchSnapshot = null;
  }

  private rebindPrimaryTouch(session: TouchSession): void {
    const nextTouch = this.activeTouches.values().next().value as TouchPoint | undefined;
    if (nextTouch === undefined) {
      return;
    }

    session.primaryId = nextTouch.id;
    session.lastPosition = nextTouch.position;
  }

  private transitionTouchSessionToMultiTouch(
    session: TouchSession,
    event: GesturePointerEventLike,
  ): void {
    if (session.state === "multi-touch") {
      return;
    }

    this.clearLongPressTimers(session);
    this.hideLongPressState();
    this.lastUnconsumedTap = null;

    if (session.state === "dragging") {
      this.dispatchGesture({
        type: "touch dragend",
        gestureId: session.gestureId,
        primaryId: session.primaryId,
        position: session.lastPosition,
        reason: "cancel",
        longPress: session.longPress,
        modifiers: getModifiers(event),
        sourceEvent: event,
      });
    }

    session.state = "multi-touch";
  }

  private dispatchMultiTouchGestures(event: GesturePointerEventLike): void {
    const snapshot = getMultiTouchSnapshot(this.activeTouches);
    if (snapshot === null) {
      this.multiTouchSnapshot = null;
      return;
    }

    const previousSnapshot = this.multiTouchSnapshot;
    this.multiTouchSnapshot = snapshot;
    if (previousSnapshot === null) {
      return;
    }

    const distanceDelta = snapshot.distance - previousSnapshot.distance;
    if (Math.abs(distanceDelta) >= this.thresholds.pinchDistanceThresholdPx) {
      this.dispatchGesture({
        type: distanceDelta > 0 ? "pinch out" : "pinch in",
        gestureId: this.nextGestureId("pinch"),
        center: snapshot.center,
        scaleDelta:
          previousSnapshot.distance === 0 ? 1 : snapshot.distance / previousSnapshot.distance,
        distanceDelta,
        activeTouchCount: this.activeTouches.size,
        modifiers: getModifiers(event),
        sourceEvent: event,
      });
    }

    const rotationDeltaDegrees = normalizeRotationDeltaDegrees(
      snapshot.angleDegrees - previousSnapshot.angleDegrees,
    );
    if (Math.abs(rotationDeltaDegrees) >= this.thresholds.rotateAngleThresholdDegrees) {
      this.dispatchGesture({
        type: rotationDeltaDegrees > 0 ? "rotate clockwise" : "rotate counterclockwise",
        gestureId: this.nextGestureId("rotate"),
        center: snapshot.center,
        rotationDeltaDegrees,
        activeTouchCount: this.activeTouches.size,
        modifiers: getModifiers(event),
        sourceEvent: event,
      });
    }

    const centerDelta = getDelta(previousSnapshot.center, snapshot.center);
    if (vectorLength(centerDelta) >= this.thresholds.twoFingerMoveThresholdPx) {
      this.dispatchGesture({
        type: "two finger move",
        gestureId: this.nextGestureId("two-finger"),
        center: snapshot.center,
        centerDelta,
        activeTouchCount: this.activeTouches.size,
        modifiers: getModifiers(event),
        sourceEvent: event,
      });
    }
  }

  private resetMultiTouchSnapshot(): void {
    this.multiTouchSnapshot = getMultiTouchSnapshot(this.activeTouches);
  }

  private cancelAllPointerSessions(): void {
    // AI-REMOVED 2026-11-12:
    // Reason: 取消输入不得补交尚未分发的移动。
    // Trigger: REQ-048 挂起与失焦取消语义。
    // Evidence: 旧 flush 会在取消后推进拖动位置。
    // Replacement: 清空 pendingMergedMove。
    // Risk: Low
    // Human Review: Required
    // Original code:
    // this.flushPendingMergedMove();
    this.pendingMergedMove = null;
    const mouseSession = this.mouseSession;
    if (mouseSession !== null) {
      this.clearLongPressTimers(mouseSession);
      if (mouseSession.state === "dragging") {
        this.dispatchGesture({
          type: "mouse dragend",
          gestureId: mouseSession.gestureId,
          originButton: mouseSession.originButton,
          releaseButton: mouseSession.originButton,
          button: mouseSession.originButton,
          buttons: 0,
          position: mouseSession.lastPosition,
          reason: "cancel",
          longPress: mouseSession.longPress,
          modifiers: emptyModifiers(),
          sourceEvent: null,
        });
      }
    }
    this.mouseSession = null;

    const touchSession = this.touchSession;
    if (touchSession !== null) {
      this.clearLongPressTimers(touchSession);
      if (touchSession.state === "dragging") {
        this.dispatchGesture({
          type: "touch dragend",
          gestureId: touchSession.gestureId,
          primaryId: touchSession.primaryId,
          position: touchSession.lastPosition,
          reason: "cancel",
          longPress: touchSession.longPress,
          modifiers: emptyModifiers(),
          sourceEvent: null,
        });
      }
    }
    this.touchSession = null;
    this.activeTouches.clear();
    this.multiTouchSnapshot = null;
    this.wheelAccumulator = 0;
    this.wheelDirection = 0;
    this.lastUnconsumedTap = null;
    this.hideLongPressState();
    for (const [pointerId, target] of this.pointerCaptureTargets) {
      // 分离的 DOM 或浏览器已自动释放捕获时，不再有可清理的 capture。
      try { target.releasePointerCapture?.(pointerId); } catch { /* pointer 已失效。 */ }
    }
    this.pointerCaptureTargets.clear();
  }

  private dispatchDoubleTapIfNeeded(
    kind: TapKind,
    tapEvent: Extract<GestureEvent, { type: "mouse tap" | "touch tap" }>,
    consumed: boolean,
  ): void {
    if (consumed || !isDoubleTapCandidate(tapEvent)) {
      this.lastUnconsumedTap = null;
      return;
    }

    const endedAtMs = this.now();
    const previousTap = this.lastUnconsumedTap;
    const nextTap: UnconsumedTapCandidate = {
      kind,
      endedAtMs,
      position: tapEvent.position,
    };

    if (
      previousTap === null
      || previousTap.kind !== kind
      || endedAtMs - previousTap.endedAtMs > this.thresholds.doubleTapMs
      || distance(previousTap.position, tapEvent.position) > this.thresholds.doubleTapSlopPx
    ) {
      this.lastUnconsumedTap = nextTap;
      return;
    }

    this.lastUnconsumedTap = null;
    if (tapEvent.type === "mouse tap") {
      this.dispatchGesture({
        type: "mouse double tap",
        gestureId: this.nextGestureId("mouse-double-tap"),
        button: tapEvent.button,
        buttons: tapEvent.buttons,
        position: tapEvent.position,
        longPress: tapEvent.longPress,
        pointerEntity: tapEvent.pointerEntity,
        modifiers: tapEvent.modifiers,
        sourceEvent: tapEvent.sourceEvent,
      });
      return;
    }

    this.dispatchGesture({
      type: "touch double tap",
      gestureId: this.nextGestureId("touch-double-tap"),
      primaryId: tapEvent.primaryId,
      position: tapEvent.position,
      longPress: tapEvent.longPress,
      pointerEntity: tapEvent.pointerEntity,
      modifiers: tapEvent.modifiers,
      sourceEvent: tapEvent.sourceEvent,
    });
  }

  private dispatchUiButtonPressEnd(
    session: UiButtonPressSession,
    reason: GestureEndReason,
    sourceEvent: unknown,
    modifiers: GestureModifiers = session.modifiers,
  ): void {
    if (this.uiButtonPressSessions.get(session.pointerId) === session) {
      this.uiButtonPressSessions.delete(session.pointerId);
    }

    this.dispatchGesture({
      type: "ui-button-press-end",
      gestureId: session.gestureId,
      uiButtonId: session.uiButtonId,
      pointerId: session.pointerId,
      pointerKind: session.pointerKind,
      button: session.button,
      reason,
      modifiers,
      sourceEvent,
    });
  }

  private cancelAllUiButtonPressSessions(): void {
    for (const session of Array.from(this.uiButtonPressSessions.values())) {
      this.dispatchUiButtonPressEnd(session, "cancel", null);
    }
  }

  private clearPressedKeys(): void {
    if (this.pressedKeys.size === 0 && this.keyboardSnapshot.lastCode === null) {
      return;
    }

    this.pressedKeys.clear();
    this.keyboardSnapshot = {
      pressedKeys: new Set<string>(),
      lastCode: null,
      lastKey: null,
      lastKeyCode: null,
      modifiers: emptyModifiers(),
    };
    this.publishKeyboardSnapshotToListeners();
  }

  private publishKeyboardSnapshot(event: GestureKeyboardEventLike): void {
    this.keyboardSnapshot = {
      pressedKeys: new Set(this.pressedKeys),
      lastCode: event.code || null,
      lastKey: event.key || null,
      lastKeyCode: Number.isFinite(event.keyCode) ? event.keyCode : null,
      modifiers: getModifiers(event),
    };
    this.publishKeyboardSnapshotToListeners();
  }

  private publishKeyboardSnapshotToListeners(): void {
    for (const listener of this.keyboardListeners) {
      listener(this.keyboardSnapshot);
    }
  }

  private scheduleLongPressTimers(
    session: LongPressTrackingSession,
    options: {
      readonly isActive: () => boolean;
      readonly onLongPress: () => void;
    },
  ): void {
    session.longPressIndicatorTimer = this.scheduleTimeout(() => {
      if (!options.isActive()) {
        return;
      }

      const queryFn = this.adapterOptions.queryLongPressAcceptance;
      if (queryFn !== undefined) {
        const entity = this.resolvePointerEntityAt(session.lastPosition);
        if (!queryFn(entity !== null)) {
          this.clearLongPressTimers(session);
          return;
        }
      }

      const elapsedMs = Math.min(
        this.thresholds.touchLongPressMs,
        Math.max(0, this.now() - session.pressStartedAt),
      );
      session.longPressIndicatorTimer = null;
      this.setLongPressState({
        visible: true,
        position: session.lastPosition,
        startedAt: session.pressStartedAt,
        durationMs: this.thresholds.touchLongPressMs,
        progress: elapsedMs / this.thresholds.touchLongPressMs,
      });
    }, TOUCH_LONG_PRESS_INDICATOR_DELAY_MS);

    session.longPressTimer = this.scheduleTimeout(() => {
      if (!options.isActive()) {
        return;
      }

      session.longPress = true;
      session.longPressTimer = null;
      this.setLongPressState({
        visible: true,
        position: session.lastPosition,
        startedAt: session.pressStartedAt,
        durationMs: this.thresholds.touchLongPressMs,
        progress: 1,
      });
      options.onLongPress();
    }, this.thresholds.touchLongPressMs);
  }

  private clearLongPressTimers(session: LongPressTrackingSession): void {
    if (session.longPressIndicatorTimer !== null) {
      this.cancelTimeout(session.longPressIndicatorTimer);
      session.longPressIndicatorTimer = null;
    }

    if (session.longPressTimer !== null) {
      this.cancelTimeout(session.longPressTimer);
      session.longPressTimer = null;
    }
  }

  private syncLongPressPosition(session: LongPressTrackingSession): void {
    if (!this.longPressState.visible || this.longPressState.startedAt !== session.pressStartedAt) {
      return;
    }

    this.setLongPressState({
      ...this.longPressState,
      position: session.lastPosition,
    });
  }

  private resolvePointerEntityAt(position: GesturePosition): WorldEntity | null {
    return this.canvas.editor?.queries.findEntityAtClientPixelPoint(position, this.canvas.view.state) ?? null;
  }

  private setLongPressState(state: LongPressState): void {
    this.longPressState = state;
    for (const listener of this.longPressListeners) {
      listener(state);
    }
  }

  private setUiButtonHoldState(state: UiButtonHoldState): void {
    this.uiButtonHoldState = state;
    for (const listener of this.uiButtonHoldListeners) {
      listener(state);
    }
  }

  private resetUiButtonHoldState(): void {
    if (!this.uiButtonHoldState.visible && this.uiButtonHoldState.gestureId === null) {
      return;
    }

    this.setUiButtonHoldState({
      visible: false,
      uiButtonId: null,
      gestureId: null,
      startedAt: null,
      durationMs: 0,
    });
  }

  private hideLongPressState(): void {
    if (!this.longPressState.visible && this.longPressState.progress === 0) {
      return;
    }

    this.setLongPressState({
      visible: false,
      position: null,
      startedAt: null,
      durationMs: this.thresholds.touchLongPressMs,
      progress: 0,
    });
  }


  // AI-REMOVED 2026-11-12:
  // Reason: 输入由所属画布按需驱动，不自建常驻动画循环。
  // Trigger: REQ-048 显式驱动及生命周期约定。
  // Evidence: 只有合并移动和按住平移需要下一帧。
  // Replacement: advanceFrame
  // Risk: 需验证失焦、取消和连续按键。
  // Human Review: Required
  // Original code:
  // private startRafLoop(): void {
  //     const canvas = this.canvas
  //     const perfWindow = this.gestureRafPerfWindow
  //     const tick = () => {
  //       this.rafId = requestAnimationFrame(tick);
  //       if (perfWindow !== null) {
  //         const tickStartedAtMs = performance.now()
  //         if (this.gestureRafPreviousTickEndedAtMs === null) {
  //           this.gestureRafPreviousTickEndedAtMs = tickStartedAtMs
  //         }
  //         if (perfWindow.startedAtMs === 0) {
  //           perfWindow.startedAtMs = tickStartedAtMs
  //         }
  //         const hadPendingMove = this.pendingMergedMove !== null
  //         this.flushPendingMergedMove();
  //         const tickSelfMs = performance.now() - tickStartedAtMs
  //         perfWindow.tickCount += 1
  //         perfWindow.totalTickSelfMs += tickSelfMs
  //         perfWindow.maxTickMs = Math.max(perfWindow.maxTickMs, tickSelfMs)
  //         if (hadPendingMove) {
  //           perfWindow.flushCount += 1
  //         }
  //         flushGestureRafPerfLogIfReady(
  //           canvas,
  //           perfWindow,
  //           performance.now(),
  //           canvas.state.activeTool ?? "unknown",
  //         )
  //       } else {
  //         this.flushPendingMergedMove();
  //       }
  //     };
  //     this.rafId = requestAnimationFrame(tick);
  //   }



  // AI-REMOVED 2026-11-12:
  // Reason: 输入由所属画布按需驱动，不自建常驻动画循环。
  // Trigger: REQ-048 显式驱动及生命周期约定。
  // Evidence: 只有合并移动和按住平移需要下一帧。
  // Replacement: advanceFrame
  // Risk: 需验证失焦、取消和连续按键。
  // Human Review: Required
  // Original code:
  // private stopRafLoop(): void {
  //     if (this.rafId !== null) {
  //       cancelAnimationFrame(this.rafId);
  //       this.rafId = null;
  //     }
  //   }


  private doDispatchGesture(event: GestureEvent): boolean {
    const perfWindow = this.gestureRafPerfWindow
    const dispatchStartedAtMs = perfWindow !== null ? performance.now() : 0
    let consumed = false;

    for (const listener of this.gestureListeners) {
      const result = listener(event);
      if (isConsumedGestureDispatchResult(result)) {
        consumed = consumed || result.consumedBy !== null;
      }
    }

    this.persistDragPayload(event);
    if (perfWindow !== null) {
      perfWindow.dispatchCount += 1
      const dispatchMs = performance.now() - dispatchStartedAtMs
      perfWindow.totalDispatchSelfMs += dispatchMs
      perfWindow.maxDispatchMs = Math.max(perfWindow.maxDispatchMs, dispatchMs)
      perfWindow.eventTypeCounts.set(
        event.type,
        (perfWindow.eventTypeCounts.get(event.type) ?? 0) + 1,
      )
    }
    return consumed;
  }

  private getEventPosition(event: GestureEvent): GesturePosition | undefined {
    return (event as unknown as { position?: GesturePosition }).position;
  }

  private flushPendingMergedMove(): void {
    if (this.pendingMergedMove === null) {
      return;
    }

    const perfWindow = this.gestureRafPerfWindow
    const flushStartedAtMs = perfWindow !== null ? performance.now() : 0
    const merged = this.pendingMergedMove;
    this.pendingMergedMove = null;
    const event: GestureEvent = { ...merged.event, mergedCount: merged.mergedCount };
    this.doDispatchGesture(event);
    if (perfWindow !== null) {
      const flushMs = performance.now() - flushStartedAtMs
      perfWindow.totalFlushSelfMs += flushMs
      perfWindow.maxFlushMs = Math.max(perfWindow.maxFlushMs, flushMs)
    }
  }

  private dispatchGesture(event: GestureEvent): boolean {
    const command = event.type === "key down" || event.type === "key up"
      || event.type === "ui-button-touch-tap" || event.type === "ui-button-mouse-tap";
    if (command ? this.canvas.isCommandInputSuspended : this.canvas.isInputSuspended) return false;
    if (MOVE_EVENT_TYPES.has(event.type)) {
      const key = getEventMergeKey(event);
      if (this.pendingMergedMove !== null && this.pendingMergedMove.key !== key) {
        this.flushPendingMergedMove();
      }

      if (this.pendingMergedMove === null) {
        const initialPosition = this.getEventPosition(event) ?? { x: 0, y: 0 };
        this.pendingMergedMove = {
          event,
          key,
          mergedCount: 0,
          initialPosition,
        };
      } else {
        const prevDelta = (this.pendingMergedMove.event as { delta?: GestureDelta }).delta ?? { x: 0, y: 0 };
        const nextDelta = (event as { delta?: GestureDelta }).delta ?? { x: 0, y: 0 };
        const newDelta: GestureDelta = {
          x: prevDelta.x + nextDelta.x,
          y: prevDelta.y + nextDelta.y,
        };
        this.pendingMergedMove.event = { ...event, delta: newDelta } as GestureEvent;
        this.pendingMergedMove.mergedCount += 1;
      }

      this.adapterOptions.onFrameDemand?.();
      return false;
    }

    this.flushPendingMergedMove();
    return this.doDispatchGesture(event);
  }

  private dispatchActiveToolEvents(from: ActiveTool, to: ActiveTool): void {
    const gestureId = this.nextGestureId("active-tool");
    const baseEvent = {
      gestureId,
      from,
      to,
      modifiers: emptyModifiers(),
      sourceEvent: null,
    };

    this.dispatchGesture({
      type: "on-exit-active-tool",
      ...baseEvent,
    });
    // 兜底：tool 切换之间清除 hover 状态
    this.canvas.editor?.actions?.clearHoverPoint?.();
    this.dispatchGesture({
      type: "on-enter-active-tool",
      ...baseEvent,
    });
  }

  private persistDragPayload(event: GestureEvent): void {
    if (isMouseDragGestureEvent(event)) {
      if (this.mouseSession?.gestureId === event.gestureId) {
        this.mouseSession.payload = event.payload ?? null;
      }
      return;
    }

    if (isTouchDragGestureEvent(event) && this.touchSession?.gestureId === event.gestureId) {
      this.touchSession.payload = event.payload ?? null;
    }
  }

  private nextGestureId(prefix: string): string {
    this.lastGestureIndex += 1;
    return `${prefix}-${this.lastGestureIndex}`;
  }
}

export function createGestureAdapter(
  canvas: GestureAdapterCanvas,
  options?: GestureAdapterOptions,
): GestureAdapter {
  return new GestureAdapter(canvas, options);
}

function isConsumedGestureDispatchResult(value: unknown): value is { consumedBy: string | null } {
  if (typeof value !== "object" || value === null || !("consumedBy" in value)) {
    return false;
  }

  const consumedBy = value.consumedBy;
  return consumedBy === null || typeof consumedBy === "string";
}

function getEventMergeKey(event: GestureEvent): string {
  const m = event.modifiers;
  return `${event.type}|alt:${m.alt}|ctrl:${m.ctrl}|meta:${m.meta}|shift:${m.shift}`;
}

function getPointerKind(pointerType: string): "mouse" | "touch" | "unknown" {
  if (pointerType === "mouse") {
    return "mouse";
  }

  if (pointerType === "touch" || pointerType === "pen") {
    return "touch";
  }

  return "unknown";
}

function isMouseDragGestureEvent(
  event: GestureEvent,
): event is Extract<GestureEvent, { type: "mouse dragstart" | "mouse dragmove" | "mouse dragend" }> {
  return (
    event.type === "mouse dragstart" ||
    event.type === "mouse dragmove" ||
    event.type === "mouse dragend"
  );
}

function isTouchDragGestureEvent(
  event: GestureEvent,
): event is Extract<GestureEvent, { type: "touch dragstart" | "touch dragmove" | "touch dragend" }> {
  return (
    event.type === "touch dragstart" ||
    event.type === "touch dragmove" ||
    event.type === "touch dragend"
  );
}

function isDoubleTapCandidate(
  event: Extract<GestureEvent, { type: "mouse tap" | "touch tap" }>,
): boolean {
  if (event.longPress) {
    return false;
  }

  if (event.type === "mouse tap") {
    return event.button === 0;
  }

  return true;
}

function getPosition(event: { readonly clientX: number; readonly clientY: number }): GesturePosition {
  return {
    x: event.clientX,
    y: event.clientY,
  };
}

function getDelta(previous: GesturePosition | null, next: GesturePosition): GestureDelta {
  if (previous === null) {
    return { x: 0, y: 0 };
  }

  return {
    x: next.x - previous.x,
    y: next.y - previous.y,
  };
}

function distance(a: GesturePosition, b: GesturePosition): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function vectorLength(delta: GestureDelta): number {
  return Math.hypot(delta.x, delta.y);
}

function getModifiers(event: {
  readonly altKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly shiftKey?: boolean;
}): GestureModifiers {
  return {
    alt: event.altKey ?? false,
    ctrl: event.ctrlKey ?? false,
    meta: event.metaKey ?? false,
    shift: event.shiftKey ?? false,
  };
}

function createKeyboardGestureEvent(
  type: "key down" | "key up",
  event: GestureKeyboardEventLike,
  gestureId: string,
): GestureEvent {
  return {
    type,
    gestureId,
    code: event.code || null,
    key: event.key || null,
    keyCode: Number.isFinite(event.keyCode) ? event.keyCode : null,
    modifiers: getModifiers(event),
    sourceEvent: event,
  };
}

function emptyModifiers(): GestureModifiers {
  return {
    alt: false,
    ctrl: false,
    meta: false,
    shift: false,
  };
}

function normalizeWheelDeltaY(event: GestureWheelEventLike): number {
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) {
    return event.deltaY * WHEEL_LINE_HEIGHT_PX;
  }

  if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) {
    return event.deltaY * WHEEL_PAGE_HEIGHT_PX;
  }

  return event.deltaY;
}

function getKeyboardCode(event: GestureKeyboardEventLike): string | null {
  if (event.code !== "") {
    return event.code;
  }

  if (event.key !== "") {
    return event.key;
  }

  if (Number.isFinite(event.keyCode)) {
    return `keyCode:${event.keyCode}`;
  }

  return null;
}

function getMultiTouchSnapshot(touches: ReadonlyMap<number, TouchPoint>): MultiTouchSnapshot | null {
  if (touches.size < 2) {
    return null;
  }

  const iterator = touches.values();
  const first = iterator.next().value as TouchPoint | undefined;
  const second = iterator.next().value as TouchPoint | undefined;
  if (first === undefined || second === undefined) {
    return null;
  }

  const center = {
    x: (first.position.x + second.position.x) / 2,
    y: (first.position.y + second.position.y) / 2,
  };

  return {
    center,
    distance: distance(first.position, second.position),
    angleDegrees: resolveTouchPairAngleDegrees(first.position, second.position),
  };
}

function resolveTouchPairAngleDegrees(
  first: GesturePosition,
  second: GesturePosition,
): number {
  return Math.atan2(second.y - first.y, second.x - first.x) * 180 / Math.PI;
}

function normalizeRotationDeltaDegrees(deltaDegrees: number): number {
  if (!Number.isFinite(deltaDegrees) || deltaDegrees === 0) {
    return 0;
  }

  let normalized = deltaDegrees;
  while (normalized > 180) {
    normalized -= 360;
  }

  while (normalized < -180) {
    normalized += 360;
  }

  return normalized;
}
