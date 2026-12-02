import type { GridFloatPoint, GridRect } from "@/domain/shared/grid";
import { isValidRegionGridRect, mergeIntervals, sweepGridIntervals } from "./region-rects";

interface LayoutInstanceFootprint {
  readonly instanceId: string;
  readonly rects: readonly GridRect[];
}

interface LayoutInstanceRegion extends LayoutInstanceFootprint {
  readonly labelAnchor: GridFloatPoint | null;
}

interface Run {
  readonly start: number;
  readonly end: number;
}

interface RegionBand {
  readonly top: number;
  readonly bottom: number;
  readonly runs: readonly Run[];
}

interface IndexedRect {
  readonly rect: GridRect;
  readonly owner: number;
}

type MutableGridRect = { -readonly [Key in keyof GridRect]: GridRect[Key] };

interface ConnectedRun {
  readonly start: number;
  readonly end: number;
  readonly rect: MutableGridRect;
  parent?: ConnectedRun;
  rank: number;
}

/** 从每个布局实例已定位的设备包围盒生成底色矩形和最大色块顶边锚点。 */
export function resolveBlueprintLayoutRegions(
  instances: readonly LayoutInstanceFootprint[],
): LayoutInstanceRegion[] {
  const originalRects = instances.map(({ rects }) => rects.filter(isValidRegionGridRect));
  const occupied = originalRects.flatMap((rects, owner) => rects.map((rect) => ({ rect, owner })));
  const candidates: IndexedRect[] = [];

  for (const [owner, rects] of originalRects.entries()) {
    for (const component of groupConnectedRuns(regionBands(rects))) {
      if (component.length === 1) continue;
      for (const rect of findRegionAdditions(component, occupied, owner)) {
        candidates.push({ rect, owner });
      }
    }
  }

  const additions = assignOpenSpace(candidates, occupied, instances);
  return instances.map(({ instanceId }, owner) => {
    const components = groupConnectedRuns(regionBands([...originalRects[owner]!, ...additions[owner]!]));
    let largestArea = 0;
    let labelAnchor: GridFloatPoint | null = null;

    for (const component of components) {
      const area = component.reduce((sum, rect) => sum + rect.width * rect.height, 0);
      if (area <= largestArea) continue;
      largestArea = area;
      const top = component[0]!.y;
      const topEdge = component
        .filter((rect) => rect.y === top)
        .reduce((longest, edge) => edge.width > longest.width ? edge : longest);
      labelAnchor = { x: topEdge.x + topEdge.width / 2, y: top };
    }

    return { instanceId, rects: components.flat(), labelAnchor };
  });
}

function findRegionAdditions(
  original: readonly GridRect[],
  occupied: readonly IndexedRect[],
  owner: number,
): GridRect[] {
  const left = original.reduce((min, rect) => Math.min(min, rect.x), Infinity);
  const right = original.reduce((max, rect) => Math.max(max, rect.x + rect.width), -Infinity);
  const top = original[0]!.y;
  const bottom = original.reduce((max, rect) => Math.max(max, rect.y + rect.height), -Infinity);
  const blockers = occupied
    .filter(({ rect, owner: other }) => other !== owner
      && rect.x < right && rect.x + rect.width > left
      && rect.y < bottom && rect.y + rect.height > top)
    .map(({ rect }) => rect);
  const transposedBlockers = blockers.map(transposeRect);
  const additions: GridRect[] = [];
  let shape = original;

  // 只连接同一原始连通块内两端有设备或补色支撑的直线缺口。
  while (true) {
    const gaps = [
      ...findStraightGaps(shape, blockers),
      ...findStraightGaps(shape.map(transposeRect), transposedBlockers).map(transposeRect),
    ];
    if (gaps.length === 0) break;
    for (const gap of gaps) additions.push(gap);
    shape = [...shape, ...gaps];
  }

  // 由本实例自身的边界判定孔洞，其他实例的设备不会将原本敞开的凹口封闭。
  const holes = groupConnectedRuns(interiorEmptyBands(shape, left, right)).filter((component) => (
    component.every((rect) => rect.x > left && rect.x + rect.width < right
      && rect.y > top && rect.y + rect.height < bottom)
  ));
  return [...additions, ...holes.flat()];
}

