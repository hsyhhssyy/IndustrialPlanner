// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { runInAction } from "mobx";
import { CanvasInteractionController, createReadonlyCanvasScene, createScenePresentation, mountCanvasSceneView } from "@/app/canvas";
import { createEditableCanvasScene } from "@/app/canvas/editable-canvas-scene";
import { attachCanvasInput } from "@/app/input";
import { createWorldDocument } from "@/domain/document/world-document";
import { EntityCollectionType } from "@/domain/editor/types/editor-types";
import type { RenderContract } from "@/domain/renderer";
import type { CanvasOperationId } from "@/domain/shared/canvas-operation";
import type { GridPoint } from "@/domain/shared/grid";
import { createAppTestWorkspace } from "@/tests/helpers/app-test-workspace";

const releases: Array<() => void> = [];
afterEach(() => {
  try {
    for (const release of releases.splice(0).reverse()) release();
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});

function setup() {
  const { app } = createAppTestWorkspace();
  releases.push(() => app.dispose());
  const disabled = new Set<CanvasOperationId>();
  const policy = {
    getOperationAvailability: (operation: CanvasOperationId) => ({ supported: operation !== "copy", enabled: !disabled.has(operation), reason: null }),
    resolvePlacementAreaIds: () => ["canvas"], validateTransition: () => [],
  };
  const bounds = { minX: null, maxX: null, minY: null, maxY: null };
  const session = app.sceneFactories.createMemorySession({ id: "input-session",
    initialDocument: createWorldDocument({ baseId: "draft_box" }), initialIntent: null,
    reduceIntent: value => value, policy,
    space: { areas: [{ id: "canvas", bounds, outerRing: { top: 0, right: 0, bottom: 0, left: 0 } }] },
  });
  releases.push(() => session.dispose());
  const createCanvas = (id: string, preparePlacement?: () => Promise<void>) => {
    const view = app.sceneFactories.createView({ id,
      initialViewport: { center: { x: 0, y: 0 }, gridSize: 1, displayRotation: 0 },
      bounds: { kind: "space", bounds, padding: 0 }, getOperationAvailability: policy.getOperationAvailability });
    view.actions.setViewportClientRect({ left: 20, top: 30, width: 800, height: 600 });
    releases.push(() => view.dispose());
    const canvas = new CanvasInteractionController({ view, registry: app.workspace.registry,
      readEditor: () => session.editor, readWorkbench: () => app, preparePlacement });
    releases.push(attachCanvasInput(canvas));
    return canvas;
  };
  return { app, session, disabled, createCanvas };
}

async function setupMarqueeFrames() {
  const { app, session } = setup();
  const { canvas, scene, dispose } = createEditableCanvasScene({
    appHost: app,
    session,
    readPalette: () => [],
    readOverlay: () => null,
  });
  releases.push(dispose);
  canvas.view.actions.setViewportClientRect({ left: 0, top: 0, width: 800, height: 600 });

  const frames = new Map<number, FrameRequestCallback>();
  let nextFrameId = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++nextFrameId, callback);
    return nextFrameId;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => { frames.delete(id); });
  const advanceFrame = (timeMs: number) => {
    for (const id of [...frames.keys()]) {
      const callback = frames.get(id);
      frames.delete(id);
      callback?.(timeMs);
    }
  };

  const readRange = () => scene.input.source.snapshot.getSnapshot().interaction?.marqueeGridRect ?? null;
  const renderedRanges: Array<ReturnType<typeof readRange>> = [];
  const renderer: RenderContract = {
    actions: {
      mountView: async () => scene.input.id,
      updateViews: () => { renderedRanges.push(readRange()); },
      invalidateView: vi.fn(),
      setViewTimePolicy: vi.fn(),
      suspendView: () => vi.fn(),
      disposeView: vi.fn(),
    },
    queries: {
      getViewContainer: () => null,
      getViewCanvas: () => null,
      getViewStatus: () => ({ phase: "ready", sampleTimeMs: 0, dirty: false, needsContinuousFrame: true }),
      subscribeFrameDemand: () => vi.fn(),
    },
    destroy: vi.fn(),
  };
  const binding = await mountCanvasSceneView({ renderer, ...scene });
  canvas.renderBinding = binding;
  canvas.actions.setActiveTool("marquee");

  const pointerAt = (cell: GridPoint) => {
    const rect = canvas.view.queries.findClientRectForGridCell(cell);
    if (rect === null) throw new Error("测试画布尚未就绪");
    return {
      pointerId: 1, pointerType: "mouse", buttons: 1,
      clientX: rect.left + rect.width / 2, clientY: rect.top + rect.height / 2,
      altKey: false, ctrlKey: false, metaKey: false, shiftKey: false,
    };
  };
  const moveTo = (cell: GridPoint) => canvas.gestureAdapter.handlePointerMove({ ...pointerAt(cell), button: -1 });
  canvas.gestureAdapter.handlePointerDown({ ...pointerAt({ x: 15, y: 10 }), button: 0 });
  moveTo({ x: 18, y: 12 });

  return { canvas, binding, frames, advanceFrame, readRange, renderedRanges, moveTo };
}

