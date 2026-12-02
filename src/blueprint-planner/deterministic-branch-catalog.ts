import { plannerDimensionIdentity, type PlannerDimension } from "./dimension-schedule";
import { plannerOutputBranches, type PlannerOutputBranch } from "./deterministic-branch-output";
import { PLANNER_BRANCH_CONDUITS, PLANNER_BRANCH_DOMAIN_RULES, plannerIndexedBranchAxis, type PlannerBranchAxisDomain,
  type PlannerBranchDomainRule } from "./deterministic-branch-domains";
import { PLANNER_BRANCH_AXES, isPlannerBranchFact, plannerBranchPriority, type PlannerBranchAxis, type PlannerBranchRange, type PlannerBranchRanges, type PlannerBranchResidues, type PlannerBranchValues,
  type PlannerBranchRuleParameters, type PlannerBranchVersion } from "./deterministic-branch-rules";
import { plannerRandomSeed } from "./search-random";
// AI-REMOVED 2026-11-29:
// Reason: 分支内姿态不再从尺寸分片位置推导。
// Trigger: 普通自动规划和高级自动规划共用生产准备、尺寸分片及组合调度。
// Evidence: 原路径读取摆位状态或单独推导人工准备游标。
// Replacement: 统一由实际执行访次决定候选的组姿态。
// Risk: 旧算法计算缓存需要迁移。Human Review: Required。
// Original code:
// import { plannerUnitInitialOrdinal, plannerUnitRandomFields, type PlannerUnitCatalog } from "./search-unit";
import { plannerUnitRandomFields, type PlannerUnitCatalog } from "./search-unit";
import { plannerAttemptStrategy, type PlannerAttemptStrategy } from "./strategy-schedule";

export interface PlannerBranchCatalogOptions {
  readonly units: PlannerUnitCatalog;
  readonly shards: readonly { readonly index: number; readonly dimensions?: readonly PlannerDimension[] }[];
  readonly owned: readonly number[];
  readonly extraDomainRules?: readonly PlannerBranchDomainRule[];
  // AI-REMOVED 2026-11-29:
  // Reason: 移除人工摆放开启时才启用的分支策略。
  // Trigger: 普通自动规划和高级自动规划共用生产准备、尺寸分片及组合调度。
  // Evidence: 原路径读取摆位状态或单独推导人工准备游标。
  // Replacement: 组合策略使用标准执行访次。
  // Risk: 旧算法计算缓存需要迁移。Human Review: Required。
  // Original code:
  //   readonly manualPreparationVariants?: boolean;
  // AI-REMOVED 2026-11-29:
  // Reason: 分支目录与离线合并不应各自裁剪公共尺寸。
  // Trigger: 普通自动规划和高级自动规划共用生产准备、尺寸分片及组合调度。
  // Evidence: 原路径读取摆位状态或单独推导人工准备游标。
  // Replacement: dimension-schedule.ts 在归属前应用显式物理边约束。
  // Risk: 旧算法计算缓存需要迁移。Human Review: Required。
  // Original code:
  //   readonly acceptsDimension?: (dimension: PlannerDimension) => boolean;
}

export interface PlannerBranchCombination {
  readonly combinationId: string;
  readonly dimension: PlannerDimension;
  readonly ord: string;
  readonly owner: number;
  readonly values: PlannerBranchValues;
}

export interface PlannerBranchChoice extends PlannerBranchCombination {
  readonly priority: number;
  readonly outputSeed: number;
}

type Bound = { readonly first: bigint; readonly end: bigint; readonly ranges: PlannerBranchRanges;
  readonly split?: () => readonly Bound[]; readonly outputSeed?: number };

interface CountNode { count: bigint; left?: CountNode; right?: CountNode }
interface Frame {
  readonly dimension: PlannerDimension;
  readonly rank: bigint;
  readonly identity: string;
  readonly facts: PlannerBranchRanges;
  readonly ownership: ReadonlyMap<string, readonly bigint[]>;
  readonly residues: ReadonlyMap<string, PlannerBranchResidues>;
  readonly shift: number;
  readonly generated: readonly Bound[];
  readonly referenceOwner?: number;
  readonly total: bigint;
  selected?: CountNode;
  referenceSelected: boolean;
}

