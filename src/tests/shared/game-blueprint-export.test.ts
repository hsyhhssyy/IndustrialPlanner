import { describe, expect, it } from "vitest";
import { createBlueprintDocument, type BlueprintDocument } from "@/domain/document/blueprint-document";
import type { SlotLinkDefinition, WorldEntity } from "@/domain/document/world-document";
import { createRegistryContract } from "@/registry";
import { createDarkPipeSlotLink } from "@/shared/dark-pipe-link";
import { convertGameBlueprint } from "@/shared/game-blueprint";
import {
  analyzeGameBlueprintCompatibility,
  exportGameBlueprint,
  type GameBlueprintDeviceTransform,
  type GameBlueprintLogisticsTransform,
} from "@/shared/game-blueprint-export";
import { rotateGridEdge } from "@/shared/geometry/port";
import { exportGameBlueprint as exportGameBlueprintFromRoot } from "../../../game-blueprint";

const registry = createRegistryContract();

function makeBlueprint(options: {
  name?: string;
  description?: string;
  baseId?: string;
  entities: readonly WorldEntity[];
  slotLinks?: readonly SlotLinkDefinition[];
  regions?: BlueprintDocument["regions"];
}): BlueprintDocument {
  const entities: Record<string, WorldEntity> = {};
  const entityOrder: string[] = [];
  for (const entity of options.entities) {
    entities[entity.id] = entity;
    entityOrder.push(entity.id);
  }
  return createBlueprintDocument({
    name: options.name ?? "导出测试蓝图",
    description: options.description ?? "",
    baseId: options.baseId ?? "draft_box",
    initialGridPoint: { x: 0, y: 0 },
    entities,
    entityOrder,
    slotLinks: [...(options.slotLinks ?? [])],
    regions: options.regions ?? [],
  });
}

function makeEntity(
  id: string,
  definitionId: string,
  x: number,
  y: number,
  rotation: 0 | 90 | 180 | 270 = 0,
  config: Record<string, unknown> = {},
  tags: string[] = [],
): WorldEntity {
  return { id, definitionId, position: { x, y }, rotation, config, tags };
}

function normalizeEntitiesForRoundTrip(doc: BlueprintDocument) {
  return doc.entityOrder
    .map((id) => doc.entities[id]!)
    .map((entity) => ({
      definitionId: entity.definitionId,
      x: entity.position.x,
      y: entity.position.y,
      rotation: entity.rotation,
    }))
    .sort((a, b) => a.x - b.x || a.y - b.y || a.definitionId.localeCompare(b.definitionId));
}

function collectLogisticsCellSignatures(doc: BlueprintDocument, kind: "belt" | "pipe"): string[] {
  const prefix = kind === "belt" ? "belt_" : "pipe_";
  return doc.entityOrder
    .map((id) => doc.entities[id]!)
    .filter((entity) => entity.definitionId.startsWith(prefix))
    .map((entity) => {
      const def = registry.queries.findEntityDefinition(entity.definitionId)!;
      const input = rotateGridEdge(
        def.portGroups.find((g) => g.direction === "input")!.ports[0]!.edge,
        entity.rotation,
      );
      const output = rotateGridEdge(
        def.portGroups.find((g) => g.direction === "output")!.ports[0]!.edge,
        entity.rotation,
      );
      return `${entity.position.x},${entity.position.y}:${input}->${output}`;
    })
    .sort();
}

