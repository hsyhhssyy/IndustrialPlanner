import type { BlueprintPlannerProductionPlan } from "@/domain/blueprint-planner";
import { formatPlannerCycleIssue } from "@/shared/planner-cycle";
import { resolveRegistryDisplayName } from "@/shared/i18n";
import { isReactorPoolDefinition } from "@/shared/registry/reactor-pools";
import { normalizeProductionPlanningCandidateChoiceId } from "./production-planning-candidate";
import { computeProductionPlan, type ProductionPlanningIndex, type ProductionPlanningItemNode, type ProductionPlanningPort, type ProductionPlanningRequest } from "./production-planning-model";

export function createBlueprintPlannerPlan(input: {
  readonly request: ProductionPlanningRequest;
  readonly index: ProductionPlanningIndex;
  readonly activeActivityIds: readonly string[];
  readonly sourceBaseId: string;
  readonly registryNames?: Readonly<Record<string, string>>;
  readonly name: string;
}): BlueprintPlannerProductionPlan {
  const { request } = input;
  // EDA 放置整台设备；必须沿原目标、来源与配方重新配平其全部上游耗材。
  const result = computeProductionPlan({ ...request,
    sourceConfig: { ...request.sourceConfig, includeDeviceMinimumConsumption: "ceil" },
  }, input.index);
  if (result.cycleIssues[0]) throw new Error(formatPlannerCycleIssue(result.cycleIssues[0], itemId => {
    const item = input.index.itemById.get(itemId);
    return item ? resolveRegistryDisplayName(item, "zh-CN", input.registryNames) : itemId;
  }));
  const explicitChoices = new Set<string>();
  const visitChoice = (node: ProductionPlanningItemNode) => {
    const production = node.recipeNode;
    if (!production) return;
    const selected = request.recipeChoices.get(node.itemId);
    if (selected !== undefined) {
      const candidateId = normalizeProductionPlanningCandidateChoiceId(selected);
      if (candidateId === production.candidateId || candidateId.startsWith("recipe:")
        && input.index.probabilityGroupByMemberRecipeId.get(candidateId.slice("recipe:".length)) === production.candidateId) {
        explicitChoices.add(production.candidateId);
      }
    }
    production.inputItems.forEach(visitChoice);
    production.deviceMinimumConsumptionItems.forEach(visitChoice);
  };
  result.roots.forEach(visitChoice);
  const poolSelection = (recipeId: string, candidateId: string): { poolSelection?: "auto" | "fixed" } => {
    const recipe = input.index.recipeById.get(recipeId);
    return recipe && isReactorPoolDefinition(recipe.machineId)
      ? { poolSelection: explicitChoices.has(candidateId) ? "fixed" : "auto" } : {};
  };
  const flow = (port: ProductionPlanningPort) => ({ itemId: port.itemId, perMinute: port.perMinute });
  return {
    name: input.name, sourceBaseId: input.sourceBaseId,
    targets: request.targets.map(flow), externalSupplies: request.supplies.map(flow),
    infiniteItemIds: [...new Set([...request.infiniteItemIds, ...request.supplies.filter((entry) => entry.isInfinite).map((entry) => entry.itemId)])],
    byproductItemIds: [...result.byproductItemIds],
    containsModules: result.recipeTotals.some((entry) => entry.module !== null),
    unresolvedPerMinute: result.unresolvedPerMinute,
    activeActivityIds: [...input.activeActivityIds],
    recipes: result.recipeTotals.flatMap((entry) => {
      // 2026-11-25：明晦炉环境转化在 EDA 中没有真实设备与配方，导出会断链。
      if (entry.environmentRange !== null) {
        throw new Error(`产线包含明晦炉环境转化（${entry.environmentRange.deviceId}），EDA 暂不支持导出。`);
      }
      // 2026-11-25：EDA 暂不能在一台设备上按概率轮换；按份额拆回分支配方，产量与物料守恒，
      // 代价是小数台数被整台放置，面积可能略大于真实共用设备。
      if (entry.probabilityGroup !== null) {
        return entry.probabilityGroup.branches.flatMap((branch) => {
          const recipe = input.index.recipeById.get(branch.recipeId);
          if (recipe === undefined) return [];
          const cyclesPerMinute = entry.cyclesPerMinute * branch.share;
          return [{
            recipeId: recipe.id,
            ...poolSelection(recipe.id, entry.candidateId),
            cyclesPerMinute,
            deviceCount: entry.deviceCount * branch.share,
            inputs: entry.inputs.map(port => ({
              itemId: port.itemId, perMinute: Number((port.perMinute * branch.share).toFixed(4)),
            })).filter(port => port.perMinute > 0),
            outputs: recipe.outputs.map(port => ({
              itemId: port.itemId, perMinute: Number((port.amount * cyclesPerMinute).toFixed(4)),
            })),
            runningInputs: entry.deviceMinimumConsumptionInputs.map(port => ({
              itemId: port.itemId, perMinute: Number((port.perMinute * branch.share).toFixed(4)),
            })),
          }];
        });
      }
      return entry.recipeId === null ? [] : [{
        recipeId: entry.recipeId, ...poolSelection(entry.recipeId, entry.candidateId),
        cyclesPerMinute: entry.cyclesPerMinute, deviceCount: entry.deviceCount,
        // 2026-10-29：求解器 inputs 已含运行耗材；任务契约将 runningInputs 单列，必须拆开以免图中重复消耗。
        inputs: entry.inputs.map(port => ({ itemId: port.itemId, perMinute: Number((port.perMinute
          - (entry.deviceMinimumConsumptionInputs.find(running => running.itemId === port.itemId)?.perMinute ?? 0)).toFixed(4)) }))
          .filter(port => port.perMinute > 0),
        outputs: entry.outputs.map(flow), runningInputs: entry.deviceMinimumConsumptionInputs.map(flow),
      }];
    }),
  };
}

