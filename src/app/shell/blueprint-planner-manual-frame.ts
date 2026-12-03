import type { BlueprintPlannerManualBoundarySide, BlueprintPlannerManualLayout, BlueprintPlannerOptions } from "@/domain/blueprint-planner";
import type { EntityDefinition } from "@/domain/registry/types/entity-definition";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import type { WorldDocument, WorldEntity } from "@/domain/document/world-document";
import type { SceneSource } from "@/domain/document/scene-source";
import type { GridEdge, GridPoint, GridRect, GridRotation } from "@/domain/shared/grid";
import { projectManualBoundaryRect } from "@/shared/geometry/manual-boundary-position";
import { rotateManualPoint } from "@/shared/geometry/manual-layout-transform";
import { resolveRotatedPortGeometry } from "@/shared/geometry/port";
import { resolveEntityGridRect } from "@/shared/geometry/power-range";
import { manualBoundarySides, manualBusEdge } from "@/shared/planner-manual-devices";

type Edge = ReturnType<typeof manualBusEdge>;
type Axis = { min: number; max: number; mode: "fixed" | "max" | "unlimited" };
const clockwiseFromSouth: Record<GridEdge, GridRotation> = { SOUTH: 0, WEST: 90, NORTH: 180, EAST: 270 };
const interiorFromEdge: Record<Edge, GridEdge> = { top: "SOUTH", right: "WEST", bottom: "NORTH", left: "EAST" };

export function resolveManualPortArt(definition: Pick<EntityDefinition, "portGroups" | "footprint">, screenEdge: Edge) {
  const group = definition.portGroups.find(entry => entry.direction !== "bidirectional" && entry.ports.length > 0);
  const port = group?.ports[0];
  if (!group || !port) return null;
  // 仓库所属边是物流接口的反面。素材绕足迹中心转向后，真实接口位于图面内侧。
  const interiorAngle = clockwiseFromSouth[interiorFromEdge[screenEdge]];
  const spriteRotation = ((360 + interiorAngle - clockwiseFromSouth[port.edge]) % 360) as GridRotation;
  const { anchor, delta } = resolveRotatedPortGeometry({ footprint: definition.footprint, port, rotation: spriteRotation });
  return {
    spriteRotation,
    arrowRotation: ((interiorAngle + (group.direction === "input" ? 180 : 0)) % 360) as GridRotation,
    anchor: { x: anchor.x - delta.x * .26, y: anchor.y - delta.y * .26 },
    itemOffset: { x: delta.y * .75, y: -delta.x * .75 },
  };
}

type WarehouseBus = BlueprintPlannerOptions["warehouseBus"];
const edges: readonly Edge[] = ["top", "right", "bottom", "left"];
const inward: Record<Edge, GridPoint> = { top: { x: 0, y: 1 }, right: { x: -1, y: 0 }, bottom: { x: 0, y: -1 }, left: { x: 1, y: 0 } };

export function rotateManualCanvasEdge(edge: Edge, rotation: GridRotation): Edge {
  return edges[(edges.indexOf(edge) + rotation / 90) % 4]!;
}

function axis(start: number | null | undefined, end: number | null | undefined, fixed: number | undefined, max: number | undefined,
  occupied: readonly [number, number] | undefined, committed: readonly [number, number] | undefined, origin: number, emptySpan: number): Axis {
  if (start != null && end != null && end > start) return { min: start, max: end, mode: "fixed" };
  const span = fixed ?? max;
  if (span !== undefined) {
    const fitOrigin = committed ? Math.min(committed[0], Math.max(origin, committed[1] - span)) : origin;
    const min = start ?? (end == null ? fitOrigin : end - span);
    return { min, max: min + span, mode: fixed !== undefined ? "fixed" : "max" };
  }
  const lower = occupied ? occupied[0] - 2 : end != null ? end - emptySpan : origin;
  const min = start ?? (end == null ? lower : Math.min(lower, end - 1));
  return { min, max: end ?? Math.max(min + 1, occupied ? occupied[1] + 2 : min + emptySpan), mode: "unlimited" };
}

