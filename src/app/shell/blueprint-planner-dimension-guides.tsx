import type { GridPoint } from "@/domain/shared/grid";
import { manualBusCorner, manualBusLineStartsAtIntersection, manualBusSegmentRange, manualCanvasBusLines, manualCanvasEdges, resolveManualPortArt, rotateManualCanvasEdge, visibleManualBusSegments, type ManualCanvasFrame, type ManualPortMarker } from "./blueprint-planner-manual-frame";
export { rotateManualCanvasEdge } from "./blueprint-planner-manual-frame";
// AI-REMOVED 2026-11-21: Reason: 取货口提示改为CSS视口定位。Trigger: 用户最新订正。
// Evidence: 提示不得依赖世界边界。Replacement: busHint边选择器。Risk: Low。Human Review: Required
// Original code:
// import type { SceneSpace } from "@/domain/shared/scene-space";
import { manualBoundarySides, manualBusEdge } from "@/shared/planner-manual-devices";
import { matchManualPlacements } from "@/shared/planner-manual-binding";
import { createItemIconAssetUrl, createPublicAssetUrl } from "@/shared/browser/public-asset-url";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import { observer } from "mobx-react-lite";
import type { BlueprintPlannerManualLayout, BlueprintPlannerOptions } from "@/domain/blueprint-planner";
// AI-REMOVED 2026-12-02: 世界格投影交给预摆画框；原尺寸线实现见下方审计。
// Trigger: REQ-015；Evidence: 画框统一转角；Replacement: manualCanvasEdges；Risk: Low；Human Review: Required。
// import { rotateManualPoint } from "@/shared/geometry/manual-layout-transform";
import { resolveViewportPointFromWorldPoint, resolveViewportVectorFromWorldVector } from "@/shared/geometry/viewport-transform";
import type { CanvasInteractionController } from "../canvas";
import styles from "./blueprint-planner-manual.module.scss";

// AI-REMOVED 2026-12-02:
// Reason: 使用同一逻辑画框投影固定及开放边界、存取线和仓库口。
// Trigger: REQ-015 统一预摆画布。
// Evidence: 旧尺寸线无限贯穿视口，只在固定朝向投影精确和最大尺寸。
// Replacement: 下方 BlueprintPlannerDimensionGuides。
// Risk: 需要核对三种构形与四个视角。
// Human Review: Required
// Original code:
// /** 虚线仅供量取尺寸。真实锁边由 SceneSpace 绘制，并独立参与放置约束。 */
// export const BlueprintPlannerDimensionGuides = observer(function BlueprintPlannerDimensionGuides({ layout, limits, canvas }: {
//   layout: BlueprintPlannerManualLayout;
//   limits: BlueprintPlannerOptions["dimensionLimits"];
//   canvas: CanvasInteractionController;
// }) {
//   if (layout.orientation !== "fixed" || !limits) return null;
//   const position = layout.boundary.position;
//   const view = canvas.view.state;
//   const rotation = layout.boundary.rotation ?? 0;
//   const guides = [];
//   for (const axis of ["x", "y"] as const) {
//     const lower = axis === "x" ? position?.left : position?.top;
//     const upper = axis === "x" ? position?.right : position?.base;
//     const exact = axis === "x" ? limits.exactBaseLength : limits.exactSideLength;
//     const span = exact ?? (axis === "x" ? limits.maxBaseLength : limits.maxSideLength);
//     if (span === undefined || (exact !== undefined && (lower != null || upper != null))) continue;
//     const start = lower ?? (upper != null ? upper - span : axis === "x" ? 0 : 16 - span);
//     for (const side of ["start", "end"] as const) {
//       if (side === "start" ? lower != null : upper != null) continue;
//       const offset = side === "start" ? start : start + span;
//       const point = resolveViewportPointFromWorldPoint({ viewportBounds: view.clientRect, viewportCenter: view.center,
//         gridCellPixelSize: view.gridCellPixelSize, displayRotation: view.displayRotation,
//         worldPoint: rotateManualPoint(axis === "x" ? { x: offset, y: 0 } : { x: 0, y: offset }, rotation) });
//       const vertical = (axis === "x") === ((rotation + view.displayRotation) % 180 === 0);
//       const pixel = vertical ? point.x - view.clientRect.left : point.y - view.clientRect.top;
//       guides.push(<line key={axis + side} data-axis={axis} data-side={side}
//         x1={vertical ? pixel : 0} x2={vertical ? pixel : "100%"} y1={vertical ? 0 : pixel} y2={vertical ? "100%" : pixel} />);
//     }
//   }
//   if (!guides.length) return null;
//   return <svg aria-hidden="true" data-dimension-guides="true" className={styles.dimensionGuides}>{guides}</svg>;
// });
//
/** 存取口提示固定在对应视口边中点，不接收指针事件。 */
export const BlueprintPlannerBusPortHints = observer(function BlueprintPlannerBusPortHints({ layout, shape, registry, label }: {
  layout: BlueprintPlannerManualLayout; shape: BlueprintPlannerOptions["warehouseBus"];
  registry: RegistryContract; label: string;
}) {
  const matched = matchManualPlacements(layout.preparation.nodes, layout.boundary.assignments, layout.mode).assignments;
  return <div className={styles.busHints} data-bus-hints="true">
    {manualBoundarySides(shape).map(role => {
      const edge = manualBusEdge(shape, layout.boundary.busEdges, role);
      const items = layout.boundary.assignments.filter(entry => entry.side === role).flatMap(entry => {
        const node = matched.get(entry.referenceNode.id);
        return node ? [...new Set((node.outputs.length ? node.outputs : node.inputs).map(flow => flow.itemId))] : [];
      });
      if (!items.length) return null;
      return <div key={role} className={styles.busHint} data-bus-hint-role={role} data-bus-hint-edge={edge}>
        <span>{label}</span><div>{items.map((id, index) => <img key={`${id}-${index}`} src={createItemIconAssetUrl(registry.queries.findItemDefinition(id)?.iconId ?? id)} alt="" />)}</div>
      </div>;
    })}
  </div>;
});

