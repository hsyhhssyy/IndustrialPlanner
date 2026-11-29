import { PlannerDeterministicBranchCatalog, type PlannerBranchCatalogOptions, type PlannerBranchCombination } from "./deterministic-branch-catalog";
import { PLANNER_BRANCH_RULES, assertPlannerBranchVersion, evaluatePlannerBranchVersion, isPlannerBranchFact, isPlannerBranchValues, plannerBranchDepth, plannerBranchVersion, type PlannerBranchAxis,
  type PlannerBranchFact, type PlannerBranchObservation, type PlannerBranchRule, type PlannerBranchRuleParameters, type PlannerBranchVersion } from "./deterministic-branch-rules";
import type { PlannerSearchOutcome, PlannerVerificationOutcome } from "./failure-summary";
import type { PlannerSearchSeed } from "./search-seed";
import type { PlannerSearchStatistics } from "./search-types";
import type { PlannerAttemptStrategy } from "./strategy-schedule";

export const PLANNER_BRANCH_ROUND_SIZE = 32;
const PLANNER_FEEDBACK_CONCURRENCY = 2;

export interface PlannerBranchSelection extends PlannerBranchCombination {
  readonly generation: number;
  readonly sequence: number;
  readonly round: number;
  readonly cycle: number;
  readonly version: number;
  readonly primaryAxis: PlannerBranchAxis;
  readonly primaryValue: string;
  readonly priority: number;
  readonly baseQuota: number;
  readonly added: number;
  readonly quota: number;
  readonly strategy: PlannerAttemptStrategy;
}

export interface PlannerBranchSelectionRecord {
  readonly selection: PlannerBranchSelection;
  used: number;
  closed: boolean;
  observation: PlannerBranchObservation;
  verifications: Record<string, PlannerVerificationOutcome>;
}

export interface PlannerBranchProgress {
  balance: number;
  visits: number;
  executions: number;
  cursor: number;
  seed?: PlannerSearchSeed;
  seedPreparationVariant?: number;
}

export interface PlannerBranchFeedback {
  readonly round: number;
  readonly observations: readonly PlannerBranchObservation[];
  readonly parameterKey?: string;
}

export interface PlannerBranchCheckpoint {
  readonly schemaVersion: 1;
  generation: number;
  readonly roundSize: number;
  sequence: number;
  cycle: number;
  version: PlannerBranchVersion;
  readonly versions: PlannerBranchVersion[];
  feedbackRound: number;
  feedbackFloor?: number;
  feedbackBaseline?: number;
  pendingFeedback: PlannerBranchFeedback[];
  feedbackParameters?: Record<string, PlannerBranchRuleParameters>;
  turns: Partial<Record<PlannerBranchAxis, number>>;
  cursors: Partial<Record<PlannerBranchAxis, string>>;
  selected: string[];
  combinations: Record<string, PlannerBranchProgress>;
  selections: PlannerBranchSelectionRecord[];
  lastLeaseToken: number;
}

export interface PlannerBranchLease {
  readonly token: number;
  readonly selection: PlannerBranchSelection;
  readonly cursor: number;
  readonly quota: number;
  readonly seed?: PlannerSearchSeed;
}

export interface PlannerBranchSettlement {
  readonly used: number;
  readonly outcome: PlannerSearchOutcome;
  readonly statistics?: PlannerSearchStatistics;
  readonly seed?: PlannerSearchSeed;
  readonly complete?: boolean;
}

interface PlannerBranchSchedule extends PlannerBranchCatalogOptions {
  readonly generation: number;
  readonly randomSeed: number;
  readonly baseQuota: number;
}

export interface PlannerBranchSchedulerOptions extends PlannerBranchSchedule {
  readonly checkpoint?: PlannerBranchCheckpoint;
  readonly roundSize?: number;
  readonly rules?: readonly PlannerBranchRule[];
  readonly evaluateFeedback?: (snapshot: PlannerBranchFeedback, calculate: () => PlannerBranchVersion) => Promise<PlannerBranchVersion>;
  readonly onChange?: () => void;
}