const fixed = (value: bigint) => [value, value] as const;

/** 按有序几何字段编码。缺省值独占 0，每个分量宽度覆盖安全整数域。 */
function geometryIdentity(dimension: PlannerDimension): bigint {
  return [dimension.width, dimension.height, dimension.baseSide, dimension.warehouseSide, dimension.storageCount]
    .reduce<bigint>((key, value) => (key << 54n) + (value === undefined ? 0n : BigInt(value) + 1n), 0n);
}

function selectedBetween(node: CountNode | undefined, start: bigint, end: bigint, from: bigint, until: bigint): bigint {
  if (!node || start >= until || end <= from) return 0n;
  if (start >= from && end <= until) return node.count;
  const middle = (start + end) >> 1n;
  return selectedBetween(node.left, start, middle, from, until) + selectedBetween(node.right, middle, end, from, until);
}

function gcd(left: bigint, right: bigint): bigint {
  while (right) [left, right] = [right, left % right];
  return left;
}

function fitResidue(low: bigint, high: bigint, phase: PlannerBranchResidues): readonly [bigint, bigint] | undefined {
  let first = high + 1n, last = low - 1n;
  for (const value of phase.choices) {
    const next = low + (value - low % phase.period + phase.period) % phase.period;
    const previous = high - (high % phase.period - value + phase.period) % phase.period;
    if (next < first) first = next;
    if (previous > last) last = previous;
  }
  return first <= last ? [first, last] : undefined;
}

function markSelected(node: CountNode | undefined, start: bigint, end: bigint, ordinal: bigint): CountNode {
  node ??= { count: 0n };
  node.count++;
  if (end - start === 1n) return node;
  const middle = (start + end) >> 1n;
  if (ordinal < middle) node.left = markSelected(node.left, start, middle, ordinal);
  else node.right = markSelected(node.right, middle, end, ordinal);
  return node;
}

export class PlannerDeterministicBranchCatalog {
  readonly count: bigint;
  readonly axes: readonly PlannerBranchAxis[];
  readonly parameters: PlannerBranchRuleParameters;
  private readonly eligibleOwners: ReadonlySet<number>;
  private readonly frames: readonly Frame[];
  private readonly framesById: ReadonlyMap<string, Frame>;
  private readonly owners: ReadonlySet<number>;
  private readonly shardCount: number;
  private readonly units: PlannerUnitCatalog;
  private readonly domains: readonly PlannerBranchAxisDomain[];
  private readonly extents: readonly bigint[];
  private readonly infeasible = new Map<string, Frame>();
  private infeasibleCount = 0n;
  // AI-REMOVED 2026-11-29:
  // Reason: 移除人工摆放开启时才启用的分支策略。
  // Trigger: 普通自动规划和高级自动规划共用生产准备、尺寸分片及组合调度。
  // Evidence: 原路径读取摆位状态或单独推导人工准备游标。
  // Replacement: 策略直接读取实际执行访次，无需第二种工作归属。
  // Risk: 旧算法计算缓存需要迁移。Human Review: Required。
  // Original code:
  //   private readonly preparationOwners?: Map<string, { readonly index: number; readonly position: number; readonly span: number }[]>;