// AI-REMOVED 2026-11-21:
// Reason: 提示始终固定在视口边中点，不再跟随锁边投影或因世界边离屏隐藏。
// Trigger: 用户最新订正。
// Evidence: 取货口物品在平移、缩放及锁边离屏时应保持视口像素位置。
// Replacement: 上方纯CSS边定位组件。
// Risk: Low；真实锁边仍由Renderer绘制。Human Review: Required
// Original code:
// /** 存取口提示独立于相机旋转，不接收指针事件。 */
// export const BlueprintPlannerBusPortHints = observer(function BlueprintPlannerBusPortHints({ layout, shape, canvas, registry, label, space }: {
//   layout: BlueprintPlannerManualLayout; shape: BlueprintPlannerOptions["warehouseBus"];
//   canvas: CanvasInteractionController; registry: RegistryContract; label: string; space: SceneSpace;
// }) {
//   const view = canvas.view.state;
//   const bounds = space.areas[0]?.bounds;
//   const position = bounds ? { left: bounds.minX, right: bounds.maxX, top: bounds.minY, base: bounds.maxY } : null;
//   const width = view.clientRect.width, height = view.clientRect.height;
//   const matched = matchManualPlacements(layout.preparation.nodes, layout.boundary.assignments, layout.mode).assignments;
//   const project = (x: number, y: number) => resolveViewportPointFromWorldPoint({ viewportBounds: { left: 0, top: 0, width, height },
//     viewportCenter: view.center, gridCellPixelSize: view.gridCellPixelSize, displayRotation: view.displayRotation, worldPoint: { x, y } });
//   const lower = project(position?.left ?? view.center.x, position?.top ?? view.center.y);
//   const upper = project(position?.right ?? view.center.x, position?.base ?? view.center.y);
//   const clamp = (value: number, size: number) => Math.max(18, Math.min(Math.max(18, size - 18), value));
//   return <div className={styles.busHints} data-bus-hints="true">
//     {manualBoundarySides(shape).map(role => {
//       const edge = manualBusEdge(shape, layout.boundary.busEdges, role);
//       const horizontal = edge === "top" || edge === "bottom";
//       const locked = position?.[edge === "bottom" ? "base" : edge] != null;
//       const midpoint = !locked ? (horizontal ? width : height) / 2 : horizontal ? (Math.max(0, position?.left != null ? lower.x : 0) + Math.min(width, position?.right != null ? upper.x : width)) / 2
//         : (Math.max(0, position?.top != null ? lower.y : 0) + Math.min(height, position?.base != null ? upper.y : height)) / 2;
//       const segmentStart = horizontal ? position?.left != null ? lower.x : 0 : position?.top != null ? lower.y : 0;
//       const segmentEnd = horizontal ? position?.right != null ? upper.x : width : position?.base != null ? upper.y : height;
//       if (locked && Math.max(0, segmentStart) >= Math.min(horizontal ? width : height, segmentEnd)) return null;
//       const x = horizontal ? clamp(midpoint, width) : edge === "left" ? locked ? clamp(lower.x + 18, width) : 18 : locked ? clamp(upper.x - 18, width) : width - 18;
//       const y = horizontal ? edge === "top" ? locked ? clamp(lower.y + 18, height) : 18 : locked ? clamp(upper.y - 18, height) : height - 18 : clamp(midpoint, height);
//       const items = layout.boundary.assignments.filter(entry => entry.side === role).flatMap(entry => {
//         const node = matched.get(entry.referenceNode.id);
//         return node ? [...new Set((node.outputs.length ? node.outputs : node.inputs).map(flow => flow.itemId))] : [];
//       });
//       if (!items.length) return null;
//       const linePixel = horizontal ? edge === "top" ? lower.y : upper.y : edge === "left" ? lower.x : upper.x;
//       if (locked && (linePixel < 0 || linePixel > (horizontal ? height : width))) return null;
//       return <div key={role} className={styles.busHint} data-bus-hint-role={role} data-bus-hint-edge={edge} data-locked={locked} style={{ left: x, top: y }}>
//         <span>{label}</span><div>{items.map((id, index) => <img key={`${id}-${index}`} src={createItemIconAssetUrl(registry.queries.findItemDefinition(id)?.iconId ?? id)} alt="" />)}</div>
//       </div>;
//     })}
//   </div>;
// });