const safe = (value: number, minimum = 0) => Number.isSafeInteger(value) && value >= minimum;
const unsigned = (value: unknown) => typeof value === "string" && /^(0|[1-9]\d*)$/.test(value);
const terminalVerification = (value: PlannerVerificationOutcome) => value === "verified" || value === "verificationFailed";

export function createPlannerBranchCheckpoint(generation: number, roundSize = PLANNER_BRANCH_ROUND_SIZE,
  rules: readonly PlannerBranchRule[] = PLANNER_BRANCH_RULES, parameters?: PlannerBranchRuleParameters): PlannerBranchCheckpoint {
  if (!safe(generation) || !safe(roundSize, 1)) throw new Error("确定性分支代际或短轮长度无效。");
  const version = plannerBranchVersion(rules, [], 0, 1, parameters);
  return { schemaVersion: 1, generation, roundSize, sequence: 0, cycle: 1, version, versions: [version], feedbackRound: 0, pendingFeedback: [], turns: {}, cursors: {}, selected: [],
    combinations: {}, selections: [], lastLeaseToken: 0 };
}

const searchOutcomes = new Set<PlannerSearchOutcome>(["failed", "candidate", "cancelled", "superseded", "timeout", "error"]);
const verificationOutcomes = new Set<PlannerVerificationOutcome>(["verified", "verificationFailed", "verificationCancelled",
  "verificationSuperseded", "verificationTimeout", "verificationError"]);
const dictionary = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === "object" && !Array.isArray(value));

function assertObservation(observation: PlannerBranchObservation): void {
  if (!observation || !isPlannerBranchValues(observation.values) || ![observation.attempts, observation.layoutChecks,
    observation.feasibleLayouts, observation.routingAttempts, observation.fullyRoutedAttempts].every(value => safe(value))
    || !dictionary(observation.outcomes) || !dictionary(observation.verifications)
    || Object.entries(observation.outcomes).some(([key, value]) => !searchOutcomes.has(key as PlannerSearchOutcome) || !safe(value!))
    || Object.entries(observation.verifications).some(([key, value]) => !verificationOutcomes.has(key as PlannerVerificationOutcome) || !safe(value!))) {
    throw new Error("确定性分支封存统计无效。");
  }
}

