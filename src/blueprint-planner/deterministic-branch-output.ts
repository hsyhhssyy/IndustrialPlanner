import type { BlueprintPlannerRequest } from "@/domain/blueprint-planner";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import { PlannerItemRules } from "@/shared/planner-item-policy";
import type { PlannerDimension } from "./dimension-schedule";
import type { PlannerNetwork } from "./model";
import { MAX_PLANNER_OUTPUT_MODES, resolvePlannerOutputAttempt, restorePlannerOutputRequest } from "./output-policy";
import type { PlannerUnitCatalog } from "./search-unit";
import type { PlannerAttemptStrategy } from "./strategy-schedule";
import { plannerStashPackingAlternatives } from "./terminals";
import { warehousePortProfile } from "./warehouse-port-schedule";

export interface PlannerOutputBranchDomain {
  readonly fixedPacking: string;
  readonly fixedStorageCount?: number;
  readonly seedByOutput?: Readonly<Record<string, number>>;
  readonly decisions: readonly { readonly itemId?: string; readonly stashPacking: string; readonly ports?: number }[];
}

export function plannerOutputBranchDomain(registry: RegistryContract, request: BlueprintPlannerRequest,
  network: PlannerNetwork): PlannerOutputBranchDomain {
  if (request.blueprintSource) return { fixedPacking: "1", decisions: [], seedByOutput: { 0: 0 } };
  const rates = new Map<string, number>();
  for (const node of network.nodes) if (node.purpose === "product" || node.purpose === "byproduct" && node.recipe === null) {
    for (const { itemId, perMinute } of node.inputs) rates.set(itemId, (rates.get(itemId) ?? 0) + perMinute);
  }
  const rules = new PlannerItemRules(registry, request.options);
  const ports = request.options.warehousePortPlacement === "full-side" ? warehousePortProfile(registry, request, network) : undefined;
  const decisions = ports ? ports.automatic.map(({ itemId, count }) => ({ itemId, ports: count }))
    : (request.options.itemPolicies ?? []).filter(policy => policy.output === "auto").map(({ itemId }) => ({ itemId }));
  const packing = new Map(decisions.map(decision => [decision.itemId, 1n]));
  let fixedPacking = 1n, globalPacking = 1n;
  for (const [itemId, rate] of rates) {
    if (rules.output(itemId) !== "auto" && rules.output(itemId) !== "stash") continue;
    const count = BigInt(plannerStashPackingAlternatives(registry, network, itemId, rate));
    const itemPacking = packing.get(itemId);
    if (itemPacking !== undefined) packing.set(itemId, itemPacking * count);
    else if (!ports && rules.output(itemId) === "auto") globalPacking *= count;
    else fixedPacking *= count;
  }
  const outputDecisions = [...(!ports && request.options.solidOutput === "auto" ? [{ stashPacking: globalPacking.toString() }] : []),
    ...decisions.map(decision => ({ ...decision, stashPacking: packing.get(decision.itemId)!.toString() }))];
  const seedByOutput: Record<string, number> = {};
  if (!ports || outputDecisions.length === 0) for (let seed = 0; seed < MAX_PLANNER_OUTPUT_MODES; seed++) {
    const resolved = resolvePlannerOutputAttempt(request, seed).request.options;
    const mask = outputDecisions.reduce((bits, decision) => {
      const itemId = "itemId" in decision ? decision.itemId : undefined;
      const mode = itemId === undefined ? resolved.solidOutput : resolved.itemPolicies?.find(policy => policy.itemId === itemId)?.output;
      return (bits << 1n) | BigInt(mode === "warehouse");
    }, 0n);
    seedByOutput[mask.toString()] ??= seed;
  }
  return { fixedPacking: fixedPacking.toString(), ...(ports ? { fixedStorageCount: ports.fixedStorageCount } : {}),
    decisions: outputDecisions, seedByOutput };
}

export function resolvePlannerBranchOutputRequest(catalog: PlannerUnitCatalog, request: BlueprintPlannerRequest,
  dimension: PlannerDimension, strategy: PlannerAttemptStrategy): BlueprintPlannerRequest {
  if (request.blueprintSource) return request;
  const domain = catalog.outputBranches;
  if (!domain || strategy.branchOutput === undefined) return resolvePlannerOutputAttempt(request, strategy.outputSeed).request;
  const mask = BigInt(strategy.branchOutput);
  const policies = new Map((request.options.itemPolicies ?? []).map(policy =>
    [policy.itemId, { ...policy, ...(policy.output === "auto" ? { output: "stash" as const } : {}) }]));
  let solidOutput = request.options.solidOutput === "auto" ? "stash" as const : request.options.solidOutput;
  let storage = domain.fixedStorageCount;
  for (const [index, decision] of domain.decisions.entries()) {
    const warehouse = Boolean(mask & (1n << BigInt(domain.decisions.length - index - 1)));
    const output = warehouse ? "warehouse" : "stash";
    if (decision.itemId === undefined) solidOutput = output;
    else policies.set(decision.itemId, { ...policies.get(decision.itemId), itemId: decision.itemId, output });
    if (warehouse && storage !== undefined) storage += decision.ports ?? 0;
  }
  if (storage !== undefined && storage !== dimension.storageCount) throw new Error("确定性分支存货口数量与外框不一致。");
  return restorePlannerOutputRequest(request, { ...request.options, solidOutput,
    ...(policies.size || request.options.itemPolicies ? { itemPolicies: [...policies.values()] } : {}) });
}

