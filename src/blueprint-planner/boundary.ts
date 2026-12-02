import { hasPlannerAxisConstraints } from "@/shared/planner-dimension-limits";
import type { BlueprintPlannerOptions } from "@/domain/blueprint-planner";
import type { WorldEntity } from "@/domain/document/world-document";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import type { GridEdge, GridRotation } from "@/domain/shared/grid";
import { areGridRectsIntersecting, resolveEntityGridRect } from "@/shared/geometry/power-range";
import { EDGES, getPlannerPorts, opposite, ROTATIONS } from "./geometry";
import { PlannerCandidateError, type PlannerNetwork, type PlannerNode } from "./model";
import { createPlainNode } from "./placement";
import { warehousePortViolations } from "./warehouse-ports";
import { hasManualWarehouseEdges, manualWarehouseMask } from "./manual-frame";
import { plannerBusConflictCount } from "./layout-backend";
import { matchesPlannerDimensionConstraint, resolvePlannerDimensionConstraint, type PlannerDimensionConstraint } from "@/shared/planner-dimension-limits";

export interface PlannerBoundaryPose { x: number; y: number; rotation: GridRotation; }
interface BoundaryGeometry { width: number; height: number; edge: GridEdge; }
interface BoundaryEntry { index: number; kind: "warehouse" | "belt" | "pipe"; geometry: readonly BoundaryGeometry[]; }

// 北、东、南、西分别占一位；按面数排列，优先使用最少的连续边，包含没有仓库口的连接边。
const BUS_MASKS = [0, 1, 2, 4, 8, 3, 6, 12, 9, 7, 14, 13, 11] as const;
const MASK_COUNTS = { straight: 5, corner: 9, "u-shaped": 13 } as const;

/** 四边最多 13 种组合；只禁止外接传送带与存取线同面，管道仍遵守 Registry 的重叠规则。 */
export function resolvePlannerBusMask(shape: BlueprintPlannerOptions["warehouseBus"], warehouse: number, externalBelts: number, allowedMask = 15, combinations = 8191): number | null {
  for (let index = 0; index < MASK_COUNTS[shape]; index++) {
    const mask = BUS_MASKS[index]!;
    if ((combinations & 1 << index) && (mask & allowedMask) === mask && (mask & warehouse) === warehouse && (mask & externalBelts) === 0) return mask;
  }
  return null;
}

export function isPlannerBoundaryNode(node: Pick<PlannerNode, "entity" | "external" | "boundaryPort">): boolean {
  return node.boundaryPort !== undefined || node.external === true || node.entity.definitionId === "unloader_1" || node.entity.definitionId === "loader_1";
}

/** 包围盒先确定，仓库口与外接入口沿其内边移动；预计算朝向几何供逐提案检查复用。 */
export class PlannerBoundary {
  readonly entries: readonly BoundaryEntry[];
  private readonly byIndex: ReadonlyMap<number, BoundaryEntry>;
  private readonly proposalCache = new Map<number, PlannerBoundaryPose[]>();
  private readonly warehouseCounts = [0, 0, 0, 0];
  private readonly beltCounts = [0, 0, 0, 0];
  private readonly warehouseRects: Array<{ x: number; y: number; width: number; height: number; side: number; kind: number }> = [];
  private readonly warehouseLabels: Int32Array;
  private readonly dimensionLimits: PlannerDimensionConstraint | undefined;
  private combinationCache: { rotation: number | undefined; value: number } | undefined;