export function assertPlannerBranchCheckpoint(checkpoint: PlannerBranchCheckpoint): void {
  if (!checkpoint || checkpoint.schemaVersion !== 1 || !safe(checkpoint.generation) || !safe(checkpoint.roundSize, 1)
    || !safe(checkpoint.sequence) || !safe(checkpoint.cycle, 1) || !safe(checkpoint.feedbackRound)
    || checkpoint.feedbackRound !== Math.floor(checkpoint.sequence / checkpoint.roundSize)
    || !safe(checkpoint.lastLeaseToken) || checkpoint.feedbackFloor !== undefined && (!safe(checkpoint.feedbackFloor) || checkpoint.feedbackFloor > checkpoint.sequence)
    || checkpoint.feedbackBaseline !== undefined && (!safe(checkpoint.feedbackBaseline) || checkpoint.feedbackBaseline > checkpoint.sequence)
    || !Array.isArray(checkpoint.versions) || !checkpoint.versions.length
    || !Array.isArray(checkpoint.pendingFeedback) || !Array.isArray(checkpoint.selected) || !Array.isArray(checkpoint.selections)
    || checkpoint.selections.length !== checkpoint.sequence
    || !dictionary(checkpoint.turns) || !dictionary(checkpoint.cursors) || !dictionary(checkpoint.combinations)
    || !Object.entries(checkpoint.turns).every(([axis, value]) => isPlannerBranchFact(axis) && Number.isFinite(value))
    || !Object.entries(checkpoint.cursors).every(([axis, value]) => isPlannerBranchFact(axis) && unsigned(value))
    || new Set(checkpoint.selected).size !== checkpoint.selected.length) throw new Error("确定性分支检查点无效。");
  assertPlannerBranchVersion(checkpoint.version);
  let versionRound = -1, versionSequence = 0;
  for (const version of checkpoint.versions) {
    assertPlannerBranchVersion(version);
    if (version.round <= versionRound || version.round > checkpoint.feedbackRound || version.firstSequence < versionSequence
      || version.firstSequence < version.round * checkpoint.roundSize + 1 || version.firstSequence > checkpoint.sequence + 1) {
      throw new Error("确定性分支反馈版本顺序无效。");
    }
    versionRound = version.round;
    versionSequence = version.firstSequence;
  }
  if (JSON.stringify(checkpoint.version) !== JSON.stringify(checkpoint.versions.at(-1))) throw new Error("确定性分支当前反馈版本无效。");
  if (checkpoint.feedbackParameters !== undefined && (!dictionary(checkpoint.feedbackParameters)
    || Object.entries(checkpoint.feedbackParameters).some(([key, parameters]) => !/^\d+\/\d+(,\d+)*$/.test(key)
      || !parameters || !unsigned(parameters.combinationCount) || !Array.isArray(parameters.axes)
      || !parameters.axes.every(isPlannerBranchFact) || !Array.isArray(parameters.frames) || !Array.isArray(parameters.domains)
      || parameters.frames.some(frame => !frame || !isPlannerBranchValues(frame.values) || !unsigned(frame.combinations)
        || typeof frame.reference !== "boolean")
      || parameters.domains.some(domain => !domain || !isPlannerBranchFact(domain.axis) || !unsigned(domain.count)
        || !dictionary(domain.facts) || Object.values(domain.facts).some(range => !dictionary(range) || !unsigned(range.minimum)
          || !unsigned(range.maximum) || range.values !== undefined && (!Array.isArray(range.values) || !range.values.every(unsigned))))))) {
    throw new Error("确定性分支的反馈参数目录无效。");
  }
  let snapshotRound = 0;
  for (const snapshot of checkpoint.pendingFeedback) {
    if (!snapshot || !safe(snapshot.round, 1) || snapshot.round <= snapshotRound || snapshot.round > checkpoint.feedbackRound
      || !Array.isArray(snapshot.observations) || snapshot.parameterKey !== undefined
      && (typeof snapshot.parameterKey !== "string" || !Object.hasOwn(checkpoint.feedbackParameters ?? {}, snapshot.parameterKey))) {
      throw new Error("确定性分支待反馈快照无效。");
    }
    snapshotRound = snapshot.round;
    for (const observation of snapshot.observations) assertObservation(observation);
  }
  const ledger = new Map<string, PlannerBranchProgress>();
  const current = new Set<string>();
  const versionsByRound = new Map(checkpoint.versions.map(version => [version.round, version]));
  for (const [index, record] of checkpoint.selections.entries()) {
    const selection = record?.selection;
    if (!selection || selection.sequence !== index + 1 || !safe(selection.generation) || !safe(selection.round, 1)
      || !safe(selection.cycle, 1) || !safe(selection.version) || !safe(selection.owner) || !safe(selection.baseQuota, 1)
      || !safe(selection.baseQuota * 4) || !safe(selection.quota) || !safe(selection.added, 1)
      || selection.added < Math.ceil(selection.baseQuota / 20) || selection.added > selection.baseQuota * 3
      || selection.quota > selection.baseQuota * 4 || selection.quota > 0 && selection.quota < selection.baseQuota
      || !safe(record.used) || record.used > selection.quota || !record.closed && record.used === selection.quota
      || typeof record.closed !== "boolean" || typeof selection.combinationId !== "string" || !selection.combinationId
      || !selection.dimension || !safe(selection.dimension.width, 1) || !safe(selection.dimension.height, 1)
      || typeof selection.strategy?.unitKey !== "string" || selection.strategy.unitKey !== selection.combinationId
        && !selection.strategy.unitKey.startsWith(selection.combinationId + "/reactor-")
      || selection.strategy.preparationVariant !== undefined && !safe(selection.strategy.preparationVariant)
      || !Number.isFinite(selection.priority) || !isPlannerBranchFact(selection.primaryAxis) || !unsigned(selection.primaryValue)
      || !isPlannerBranchValues(selection.values) || selection.values[selection.primaryAxis] !== selection.primaryValue
      || selection.ord !== "-1" && !unsigned(selection.ord) || !dictionary(record.verifications)
      || Object.entries(record.verifications).some(([key, value]) => !unsigned(key) || !verificationOutcomes.has(value as PlannerVerificationOutcome))
      || !Object.hasOwn(checkpoint.combinations, selection.combinationId)) {
      throw new Error("确定性分支选中记录无效。");
    }
    assertObservation(record.observation);
    if (record.observation.attempts !== record.used) throw new Error("确定性分支实绩与已用额不一致。");
    if (selection.sequence > (checkpoint.feedbackBaseline ?? 0)) {
      const version = versionsByRound.get(selection.version);
      if (selection.round !== Math.ceil(selection.sequence / checkpoint.roundSize) || !version || version.firstSequence > selection.sequence) {
        throw new Error("确定性分支登记版本或短轮无效。");
      }
    }
    if (selection.cycle === checkpoint.cycle && selection.generation === checkpoint.generation) current.add(selection.combinationId);
    const expected = ledger.get(selection.combinationId) ?? { balance: 0, visits: 0, executions: 0, cursor: 0 };
    expected.balance += selection.added - (record.closed ? record.used : selection.quota);
    expected.cursor += record.used;
    expected.visits++;
    if (selection.quota > 0) expected.executions++;
    ledger.set(selection.combinationId, expected);
  }
  if (checkpoint.selected.some(id => !current.has(id)) || Object.entries(checkpoint.combinations).some(([id, progress]) => {
    const expected = ledger.get(id);
    return !progress || !expected || !safe(progress.balance) || !safe(progress.cursor) || !safe(progress.visits) || !safe(progress.executions)
      || progress.seedPreparationVariant !== undefined && (!progress.seed || !safe(progress.seedPreparationVariant))
      || progress.balance !== expected.balance || progress.cursor !== expected.cursor || progress.visits !== expected.visits
      || progress.executions !== expected.executions;
  })) throw new Error("确定性分支额度、游标或覆盖集合无效。");
}