  constructor(options: PlannerBranchCatalogOptions) {
    this.units = options.units;
    this.owners = new Set(options.owned);
    this.shardCount = options.shards.length;
    if (!this.shardCount || this.owners.size !== options.owned.length
      || [...this.owners].some(index => !Number.isSafeInteger(index) || index < 0 || index >= this.shardCount)) {
      throw new Error("确定性分支的分片范围无效。");
    }
    const outlines = new Map<string, PlannerDimension>();
    // AI-REMOVED 2026-11-29:
    // Reason: 移除人工摆放开启时才启用的分支策略。
    // Trigger: 普通自动规划和高级自动规划共用生产准备、尺寸分片及组合调度。
    // Evidence: 原路径读取摆位状态或单独推导人工准备游标。
    // Replacement: 所有任务共用相同的分支目录。
    // Risk: 旧算法计算缓存需要迁移。Human Review: Required。
    // Original code:
    //     if (options.manualPreparationVariants) this.preparationOwners = new Map();
    for (const shard of options.shards) {
      const dimensions = shard.dimensions ?? [];
      // AI-REMOVED 2026-11-29:
      // Reason: 尺寸目录不需要额外记录人工摆位的旧分片位置。
      // Trigger: 普通自动规划和高级自动规划共用生产准备、尺寸分片及组合调度。
      // Evidence: 原路径读取摆位状态或单独推导人工准备游标。
      // Replacement: 下方仅记录共有的外框集合。
      // Risk: 旧算法计算缓存需要迁移。Human Review: Required。
      // Original code:
      //       for (const [position, dimension] of dimensions.entries()) {
      //         if (options.acceptsDimension && !options.acceptsDimension(dimension)) continue;
      //         const identity = plannerDimensionIdentity(dimension);
      //         outlines.set(identity, dimension);
      //         if (this.preparationOwners) {
      //           const owners = this.preparationOwners.get(identity) ?? [];
      //           owners.push({ index, position, span: dimensions.length });
      //           this.preparationOwners.set(identity, owners);
      //         }
      //       }
      for (const dimension of dimensions) outlines.set(plannerDimensionIdentity(dimension), dimension);
    }
    const maxStorageCount = [...outlines.values()].reduce((largest, dimension) => Math.max(largest, dimension.storageCount ?? 0), 0);
    const outputs = plannerOutputBranches(this.units, maxStorageCount);
    const dimensions = [...outlines].sort(([aKey, a], [bKey, b]) =>
      b.weight - a.weight || b.area - a.area || (aKey < bKey ? -1 : aKey === bKey ? 0 : 1));
    const domains = [...PLANNER_BRANCH_DOMAIN_RULES, ...options.extraDomainRules ?? []].flatMap(rule => rule.declare(this.units) ?? []);
    const reserved = new Set<string>(["dimension", "source", "output", "packing", "geometry", "width", "height", "baseSide", "warehouseSide", "storageCount"]);
    for (const domain of domains) {
      if (reserved.has(domain.axis) || !isPlannerBranchFact(domain.axis) || domain.count < 1n) {
        throw new Error("确定性分支维度声明重复或为空。");
      }
      reserved.add(domain.axis);
    }
    this.domains = domains;
    const radices = [plannerIndexedBranchAxis("packing", 1n), ...domains];
    const extents = new Array<bigint>(radices.length + 1).fill(1n);
    for (let i = radices.length - 1; i >= 1; i--) extents[i] = radices[i]!.count * extents[i + 1]!;
    this.extents = extents;
    const rootRanges = Object.assign({}, ...domains.map(domain => domain.bounds(0n, domain.count))) as PlannerBranchRanges;

    function mixedRadix(index: number, low: bigint, high: bigint, first: bigint, prefix: PlannerBranchRanges, outputSeed: number): Bound {
      const domain = radices[index]!, capacity = extents[index + 1]!;
      const size = high - low;
      const ranges = { ...prefix, ...domain.bounds(low, high) };
      const end = first + size * capacity;
      if (size > 1n) {
        const middle = low + (size >> 1n), next = first + (middle - low) * capacity;
        return { first, end, ranges, split: () => [
          mixedRadix(index, low, middle, first, prefix, outputSeed), mixedRadix(index, middle, high, next, prefix, outputSeed),
        ] };
      }
      if (index === radices.length - 1) return { first, end, ranges, outputSeed };
      return { first, end, ranges, split: () => [mixedRadix(index + 1, 0n, radices[index + 1]!.count, first, ranges, outputSeed)] };
    }

    function outputBounds(entries: readonly PlannerOutputBranch[], start: bigint, prefix: PlannerBranchRanges): Bound[] {
      let first = start;
      return entries.map(entry => {
        const lower = first;
        const end = lower + entry.packings * extents[1]!;
        first = end;
        if (!entry.split) return mixedRadix(0, 0n, entry.packings, lower, { ...prefix, output: fixed(entry.mask) }, entry.outputSeed);
        return { first: lower, end, ranges: { ...prefix, output: [entry.mask, entry.maximumMask], packing: [0n, entry.maximumPacking - 1n] },
          split: () => outputBounds(entry.split!(), lower, prefix) };
      });
    }

    const fixedStorageCount = this.units.reference?.seed.network.nodes.filter(node => node.entity.definitionId === "loader_1").length;
    const localAxes = new Set<PlannerBranchAxis>(["dimension"]);
    if (this.units.reference) localAxes.add("source");
    for (const domain of domains) if (domain.count > 1n) localAxes.add(domain.axis);
    this.frames = dimensions.map(([identity, dimension], index) => {
      const rank = BigInt(index);
      const variants = outputs(dimension.storageCount);
      if (variants.length > 1 || variants.some(entry => entry.maximumMask > entry.mask)) localAxes.add("output");
      if (variants.some(entry => entry.maximumPacking > 1n)) localAxes.add("packing");
      const optionalFacts = ["storageCount", "warehouseSide", "baseSide"] as const;
      const facts: PlannerBranchRanges = { dimension: fixed(rank), geometry: fixed(geometryIdentity(dimension)),
        width: fixed(BigInt(dimension.width)), height: fixed(BigInt(dimension.height)),
        ...Object.fromEntries(optionalFacts.flatMap(key => dimension[key] === undefined ? [] : [[key, fixed(BigInt(dimension[key]))]])) };
      const generated = outputBounds(variants, 0n, { ...facts, ...rootRanges, source: fixed(1n) });
      const referenceOwner = this.units.reference && (dimension.storageCount === undefined || dimension.storageCount === fixedStorageCount)
        ? plannerRandomSeed(identity + "/" + this.units.reference.id) % this.shardCount : undefined;
      const shift = plannerRandomSeed(identity) % this.shardCount;
      return { dimension, rank, identity, facts, shift, ...this.ownershipRanges(shift),
        generated, referenceOwner, total: generated.at(-1)?.end ?? 0n, referenceSelected: false };
    });
    this.framesById = new Map(this.frames.map(frame => [frame.identity, frame]));
    this.count = this.frames.reduce((total, frame) => total + this.ownedBefore(frame, frame.total) +
      BigInt(frame.referenceOwner !== undefined && this.owners.has(frame.referenceOwner)), 0n);
    const order: readonly string[] = PLANNER_BRANCH_AXES;
    this.axes = [...order.filter(axis => localAxes.has(axis)), ...[...localAxes].filter(axis => !order.includes(axis))];
    this.eligibleOwners = new Set([...this.owners].filter(owner => this.frames.some(frame => frame.referenceOwner === owner
      || frame.total > BigInt((owner + this.shardCount - frame.shift) % this.shardCount))));
    const reference = this.units.reference?.seed;
    this.parameters = { axes: this.axes, combinationCount: this.count.toString(),
      frames: this.frames.flatMap(frame => {
        const reference = frame.referenceOwner !== undefined && this.owners.has(frame.referenceOwner);
        const count = this.ownedBefore(frame, frame.total) + BigInt(reference);
        return count > 0n ? [{ values: Object.fromEntries(Object.entries(frame.facts).map(([key, value]) => [key, value![0].toString()])),
          combinations: count.toString(), reference }] : [];
      }),
      domains: this.domains.map(domain => ({ axis: domain.axis, count: domain.count.toString(),
        facts: Object.fromEntries(Object.entries(domain.bounds(0n, domain.count)).map(([key, value]) =>
          [key, { minimum: value![0].toString(), maximum: value![1].toString(),
            ...(value![2] ? { values: value![2].map(String) } : {}) }])) })),
      ...(this.units.outputBranches ? { outputs: this.units.outputBranches } : {}),
      ...(reference ? { reference: { width: reference.width, height: reference.height } } : {}),
    };
  }

