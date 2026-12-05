import { describe, expect, it } from "vitest";
import { createRegistryContract } from "@/registry";
import { normalizeBlueprintDocument } from "@/shared/blueprints/blueprint-document-codec";
import { MAX_BLUEPRINT_ENTITIES } from "@/shared/blueprints/blueprint-input-limits";
import { convertGameBlueprint, isGameBlueprint } from "@/shared/game-blueprint";
import { rotateGridEdge } from "@/shared/geometry/port";
import akeSitePreview from "../fixtures/blueprints/ake-site-preview.json";
import akeSiteTestReactor from "../fixtures/blueprints/ake-site-test-reactor.json";

const registry = createRegistryContract();

function blueprint(nodes: unknown[], width = 20, depth = 20) {
  return { name: "游戏蓝图", bp_size: { x_len: width, z_len: depth }, nodes };
}

function device(
  node_id: number,
  template_id: string,
  coms: unknown[],
  options: { x?: number; z?: number; yaw?: number; product_icon?: string } = {},
) {
  return {
    node_id, template_id, coms, product_icon: options.product_icon,
    transform: {
      interactive_param: {
        position: { x: options.x ?? 2.5, z: options.z ?? 2.5 },
        rotation: { y: options.yaw },
      },
    },
  };
}

function line(
  node_id: number,
  template_id: "grid_belt_01" | "log_pipe_01",
  points: readonly object[],
  enter = 90,
  exit = 90,
) {
  return { node_id, template_id, transform: { points, direction_in: { y: enter }, direction_out: { y: exit } } };
}

