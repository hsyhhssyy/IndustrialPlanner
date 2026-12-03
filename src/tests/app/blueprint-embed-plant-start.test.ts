import { describe, expect, it } from "vitest";
import { analyzeEmbedSupply, createEmbedWorldDocument, getEmbedSupplyKey, prepareEmbedSupply } from "@/app/embed";
import { createBlueprintDocument } from "@/domain/document/blueprint-document";
import { createWorkspaceState } from "@/domain/document/workspace-state";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import { createSimulationHost } from "@/simulation/simulation-host";
import { createEditorTestHost } from "@/tests/helpers/app-test-workspace";
import type { WorldEntity } from "@/domain/document/world-document";
import type { RecipeDefinition } from "@/domain/registry/types/recipe-definition";
import { createRegistryContract, snapshotRegistry } from "@/registry";
import { loadBlueprintFromFile } from "@/tests/simulation/blueprint-test-helpers";

const registry = createRegistryContract();
const yazhen = "item_plant_grass_2";
const yazhenSeed = "item_plant_grass_seed_2";
const jincao = "item_plant_grass_1";
const water = "item_liquid_water";
const stockType = "storageSlotGroups[0].slots[0].initialItemType";
const stockCount = "storageSlotGroups[0].slots[0].initialCount";
const burnerRecipe = "r_furnace_carbon_mtl_from_grass_2_basic";
const publicFixture = "public/blueprints/v1.5-copper-block-bud-needle-line.json";

function entity(
  id: string, definitionId: string, x: number, y: number,
  rotation: WorldEntity["rotation"] = 0, config: WorldEntity["config"] = {},
): WorldEntity {
  return { id, definitionId, position: { x, y }, rotation, config, tags: [] };
}

function belt(x: number, y: number, rotation: WorldEntity["rotation"], shape = "straight"): WorldEntity {
  return entity(`belt:${x}:${y}`, `belt_${shape}_1x1`, x, y, rotation);
}

/** 两台真实机器间为双向流转，东侧支线用于观测回路的生产用途。 */
function wetLoop(branch: "burn" | "filter" | "loose-filter" | "none", crop = yazhen) {
  const pieces = [
    entity("collector", "seedcol_1", 2, 3),
    entity("planter", "planter_1_liquid", 2, 10),
    belt(4, 8, 90), belt(4, 9, 90),
    entity("splitter", "log_splitter", 4, 15),
    belt(3, 15, 180), belt(2, 15, 180), belt(1, 15, 180),
    belt(0, 15, 0, "turn_cw"),
    ...Array.from({ length: 12 }, (_, index) => belt(0, 14 - index, 270)),
    belt(0, 2, 90, "turn_cw"),
    belt(1, 2, 0), belt(2, 2, 0), belt(3, 2, 0), belt(4, 2, 180, "turn_cw"),
    entity("water", "udpipe_unloader_1", -3, 11, 0, { [stockType]: water, [stockCount]: 50 }),
    entity("water-pipe-0", "pipe_straight_1x1", 0, 12),
    entity("water-pipe-1", "pipe_straight_1x1", 1, 12),
  ];
  if (branch === "burn") pieces.push(belt(5, 15, 0), belt(6, 15, 0), entity("furnace", "furnance_1", 7, 14, 270));
  if (branch === "filter" || branch === "loose-filter") {
    pieces.push(entity("filter", "log_admission", branch === "filter" ? 5 : 9, 15, 270, {
      "portGroups[0].ports[0].acceptRule": { base: { kind: "item", itemId: crop }, exclude: [] },
      "portGroups[0].ports[0].admissionRule": { itemId: crop, limit: null, perMinuteLimit: null },
    }));
  }
  return pieces;
}

