import { createRegionLabelStyle, resolveRegionLabelLayout, resolveRegionLabelText } from "@/shared/geometry/region-label-layout";
// AI-REMOVED 2026-11-12:
// Reason: 区域标签绘制与 App 命中测试共享样式及布局，Renderer 不持有编辑动作。
// Trigger: REQ-048 D5/D6 只读场景与输入归属。
// Evidence: 原 pointertap 已归档；重复计算会产生标签命中偏差。
// Replacement: shared/geometry/region-label-layout.ts
// Risk: 需真实浏览器验证旋转与边缘标签命中。
// Human Review: Required
// Original code:
// import type { TextStyleOptions } from "pixi.js";
import { Container, Graphics, Text } from "pixi.js";

import type { RegionAnnotation } from "@/domain/document/region-annotation";
import type { ScenePresentation } from "@/domain/document/scene-view-input";
import type { GridFloatPoint, GridRect } from "@/domain/shared/grid";
import {
  createRegionOutlineSegments,
  // normalizeRegionRects 已移至共享标签布局。
  resolveRegionGridArea,
  // resolveRegionShapeSummary 已移至共享标签布局。
  type RegionOutlineSegment,
} from "@/shared/geometry/region-rects";
import {
  resolveViewportPointFromWorldPoint,
  resolveViewportRectFromWorldGridRect,
} from "@/shared/geometry/viewport-transform";

import type { DecorationLayer } from "./DecorationLayer";
import type { DecorationSyncContext } from "./DecorationSyncContext";
import { createDecorationRedrawGuard } from "./DecorationRedrawGuard";
import { resolveWorldAuxiliaryStrokeWidth } from "./MarqueeRectDecoration";

const REGION_FILL_ALPHA = 0.13;
const REGION_PREVIEW_FILL_ALPHA = 0.18;
const REGION_OUTLINE_ALPHA = 0.82;
const REGION_SELECTED_OUTLINE_ALPHA = 1;
const REGION_LABEL_MARGIN = 8;
const REGION_LAYOUT_LABEL_GAP = 4;

interface DisplayRegion {
  readonly annotation: RegionAnnotation;
  readonly kind: "persistent" | "draft" | "placement" | "layout";
  readonly highlighted: boolean;
  readonly labelAnchor?: GridFloatPoint;
}

interface RegionLabelEntry {
  readonly text: Text;
  readonly regionId: string;
}

export function createRegionAnnotationBackgroundDecoration(): DecorationLayer {
  const graphics = new Graphics({ roundPixels: true });
  const shouldRedraw = createRegionRedrawGuard();

  return {
    container: graphics,
    sync(ctx) {
      const regions = resolveDisplayRegions(ctx);
      const layoutRegions = ctx.renderHost.input.presentation.getSnapshot()?.regionAnnotations;
      const redraw = shouldRedraw(ctx, regions, layoutRegions);
      ctx.profiler?.count("regionBackground.redraws", redraw ? 1 : 0);
      if (!redraw) return;
      graphics.clear();
      for (const region of [...resolveLayoutDisplayRegions(layoutRegions), ...regions]) {
        const color = parseRegionColor(region.annotation.color);
        for (const rect of region.annotation.rects) {
          const layout = resolveRegionRectLayout(ctx, rect);
          if (layout === null) {
            continue;
          }
          graphics
            .rect(layout.left, layout.top, layout.width, layout.height)
            .fill({
              color,
              alpha: region.kind === "persistent" || region.kind === "layout" ? REGION_FILL_ALPHA : REGION_PREVIEW_FILL_ALPHA,
            });
        }
      }
    },
    destroy() {
      graphics.destroy({ children: true });
    },
  };
}

