import { Graphics } from "pixi.js";
import { sceneBoundsToFiniteRect } from "@/shared/geometry/scene-space";
import { resolveViewportPointFromWorldPoint } from "@/shared/geometry/viewport-transform";
import { resolveAppThemeColorNumber } from "@/shared/theme/app-theme-color";
import { createDecorationRedrawGuard } from "./DecorationRedrawGuard";
import type { DecorationLayer } from "./DecorationLayer";
import type { DecorationSyncContext } from "./DecorationSyncContext";

const DIAGONAL_GUIDE_STROKE_WIDTH = 1.5;
const DIAGONAL_GUIDE_STROKE_ALPHA = 0.62;

export function createDiagonalGuideDecoration(): DecorationLayer {
  const graphics = new Graphics({ eventMode: "none", visible: false });
  const shouldRedraw = createDecorationRedrawGuard();

  return {
    container: graphics,

    sync(ctx: DecorationSyncContext): void {
      const { input } = ctx.renderHost;
      if (!input.presentation.getSnapshot().settings.gameShowDiagonalGuide) {
        if (graphics.visible) {
          graphics.clear();
          graphics.visible = false;
          shouldRedraw([]);
        }
        return;
      }

      const { areas } = input.source.snapshot.getSnapshot().space;
      const { viewportBounds, viewportState } = ctx;
      const { centerX, centerY, gridCellPixelSize, displayRotation } = viewportState;
      const color = resolveAppThemeColorNumber(ctx.theme, ctx.theme.renderer.worldMarqueeStrokeColorKey);
      if (!shouldRedraw([
        viewportBounds.left, viewportBounds.top, viewportBounds.width, viewportBounds.height,
        centerX, centerY, gridCellPixelSize, displayRotation, color,
        ...areas.flatMap(({ bounds }) => [bounds.minX, bounds.minY, bounds.maxX, bounds.maxY]),
      ])) {
        return;
      }

      graphics.clear();
      graphics.visible = true;
      const project = (x: number, y: number) => resolveViewportPointFromWorldPoint({
        worldPoint: { x, y },
        viewportBounds,
        viewportCenter: { x: centerX, y: centerY },
        gridCellPixelSize,
        displayRotation,
      });
      for (const area of areas) {
        const rect = sceneBoundsToFiniteRect(area.bounds);
        if (rect === null) continue;
        const topLeft = project(rect.x, rect.y);
        const topRight = project(rect.x + rect.width, rect.y);
        const bottomLeft = project(rect.x, rect.y + rect.height);
        const bottomRight = project(rect.x + rect.width, rect.y + rect.height);
        graphics
          .moveTo(topLeft.x, topLeft.y)
          .lineTo(bottomRight.x, bottomRight.y)
          .moveTo(topRight.x, topRight.y)
          .lineTo(bottomLeft.x, bottomLeft.y)
          .stroke({
            width: DIAGONAL_GUIDE_STROKE_WIDTH,
            color,
            alpha: DIAGONAL_GUIDE_STROKE_ALPHA,
          });
      }
    },

    destroy(): void {
      graphics.destroy();
    },
  };
}
