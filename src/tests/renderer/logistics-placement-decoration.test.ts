import { runInAction } from "mobx";
import { Graphics, Sprite, Text, Texture } from "pixi.js";
import { expect, it } from "vitest";

import type { RenderSurfaceContext } from "@/renderer/render-surface-context";
import type { DecorationSyncContext } from "@/renderer/scene/decorations/DecorationSyncContext";
import { createLogisticsPlacementCanvasDecoration } from "@/renderer/scene/decorations/LogisticsPlacementCanvasDecoration";
import { createLogisticsPlacementIdleCursorDecoration } from "@/renderer/scene/decorations/LogisticsPlacementIdleCursorDecoration";
import { createPortOverlayDecoration } from "@/renderer/scene/decorations/PortOverlayDecoration";
import { createRenderTestScene } from "@/tests/helpers/render-test-scene";
import { createWorldDocumentFromBlueprint, loadBlueprintFromFile } from "@/tests/simulation/blueprint-test-helpers";

function createDecorationContext(scene: ReturnType<typeof createRenderTestScene>): DecorationSyncContext {
  const { clientRect, center, displayRotation, gridCellPixelSize } = scene.view.state;
  const { width, height } = clientRect;
  return {
    viewportBounds: { left: 0, top: 0, width, height },
    viewportState: { width, height, resolution: 1, centerX: center.x, centerY: center.y, gridCellPixelSize, displayRotation },
    renderHost: { input: scene.input } as RenderSurfaceContext,
    theme: scene.app.state.theme,
    nowMs: 0,
  };
}

it("场景快照驱动布设传送带和布设管道标题，退出时清除", () => {
  const scene = createRenderTestScene();
  const decoration = createLogisticsPlacementCanvasDecoration();
  const context = createDecorationContext(scene);
  const state = scene.canvas.state;

  try {
    const title = decoration.container;
    if (!(title instanceof Text)) throw new Error("物流模式标题应由 Pixi Text 绘制");

    decoration.sync(context);
    expect(title.visible).toBe(false);

    runInAction(() => {
      state.activeTool = "logistics-placement";
      state.runtime.logisticsPlacement.kind = "belt";
    });
    decoration.sync(context);
    expect(title).toMatchObject({ visible: true, text: "//布设传送带" });

    runInAction(() => { state.runtime.logisticsPlacement.kind = "pipe"; });
    decoration.sync(context);
    expect(title).toMatchObject({ visible: true, text: "//布设管道" });

    runInAction(() => { state.activeTool = "single-placement"; });
    decoration.sync(context);
    expect(title).toMatchObject({ visible: true, text: "放置设备" });

    runInAction(() => { state.activeTool = "select"; });
    decoration.sync(context);
    expect(title.visible).toBe(false);
  } finally {
    decoration.destroy();
    scene.dispose();
  }
});

it("未起笔的鼠标虚影在有偏移的画布中吸附网格，起笔后清除", () => {
  const scene = createRenderTestScene();
  scene.view.actions.setViewportClientRect({ left: 200, top: 150, width: 640, height: 480 });
  const decoration = createLogisticsPlacementIdleCursorDecoration();
  const context = createDecorationContext(scene);
  const { gridCellPixelSize } = scene.view.state;
  const runtime = scene.canvas.state.runtime.logisticsPlacement;

  try {
    const cursor = decoration.container;
    if (!(cursor instanceof Graphics)) throw new Error("物流鼠标虚影应由 Pixi Graphics 绘制");

    runInAction(() => {
      scene.canvas.state.activeTool = "logistics-placement";
      runtime.kind = "belt";
      runtime.pointerMode = "mouse";
      runtime.phase = "idle";
      runtime.lastMousePosition = { x: 520 + gridCellPixelSize / 4, y: 390 + gridCellPixelSize / 4 };
    });
    decoration.sync(context);
    const { x, y, width, height } = cursor.getLocalBounds();
    expect(width).toBeCloseTo(gridCellPixelSize * 2 / 3);
    expect(height).toBeCloseTo(gridCellPixelSize * 2 / 3);
    expect(x + width / 2).toBeGreaterThan(320 - gridCellPixelSize);
    expect(x + width / 2).toBeLessThan(320 + gridCellPixelSize);
    expect(y + height / 2).toBeGreaterThan(240 - gridCellPixelSize);
    expect(y + height / 2).toBeLessThan(240 + gridCellPixelSize);

    runInAction(() => {
      runtime.lastMousePosition = { x: 520 + gridCellPixelSize * 1.25, y: 390 + gridCellPixelSize / 4 };
    });
    decoration.sync(context);
    expect(cursor.getLocalBounds().x).toBeCloseTo(x + gridCellPixelSize);
    expect(cursor.getLocalBounds().y).toBeCloseTo(y);

    runInAction(() => { runtime.phase = "drawing"; });
    decoration.sync(context);
    expect(cursor.context.instructions).toHaveLength(0);
  } finally {
    decoration.destroy();
    scene.dispose();
  }
});

it("未起笔时全局端口提示按当前物流类型绘制箭头或红叉", async () => {
  const document = createWorldDocumentFromBlueprint(loadBlueprintFromFile(
    "src/tests/fixtures/blueprints/collections/req048/generic-sprite-41.schema7.json",
  ));
  const scene = createRenderTestScene({ document });
  scene.view.actions.setViewportClientRect({ left: 0, top: 0, width: 640, height: 480 });
  const decoration = createPortOverlayDecoration();
  const arrow = new Texture({ source: Texture.WHITE.source });
  const cross = new Texture({ source: Texture.WHITE.source });
  const context = createDecorationContext(scene);
  const getTexture = async (key: string) => key.startsWith("texture-port-cross") ? cross : arrow;
  context.renderHost = { input: scene.input, textureManager: { getTexture } } as RenderSurfaceContext;

  try {
    const state = scene.canvas.state;
    runInAction(() => {
      state.activeTool = "logistics-placement";
      state.runtime.logisticsPlacement.kind = "pipe";
    });
    expect(scene.input.source.queries.resolveLogisticsDraftState()).toBeNull();
    decoration.sync(context);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    decoration.sync(context);

    const visibleTextures = () => decoration.container.children
      .filter((child): child is Sprite => child instanceof Sprite && child.visible)
      .map(({ texture }) => texture);
    expect(visibleTextures()).toEqual([arrow]);

    runInAction(() => { state.runtime.logisticsPlacement.kind = "belt"; });
    decoration.sync(context);
    expect(visibleTextures()).toEqual([cross]);
  } finally {
    decoration.destroy();
    cross.destroy();
    arrow.destroy();
    scene.dispose();
  }
});