export function createRegionAnnotationOverlayDecoration(): DecorationLayer {
  const container = new Container();
  const shouldRedraw = createRegionRedrawGuard();
  const outline = new Graphics({ roundPixels: true });
  const marquee = new Graphics({ roundPixels: true });
  const layoutOutlines = new WeakMap<RegionAnnotation, readonly RegionOutlineSegment[]>();
  let marqueeLabel: Text | null = null;
  const labels = new Map<string, RegionLabelEntry>();
  container.addChild(outline, marquee);

  return {
    container,
    sync(ctx) {
      const regions = resolveDisplayRegions(ctx);
      const layoutRegions = ctx.renderHost.input.presentation.getSnapshot()?.regionAnnotations;
      const redraw = shouldRedraw(ctx, regions, layoutRegions);
      ctx.profiler?.count("regionOverlay.redraws", redraw ? 1 : 0);
      if (!redraw) return;
      outline.clear();
      marquee.clear();
      const activeLabelKeys = new Set<string>();

      for (const region of [...resolveLayoutDisplayRegions(layoutRegions), ...regions]) {
        let segments = region.kind === "layout" ? layoutOutlines.get(region.annotation) : undefined;
        if (segments === undefined) {
          segments = createRegionOutlineSegments(region.annotation.rects);
          if (region.kind === "layout") layoutOutlines.set(region.annotation, segments);
        }
        drawRegionOutline({ ctx, graphics: outline, region, segments });
        const labelKey = `${region.kind}:${region.annotation.id}`;
        const label = resolveRegionLabel({
          container,
          labels,
          labelKey,
          regionId: region.annotation.id,
          ctx,
        });
        activeLabelKeys.add(labelKey);
        syncRegionLabel({ ctx, label, region });
      }

      for (const [key, entry] of labels) {
        entry.text.visible = activeLabelKeys.has(key);
      }

      const draftMarquee = ctx.renderHost.input.presentation.getSnapshot()?.settings?.showRegionAnnotations === true
        ? ctx.renderHost.input.source.snapshot.getSnapshot().interaction?.regionAnnotations.draftMarqueeGridRect ?? null
        : null;
      if (draftMarquee !== null && marqueeLabel === null) {
        marqueeLabel = new Text({ text: "", style: createRegionLabelStyle(0xffffff) });
        marqueeLabel.anchor.set(1, 0);
        marqueeLabel.roundPixels = true;
        container.addChild(marqueeLabel);
      }
      if (marqueeLabel !== null) {
        syncRegionDraftMarquee(ctx, marquee, marqueeLabel);
      }
    },
    destroy() {
      labels.clear();
      container.destroy({ children: true });
    },
  };
}

function createRegionRedrawGuard() {
  const shouldRedraw = createDecorationRedrawGuard();
  let previousLayoutRegions: ScenePresentation["regionAnnotations"];
  return (ctx: DecorationSyncContext, regions: readonly DisplayRegion[], layoutRegions: ScenePresentation["regionAnnotations"]) => {
    const drawingChanged = shouldRedraw(resolveRegionDrawingInputs(ctx, regions));
    const layoutChanged = previousLayoutRegions !== layoutRegions;
    previousLayoutRegions = layoutRegions;
    return drawingChanged || layoutChanged;
  };
}

/** 区域交互可在文档版本不变时更新，必须包含悬停、草稿、语言和逐矩形坐标。 */
function resolveRegionDrawingInputs(ctx: DecorationSyncContext, regions: readonly DisplayRegion[]) {
  const settings = ctx.renderHost.input.presentation.getSnapshot()?.settings;
  const state = ctx.renderHost.input.source.snapshot.getSnapshot().interaction?.regionAnnotations;
  const marquee = settings?.showRegionAnnotations === true ? state?.draftMarqueeGridRect : null;
  const inputs: Array<string | number | boolean | null | undefined> = [
    ctx.viewportBounds.left, ctx.viewportBounds.top,
    ctx.viewportBounds.width, ctx.viewportBounds.height,
    ctx.viewportState.centerX, ctx.viewportState.centerY,
    ctx.viewportState.gridCellPixelSize, ctx.viewportState.displayRotation,
    settings?.locale, settings?.showRegionAnnotations,
    marquee?.x, marquee?.y, marquee?.width, marquee?.height, state?.draftOperation,
    regions.length,
  ];
  for (const region of regions) {
    const { annotation } = region;
    inputs.push(region.kind, region.highlighted, annotation.id, annotation.name, annotation.color, annotation.rects.length);
    for (const rect of annotation.rects) inputs.push(rect.x, rect.y, rect.width, rect.height);
  }
  return inputs;
}

