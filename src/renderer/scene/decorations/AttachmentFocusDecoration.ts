import { Graphics } from "pixi.js";

import { resolveAppThemeColorNumber } from "@/shared/theme/app-theme-color";
import type { DecorationLayer } from "./DecorationLayer";
import type { DecorationSyncContext } from "./DecorationSyncContext";
import {
  resolveMarqueeGridRectLayout,
} from "./MarqueeRectDecoration";

const ATTACHMENT_FOCUS_FILL_ALPHA = 0.12;
// AI-REMOVED 2026-11-28:
// Reason: 点击查看阵列仅保留焦点底色，以免叠加线框干扰阵面和满阶角花。
// Trigger: 用户要求选择阵列后隐藏线框。
// Evidence: 此装饰独立于 RangeLayer 绘制范围描边。
// Replacement: 下方焦点底色；未配置、未聚焦的白线框归 RangeLayer。
// Risk: Low
// Human Review: Required
// Original code:
// import { resolveWorldAuxiliaryStrokeWidth } from "./MarqueeRectDecoration";
// const ATTACHMENT_FOCUS_STROKE_ALPHA = 0.9;
// const ATTACHMENT_FOCUS_STROKE_SCALE = 1.2;
const ATTACHMENT_FOCUS_CORNER_RADIUS = 3;

/** 附属实体不是可选对象；这里只按查看焦点绘制一次合并区域。 */
export function createAttachmentFocusDecoration(): DecorationLayer {
  const graphics = new Graphics({ roundPixels: true });
  let lastKey = "";

  const clear = (): void => {
    if (lastKey === "") return;
    lastKey = "";
    graphics.clear();
  };

  return {
    container: graphics,

    sync(ctx: DecorationSyncContext): void {
      const focus = ctx.renderHost.input.presentation.getSnapshot().attachmentFocus;
      const document = ctx.renderHost.input.source.snapshot.getSnapshot().document;
      if (focus === null || focus.documentKey !== document.documentKey) {
        clear();
        return;
      }
      const layout = resolveMarqueeGridRectLayout({
        gridRect: focus.gridRect,
        viewportBounds: ctx.viewportBounds,
        viewportCenter: {
          x: ctx.viewportState.centerX,
          y: ctx.viewportState.centerY,
        },
        gridCellPixelSize: ctx.viewportState.gridCellPixelSize,
        displayRotation: ctx.viewportState.displayRotation,
      });
      if (layout === null) {
        clear();
        return;
      }
      const resolution = ctx.renderHost.app.renderer.resolution;
      const color = resolveAppThemeColorNumber(ctx.theme, ctx.theme.renderer.worldMarqueeStrokeColorKey);
      const key = [focus.regionId, layout.x, layout.y, layout.width, layout.height, resolution, color].join(":");
      if (key === lastKey) return;
      lastKey = key;

      graphics.clear();
      graphics
        .roundRect(layout.x, layout.y, layout.width, layout.height, ATTACHMENT_FOCUS_CORNER_RADIUS)
        .fill({ color, alpha: ATTACHMENT_FOCUS_FILL_ALPHA });
      // AI-REMOVED 2026-11-28:
      // Reason: 聚焦阵列只填充底色。
      // Trigger: 用户要求选择阵列后隐藏线框。
      // Evidence: 旧描边覆盖阵面原有的足印边缘和满阶角花交点。
      // Replacement: 上方 .fill 调用。
      // Risk: Low
      // Human Review: Required
      // Original code:
      // .stroke({
      //   width: resolveWorldAuxiliaryStrokeWidth(ctx.viewportState.gridCellPixelSize)
      //     * ATTACHMENT_FOCUS_STROKE_SCALE,
      //   color,
      //   alpha: ATTACHMENT_FOCUS_STROKE_ALPHA,
      // });
    },

    destroy(): void {
      graphics.destroy();
    },
  };
}