function addCounts<T extends string>(total: Partial<Record<T, number>>, delta: Partial<Record<T, number>>,
  multiplier: number): Partial<Record<T, number>> {
  const result = { ...total };
  for (const key of Object.keys(delta) as T[]) result[key] = (result[key] ?? 0) + (delta[key] ?? 0) * multiplier;
  return result;
}

function blankObservation(values: PlannerBranchObservation["values"]): PlannerBranchObservation {
  return { values, attempts: 0, layoutChecks: 0, feasibleLayouts: 0, routingAttempts: 0,
    fullyRoutedAttempts: 0, outcomes: {}, verifications: {} };
}

function addObservation(total: PlannerBranchObservation, delta: PlannerBranchObservation, multiplier: number): PlannerBranchObservation {
  return { values: total.values, attempts: total.attempts + delta.attempts * multiplier,
    layoutChecks: total.layoutChecks + delta.layoutChecks * multiplier,
    feasibleLayouts: total.feasibleLayouts + delta.feasibleLayouts * multiplier,
    routingAttempts: total.routingAttempts + delta.routingAttempts * multiplier,
    fullyRoutedAttempts: total.fullyRoutedAttempts + delta.fullyRoutedAttempts * multiplier,
    outcomes: addCounts(total.outcomes, delta.outcomes, multiplier), verifications: addCounts(total.verifications, delta.verifications, multiplier) };
}