  constructor(private readonly registry: RegistryContract, private readonly network: PlannerNetwork,
    readonly outline: { readonly width: number; readonly height: number; readonly warehouseSide?: number; readonly baseSide?: number }) {
    this.dimensionLimits = resolvePlannerDimensionConstraint(registry, network.request);
    if (!matchesPlannerDimensionConstraint(this.dimensionLimits, outline.width, outline.height)) {
      throw new PlannerCandidateError("当前候选尺寸超出用户边长上限。");
    }
    this.entries = network.nodes.flatMap((node, index) => {
      if (!isPlannerBoundaryNode(node)) return [];
      const direction = node.boundaryPort?.direction ?? (node.external || node.entity.definitionId === "loader_1" ? "input" : "output");
      const kind = node.external || node.boundaryPort ? getPlannerPorts(registry, node.entity, node.definition, direction)[0]!.kind : "warehouse";
      const geometry = ROTATIONS.map(rotation => {
        const entity = { ...node.entity, position: { x: 0, y: 0 }, rotation };
        const ports = getPlannerPorts(registry, entity, node.definition, direction);
        const port = node.boundaryPort ? ports.find(port => port.groupIndex === node.boundaryPort!.groupIndex && port.portIndex === node.boundaryPort!.portIndex)! : ports[0]!;
        const edge = kind === "warehouse" ? opposite(port.edge) : port.edge;
        const rect = resolveEntityGridRect({ entity, definition: node.definition });
        return { width: rect.width, height: rect.height, edge };
      });
      return [{ index, kind, geometry }];
    });
    this.byIndex = new Map(this.entries.map(entry => [entry.index, entry]));
    this.warehouseLabels = new Int32Array(this.entries.filter(entry => entry.kind === "warehouse").length);
    if (this.combinations() === 0) throw new PlannerCandidateError("当前存取线方向无法满足边长上限。");
  }

  warehouseMask(): number { return manualWarehouseMask(this.network); }

  /** U 型基准边决定两组尺寸；允许边的并集不能表达组合约束，保留每种组合的可行性。 */
  combinations(): number {
    const limits = this.dimensionLimits;
    // 人工存取线的物理边独立于尺寸底边；全部入口共享这套组合约束。
    // AI-CORRECTION 2026-11-29：高级开关不改变边组合，只有显式存取线物理边覆盖默认布局。
    if (hasManualWarehouseEdges(this.network.request)) {
      const mask = this.warehouseMask();
      return BUS_MASKS.reduce<number>((allowed, value, index) => allowed | ((value & mask) === value ? 1 << index : 0), 0);
    }
    // AI-CORRECTION 2026-11-21：shortest只是不按形态设上限，仍须执行全局精确底边及候选方向。
    if (this.network.request.blueprintSource && (!limits || limits.mode === "shortest" && !hasPlannerAxisConstraints(limits))) return 8191;
    if (this.combinationCache?.rotation === this.network.manualBoundaryRotation && this.combinationCache) return this.combinationCache.value;
    const manualBase = !this.network.request.blueprintSource ? 2
      : this.network.manualBoundaryRotation === undefined ? undefined : (2 + this.network.manualBoundaryRotation / 90) % 4;
    const bases = [0, 1, 2, 3].filter(side => (manualBase === undefined || side === manualBase)
      && (this.outline.baseSide === undefined || side === this.outline.baseSide)
      && matchesPlannerDimensionConstraint(limits, this.outline.width, this.outline.height, side));
    const value = BUS_MASKS.reduce<number>((allowed, mask, index) => allowed | (bases.some(side => {
      const full = (!hasPlannerAxisConstraints(limits) && limits?.mode !== "axes" ? limits?.mode : this.network.request.options.warehouseBus) === "straight" ? 1 << side : (1 << side) | (1 << ((side + 1) % 4)) | (1 << ((side + 3) % 4));
      return (mask & full) === mask;
    }) ? 1 << index : 0), 0);
    this.combinationCache = { rotation: this.network.manualBoundaryRotation, value };
    return value;
  }

  allowedSides(index: number): number {
    const entry = this.byIndex.get(index);
    if (entry?.kind !== "warehouse") return 15;
    const side = this.network.nodes[index]!.manualBoundarySide;
    return this.warehouseMask() & (side === undefined ? 15 : 1 << side)
      & (this.outline.warehouseSide === undefined ? 15 : 1 << this.outline.warehouseSide);
  }

  has(index: number): boolean { return this.byIndex.has(index); }