describe("canvas input ownership", () => {
  it("同一帧先处理连续鼠标拖动，再绘制静止视口中的最新选框", async () => {
    const { frames, advanceFrame, readRange, renderedRanges, moveTo } = await setupMarqueeFrames();
    const firstRange = { x: 15, y: 10, width: 4, height: 3 };
    expect(readRange()).toEqual(firstRange);
    advanceFrame(16);
    expect(renderedRanges).toEqual([firstRange]);

    moveTo({ x: 21, y: 15 });
    expect(readRange()).toEqual(firstRange);
    const queuedFrames = frames.size;
    advanceFrame(32);

    expect(renderedRanges).toEqual([firstRange, { x: 15, y: 10, width: 7, height: 6 }]);
    expect(queuedFrames).toBe(1);
  });

  it("解绑渲染时把排队中的框选移动交回独立输入帧", async () => {
    const { canvas, binding, frames, advanceFrame, readRange, renderedRanges, moveTo } = await setupMarqueeFrames();
    const firstRange = { x: 15, y: 10, width: 4, height: 3 };
    advanceFrame(16);
    moveTo({ x: 21, y: 15 });
    expect(readRange()).toEqual(firstRange);

    binding.dispose();
    canvas.renderBinding = null;
    expect(frames.size).toBe(1);
    advanceFrame(32);

    expect(readRange()).toEqual({ x: 15, y: 10, width: 7, height: 6 });
    expect(renderedRanges).toEqual([firstRange]);
    expect(frames.size).toBe(0);
  });

  it("蓝图样式编辑画布实时继承名称并固定网格、图标和草地，不修改工作台风格且不启动仿真", () => {
    const { app, session } = setup();
    runInAction(() => {
      app.internalState.settings.gameShowDeviceNames = true;
      app.internalState.settings.gameShowDeviceIcons = false;
      app.internalState.settings.showGrassBackground = true;
      app.internalState.settings.gameAlwaysShowGridLines = true;
      app.internalState.settings.gameUseBlueprintStyleDeviceImages = false;
    });
    const owner = createEditableCanvasScene({ appHost: app, session, readPalette: () => [], readOverlay: () => null });
    releases.push(() => owner.dispose());
    const settings = () => owner.scene.input.presentation.getSnapshot().settings;
    expect(settings().gameShowDeviceNames).toBe(true);
    expect(settings().gameAlwaysShowGridLines).toBe(true);
    expect(settings().gameUseBlueprintStyleDeviceImages).toBe(true);
    expect(owner.scene.input.simulation).toBeNull();
    runInAction(() => {
      app.internalState.settings.gameShowDeviceNames = false;
      app.internalState.settings.gameAlwaysShowGridLines = false;
    });
    expect(settings().gameShowDeviceNames).toBe(false);
    expect(settings()).toMatchObject({ gameAlwaysShowGridLines: true, gameShowDeviceIcons: true, showGrassBackground: false });
    expect(app.state.settings).toMatchObject({ gameAlwaysShowGridLines: false, gameShowDeviceIcons: false, showGrassBackground: true });
    expect(app.state.settings.gameUseBlueprintStyleDeviceImages).toBe(false);
  });

  it("工作台开启对角参考线后，编辑及只读预览仍关闭", () => {
    const { app, session } = setup();
    const editable = createEditableCanvasScene({ appHost: app, session, readPalette: () => [], readOverlay: () => null });
    releases.push(editable.dispose);
    const readonly = createReadonlyCanvasScene({
      appHost: app,
      id: "diagonal-guide-readonly",
      document: session.editor.document.getSnapshot(),
    });
    releases.push(readonly.dispose);

    runInAction(() => { app.internalState.settings.gameShowDiagonalGuide = true; });

    expect(editable.scene.input.presentation.getSnapshot().settings.gameShowDiagonalGuide).toBe(false);
    expect(readonly.input.presentation.getSnapshot().settings.gameShowDiagonalGuide).toBe(false);
    expect(app.state.settings.gameShowDiagonalGuide).toBe(true);
  });

  it("只从各自画布投影物流工具和未起笔的鼠标位置", () => {
    const { app, session } = setup();
    const mainCanvas = app.mainCanvas;
    const main = createScenePresentation({ app, showBaseBoundary: true,
      readTools: () => mainCanvas.state,
      readLogisticsPlacement: () => mainCanvas.state.runtime.logisticsPlacement });
    const editable = createEditableCanvasScene({ appHost: app, session, readPalette: () => [], readOverlay: () => null });
    const readonly = createReadonlyCanvasScene({ appHost: app, id: "logistics-readonly",
      document: session.editor.document.getSnapshot() });
    releases.push(main.dispose, editable.dispose, readonly.dispose);
    const readLocal = editable.scene.input.presentation.getSnapshot;
    const readMain = main.snapshot.getSnapshot;
    const readReadonly = readonly.input.presentation.getSnapshot;
    const noLogistics = { logisticsPlacementKind: null, logisticsIdleMousePosition: null };
    const mainRuntime = mainCanvas.state.runtime.logisticsPlacement;
    const localRuntime = editable.canvas.state.runtime.logisticsPlacement;

    const readonlySnapshot = readReadonly();
    const inactiveLocalSnapshot = readLocal();
    runInAction(() => {
      mainCanvas.state.activeTool = "logistics-placement";
      mainRuntime.kind = "belt";
      mainRuntime.pointerMode = "mouse";
      mainRuntime.lastMousePosition = { x: 183, y: 127 };
    });
    expect(readMain()).toMatchObject({ logisticsPlacementKind: "belt", logisticsIdleMousePosition: { x: 183, y: 127 } });
    expect(readMain().logisticsIdleMousePosition).not.toBe(mainRuntime.lastMousePosition);
    expect(readLocal()).toBe(inactiveLocalSnapshot);
    expect(readLocal()).toMatchObject(noLogistics);

    const mainSnapshot = readMain();
    runInAction(() => {
      editable.canvas.state.activeTool = "logistics-placement";
      localRuntime.kind = "pipe";
      localRuntime.pointerMode = "touch";
      localRuntime.lastMousePosition = { x: 325, y: 208 };
    });
    expect(readLocal()).toMatchObject({ logisticsPlacementKind: "pipe", logisticsIdleMousePosition: null });
    runInAction(() => { localRuntime.pointerMode = "mouse"; });
    expect(readLocal()).toMatchObject({ logisticsPlacementKind: "pipe", logisticsIdleMousePosition: { x: 325, y: 208 } });
    runInAction(() => { localRuntime.phase = "drawing"; });
    expect(readLocal()).toMatchObject({ logisticsPlacementKind: "pipe", logisticsIdleMousePosition: null });

    const drawingSnapshot = readLocal();
    runInAction(() => { localRuntime.lastMousePosition = { x: 411, y: 329 }; });
    expect(readLocal()).toBe(drawingSnapshot);
    expect(readMain()).toBe(mainSnapshot);
    expect(readReadonly()).toBe(readonlySnapshot);
    expect(readReadonly()).toMatchObject(noLogistics);

    runInAction(() => { editable.canvas.state.activeTool = "select"; });
    expect(readLocal()).toMatchObject(noLogistics);
  });

  it.each(["ctrlKey", "shiftKey"] as const)("鼠标 %s 连续放置等待动态清单后保留虚影", async modifier => {
    const { createCanvas, session } = setup();
    let ready!: () => void;
    const pending = new Promise<void>(resolve => { ready = resolve; });
    const canvas = createCanvas("async-mouse-palette", () => pending);
    canvas.gestureAdapter.handleUiButtonMouseTap({
      uiButtonId: "ui-left-dock-placement-mode-storager_1-mouse-tap", button: 0,
      altKey: false, ctrlKey: false, metaKey: false, shiftKey: false,
    });
    const pointer = { pointerId: 1, pointerType: "mouse", clientX: 420, clientY: 330,
      button: 0, buttons: 0, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, [modifier]: true };
    canvas.gestureAdapter.handlePointerMove(pointer);
    canvas.gestureAdapter.handlePointerDown({ ...pointer, buttons: 1 });
    canvas.gestureAdapter.handlePointerUp(pointer);
    expect(session.editor.document.getSnapshot().entityOrder).toHaveLength(1);
    expect(session.editor.state.collections.preview).toHaveLength(0);
    expect(canvas.state.runtime.singlePlacementContinuous).toBe(false);
    ready();
    await expect.poll(() => session.editor.state.collections.preview.length).toBe(1);
    expect(canvas.state.activeTool).toBe("single-placement");
  });

  it.each(["continue", "cancel", "dispose"] as const)("动态清单等待期间 %s 不丢失已提交实体，也不恢复已取消的虚影", async outcome => {
    const { createCanvas, session } = setup();
    let ready!: () => void;
    const pending = new Promise<void>(resolve => { ready = resolve; });
    const canvas = createCanvas("async-palette", () => pending);
    const tap = (uiButtonId: string) => canvas.gestureAdapter.handleUiButtonTouchTap({
      uiButtonId, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false,
    });
    tap("ui-left-dock-placement-mode-storager_1-touch-tap");
    tap("canvas-top-left-corner-toolbar-button-toggle-continuous-placement-on");
    tap("canvas-floating-toolbar-button-ok");
    expect(session.editor.document.getSnapshot().entityOrder).toHaveLength(1);
    expect(session.editor.state.collections.preview).toHaveLength(0);
    expect(canvas.state.activeTool).toBe("single-placement");
    await Promise.resolve();
    if (outcome === "cancel") tap("canvas-floating-toolbar-button-cancel");
    if (outcome === "dispose") canvas.dispose();
    ready();
    if (outcome === "continue") {
      await expect.poll(() => session.editor.state.collections.preview.length).toBe(1);
      expect(session.editor.state.collections.preview[0]).not.toBe(session.editor.document.getSnapshot().entityOrder[0]);
    } else {
      await pending; await Promise.resolve(); await Promise.resolve();
      expect(session.editor.state.collections.preview).toHaveLength(0);
      expect(canvas.state.activeTool).toBe("select");
    }
    expect(session.editor.document.getSnapshot().entityOrder).toHaveLength(1);
  });

  it.each(["mobile", "tablet", "desktop"] as const)("%s 放置面板只由所属画布收起，取消后恢复且不污染主工作台", deviceClass => {
    const { app, createCanvas, session } = setup();
    runInAction(() => { app.internalState.screenProfile = { ...app.state.screenProfile, deviceClass }; });
    const canvas = createCanvas("manual-panel");
    app.mainCanvas.setPlacementPanelSuppressed(true);
    const tap = (uiButtonId: string) => canvas.gestureAdapter.handleUiButtonTouchTap({
      uiButtonId, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false,
    });
    tap("ui-left-dock-placement-mode-storager_1-touch-tap");
    expect(session.editor.state.collections.preview.length).toBe(1);
    expect(canvas.state.placementPanelSuppressed).toBe(deviceClass !== "desktop");
    expect(app.internalState.workbench.leftDockSuppressed).toBe(true);
    tap("canvas-floating-toolbar-button-cancel");
    expect(canvas.state.placementPanelSuppressed).toBe(false);
    expect(session.editor.state.collections.preview.length).toBe(0);
    expect(app.internalState.workbench.leftDockSuppressed).toBe(true);
    app.mainCanvas.setPlacementPanelSuppressed(false);
    expect(app.internalState.workbench.leftDockSuppressed).toBe(false);
  });

  it.each(["mouse", "touch", "keyboard"] as const)("keeps focused Inspector %s commands while its background is suspended", (source) => {
    const { app, session } = setup();
    app.workspace.editor = session.editor;
    const canvas = app.mainCanvas;
    canvas.view.actions.setViewportClientRect({ left: 0, top: 0, width: 800, height: 600 });
    session.editor.actions.createSinglePlacementDraft({ definitionId: "storager_1", entityId: "selected", centerGridPoint: { x: 5, y: 5 } });
    expect(session.editor.actions.applyPlacementDraft()).toBe(true);
    session.editor.actions.addToCollection({ collectionType: EntityCollectionType.selection, entityId: "selected" });
    app.internalActions.openDialog("inspector");
    const resume = canvas.suspend("inspector");
    releases.push(resume);
    expect(canvas.isInputSuspended).toBe(true);
    expect(canvas.isCommandInputSuspended).toBe(false);
    expect(canvas.getFloatingButtonAvailability("canvas-floating-toolbar-button-delete").enabled).toBe(true);
    const before = { ...canvas.view.state.center };
    canvas.gestureAdapter.handleKeyDown({ code: "ArrowRight", key: "ArrowRight", keyCode: 39, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false });
    canvas.gestureActionRouter.advanceFrame(1000);
    canvas.gestureActionRouter.advanceFrame(1100);
    expect(canvas.view.state.center).toEqual(before);
    const tap = { uiButtonId: "canvas-floating-toolbar-button-delete", altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };
    const remove = () => {
      if (source === "keyboard") canvas.gestureAdapter.handleKeyDown({ code: "KeyF", key: "f", keyCode: 70, ...tap });
      else if (source === "touch") canvas.gestureAdapter.handleUiButtonTouchTap(tap);
      else canvas.gestureAdapter.handleUiButtonMouseTap({ ...tap, button: 0 });
    };
    app.internalActions.openDialog("settings");
    const closeNested = canvas.suspend("slot-config");
    expect(canvas.isCommandInputSuspended).toBe(true);
    remove();
    expect(session.editor.document.getSnapshot().entities.selected).toBeDefined();
    app.internalActions.closeDialog("settings");
    expect(canvas.isCommandInputSuspended).toBe(true);
    closeNested();
    remove();
    expect(session.editor.document.getSnapshot().entityOrder).toEqual([]);
    expect(canvas.isInputSuspended).toBe(true);
  });

  it("keeps the active draft on suspension and waits for every lease before accepting input", () => {
    const { createCanvas, session } = setup();
    const canvas = createCanvas("left");
    canvas.acquireInput();
    canvas.actions.setActiveTool("single-placement");
    session.editor.actions.createSinglePlacementDraft({ definitionId: "storager_1", entityId: "draft", centerGridPoint: { x: 5, y: 5 } });
    expect(session.editor.state.collections.preview.length).toBe(1);
    const releaseFirst = canvas.suspend();
    const releaseSecond = canvas.suspend();
    expect(canvas.state.activeTool).toBe("single-placement");
    expect(session.editor.state.collections.preview.length).toBe(1);
    expect(canvas.isOperationEnabled("move")).toBe(false);
    releaseFirst(); releaseFirst();
    expect(canvas.isInputSuspended).toBe(true);
    releaseSecond();
    expect(canvas.isOperationEnabled("move")).toBe(true);
    expect(session.editor.document.getSnapshot().entityOrder).toEqual([]);
  });

  it("retains cross-dialog endpoint selection while suspending input, then cancels it on ownership transfer", () => {
    const { createCanvas } = setup();
    const first = createCanvas("source"), second = createCanvas("target");
    first.acquireInput();
    runInAction(() => {
      first.state.toolInfo.darkPipeLink = {
        sourceBaseId: "draft_box", sourceEntityId: "inlet", sourceRole: "inlet",
        candidateEntityIds: ["outlet"], returnTool: "select",
      };
    });
    first.actions.setActiveTool("dark-pipe-link");
    const original = first.state.toolInfo.darkPipeLink;
    const resume = first.suspend("base-select");
    expect(first.state.activeTool).toBe("dark-pipe-link");
    expect(first.state.toolInfo.darkPipeLink).toBe(original);
    expect(first.isInputSuspended).toBe(true);
    expect(first.isCommandInputSuspended).toBe(true);
    resume();
    expect(first.state.toolInfo.darkPipeLink).toBe(original);
    second.acquireInput();
    expect(first.state.activeTool).toBe("select");
    expect(first.state.toolInfo.darkPipeLink).toBeNull();
  });

  it("transfers editing ownership across two cameras without sharing their viewport", () => {
    const { createCanvas, session } = setup();
    const first = createCanvas("first"), second = createCanvas("second");
    first.acquireInput(); first.actions.setActiveTool("single-placement");
    session.editor.actions.createSinglePlacementDraft({ definitionId: "storager_1", centerGridPoint: { x: 5, y: 5 } });
    second.acquireInput();
    expect(first.state.activeTool).toBe("select");
    expect(session.editor.state.collections.preview.length).toBe(0);
    first.view.actions.zoom(6);
    expect(first.view.state.gridSize).toBe(2);
    expect(second.view.state.gridSize).toBe(1);
  });

  it("rejects disabled keyboard routes and direct Editor commits using the same policy", () => {
    const { createCanvas, session, disabled } = setup();
    const canvas = createCanvas("policy");
    session.editor.actions.createSinglePlacementDraft({ definitionId: "storager_1", entityId: "placed", centerGridPoint: { x: 5, y: 5 } });
    expect(session.editor.actions.applyPlacementDraft()).toBe(true);
    session.editor.actions.addToCollection({ collectionType: EntityCollectionType.selection, entityId: "placed" });
    disabled.add("delete");
    expect(canvas.isOperationEnabled("delete")).toBe(false);
    const event = { code: "KeyF", key: "f", keyCode: 70, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };
    canvas.gestureAdapter.handleKeyDown(event);
    session.editor.actions.deleteCollection(EntityCollectionType.selection);
    expect(session.editor.document.getSnapshot().entityOrder).toEqual(["placed"]);
    disabled.delete("delete");
    canvas.gestureAdapter.handleKeyDown(event);
    expect(session.editor.document.getSnapshot().entityOrder).toEqual([]);
  });

  it("disposal is idempotent and an old suspension release cannot re-enable the canvas", () => {
    const { createCanvas } = setup();
    const canvas = createCanvas("disposed");
    const release = canvas.suspend();
    canvas.dispose(); canvas.dispose(); release();
    expect(canvas.isInputSuspended).toBe(true);
    expect(canvas.isOperationEnabled("select")).toBe(false);
    expect(() => canvas.suspend()()).not.toThrow();
  });
});