  get dispatchableCount(): bigint { return this.count - this.infeasibleCount; }

  get hasDispatchableDimensions(): boolean { return this.dispatchableCount > 0n; }

  hasEligibleOwner(owner: number): boolean {
    return this.eligibleOwners.has(owner) && (!this.infeasible.size || this.frames.some(frame => !this.infeasible.has(frame.identity)
      && (frame.referenceOwner === owner || frame.total > BigInt((owner + this.shardCount - frame.shift) % this.shardCount))));
  }

  isOutlineInfeasible(dimension: PlannerDimension): boolean {
    return this.infeasible.has(plannerDimensionIdentity(dimension));
  }

  rejectOutline(dimension: PlannerDimension): boolean {
    const key = plannerDimensionIdentity(dimension), frame = this.framesById.get(key);
    if (!frame || this.infeasible.has(key)) return false;
    this.infeasible.set(key, frame);
    this.infeasibleCount += this.ownedBefore(frame, frame.total) + BigInt(frame.referenceOwner !== undefined && this.owners.has(frame.referenceOwner));
    return true;
  }

  coversDispatchableDimensions(selected: number): boolean {
    let covered = BigInt(selected) + this.infeasibleCount;
    for (const frame of this.infeasible.values()) covered -= (frame.selected?.count ?? 0n) + BigInt(frame.referenceSelected);
    return covered === this.count;
  }