export class PlannerDeterministicBranchScheduler {
  readonly checkpoint: PlannerBranchCheckpoint;
  private catalog: PlannerDeterministicBranchCatalog;
  private readonly rules: readonly PlannerBranchRule[];
  private readonly onChange?: () => void;
  private readonly evaluateFeedback?: PlannerBranchSchedulerOptions["evaluateFeedback"];
  private readonly feedbackFacts?: readonly PlannerBranchFact[];
  private readonly feedbackAbort = new AbortController();
  private readonly activeFeedback = new Set<number>();
  private readonly feedbackDirty = new Set<PlannerBranchSelectionRecord>();
  private readonly feedbackIncluded = new Map<number, PlannerBranchObservation>();
  private readonly feedbackGroups = new Map<string, PlannerBranchObservation>();
  private readonly bySequence = new Map<number, PlannerBranchSelectionRecord>();
  private readonly pendingByOwner = new Map<number, Set<PlannerBranchSelectionRecord>>();
  private readonly pendingByCombination = new Map<string, Set<PlannerBranchSelectionRecord>>();
  private readonly leases = new Map<number, PlannerBranchLease>();
  private schedule: PlannerBranchSchedule;

  constructor(options: PlannerBranchSchedulerOptions) {
    this.schedule = options;
    this.catalog = new PlannerDeterministicBranchCatalog(options);
    this.rules = options.rules ?? PLANNER_BRANCH_RULES;
    this.onChange = options.onChange;
    this.evaluateFeedback = options.evaluateFeedback;
    this.feedbackFacts = this.rules.every(rule => rule.statisticsBy !== undefined)
      ? [...new Set(this.rules.flatMap(rule => rule.statisticsBy ?? []))] : undefined;
    this.checkpoint = options.checkpoint ?? createPlannerBranchCheckpoint(options.generation, options.roundSize, this.rules, this.catalog.parameters);
    assertPlannerBranchCheckpoint(this.checkpoint);
    if (!safe(options.baseQuota, 1) || !safe(options.baseQuota * 4) || options.roundSize !== undefined
      && options.roundSize !== this.checkpoint.roundSize) throw new Error("确定性分支任务参数无效。");
    const selected = new Set(this.checkpoint.selected);
    for (const record of [...this.checkpoint.selections].sort((a, b) => a.selection.sequence - b.selection.sequence)) {
      this.bySequence.set(record.selection.sequence, record);
      if (!record.closed && options.owned.includes(record.selection.owner)) {
        if (this.catalog.accepts(record.selection)) this.enqueue(record);
        else this.close(record);
      }
      if (this.feedbackFacts && (Object.keys(record.observation.outcomes).length
        || Object.keys(record.observation.verifications).length)) this.feedbackDirty.add(record);
      if (this.checkpoint.generation === options.generation && record.selection.cycle === this.checkpoint.cycle
        && selected.delete(record.selection.combinationId)) this.catalog.noteSelection(record.selection);
    }
    if (this.checkpoint.generation !== options.generation) this.reconfigure(options);
    else if (selected.size) throw new Error("确定性分支当前周期没有同一选中记录。");
    this.advanceCoverageIfComplete();
    this.startFeedback();
  }

  get count(): bigint { return this.catalog.count; }

  hasEligibleOwner(owner: number): boolean { return this.catalog.hasEligibleOwner(owner); }

  reconfigure(options: PlannerBranchSchedule): void {
    this.schedule = options;
    this.catalog = new PlannerDeterministicBranchCatalog(options);
    this.checkpoint.generation = options.generation;
    this.checkpoint.cycle++;
    this.checkpoint.selected = [];
    this.checkpoint.cursors = {};
    for (const record of this.bySequence.values()) if (!record.closed && options.owned.includes(record.selection.owner)
      && !this.leases.has(record.selection.sequence) && !this.catalog.accepts(record.selection)) this.close(record);
    this.onChange?.();
  }

  /** Worker 退出后，未提交的租约可重领；已经失效的目录组合归还未用额度。 */
  releaseOutstandingLeases(): void {
    for (const { selection } of this.leases.values()) {
      if (!this.catalog.accepts(selection)) this.close(this.bySequence.get(selection.sequence)!);
    }
    this.leases.clear();
  }

  dispose(): void { this.feedbackAbort.abort(); }

  selection(sequence: number): PlannerBranchSelection | undefined {
    return this.bySequence.get(sequence)?.selection;
  }

