import type { PlannerSearchOutcome, PlannerVerificationOutcome } from "./failure-summary";
import type { PlannerOutputBranchDomain } from "./deterministic-branch-output";

export const PLANNER_BRANCH_AXES = ["dimension", "source", "output", "packing", "conduit", "converter", "reduction", "partition", "reactor"] as const;
export type PlannerBranchAxis = string;
export type PlannerBranchFact = string;
export type PlannerBranchValues = Partial<Record<PlannerBranchFact, string>>;
export interface PlannerBranchResidues {
  readonly period: bigint;
  readonly choices: readonly bigint[];
}
export type PlannerBranchRange = readonly [bigint, bigint, (readonly bigint[])?, PlannerBranchResidues?];
export type PlannerBranchRanges = Partial<Record<PlannerBranchFact, PlannerBranchRange>>;

export interface PlannerBranchAdjustment {
  readonly when: PlannerBranchValues;
  readonly priority?: number;
  readonly depth?: number;
}

export interface PlannerBranchObservation {
  readonly values: PlannerBranchValues;
  readonly attempts: number;
  readonly layoutChecks: number;
  readonly feasibleLayouts: number;
  readonly routingAttempts: number;
  readonly fullyRoutedAttempts: number;
  readonly outcomes: Partial<Record<PlannerSearchOutcome, number>>;
  readonly verifications: Partial<Record<PlannerVerificationOutcome, number>>;
}

export interface PlannerBranchJudgment {
  readonly adjustments?: readonly PlannerBranchAdjustment[];
  readonly weights?: Partial<Record<PlannerBranchAxis, number>>;
}

export interface PlannerBranchRuleParameters {
  readonly axes: readonly PlannerBranchAxis[];
  readonly combinationCount: string;
  readonly frames: readonly { readonly values: Readonly<PlannerBranchValues>; readonly combinations: string; readonly reference: boolean }[];
  readonly domains: readonly { readonly axis: PlannerBranchAxis; readonly count: string;
    readonly facts: Readonly<Record<string, { readonly minimum: string; readonly maximum: string; readonly values?: readonly string[] }>> }[];
  readonly outputs?: PlannerOutputBranchDomain;
  readonly reference?: { readonly width: number; readonly height: number };
}

const emptyParameters: PlannerBranchRuleParameters = { axes: [], combinationCount: "0", frames: [], domains: [] };

export interface PlannerBranchRule {
  readonly id: string;
  readonly statisticsBy?: readonly PlannerBranchFact[];
  judge(observations: readonly PlannerBranchObservation[], judgments: Readonly<Record<string, PlannerBranchJudgment>>,
    parameters: PlannerBranchRuleParameters): PlannerBranchJudgment;
}

export interface PlannerBranchVersion {
  readonly round: number;
  readonly firstSequence: number;
  readonly adjustments: readonly PlannerBranchAdjustment[];
  readonly weights: Partial<Record<PlannerBranchAxis, number>>;
}

const initialPreferences: PlannerBranchRule = {
  id: "initial-preferences",
  statisticsBy: [],
  judge: (_observations, _judgments, parameters) => ({ adjustments: [
    { when: { source: "0" }, priority: 28 },
    { when: { packing: "0" }, priority: 5 },
    { when: { reduction: "0" }, priority: 3 },
    { when: { reactorProduction: "1" }, priority: 8 },
    // 融合共享是整网默认入口；其他主维度仍按自己的取值轮转。
    { when: { partitionDepth: "0", conduit: "0" }, priority: 18 },
    { when: { partitionDepth: "1", conduit: "1" }, priority: 15 },
    // 冷启动保留标准深度；只有已封存的实绩影响额度。
    { when: { partitionDepth: "2", conduit: "2" }, priority: 17 },
    ...parameters.frames.flatMap(({ values, reference }) => {
      if (!reference || !parameters.reference || values.dimension === undefined) return [];
      const width = Number(values.width), height = Number(values.height);
      const axisShrink = width === parameters.reference.width && height < parameters.reference.height
        || height === parameters.reference.height && width < parameters.reference.width;
      return axisShrink ? [{ when: { source: "0", dimension: values.dimension }, priority: 12 }] : [];
    }),
  ], weights: { dimension: 2 } }),
};

function yieldQuality(attempts: number, routed: number, verified: number): number {
  return (routed + verified * 2) / (attempts + 5_000);
}

