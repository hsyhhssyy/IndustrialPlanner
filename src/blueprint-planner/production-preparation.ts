import { isReactorPoolDefinition } from "@/shared/registry/reactor-pools";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import { PlannerCandidateError, type PlannerNetwork } from "./model";
import { createPlainNode, placeProduction, redundantEnvironmentStations, type PlannerPlacement } from "./placement";
import { createRecipeNode, supplyAuxiliaryDemand } from "./production-network";
import { addTerminals, materialBalance } from "./terminals";
import { prepareMaterialCycleStartups, prepareConverterStartups } from "./support";
import { planConverterSupply } from "./converter-supply";
import type { PlannerSearchProfile } from "./search-profile";
import type { PlannerSearchOptions } from "./search-types";
import { plannerAttemptStrategy } from "./strategy-schedule";
import { PlannerRandom } from "./search-random";
import { bindManualPositions, frozenManualTopology, isManualNode, manualNodeView, matchManualLayoutNodes } from "./manual-constraints";

/** 调度初始设备清单与 Worker 共用准备过程，包含环境、辅助生产、启动和源汇设施。 */
export async function prepareProductionDevices(registry: RegistryContract, network: PlannerNetwork,
  placement: PlannerPlacement, variant: number, profile: PlannerSearchProfile, options: PlannerSearchOptions,
  checkBudget: () => void, environmentLimits?: ReadonlyMap<string, number>, catalogFallback = false) {
  const strategy = options.attemptStrategy ?? plannerAttemptStrategy(variant);
  // AI-REMOVED 2026-11-29: Reason: 首次自由设备落位前必须预留整个实际设备组。
  // Trigger: 源汇在生产初排后才建立。Evidence: bindManualPositions(..., false) 会跳过待生成角色。
  // Replacement: reserveManualProductionDevices。Risk: 预摆区域会影响初排搜索。Human Review: Required。
  // Original code:
  // bindManualPositions(registry, network, variant, false);
  // placement.reserve(network.nodes.filter(node => node.manualPlacement));
  // Original code: reserveManualProductionDevices(registry, network, placement);
  reserveManualProductionDevices(registry, network, placement, strategy.groupPoseVisit ?? variant);
  await placeProduction(registry, network, placement, strategy.placementSeed, checkBudget, environmentLimits);
  const redundant = redundantEnvironmentStations(network);
  if (redundant.length) {
    placement.remove(redundant);
    network.nodes.splice(0, network.nodes.length, ...network.nodes.filter(node => !redundant.includes(node)));
  }
  const processedEnvironments = new Set<string>();
  for (;;) {
    checkBudget();
    // 额外发电设备的燃料与环境耗材共用全局补料，不能因其没有物品产出而漏算。
    const added = network.nodes.filter(node => (node.purpose === "environment" || node.purpose === "power" && node.recipe)
      && !processedEnvironments.has(node.entity.id));
    if (!added.length) break;
    for (const environment of added) {
      processedEnvironments.add(environment.entity.id);
      for (const input of environment.inputs) {
        const deficit = -(materialBalance(network).get(input.itemId) ?? 0);
        if (deficit > 1e-6) {
          if (frozenManualTopology(network) && !network.request.plan.externalSupplies.some(flow => flow.itemId === input.itemId)
            && !network.request.plan.infiniteItemIds.includes(input.itemId)) throw new Error("已确认拓扑存在供料缺口，请复制任务后重新准备。");
          if (!frozenManualTopology(network)) supplyAuxiliaryDemand(registry, network, input.itemId, deficit);
        }
      }
    }
    await placeProduction(registry, network, placement, strategy.placementSeed, checkBudget, environmentLimits);
    await new Promise<void>(resolve => setTimeout(resolve, 0));
  }
  const startups = prepareMaterialCycleStartups(registry, network, placement);
  // 某一分组的转换机启动失败时，目录仍需保留其它组的终端和候选机会。
  if (!catalogFallback) prepareConverterStartups(registry, network, placement, planConverterSupply(registry, network, strategy.converterSeed));
  // AI-REMOVED 2026-11-29: 装箱序号保留完整混合进位。Trigger: ST3-RQ-004。
  // Evidence: 装箱数乘积可超过安全整数。Replacement: 下方优先取十进制装箱分支。Risk: Low。Human Review: Required。
  // Original code:
  // addTerminals(registry, network, placement, profile.separateOperatingSupply === 1, profile.fluidGroupSize,
  //   options.strategy !== "baseline", options.stashPackingVariant ?? (strategy.unitKey ? strategy.packingSeed : new PlannerRandom(strategy.packingSeed)), options.conduitTopology ?? strategy.conduitTopology);
  const packing = strategy.branchPacking === undefined ? (strategy.unitKey ? strategy.packingSeed : new PlannerRandom(strategy.packingSeed))
    : BigInt(strategy.branchPacking);
  addTerminals(registry, network, placement, profile.separateOperatingSupply === 1, profile.fluidGroupSize,
    options.strategy !== "baseline", options.stashPackingVariant ?? packing, options.conduitTopology ?? strategy.conduitTopology);
  placement.assertManualReservationsClaimed();
  return startups;
}