  select(): PlannerBranchSelection | undefined {
    if (this.catalog.count === 0n) return undefined;
    const point = this.checkpoint;
    const active = this.catalog.axes.map(axis => {
      const weight = point.version.weights[axis] ?? (axis === "dimension" ? 2 : 1);
      return { axis, credit: (point.turns[axis] ?? 0) + weight, weight };
    });
    let poolWeight = active.reduce((sum, entry) => sum + entry.weight, 0);
    for (const entry of [...active].sort((a, b) => b.credit - a.credit)) {
      const { axis } = entry;
      const cursor = BigInt(point.cursors[axis] ?? "0");
      const choice = this.catalog.best(axis, cursor, point.version) ?? (cursor > 0n ? this.catalog.best(axis, 0n, point.version) : undefined);
      if (!choice) {
        poolWeight -= entry.weight;
        active.splice(active.indexOf(entry), 1);
        continue;
      }
      const progress = point.combinations[choice.combinationId] ??= { balance: 0, visits: 0, executions: 0, cursor: 0 };
      const baseQuota = this.schedule.baseQuota;
      const depth = plannerBranchDepth(point.version, choice.values);
      const added = Math.max(Math.ceil(baseQuota / 20), Math.min(baseQuota * 3, Math.round(baseQuota * (1 + depth))));
      const balance = progress.balance + added;
      const quota = balance < baseQuota ? 0 : Math.min(baseQuota * 4, balance);
      const sequence = point.sequence + 1;
      if (!safe(sequence, 1) || !safe(balance)) throw new Error("确定性分支选中计数或额度溢出。");
      const selection: PlannerBranchSelection = { combinationId: choice.combinationId, dimension: choice.dimension,
        owner: choice.owner, values: choice.values, ord: choice.ord, priority: choice.priority, sequence,
        generation: point.generation, round: Math.ceil(sequence / point.roundSize), cycle: point.cycle, version: point.version.round,
        primaryAxis: axis, primaryValue: choice.values[axis]!, baseQuota, added, quota,
        strategy: this.catalog.strategy(choice, this.schedule.randomSeed, progress.executions) };
      const record: PlannerBranchSelectionRecord = { selection, used: 0, closed: quota === 0, verifications: {},
        observation: blankObservation(choice.values) };
      this.catalog.noteSelection(choice);
      point.selected.push(selection.combinationId);
      for (const turn of active) point.turns[turn.axis] = turn.credit - (turn.axis === axis ? poolWeight : 0);
      point.cursors[axis] = (BigInt(selection.primaryValue) + 1n).toString();
      point.sequence = sequence;
      point.selections.push(record);
      progress.balance = balance - quota;
      progress.visits++;
      if (quota > 0) { progress.executions++; this.enqueue(record); }
      this.bySequence.set(sequence, record);
      this.advanceCoverageIfComplete();
      if (sequence % point.roundSize === 0) this.seal(selection.round);
      return selection;
    }
    throw new Error("确定性分支覆盖数量与可领取目录不一致。");
  }

  hasPending(owner: number, deferred?: ReadonlySet<number>): boolean {
    return this.next(owner, deferred) !== undefined;
  }

  claim(owner: number, available: number, deferred?: ReadonlySet<number>, requireFullFirst = false): PlannerBranchLease | undefined {
    if (!safe(available)) throw new Error("确定性分支可用额度无效。");
    if (!available) return undefined;
    const record = this.next(owner, deferred, requireFullFirst ? available : undefined);
    if (!record) return undefined;
    const { selection } = record;
    const progress = this.checkpoint.combinations[selection.combinationId]!;
    const lease: PlannerBranchLease = { token: ++this.checkpoint.lastLeaseToken, selection, cursor: progress.cursor,
      quota: Math.min(available, selection.quota - record.used),
      seed: progress.seed?.unitKey === selection.strategy.unitKey
        && progress.seedPreparationVariant === selection.strategy.preparationVariant ? progress.seed : undefined };
    this.leases.set(selection.sequence, lease);
    return lease;
  }