  accepts(combination: PlannerBranchCombination): boolean {
    const frame = this.framesById.get(plannerDimensionIdentity(combination.dimension));
    if (!frame || !this.owners.has(combination.owner)) return false;
    const ordinal = BigInt(combination.ord);
    return ordinal === -1n ? frame.referenceOwner === combination.owner && Boolean(this.units.reference)
      && combination.combinationId === frame.identity + "/reference/" + encodeURIComponent(this.units.reference!.id)
      : ordinal >= 0n && ordinal < frame.total && this.owner(frame, ordinal) === combination.owner;
  }

  clearSelection(): void {
    for (const frame of this.frames) { frame.selected = undefined; frame.referenceSelected = false; }
  }

  noteSelection(combination: PlannerBranchCombination): void {
    const frame = this.framesById.get(plannerDimensionIdentity(combination.dimension));
    if (!frame) throw new Error("确定性分支检查点外框无效。");
    const ordinal = BigInt(combination.ord);
    if (ordinal === -1n && !frame.referenceSelected && frame.referenceOwner === combination.owner && this.owners.has(combination.owner)) {
      frame.referenceSelected = true;
      return;
    }
    if (ordinal < 0n || ordinal >= frame.total || this.owner(frame, ordinal) !== combination.owner || !this.owners.has(combination.owner)
      || selectedBetween(frame.selected, 0n, frame.total, ordinal, ordinal + 1n)) throw new Error("确定性分支重复或分片归属无效。");
    frame.selected = markSelected(frame.selected, 0n, frame.total, ordinal);
  }

