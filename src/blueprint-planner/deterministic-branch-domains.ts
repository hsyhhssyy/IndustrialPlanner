import type { PlannerBranchAxis, PlannerBranchRanges, PlannerBranchValues } from "./deterministic-branch-rules";
import type { PlannerUnitCatalog } from "./search-unit";
import type { PlannerAttemptStrategy } from "./strategy-schedule";

export const PLANNER_BRANCH_CONDUITS = ["shared", "trunk", "local"] as const;

export interface PlannerBranchAxisDomain {
  readonly axis: PlannerBranchAxis;
  readonly count: bigint;
  /** 索引按规则初序排列。可同时声明由本取值决定的附属条件，如配额槽对应分区深度。 */
  bounds(first: bigint, end: bigint): PlannerBranchRanges;
  readonly indexed?: true;
  apply?(strategy: PlannerAttemptStrategy, values: PlannerBranchValues): PlannerAttemptStrategy;
}

export interface PlannerBranchDomainRule {
  declare(catalog: PlannerUnitCatalog): PlannerBranchAxisDomain | undefined;
}

export function plannerIndexedBranchAxis(axis: PlannerBranchAxis, count: bigint): PlannerBranchAxisDomain {
  return { axis, count, bounds: (first, end) => ({ [axis]: [first, end - 1n] }), indexed: true };
}

function limits(values: readonly bigint[]) {
  return [values.reduce((a, b) => a < b ? a : b), values.reduce((a, b) => a > b ? a : b)] as const;
}

function orderedValues(axis: PlannerBranchAxis, values: readonly number[]): PlannerBranchAxisDomain {
  const digits = values.map(BigInt);
  return { axis, count: BigInt(digits.length), bounds: (first, end) => {
    const choices = [...new Set(digits.slice(Number(first), Number(end)))].sort((a, b) => a < b ? -1 : a > b ? 1 : 0);
    return { [axis]: [choices[0]!, choices.at(-1)!, choices] };
  } };
}

export const PLANNER_BRANCH_DOMAIN_RULES: readonly PlannerBranchDomainRule[] = [
  { declare: catalog => orderedValues("conduit", catalog.conduits.map(conduit => PLANNER_BRANCH_CONDUITS.indexOf(conduit))) },
  { declare: catalog => orderedValues("converter", catalog.converters) },
  { declare: catalog => plannerIndexedBranchAxis("reduction", 1n << BigInt(catalog.reductions.length)) },
  { declare(catalog) {
    const depths = (catalog.partitionDepths ?? [0]).map(BigInt);
    return { axis: "partition", count: BigInt(depths.length), indexed: true, bounds: (first, end) => ({
      partition: [first, end - 1n], partitionDepth: limits(depths.slice(Number(first), Number(end))),
    }) };
  } },
  { declare: catalog => plannerIndexedBranchAxis("reactor", catalog.reactors ? 2n : 1n) },
  { declare: catalog => catalog.reactorProduction && {
    ...plannerIndexedBranchAxis("reactorProduction", BigInt(catalog.reactorProduction.count)),
    apply: (strategy, values) => ({ ...strategy, reactorProductionIndex: values.reactorProduction }),
  } },
];