  settle(lease: PlannerBranchLease, result: PlannerBranchSettlement): boolean {
    const active = this.leases.get(lease.selection.sequence);
    if (!active || active.token !== lease.token) return false;
    const record = this.bySequence.get(active.selection.sequence)!;
    const progress = this.checkpoint.combinations[record.selection.combinationId]!;
    if (!safe(result.used) || result.used > active.quota || progress.cursor !== active.cursor || !safe(progress.cursor + result.used)) {
      throw new Error("确定性分支实际消耗或续算游标无效。");
    }
    const statistics = result.statistics;
    const observed = record.observation;
    const count = observed.outcomes[result.outcome] ?? 0;
    this.leases.delete(lease.selection.sequence);
    progress.cursor += result.used;
    if (result.seed?.unitKey === record.selection.strategy.unitKey) {
      progress.seed = result.seed;
      progress.seedPreparationVariant = record.selection.strategy.preparationVariant;
    }
    record.used += result.used;
    record.observation = { ...observed, attempts: record.used, outcomes: { ...observed.outcomes, [result.outcome]: count + 1 },
      layoutChecks: observed.layoutChecks + (statistics?.summary?.layoutChecks ?? 0),
      feasibleLayouts: observed.feasibleLayouts + (statistics?.summary?.feasibleLayouts ?? 0),
      routingAttempts: observed.routingAttempts + (statistics?.routingAttempts ?? 0),
      fullyRoutedAttempts: observed.fullyRoutedAttempts + (statistics?.summary?.fullyRoutedAttempts ?? 0) };
    if (this.feedbackFacts) this.feedbackDirty.add(record);
    if (record.used === record.selection.quota || result.complete || !this.catalog.accepts(record.selection)) this.close(record);
    return true;
  }

  recordVerification(sequence: number, outcome: PlannerVerificationOutcome, verificationId = 0): boolean {
    const record = this.bySequence.get(sequence);
    if (!record) return false;
    if (!safe(verificationId)) throw new Error("确定性分支验收编号无效。");
    const identity = String(verificationId);
    const previous = record.verifications[identity];
    if (previous === outcome || previous && terminalVerification(previous)) return false;
    const observed = record.observation;
    const verifications = { ...observed.verifications, [outcome]: (observed.verifications[outcome] ?? 0) + 1 };
    if (previous) verifications[previous] = (verifications[previous] ?? 0) - 1;
    record.verifications[identity] = outcome;
    record.observation = { ...observed, verifications };
    if (this.feedbackFacts) this.feedbackDirty.add(record);
    return true;
  }

  private advanceCoverageIfComplete(): void {
    const point = this.checkpoint;
    if (point.selected.length && BigInt(point.selected.length) === this.catalog.count) {
      point.cycle++;
      point.selected = [];
      this.catalog.clearSelection();
    }
  }

  private enqueue(record: PlannerBranchSelectionRecord): void {
    const { owner, combinationId } = record.selection;
    const lane = this.pendingByOwner.get(owner) ?? new Set<PlannerBranchSelectionRecord>();
    const chain = this.pendingByCombination.get(combinationId) ?? new Set<PlannerBranchSelectionRecord>();
    lane.add(record); chain.add(record);
    this.pendingByOwner.set(owner, lane); this.pendingByCombination.set(combinationId, chain);
  }

  private next(owner: number, deferred?: ReadonlySet<number>, fullFirstLimit?: number): PlannerBranchSelectionRecord | undefined {
    for (const record of this.pendingByOwner.get(owner) ?? []) {
      const { sequence, combinationId } = record.selection;
      if (!this.leases.has(sequence) && !deferred?.has(sequence)
        && (fullFirstLimit === undefined || record.used > 0 || record.selection.quota <= fullFirstLimit)
        && this.pendingByCombination.get(combinationId)?.values().next().value === record) return record;
    }
    return undefined;
  }

  private close(record: PlannerBranchSelectionRecord): void {
    const { owner, combinationId, quota } = record.selection;
    const progress = this.checkpoint.combinations[combinationId]!;
    progress.balance += quota - record.used;
    record.closed = true;
    this.pendingByOwner.get(owner)?.delete(record);
    this.pendingByCombination.get(combinationId)?.delete(record);
  }

