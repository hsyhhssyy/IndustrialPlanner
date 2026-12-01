import { PERIODIC_RANGE_TIME_UNITS_PER_SECOND } from "@/shared/periodic-range-conversion";
import { periodicEnvironmentTimeUnits } from "./compile-periodic-environment";

/** 固定配方的每项投入拥有独立库存槽，所有投入齐备后才逐项扣料。 */
export function settleRegionalRebuildingDepot<Input extends { readonly count: number }>(
  recipe: { readonly periodSeconds: number; readonly inputs: readonly Input[] },
  tickNumber: number,
  standardTickRate: number,
  readAvailableCount: (input: Input) => number,
  consume: (input: Input) => void,
): void {
  const time = periodicEnvironmentTimeUnits(tickNumber, standardTickRate);
  if (time === 0 || time % (recipe.periodSeconds * PERIODIC_RANGE_TIME_UNITS_PER_SECOND) !== 0) return;
  if (recipe.inputs.every(input => readAvailableCount(input) >= input.count)) {
    recipe.inputs.forEach(consume);
  }
}