function documentOf(entities: WorldEntity[], useRegistry = registry) {
  return createEmbedWorldDocument(createBlueprintDocument({
    name: "无作物库存的带液闭环",
    baseId: "wuling_heart_repair_station",
    initialGridPoint: { x: 0, y: 0 },
    entities: Object.fromEntries(entities.map(value => [value.id, value])),
    entityOrder: entities.map(value => value.id),
    slotLinks: [],
  }), useRegistry);
}

function changedBurner(change: (recipe: RecipeDefinition) => RecipeDefinition) {
  const snapshot = snapshotRegistry(registry);
  return createRegistryContract({
    ...snapshot,
    recipeDefinitions: snapshot.recipeDefinitions.map(recipe => recipe.id === burnerRecipe ? change(recipe) : recipe),
  });
}

function startupItems(entities: WorldEntity[], useRegistry = registry) {
  return (analyzeEmbedSupply(documentOf(entities, useRegistry), useRegistry).plantStarts ?? []).map(start => start.itemId);
}

describe("只读演示为缺启动料的植物闭环代选", () => {
  it("从可发布原生样本的真实下游过滤反推芽针，名称与显示文案不参与判定", () => {
    const blueprint = loadBlueprintFromFile(publicFixture);
    const initial = createEmbedWorldDocument({ ...blueprint, name: "没有任何植物名称" }, registry);
    const analysis = analyzeEmbedSupply(initial, registry);
    expect(analysis.plantStarts).toEqual([expect.objectContaining({ itemId: yazhen, entityIds: ["seedcol_1:1"] })]);
    const prep = prepareEmbedSupply(initial, registry, analysis);
    const source = prep.controller.getSimulationInput(initial).entities["seedcol_1:1"];
    expect(source?.config).toMatchObject({ [stockType]: yazhen, [stockCount]: 50 });
    expect(source?.config).not.toHaveProperty("channelRecipes");
    expect(initial.entities["seedcol_1:1"]?.config[stockCount] ?? 0).toBe(0);
  });

  it("去除真实反应池的溶液过滤且保留布局，结果未确定时不代选", () => {
    const blueprint = loadBlueprintFromFile(publicFixture);
    const mixer = blueprint.entities["mix_pool_1:1"]!;
    const config = { ...mixer.config, "portGroups[3].ports[0].acceptRule": undefined };
    const document = createEmbedWorldDocument({
      ...blueprint, entities: { ...blueprint.entities, [mixer.id]: { ...mixer, config } },
    }, registry);
    expect(analyzeEmbedSupply(document, registry).plantStarts ?? []).toEqual([]);
  });

  it("真实 Dense 从公开样本的预热补料产种，同作物重选不补", async () => {
    const document = createEmbedWorldDocument(loadBlueprintFromFile(publicFixture), registry);
    const analysis = analyzeEmbedSupply(document, registry);
    const prepared = prepareEmbedSupply(document, registry, analysis);
    const workspace: WorkspaceContract = {
      state: createWorkspaceState(), registry, editor: null, app: null, render: null,
      simulation: null, audio: null, sync: null, blueprintPlanner: null,
    };
    const editor = createEditorTestHost(workspace, { persistence: "memory", initialDocument: document });
    await editor.internalDocuments.ready();
    const simulation = createSimulationHost(workspace, {
      engineKind: "factorio-dense", workerMode: "runtime", initialFactorioDenseTickRate: 2,
      prepareSimulationDocument: prepared.controller.getSimulationInput,
    });
    workspace.simulation = simulation;
    const target = analysis.plants.find(value => value.entityId === "seedcol_1:1")!;
    const stocks = () => simulation.queries.getDeviceRuntimeStatus(target.entityId)?.slotItems ?? [];
    const countCrop = () => stocks().filter(slot => slot.itemType === yazhen).reduce((sum, slot) => sum + slot.count, 0);
    try {
      await simulation.actions.start();
      simulation.actions.pause();
      expect(countCrop()).toBe(50);
      await expect(simulation.internalActions.syncToTick(8)).resolves.toMatchObject({ status: "ready" });
      expect(stocks().some(slot => slot.itemType === yazhenSeed && slot.count > 0)
        || simulation.queries.getDeviceRuntimeStatus(target.entityId)?.channelRecipes.default?.recipeId
          === "r_seedcol_grass_seed_2_from_grass_2_basic").toBe(true);
      const remaining = countCrop();
      expect(remaining).toBeLessThan(50);
      await prepared.controller.applyPlant(simulation, target, yazhen);
      expect(countCrop()).toBe(remaining);
      expect(editor.document.getSnapshot().entities[target.entityId]?.config[stockCount] ?? 0).toBe(0);
    } finally {
      simulation.dispose();
      editor.dispose();
    }
  });

  it("环内锁定一种即可启动，冲突过滤与单向支路分别处理", () => {
    const locked = (loop: WorldEntity[]) => loop.map(value => value.id === "collector" ? {
      ...value, config: { channelRecipes: { default: "r_seedcol_grass_seed_2_from_grass_2_basic" } },
    } : value);
    expect(startupItems(locked(wetLoop("none")))).toEqual([yazhen]);
    expect(startupItems(locked(wetLoop("filter", jincao)))).toEqual([]);
    expect(startupItems([
      ...locked(wetLoop("none").filter(value => value.id !== "belt:4:9")),
      entity("seed-split", "log_splitter", 4, 9),
      belt(5, 9, 0), belt(6, 9, 0), entity("one-way-planter", "planter_1_liquid", 7, 8, 270),
    ])).toEqual([yazhen]);
  });

  it("只烧同数量同耗时的碳块时可以稳定代选，实体枚举顺序无影响", () => {
    const loop = wetLoop("burn");
    const result = startupItems(loop);
    expect(result).toHaveLength(1);
    expect([jincao, yazhen]).toContain(result[0]);
    expect(startupItems(loop.toReversed())).toEqual(result);
  });

  it.each(["duration", "output", "ingredient", "byproduct"] as const)(
    "候选可运行但下游生产效果不等价时不代选：%s",
    (change) => {
      const revised = changedBurner(recipe => {
        switch (change) {
          case "duration": return { ...recipe, durationSeconds: recipe.durationSeconds + 2 };
          case "output": return { ...recipe, outputs: [{ itemId: "item_carbon_mtl", amount: 3 }] };
          case "ingredient": return { ...recipe, inputs: [...recipe.inputs, { itemId: "item_copper_ore", amount: 1 }] };
          case "byproduct": return { ...recipe, outputs: [...recipe.outputs, { itemId: "item_iron_ore", amount: 1 }] };
        }
      });
      expect(startupItems(wetLoop("burn"), revised)).toEqual([]);
    },
  );

  it("不同中间溶液经同一后级收敛时可代选，终产不同或有未决配方时不代选", () => {
    const snapshot = snapshotRegistry(registry);
    const base = snapshot.recipeDefinitions.find(recipe => recipe.id === burnerRecipe)!;
    const solutions = ["item_liquid_plant_grass_1", "item_liquid_plant_grass_2"];
    const machineId = "furnance_1_liquid";
    function solutionRegistry(differs = false, extraAlternative = false) {
      const stage = (id: string, input: string, output: string) => ({
        ...base, id, machineId, inputs: [{ itemId: input, amount: 1 }], outputs: [{ itemId: output, amount: 1 }],
      });
      return createRegistryContract({
        ...snapshot,
        recipeDefinitions: [
          ...snapshot.recipeDefinitions.filter(recipe => recipe.machineId !== machineId),
          stage("test_jincao_solution", jincao, solutions[0]!),
          stage("test_yazhen_solution", yazhen, solutions[1]!),
          stage("test_jincao_end", solutions[0]!, "item_carbon_mtl"),
          stage("test_yazhen_end", solutions[1]!, differs ? "item_iron_ore" : "item_carbon_mtl"),
          ...(extraAlternative ? [stage("test_unresolved_yazhen_end", solutions[1]!, "item_iron_ore")] : []),
        ],
      });
    }
    const firstStage = wetLoop("burn").map(value => value.id === "furnace" ? { ...value, definitionId: machineId } : value);
    const chain = [
      ...firstStage,
      entity("solution-pipe", "pipe_straight_1x1", 8, 13, 270),
      entity("second-stage", machineId, 7, 10, 270),
    ];
    expect(startupItems(chain, solutionRegistry())).toHaveLength(1);
    expect(startupItems(chain, solutionRegistry(true))).toEqual([]);
    expect(startupItems(chain, solutionRegistry(false, true))).toEqual([]);
    expect(startupItems(firstStage, solutionRegistry())).toEqual([]);
  });

  it("过滤阀必须从已接入的回路获得证据，输出悬空可以筛选，孤立或反向不行", () => {
    expect(startupItems(wetLoop("filter"))).toEqual([yazhen]);
    expect(startupItems(wetLoop("filter", jincao))).toEqual([jincao]);
    expect(startupItems(wetLoop("loose-filter"))).toEqual([]);
    const reversed = wetLoop("filter").map(value => value.id === "filter" ? { ...value, rotation: 90 as const } : value);
    expect(startupItems(reversed)).toEqual([]);
  });

  it("零吞吐及相互矛盾的准入口规则不证明植物", () => {
    const configuredFilter = (rule: unknown) => wetLoop("filter").map(value => value.id === "filter" ? {
      ...value, config: { ...value.config, "portGroups[0].ports[0].admissionRule": rule },
    } : value);
    expect(startupItems(configuredFilter({ itemId: yazhen, limit: 0, perMinuteLimit: null }))).toEqual([]);
    expect(startupItems(configuredFilter({ itemId: jincao, limit: null, perMinuteLimit: null }))).toEqual([]);
  });

  it("未锁设备唯一可归因的配方可确定作物，加入非等价的第二候选则待选", () => {
    const snapshot = snapshotRegistry(registry);
    const otherRecipeId = "r_furnace_carbon_mtl_from_grass_1_basic";
    const singleCrop = createRegistryContract({
      ...snapshot, recipeDefinitions: snapshot.recipeDefinitions.filter(recipe => recipe.id !== otherRecipeId),
    });
    expect(startupItems(wetLoop("burn"), singleCrop)).toEqual([yazhen]);
    const withSecond = changedBurner(recipe => ({ ...recipe, durationSeconds: recipe.durationSeconds + 1 }));
    expect(startupItems(wetLoop("burn"), withSecond)).toEqual([]);
  });

  it("合流的其他入口、图外进料与十字桥另一通道不能把过滤证据归给闭环", () => {
    const base = wetLoop("filter");
    const filter = base.find(value => value.id === "filter")!;
    const loop = [...base.filter(value => value.id !== "filter"), belt(0, 17, 0)];
    const unnamedInput = entity("external-entry", "log_admission", 5, 14);
    const merge = entity("merge", "log_converger", 5, 15, 270);
    const downstreamFilter = { ...filter, position: { x: 6, y: 15 } };
    expect(startupItems([...loop, merge, downstreamFilter])).toEqual([yazhen]);
    expect(startupItems([...loop, unnamedInput, merge, downstreamFilter])).toEqual([]);
    expect(startupItems([...loop, belt(5, 14, 90), merge, downstreamFilter])).toEqual([]);
    const bridge = entity("bridge", "log_connector", 7, 15);
    const bridgeLoop = [...loop, belt(5, 15, 0), belt(6, 15, 0), bridge];
    const crosswiseFilter = { ...filter, position: { x: 7, y: 16 }, rotation: 0 as const };
    expect(startupItems([...bridgeLoop, crosswiseFilter])).toEqual([]);
    expect(startupItems([...bridgeLoop, { ...filter, position: { x: 8, y: 15 } }])).toEqual([yazhen]);
  });

  it.each(["collector", "planter", "belt:4:8", "belt:0:9"])("同环已有物料便保留自启：%s", id => {
    const itemId = id === "planter" || id === "belt:4:8" ? yazhenSeed : yazhen;
    const loop = wetLoop("filter").map(value => value.id === id
      ? { ...value, config: { ...value.config, [stockType]: itemId, [stockCount]: 1 } } : value);
    expect(startupItems(loop)).toEqual([]);
  });

  it("断开的回路不补料，另一套独立回路各自判定并只补一次", () => {
    const loop = wetLoop("filter");
    expect(startupItems(loop.filter(value => value.id !== "belt:4:8"))).toEqual([]);
    const shifted = wetLoop("filter", jincao).map(value => ({
      ...value, id: `other:${value.id}`, position: { x: value.position.x + 20, y: value.position.y },
    }));
    const initial = documentOf([...loop, ...shifted]);
    const analysis = analyzeEmbedSupply(initial, registry);
    const startupMap = new Map((analysis.plantStarts ?? []).map(value => [value.entityIds[0], value.itemId]));
    expect(startupMap).toEqual(new Map([["collector", yazhen], ["other:collector", jincao]]));
    const target = analysis.plants.find(value => value.entityId === "collector")!;
    const manual = prepareEmbedSupply(initial, registry, analysis, new Map([[getEmbedSupplyKey(target), jincao]]));
    const runtime = manual.controller.getSimulationInput(initial);
    expect(runtime.entities.collector?.config).toMatchObject({ [stockType]: jincao, [stockCount]: 50 });
    expect(runtime.entities["other:collector"]?.config).toMatchObject({ [stockType]: jincao, [stockCount]: 50 });
    expect(runtime.entities.planter?.config[stockCount]).toBeUndefined();
    expect(manual.controller.getSimulationInput(initial).entities).toEqual(runtime.entities);
  });

  it("两台采种机共用同一带液种植机时只补一台，有手工选择时保持优先", () => {
    const base = wetLoop("filter");
    const filter = base.find(value => value.id === "filter")!;
    const loop = [
      ...base.filter(value => value.id !== "filter"),
      { ...filter, position: { x: 4, y: 16 }, rotation: 0 as const },
      entity("second-collector", "seedcol_1", 8, 3),
      belt(10, 8, 270, "turn_cw"), belt(9, 8, 180), belt(8, 8, 180), belt(7, 8, 180),
      belt(6, 8, 90, "turn_ccw"), belt(6, 9, 90),
      ...Array.from({ length: 10 }, (_, index) => belt(5 + index, 15, 0)),
      belt(15, 15, 270, "turn_ccw"),
      ...Array.from({ length: 12 }, (_, index) => belt(15, 14 - index, 270)),
      belt(15, 2, 180, "turn_ccw"),
      ...Array.from({ length: 4 }, (_, index) => belt(14 - index, 2, 180)),
      belt(10, 2, 90, "turn_ccw"),
    ];
    const initial = documentOf(loop);
    const analysis = analyzeEmbedSupply(initial, registry);
    expect(analysis.plantStarts).toEqual([expect.objectContaining({
      itemId: yazhen, entityIds: expect.arrayContaining(["collector", "second-collector"]),
    })]);
    const countFilled = (overrides?: ReadonlyMap<string, string | null>) => {
      const runtime = prepareEmbedSupply(initial, registry, analysis, overrides).controller.getSimulationInput(initial);
      return Object.values(runtime.entities).filter(value => value.definitionId === "seedcol_1" && value.config[stockCount] === 50);
    };
    expect(countFilled()).toHaveLength(1);
    const target = analysis.plants.find(value => value.entityId === "second-collector")!;
    expect(countFilled(new Map([[getEmbedSupplyKey(target), yazhen]]))).toEqual([
      expect.objectContaining({ id: "second-collector" }),
    ]);
  });
});