export function resolveManualCanvasFrame(layout: BlueprintPlannerManualLayout, limits: BlueprintPlannerOptions["dimensionLimits"],
  rects: readonly GridRect[], committed: readonly GridRect[] = rects) {
  const rotation = layout.orientation === "fixed" ? layout.boundary.rotation ?? 0 : 0;
  const position = layout.orientation === "fixed" ? layout.boundary.position : null;
  const local = rects.map(rect => projectManualBoundaryRect(rect, rotation));
  const committedLocal = committed === rects ? local : committed.map(rect => projectManualBoundaryRect(rect, rotation));
  const span = (boxes: readonly GridRect[], key: "x" | "y", extent: "width" | "height"): [number, number] | undefined => boxes.length
    ? [Math.min(...boxes.map(rect => rect[key])), Math.max(...boxes.map(rect => rect[key] + rect[extent]))] : undefined;
  // 有限轴与落点无关；预览不能改变约束坐标。
  // AI-CORRECTION 2026-12-02：无锁有限轴以已提交设备调节原点，让旧稿继续保留世界格。
  const x = axis(position?.left, position?.right, limits?.exactBaseLength, limits?.maxBaseLength, span(local, "x", "width"),
    span(committedLocal, "x", "width"), 0, 24);
  const y = axis(position?.top, position?.base, limits?.exactSideLength, limits?.maxSideLength, span(local, "y", "height"),
    span(committedLocal, "y", "height"), 0, 16);
  return { x, y, rotation };
}

export type ManualCanvasFrame = ReturnType<typeof resolveManualCanvasFrame>;

function footprints(entities: readonly (WorldEntity | null | undefined)[], registry: RegistryContract): GridRect[] {
  return entities.flatMap(entity => {
    if (!entity) return [];
    const definition = registry.queries.findEntityDefinition(entity.definitionId);
    return definition ? [resolveEntityGridRect({ entity, definition })] : [];
  });
}

export function manualCanvasDocumentFootprints(document: WorldDocument, registry: RegistryContract): GridRect[] {
  return footprints(document.entityOrder.map(id => document.entities[id]), registry);
}

export function manualCanvasFootprints(source: SceneSource, includePreview: boolean): GridRect[] {
  const { document, interaction } = source.snapshot.getSnapshot();
  const ghosts = includePreview ? new Set(interaction?.collections.ghost ?? []) : new Set<string>();
  const preview = includePreview ? interaction?.collections.preview ?? [] : [];
  const placed = document.entityOrder.filter(id => !ghosts.has(id)).map(id => document.entities[id]);
  const draft = preview.map(id => source.queries.getEntityById(id));
  return footprints([...placed, ...draft], source.registry);
}

export function manualCanvasEdges(frame: ManualCanvasFrame) {
  const { x, y, rotation } = frame;
  return edges.map(localEdge => {
    const horizontal = localEdge === "top" || localEdge === "bottom";
    const coordinate = localEdge === "top" ? y.min : localEdge === "bottom" ? y.max : localEdge === "left" ? x.min : x.max;
    const along = horizontal ? x : y;
    const point = (offset: number) => rotateManualPoint(horizontal ? { x: offset, y: coordinate } : { x: coordinate, y: offset }, rotation);
    const edge = rotateManualCanvasEdge(localEdge, rotation);
    const tangent = rotateManualPoint(horizontal ? { x: 1, y: 0 } : { x: 0, y: 1 }, rotation);
    return { edge, horizontal, along, across: horizontal ? y : x, point, tangent, inward: inward[edge] };
  });
}

export function manualCanvasBusLines(frame: ManualCanvasFrame, shape: WarehouseBus, busEdges: BlueprintPlannerManualLayout["boundary"]["busEdges"]) {
  const lines = manualCanvasEdges(frame);
  return manualBoundarySides(shape).map(role => ({
    ...lines.find(line => line.edge === manualBusEdge(shape, busEdges, role))!,
    role,
  }));
}