  best(axis: PlannerBranchAxis, cursor: bigint, version: PlannerBranchVersion): PlannerBranchChoice | undefined {
    let best: { frame: Frame; node: Bound; value: bigint; priority: number } | undefined;
    const domainIndex = this.domains.findIndex(domain => domain.axis === axis);
    const domain = this.domains[domainIndex];
    const stride = this.extents[domainIndex + 2]!;
    const minimum = cursor > 0n && this.owners.size < this.shardCount && domain?.indexed ? cursor : undefined;
    const ownedInRange = (frame: Frame, node: Bound) => {
      if (minimum === undefined || !domain) return true;
      if (minimum >= domain.count) return false;
      const period = stride * domain.count, offset = stride * minimum;
      let base = node.first / period * period;
      // 同余模式最多经过分片数个重复区间；首个区间可能被当前目录节点截断。
      for (let step = 0; step <= this.shardCount && base < node.end; step++, base += period) {
        const from = base + offset > node.first ? base + offset : node.first;
        const until = base + period < node.end ? base + period : node.end;
        if (until > from && this.ownedBefore(frame, until) > this.ownedBefore(frame, from)) return true;
      }
      return false;
    };
    const first = (axisRange: PlannerBranchRange | undefined) => {
      if (!axisRange || axisRange[1] < cursor) return undefined;
      if (axisRange[2]) return axisRange[2].find(value => value >= cursor);
      const lower = axisRange[0] > cursor ? axisRange[0] : cursor;
      return axisRange[3] ? fitResidue(lower, axisRange[1], axisRange[3])?.[0] : lower;
    };
    type Ranked = { frame: Frame; node: Bound; value: bigint; priority: number };
    const compare = (a: Ranked, b: Ranked) => a.value < b.value ? -1 : a.value > b.value ? 1
      : b.priority - a.priority || (a.frame.identity < b.frame.identity ? -1 : a.frame.identity > b.frame.identity ? 1
        : a.node.first < b.node.first ? -1 : a.node.first > b.node.first ? 1 : 0);
    const rank = (frame: Frame, candidates: readonly Bound[]): Ranked[] => candidates.flatMap(node => {
      const ranges = node.first >= 0n ? this.intersectOwnership(frame, node.ranges) : node.ranges;
      if (!ranges) return [];
      const value = first(ranges[axis]);
      if (value === undefined) return [];
      if (node.first >= 0n && (!ownedInRange(frame, node)
        || this.ownedBefore(frame, node.end) - this.ownedBefore(frame, node.first)
        <= selectedBetween(frame.selected, 0n, frame.total, node.first, node.end))) return [];
      // 主维度值优先排序；评分上界只需覆盖能达到此节点最小主值的后代。
      const priority = plannerBranchPriority(version, { ...ranges, [axis]: fixed(value) });
      return [{ frame, node, value, priority }];
    });
    const visit = (ranked: Ranked[]) => {
      for (const candidate of ranked.sort(compare)) {
        if (best && compare(candidate, best) >= 0) break;
        if (candidate.node.split) visit(rank(candidate.frame, candidate.node.split()));
        else best = candidate;
      }
    };
    const roots = (frame: Frame): Ranked[] => {
      if (this.infeasible.has(frame.identity)) return [];
      const reference: Bound[] = frame.referenceOwner === undefined || !this.owners.has(frame.referenceOwner) || frame.referenceSelected ? []
        : [{ first: -1n, end: 0n, ranges: { ...frame.facts, source: fixed(0n) } }];
      return rank(frame, [...reference, ...frame.generated]);
    };
    if (axis === "dimension") {
      for (const frame of this.frames) {
        if (frame.rank < cursor) continue;
        visit(roots(frame));
        if (best) break;
      }
    } else visit(this.frames.flatMap(roots));
    if (!best) return undefined;
    const { frame, node, priority } = best;
    const values = Object.fromEntries(Object.entries(node.ranges).map(([axisName, entry]) => [axisName, entry![0].toString()]));
    const combinationId = node.first < 0n ? frame.identity + "/reference/" + encodeURIComponent(this.units.reference!.id)
      : frame.identity + "/branch/" + [values.output, values.packing, values.conduit, values.converter, values.reduction,
        values.partition, values.partitionDepth, values.reactor, ...this.domains.flatMap(domain =>
          (PLANNER_BRANCH_AXES as readonly string[]).includes(domain.axis) ? [] : [domain.axis + "=" + values[domain.axis]])].join("/");
    return { combinationId, dimension: frame.dimension, ord: node.first.toString(), values, priority,
      owner: node.first < 0n ? frame.referenceOwner! : this.owner(frame, node.first), outputSeed: node.outputSeed ?? 0 };
  }