export interface ManualCanvasPortView {
  id: string;
  marker: ManualPortMarker;
  definitionId: string;
  itemId: string;
  selected: boolean;
  preview?: boolean;
}

export const BlueprintPlannerDimensionGuides = observer(function BlueprintPlannerDimensionGuides({
  frame, layout, shape, canvas, ports, registry,
}: {
  frame: ManualCanvasFrame;
  layout: BlueprintPlannerManualLayout;
  shape: BlueprintPlannerOptions["warehouseBus"];
  canvas: CanvasInteractionController;
  ports: readonly ManualCanvasPortView[];
  registry: RegistryContract;
}) {
  const view = canvas.view.state;
  const project = (worldPoint: GridPoint) => {
    const point = resolveViewportPointFromWorldPoint({ viewportBounds: view.clientRect, viewportCenter: view.center,
      gridCellPixelSize: view.gridCellPixelSize, displayRotation: view.displayRotation, worldPoint });
    return { x: point.x - view.clientRect.left, y: point.y - view.clientRect.top };
  };
  const line = (a: GridPoint, b: GridPoint) => {
    const start = project(a), end = project(b);
    return { x1: start.x, y1: start.y, x2: end.x, y2: end.y };
  };
  const busLines = manualCanvasBusLines(frame, shape, layout.boundary.busEdges);
  const base = busLines[0]!, cornerSide = shape === "corner" ? busLines[1] : undefined;
  const busDefinition = registry.queries.findEntityDefinition("log_hongs_bus");
  const sourceDefinition = registry.queries.findEntityDefinition("log_hongs_bus_source");
  const corner = cornerSide && sourceDefinition ? manualBusCorner(base, cornerSide, sourceDefinition.footprint) : null;
  const source = corner && { x: corner.rect.x + corner.rect.width / 2, y: corner.rect.y + corner.rect.height / 2 };
  const spriteUrl = (id: string) => createPublicAssetUrl(`blueprint-view/sprites/${id}.webp`);
  return <svg aria-hidden="true" data-dimension-guides="true" className={styles.manualFrame}>
    {manualCanvasEdges(frame).map(edge => <line key={edge.edge} className={styles.frameEdge}
      data-edge={rotateManualCanvasEdge(edge.edge, view.displayRotation)} data-axis={edge.horizontal ? "y" : "x"}
      data-mode={edge.across.mode} {...line(edge.point(edge.along.min), edge.point(edge.along.max))} />)}
    {busDefinition && busLines.flatMap(edge => {
      const { height: length, width: depth } = busDefinition.footprint;
      // AI-CORRECTION 2026-12-02：U 形两支从实际底边向开口整段排布，余量只外伸到开口端。
      const reverse = shape === "u-shaped" && edge.role !== "base" ? !manualBusLineStartsAtIntersection(edge, base)
        : corner && !(edge.role === "base" ? corner.baseStartsAtCorner : corner.sideStartsAtCorner);
      const alignment = shape === "u-shaped" && edge.role === "base" ? "center" : reverse ? "end" : "start";
      const { start, count } = manualBusSegmentRange(edge.along, length, alignment);
      const origin = project(edge.point(start));
      const vector = (world: GridPoint) => resolveViewportVectorFromWorldVector({
        worldVector: { x: world.x * view.gridCellPixelSize, y: world.y * view.gridCellPixelSize }, displayRotation: view.displayRotation,
      });
      const tangent = vector(edge.tangent), inward = vector(edge.inward);
      const horizontal = tangent.x !== 0;
      const screenSize = horizontal ? view.clientRect.width : view.clientRect.height;
      const margin = view.gridCellPixelSize * depth;
      const visible = visibleManualBusSegments(count, length, horizontal ? origin.x : origin.y,
        horizontal ? tangent.x : tangent.y, -margin, screenSize + margin);
      return Array.from({ length: visible.end - visible.first }, (_, visibleIndex) => {
        const index = visibleIndex + visible.first;
        const min = start + index * length;
        const anchor = project(edge.point(min));
        return <image key={edge.role + index} className={styles.busSegment} data-bus-role={edge.role}
          data-edge={rotateManualCanvasEdge(edge.edge, view.displayRotation)} data-mode={edge.along.mode}
          data-length={length} href={spriteUrl(busDefinition.spriteId)} x={0} y={0} width={depth} height={length} preserveAspectRatio="none"
          transform={`matrix(${-inward.x} ${-inward.y} ${tangent.x} ${tangent.y} ${anchor.x} ${anchor.y})`} />;
      });
    })}
    {source && cornerSide && sourceDefinition && <image className={styles.busSource} data-bus-source="true"
      data-mode={base.along.mode === "fixed" && cornerSide.along.mode === "fixed" ? "fixed" : "unlimited"} href={spriteUrl(sourceDefinition.spriteId)}
      x={project(source).x - view.gridCellPixelSize * sourceDefinition.footprint.width / 2}
      y={project(source).y - view.gridCellPixelSize * sourceDefinition.footprint.height / 2}
      width={view.gridCellPixelSize * sourceDefinition.footprint.width} height={view.gridCellPixelSize * sourceDefinition.footprint.height} />}
    {ports.map(({ id, marker, definitionId, itemId, selected, preview }) => {
      const { rect } = marker;
      const a = project(rect), b = project({ x: rect.x + rect.width, y: rect.y + rect.height });
      const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y), width = Math.abs(a.x - b.x), height = Math.abs(a.y - b.y);
      const size = Math.min(width, height) * .75;
      const edge = rotateManualCanvasEdge(marker.edge, view.displayRotation);
      const icon = registry.queries.findItemDefinition(itemId)?.iconId ?? itemId;
      // AI-REMOVED 2026-12-02:
      // Reason: 原旋转将两类仓库口的实际物流接口朝向布局外侧。
      // Trigger: REQ-015 四向实测核对。Evidence: Registry 接口方向须与所属线边相反。
      // Replacement: resolveManualPortArt。Risk: Low。Human Review: Required。
      // Original code:
//       const arrowRotation = { top: 0, right: 90, bottom: 180, left: 270 }[edge];
//       const ox = Math.min(width * .25, size), oy = Math.min(height * .25, size);
//       const arrowX = x + (edge === "right" ? width - ox : edge === "left" ? ox : width / 2);
//       const arrowY = y + (edge === "top" ? oy : edge === "bottom" ? height - oy : height / 2);
//       const definition = registry.queries.findEntityDefinition(definitionId);
//       const g = view.gridCellPixelSize;
//       const spriteRotation = arrowRotation + (definition?.portGroups[0]?.ports[0]?.edge === "SOUTH" ? 180 : 0);
//       const artwork = definition?.spriteOffset?.topView;
      const definition = registry.queries.findEntityDefinition(definitionId);
      const g = view.gridCellPixelSize;
      const art = definition && resolveManualPortArt(definition, edge);
      const artwork = definition && (definition.spriteOffset?.blueprint ?? { x: 0, y: 0, ...definition.footprint });
      return <g key={id + (preview ? ":preview" : "")} className={styles.portMarker} data-preview={preview || undefined} data-selected={selected || undefined}
        data-port-marker={id} data-port-side={marker.side} data-edge={edge}>
        {definition && art && artwork && <image href={spriteUrl(definition.spriteId)}
          transform={`translate(${x + width / 2} ${y + height / 2}) rotate(${art.spriteRotation}) scale(${g})`}
          x={artwork.x - definition.footprint.width / 2} y={artwork.y - definition.footprint.height / 2}
          width={artwork.width} height={artwork.height} />}
        <rect x={x} y={y} width={width} height={height} rx={2} />
        <image x={x + (width - size) / 2 + (art?.itemOffset.x ?? 0) * g}
          y={y + (height - size) / 2 + (art?.itemOffset.y ?? 0) * g} width={size} height={size} href={createItemIconAssetUrl(icon)} />
        {art && <path transform={`translate(${x + art.anchor.x * g} ${y + art.anchor.y * g}) rotate(${art.arrowRotation}) scale(${size / 14})`}
          d="M -4 -3 L 0 2 L 4 -3" />}
      </g>;
    })}
  </svg>;
});