  /** 单体换边、成组移动和续搜缩盒都按连接侧重新锚定；重叠交由共用布局校验拒绝。 */
  snap(index: number, pose: PlannerBoundaryPose): void {
    const entry = this.byIndex.get(index);
    if (!entry) return;
    const fixed = this.network.nodes[index]!.manualPlacement;
    if (fixed) {
      pose.x = fixed.position.x; pose.y = fixed.position.y; pose.rotation = fixed.rotation;
      return;
    }
    if (entry.kind === "warehouse" && this.outline.warehouseSide !== undefined) {
      const turn = entry.geometry.findIndex(value => EDGES.indexOf(value.edge) === this.outline.warehouseSide);
      if (turn >= 0) pose.rotation = ROTATIONS[turn]!;
    }
    const allowed = this.allowedSides(index);
    if (!(allowed & 1 << EDGES.indexOf(entry.geometry[pose.rotation / 90]!.edge))) {
      const turn = entry.geometry.findIndex(size => (allowed & 1 << EDGES.indexOf(size.edge)) !== 0
        && size.width <= this.outline.width && size.height <= this.outline.height);
      if (turn >= 0) pose.rotation = ROTATIONS[turn]!;
    }
    const current = entry.geometry[pose.rotation / 90]!;
    if (current.width > this.outline.width || current.height > this.outline.height) {
      const turn = entry.geometry.findIndex(size => (allowed & 1 << EDGES.indexOf(size.edge)) !== 0 && size.width <= this.outline.width && size.height <= this.outline.height);
      if (turn >= 0) pose.rotation = ROTATIONS[turn]!;
    }
    const { width, height, edge } = entry.geometry[pose.rotation / 90]!;
    pose.x = Math.max(0, Math.min(this.outline.width - width, pose.x));
    pose.y = Math.max(0, Math.min(this.outline.height - height, pose.y));
    if (edge === "NORTH") pose.y = 0;
    else if (edge === "SOUTH") pose.y = this.outline.height - height;
    else if (edge === "WEST") pose.x = 0;
    else pose.x = this.outline.width - width;
  }

  proposals(index: number): PlannerBoundaryPose[] {
    const cached = this.proposalCache.get(index);
    if (cached) return cached;
    const entry = this.byIndex.get(index);
    if (!entry) return [];
    const result = entry.geometry.flatMap(({ width, height, edge }, turn) => {
      if (width > this.outline.width || height > this.outline.height || !(this.allowedSides(index) & 1 << EDGES.indexOf(edge))
        || entry.kind === "warehouse" && this.outline.warehouseSide !== undefined && EDGES.indexOf(edge) !== this.outline.warehouseSide) return [];
      const horizontal = edge === "NORTH" || edge === "SOUTH";
      const count = horizontal ? this.outline.width - width : this.outline.height - height;
      return Array.from({ length: count + 1 }, (_, offset) => {
        const pose = { x: horizontal ? offset : 0, y: horizontal ? 0 : offset, rotation: ROTATIONS[turn]! };
        this.snap(index, pose);
        return pose;
      });
    });
    this.proposalCache.set(index, result);
    return result;
  }