function resolveDisplayRegions(ctx: DecorationSyncContext): DisplayRegion[] {
  const source = ctx.renderHost.input.source;
  const app = ctx.renderHost.input.presentation.getSnapshot();
  if (source === null || app?.settings?.showRegionAnnotations !== true) {
    return [];
  }

  const state = source.snapshot.getSnapshot().interaction?.regionAnnotations;
  const draftId = state?.draft?.id ?? null;
  const persistent = source.snapshot.getSnapshot().document.regions
    .filter((region) => region.id !== draftId && !state?.hiddenIds.includes(region.id))
    .map((annotation): DisplayRegion => ({
      annotation,
      kind: "persistent",
      highlighted: annotation.id === state?.selectedId || annotation.id === state?.hoveredId,
    }));
  const draft = state?.draft == null
    ? []
    : [{
      annotation: state.draft,
      kind: "draft" as const,
      highlighted: true,
    }];
  const placement = (state?.placementPreview ?? []).map((annotation): DisplayRegion => ({
    annotation,
    kind: "placement",
    highlighted: true,
  }));

  return [...persistent, ...placement, ...draft];
}

function resolveLayoutDisplayRegions(regions: ScenePresentation["regionAnnotations"]): DisplayRegion[] {
  return regions?.map(({ annotation, labelAnchor }) => ({
    annotation, labelAnchor, kind: "layout", highlighted: false,
  })) ?? [];
}

function drawRegionOutline(options: {
  readonly ctx: DecorationSyncContext;
  readonly graphics: Graphics;
  readonly region: DisplayRegion;
  readonly segments: readonly RegionOutlineSegment[];
}): void {
  const color = parseRegionColor(options.region.annotation.color);
  for (const segment of options.segments) {
    const start = resolveRegionPoint(options.ctx, segment.x1, segment.y1);
    const end = resolveRegionPoint(options.ctx, segment.x2, segment.y2);
    options.graphics.moveTo(start.x, start.y).lineTo(end.x, end.y);
  }
  options.graphics.stroke({
    color,
    alpha: options.region.highlighted ? REGION_SELECTED_OUTLINE_ALPHA : REGION_OUTLINE_ALPHA,
    width: resolveWorldAuxiliaryStrokeWidth(options.ctx.viewportState.gridCellPixelSize)
      * (options.region.highlighted ? 1.6 : 1),
  });
}

function resolveRegionLabel(options: {
  readonly container: Container;
  readonly labels: Map<string, RegionLabelEntry>;
  readonly labelKey: string;
  readonly regionId: string;
  readonly ctx: DecorationSyncContext;
}): Text {
  const existing = options.labels.get(options.labelKey);
  if (existing !== undefined) {
    return existing.text;
  }

  const text = new Text({ text: "", style: createRegionLabelStyle(0xffffff) });
  text.anchor.set(0.5);
  text.roundPixels = true;
// AI-REMOVED 2026-11-12:
// Reason: 统一只读场景输入，退出专用预览与隐式写动作。
// Trigger: REQ-048 D5/D6。
// Evidence: 同一场景需要用于静态、内存和主画布，不能伪造 Editor 或 Workspace。
// Replacement: App Canvas region label input
// Risk: 原交互入口需迁移 App。
// Human Review: Required
// Original code:
//   text.eventMode = "static";
//   text.cursor = "pointer";
//   text.on("pointertap", () => {
//     options.ctx.renderHost.input.source?.actions.selectRegion(options.regionId);
//   });
//
  text.eventMode = "none";
  options.container.addChild(text);
  options.labels.set(options.labelKey, { text, regionId: options.regionId });
  return text;
}