describe("game-blueprint-export", () => {
  it("导出新建原生蓝图为标准 akeblueprint/1 交换文件，无告警且往返一致", () => {
    const storager = makeEntity("e_storager", "storager_1", 0, 0, 0, {
      channelRecipes: { warehouse_submit: "r_warehouse_submit" },
    });
    const unloader = makeEntity("e_unloader", "unloader_1", 4, 0, 90, {});
    const grinder = makeEntity("e_grinder", "grinder_1", 8, 0, 180, {});
    const unloaderLink = registry.queries.buildWarehouseSlotLinkForEntity({
      entityId: unloader.id,
      storageSlotGroupId: "unloader_buffer",
      slotId: "slot_1",
      itemId: "item_plant_moss_3",
    });

    const doc = makeBlueprint({
      name: "标准产线导出",
      entities: [storager, unloader, grinder],
      slotLinks: [{ ...unloaderLink, id: "wl:1" }],
    });
    const snapshot = structuredClone(doc);

    const result = exportGameBlueprint(doc, registry);
    expect(result.issues).toEqual([]);
    expect(result.blueprint).not.toBeNull();
    expect(result.blueprint!.format).toBe("akeblueprint/1");
    expect(result.blueprint!.blueprint_name).toBe("标准产线导出");
    expect(result.blueprint!.blue_print_data.name).toBe("标准产线导出");
    expect(result.blueprint!.share_code).toBe("");
    expect(result.blueprint!.blue_print_data.nodes).toHaveLength(3);

    // 输入对象未被修改
    expect(doc).toEqual(snapshot);

    // 重复导出与根目录入口结果完全稳定一致
    const second = exportGameBlueprint(doc, registry);
    const fromRoot = exportGameBlueprintFromRoot(doc);
    expect(second).toEqual(result);
    expect(fromRoot).toEqual(result);

    // 回导核对实体与选料链接
    const roundTripped = convertGameBlueprint(result.blueprint, registry);
    expect(normalizeEntitiesForRoundTrip(roundTripped)).toEqual(normalizeEntitiesForRoundTrip(doc));
    expect(roundTripped.slotLinks).toHaveLength(1);
    expect(roundTripped.slotLinks[0]!.target.slotId).toBe("item_plant_moss_3");
  });

  it("支持历史 schema 版本迁移并导出，不修改原始输入", () => {
    const legacyInput = {
      schemaVersion: 2,
      blueprintId: "legacy-bp-1",
      version: "1.0.0",
      name: "历史版本蓝图",
      description: "",
      baseId: "draft_box",
      initialGridPoint: { x: 0, y: 0 },
      entities: {
        e1: {
          id: "e1",
          definitionId: "item_port_storager_1",
          position: { x: 2, y: 3 },
          rotation: 0,
          config: { channelRecipes: { warehouse_submit: "r_warehouse_submit" } },
          tags: [],
        },
      },
      entityOrder: ["e1"],
      slotLinks: [],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    const snapshot = structuredClone(legacyInput);

    const result = exportGameBlueprint(legacyInput, registry);
    expect(legacyInput).toEqual(snapshot);
    expect(result.issues).toEqual([]);
    expect(result.blueprint).not.toBeNull();
    expect(result.blueprint!.blue_print_data.nodes).toHaveLength(1);
    expect(result.blueprint!.blue_print_data.nodes[0]!.template_id).toBe("storager_1");
    // schema 5->6 迁移会为 storager_1 补偿 180°
    const tf = result.blueprint!.blue_print_data.nodes[0]!.transform as GameBlueprintDeviceTransform;
    expect(tf.direction).toEqual({ y: 180 });
  });

  it("协议储存箱双箱对比：仅关闭无线提交的箱体标黄，保留两台箱体，开启后告警消失", () => {
    const enabledBox = makeEntity("box_on", "storager_1", 0, 0, 0, {
      channelRecipes: { warehouse_submit: "r_warehouse_submit" },
    });
    const disabledBox = makeEntity("box_off", "storager_1", 4, 0, 0, {});

    const doc = makeBlueprint({ entities: [enabledBox, disabledBox] });
    const issuesOnly = analyzeGameBlueprintCompatibility(doc, registry);
    const result = exportGameBlueprint(doc, registry);

    expect(result.issues).toEqual(issuesOnly);
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]).toMatchObject({
      code: "STORAGER_WIRELESS_SUBMIT_DISABLED",
      severity: "warning",
      entityId: "box_off",
      message: "无法导出已关闭的无线提交。用规划器重新导入后，此箱会恢复无线提交。",
      position: { x: 4, y: 0 },
    });
    expect(result.blueprint).not.toBeNull();
    expect(result.blueprint!.blue_print_data.nodes).toHaveLength(2);

    // 重新开启无线提交后告警消失
    const reEnabledDoc = makeBlueprint({
      entities: [
        enabledBox,
        makeEntity("box_off", "storager_1", 4, 0, 0, {
          channelRecipes: { warehouse_submit: "r_warehouse_submit" },
        }),
      ],
    });
    expect(analyzeGameBlueprintCompatibility(reEnabledDoc, registry)).toEqual([]);
  });

  it("非对称设备四向旋转、负坐标、标高 y: 3 与锚点计算 100% 精确往返", () => {
    const entities = [
      makeEntity("f0", "filling_pd_mc_1_liquid", -10, -8, 0),
      makeEntity("f90", "filling_pd_mc_1_liquid", -2, -8, 90),
      makeEntity("f180", "filling_pd_mc_1_liquid", 4, -8, 180),
      makeEntity("f270", "filling_pd_mc_1_liquid", 12, -8, 270),
      makeEntity("pa", "pipe_admission", -10, 2, 270, {
        "portGroups[0].ports[0].admissionRule": {
          itemId: "item_liquid_water",
          limit: null,
          perMinuteLimit: 30,
        },
        "portGroups[0].ports[0].acceptRule": {
          base: { kind: "item", itemId: "item_liquid_water" },
          exclude: [],
        },
      }),
      makeEntity("la", "log_admission", -8, 2, 90, {
        "portGroups[0].ports[0].admissionRule": {
          itemId: "item_plant_moss_3",
          limit: 100,
          perMinuteLimit: 12,
        },
        "portGroups[0].ports[0].acceptRule": {
          base: { kind: "item", itemId: "item_plant_moss_3" },
          exclude: [],
        },
      }),
    ];

    const doc = makeBlueprint({ entities });
    const result = exportGameBlueprint(doc, registry);
    expect(result.issues).toEqual([]);
    expect(result.blueprint).not.toBeNull();

    const nodes = result.blueprint!.blue_print_data.nodes;
    const pipeValveNode = nodes.find((n) => n.template_id === "log_pipe_conditioner")!;
    const pipeTf = pipeValveNode.transform as GameBlueprintDeviceTransform;
    expect(pipeTf.position.y).toBe(3);
    expect(pipeTf.interactive_param.position.y).toBe(3);
    expect(pipeValveNode.product_icon).toBe("item_liquid_water");
    expect(pipeValveNode.coms).toEqual([
      {
        com_type: 42,
        com_pos: 141,
        fluid_valve: {
          selected_item_id: "item_liquid_water",
          speed_limit_enable: true,
          speed_limit: 30,
        },
      },
    ]);

    const beltValveNode = nodes.find((n) => n.template_id === "log_conditioner")!;
    const beltTf = beltValveNode.transform as GameBlueprintDeviceTransform;
    expect(beltTf.position.y).toBeUndefined();
    expect(beltValveNode.coms).toEqual([
      {
        com_type: 41,
        com_pos: 131,
        box_valve: {
          selected_item_id: "item_plant_moss_3",
          valve_enable: true,
          valve_passed: 100,
          speed_limit_enable: true,
          speed_limit: 12,
        },
      },
    ]);

    const fillingNodes = nodes.filter((n) => n.template_id === "filling_powder_mc_1");
    expect(fillingNodes).toHaveLength(4);
    for (const node of fillingNodes) {
      expect(node.coms).toEqual([
        { com_type: 9, com_pos: 18, formula_man: { cur_mode: "gasliquid" } },
      ]);
      const tf = node.transform as GameBlueprintDeviceTransform;
      expect(Number.isInteger(tf.position.x)).toBe(true);
      expect(Number.isInteger(tf.position.z)).toBe(true);
      expect(tf.position.y).toBeUndefined();
    }

    // 回导并验证平移后的相对坐标与旋转 100% 还原
    const roundTripped = convertGameBlueprint(result.blueprint, registry);
    const shiftedOriginal = entities
      .map((e) => ({
        definitionId: e.definitionId,
        x: e.position.x - (-10),
        y: e.position.y - (-8),
        rotation: e.rotation,
      }))
      .sort((a, b) => a.x - b.x || a.y - b.y || a.definitionId.localeCompare(b.definitionId));
    expect(normalizeEntitiesForRoundTrip(roundTripped)).toEqual(shiftedOriginal);
  });

  it("物流折线重建：单格转弯、多格折线、开放端点、同格带管交叉均 100% 保真往返", () => {
    // 1. 单格转弯传送带 (0, 0) SOUTH -> EAST (belt_turn_cw_1x1 rot 90)
    // 2. 多格 L 形传送带 (2, 0) -> (3, 0) -> (4, 0) -> (4, 1) -> (4, 2)
    // 3. 管道穿过 (3, 0)（与传送带同格交叉！）从 (3, 1) 向北到 (3, 0)
    const entities = [
      makeEntity("b_single", "belt_turn_cw_1x1", 0, 0, 90),
      makeEntity("b1", "belt_straight_1x1", 2, 0, 0),
      makeEntity("b2", "belt_straight_1x1", 3, 0, 0),
      makeEntity("b3", "belt_turn_cw_1x1", 4, 0, 180),
      makeEntity("b4", "belt_straight_1x1", 4, 1, 90),
      makeEntity("b5", "belt_straight_1x1", 4, 2, 90),
      makeEntity("p1", "pipe_straight_1x1", 3, 1, 270),
      makeEntity("p2", "pipe_straight_1x1", 3, 0, 270),
      makeEntity("split", "log_splitter", 2, 2, 0),
    ];

    const doc = makeBlueprint({ entities });
    const result = exportGameBlueprint(doc, registry);
    expect(result.issues).toEqual([]);
    expect(result.blueprint).not.toBeNull();

    const beltNodes = result.blueprint!.blue_print_data.nodes.filter((n) => n.template_id === "grid_belt_01");
    const pipeNodes = result.blueprint!.blue_print_data.nodes.filter((n) => n.template_id === "log_pipe_01");
    expect(beltNodes).toHaveLength(2);
    expect(pipeNodes).toHaveLength(1);
    expect(beltNodes.map(({ transform }) => (transform as GameBlueprintLogisticsTransform).points)).toEqual([
      [{ x: 0, z: 2 }, { x: 0, z: 2 }],
      [{ x: 2, z: 2 }, { x: 4, z: 2 }, { x: 4, z: 0 }],
    ]);

    // 传送带 points 无 y，管道 points 全部带 y: 3
    for (const node of beltNodes) {
      const tf = node.transform as GameBlueprintLogisticsTransform;
      for (const p of tf.points) expect(p.y).toBeUndefined();
    }
    for (const node of pipeNodes) {
      const tf = node.transform as GameBlueprintLogisticsTransform;
      for (const p of tf.points) expect(p.y).toBe(3);
    }

    const roundTripped = convertGameBlueprint(result.blueprint, registry);
    expect(collectLogisticsCellSignatures(roundTripped, "belt")).toEqual(
      collectLogisticsCellSignatures(doc, "belt"),
    );
    expect(collectLogisticsCellSignatures(roundTripped, "pipe")).toEqual(
      collectLogisticsCellSignatures(doc, "pipe"),
    );
  });

  it("纯闭环物流拆段导出，回导后格数与每格流向 100% 保真；同层重叠返回阻断错误", () => {
    // 2x2 顺时针真正连通纯闭环：(0,0) S->E, (1,0) W->S, (1,1) N->W, (0,1) E->N
    const cycleDoc = makeBlueprint({
      entities: [
        makeEntity("c0", "belt_turn_cw_1x1", 0, 0, 90),
        makeEntity("c1", "belt_turn_cw_1x1", 1, 0, 180),
        makeEntity("c2", "belt_turn_cw_1x1", 1, 1, 270),
        makeEntity("c3", "belt_turn_cw_1x1", 0, 1, 0),
      ],
    });
    const cycleResult = exportGameBlueprint(cycleDoc, registry);
    expect(cycleResult.issues).toEqual([]);
    expect(cycleResult.blueprint).not.toBeNull();
    // 纯闭环应被安全拆成 2 条有向折线
    expect(cycleResult.blueprint!.blue_print_data.nodes).toHaveLength(2);

    const roundTripped = convertGameBlueprint(cycleResult.blueprint, registry);
    expect(roundTripped.entityOrder).toHaveLength(4);
    expect(collectLogisticsCellSignatures(roundTripped, "belt")).toEqual(
      collectLogisticsCellSignatures(cycleDoc, "belt"),
    );

    // 同层同格重叠必须阻断
    const overlapDoc = makeBlueprint({
      entities: [
        makeEntity("o1", "belt_straight_1x1", 0, 0, 0),
        makeEntity("o2", "belt_straight_1x1", 0, 0, 90),
      ],
    });
    const overlapResult = exportGameBlueprint(overlapDoc, registry);
    expect(overlapResult.blueprint).toBeNull();
    expect(overlapResult.issues.some((i) => i.code === "LOGISTICS_TOPOLOGY_UNEXPORTABLE" && i.severity === "error")).toBe(true);
  });

  it("成对暗管导出双向 peer_blueprint_node_id 并往返还原；孤立暗管标黄", () => {
    const inlet = makeEntity("dp_in", "udpipe_loader_1", 0, 0, 0);
    const outlet = makeEntity("dp_out", "udpipe_unloader_1", 5, 0, 0);
    const orphan = makeEntity("dp_orphan", "udpipe_loader_1", 10, 0, 0);
    const link = createDarkPipeSlotLink({ inletEntityId: inlet.id, outletEntityId: outlet.id });

    const doc = makeBlueprint({ entities: [inlet, outlet, orphan], slotLinks: [link] });
    const result = exportGameBlueprint(doc, registry);
    expect(result.blueprint).not.toBeNull();
    expect(result.issues).toHaveLength(1);
    expect(result.issues[0]).toMatchObject({
      code: "UNLINKED_DARK_PIPE",
      severity: "warning",
      entityId: "dp_orphan",
    });

    const roundTripped = convertGameBlueprint(result.blueprint, registry);
    expect(roundTripped.slotLinks).toHaveLength(1);
    expect(roundTripped.slotLinks[0]!.linkType).toBe("share-all");
  });

  it("反应池与阵型设备组件精确导出并往返一致", () => {
    const reactor = makeEntity("r1", "mix_pool_2", 0, 0, 0, {
      recipeChannelAutomaticModeEnabled: true,
      blockageAutoClearanceEnabled: true,
      "portGroups[2].ports[0].acceptRule": {
        base: { kind: "item", itemId: "item_liquid_water" },
        exclude: [],
      },
    });
    const spawner = makeEntity("m1", "magic_spawner_2", 8, 0, 0, {
      channelRecipes: {
        east: "r_bipolar_magic_spawner_ming",
        south: "r_bipolar_magic_spawner_hui",
      },
    });

    const doc = makeBlueprint({ entities: [reactor, spawner] });
    const result = exportGameBlueprint(doc, registry);
    expect(result.issues).toEqual([]);
    expect(result.blueprint).not.toBeNull();

    const reactorNode = result.blueprint!.blue_print_data.nodes.find((n) => n.template_id === "mix_pool_2")!;
    expect(reactorNode.coms).toContainEqual({
      com_type: 35,
      com_pos: 37,
      fluid_reaction: { auto_clear_cache_when_all_block: true },
    });
    expect(reactorNode.coms).toContainEqual({
      com_type: 6,
      com_pos: 62,
      selector: { selected_item_id: "item_liquid_water" },
    });

    const spawnerNode = result.blueprint!.blue_print_data.nodes.find((n) => n.template_id === "magic_spawner_2")!;
    expect(spawnerNode.coms).toEqual([
      {
        com_type: 56,
        com_pos: 153,
        formation_stake: { selected_formation_ids: ["magic_ming", "magic_hui"] },
      },
    ]);

    const roundTripped = convertGameBlueprint(result.blueprint, registry);
    const rtReactor = Object.values(roundTripped.entities).find((e) => e.definitionId === "mix_pool_2")!;
    expect(rtReactor.config.blockageAutoClearanceEnabled).toBe(true);
    expect(rtReactor.config["portGroups[2].ports[0].acceptRule"]).toEqual({
      base: { kind: "item", itemId: "item_liquid_water" },
      exclude: [],
    });
    const rtSpawner = Object.values(roundTripped.entities).find((e) => e.definitionId === "magic_spawner_2")!;
    expect(rtSpawner.config.channelRecipes).toEqual({
      east: "r_bipolar_magic_spawner_ming",
      south: "r_bipolar_magic_spawner_hui",
    });
  });

  it("阻断错误与黄色告警共存时 blueprint 为 null 且保留所有黄色警告", () => {
    const disabledBox = makeEntity("box_off", "storager_1", 0, 0, 0, {});
    const brokenDarkPipeLink = createDarkPipeSlotLink({
      inletEntityId: "missing_inlet",
      outletEntityId: "missing_outlet",
    });

    const doc = makeBlueprint({
      entities: [disabledBox],
      slotLinks: [brokenDarkPipeLink],
    });
    const result = exportGameBlueprint(doc, registry);
    expect(result.blueprint).toBeNull();
    expect(result.issues.some((i) => i.code === "STORAGER_WIRELESS_SUBMIT_DISABLED" && i.severity === "warning")).toBe(true);
    expect(result.issues.some((i) => i.code === "DARK_PIPE_LINK_BROKEN" && i.severity === "error")).toBe(true);
  });

  it("覆盖已知不支持项、去重规则、未知配置键可观测及跨基地链接预检", () => {
    const rawDoc = {
      ...makeBlueprint({
        name: "全量兼容诊断",
        description: "蓝图说明文本",
        entities: [
          makeEntity("g1", "grinder_1", 0, 0, 0, {
            "portGroups[0].ports[0].priorityGroup": 2,
            "portGroups[0].ports[1].priorityGroup": 3,
            "storageSlotGroups[0].slots[0].ignoreStock": true,
            "storageSlotGroups[0].slots[0].initialItemType": "item_plant_moss_3",
            "storageSlotGroups[0].slots[0].initialCount": 10,
            futureUnverifiedSetting: "experimental",
          }),
          makeEntity("cheat1", "cheat_infinite_solid", 4, 0, 0),
          makeEntity("miner1", "miner_2", 6, 0, 0),
          makeEntity("wp1", "water_purifier_node_1", 10, 0, 0),
          makeEntity("pa1", "pipe_admission", 0, 4, 0, {
            "portGroups[0].ports[0].admissionRule": {
              itemId: "item_liquid_water",
              limit: null,
              perMinuteLimit: 120,
            },
          }),
          makeEntity("mp1", "mix_pool_1", 4, 4, 0, {
            recipeChannelAutomaticModeEnabled: false,
          }),
        ],
      }),
      slotLinks: [
        {
          id: "cross-base-1",
          linkType: "share-all",
          source: { baseId: "draft_box", entityId: "g1", storageSlotGroupId: "slot", slotId: "slot_1" },
          target: { baseId: "other_base", entityId: "remote_1", storageSlotGroupId: "slot", slotId: "slot_1" },
        },
      ],
    };

    const result = exportGameBlueprint(rawDoc, registry);
    expect(result.blueprint).not.toBeNull();
    const codes = result.issues.map((i) => i.code);
    expect(codes).toContain("BLUEPRINT_DESCRIPTION_UNSUPPORTED");
    expect(codes).toContain("CROSS_BASE_SLOT_LINK_UNSUPPORTED");
    expect(codes).toContain("CUSTOM_PORT_PRIORITY_UNSUPPORTED");
    expect(codes).toContain("SLOT_IGNORE_STOCK_UNSUPPORTED");
    expect(codes).toContain("SLOT_INITIAL_STOCK_UNSUPPORTED");
    expect(codes).toContain("UNVERIFIED_ENTITY_CONFIG");
    expect(codes).toContain("CHEAT_ENTITY_UNSUPPORTED");
    expect(codes).toContain("UNPLACEABLE_ENTITY_UNSUPPORTED");
    expect(codes).toContain("WATER_PURIFIER_NODE_UNSUPPORTED");
    expect(codes).toContain("PIPE_ADMISSION_RATE_EXCEEDS_GAME_LIMIT");
    expect(codes).toContain("REACTOR_MANUAL_RECIPE_UNSUPPORTED");

    // 同一实体的多端口优先级问题应按 (entityId, code) 去重
    expect(result.issues.filter((i) => i.entityId === "g1" && i.code === "CUSTOM_PORT_PRIORITY_UNSUPPORTED")).toHaveLength(1);
    // 未知配置键带有精确 path
    const unverified = result.issues.find((i) => i.code === "UNVERIFIED_ENTITY_CONFIG");
    expect(unverified).toMatchObject({
      severity: "warning",
      entityId: "g1",
      path: "futureUnverifiedSetting",
    });
  });

  it("非法输入与删减后无可导出实体均返回阻断错误", () => {
    const invalidResult = exportGameBlueprint({ foo: "bar" }, registry);
    expect(invalidResult.blueprint).toBeNull();
    expect(invalidResult.issues[0]!.code).toBe("INVALID_BLUEPRINT_INPUT");

    const onlyCheatDoc = makeBlueprint({
      entities: [
        makeEntity("c1", "cheat_infinite_solid", 0, 0, 0),
        makeEntity("c2", "cheat_belt_admission", 1, 0, 0),
        makeEntity("c3", "cheat_pipe_admission", 2, 0, 0),
      ],
    });
    const emptyAfterOmit = exportGameBlueprint(onlyCheatDoc, registry);
    expect(emptyAfterOmit.blueprint).toBeNull();
    expect(emptyAfterOmit.issues.filter((issue) =>
      issue.code === "CHEAT_ENTITY_UNSUPPORTED" && issue.severity === "warning").map((issue) => issue.entityId))
      .toEqual(expect.arrayContaining(["c1", "c2", "c3"]));
    expect(emptyAfterOmit.issues.some((i) => i.code === "NO_EXPORTABLE_ENTITIES" && i.severity === "error")).toBe(true);
  });

  it("原生识别 customPortPriorityGroups 与 portPriorityGroups，关闭时不误报未验证项", () => {
    const enabledDoc = makeBlueprint({
      entities: [
        makeEntity("g1", "grinder_1", 0, 0, 0, {
          customPortPriorityGroups: true,
          portPriorityGroups: { "item_input:in_s_0": 2 },
        }),
      ],
    });
    const enabledResult = exportGameBlueprint(enabledDoc, registry);
    expect(enabledResult.blueprint).not.toBeNull();
    expect(enabledResult.issues).toHaveLength(1);
    expect(enabledResult.issues[0]).toMatchObject({
      code: "CUSTOM_PORT_PRIORITY_UNSUPPORTED",
      severity: "warning",
      entityId: "g1",
    });

    const disabledDoc = makeBlueprint({
      entities: [
        makeEntity("g2", "grinder_1", 0, 0, 0, {
          customPortPriorityGroups: false,
          portPriorityGroups: { "item_input:in_s_0": 2 },
        }),
      ],
    });
    const disabledResult = exportGameBlueprint(disabledDoc, registry);
    expect(disabledResult.blueprint).not.toBeNull();
    expect(disabledResult.issues).toEqual([]);
  });

  it("示例原生蓝图 public/blueprints/getting-started-tutorial.json 兼容历史暗管槽位组并成功导出", async () => {
    const { readFileSync } = await import("node:fs");
    const raw = JSON.parse(readFileSync("public/blueprints/getting-started-tutorial.json", "utf-8"));
    const result = exportGameBlueprint(raw, registry);
    expect(result.blueprint).not.toBeNull();
    expect(result.blueprint?.format).toBe("akeblueprint/1");
    expect(result.issues.some((i) => i.severity === "error")).toBe(false);
  });
});