  resolve(poses: readonly PlannerBoundaryPose[], selected?: ReadonlySet<number>, override?: { index: number; pose: PlannerBoundaryPose }) {
    let warehouse = 0, externalBelts = 0, violations = 0;
    const warehouseCounts = this.warehouseCounts, beltCounts = this.beltCounts;
    warehouseCounts.fill(0); beltCounts.fill(0);
    let warehouseIndex = 0;
    for (const entry of this.entries) {
      if (selected && !selected.has(entry.index)) continue;
      const pose = override?.index === entry.index ? override.pose : poses[entry.index]!;
      const { width, height, edge } = entry.geometry[pose.rotation / 90]!;
      const distance = edge === "NORTH" ? Math.abs(pose.y) : edge === "SOUTH" ? Math.abs(pose.y + height - this.outline.height)
        : edge === "WEST" ? Math.abs(pose.x) : Math.abs(pose.x + width - this.outline.width);
      violations += distance + Math.max(0, -pose.x) + Math.max(0, -pose.y)
        + Math.max(0, pose.x + width - this.outline.width) + Math.max(0, pose.y + height - this.outline.height);
      const bit = 1 << EDGES.indexOf(edge);
      if (!(this.allowedSides(entry.index) & bit)) violations++;
      if (entry.kind === "warehouse") warehouse |= bit;
      else if (entry.kind === "belt") externalBelts |= bit;
      if (entry.kind === "warehouse") warehouseCounts[EDGES.indexOf(edge)]!++;
      else if (entry.kind === "belt") beltCounts[EDGES.indexOf(edge)]!++;
      if (!selected && entry.kind === "warehouse") {
        const rect = this.warehouseRects[warehouseIndex++] ??= { x: 0, y: 0, width: 0, height: 0, side: 0, kind: 0 };
        rect.x = pose.x; rect.y = pose.y; rect.width = width; rect.height = height; rect.side = EDGES.indexOf(edge);
        rect.kind = this.network.nodes[entry.index]!.entity.definitionId === "unloader_1" ? 1 : 2;
      }
    }
    // 增量初排只检查已放口的边界；完整连通性在整组放完后判定。
// AI-REMOVED 2026-10-14:
// Reason: 逐提案 filter/map 重新生成仓库口矩形；对象数量在搜索实例内固定。
// Trigger: Windows 分配复测仍约 108MiB/s，驻留内存未明显下降。
// Evidence: reuse-profile 的评分与排列仍占分配约 65%。
// Replacement: 上方复用矩形及计数数组，warehousePortViolations 复用连通标签
// Risk: 必须保持枚举平局及坐标/连通评分；固定轨迹与独立回归验证。
// Human Review: Required
// Original code:
//     if (!selected) violations += warehousePortViolations(this.entries.filter(entry => entry.kind === "warehouse").map(entry => {
//       const pose = override?.index === entry.index ? override.pose : poses[entry.index]!;
//       const geometry = entry.geometry[pose.rotation / 90]!;
//       return { ...pose, width: geometry.width, height: geometry.height, side: EDGES.indexOf(geometry.edge),
//         kind: this.network.nodes[entry.index]!.entity.definitionId === "unloader_1" ? 1 : 2 };
//     }), this.network.request.options.warehousePortPlacement ?? "any", this.outline.width, this.outline.height, this.outline.warehouseSide);
    if (!selected) violations += warehousePortViolations(this.warehouseRects,
      this.network.request.options.warehousePortPlacement ?? "any", this.outline.width, this.outline.height,
      this.outline.warehouseSide, this.warehouseLabels);
    const busMask = resolvePlannerBusMask(this.network.request.options.warehouseBus, warehouse, externalBelts, this.warehouseMask(), this.combinations());
    return { busMask, violations: violations + plannerBusConflictCount(
      this.network.request.options.warehouseBus === "straight" ? 1 : this.network.request.options.warehouseBus === "corner" ? 2 : 3,
      warehouseCounts, beltCounts, this.warehouseMask(), this.combinations()) };
  }

  /** 连续初排同时缩小断开分量与同边空缺，避免把剩余入口排到固定入口群之外。 */
  private continuityCost(poses: readonly PlannerBoundaryPose[], selected: ReadonlySet<number>, index: number, pose: PlannerBoundaryPose) {
    const rule = this.network.request.options.warehousePortPlacement ?? "any";
    if (rule === "any") return [0, 0];
    const rects = this.entries.filter(entry => entry.kind === "warehouse" && selected.has(entry.index)).map(entry => {
      const current = entry.index === index ? pose : poses[entry.index]!;
      const geometry = entry.geometry[current.rotation / 90]!;
      return { ...current, width: geometry.width, height: geometry.height, side: EDGES.indexOf(geometry.edge),
        kind: this.network.nodes[entry.index]!.entity.definitionId === "unloader_1" ? 1 : 2 };
    });
    const gaps = (kind: number) => EDGES.reduce((total, _, side) => {
      const intervals = rects.filter(rect => rect.side === side && (!kind || rect.kind === kind))
        .map(rect => ({ start: side % 2 === 0 ? rect.x : rect.y, length: side % 2 === 0 ? rect.width : rect.height }));
      return total + (intervals.length ? Math.max(0, Math.max(...intervals.map(rect => rect.start + rect.length))
        - Math.min(...intervals.map(rect => rect.start)) - intervals.reduce((sum, rect) => sum + rect.length, 0)) : 0);
    }, 0);
    return [warehousePortViolations(rects, rule, this.outline.width, this.outline.height, this.outline.warehouseSide),
      Math.min(gaps(0), gaps(1) + gaps(2))];
  }

