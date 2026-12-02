import type { GridPoint, GridRect } from "@/domain/shared/grid";
import type { LogisticsKind } from "@/domain/shared/logistics";
import { DELTAS } from "./geometry";

type RoutingCutEdge = readonly [GridPoint, GridPoint];
type GridEdgeIndices = readonly [number, number];
interface RoutingCutEndpoint {
  readonly index: number;
  readonly source: GridPoint;
  readonly target: GridPoint;
}

export interface PlannerRoutingBottleneck {
  // AI-REMOVED 2026-11-30:
  // Reason: 一个割可以包含多条容量为 1 的通道边。
  // Trigger: 北仓无单桥布局仍有五条同族线路必须通过两条通道。
  // Evidence: 冻结的完整 119 条网表逐边断开与独立连通分区验证。
  // Replacement: edges。Risk: 使用方须按全部边计入容量。Human Review: Required。
  // Original code: readonly cells: readonly [GridPoint, GridPoint];
  readonly edges: readonly RoutingCutEdge[];
  readonly kind: LogisticsKind;
  readonly wireIndices: readonly number[];
}

function gridIndex(bounds: GridRect, point: GridPoint): number {
  const column = point.x - bounds.x, row = point.y - bounds.y;
  return column >= 0 && column < bounds.width && row >= 0 && row < bounds.height ? row * bounds.width + column : -1;
}

function readOpenGrid(bounds: GridRect, isOpen: (x: number, y: number) => boolean, checkBudget: () => void): Uint8Array {
  const { x, y, width, height } = bounds;
  const open = new Uint8Array(width * height);
  for (let row = 0; row < height; row++) {
    checkBudget();
    for (let col = 0; col < width; col++) open[row * width + col] = Number(isOpen(x + col, y + row));
  }
  return open;
}

function neighborIndex(cell: number, direction: number, width: number, height: number): number {
  const delta = DELTAS[direction]!;
  const col = cell % width + delta.x, row = Math.floor(cell / width) + delta.y;
  return col >= 0 && col < width && row >= 0 && row < height ? row * width + col : -1;
}

/** 删除完整边集重建连通分区，再恢复这些边判定线路原先是否连通。 */
export function verifyPlannerRoutingCut(
  bounds: GridRect,
  kind: LogisticsKind,
  endpoints: readonly RoutingCutEndpoint[],
  isOpen: (x: number, y: number) => boolean,
  edges: readonly RoutingCutEdge[],
  checkBudget: () => void,
): PlannerRoutingBottleneck | undefined {
  if (!edges.length || endpoints.length < 2) return undefined;
  const open = readOpenGrid(bounds, isOpen, checkBudget);
  const size = open.length;
  const edgeKey = (a: number, b: number) => Math.min(a, b) * size + Math.max(a, b);
  const excluded = new Map<number, { edge: RoutingCutEdge; indices: GridEdgeIndices }>();
  for (const edge of edges) {
    const [a, b] = edge.map(point => gridIndex(bounds, point));
    if (a === undefined || b === undefined || !open[a] || !open[b]
      || Math.abs(edge[0].x - edge[1].x) + Math.abs(edge[0].y - edge[1].y) !== 1) continue;
    excluded.set(edgeKey(a, b), { edge, indices: [a, b] });
  }
  if (!excluded.size) return undefined;
  const components = new Int32Array(size).fill(-1), queue = new Int32Array(size);
  const restored = new Int32Array(size);
  let visited = 0;
  for (let root = 0; root < size; root++) {
    if (!open[root] || components[root] !== -1) continue;
    queue[0] = root;
    components[root] = restored[root] = root;
    let tail = 1;
    for (let head = 0; head < tail; head++) {
      if (++visited % 2048 === 0) checkBudget();
      const cell = queue[head]!;
      for (let direction = 0; direction < DELTAS.length; direction++) {
        const next = neighborIndex(cell, direction, bounds.width, bounds.height);
        if (!open[next] || components[next] !== -1 || excluded.has(edgeKey(cell, next))) continue;
        components[next] = root;
        queue[tail++] = next;
      }
    }
  }
  const rootOf = (component: number): number => {
    while (restored[component] !== component) component = restored[component]!;
    return component;
  };
  const effectiveEdges: RoutingCutEdge[] = [];
  for (const { edge, indices: [a, b] } of excluded.values()) {
    if (components[a] === components[b]) continue;
    effectiveEdges.push(edge);
    restored[rootOf(components[a]!)] = rootOf(components[b]!);
  }
  if (!effectiveEdges.length) return undefined;
  const wireIndices = endpoints.flatMap(({ index, source, target }) => {
    const start = gridIndex(bounds, source), end = gridIndex(bounds, target);
    if (!open[start] || !open[end]) return [];
    const a = components[start]!, b = components[end]!;
    return a !== b && rootOf(a) === rootOf(b) ? [index] : [];
  });
  return wireIndices.length > effectiveEdges.length ? { edges: effectiveEdges, kind, wireIndices } : undefined;
}