export function manualBusSegmentRange(along: { min: number; max: number }, segmentLength: number,
  alignment: "start" | "end" | "center") {
  const span = along.max - along.min;
  const count = Math.ceil(span / segmentLength);
  const overhang = count * segmentLength - span;
  const start = along.min - (alignment === "center" ? Math.floor(overhang / 2) : alignment === "end" ? overhang : 0);
  return { start, count, end: start + count * segmentLength };
}

export function visibleManualBusSegments(count: number, segmentLength: number, origin: number, pixelsPerCell: number,
  visibleStart: number, visibleEnd: number): { first: number; end: number } {
  if (!pixelsPerCell) return { first: 0, end: 0 };
  const a = (visibleStart - origin) / (pixelsPerCell * segmentLength);
  const b = (visibleEnd - origin) / (pixelsPerCell * segmentLength);
  const first = Math.max(0, Math.min(count, Math.floor(Math.min(a, b))));
  return { first, end: Math.max(first, Math.min(count, Math.ceil(Math.max(a, b)))) };
}

type BusLine = ReturnType<typeof manualCanvasBusLines>[number];

export function manualBusLineStartsAtIntersection(line: BusLine, other: BusLine): boolean {
  return line.tangent.x * other.inward.x + line.tangent.y * other.inward.y > 0;
}

export function manualBusCorner(base: BusLine, side: BusLine, footprint: { width: number; height: number }) {
  const baseStartsAtCorner = manualBusLineStartsAtIntersection(base, side);
  const sideStartsAtCorner = manualBusLineStartsAtIntersection(side, base);
  const corner = base.point(baseStartsAtCorner ? base.along.min : base.along.max);
  const outwardX = base.inward.x + side.inward.x;
  const outwardY = base.inward.y + side.inward.y;
  return { baseStartsAtCorner, sideStartsAtCorner,
    rect: { x: corner.x - (outwardX > 0 ? footprint.width : 0), y: corner.y - (outwardY > 0 ? footprint.height : 0), ...footprint },
  };
}

export type ManualPortMarker = {
  readonly side: BlueprintPlannerManualBoundarySide;
  readonly rect: GridRect;
  readonly edge: Edge;
};

export function snapManualPort(frame: ManualCanvasFrame, shape: WarehouseBus, busEdges: BlueprintPlannerManualLayout["boundary"]["busEdges"],
  footprint: { width: number; height: number }, world?: GridPoint, side?: BlueprintPlannerManualBoundarySide, offset?: number): ManualPortMarker | null {
  const local = world && rotateManualPoint({ x: world.x + .5, y: world.y + .5 }, ((360 - frame.rotation) % 360) as GridRotation);
  let result: ManualPortMarker | null = null;
  let best = Infinity;
  for (const line of manualCanvasBusLines(frame, shape, busEdges)) {
    if (side !== undefined && side !== line.role) continue;
    const { along, across, horizontal } = line;
    if (along.max - along.min < footprint.width || across.max - across.min < footprint.height) continue;
    const limit = line.edge === rotateManualCanvasEdge("top", frame.rotation) || line.edge === rotateManualCanvasEdge("left", frame.rotation)
      ? across.min : across.max;
    const cross = local ? horizontal ? local.y : local.x : limit;
    const distance = Math.abs(cross - limit);
    const target = local ? horizontal ? local.x : local.y : offset ?? (along.min + along.max) / 2;
    if (distance >= best || local && (distance > Math.max(1.5, footprint.height) || target < along.min || target >= along.max)) continue;
    const start = Math.max(along.min, Math.min(along.max - footprint.width, Math.floor(target - (footprint.width - 1) / 2)));
    const a = line.point(start), b = line.point(start + footprint.width);
    const c = { x: a.x + line.inward.x * footprint.height, y: a.y + line.inward.y * footprint.height };
    const d = { x: b.x + line.inward.x * footprint.height, y: b.y + line.inward.y * footprint.height };
    const xs = [a.x, b.x, c.x, d.x], ys = [a.y, b.y, c.y, d.y];
    result = { side: line.role, edge: line.edge, rect: { x: Math.min(...xs), y: Math.min(...ys),
      width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) } };
    best = distance;
  }
  return result;
}