  /** 初始口位只提供种子，后续构造和退火仍可重新选边；不把初始口位纳入最小盒子尺寸。 */
  // 订正 2026-10-10：传入搜索姿态时只返回整组提案，不写实体；固定入口保持原位。
  arrange(variant: number, state?: { readonly poses: readonly PlannerBoundaryPose[]; readonly movable: ReadonlySet<number> }): PlannerBoundaryPose[] {
    const preferredEdge = EDGES[this.outline.warehouseSide ?? (3 + variant) % 4]!;
    const preferredBit = 1 << EDGES.indexOf(preferredEdge);
    const masks = BUS_MASKS.slice(0, MASK_COUNTS[this.network.request.options.warehouseBus])
      .filter((mask, index) => (mask & this.warehouseMask()) === mask && (this.combinations() & 1 << index))
      .filter(mask => this.entries.some(entry => entry.kind === "warehouse") ? mask !== 0 : mask === 0)
      .sort((a, b) => Number((b & preferredBit) !== 0) - Number((a & preferredBit) !== 0));
    // 至多尝试 13 种连续边组合，避免第一只仓库口选了短边就把整个可行盒子误判失败。
    for (const mask of masks) {
      const poses = state ? state.poses.map(pose => ({ ...pose }))
        : this.network.nodes.map(node => ({ ...node.entity.position, rotation: node.entity.rotation }));
      const selected = new Set(this.entries.filter(entry => this.network.nodes[entry.index]!.manualPlacement
        || state && !state.movable.has(entry.index)).map(entry => entry.index));
      const groupBodies = this.network.nodes.flatMap((node, index) => {
        if (!node.manualPlacement || this.has(index)) return [];
        const { x, y, rotation } = poses[index]!;
        return [resolveEntityGridRect({ entity: { ...node.entity, position: { x, y }, rotation }, definition: node.definition })];
      });
      if (this.resolve(poses, selected).violations) continue;
      if (this.entries.some(entry => selected.has(entry.index) && (entry.kind === "warehouse"
        ? !(mask & (1 << EDGES.indexOf(entry.geometry[poses[entry.index]!.rotation / 90]!.edge)))
        : entry.kind === "belt" && (mask & (1 << EDGES.indexOf(entry.geometry[poses[entry.index]!.rotation / 90]!.edge)))))) continue;
      let complete = true;
      for (const entry of this.entries) {
        if (selected.has(entry.index)) continue;
        selected.add(entry.index);
        const continuity = new Map(this.proposals(entry.index).map(pose => [pose,
          entry.kind === "warehouse" ? this.continuityCost(poses, selected, entry.index, pose) : [0, 0]]));
        const candidates = [...this.proposals(entry.index)].sort((a, b) => {
          const ga = entry.geometry[a.rotation / 90]!, gb = entry.geometry[b.rotation / 90]!;
          const preferred = entry.kind === "warehouse" ? preferredEdge : opposite(preferredEdge);
          const current = poses[entry.index]!;
          const distance = (pose: PlannerBoundaryPose) => Math.abs(pose.x - current.x) + Math.abs(pose.y - current.y);
          // 2026-10-15：连续口必须重新紧邻排放；逐口靠近旧位置会保留断开的分量，使整组修复始终失败。
          const preserveDistance = state && !(entry.kind === "warehouse" && (this.network.request.options.warehousePortPlacement ?? "any") !== "any");
          const ca = continuity.get(a)!, cb = continuity.get(b)!;
          return ca[0]! - cb[0]! || ca[1]! - cb[1]!
            || Number(gb.edge === preferred) - Number(ga.edge === preferred)
            || (preserveDistance ? distance(a) - distance(b) : 0) || a.y - b.y || a.x - b.x;
        });
        const pose = candidates.find(pose => {
          const bit = 1 << EDGES.indexOf(entry.geometry[pose.rotation / 90]!.edge);
          if (entry.kind === "warehouse" && !(mask & bit) || entry.kind === "belt" && (mask & bit)) return false;
          const rect = { ...pose, ...entry.geometry[pose.rotation / 90]! };
          return groupBodies.every(body => !areGridRectsIntersecting(rect, body))
            && this.resolve(poses, selected, { index: entry.index, pose }).violations === 0
            && this.entries.every(other => !selected.has(other.index) || other.index === entry.index
              || !areGridRectsIntersecting(rect, { ...poses[other.index]!, ...other.geometry[poses[other.index]!.rotation / 90]! }));
        });
        if (!pose) { complete = false; break; }
        poses[entry.index] = pose;
      }
      if (!complete || this.resolve(poses).violations) continue;
      if (state) return poses;
      for (const entry of this.entries) {
        const node = this.network.nodes[entry.index]!, pose = poses[entry.index]!;
        node.entity.position = { x: pose.x, y: pose.y }; node.entity.rotation = pose.rotation;
      }
      return poses;
    }
    throw new PlannerCandidateError("包围盒边长或存取线形态无法容纳边界入口。");
  }