function findStraightGaps(shape: readonly GridRect[], blockers: readonly GridRect[]): GridRect[] {
  const taggedRects = [
    ...shape.map((rect) => ({ rect, solid: true })),
    ...blockers.map((rect) => ({ rect, solid: false })),
  ];
  const gaps: GridRect[] = [];

  for (const { start: top, end: bottom, active } of sweepGridIntervals(taggedRects, ({ rect }) => ({
    start: rect.y, end: rect.y + rect.height,
  }))) {
    const occupied: GridRect[] = [];
    const blocked: GridRect[] = [];
    for (const { rect, solid } of active) (solid ? occupied : blocked).push(rect);
    const runs = mergeHorizontalRuns(occupied);
    if (runs.length <= 1) continue;
    const barrierRuns = mergeHorizontalRuns(blocked);

    let barrierIndex = 0;
    for (let index = 1; index < runs.length; index += 1) {
      const start = runs[index - 1]!.end;
      const end = runs[index]!.start;
      while (barrierIndex < barrierRuns.length && barrierRuns[barrierIndex]!.end <= start) {
        barrierIndex += 1;
      }
      const firstBarrier = barrierRuns[barrierIndex];
      if (firstBarrier === undefined || firstBarrier.start >= end) {
        gaps.push({ x: start, y: top, width: end - start, height: bottom - top });
        continue;
      }

      // 受阻时仍可从两端拉直，夹在两个障碍之间的空格交给补洞阶段判断。
      if (firstBarrier.start > start) {
        gaps.push({ x: start, y: top, width: firstBarrier.start - start, height: bottom - top });
      }
      while (barrierRuns[barrierIndex + 1] !== undefined && barrierRuns[barrierIndex + 1]!.start < end) {
        barrierIndex += 1;
      }
      const lastBarrier = barrierRuns[barrierIndex]!;
      if (lastBarrier.end < end) {
        gaps.push({ x: lastBarrier.end, y: top, width: end - lastBarrier.end, height: bottom - top });
      }
    }
  }

  return gaps;
}

function* interiorEmptyBands(
  rects: readonly GridRect[],
  left: number,
  right: number,
): Generator<RegionBand> {
  for (const { top, bottom, runs } of regionBands(rects)) {
    let start = left;
    const empty: Run[] = [];
    for (const run of runs) {
      if (start < run.start) empty.push({ start, end: run.start });
      start = run.end;
    }
    if (start < right) empty.push({ start, end: right });
    yield { top, bottom, runs: empty };
  }
}