// AI-REMOVED 2026-12-02:
// Reason: 基段和源桩使用现有蓝图素材表现实铺和虚铺。
// Trigger: REQ-015 构形与基段显示。
// Evidence: 旧 SVG 折线没有基段实体的占地视觉。
// Replacement: 上方世界格变换后的 SVG image。
// Risk: 旧交付布局仍独立。Human Review: Required
// Original code:
//       const span = edge.along.max - edge.along.min;
//       const count = Math.floor(span / 8);
//       const centered = shape === "u-shaped" && edge.role === "base" && count > 0;
//       const start = edge.along.min + (centered ? Math.floor((span - count * 8) / 2) : 0);
//       const segment = (point: GridPoint) => ({ x: point.x - edge.inward.x * .28, y: point.y - edge.inward.y * .28 });
//       return Array.from({ length: centered ? count : 1 }, (_, index) => {
//         const min = start + index * 8, max = centered ? min + 8 : edge.along.max;
//         return <line key={edge.role + index} className={styles.busSegment} data-bus-role={edge.role}
//           data-edge={rotateManualCanvasEdge(edge.edge, view.displayRotation)} data-mode={edge.along.mode}
//           data-length={max - min} style={{ strokeWidth: Math.max(2, view.gridCellPixelSize * .36) }}
//           {...line(segment(edge.point(min + .08)), segment(edge.point(max - .08)))} />;
//       });
//     })}
//     {source && <circle className={styles.busSource} data-bus-source="true" cx={project(source).x} cy={project(source).y}
//       r={Math.max(2, view.gridCellPixelSize * .32)} />}