  /** 仅为验收补齐真实存取线，所有本体均在盒外；基段允许沿边外延，不扩大交付面积。 */
  fixtures(busMask: number): WorldEntity[] {
    if (!busMask) return [];
    const source = this.registry.queries.findEntityDefinition("log_hongs_bus_source")!;
    const segment = this.registry.queries.findEntityDefinition("log_hongs_bus")!;
    const thickness = source.footprint.width, length = segment.footprint.height;
    const { width, height } = this.outline;
    const result: WorldEntity[] = [];
    const add = (definitionId: string, x: number, y: number, rotation: GridRotation) => {
      const node = createPlainNode(this.registry, definitionId, `eda-validation-bus-${result.length}`, "logistics");
      node.entity.position = { x, y }; node.entity.rotation = rotation; result.push(node.entity);
    };
    const corners = [{ x: -thickness, y: -thickness }, { x: width, y: -thickness },
      { x: width, y: height }, { x: -thickness, y: height }];
    for (let side = 0; side < 4; side++) {
      if (!(busMask & (1 << side))) continue;
      const previous = (side + 3) % 4;
      const previousLength = previous % 2 === 0 ? width : height;
      if (!(busMask & (1 << previous)) || previousLength % length === 0) {
        const corner = corners[side]!; add(source.id, corner.x, corner.y, 0);
      }
      const span = side % 2 === 0 ? width : height;
      for (let offset = 0; offset < span; offset += length) {
        const x = side === 0 ? offset : side === 1 ? width : side === 2 ? width - offset - length : -thickness;
        const y = side === 0 ? -thickness : side === 1 ? offset : side === 2 ? height : height - offset - length;
        add(segment.id, x, y, side % 2 === 0 ? 90 : 0);
      }
    }
    return result;
  }
}

// AI-REMOVED 2026-10-05:
// Reason: 初始仓库口先占短边会误拒仍能用长边的盒子。
// Trigger: 新规则允许四边选位，不能让贪心顺序变成硬约束。
// Evidence: 4 个三格仓库口在 20×6 直线盒子只能沿长边放置。
// Replacement: arrange 的有限连续边组合初始化。
// Risk: 初排增加至多 13 组尝试，不影响逐提案约束复杂度。
// Human Review: Required
// Original code:
//     const poses = this.network.nodes.map(node => ({ ...node.entity.position, rotation: node.entity.rotation }));
//     const selected = new Set<number>();
//     for (const entry of this.entries) {
//       selected.add(entry.index);
//       const candidates = this.proposals(entry.index);
//       const preferredEdge = EDGES[(3 + variant) % 4]!;
//       candidates.sort((a, b) => {
//         const ga = entry.geometry[a.rotation / 90]!, gb = entry.geometry[b.rotation / 90]!;
//         const preferred = entry.kind === "warehouse" ? preferredEdge : opposite(preferredEdge);
//         return Number(gb.edge === preferred) - Number(ga.edge === preferred) || a.y - b.y || a.x - b.x;
//       });
//       const pose = candidates.find(pose => this.resolve(poses, selected, { index: entry.index, pose }).violations === 0
//         && this.entries.every(other => !selected.has(other.index) || other.index === entry.index
//           || !areGridRectsIntersecting({ ...pose, ...entry.geometry[pose.rotation / 90]! },
//             { ...poses[other.index]!, ...other.geometry[poses[other.index]!.rotation / 90]! })));
//       if (!pose) throw new PlannerCandidateError("包围盒边长或存取线形态无法容纳边界入口。");
//       poses[entry.index] = pose;
//     }
//     for (const entry of this.entries) {
//       const node = this.network.nodes[entry.index]!, pose = poses[entry.index]!;
//       node.entity.position = { x: pose.x, y: pose.y }; node.entity.rotation = pose.rotation;
//     }
