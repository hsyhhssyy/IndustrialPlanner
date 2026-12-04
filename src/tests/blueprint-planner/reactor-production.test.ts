// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { BlueprintPlannerFlow, BlueprintPlannerManualBindingMode, BlueprintPlannerRequest } from "@/domain/blueprint-planner";
import { createRegistryContract } from "@/registry";
import { createProductionNetwork } from "@/blueprint-planner/production-network";
import {
  createReactorProductionDomain, reactorProductionLayoutAt,
  type ReactorProductionLayout,
} from "@/blueprint-planner/reactor-production";
import { createManualProductionNetwork, prepareManualLayout, selectManualReactorProduction } from "@/blueprint-planner/manual-layout";
import { assertManualEntities, bindManualPositions } from "@/blueprint-planner/manual-constraints";
import { capturePlannerSeed, restorePlannerSeed } from "@/blueprint-planner/search-seed";
import fixtures from "./fixtures/reactor-pool-production.json";

const registry = createRegistryContract();
const intermediate = "item_liquid_xiranite";
const solidMaterials = ["item_plant_grass_powder_1", "item_plant_grass_powder_2", "item_byproduct_potato_moss_1"];

function request(key: keyof typeof fixtures): BlueprintPlannerRequest {
  return structuredClone(fixtures[key]) as BlueprintPlannerRequest;
}

function layouts(network: ReturnType<typeof createProductionNetwork>): ReactorProductionLayout[] {
  const domain = createReactorProductionDomain(registry, network);
  const result: ReactorProductionLayout[] = [];
  for (let index = 1n; index < BigInt(domain.count); index++) {
    const layout = reactorProductionLayoutAt(registry, network, domain, index);
    if (layout) result.push(layout);
  }
  return result;
}

function coPool(input: BlueprintPlannerRequest, channelCount: number): ReactorProductionLayout {
  const result = layouts(createProductionNetwork(registry, input))
    .find(layout => layout.pools.some(pool => pool.channels.length === channelCount));
  expect(result, "应存在包含所有指定通道的同池分组").toBeDefined();
  return result!;
}

async function preplacedDualLiquid(mode: BlueprintPlannerManualBindingMode, indices: readonly number[]) {
  const input = request("normal");
  const advanced: BlueprintPlannerRequest = {
    ...input,
    manualLayout: { enabled: true, mode, orientation: "fixed",
      boundary: { rotation: 0, assignments: [], position: null }, facilities: [], placements: [],
      preparation: { sourceKey: "", nodes: [], connections: [], facilityTemplates: [], placementIssues: [] } },
  };
  const draft = advanced.manualLayout!;
  const initial = await prepareManualLayout(registry, advanced);
  const pools = initial.nodes.filter(node => node.definitionId === "mix_pool_1");
  const placed = { ...advanced, manualLayout: { ...draft, preparation: initial,
    placements: indices.map((index, order) => ({
      referenceNode: pools[index]!, position: { x: 4 + order * 6, y: 0 }, rotation: 180 as const,
    })) } };
  return { ...placed, manualLayout: { ...placed.manualLayout, preparation: await prepareManualLayout(registry, placed) } };
}

function validProductionIndices(network: ReturnType<typeof createProductionNetwork>) {
  const domain = createReactorProductionDomain(registry, network);
  const valid = [];
  for (let index = 1n; index < BigInt(domain.count); index++) {
    const layout = reactorProductionLayoutAt(registry, network, domain, index);
    if (layout) valid.push({ index, layout });
  }
  return valid;
}