export interface PlannerOutputBranch {
  readonly mask: bigint;
  readonly maximumMask: bigint;
  readonly packings: bigint;
  readonly maximumPacking: bigint;
  readonly outputSeed: number;
  readonly split?: () => readonly PlannerOutputBranch[];
}

/** 后缀子集和同时计算合法输出组合与其装箱基数，避免展开指数个自动选择。 */
export function plannerOutputBranches(catalog: PlannerUnitCatalog, maxStorageCount?: number): (storageCount?: number) => readonly PlannerOutputBranch[] {
  const domain = catalog.outputBranches;
  if (!domain) {
    const legacy = catalog.outputs.map((outputSeed, index) => {
      const mask = BigInt(outputSeed), packings = BigInt(catalog.packings[index]!);
      return { mask, maximumMask: mask, packings, maximumPacking: packings, outputSeed };
    });
    return () => legacy;
  }
  const maxOptionalStorage = domain.fixedStorageCount === undefined || maxStorageCount === undefined
    ? Infinity : Math.max(0, maxStorageCount - domain.fixedStorageCount);
  const multipliers = domain.decisions.map(decision => BigInt(decision.stashPacking));
  const suffix = Array.from({ length: domain.decisions.length + 1 }, () => new Map<number, bigint>());
  const maximum = Array.from({ length: suffix.length }, () => new Map<number, bigint>());
  suffix.at(-1)!.set(0, 1n);
  maximum.at(-1)!.set(0, 1n);
  function keepMaximum(values: Map<number, bigint>, key: number, value: bigint) {
    if (value > (values.get(key) ?? 0n)) values.set(key, value);
  }
  for (let index = domain.decisions.length - 1; index >= 0; index--) {
    const current = suffix[index]!, weight = domain.decisions[index]!.ports ?? 0, multiplier = multipliers[index]!;
    for (const [count, packings] of suffix[index + 1]!) {
      current.set(count, (current.get(count) ?? 0n) + packings * multiplier);
      const tailMaximum = maximum[index + 1]!.get(count)!;
      keepMaximum(maximum[index]!, count, multiplier * tailMaximum);
      if (count + weight <= maxOptionalStorage) {
        current.set(count + weight, (current.get(count + weight) ?? 0n) + packings);
        keepMaximum(maximum[index]!, count + weight, tailMaximum);
      }
    }
  }
  function branch(index: number, remaining: number, mask: bigint, fixed: bigint): PlannerOutputBranch | undefined {
    const total = suffix[index]!.get(remaining);
    if (total === undefined) return undefined;
    const lowBit = 1n << BigInt(domain!.decisions.length - index);
    const next = index + 1;
    return { mask, maximumMask: mask + lowBit - 1n, packings: total * fixed,
      maximumPacking: maximum[index]!.get(remaining)! * fixed, outputSeed: 0,
      ...(next <= domain!.decisions.length ? { split: () => [
        branch(next, remaining, mask, fixed * multipliers[index]!),
        branch(next, remaining - (domain!.decisions[index]!.ports ?? 0), mask + (lowBit >> 1n), fixed),
      ].filter(value => value !== undefined) } : {}) };
  }
  return storageCount => {
    const root = branch(0, domain.fixedStorageCount === undefined ? 0 : (storageCount ?? 0) - domain.fixedStorageCount,
      0n, BigInt(domain.fixedPacking));
    return root ? [root] : [];
  };
}

export function isPlannerOutputBranchDomain(domain: PlannerOutputBranchDomain): boolean {
  const positive = (value: unknown) => typeof value === "string" && /^[1-9]\d*$/.test(value);
  return Boolean(domain && positive(domain.fixedPacking)
    && (domain.fixedStorageCount === undefined || Number.isSafeInteger(domain.fixedStorageCount) && domain.fixedStorageCount >= 0)
    && (domain.seedByOutput === undefined || Object.entries(domain.seedByOutput).every(([mask, seed]) =>
      /^(0|[1-9]\d*)$/.test(mask) && Number.isSafeInteger(seed) && seed >= 0 && seed < MAX_PLANNER_OUTPUT_MODES))
    && Array.isArray(domain.decisions) && domain.decisions.every(decision =>
      decision && (decision.itemId === undefined || typeof decision.itemId === "string" && Boolean(decision.itemId))
      && positive(decision.stashPacking)
      && (decision.ports === undefined ? domain.fixedStorageCount === undefined : Number.isSafeInteger(decision.ports)
        && decision.ports > 0 && domain.fixedStorageCount !== undefined && decision.itemId !== undefined))
    && new Set(domain.decisions.map(decision => decision.itemId)).size === domain.decisions.length);
}