const observedRouting: PlannerBranchRule = {
  id: "observed-routing",
  statisticsBy: ["partitionDepth", "conduit"],
  judge(observations) {
    const groups = new Map<string, { attempts: number; routed: number; verified: number }>();
    let attempts = 0, routed = 0, verified = 0;
    for (const entry of observations) {
      const { partitionDepth, conduit } = entry.values;
      if (partitionDepth === undefined || conduit === undefined || !entry.attempts) continue;
      const key = partitionDepth + "/" + conduit;
      const group = groups.get(key) ?? { attempts: 0, routed: 0, verified: 0 };
      group.attempts += entry.attempts;
      group.routed += entry.fullyRoutedAttempts;
      group.verified += entry.verifications.verified ?? 0;
      groups.set(key, group);
      attempts += entry.attempts;
      routed += entry.fullyRoutedAttempts;
      verified += entry.verifications.verified ?? 0;
    }
    const mean = yieldQuality(attempts, routed, verified);
    return { adjustments: [...groups].flatMap(([key, group]) => {
      if (group.attempts < 5_000 || !routed && !verified) return [];
      const [partitionDepth, conduit] = key.split("/") as [string, string];
      const relative = Math.max(-1, Math.min(1, (yieldQuality(group.attempts, group.routed, group.verified) - mean) / Math.max(mean, 0.00001)));
      return [{ when: { partitionDepth, conduit }, priority: Math.round(relative * 13), depth: Math.round(relative * 30) / 100 }];
    }) };
  },
};

const routingConfidence: PlannerBranchRule = {
  id: "routing-confidence",
  statisticsBy: [],
  judge(_observations, judgments) {
    const learned = judgments[observedRouting.id]?.adjustments ?? [];
    return learned.some(adjustment => (adjustment.priority ?? 0) >= 8) ? { weights: { conduit: 1.125 } } : {};
  },
};

export const PLANNER_BRANCH_RULES = [initialPreferences, observedRouting, routingConfidence] as const;

export function isPlannerBranchFact(value: unknown): value is PlannerBranchFact {
  return typeof value === "string" && /^[a-z][a-zA-Z0-9-]*$/.test(value) && !Object.hasOwn(Object.prototype, value);
}

export function isPlannerBranchValues(values: unknown): values is PlannerBranchValues {
  return Boolean(values && typeof values === "object" && !Array.isArray(values)
    && Object.entries(values).every(([key, value]) => isPlannerBranchFact(key) && typeof value === "string" && /^(0|[1-9]\d*)$/.test(value)));
}

export function assertPlannerBranchVersion(version: PlannerBranchVersion, firstSequence = 1): void {
  if (!version || !Number.isSafeInteger(version.round) || version.round < 0
    || !Number.isSafeInteger(version.firstSequence) || version.firstSequence < firstSequence
    || !version.weights || typeof version.weights !== "object" || Array.isArray(version.weights)
    || Object.entries(version.weights).some(([axis, weight]) => !isPlannerBranchFact(axis)
      || typeof weight !== "number" || !Number.isFinite(weight) || weight <= 0 || weight > Number.MAX_SAFE_INTEGER)
    || !Array.isArray(version.adjustments) || version.adjustments.some(entry => !entry || !isPlannerBranchValues(entry.when)
      || entry.priority !== undefined && !Number.isFinite(entry.priority) || entry.depth !== undefined && !Number.isFinite(entry.depth))
    || !Number.isFinite(version.adjustments.reduce((sum, entry) => sum + Math.abs(entry.priority ?? 0) + Math.abs(entry.depth ?? 0), 0))) {
    throw new Error("确定性分支规则评分、权重或版本无效。");
  }
}

function freezeRuleInput<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    for (const item of Object.values(value)) freezeRuleInput(item);
    Object.freeze(value);
  }
  return value;
}

function* preparePlannerBranchVersion(rules: readonly PlannerBranchRule[], observations: readonly PlannerBranchObservation[],
  round: number, firstSequence: number, parameters: PlannerBranchRuleParameters): Generator<void, PlannerBranchVersion> {
  const sealedParameters = freezeRuleInput(structuredClone(parameters));
  const sealedObservations = freezeRuleInput(structuredClone(observations));
  const geometryByRank = new Map(sealedParameters.frames.map(frame => [frame.values.dimension, frame.values.geometry]));
  const judgments: Record<string, PlannerBranchJudgment> = Object.create(null);
  const adjustments: PlannerBranchAdjustment[] = [];
  const weights: Partial<Record<PlannerBranchAxis, number>> = {};
  for (const rule of rules) {
    const judgment = freezeRuleInput(structuredClone(rule.judge(sealedObservations, Object.freeze({ ...judgments }), sealedParameters)));
    judgments[rule.id] = judgment;
    if (judgment.adjustments) for (const adjustment of judgment.adjustments) {
      const { dimension, ...when } = adjustment.when;
      if (dimension === undefined || parameters === emptyParameters) {
        adjustments.push(adjustment);
        continue;
      }
      // 游标只在封存时的目录内有效。迟到发布绑定原来的实际外框。
      const geometry = geometryByRank.get(dimension);
      if (geometry !== undefined && (when.geometry === undefined || when.geometry === geometry)) {
        adjustments.push({ ...adjustment, when: { ...when, geometry } });
      }
    }
    Object.assign(weights, judgment.weights);
    yield;
  }
  const version = { round, firstSequence, adjustments, weights };
  assertPlannerBranchVersion(version, 0);
  return version;
}