// Original code: function reserveManualProductionDevices(registry: RegistryContract, network: PlannerNetwork, placement: PlannerPlacement): void {
function reserveManualProductionDevices(registry: RegistryContract, network: PlannerNetwork, placement: PlannerPlacement, variant: number): void {
  const manual = network.request.manualLayout;
  if (!manual?.enabled || network.preparingManual || !manual.placements.length && !manual.boundary.assignments.length) return;
  const constraints = [...manual.placements, ...manual.boundary.assignments];
  // AI-CORRECTION 2026-12-04：共池已决定实际池数量，消耗掉的旧池参考不能作为晚生成设备补回。
  // Original code:
  // const live = new Map(network.nodes.filter(node => isManualNode(registry, node)).map(node => [node.entity.id, manualNodeView(node)]));
  // const catalog = [...live.values(), ...manual.preparation.nodes.filter(node => !live.has(node.id))];
  const actual = network.nodes.filter(node => isManualNode(registry, node));
  const live = new Map(actual.map(node => [node.entity.id, manualNodeView(node)]));
  const grouped = !!network.reactorProductionLayout;
  const matchingVariant = grouped && manual.placements.some(entry => isReactorPoolDefinition(entry.referenceNode.definitionId)) ? variant : 0;
  const catalog = [...live.values(), ...manual.preparation.nodes.filter(node => !live.has(node.id)
    && !(grouped && isReactorPoolDefinition(node.definitionId)))];
  // AI-CORRECTION 2026-12-03：待生成仓库口须保留明确实例，不从同型号的准备清单回退。
  // Original code: const matching = matchManualPlacements(catalog, constraints, manual.mode);
  // Original code: const matching = matchManualLayoutNodes(catalog, constraints, manual.mode);
  const matching = matchManualLayoutNodes(catalog, constraints, manual.mode, matchingVariant, actual);
  if (matching.issues.length) throw new PlannerCandidateError("当前候选无法满足预摆设备绑定。");
  const pending = [...matching.assignments.values()].filter(reference => !live.has(reference.id)).map(reference => {
    // 环境设施在初排开始前参与覆盖与供料，其预摆身份不能留给日后按覆盖缺口生成的实例认领。
    if (reference.purpose === "environment") {
      const recipe = reference.recipeId === null ? null : registry.queries.findRecipeDefinition(reference.recipeId);
      if (!recipe?.environmentOutput || recipe.machineId !== reference.definitionId) {
        throw new Error("预摆环境设施的设备或配方已失效。");
      }
      return createRecipeNode(registry, recipe, reference.id, 60 / recipe.durationSeconds, "environment");
    }
    const node = createPlainNode(registry, reference.definitionId, reference.id, reference.purpose);
    node.inputs.push(...reference.inputs);
    node.outputs.push(...reference.outputs);
    return { ...node, recipe: reference.recipeId === null ? null : registry.queries.findRecipeDefinition(reference.recipeId)! };
  });
  // Original code: bindManualPositions(registry, network, 0, true, pending);
  bindManualPositions(registry, network, matchingVariant, true, pending);
  // AI-CORRECTION 2026-11-30：覆盖设施已实例化并完成真实预摆绑定，只有其他晚生成职责需要认领。
  // Original code: placement.reserveManualNodes(network.nodes, pending, manual.mode);
  network.nodes.push(...pending.filter(node => node.purpose === "environment"));
  placement.reserveManualNodes(network.nodes, pending.filter(node => node.purpose !== "environment"), manual.mode);
}