describe("EDA 反应池生产分组", () => {
  it("旧请求继续固定原型号，并保留两种通道顺序及原分池分支", () => {
    const input = request("normal");
    const network = createProductionNetwork(registry, input);
    const domain = createReactorProductionDomain(registry, network);
    expect(reactorProductionLayoutAt(registry, network, domain, 0n)).toBeNull();
    const [first, second] = input.plan.recipes.map(recipe => recipe.recipeId);
    const orderings = [[first, second], [second, first]];
    const observed: string[][] = [];
    const seen = new Set<string>();
    const resumed = structuredClone(domain);
    const middle = BigInt(domain.count) / 2n;
    for (const [start, end, currentDomain] of [[0n, middle, domain], [middle, BigInt(domain.count), resumed]] as const) {
      for (let index = start; index < end; index++) {
        const layout = reactorProductionLayoutAt(registry, network, currentDomain, index);
        if (!layout) continue;
        expect(seen.has(layout.id)).toBe(false);
        seen.add(layout.id);
        expect(layout.pools).toHaveLength(1);
        expect(layout.pools[0]!.definitionId).toBe("mix_pool_1");
        observed.push(layout.pools[0]!.channels.map(channel => channel.recipeId));
      }
    }
    expect(new Set(observed.map(ordering => JSON.stringify(ordering)))).toEqual(new Set(orderings.map(ordering => JSON.stringify(ordering))));
    expect(observed).toHaveLength(2);
  });

  it("共池抵扣内部的液化息壤，并按真实通道加载两条教程配方", () => {
    const input = request("xiranite_full");
    const network = createProductionNetwork(registry, input, coPool(input, 2));
    expect(network.nodes).toHaveLength(1);
    const [pool] = network.nodes;
    expect(pool!.entity.definitionId).toBe("mix_pool_1");
    expect(pool!.inputs).toHaveLength(3);
    expect(pool!.inputs).not.toContainEqual(expect.objectContaining({ itemId: intermediate }));
    expect(pool!.outputs).toEqual(expect.arrayContaining(input.plan.targets.map(target => expect.objectContaining(target))));
    expect(pool!.outputs).toHaveLength(2);
    expect(pool!.reactorChannels).toEqual(expect.arrayContaining(input.plan.recipes.map(({ recipeId }) =>
      expect.objectContaining({ recipeId, cyclesPerMinute: 30 }))));
    expect(pool!.entity.config.channelRecipes).toEqual(Object.fromEntries(pool!.reactorChannels!.map(channel => [channel.channelId, channel.recipeId])));
  });

  it("壤晶废液产 30、池内消耗 20，只外送 10，并只补入污水实际缺口 20", () => {
    const input = request("xiranite_recycled");
    const grouped = createProductionNetwork(registry, input, coPool(input, 2));
    const [pool] = grouped.nodes;
    expect(pool!.inputs).toEqual(expect.arrayContaining(input.plan.externalSupplies.map(supply => expect.objectContaining(supply))));
    expect(pool!.outputs).toEqual(expect.arrayContaining(input.plan.targets.map(target => expect.objectContaining(target))));
    expect(pool!.inputs).toHaveLength(3);
    expect(pool!.outputs).toHaveLength(3);
    expect(pool!.reactorChannels!.map(channel => channel.cyclesPerMinute).sort()).toEqual([10, 30]);
  });

  it("教程组合需要三个不同流体入口时保留可搜索的分池分支", () => {
    const input = request("xiranite_shortfall");
    const network = createProductionNetwork(registry, input);
    const domain = createReactorProductionDomain(registry, network);
    expect(layouts(network)).toHaveLength(0);
    expect(reactorProductionLayoutAt(registry, network, domain, 0n)).toBeNull();
  });

  it("三个独立固体入口允许自动换成扩容池，并保持固定普通池输入可分组", () => {
    const fixed = request("auto_expansion");
    const fixedNetwork = createProductionNetwork(registry, fixed);
    const fixedLayouts = layouts(fixedNetwork);
    expect(fixedLayouts.some(layout => layout.pools.some(pool => pool.channels.length === 2))).toBe(true);
    expect(fixedLayouts.every(layout => layout.pools.every(pool =>
      pool.channels.length < 3 && pool.definitionId === "mix_pool_1"))).toBe(true);
    const auto: BlueprintPlannerRequest = { ...fixed, plan: { ...fixed.plan,
      recipes: fixed.plan.recipes.map(recipe => ({ ...recipe, poolSelection: "auto" })) } };
    const grouped = createProductionNetwork(registry, auto, coPool(auto, 3));
    expect(grouped.nodes).toHaveLength(1);
    const [pool] = grouped.nodes;
    expect(pool!.entity.definitionId).toBe("mix_pool_2");
    expect(pool!.inputs).toEqual(expect.arrayContaining(solidMaterials.map(itemId => expect.objectContaining({ itemId, perMinute: 30 }))));
    expect(pool!.outputs).toEqual(expect.arrayContaining(auto.plan.targets.map(target => expect.objectContaining(target))));
    expect(pool!.reactorChannels).toHaveLength(3);
  });

  it("同一配方超过单通道能力时，保留一个独立池和一个部分共池", () => {
    const normal = request("normal");
    const [duplicated, other] = normal.plan.recipes;
    const scale = (flows: readonly BlueprintPlannerFlow[]) => flows.map(flow => ({ ...flow, perMinute: 2 * flow.perMinute }));
    const input: BlueprintPlannerRequest = { ...normal, plan: { ...normal.plan,
      targets: normal.plan.targets.map(target => target.itemId === duplicated!.outputs[0]!.itemId ?
        { ...target, perMinute: 60 } : target),
      externalSupplies: normal.plan.externalSupplies.map(flow => {
        const increment = duplicated!.inputs.find(needed => needed.itemId === flow.itemId)?.perMinute ?? 0;
        return { ...flow, perMinute: flow.perMinute + increment };
      }),
      recipes: [{ ...duplicated!, cyclesPerMinute: 60, deviceCount: 2, inputs: scale(duplicated!.inputs),
        outputs: scale(duplicated!.outputs) }, other!] } };
    const network = createProductionNetwork(registry, input);
    const domain = createReactorProductionDomain(registry, network);
    const expected = [
      ["eda-device-0", "eda-device-2"],
      ["eda-device-2", "eda-device-0"],
      ["eda-device-1", "eda-device-2"],
      ["eda-device-2", "eda-device-1"],
    ];
    const readPartition = (start: bigint, end: bigint, currentDomain: typeof domain) => {
      const orders: string[][] = [];
      for (let index = start; index < end; index++) {
        const layout = reactorProductionLayoutAt(registry, network, currentDomain, index);
        if (layout) orders.push(layout.pools[0]!.channels.map(channel => channel.sourceNodeId));
      }
      return orders;
    };
    const middle = BigInt(domain.count) / 2n;
    const before = readPartition(1n, middle, domain);
    const checkpoint = JSON.parse(JSON.stringify({ nextIndex: middle.toString(), domain })) as {
      nextIndex: string;
      domain: typeof domain;
    };
    const after = readPartition(BigInt(checkpoint.nextIndex), BigInt(checkpoint.domain.count), checkpoint.domain);
    expect([...before, ...after].sort()).toEqual(expected.sort());
    expect([...before, ...after]).toEqual(readPartition(1n, BigInt(domain.count), domain));
    expect(reactorProductionLayoutAt(registry, network, domain, 0n)).toBeNull();
    for (const layout of layouts(network)) {
      const grouped = createProductionNetwork(registry, input, layout);
      expect(grouped.nodes).toHaveLength(2);
      const pooled = grouped.nodes.find(node => node.reactorChannels);
      expect(pooled?.reactorChannels?.map(channel => channel.cyclesPerMinute)).toEqual([30, 30]);
      expect(new Set(pooled?.reactorChannels?.map(channel => channel.recipeId)).size).toBe(2);
    }
  });

  it("高级空场保留共池分支，预摆两台时保留两个已绑定实例", async () => {
    const input = request("normal");
    const advanced: BlueprintPlannerRequest = { ...input, manualLayout: { enabled: true, mode: "recipe", orientation: "fixed",
      boundary: { rotation: null, assignments: [], position: null }, facilities: [], placements: [],
      preparation: { sourceKey: "", nodes: [], connections: [], facilityTemplates: [], placementIssues: [] } } };
    const empty: BlueprintPlannerRequest = { ...advanced, manualLayout: { ...advanced.manualLayout!,
      preparation: await prepareManualLayout(registry, advanced) } };
    const emptyNetwork = createManualProductionNetwork(registry, empty);
    expect(createReactorProductionDomain(registry, emptyNetwork).preferred?.pools[0]?.channels).toHaveLength(2);
    const placements = empty.manualLayout!.preparation.nodes.filter(node => node.definitionId === "mix_pool_1")
      .map((referenceNode, index) => ({ referenceNode, position: { x: 6 * index, y: 3 }, rotation: 0 as const }));
    expect(placements).toHaveLength(2);
    const placed = { ...empty, manualLayout: { ...empty.manualLayout!, placements } };
    const prepared = { ...placed, manualLayout: { ...placed.manualLayout, preparation: await prepareManualLayout(registry, placed) } };
    const network = createManualProductionNetwork(registry, prepared);
    const domain = createReactorProductionDomain(registry, network);
    // AI-CORRECTION 2026-12-04：约束从逐源保护变成候选实体一对一匹配，检查可行结果。
    // Original code:
    // expect(domain.count).toBe("1");
    // expect(domain.protectedIds).toEqual(placements.map(placement => placement.referenceNode.id));
    expect(reactorProductionLayoutAt(registry, network, domain, 0n)).toBeNull();
    expect(validProductionIndices(network)).toEqual([]);
  });

  it("设备模式可在同一台预摆池装入两道，保留位姿及原分池分支", async () => {
    const input = await preplacedDualLiquid("device", [0]);
    expect(input.manualLayout.preparation.placementIssues).toEqual([]);
    const network = createManualProductionNetwork(registry, input);
    const domain = createReactorProductionDomain(registry, network);
    expect(reactorProductionLayoutAt(registry, network, domain, 0n)).toBeNull();
    const choices = validProductionIndices(network);
    expect(choices.map(({ layout }) => layout.pools[0]!.channels.map(channel => channel.recipeId)).sort()).toEqual([
      input.plan.recipes.map(recipe => recipe.recipeId),
      input.plan.recipes.map(recipe => recipe.recipeId).reverse(),
    ].sort());
    for (const { index } of choices) {
      const candidate = createManualProductionNetwork(registry, input);
      selectManualReactorProduction(registry, candidate, index.toString());
      const transform = { rotation: 0, translation: { x: 0, y: 0 } } as const;
      candidate.manualTransform = transform;
      bindManualPositions(registry, candidate);
      expect(candidate.nodes).toHaveLength(1);
      const pool = candidate.nodes[0]!;
      expect(pool.entity).toMatchObject({ position: { x: 4, y: 0 }, rotation: 180 });
      expect(pool.reactorChannels).toHaveLength(2);
      expect(() => assertManualEntities(registry, input, [pool.entity], transform)).not.toThrow();
    }
  });

  it("配方模式可匹配非首通道，移动该成品则正式位姿核验拒绝", async () => {
    const input = await preplacedDualLiquid("recipe", [1]);
    const candidate = createManualProductionNetwork(registry, input);
    const binding = input.manualLayout.placements[0]!.referenceNode;
    const choice = validProductionIndices(candidate).find(({ layout }) => layout.pools[0]?.channels[1]?.recipeId === binding.recipeId);
    expect(choice).toBeDefined();
    selectManualReactorProduction(registry, candidate, choice!.index.toString());
    const transform = { rotation: 0, translation: { x: 0, y: 0 } } as const;
    candidate.manualTransform = transform;
    bindManualPositions(registry, candidate);
    const pool = candidate.nodes[0]!;
    expect(pool.entity.config.channelRecipes).toMatchObject({ ch2: binding.recipeId });
    expect(() => assertManualEntities(registry, input, [pool.entity], transform)).not.toThrow();
    const shifted = { ...pool.entity, position: { x: 5, y: 0 } };
    expect(() => assertManualEntities(registry, input, [shifted], transform)).toThrow();
  });

  it("重叠的预摆配方职责允许让出唯一可满足第二个位置的共池", async () => {
    const base = await preplacedDualLiquid("recipe", [0, 1]);
    const [a, b] = base.plan.recipes;
    const double = (flows: readonly BlueprintPlannerFlow[]) => flows.map(flow => ({ ...flow, perMinute: flow.perMinute * 2 }));
    const request: BlueprintPlannerRequest = { ...base, plan: { ...base.plan,
      targets: [...double(base.plan.targets.slice(0, 1)), ...base.plan.targets.slice(1)],
      externalSupplies: base.plan.externalSupplies.map(flow => ({ ...flow, perMinute: flow.perMinute
        + (a!.inputs.find(input => input.itemId === flow.itemId)?.perMinute ?? 0) })),
      recipes: [{ ...a!, cyclesPerMinute: 60, deviceCount: 2, inputs: double(a!.inputs), outputs: double(a!.outputs) }, b!],
    } };
    const input = { ...request, manualLayout: { ...base.manualLayout, preparation: await prepareManualLayout(registry, request) } };
    const [aPlacement, bPlacement] = input.manualLayout.placements;
    const network = createManualProductionNetwork(registry, input);
    const choice = validProductionIndices(network).find(({ layout }) => layout.pools.some(pool =>
      pool.channels[0]?.sourceNodeId === aPlacement!.referenceNode.id && pool.channels[1]?.recipeId === b!.recipeId));
    expect(choice).toBeDefined();
    selectManualReactorProduction(registry, network, choice!.index.toString());
    const grouped = network.nodes.find(node => node.reactorChannels?.length === 2)!;
    const independent = network.nodes.find(node => !node.reactorChannels)!;
    expect(grouped.entity.id).toBe(aPlacement!.referenceNode.id);
    expect(independent.recipe?.id).toBe(a!.recipeId);
    const transform = { rotation: 0, translation: { x: 0, y: 0 } } as const;
    network.manualTransform = transform;
    bindManualPositions(registry, network);
    expect(independent.entity.position).toEqual(aPlacement!.position);
    expect(grouped.entity.position).toEqual(bPlacement!.position);
    expect(() => assertManualEntities(registry, input, network.nodes.map(node => node.entity), transform)).not.toThrow();
  });

  it("设备模式的两台预摆保持独立，物理拓扑冻结也保持原有职责", async () => {
    for (const [mode, indices] of [["device", [0, 1]], ["topology", [0]]] as const) {
      const input = await preplacedDualLiquid(mode, indices);
      const candidate = createManualProductionNetwork(registry, input);
      expect(validProductionIndices(candidate)).toEqual([]);
      const transform = { rotation: 0, translation: { x: 0, y: 0 } } as const;
      candidate.manualTransform = transform;
      bindManualPositions(registry, candidate);
      const bound = candidate.nodes.filter(node => node.manualPlacement);
      expect(bound).toHaveLength(indices.length);
      expect(bound.map(node => node.entity.position.x).sort((a, b) => a - b))
        .toEqual(indices.map((_index, order) => 4 + order * 6));
      expect(candidate.nodes).toHaveLength(2);
    }
  });

  it("续算重建相同通道、负荷、净流，并拒绝篡改通道负荷", () => {
    const input = request("xiranite_full");
    const grouped = createManualProductionNetwork(registry, input);
    selectManualReactorProduction(registry, grouped, "1");
    grouped.baseSide = 2;
    const seed = structuredClone(capturePlannerSeed(input, grouped, [], [], 16, 16));
    const restored = restorePlannerSeed(registry, input, seed);
    const [pool] = grouped.nodes;
    expect(restored.network.nodes[0]).toMatchObject({ reactorChannels: pool!.reactorChannels, inputs: pool!.inputs, outputs: pool!.outputs });
    const altered = { ...seed, network: { ...seed.network, nodes: seed.network.nodes.map(node => ({
      ...node, reactorChannels: node.reactorChannels?.map((channel, index) =>
        index === 0 ? { ...channel, cyclesPerMinute: channel.cyclesPerMinute - 1 } : channel),
    })) } };
    expect(() => restorePlannerSeed(registry, input, altered)).toThrow();
  });
});

it("保留多通道配置但剥离全部生产分组时拒绝恢复", () => {
  const input = request("normal");
  const grouped = createManualProductionNetwork(registry, input);
  selectManualReactorProduction(registry, grouped, "1");
  grouped.baseSide = 2;
  const seed = capturePlannerSeed(input, grouped, [], [], 12, 7);
  const stripped = { ...seed, network: { ...seed.network, reactorProductionIndex: undefined,
    reactorProductionLayout: undefined, nodes: seed.network.nodes.map(node => ({ ...node, reactorChannels: undefined })) } };
  expect(stripped.network.nodes[0]?.entity.config.channelRecipes).toEqual({
    ch1: input.plan.recipes[0]!.recipeId, ch2: input.plan.recipes[1]!.recipeId,
  });
  expect(() => restorePlannerSeed(registry, input, stripped)).toThrow("续搜蓝图的反应池多通道配置缺少完整生产分组");
});

// R4–R6 计量实验用例和移除审计在 .temp/eda/optimize/req016/acceptance/r4-r6-metering-tests.removed.txt。