export function plannerBranchVersion(rules: readonly PlannerBranchRule[], observations: readonly PlannerBranchObservation[],
  round: number, firstSequence: number, parameters = emptyParameters): PlannerBranchVersion {
  const evaluation = preparePlannerBranchVersion(rules, observations, round, firstSequence, parameters);
  let result = evaluation.next();
  while (!result.done) result = evaluation.next();
  return result.value;
}

export async function evaluatePlannerBranchVersion(rules: readonly PlannerBranchRule[], observations: readonly PlannerBranchObservation[],
  round: number, signal?: AbortSignal, parameters = emptyParameters): Promise<PlannerBranchVersion> {
  const evaluation = preparePlannerBranchVersion(rules, observations, round, 0, parameters);
  for (;;) {
    // 真正让出主线程以处理新领取、搜索回报和验收回报；已封存统计在计算过程中保持不变。
    await new Promise<void>(resolve => setTimeout(resolve, 0));
    signal?.throwIfAborted();
    const result = evaluation.next();
    if (result.done) return result.value;
  }
}

interface PriorityTerm {
  readonly score: number;
  readonly conditions: ReadonlyMap<PlannerBranchFact, bigint>;
}

type PriorityBound = (ranges: PlannerBranchRanges) => number;
const priorityBounds = new WeakMap<PlannerBranchVersion, PriorityBound>();

/** 共享条件的规则联合求上界。每个参数只需区分被规则引用的值，以及剩余值。 */
function createPriorityBound(version: PlannerBranchVersion): PriorityBound {
  const groups: PriorityTerm[][] = [];
  for (const { when, priority = 0 } of version.adjustments) {
    if (!priority) continue;
    const conditions = new Map(Object.entries(when).map(([key, value]) => [key, BigInt(value!)]));
    const overlaps = groups.filter(group => group.some(term => [...conditions.keys()].some(key => term.conditions.has(key))));
    const merged = [{ score: priority, conditions }, ...overlaps.flat()];
    for (const group of overlaps) groups.splice(groups.indexOf(group), 1);
    groups.push(merged);
  }
  const bounds = groups.map(group => {
    const facts = [...new Set(group.flatMap(term => [...term.conditions.keys()]))];
    const cited = facts.map(fact => [...new Set(group.flatMap(term => {
      const value = term.conditions.get(fact);
      return value === undefined ? [] : [value];
    }))]);
    const memory = new Map<string, number>();
    return (ranges: PlannerBranchRanges): number => {
      const legal = facts.map((fact, index) => {
        const range = ranges[fact];
        if (!range) return [-1n];
        const phase = range[3];
        const values = cited[index]!.filter(value => range[0] <= value && range[1] >= value && (!range[2] || range[2].includes(value))
          && (!phase || phase.choices.includes(value % phase.period)));
        const size = range[2] ? BigInt(range[2].length) : phase ? phase.choices.reduce((total, residue) => {
          const first = range[0] + (residue - range[0] % phase.period + phase.period) % phase.period;
          return total + (first <= range[1] ? (range[1] - first) / phase.period + 1n : 0n);
        }, 0n) : range[1] - range[0] + 1n;
        if (BigInt(values.length) < size) values.push(-1n);
        return values;
      });
      const key = legal.map(values => values.join(",")).join("/");
      const cached = memory.get(key);
      if (cached !== undefined) return cached;
      function maximum(index: number, terms: readonly PriorityTerm[]): number {
        if (!terms.length) return 0;
        const fact = facts[index];
        if (!fact) return terms.reduce((sum, term) => sum + term.score, 0);
        return Math.max(...legal[index]!.map(value => maximum(index + 1, terms.filter(term => {
          const expected = term.conditions.get(fact);
          return expected === undefined || expected === value;
        }))));
      }
      const score = maximum(0, group);
      memory.set(key, score);
      return score;
    };
  });
  return ranges => bounds.reduce((sum, bound) => sum + bound(ranges), 0);
}

export function plannerBranchPriority(version: PlannerBranchVersion, ranges: PlannerBranchRanges): number {
  let bound = priorityBounds.get(version);
  if (!bound) { bound = createPriorityBound(version); priorityBounds.set(version, bound); }
  return bound(ranges);
}

export function plannerBranchDepth(version: PlannerBranchVersion, values: PlannerBranchValues): number {
  return version.adjustments.reduce((total, { when, depth = 0 }) => depth && Object.entries(when)
    .every(([key, value]) => values[key as PlannerBranchFact] === value) ? total + depth : total, 0);
}