describe("游戏蓝图正向转换", () => {
  it("AKE蓝图站格式与裸正文使用同一转换规则，并遵守显式基地", () => {
    const baseId = "wuling_old_dam_construction_site";
    expect(isGameBlueprint(akeSitePreview)).toBe(true);

    const wrapped = convertGameBlueprint(akeSitePreview, registry, { baseId });
    const bare = convertGameBlueprint(akeSitePreview.blueprint, registry, { baseId });

    expect(wrapped.baseId).toBe(baseId);
    expect(wrapped.name).toBe(bare.name);
    expect(wrapped.initialGridPoint).toEqual(bare.initialGridPoint);
    expect(wrapped.entities).toEqual(bare.entities);
    expect(wrapped.entityOrder).toEqual(bare.entityOrder);
    expect(wrapped.slotLinks).toEqual(bare.slotLinks);
  });

  it("接受仅含就绪状态与蓝图正文的 AKE蓝图站包装", () => {
    const input = { status: "preview_ready", blueprint: akeSitePreview.blueprint };
    expect(isGameBlueprint(input)).toBe(true);
    expect(convertGameBlueprint(input, registry).entityOrder).toEqual(["game-node:1"]);
  });

  it("裸正文带额外版本元数据时仍可导入", () => {
    const input = { ...akeSitePreview.blueprint, schemaVersion: 1, version: "fixture" };
    expect(isGameBlueprint(input)).toBe(true);
    expect(convertGameBlueprint(input, registry).entityOrder).toEqual(["game-node:1"]);
  });

  it("AKE蓝图站包装与正文都可带额外版本元数据", () => {
    const input = {
      status: "preview_ready",
      schemaVersion: 2,
      version: "preview",
      blueprint: { ...akeSitePreview.blueprint, schemaVersion: 1, version: "fixture" },
    };
    expect(isGameBlueprint(input)).toBe(true);
    expect(convertGameBlueprint(input, registry).entityOrder).toEqual(["game-node:1"]);
  });

  it.each([
    { name: "未就绪响应", input: { ...akeSitePreview, status: "pending" } },
    { name: "失败终态响应", input: { ...akeSitePreview, status: "failed" } },
    { name: "空正文", input: { ...akeSitePreview, blueprint: null } },
    { name: "非游戏正文", input: { ...akeSitePreview, blueprint: { name: "其他蓝图", entities: {} } } },
    { name: "无状态且带附加字段的普通容器", input: { blueprint: akeSitePreview.blueprint, name: "容器" } },
    { name: "紧凑包装中的非游戏正文", input: { blueprint: { name: "其他蓝图", entities: {} } } },
    { name: "显式声明其他格式的包装", input: { ...akeSitePreview, format: "other/1" } },
  ])("拒绝 $name", ({ input }) => {
    expect(isGameBlueprint(input)).toBe(false);
    expect(() => convertGameBlueprint(input, registry)).toThrow();
  });

  it("完整交换文件和裸正文产生等价的原生布局，并遵守显式基地", () => {
    const body = blueprint([
      device(1, "unloader_1", [{ selector: { selected_item_id: "item_copper_ore" } }], {
        x: 1.5, z: 2.5, yaw: 90,
      }),
    ]);
    const wrapped = { format: "akeblueprint/1", blue_print_data: body, share_code: "ignored" };
    expect(isGameBlueprint(wrapped)).toBe(true);
    expect(isGameBlueprint(body)).toBe(true);
    expect(isGameBlueprint({ blue_print_data: body })).toBe(false);
    const bare = convertGameBlueprint(body, registry);
    const alternate = convertGameBlueprint(wrapped, registry, { baseId: "wuling_old_dam_construction_site" });
    expect(bare.baseId).toBe("draft_box");
    expect(alternate.baseId).toBe("wuling_old_dam_construction_site");
    expect(normalizeBlueprintDocument(JSON.parse(JSON.stringify(alternate)))).toEqual(alternate);
    expect(alternate.entities).toEqual(bare.entities);
    expect(alternate.slotLinks).toEqual(bare.slotLinks);
    expect(bare.entities["game-node:1"]).toMatchObject({ position: { x: 1, y: 16 }, rotation: 90 });
    expect(bare.slotLinks).toEqual([expect.objectContaining({
      source: { entityId: "game-node:1", storageSlotGroupId: "unloader_buffer", slotId: "slot_1" },
      target: { entityId: "warehouse", storageSlotGroupId: "warehouse", slotId: "item_copper_ore" },
    })]);
  });

  it("将折线逐格还原并保留同点转角、首尾流向及带管重叠", () => {
    const { entities, entityOrder } = convertGameBlueprint(blueprint([
      line(1, "grid_belt_01", [{ x: 1, z: 1 }, { x: 3, z: 1 }, { x: 3, z: 2 }], 90, 0),
      line(2, "log_pipe_01", [{ x: 3, z: 1 }, { x: 3, z: 1 }], 0, 90),
      line(3, "grid_belt_01", [{ x: 8, z: 1 }], 270, 270),
    ]), registry);
    expect(entityOrder.map((id) => entities[id]!.position)).toEqual([
      { x: 1, y: 18 }, { x: 2, y: 18 }, { x: 3, y: 18 }, { x: 3, y: 17 },
      { x: 3, y: 18 }, { x: 8, y: 18 },
    ]);
    expect(entityOrder.map((id) => {
      const { definitionId, rotation } = entities[id]!;
      const definition = registry.queries.findEntityDefinition(definitionId)!;
      return definition.portGroups.map((group) => rotateGridEdge(group.ports[0]!.edge, rotation));
    })).toEqual([
      ["WEST", "EAST"], ["WEST", "EAST"], ["WEST", "NORTH"], ["SOUTH", "NORTH"],
      ["SOUTH", "EAST"], ["EAST", "WEST"],
    ]);
    expect(registry.queries.isBelt(entities["game-node:1:2"]!.definitionId)).toBe(true);
    expect(registry.queries.isPipe(entities["game-node:2:0"]!.definitionId)).toBe(true);
  });

  it("将供电桩的游戏模板别名转换为本地定义，保留坐标及朝向", () => {
    const { entities } = convertGameBlueprint(blueprint([
      device(1, "power_diffuser_2", [], { x: 8, z: 7, yaw: 270 }),
    ]), registry);

    expect(entities["game-node:1"]).toMatchObject({
      definitionId: "power_diffuser_1",
      position: { x: 7, y: 12 },
      rotation: 270,
    });
  });

  it("按组导入反应池的固体出口选料，并分别导入两个液体出口", () => {
    const { entities, slotLinks } = convertGameBlueprint(blueprint([
      device(1, "mix_pool_1", [
        { com_type: 6, com_pos: 64, selector: {} },
        { com_pos: 63, selector: { selected_item_id: "item_liquid_sewage" } },
        { formula_man: { cur_mode: "liquid" } },
        { com_pos: 62, selector: { selected_item_id: "item_liquid_water" } },
        { com_pos: 61, selector: { selected_item_id: "item_plant_moss_3" } },
      ]),
      device(2, "mix_pool_1", [
        { com_type: 6, com_pos: 61, selector: {} },
        { com_type: 6, com_pos: 62, selector: {} },
      ], { x: 7.5 }),
      device(3, "mix_pool_1", [{ selector: {} }], { x: 12.5 }),
      device(4, "mix_pool_1", [{ com_pos: 999, selector: {} }], { x: 17.5 }),
    ]), registry);

    expect(entities["game-node:1"]).toMatchObject({
      definitionId: "mix_pool_1",
      config: {
        recipeChannelAutomaticModeEnabled: true,
        "portGroups[0].ports[0].acceptRule": { base: { kind: "item", itemId: "item_plant_moss_3" }, exclude: [] },
        "portGroups[0].ports[1].acceptRule": { base: { kind: "item", itemId: "item_plant_moss_3" }, exclude: [] },
        "portGroups[2].ports[0].acceptRule": { base: { kind: "item", itemId: "item_liquid_water" }, exclude: [] },
        "portGroups[3].ports[0].acceptRule": { base: { kind: "item", itemId: "item_liquid_sewage" }, exclude: [] },
      },
    });
    for (const id of ["game-node:2", "game-node:3", "game-node:4"]) {
      expect(entities[id]!.config).toEqual({ recipeChannelAutomaticModeEnabled: true });
    }
    expect(slotLinks).toEqual([]);
  });

  it("读取仅含 blueprint 的 TestReactor 预览，两种反应池都只在右上液体出口选清水", () => {
    expect(isGameBlueprint(akeSiteTestReactor)).toBe(true);
    const { entities, slotLinks } = convertGameBlueprint(akeSiteTestReactor, registry);
    const waterRule = { base: { kind: "item", itemId: "item_liquid_water" }, exclude: [] };

    for (const [id, definitionId, x, right] of [
      ["game-node:1", "mix_pool_2", 10, 15],
      ["game-node:2", "mix_pool_1", 4, 8],
    ] as const) {
      const entity = entities[id]!;
      expect(entity).toMatchObject({ definitionId, position: { x, y: 0 }, rotation: 0 });
      const definition = registry.queries.findEntityDefinition(definitionId)!;
      const inputGroup = definition.portGroups.find((group) => group.id === "fluid_input")!;
      expect(inputGroup.ports).toEqual(expect.arrayContaining([
        expect.objectContaining({ localCellX: 0, localCellY: 1, edge: "WEST" }),
      ]));
      const upperIndex = definition.portGroups.findIndex((group) => group.id === "fluid_output_b");
      const lowerIndex = definition.portGroups.findIndex((group) => group.id === "fluid_output_a");
      for (const [index, expectedY] of [[upperIndex, 1], [lowerIndex, 3]] as const) {
        const port = definition.portGroups[index]!.ports[0]!;
        expect({ x: x + port.localCellX, y: port.localCellY, edge: port.edge })
          .toEqual({ x: right, y: expectedY, edge: "EAST" });
      }
      expect(Object.fromEntries(Object.entries(entity.config).filter(([key]) => key.startsWith("portGroups["))))
        .toEqual({ [`portGroups[${upperIndex}].ports[0].acceptRule`]: waterRule });
    }
    expect(entities["game-node:3"]).toMatchObject({
      definitionId: "liquid_storager_1", position: { x: 0, y: 0 }, rotation: 0,
    });
    for (const [id, x] of [
      ["game-node:5:0", 3], ["game-node:4:0", 9], ["game-node:6:0", 16], ["game-node:6:1", 17],
    ] as const) {
      const pipe = entities[id]!;
      expect(pipe.position).toEqual({ x, y: 1 });
      expect(registry.queries.isPipe(pipe.definitionId)).toBe(true);
      const definition = registry.queries.findEntityDefinition(pipe.definitionId)!;
      expect(definition.portGroups.map((group) => rotateGridEdge(group.ports[0]!.edge, pipe.rotation)))
        .toEqual(["WEST", "EAST"]);
    }
    expect(entities["game-node:1"]!.config.blockageAutoClearanceEnabled).toBe(true);
    expect(slotLinks).toEqual([]);
  });

  it("扩容反应池的四个固体口共用一个选料，液体口独立并保留显式关闭自动清理", () => {
    const { entities } = convertGameBlueprint(blueprint([
      device(1, "mix_pool_2", [
        { com_pos: 61, selector: { selected_item_id: "item_plant_moss_3" } },
        { com_pos: 62, selector: { selected_item_id: "item_liquid_sewage" } },
        { com_pos: 63, selector: { selected_item_id: "item_liquid_water" } },
        { fluid_reaction: { auto_clear_cache_when_all_block: false } },
        { formula_man: { cur_mode: "liquid" } },
      ], { x: 3 }),
    ]), registry);
    const config = entities["game-node:1"]!.config;

    for (const portIndex of [0, 1, 2, 3]) {
      expect(config[`portGroups[0].ports[${portIndex}].acceptRule`])
        .toEqual({ base: { kind: "item", itemId: "item_plant_moss_3" }, exclude: [] });
    }
    expect(config).toMatchObject({
      "portGroups[2].ports[0].acceptRule": { base: { kind: "item", itemId: "item_liquid_sewage" }, exclude: [] },
      "portGroups[3].ports[0].acceptRule": { base: { kind: "item", itemId: "item_liquid_water" }, exclude: [] },
      blockageAutoClearanceEnabled: false,
    });
  });

  it("忽略扩容反应池未知位置的非空选料并保留有效选料", () => {
    const { entities } = convertGameBlueprint(blueprint([
      device(1, "mix_pool_2", [
        { com_type: 6, com_pos: 64, selector: { selected_item_id: "item_xiranite_poly" } },
        { com_type: 6, com_pos: 65, selector: { selected_item_id: "item_xiranite_poly" } },
        { com_type: 6, com_pos: 66, selector: { selected_item_id: "item_xiranite_poly" } },
        { com_pos: 63, selector: { selected_item_id: "item_liquid_water" } },
      ], { x: 3 }),
    ]), registry);
    expect(entities["game-node:1"]!.config).toEqual({
      recipeChannelAutomaticModeEnabled: true,
      "portGroups[3].ports[0].acceptRule": { base: { kind: "item", itemId: "item_liquid_water" }, exclude: [] },
    });
  });

  it("同一反应池出口保留首个有效选料，坏组件不占用出口", () => {
    const { entities } = convertGameBlueprint(blueprint([
      device(1, "mix_pool_1", [
        null,
        { com_pos: 62, selector: { selected_item_id: "unknown_game_item" } },
        { com_pos: 62, selector: { selected_item_id: "item_plant_moss_3" } },
        { com_pos: 62, selector: { selected_item_id: "item_liquid_water" } },
        { com_pos: 62, selector: { selected_item_id: "item_liquid_sewage" } },
        { com_pos: 63, selector: { selected_item_id: "item_liquid_sewage" } },
      ]),
    ]), registry);
    expect(entities["game-node:1"]!.config).toEqual({
      recipeChannelAutomaticModeEnabled: true,
      "portGroups[2].ports[0].acceptRule": { base: { kind: "item", itemId: "item_liquid_water" }, exclude: [] },
      "portGroups[3].ports[0].acceptRule": { base: { kind: "item", itemId: "item_liquid_sewage" }, exclude: [] },
    });
  });

  it("准入口原样写入每分钟限额，关闭限速仍保留选料", () => {
    const { entities } = convertGameBlueprint(blueprint([
      device(1, "log_pipe_conditioner", [{
        fluid_valve: { selected_item_id: "item_gas_xiranite", speed_limit_enable: true, speed_limit: 18 },
      }]),
      device(2, "log_pipe_conditioner", [{
        fluid_valve: { selected_item_id: "item_gas_xiranite", speed_limit: 6 },
      }]),
      device(3, "log_conditioner", [{ box_valve: { selected_item_id: "item_copper_hui" } }]),
      device(4, "log_pipe_conditioner", [{
        fluid_valve: { selected_item_id: "item_gas_xiranite", speed_limit_enable: true, speed_limit: -1 },
      }]),
      device(5, "log_pipe_conditioner", [{
        fluid_valve: { selected_item_id: "unknown_game_item", speed_limit_enable: true, speed_limit: 18 },
      }]),
    ]), registry);
    expect(entities["game-node:1"]!.config["portGroups[0].ports[0].admissionRule"])
      .toEqual({ itemId: "item_gas_xiranite", limit: null, perMinuteLimit: 18 });
    expect(entities["game-node:2"]!.config).toEqual({
      "portGroups[0].ports[0].admissionRule": { itemId: "item_gas_xiranite", limit: null, perMinuteLimit: null },
      "portGroups[0].ports[0].acceptRule": { base: { kind: "item", itemId: "item_gas_xiranite" }, exclude: [] },
    });
    expect(entities["game-node:3"]!.definitionId).toBe("log_admission");
    expect(entities["game-node:4"]!.config).toEqual({
      "portGroups[0].ports[0].admissionRule": { itemId: "item_gas_xiranite", limit: null, perMinuteLimit: null },
      "portGroups[0].ports[0].acceptRule": { base: { kind: "item", itemId: "item_gas_xiranite" }, exclude: [] },
    });
    expect(entities["game-node:5"]!.config).toEqual({
      "portGroups[0].ports[0].admissionRule": { itemId: null, limit: null, perMinuteLimit: 18 },
    });
  });

  it("保留工艺变体、唯一匹配的显式产物及投影通道顺序", () => {
    const { entities } = convertGameBlueprint(blueprint([
      device(1, "transmuter_2", [{ formula_man: { cur_mode: "gastrans" } }]),
      device(2, "transmuter_2", [{ formula_man: { cur_mode: "solidtrans" } }]),
      device(3, "furnance_1", [{ formula_man: { cur_mode: "liquid" } }], {
        product_icon: "item_copper_nugget",
      }),
      device(4, "component_mc_1", [{ formula_man: { cur_mode: "normal" } }], {
        product_icon: "item_copper_hui_cmpt",
      }),
      device(5, "component_mc_1", [{ formula_man: { cur_mode: "normal" } }]),
      device(6, "magic_spawner_2", [{ formation_stake: { selected_formation_ids: ["magic_hui", "magic_ming"] } }]),
      device(7, "magic_spawner_2", [{ formation_stake: {} }]),
    ]), registry);
    expect(entities["game-node:1"]).toMatchObject({ definitionId: "transmuter_2_gastrans" });
    expect(entities["game-node:2"]).toMatchObject({ definitionId: "transmuter_2_solidtrans" });
    expect(entities["game-node:3"]).toMatchObject({
      definitionId: "furnance_1_liquid",
      config: { channelRecipes: { default: "r_chrono_liquid_furnace_refined_copper_from_copper_ore_basic" } },
    });
    expect(entities["game-node:4"]).toMatchObject({
      definitionId: "cmpt_mc_1",
      config: { channelRecipes: { default: "component_copper_hui_cmpt_1" } },
    });
    expect(entities["game-node:5"]!.config).toEqual({});
    expect(entities["game-node:6"]!.config).toEqual({
      channelRecipes: { east: "r_bipolar_magic_spawner_hui", south: "r_bipolar_magic_spawner_ming" },
    });
    expect(entities["game-node:7"]!.config).toEqual({});
  });

  it("为缺少 coms 的各个协议储存箱独立开启仓库上传", () => {
    const body = blueprint([2.5, 6.5].map((x, index) => ({
      node_id: index + 1,
      template_id: "storager_1",
      transform: { interactive_param: { position: { x, z: 2.5 } } },
    })));
    const { entities } = convertGameBlueprint(body, registry);
    const firstConfig = entities["game-node:1"]!.config;
    const secondConfig = entities["game-node:2"]!.config;
    const expectedRecipes = { warehouse_submit: "r_warehouse_submit" };

    expect(firstConfig.channelRecipes).toMatchObject(expectedRecipes);
    expect(secondConfig.channelRecipes).toMatchObject(expectedRecipes);
    expect(firstConfig).not.toBe(secondConfig);
    expect(firstConfig.channelRecipes).not.toBe(secondConfig.channelRecipes);
  });

  it("互指暗管生成一条出口指向入口的本地链接，未配对端保留设备", () => {
    const { entityOrder, slotLinks } = convertGameBlueprint(blueprint([
      device(1, "udpipe_loader_1", [{ fluid_ud_pipe: { peer_blueprint_node_id: 2 } }]),
      device(2, "udpipe_unloader_1", [{ fluid_ud_pipe: { peer_blueprint_node_id: 1 } }]),
      device(3, "udpipe_loader_1", [{ fluid_ud_pipe: {} }]),
      device(4, "udpipe_loader_1", [{ fluid_ud_pipe: { peer_blueprint_node_id: 2 } }]),
      device(5, "udpipe_unloader_1", [{ fluid_ud_pipe: { peer_blueprint_node_id: 99 } }]),
    ]), registry);
    expect(entityOrder).toEqual(["game-node:1", "game-node:2", "game-node:3", "game-node:4", "game-node:5"]);
    expect(slotLinks).toEqual([expect.objectContaining({
      source: { entityId: "game-node:2", storageSlotGroupId: "transport_input", slotId: "slot_1" },
      target: { entityId: "game-node:1", storageSlotGroupId: "loader_buffer", slotId: "slot_1" },
    })]);
    const unpaired = convertGameBlueprint(blueprint([
      device(1, "udpipe_loader_1", [{ fluid_ud_pipe: { peer_blueprint_node_id: 2 } }]),
    ]), registry);
    expect(unpaired.entityOrder).toEqual(["game-node:1"]);
    expect(unpaired.slotLinks).toEqual([]);
  });

  it("允许恰好满额的线路，并在分配前拒绝超额的线路与坐标", () => {
    const full = line(1, "grid_belt_01", [{}, { x: MAX_BLUEPRINT_ENTITIES - 1 }]);
    const tooLong = line(1, "grid_belt_01", [{}, { x: MAX_BLUEPRINT_ENTITIES }]);
    expect(convertGameBlueprint(blueprint([full], MAX_BLUEPRINT_ENTITIES, 1), registry).entityOrder)
      .toHaveLength(MAX_BLUEPRINT_ENTITIES);
    const reversedExit = line(1, "grid_belt_01", [{}, { x: MAX_BLUEPRINT_ENTITIES - 1 }], 90, 270);
    const single = line(2, "grid_belt_01", [{ x: 1 }]);
    expect(convertGameBlueprint(blueprint([reversedExit, single], MAX_BLUEPRINT_ENTITIES, 1), registry).entityOrder)
      .toEqual(["game-node:2:0"]);
    expect(() => convertGameBlueprint(blueprint([tooLong], MAX_BLUEPRINT_ENTITIES + 1, 1), registry))
      .toThrow(/node 1.*20000 entities/);
    expect(() => convertGameBlueprint(blueprint([
      device(2, "log_conditioner", []), full,
    ], MAX_BLUEPRINT_ENTITIES, 20), registry)).toThrow(/node 1.*20000 entities/);
    expect(() => convertGameBlueprint(blueprint([
      line(1, "grid_belt_01", [{}, { x: 100_001 }]),
    ], 100_002, 1), registry)).toThrow(/node 1.*coordinate exceeds 100000/);
  });

  it("混合蓝图跳过坏节点和无法匹配的配方，仅有效节点占用 ID", () => {
    const { entityOrder, entities, slotLinks } = convertGameBlueprint(blueprint([
      device(1, "unknown_game_device", []),
      device(1, "component_mc_1", [{ formula_man: { cur_mode: "normal" } }], { product_icon: "item_copper_ore" }),
      device(1, "storager_1", []),
      line(2, "grid_belt_01", [{ x: 1, z: 2 }, { x: 2, z: 3 }]),
      { ...device(3, "log_conditioner", []), node_id: "3" },
      line(4, "grid_belt_01", [{ x: 3, z: 2 }, { x: 4, z: 2 }]),
      device(5, "unknown_game_device", []),
      { ...device(6, "log_conditioner", []), coms: { unexpected: true } },
      device(7, "furnance_1", [{ formula_man: { cur_mode: "normal" } }], { product_icon: "item_iron_nugget" }),
    ]), registry);
    expect(entityOrder).toEqual(["game-node:1", "game-node:4:0", "game-node:4:1", "game-node:6", "game-node:7"]);
    expect(entities["game-node:1"]).toMatchObject({ definitionId: "cmpt_mc_1" });
    expect(entities["game-node:6"]).toMatchObject({ definitionId: "log_admission", config: {} });
    expect(entities["game-node:1"]!.config.channelRecipes).toBeUndefined();
    expect(entities["game-node:7"]).toMatchObject({ definitionId: "furnance_1" });
    expect(entities["game-node:7"]!.config.channelRecipes).toBeUndefined();
    expect(slotLinks).toEqual([]);
  });

  it("允许合法空蓝图，拒绝全部节点无效、全局输入损坏或基地无效", () => {
    expect(convertGameBlueprint(blueprint([]), registry).entityOrder).toEqual([]);
    expect(() => convertGameBlueprint(blueprint([device(1, "unknown_game_device", [])]), registry)).toThrow();
    expect(() => convertGameBlueprint({ ...blueprint([]), nodes: null }, registry)).toThrow();
    expect(() => convertGameBlueprint(blueprint([]), registry, { baseId: "missing_base" }))
      .toThrow(/baseId: missing_base/);
  });

  it("支持 gasliquid 工艺变体与 box_valve 启动限次阀映射", () => {
    const { entities } = convertGameBlueprint(blueprint([
      device(1, "filling_powder_mc_1", [{ formula_man: { cur_mode: "gasliquid" } }], { x: 6, z: 6 }),
      device(2, "log_conditioner", [{
        box_valve: {
          selected_item_id: "item_plant_grass_2",
          valve_enable: true,
          valve_passed: 325,
          speed_limit_enable: true,
          speed_limit: 6,
        },
      }]),
    ], 20, 20), registry);

    expect(entities["game-node:1"]?.definitionId).toBe("filling_pd_mc_1_liquid");
    expect(entities["game-node:2"]?.config["portGroups[0].ports[0].admissionRule"]).toEqual({
      itemId: "item_plant_grass_2",
      limit: 325,
      perMinuteLimit: 6,
    });
  });
});
