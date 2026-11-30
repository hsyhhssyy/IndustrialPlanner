import { describe, expect, it } from "vitest";
import { createEmbedWorldDocument, prepareEmbedSupply } from "@/app/embed";
import { analyzeEmbedSupply } from "@/app/embed/supply-analysis";
import { createBlueprintDocument } from "@/domain/document/blueprint-document";
import type { SlotLinkDefinition, WorldEntity } from "@/domain/document/world-document";
import { createRegistryContract } from "@/registry";
import { createDarkPipeSlotLink } from "@/shared/dark-pipe-link";

const registry = createRegistryContract();
const water = "item_liquid_water";
const gas = "item_gas_xiranite";
const waterRecipe = "r_chrono_liquid_furnace_refined_copper_from_copper_ore_basic";
const gasRecipe = "liquid_transmuter_2_solid_xiranite_powder_1";

function entity(
  id: string, definitionId: string, x: number, y: number,
  rotation: WorldEntity["rotation"] = 0, config: WorldEntity["config"] = {},
): WorldEntity {
  return { id, definitionId, position: { x, y }, rotation, config, tags: [] };
}

function locked(recipeId: string) {
  return { channelRecipes: { default: recipeId } };
}

function valveItem(itemId: string) {
  return {
    "portGroups[0].ports[0].acceptRule": { base: { kind: "item", itemId }, exclude: [] },
    "portGroups[0].ports[0].admissionRule": { itemId, limit: null, perMinuteLimit: null },
  };
}

function world(entities: WorldEntity[], slotLinks: SlotLinkDefinition[] = []) {
  const blueprint = createBlueprintDocument({
    name: "只读供料场景",
    baseId: "wuling_old_dam_construction_site",
    initialGridPoint: { x: 0, y: 0 },
    entities: Object.fromEntries(entities.map(item => [item.id, item])),
    entityOrder: entities.map(item => item.id),
    slotLinks,
  });
  return createEmbedWorldDocument(blueprint, registry);
}

function analyze(entities: WorldEntity[], slotLinks: SlotLinkDefinition[] = []) {
  return analyzeEmbedSupply(world(entities, slotLinks), registry);
}