  strategy(choice: PlannerBranchChoice, seed: number, visit: number): PlannerAttemptStrategy {
    const facts = choice.values;
    if (facts.source === "0") {
      const reference = this.units.reference!;
      const fixed = plannerAttemptStrategy(plannerRandomSeed(seed + "/reference/" + reference.id));
      return { ...fixed, reactorCursor: undefined, unitKey: choice.combinationId, unitReference: reference.id,
        unitReduction: [], reduce: false, restart: false, groupPoseVisit: visit,
        layoutSeed: plannerRandomSeed(`${seed}/${plannerDimensionIdentity(choice.dimension)}/${reference.id}/${visit}`) };
    }
    // 借池的既有游标在每个实际可运行的重访推进，且保留普通接法作为独立的合法分支。
    let reactorVisit = visit;
    while (reactorVisit % 2) reactorVisit = Math.floor(reactorVisit / 2);
    const reactorCursor = facts.reactor === "1" ? reactorVisit / 2 + 1 : undefined;
    const mask = BigInt(facts.reduction!);
    const unitReduction = this.units.reductions.filter((_, index) => Boolean(mask & (1n << BigInt(index))));
    const dimension = plannerDimensionIdentity(choice.dimension);
    const conduitTopology = PLANNER_BRANCH_CONDUITS[Number(facts.conduit)]!;
    const indexedOutput = this.units.outputBranches?.seedByOutput?.[facts.output!];
    const output = this.units.outputBranches ? indexedOutput ?? `output-${facts.output}` : choice.outputSeed;
    const structure = `${dimension}/${output}/${facts.packing}/${conduitTopology}/${facts.converter}/${mask.toString(16)}`;
    const reactor = reactorCursor === undefined ? "" : `/reactor-${reactorCursor}`;
    const partition = facts.partition === "0" ? "" : `/partition-${facts.partition}`;
    const extra = this.domains.flatMap(domain => (PLANNER_BRANCH_AXES as readonly string[]).includes(domain.axis)
      ? [] : [`/${domain.axis}=${facts[domain.axis]}`]).join("");
    const random = plannerUnitRandomFields(seed, structure + extra, structure + reactor + partition + extra, visit);
    // AI-REMOVED 2026-11-29:
    // Reason: 分支访次与摆位草稿无关。
    // Trigger: 普通自动规划和高级自动规划共用生产准备、尺寸分片及组合调度。
    // Evidence: 原路径读取摆位状态或单独推导人工准备游标。
    // Replacement: 下方将统一的执行访次传入候选。
    // Risk: 旧算法计算缓存需要迁移。Human Review: Required。
    // Original code:
    //     const preparationVariant = this.preparationVariant(choice, seed, visit, typeof output === "number" ? output : undefined, mask, conduitTopology);
    //     const strategy = { ...random, unitKey: choice.combinationId + reactor, preparationVariant,
    const strategy = { ...random, unitKey: choice.combinationId + reactor, groupPoseVisit: visit,
      reactorCursor, unitReduction, partitionDepth: Number(facts.partitionDepth), outputSeed: indexedOutput ?? choice.outputSeed,
      branchOutput: this.units.outputBranches ? facts.output : undefined, packingSeed: 0, branchPacking: facts.packing,
      converterSeed: Number(facts.converter), conduitTopology, restart: true, reduce: unitReduction.length > 0 };
    return this.domains.reduce<PlannerAttemptStrategy>((selected, domain) => domain.apply?.(selected, facts) ?? selected, strategy);
  }