describe("problem panel entity focus", () => {
  function setupProblemFocus() {
    vi.useFakeTimers();
    const { session, createCanvas } = setup();
    const canvas = createCanvas("problem-focus");
    for (const [entityId, x] of [["first", 5], ["second", 9]] as const) {
      session.editor.actions.createSinglePlacementDraft({
        definitionId: "storager_1", entityId, centerGridPoint: { x, y: 5 },
      });
      expect(session.editor.actions.applyPlacementDraft()).toBe(true);
    }
    session.editor.actions.addToCollection({ collectionType: EntityCollectionType.selection, entityId: "first" });
    return { canvas, editor: session.editor };
  }

  it("从镜头到位起标记目标三秒，过期后保留镜头和原选区", () => {
    const { canvas, editor } = setupProblemFocus();
    canvas.focusOnProblemEntity("second");
    canvas.view.actions.advance(749);
    vi.advanceTimersByTime(1000);
    expect(canvas.problemFocusHighlight).toBeNull();

    canvas.view.actions.advance(1);
    expect(canvas.problemFocusHighlight?.entityId).toBe("second");
    expect(canvas.view.state.gridSize).toBeCloseTo(2.828427);
    const center = { ...canvas.view.state.center };
    vi.advanceTimersByTime(2999);
    expect(canvas.problemFocusHighlight?.entityId).toBe("second");
    vi.advanceTimersByTime(1);
    expect(canvas.problemFocusHighlight).toBeNull();
    expect(canvas.view.state.center).toEqual(center);
    expect(canvas.view.state.gridSize).toBeCloseTo(2.828427);
    expect([...editor.state.collections.selection]).toEqual(["first"]);
  });

  it("替换目标并重播同一目标，旧计时不能移除新标记", () => {
    const { canvas } = setupProblemFocus();
    canvas.focusOnProblemEntity("first");
    canvas.view.actions.advance(750);
    vi.advanceTimersByTime(1000);

    canvas.focusOnProblemEntity("second");
    expect(canvas.problemFocusHighlight).toBeNull();
    canvas.view.actions.advance(750);
    const second = canvas.problemFocusHighlight;
    expect(second?.entityId).toBe("second");
    vi.advanceTimersByTime(1000);

    canvas.focusOnProblemEntity("missing");
    expect(canvas.problemFocusHighlight).toBe(second);
    expect(canvas.view.queries.hasPendingMotion()).toBe(false);
    canvas.focusOnProblemEntity("second");
    expect(canvas.problemFocusHighlight?.sequence).not.toBe(second?.sequence);
    expect(canvas.problemFocusHighlight?.entityId).toBe("second");
    expect(canvas.view.state.gridSize).toBeCloseTo(2.828427);
    vi.advanceTimersByTime(2999);
    expect(canvas.problemFocusHighlight?.entityId).toBe("second");
    vi.advanceTimersByTime(1);
    expect(canvas.problemFocusHighlight).toBeNull();
  });

  it("手动移动打断在途定位，删除目标或销毁画布清除标记", () => {
    const { canvas, editor } = setupProblemFocus();
    canvas.focusOnProblemEntity("second");
    canvas.view.actions.advance(200);
    canvas.view.actions.moveViewportByClientPixelVector({
      startClientPixel: { x: 40, y: 40 },
      endClientPixel: { x: 100, y: 40 },
    });
    expect(canvas.view.queries.hasPendingMotion()).toBe(false);
    canvas.view.actions.advance(750);
    expect(canvas.problemFocusHighlight).toBeNull();

    canvas.focusOnProblemEntity("first");
    canvas.view.actions.advance(750);
    expect(canvas.problemFocusHighlight?.entityId).toBe("first");
    editor.actions.deleteCollection(EntityCollectionType.selection);
    expect(canvas.problemFocusHighlight).toBeNull();
    canvas.focusOnProblemEntity("second");
    canvas.view.actions.advance(750);
    expect(canvas.problemFocusHighlight?.entityId).toBe("second");
    canvas.dispose();
    expect(canvas.problemFocusHighlight).toBeNull();
  });
});