  private seal(round: number): void {
    const point = this.checkpoint;
    const cutoff = Math.max((round - 1) * point.roundSize, point.feedbackBaseline ?? 0);
    const floor = point.feedbackFloor ?? 0;
    const observations = this.feedbackFacts === undefined ? point.selections.filter(record => record.selection.sequence > floor
      && record.selection.sequence <= cutoff && (Object.keys(record.observation.outcomes).length
        || Object.keys(record.observation.verifications).length)).map(record => record.observation) : this.groupFeedback(cutoff, floor);
    const parameterKey = `${point.generation}/${this.schedule.owned.join(",")}`;
    (point.feedbackParameters ??= {})[parameterKey] ??= this.catalog.parameters;
    const snapshot = { round, observations, parameterKey };
    point.feedbackRound = round;
    point.pendingFeedback.push(snapshot);
    this.startFeedback();
  }

  private groupFeedback(cutoff: number, floor: number): PlannerBranchObservation[] {
    const facts = this.feedbackFacts!;
    for (const record of this.feedbackDirty) {
      const sequence = record.selection.sequence;
      if (sequence > cutoff) continue;
      this.feedbackDirty.delete(record);
      if (sequence <= floor) continue;
      const observation = record.observation;
      const values = Object.fromEntries(facts.flatMap(fact => observation.values[fact] === undefined ? [] : [[fact, observation.values[fact]]]));
      const key = JSON.stringify(values);
      let total = this.feedbackGroups.get(key) ?? blankObservation(values);
      const previous = this.feedbackIncluded.get(sequence);
      if (previous) total = addObservation(total, previous, -1);
      this.feedbackGroups.set(key, addObservation(total, observation, 1));
      this.feedbackIncluded.set(sequence, observation);
    }
    // 更新时替换桶而不是改写桶，正在计算的旧快照仍看到当时封存的值。
    return [...this.feedbackGroups.values()];
  }

  private startFeedback(): void {
    if (this.feedbackAbort.signal.aborted) return;
    for (const snapshot of this.checkpoint.pendingFeedback) {
      if (this.activeFeedback.size >= PLANNER_FEEDBACK_CONCURRENCY) break;
      if (this.activeFeedback.has(snapshot.round)) continue;
      this.activeFeedback.add(snapshot.round);
      this.compute(snapshot);
    }
  }

  private compute(snapshot: PlannerBranchFeedback): void {
    const key = snapshot.parameterKey;
    const parameters = key === undefined ? this.catalog.parameters : this.checkpoint.feedbackParameters![key]!;
    let calculation: Promise<PlannerBranchVersion>;
    try {
      calculation = this.evaluateFeedback
        ? this.evaluateFeedback(snapshot, () => plannerBranchVersion(this.rules, snapshot.observations, snapshot.round, 0, parameters))
        : evaluatePlannerBranchVersion(this.rules, snapshot.observations, snapshot.round, this.feedbackAbort.signal, parameters);
    } catch (error) {
      calculation = Promise.reject(error);
    }
    const finish = (version?: PlannerBranchVersion) => {
      this.activeFeedback.delete(snapshot.round);
      if (this.feedbackAbort.signal.aborted) return;
      const point = this.checkpoint;
      const pending = point.pendingFeedback.indexOf(snapshot);
      if (pending < 0) return;
      point.pendingFeedback.splice(pending, 1);
      if (key !== undefined && !point.pendingFeedback.some(entry => entry.parameterKey === key)) {
        delete point.feedbackParameters![key];
      }
      if (version?.round === snapshot.round && version.round > point.version.round) {
        const published = { ...version, firstSequence: point.sequence + 1 };
        try {
          assertPlannerBranchVersion(published);
          point.version = published;
          point.versions.push(published);
        } catch {
          // 计算结果校验失败时让下一份快照重新评分。
        }
      }
      this.onChange?.();
      this.startFeedback();
    };
    // 保留当前可用版本，后续快照仍会纳入同一批已结算统计。
    void calculation.then(finish, () => finish());
  }
}