function assignOpenSpace(
  candidates: readonly IndexedRect[],
  occupied: readonly IndexedRect[],
  instances: readonly LayoutInstanceFootprint[],
): GridRect[][] {
  const additions = instances.map((): GridRect[] => []);
  if (candidates.length === 0) return additions;

  const contested = new Map<string, { readonly owners: readonly number[]; readonly rects: GridRect[] }>();
  const entries = [
    ...candidates,
    ...occupied.map(({ rect }) => ({ rect, owner: -1 })),
  ];
  for (const { start: top, end: bottom, active } of sweepGridIntervals(entries, ({ rect }) => ({
    start: rect.y, end: rect.y + rect.height,
  }))) {
    if (![...active].some(({ owner }) => owner >= 0)) continue;
    for (const horizontal of sweepGridIntervals([...active], ({ rect }) => ({
      start: rect.x, end: rect.x + rect.width,
    }))) {
      const owners = new Set<number>();
      for (const { owner } of horizontal.active) owners.add(owner);
      if (owners.size === 0 || owners.has(-1)) continue;
      const rect = { x: horizontal.start, y: top, width: horizontal.end - horizontal.start, height: bottom - top };
      if (owners.size === 1) {
        additions[owners.values().next().value!]!.push(rect);
        continue;
      }
      const ordered = [...owners].sort((a, b) => a - b);
      const key = ordered.join(",");
      let contest = contested.get(key);
      if (!contest) {
        contest = { owners: ordered, rects: [] };
        contested.set(key, contest);
      }
      contest.rects.push(rect);
    }
  }

  // 同一候选集合的连续争用片一起抽签，排除扫描线分段和无关实体对随机结果的影响。
  for (const { owners, rects } of contested.values()) {
    const ordered = owners.map((index) => ({ index, id: instances[index]!.instanceId }))
      .sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
    const seed = JSON.stringify(ordered.map(({ id }) => id));
    for (const component of groupConnectedRuns(regionBands(rects))) {
      const { x, y } = component[0]!;
      const winner = ordered[stableHash(`${seed}:${x},${y}`) % ordered.length]!.index;
      for (const rect of component) additions[winner]!.push(rect);
    }
  }

  return additions;
}

function stableHash(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 0x01000193);
  }
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b);
  return (hash ^ (hash >>> 13)) >>> 0;
}

function transposeRect(rect: GridRect): GridRect {
  return { x: rect.y, y: rect.x, width: rect.height, height: rect.width };
}

function* regionBands(rects: readonly GridRect[]): Generator<RegionBand> {
  for (const { start: top, end: bottom, active } of sweepGridIntervals(rects, (rect) => ({
    start: rect.y, end: rect.y + rect.height,
  }))) {
    yield { top, bottom, runs: mergeHorizontalRuns(active) };
  }
}

function mergeHorizontalRuns(rects: Iterable<GridRect>): Run[] {
  return mergeIntervals(Array.from(rects, ({ x, width }) => ({ start: x, end: x + width })));
}

function groupConnectedRuns(bands: Iterable<RegionBand>): GridRect[][] {
  const allRuns: ConnectedRun[] = [];
  let previousRuns: ConnectedRun[] = [];

  for (const { top, bottom, runs } of bands) {
    let previousIndex = 0;
    const currentRuns: ConnectedRun[] = [];

    for (const { start, end } of runs) {
      while (previousIndex < previousRuns.length && previousRuns[previousIndex]!.end <= start) {
        previousIndex += 1;
      }
      const previous = previousRuns[previousIndex];
      if (previous?.start === start && previous.end === end) {
        previous.rect.height = bottom - previous.rect.y;
        currentRuns.push(previous);
        continue;
      }

      const rect = { x: start, y: top, width: end - start, height: bottom - top };
      const current: ConnectedRun = { start, end, rect, rank: 0 };
      for (let i = previousIndex; i < previousRuns.length && previousRuns[i]!.start < end; i += 1) {
        connectRuns(current, previousRuns[i]!);
      }
      allRuns.push(current);
      currentRuns.push(current);
    }
    previousRuns = currentRuns;
  }

  const components = new Map<ConnectedRun, GridRect[]>();
  for (const run of allRuns) {
    const root = findRoot(run);
    let component = components.get(root);
    if (!component) {
      component = [];
      components.set(root, component);
    }
    component.push(run.rect);
  }
  return [...components.values()];
}

function findRoot(run: ConnectedRun): ConnectedRun {
  if (!run.parent) return run;
  run.parent = findRoot(run.parent);
  return run.parent;
}

function connectRuns(a: ConnectedRun, b: ConnectedRun): void {
  const left = findRoot(a);
  const right = findRoot(b);
  if (left === right) return;
  if (left.rank < right.rank) {
    left.parent = right;
  } else {
    right.parent = left;
    if (left.rank === right.rank) left.rank += 1;
  }
}