describe("只读蓝图真实连线的供料分析", () => {
  it("识别九口合成布局，南侧四口忽略选料仍可从锁定输入推断清水", () => {
    const west = Array.from({ length: 5 }, (_, index) => {
      const y = 5 + index * 6;
      return [
        entity(`west-${index}`, "pipe_admission", 0, y, 270, valveItem(gas)),
        entity(`gas-${index}`, "transmuter_2_solidtrans", 1, y - 1, 0, locked(gasRecipe)),
      ];
    }).flat();
    const south = Array.from({ length: 4 }, (_, index) => {
      const x = 30 + index * 5;
      return [
        entity(`south-${index}`, "pipe_admission", x, 64, 180),
        entity(`water-${index}`, "furnance_1_liquid", x - 1, 61, 270, locked(waterRecipe)),
      ];
    }).flat();
    const { fluid } = analyze([...west, ...south]);
    expect(fluid).toHaveLength(9);
    for (let index = 0; index < 5; index += 1) {
      expect(fluid.find(target => target.entityId === `west-${index}`)).toMatchObject({
        status: "automatic", automaticItemId: gas, edge: "WEST",
      });
    }
    for (let index = 0; index < 4; index += 1) {
      expect(fluid.find(target => target.entityId === `south-${index}`)).toMatchObject({
        status: "automatic", automaticItemId: water, edge: "SOUTH",
      });
    }
  });

  it("分流的两支都需要清水，接通真实上游后不再补这个阀门", () => {
    const flow = [
      entity("valve", "pipe_admission", 3, 10, 270),
      entity("split", "pipe_splitter", 4, 10, 270),
      entity("north-pipe", "pipe_straight_1x1", 4, 9, 270),
      entity("south-pipe", "pipe_straight_1x1", 4, 11, 90),
      entity("north-refiner", "furnance_1_liquid", 3, 6, 270, locked(waterRecipe)),
      entity("south-refiner", "furnance_1_liquid", 3, 12, 90, locked(waterRecipe)),
    ];
    expect(analyze(flow).fluid).toEqual([expect.objectContaining({ entityId: "valve", automaticItemId: water })]);
    expect(analyze([...flow, entity("actual-source", "liquid_storager_1", 0, 9)]).fluid).toEqual([]);
  });

  it("缺对端暗管可作外部接入，显式配对时沿真实链接且不另外供料", () => {
    const flow = [
      entity("outlet", "udpipe_unloader_1", 1, 5),
      entity("exit-pipe", "pipe_straight_1x1", 4, 6),
      entity("cleaner", "liquid_cleaner_1", 5, 5),
      entity("inlet", "udpipe_loader_1", 20, 10),
      entity("inlet-pipe", "pipe_straight_1x1", 19, 11),
      entity("storage", "liquid_storager_1", 16, 10),
      entity("unused-valve", "pipe_admission", 12, 10),
    ];
    const { fluid } = analyze(flow);
    expect(fluid).toHaveLength(1);
    expect(fluid[0]).toMatchObject({ entityId: "outlet", status: "ambiguous", edge: "EAST" });
    expect([...fluid[0]!.itemIds].sort()).toEqual([
      "item_gas_copper_bright_turbid",
      "item_liquid_sewage",
      "item_liquid_xiranite_lowpoly",
      "item_liquid_xiranite_poly",
    ].sort());
    const link = createDarkPipeSlotLink({ inletEntityId: "inlet", outletEntityId: "outlet" });
    expect(analyze(flow, [link]).fluid).toEqual([]);
  });

  it("清水汇流后无法确定由哪一口供给，两口都保持待选", () => {
    const { fluid } = analyze([
      entity("left", "pipe_admission", 3, 10, 270),
      entity("right", "pipe_admission", 5, 10, 90),
      entity("merge", "pipe_converger", 4, 10),
      entity("refiner", "furnance_1_liquid", 3, 11, 90, locked(waterRecipe)),
    ]);
    expect(fluid).toHaveLength(2);
    for (const id of ["left", "right"]) {
      expect(fluid.find(target => target.entityId === id)).toMatchObject({
        status: "ambiguous", itemIds: [water],
      });
    }
  });

  it("两个物理端口争用同一需求及库存组，任一端的既有供给都可满足需求", () => {
    const left = entity("upper", "pipe_admission", 3, 5, 270);
    const right = entity("lower", "pipe_admission", 3, 7, 270);
    const consumer = entity("transmuter", "transmuter_2_solidtrans", 4, 4, 0, locked(gasRecipe));
    const { fluid } = analyze([left, right, consumer]);
    expect(fluid).toHaveLength(2);
    expect(fluid).toEqual(expect.arrayContaining(["upper", "lower"].map(entityId =>
      expect.objectContaining({ entityId, status: "ambiguous", itemIds: [gas] }))));
    const initialGas = {
      "storageSlotGroups[0].slots[0].initialItemType": gas,
      "storageSlotGroups[0].slots[0].initialCount": 2,
    };
    expect(analyze([left, right, { ...consumer, config: { ...consumer.config, ...initialGas } }]).fluid).toEqual([]);
    const source = entity("linked-origin", "udpipe_unloader_1", 0, 4, 0, initialGas);
    expect(analyze([source, left, right, consumer]).fluid).toEqual([]);
  });

  it("真实锁定需清水而入口只准废水时保持待选，不提供错误物料候选", () => {
    const { fluid } = analyze([
      entity("valve", "pipe_admission", 3, 1, 270, valveItem("item_liquid_sewage")),
      entity("refiner", "furnance_1_liquid", 4, 0, 0, locked(waterRecipe)),
    ]);
    expect(fluid).toEqual([expect.objectContaining({
      entityId: "valve", status: "ambiguous", automaticItemId: null, itemIds: [],
    })]);
  });

  it.each(["same-fluid", "different-fluids"] as const)(
    "多口暗管共享运输槽，仅生成一个逻辑来源和链接：%s",
    (kind) => {
      const document = world([
        entity("multi", "udpipe_unloader_2", 1, 5),
        entity("upper", "pipe_straight_1x1", 4, 6),
        entity("upper-sink", "furnance_1_liquid", 5, 5, 0, locked(waterRecipe)),
        ...[4, 5, 6, 7].map(x => entity(`lower-${x}`, "pipe_straight_1x1", x, 8)),
        kind === "same-fluid"
          ? entity("lower-sink", "furnance_1_liquid", 8, 7, 0, locked(waterRecipe))
          : entity("lower-sink", "liquid_cleaner_1", 8, 7, 0, locked("r_chrono_wastewater_treatment_void_wastewater_basic")),
      ]);
      const analysis = analyzeEmbedSupply(document, registry);
      expect(analysis.fluid).toEqual([expect.objectContaining({
        entityId: "multi", portId: "transport_input/slot_1",
        ...(kind === "same-fluid" ? { status: "automatic", automaticItemId: water }
          : { status: "ambiguous", automaticItemId: null, itemIds: expect.arrayContaining([water, "item_liquid_sewage"]) }),
      })]);
      expect(analysis.fluid[0]?.itemIds).toHaveLength(kind === "same-fluid" ? 1 : 2);
      const { controller } = prepareEmbedSupply(document, registry, analysis);
      const runtime = controller.getSimulationInput(document);
      const sources = Object.values(runtime.entities).filter(value => !Object.hasOwn(document.entities, value.id));
      const inlets = sources.filter(value => value.definitionId === "udpipe_loader_2");
      expect(inlets).toHaveLength(1);
      expect(sources.filter(value => value.definitionId === "cheat_infinite_liquid")).toHaveLength(2);
      expect(runtime.slotLinks).toEqual([expect.objectContaining({
        source: expect.objectContaining({ entityId: "multi", storageSlotGroupId: "transport_input" }),
        target: expect.objectContaining({ entityId: inlets[0]?.id, storageSlotGroupId: "loader_buffer" }),
      })]);
    },
  );
});