function syncRegionLabel(options: {
  readonly ctx: DecorationSyncContext;
  readonly label: Text;
  readonly region: DisplayRegion;
}): void {
// AI-REMOVED 2026-11-12:
// Reason: 区域标签绘制与 App 命中测试共享样式及布局，Renderer 不持有编辑动作。
// Trigger: REQ-048 D5/D6 只读场景与输入归属。
// Evidence: 原 pointertap 已归档；重复计算会产生标签命中偏差。
// Replacement: resolveRegionLabelLayout / resolveRegionLabelText
// Risk: 需真实浏览器验证旋转与边缘标签命中。
// Human Review: Required
// Original code:
//   const rect = resolveRegionLabelRect(options.region.annotation.rects);
//   if (rect === null) {
//     options.label.visible = false;
//     return;
//   }
//
//   const layout = resolveRegionRectLayout(options.ctx, rect);
//   if (layout === null) {
//     options.label.visible = false;
//     return;
//   }
//
//   const showSummary = options.region.highlighted || options.region.kind !== "persistent";
//   const cellUnit = options.ctx.renderHost.input.presentation.getSnapshot()?.settings?.locale === "en-US"
//     ? "cells"
//     : "格";
//   options.label.visible = true;
//   options.label.text = showSummary
//     ? `${options.region.annotation.name}\n${resolveRegionShapeSummary(options.region.annotation.rects, cellUnit)}`
//     : options.region.annotation.name;
//   options.label.style = createRegionLabelStyle(parseRegionColor(options.region.annotation.color));
//   options.label.x = clamp(
//     layout.left + layout.width / 2,
//     REGION_LABEL_MARGIN + options.label.width / 2,
//     Math.max(
//       REGION_LABEL_MARGIN + options.label.width / 2,
//       options.ctx.viewportBounds.width - REGION_LABEL_MARGIN - options.label.width / 2,
//     ),
//   );
//   options.label.y = clamp(
//     layout.top + layout.height / 2,
//     REGION_LABEL_MARGIN + options.label.height / 2,
//     Math.max(
//       REGION_LABEL_MARGIN + options.label.height / 2,
//       options.ctx.viewportBounds.height - REGION_LABEL_MARGIN - options.label.height / 2,
//     ),
//   );
  options.label.text = resolveRegionLabelText(
    options.region.annotation,
    options.region.highlighted || options.region.kind === "draft" || options.region.kind === "placement",
    options.ctx.renderHost.input.presentation.getSnapshot()?.settings?.locale === "en-US" ? "cells" : "格",
  );
  options.label.style = createRegionLabelStyle(parseRegionColor(options.region.annotation.color));
  const anchor = options.region.labelAnchor;
  if (anchor !== undefined) {
    const point = resolveRegionPoint(options.ctx, anchor.x, anchor.y);
    options.label.x = point.x;
    options.label.y = point.y - REGION_LAYOUT_LABEL_GAP - options.label.height / 2;
    options.label.visible = true;
    return;
  }
  const layout = resolveRegionLabelLayout({
    rects: options.region.annotation.rects,
    viewportBounds: options.ctx.viewportBounds,
    viewportCenter: { x: options.ctx.viewportState.centerX, y: options.ctx.viewportState.centerY },
    gridCellPixelSize: options.ctx.viewportState.gridCellPixelSize,
    displayRotation: options.ctx.viewportState.displayRotation,
    labelWidth: options.label.width,
    labelHeight: options.label.height,
  });
  options.label.visible = layout !== null;
  if (layout !== null) {
    options.label.x = layout.left + layout.width / 2;
    options.label.y = layout.top + layout.height / 2;
  }

}