// AI-REMOVED 2026-10-20:
// Reason: EDA 导出必须按整台耗材重新求解，不能直接复用小数台数结果。
// Trigger: 瓶装液体请求在实际放置后出现上游运行耗材缺口。
// Evidence: 0.5 台耗材 3/min，实际一台需要 6/min。
// Replacement: 上方 createBlueprintPlannerPlan 的 request/index 输入与重新求解。
// Risk: EDA 设备数量可能增加；Human Review: Required。
// Original code:
// import type { BlueprintPlannerProductionPlan } from "@/domain/blueprint-planner";
// import type { ProductionPlanningPort, ProductionPlanningResult } from "./production-planning-model";
//
// export function createBlueprintPlannerPlan(input: {
//   readonly result: ProductionPlanningResult;
//   readonly targets: readonly ProductionPlanningPort[];
//   readonly supplies: readonly ProductionPlanningPort[];
//   readonly infiniteItemIds: ReadonlySet<string>;
//   readonly activeActivityIds: readonly string[];
//   readonly sourceBaseId: string;
//   readonly name: string;
// }): BlueprintPlannerProductionPlan {
//   const flow = (port: ProductionPlanningPort) => ({ itemId: port.itemId, perMinute: port.perMinute });
//   return {
//     name: input.name, sourceBaseId: input.sourceBaseId,
//     targets: input.targets.map(flow), externalSupplies: input.supplies.map(flow),
//     infiniteItemIds: [...new Set([...input.infiniteItemIds, ...input.supplies.filter((entry) => entry.isInfinite).map((entry) => entry.itemId)])],
//     byproductItemIds: [...input.result.byproductItemIds],
//     containsModules: input.result.recipeTotals.some((entry) => entry.module !== null),
//     unresolvedPerMinute: input.result.unresolvedPerMinute,
//     activeActivityIds: [...input.activeActivityIds],
//     recipes: input.result.recipeTotals.flatMap((entry) => entry.recipeId === null ? [] : [{
//       recipeId: entry.recipeId, cyclesPerMinute: entry.cyclesPerMinute, deviceCount: entry.deviceCount,
//       inputs: entry.inputs.map(flow), outputs: entry.outputs.map(flow), runningInputs: entry.deviceMinimumConsumptionInputs.map(flow),
//     }]),
//   };
// }
