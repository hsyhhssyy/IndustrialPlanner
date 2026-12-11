import { runInAction } from "mobx";
import { Graphics } from "pixi.js";
import { expect, it } from "vitest";

import { createScenePresentation } from "@/app/canvas";
import type { SceneViewInput } from "@/domain/document/scene-view-input";
import { createWorldDocument } from "@/domain/document/world-document";
import { createRegistryContract } from "@/registry";
import { createDiagonalGuideDecoration } from "@/renderer/scene/decorations/DiagonalGuideDecoration";
import type { DecorationSyncContext } from "@/renderer/scene/decorations/DecorationSyncContext";
import type { RenderSurfaceContext } from "@/renderer/render-surface-context";
import { createRenderTestScene } from "@/tests/helpers/render-test-scene";

it("在农牧用地每个区域内独立绘制 X 形对角线，并随相机、空间和显示开关刷新", () => {
  const registry = createRegistryContract();
  const base = registry.baseDefinitions.find(({ id }) => id === "wuling_agricultural_land")!;
  const document = createWorldDocument({ baseId: base.id });
  const scene = createRenderTestScene({ registry, document, space: { areas: base.areas } });
  const outerRing = { top: 0, right: 0, bottom: 0, left: 0 };
  const noFiniteArea = scene.app.sceneFactories.createReadonlySource({
    id: "no-finite-area",
    document,
    space: { areas: [
      { id: "partially-bounded", bounds: { minX: null, maxX: 44, minY: 0, maxY: 44 }, outerRing },
      { id: "unbounded", bounds: { minX: null, maxX: null, minY: null, maxY: null }, outerRing },
    ] },
  });
  const presentation = createScenePresentation({
    app: scene.app,
    readTools: scene.input.presentation.getSnapshot,
    showBaseBoundary: true,
    useWorkbenchDiagonalGuide: true,
  });
  const decoration = createDiagonalGuideDecoration();

  try {
    const graphics = decoration.container;
    if (!(graphics instanceof Graphics)) throw new Error("预期对角参考线使用 Pixi Graphics");
    type Point = readonly [x: number, y: number];
    const segment = (from: Point, to: Point) => (
      from[0] < to[0] || (from[0] === to[0] && from[1] <= to[1]) ? [from, to] : [to, from]
    );
    const lines = () => graphics.context.instructions.flatMap(instruction => {
      if (instruction.action !== "stroke") return [];
      const segments: Array<ReturnType<typeof segment>> = [];
      let previous: Point | undefined;
      for (const { action, data } of instruction.data.path.instructions) {
        const point: Point = [Number(data[0]), Number(data[1])];
        if (action !== "moveTo") {
          expect(action).toBe("lineTo");
          if (!previous) throw new Error("绘制对角线前缺少起点");
          segments.push(segment(previous, point));
        }
        previous = point;
      }
      return segments;
    });
    const expectLines = (expected: Array<ReturnType<typeof segment>>) => {
      const drawn = lines();
      expect(drawn).toHaveLength(expected.length);
      expect(drawn).toEqual(expect.arrayContaining(expected));
    };
    const input: SceneViewInput = { ...scene.input, presentation: presentation.snapshot };
    const viewport = { width: 1000, height: 800 };
    const context: DecorationSyncContext = {
      viewportBounds: { left: 0, top: 0, ...viewport },
      viewportState: { ...viewport, resolution: 1, centerX: 70, centerY: 20, gridCellPixelSize: 4, displayRotation: 0 },
      renderHost: { input } as RenderSurfaceContext,
      theme: scene.app.state.theme,
      nowMs: 0,
    };

    decoration.sync(context);
    expect(lines()).toEqual([]);

    runInAction(() => {
      scene.app.internalState.settings.gameAlwaysShowGridLines = false;
      scene.app.internalState.settings.gameShowDiagonalGuide = true;
    });
    decoration.sync(context);
    expect(graphics.visible).toBe(true);
    const unrotatedLines = [
      segment([220, 320], [396, 496]), segment([396, 320], [220, 496]),
      segment([636, 320], [788, 472]), segment([788, 320], [636, 472]),
    ];
    expectLines(unrotatedLines);
    decoration.sync(context);
    expectLines(unrotatedLines);

    const movedAndRotated: DecorationSyncContext = {
      ...context,
      viewportState: { ...context.viewportState, centerX: 72, centerY: 24, gridCellPixelSize: 5, displayRotation: 90 },
    };
    decoration.sync(movedAndRotated);
    const rotatedLines = [
      segment([620, 40], [400, 260]), segment([620, 260], [400, 40]),
      segment([620, 560], [430, 750]), segment([620, 750], [430, 560]),
    ];
    expectLines(rotatedLines);

    const unboundedInput: SceneViewInput = { ...input, source: noFiniteArea.source };
    decoration.sync({
      ...movedAndRotated,
      renderHost: { input: unboundedInput } as RenderSurfaceContext,
    });
    expect(lines()).toEqual([]);

    decoration.sync(movedAndRotated);
    expectLines(rotatedLines);
    runInAction(() => { scene.app.internalState.settings.gameShowDiagonalGuide = false; });
    decoration.sync(movedAndRotated);
    expect(graphics.visible).toBe(false);
    expect(lines()).toEqual([]);
    runInAction(() => { scene.app.internalState.settings.gameShowDiagonalGuide = true; });
    decoration.sync(movedAndRotated);
    expectLines(rotatedLines);
  } finally {
    decoration.destroy();
    presentation.dispose();
    noFiniteArea.dispose();
    scene.dispose();
  }
});