function syncRegionDraftMarquee(
  ctx: DecorationSyncContext,
  graphics: Graphics,
  label: Text,
): void {
  const source = ctx.renderHost.input.source;
  const app = ctx.renderHost.input.presentation.getSnapshot();
  const state = source.snapshot.getSnapshot().interaction?.regionAnnotations;
  const rect = state?.draftMarqueeGridRect ?? null;
  const draft = state?.draft ?? null;
  if (source === null || app?.settings?.showRegionAnnotations !== true || rect === null || draft === null) {
    label.visible = false;
    return;
  }

  const layout = resolveRegionRectLayout(ctx, rect);
  if (layout === null) {
    label.visible = false;
    return;
  }
  const color = state?.draftOperation === "subtract" ? 0xef4444 : parseRegionColor(draft.color);
  graphics
    .rect(layout.left, layout.top, layout.width, layout.height)
    .fill({ color, alpha: 0.16 })
    .stroke({
      color,
      alpha: 1,
      width: resolveWorldAuxiliaryStrokeWidth(ctx.viewportState.gridCellPixelSize) * 1.8,
    });

  const totalArea = resolveRegionGridArea(draft.rects);
  const isEnglish = app?.settings?.locale === "en-US";
  label.visible = true;
  label.text = isEnglish
    ? `Box: ${rect.width} × ${rect.height} cells · Region: ${totalArea} cells`
    : `当前框：${rect.width} × ${rect.height} 格 · 区域：${totalArea} 格`;
  label.style = createRegionLabelStyle(color);
  label.x = clamp(
    layout.left + layout.width,
    REGION_LABEL_MARGIN + label.width,
    Math.max(
      REGION_LABEL_MARGIN + label.width,
      ctx.viewportBounds.width - REGION_LABEL_MARGIN,
    ),
  );
  label.y = clamp(
    layout.top + layout.height + 4,
    REGION_LABEL_MARGIN,
    Math.max(
      REGION_LABEL_MARGIN,
      ctx.viewportBounds.height - REGION_LABEL_MARGIN - label.height,
    ),
  );
}

// AI-REMOVED 2026-11-12:
// Reason: 区域标签绘制与 App 命中测试共享样式及布局，Renderer 不持有编辑动作。
// Trigger: REQ-048 D5/D6 只读场景与输入归属。
// Evidence: 原 pointertap 已归档；重复计算会产生标签命中偏差。
// Replacement: shared/geometry/region-label-layout.ts
// Risk: 需真实浏览器验证旋转与边缘标签命中。
// Human Review: Required
// Original code:
// function resolveRegionLabelRect(rects: readonly GridRect[]): GridRect | null {
//   return normalizeRegionRects(rects)
//     .sort((left, right) => (
//       right.width * right.height - left.width * left.height
//       || left.y - right.y
//       || left.x - right.x
//     ))[0] ?? null;
// }
function resolveRegionRectLayout(ctx: DecorationSyncContext, rect: GridRect) {
  return resolveViewportRectFromWorldGridRect({
    gridRect: rect,
    viewportBounds: ctx.viewportBounds,
    viewportCenter: {
      x: ctx.viewportState.centerX,
      y: ctx.viewportState.centerY,
    },
    gridCellPixelSize: ctx.viewportState.gridCellPixelSize,
    displayRotation: ctx.viewportState.displayRotation,
  });
}

function resolveRegionPoint(ctx: DecorationSyncContext, x: number, y: number) {
  return resolveViewportPointFromWorldPoint({
    viewportBounds: ctx.viewportBounds,
    viewportCenter: {
      x: ctx.viewportState.centerX,
      y: ctx.viewportState.centerY,
    },
    gridCellPixelSize: ctx.viewportState.gridCellPixelSize,
    displayRotation: ctx.viewportState.displayRotation,
    worldPoint: { x, y },
  });
}

// AI-REMOVED 2026-11-12:
// Reason: 区域标签绘制与 App 命中测试共享样式及布局，Renderer 不持有编辑动作。
// Trigger: REQ-048 D5/D6 只读场景与输入归属。
// Evidence: 原 pointertap 已归档；重复计算会产生标签命中偏差。
// Replacement: shared/geometry/region-label-layout.ts
// Risk: 需真实浏览器验证旋转与边缘标签命中。
// Human Review: Required
// Original code:
// function createRegionLabelStyle(color: number): TextStyleOptions {
//   return {
//     align: "center",
//     fill: color,
//     fontFamily: "system-ui, sans-serif",
//     fontSize: 12,
//     fontWeight: "700",
//     lineHeight: 14,
//     stroke: {
//       color: 0x101419,
//       width: 3,
//       alpha: 0.8,
//     },
//   };
// }
function parseRegionColor(color: string): number {
  return Number.parseInt(color.slice(1), 16);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}