/** 放宽后的四邻图若仍有桥边，跨桥线路必须占用同一根运输轴。 */
// 订正 2026-11-30：没有超额单桥时也检查双边割，容量仍按每条边 1 核算。
export function findPlannerRoutingBottleneck(
  bounds: GridRect,
  kind: LogisticsKind,
  endpoints: readonly RoutingCutEndpoint[],
  isOpen: (x: number, y: number) => boolean,
  checkBudget: () => void,
  includePairedEdges = true,
): PlannerRoutingBottleneck | undefined {
  if (endpoints.length < 2) return undefined;
  const { x, y, width, height } = bounds;
  const open = readOpenGrid(bounds, isOpen, checkBudget);
  const size = open.length;
  const entered = new Int32Array(size).fill(-1);
  const finished = new Int32Array(size);
  const minimum = new Int32Array(size);
  const parent = new Int32Array(size).fill(-1);
  const component = new Int32Array(size);
  const nextDirection = new Uint8Array(size);
  const bridges: number[] = [], postorder: number[] = [];
  const backEdges: GridEdgeIndices[] = [];
  let visit = 0;
  const point = (index: number) => ({ x: x + index % width, y: y + Math.floor(index / width) });
  for (let root = 0; root < size; root++) {
    if (!open[root] || entered[root] !== -1) continue;
    let current = root;
    entered[root] = minimum[root] = visit++;
    component[root] = root;
    while (current !== -1) {
      const direction = nextDirection[current]!;
      if (direction === DELTAS.length) {
        finished[current] = visit;
        if (includePairedEdges) postorder.push(current);
        const previous = parent[current]!;
        if (previous !== -1) {
          if (minimum[current]! > entered[previous]!) bridges.push(current);
          minimum[previous] = Math.min(minimum[previous]!, minimum[current]!);
        }
        current = previous;
        continue;
      }
      nextDirection[current] = direction + 1;
      const neighbor = neighborIndex(current, direction, width, height);
      if (!open[neighbor] || neighbor === parent[current]) continue;
      if (entered[neighbor] !== -1) {
        minimum[current] = Math.min(minimum[current]!, entered[neighbor]!);
        if (includePairedEdges && entered[neighbor]! < entered[current]!) backEdges.push([current, neighbor]);
        continue;
      }
      parent[neighbor] = current;
      component[neighbor] = root;
      entered[neighbor] = minimum[neighbor] = visit++;
      current = neighbor;
      if (visit % 2048 === 0) checkBudget();
    }
  }
  const demands = endpoints.flatMap(({ index, source, target }) => {
    const start = gridIndex(bounds, source), end = gridIndex(bounds, target);
    return start !== end && open[start] && open[end] && component[start] === component[end]
      ? [{ index, start: entered[start]!, end: entered[end]! }] : [];
  });
  const crosses = (child: number, start: number, end: number): boolean => {
    if (child === -1) return false;
    const first = entered[child]!, last = finished[child]!;
    return (first <= start && start < last) !== (first <= end && end < last);
  };
  let bottleneck: PlannerRoutingBottleneck | undefined;
  for (const [index, child] of bridges.entries()) {
    if (index % 128 === 0) checkBudget();
    const wireIndices = demands.filter(demand => crosses(child, demand.start, demand.end)).map(demand => demand.index);
    if (wireIndices.length > (bottleneck?.wireIndices.length ?? 1)) {
      // AI-REMOVED 2026-11-30:
      // Reason: 单桥复用一组边的共同证书表示。Trigger: 需要验证双边物理割。
      // Evidence: 单桥与双边通道均按每条边容量 1 验收。
      // Replacement: 下方 edges。Risk: 见接口。Human Review: Required。
      // Original code: bottleneck = { cells: [point(parent[child]!), point(child)], kind, wireIndices };
      bottleneck = { edges: [[point(parent[child]!), point(child)]], kind, wireIndices };
    }
  }
  if (bottleneck || !includePairedEdges || demands.length < 3) return bottleneck;

  // 生成树中，两条边属于完全相同的非空基本环集合，当且仅当它们组成双边割。
  // 每条返祖边产生一位，两端异或后自底向上汇集，得到准确的环集合，不使用哈希。
  const signatures = Array<bigint>(size).fill(0n);
  const classes = new Map<bigint, { readonly edge: GridEdgeIndices; readonly child: number }[]>();
  const add = (signature: bigint, edge: GridEdgeIndices, child: number) => {
    const group = classes.get(signature) ?? [];
    group.push({ edge, child });
    classes.set(signature, group);
  };
  for (const [index, edge] of backEdges.entries()) {
    const bit = 1n << BigInt(index);
    signatures[edge[0]] = signatures[edge[0]]! ^ bit;
    signatures[edge[1]] = signatures[edge[1]]! ^ bit;
    add(bit, edge, -1);
  }
  for (const child of postorder) {
    const previous = parent[child]!, signature = signatures[child]!;
    if (previous === -1 || signature === 0n) continue;
    signatures[previous] = signatures[previous]! ^ signature;
    add(signature, [previous, child], child);
  }

  const demandBits = demands.map((demand, index) => ({ ...demand, bit: 1n << BigInt(index) }));
  let bestEdges: readonly GridEdgeIndices[] = [];
  let bestCount = 2, pairChecks = 0;
  for (const group of classes.values()) {
    if (group.length < 2) continue;
    checkBudget();
    // 同一环集合内，留一条跨需模式完全相同的代表边即可；其它边配对后的跨区线路相同。
    const distinct = new Map<bigint, GridEdgeIndices>();
    for (const [index, { child, edge }] of group.entries()) {
      if (index % 128 === 0) checkBudget();
      let mask = 0n;
      for (const { start, end, bit } of demandBits) if (crosses(child, start, end)) mask |= bit;
      if (!distinct.has(mask)) distinct.set(mask, edge);
    }
    const choices = [...distinct];
    for (let i = 0; i < choices.length; i++) {
      const [firstMask, firstEdge] = choices[i]!;
      for (let j = i + 1; j < choices.length; j++) {
        if (++pairChecks % 128 === 0) checkBudget();
        const [secondMask, secondEdge] = choices[j]!;
        let count = 0;
        for (let different = firstMask ^ secondMask; different !== 0n; different &= different - 1n) count++;
        if (count > bestCount) {
          bestCount = count;
          bestEdges = [firstEdge, secondEdge];
        }
      }
    }
  }
  return verifyPlannerRoutingCut(bounds, kind, endpoints, (col, row) => open[(row - y) * width + col - x] === 1,
    bestEdges.map(([a, b]) => [point(a), point(b)]), checkBudget);
}