// AI-REMOVED 2026-10-26:
// Reason: 用户要求恢复 beta1/2 搜索内核，撤回其后搜索实现；保留业务正确性修复与公开任务接口。
// Trigger: 多版本对照后用户明确要求回退算法并使用 2S 渐增至 3S 初始面积。
// Evidence: .temp/eda/all-items/comparisons/default-area-20261026T015057315Z.json；回退前 SHA256 f850639d1a8a01ee66acbe0fee4acec40f3f4944556bce8b2ac0498835a5f55e。
// Replacement: src/blueprint-planner/production-preparation.ts 上方 beta1/2 活动实现
// Risk: 搜索策略、检查点及后续局部修复能力变化；原始未提交内容完整保留。
// Human Review: Required
// Original code (src/blueprint-planner/production-preparation.ts):
// import type { RegistryContract } from "@/domain/registry/registry-contract";
// import type { PlannerNetwork } from "./model";
// import { placeProduction, redundantEnvironmentStations, type PlannerPlacement } from "./placement";
// import { supplyAuxiliaryDemand } from "./production-network";
// import { addTerminals, materialBalance } from "./terminals";
// import { preparePlantStartups, prepareConverterStartups } from "./support";
// import { planConverterSupply } from "./converter-supply";
// import type { PlannerSearchProfile } from "./search-profile";
// import type { PlannerSearchOptions } from "./search-types";
// import { plannerAttemptStrategy, plannerConnectionChoices } from "./strategy-schedule";
// import { PlannerRandom } from "./search-random";
//
// /** 调度初始设备清单与 Worker 共用准备过程，包含环境、辅助生产、启动和源汇设施。 */
// export async function prepareProductionDevices(registry: RegistryContract, network: PlannerNetwork,
//   placement: PlannerPlacement, variant: number, profile: PlannerSearchProfile, options: PlannerSearchOptions,
//   checkBudget: () => void, environmentLimits?: ReadonlyMap<string, number>) {
//   const strategy = options.attemptStrategy ?? plannerAttemptStrategy(variant);
//   await placeProduction(registry, network, placement, strategy.placementSeed, checkBudget, environmentLimits);
//   const redundant = redundantEnvironmentStations(network);
//   if (redundant.length) {
//     placement.remove(redundant);
//     network.nodes.splice(0, network.nodes.length, ...network.nodes.filter(node => !redundant.includes(node)));
//   }
//   const processedEnvironments = new Set<string>();
//   for (;;) {
//     checkBudget();
//     const added = network.nodes.filter(node => node.purpose === "environment" && !processedEnvironments.has(node.entity.id));
//     if (!added.length) break;
//     for (const environment of added) {
//       processedEnvironments.add(environment.entity.id);
//       for (const input of environment.inputs) {
//         const deficit = -(materialBalance(network).get(input.itemId) ?? 0);
//         if (deficit > 1e-6) supplyAuxiliaryDemand(registry, network, input.itemId, deficit);
//       }
//     }
//     await placeProduction(registry, network, placement, strategy.placementSeed, checkBudget, environmentLimits);
//     await new Promise<void>(resolve => setTimeout(resolve, 0));
//   }
//   const startups = preparePlantStartups(registry, network, placement);
//   prepareConverterStartups(registry, network, placement, planConverterSupply(registry, network, strategy.converterSeed));
//   addTerminals(registry, network, placement, profile.separateOperatingSupply === 1, profile.fluidGroupSize,
//     options.strategy !== "baseline", options.stashPackingVariant ?? new PlannerRandom(strategy.packingSeed), options.conduitTopology ?? strategy.conduitTopology, profile.operatingFluidGroupSize,
//     plannerConnectionChoices(strategy.matchingSeed).spareSupplyPorts);
//   return startups;
// }
//