  // AI-REMOVED 2026-11-29:
  // Reason: 不再根据旧分片与任务类型选择初始准备编号。
  // Trigger: 普通自动规划和高级自动规划共用生产准备、尺寸分片及组合调度。
  // Evidence: 原路径读取摆位状态或单独推导人工准备游标。
  // Replacement: 所有任务的候选都使用 visit，刚体以组合内顺序遍历合法姿态。
  // Risk: 旧算法计算缓存需要迁移。Human Review: Required。
  // Original code:
  //   private preparationVariant(choice: PlannerBranchChoice, seed: number, visit: number,
  //     output: number | undefined, reduction: bigint, conduit: PlannerUnitCatalog["conduits"][number]): number | undefined {
  //     const owners = this.preparationOwners?.get(plannerDimensionIdentity(choice.dimension));
  //     if (!owners?.length) return undefined;
  //     const { values } = choice;
  //     const ordinal = output === undefined ? undefined : plannerUnitInitialOrdinal(this.units, output, BigInt(values.packing!),
  //       conduit, Number(values.converter), reduction, Number(values.partition), Number(values.reactor));
  //     let start = BigInt(plannerRandomSeed(`${seed}/${choice.combinationId}/preparation`));
  //     if (ordinal !== undefined) {
  //       const lanes = BigInt(owners.length);
  //       const owner = owners[Number(ordinal % lanes)]!;
  //       const passes = ordinal / lanes * BigInt(owner.span) + BigInt(owner.position);
  //       start = BigInt(owner.index) + passes * BigInt(this.shardCount);
  //     }
    // 派发身份仍由当前分片计数；摆位独立逐次步进，避免固定步长锁住偏移余数。
  //     return Number(BigInt.asUintN(32, start + BigInt(visit)));
  //   }
  private ownershipRanges(shift: number): { ownership: ReadonlyMap<string, readonly bigint[]>; residues: ReadonlyMap<string, PlannerBranchResidues> } {
    const ownership = new Map<string, readonly bigint[]>();
    const residues = new Map<string, PlannerBranchResidues>();
    if (this.owners.size === this.shardCount) return { ownership, residues };
    for (const [index, domain] of this.domains.entries()) {
      if (domain.count === 1n) continue;
      const stride = this.extents[index + 2]!;
      const modulus = gcd(stride * domain.count, BigInt(this.shardCount));
      if (stride >= modulus) continue;
      const offsets = new Set([...this.owners].map(owner => BigInt((owner + this.shardCount - shift) % this.shardCount) % modulus));
      const possible = (digit: bigint) => [...offsets].some(residue => (residue - digit * stride % modulus + modulus) % modulus < stride);
      if (domain.indexed) {
        const period = modulus / gcd(stride, modulus);
        const choices = Array.from({ length: Number(period) }, (_, digit) => BigInt(digit)).filter(possible);
        if (choices.length < Number(period)) residues.set(domain.axis, { period, choices });
      }
      if (domain.count > BigInt(this.shardCount)) continue;
      const subsets = new Map<string, Set<bigint>>();
      for (let digit = 0n; digit < domain.count; digit++) {
        if (!possible(digit)) continue;
        for (const [fact, range] of Object.entries(domain.bounds(digit, digit + 1n))) {
          if (!range || range[0] !== range[1]) continue;
          const values = subsets.get(fact) ?? new Set<bigint>();
          values.add(range[0]); subsets.set(fact, values);
        }
      }
      for (const [fact, values] of subsets) {
        ownership.set(fact, [...values].sort((a, b) => a < b ? -1 : a > b ? 1 : 0));
      }
    }
    return { ownership, residues };
  }

  private intersectOwnership(frame: Frame, ranges: PlannerBranchRanges): PlannerBranchRanges | undefined {
    if (!frame.ownership.size && !frame.residues.size) return ranges;
    const result = { ...ranges };
    for (const [axis, allowed] of frame.ownership) {
      const available = ranges[axis];
      if (!available) continue;
      const values = allowed.filter(value => value >= available[0] && value <= available[1] && (!available[2] || available[2].includes(value)));
      if (!values.length) return undefined;
      result[axis] = [values[0]!, values.at(-1)!, values];
    }
    for (const [axis, phase] of frame.residues) {
      const available = result[axis];
      if (!available || available[2]) continue;
      const limits = fitResidue(available[0], available[1], phase);
      if (!limits) return undefined;
      result[axis] = [limits[0], limits[1], undefined, phase];
    }
    return result;
  }

  private owner(frame: Frame, ordinal: bigint): number {
    return (Number(ordinal % BigInt(this.shardCount)) + frame.shift) % this.shardCount;
  }

  private ownedBefore(frame: Frame, end: bigint): bigint {
    const count = BigInt(this.shardCount);
    if (this.owners.size === this.shardCount) return end;
    const whole = end / count * BigInt(this.owners.size);
    const tail = Number(end % count);
    let partial = 0;
    for (let index = 0; index < tail; index++) if (this.owners.has((index + frame.shift) % this.shardCount)) partial++;
    return whole + BigInt(partial);
  }
}
