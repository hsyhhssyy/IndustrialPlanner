import { loadBlueprintFromFile, getBlueprintEntityArray } from "@/tests/simulation/blueprint-test-helpers";
import { describe, expect, it } from "vitest";

import {
  collectBaseConfigurationProblems,
  collectMergedBaseProblems,
  collectRuntimeInfiniteStorageEntityIds,
} from "@/app/shell/panels/base-configuration-problems";
import {
  createWorldDocument,
  type SlotLinkDefinition,
  type WorldDocument,
  type WorldEntity,
} from "@/domain/document/world-document";
import type { EntityDefinition } from "@/domain/registry/types/entity-definition";
import { INSPECTOR_TYPE } from "@/domain/registry/types/entity-inspector";
import type {
  SimulationDeviceRuntimeSlotItemReadModel,
} from "@/domain/simulation/types/simulation-types";
import { createRegistryContract } from "@/registry";

const registry = createRegistryContract();

describe("base configuration problems", () => {
  it("为每个作弊设备生成一条问题", () => {
    // AI-REMOVED 2026-09-14:
    // Reason: 场景构造已批量固化为带版本的蓝图文件。
    // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
    // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
    // Replacement: src/tests/fixtures/blueprints/collections/app/base-configuration-problems/index.json
    // Risk: Low；断言与被测动作不变。
    // Human Review: Required
    // Original code:
    // [
    //       createEntity("cheat-solid", "cheat_infinite_solid"),
    //       createEntity("cheat-liquid", "cheat_infinite_liquid"),
    //       createEntity("cheat-gas", "cheat_infinite_gas"),
    //     ]
    const entities = getBlueprintEntityArray(loadBlueprintFromFile("src/tests/fixtures/blueprints/collections/app/base-configuration-problems/scene-01-variant-1.schema7.json"));

    expect(collectProblems({ entities })).toEqual([
      createExpectedProblem("使用了作弊物品", "cheat-solid"),
      createExpectedProblem("使用了作弊物品", "cheat-liquid"),
      createExpectedProblem("使用了作弊物品", "cheat-gas"),
    ]);
  });

  it("单基地模式允许取货口通过仓库链接无限提供矿物", () => {
    const allowedResourcesByDefinition = {
      unloader_1: [
        "item_copper_ore",
        "item_iron_ore",
        "item_originium_ore",
        "item_quartz_sand",
      ],
      // AI-REMOVED 2026-08-19:
      // Reason: 两类采集泵不再拥有 warehouseItemLink inspector，真实自然资源改由手选配方生产。
      // Trigger: 新版泵彻底退出仓库代理模式。
      // Evidence: Registry 契约测试已断言两类泵无 warehouse-item-link inspector。
      // Replacement: recipe-channel-definition.test.ts + resource-pump-production.test.ts
      // Risk: Low
      // Human Review: Required
      //
      // Original code:
      // gas_pump_1: ["item_gas_inert", "item_gas_xiranite"],
      // water_pump_1: ["item_liquid_acid", "item_liquid_water"],
    } as const;
    const entities: WorldEntity[] = [];
    const slotLinks: SlotLinkDefinition[] = [];

    for (const [definitionId, itemIds] of Object.entries(allowedResourcesByDefinition)) {
      for (const itemId of itemIds) {
        const entityId = `${definitionId}:${itemId}`;
        const entry = createWarehouseInfiniteEntry(entityId, definitionId, itemId);
        entities.push(entry.entity);
        slotLinks.push(entry.slotLink);
      }
    }

    expect(collectProblems({ entities, slotLinks })).toEqual([]);
  });

  it("单基地模式对其他仓库链接无限资源按设备报错", () => {
    const invalidEntries = [
      createWarehouseInfiniteEntry("invalid-unloader", "unloader_1", "item_liquid_water"),
      createWarehouseInfiniteEntry("invalid-hub", "sp_hub_1", "item_copper_ore"),
      // AI-REMOVED 2026-08-19:
      // Reason: 新版泵没有可用于构造仓库链接的 inspector。
      // Trigger: 泵改为真实配方生产。
      // Evidence: createWarehouseInfiniteEntry 会拒绝没有 warehouse-item-link inspector 的设备。
      // Replacement: schema 5 迁移测试覆盖旧泵非法物品替换。
      // Risk: Low
      // Human Review: Required
      //
      // Original code:
      // createWarehouseInfiniteEntry("invalid-gas-pump", "gas_pump_1", "item_liquid_acid"),
      // createWarehouseInfiniteEntry("invalid-water-pump", "water_pump_1", "item_gas_inert"),
    ];
    const finiteEntry = createWarehouseInfiniteEntry(
      "finite-hub",
      "sp_hub_1",
      "item_copper_ore",
      false,
    );

    expect(collectProblems({
      entities: [...invalidEntries.map((entry) => entry.entity), finiteEntry.entity],
      slotLinks: [...invalidEntries.map((entry) => entry.slotLink), finiteEntry.slotLink],
    })).toEqual(invalidEntries.map((entry) =>
      createExpectedProblem("设置了不存在的无限资源", entry.entity.id),
    ));
  });

  it("多基地模式只禁止仓库取货口的任意无限资源", () => {
    const entries = [
      createWarehouseInfiniteEntry("multi-unloader", "unloader_1", "item_copper_ore"),
      createWarehouseInfiniteEntry("multi-hub", "sp_hub_1", "item_copper_ore"),
      // AI-REMOVED 2026-08-19:
      // Reason: 新版泵不再参与多基地仓库出口分类。
      // Trigger: 泵移除 warehouseItemLink inspector。
      // Evidence: 多基地与单基地均由相同泵配方生产，不再读取仓库源槽。
      // Replacement: 真实泵仿真回归。
      // Risk: Low
      // Human Review: Required
      //
      // Original code:
      // createWarehouseInfiniteEntry("multi-gas-pump", "gas_pump_1", "item_liquid_water"),
      // createWarehouseInfiniteEntry("multi-water-pump", "water_pump_1", "item_gas_inert"),
    ];

    expect(collectProblems({
      entities: entries.map((entry) => entry.entity),
      slotLinks: entries.map((entry) => entry.slotLink),
      multiBaseEnabled: true,
    })).toEqual([
      createExpectedProblem("设置了不存在的无限资源", "multi-unloader"),
    ]);
  });

  it("编辑配置或运行时状态中的普通槽位无限均按设备报错", () => {
    // AI-REMOVED 2026-09-14:
    // Reason: 场景构造已批量固化为带版本的蓝图文件。
    // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
    // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
    // Replacement: src/tests/fixtures/blueprints/simulation/base-configuration-problems/index.json
    // AI-CORRECTION 2026-09-14: 上述自动归档路径按仿真目录生成；实际替代场景索引为 src/tests/fixtures/blueprints/collections/app/base-configuration-problems/index.json、src/tests/fixtures/blueprints/collections-extra/app/base-configuration-problems/index.json。
    // Risk: Low；断言与被测动作不变。
    // Human Review: Required
    // Original code:
    // const configuredEntity = createEntity("configured-storage", "storager_1", {
    //       "storageSlotGroups[0].slots[0].ignoreStock": true,
    //       "storageSlotGroups[1].slots[0].ignoreStock": true,
    //     });
    const runtimeEntity = createEntity("runtime-storage", "storager_1");
    const finiteEntity = createEntity("finite-storage", "storager_1");
    const waterPump = createEntity("runtime-water-pump", "water_pump_1");
    const runtimeSlotItemsByEntityId = new Map([
      [runtimeEntity.id, [createRuntimeSlotItem("storager_1", true)]],
      [finiteEntity.id, [createRuntimeSlotItem("storager_1", false)]],
      [waterPump.id, [createRuntimeSlotItem("water_pump_1", true)]],
    ]);
    // AI-REMOVED 2026-09-14:
    // Reason: 场景构造已批量固化为带版本的蓝图文件。
    // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
    // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
    // Replacement: src/tests/fixtures/blueprints/collections-extra/app/base-configuration-problems/index.json
    // Risk: Low；断言与被测动作不变。
    // Human Review: Required
    // Original code:
    // [configuredEntity, runtimeEntity, finiteEntity, waterPump]
    const entities = getBlueprintEntityArray(loadBlueprintFromFile("src/tests/fixtures/blueprints/collections-extra/app/base-configuration-problems/scene-01-variant-1.schema7.json"));
    const runtimeInfiniteStorageEntityIds = collectRuntimeInfiniteStorageEntityIds({
      entities,
      entityDefinitions: registry.entityDefinitions,
      runtimeSlotItemsByEntityId,
    });

    expect([...runtimeInfiniteStorageEntityIds]).toEqual(["runtime-storage", "runtime-water-pump"]);
    expect(collectProblems({
      entities,
      runtimeInfiniteStorageEntityIds,
    })).toEqual([
      createExpectedProblem("设置了不可能实现的无限资源", "configured-storage"),
      createExpectedProblem("设置了不可能实现的无限资源", "runtime-storage"),
      createExpectedProblem("设置了不可能实现的无限资源", "runtime-water-pump"),
    ]);
  });

  it("管道准入口限速超过 60/分钟按设备报错", () => {
    const entities: WorldEntity[] = [
      createAdmissionEntity("pipe-60", "pipe_admission", 60),
      createAdmissionEntity("pipe-66", "pipe_admission", 66),
      createAdmissionEntity("pipe-120", "pipe_admission", 120),
      createAdmissionEntity("pipe-unlimited", "pipe_admission", null),
      createAdmissionEntity("belt-120", "log_admission", 120),
    ];

    expect(collectProblems({ entities })).toEqual([
      createAdmissionRateProblem("pipe-66", 66),
      createAdmissionRateProblem("pipe-120", 120),
    ]);
  });
});

describe("collectMergedBaseProblems", () => {
  it("空白基地与受保护默认协议核心不报空蓝图或内置设备告警，草稿箱自由核心正常提示", () => {
    const emptyBase = createTestWorldDocument({ baseId: "wuling_protocol_core", entities: [] });
    expect(collectMergedBaseProblems({
      document: emptyBase,
      registry,
      multiBaseEnabled: false,
    })).toEqual([]);

    const baseWithProtectedCore = createTestWorldDocument({
      baseId: "wuling_protocol_core",
      entities: [createEntity("protocol-core:wuling_protocol_core", "sp_hub_1")],
      slotLinks: [
        {
          id: "core-wl",
          linkType: "share-all",
          source: {
            entityId: "protocol-core:wuling_protocol_core",
            storageSlotGroupId: "unbuffer_w2",
            slotId: "slot",
          },
          target: {
            entityId: "warehouse",
            storageSlotGroupId: "warehouse",
            slotId: "item_copper_ore",
          },
        },
      ],
    });
    expect(collectMergedBaseProblems({
      document: baseWithProtectedCore,
      registry,
      multiBaseEnabled: false,
    })).toEqual([]);

    const draftBoxWithCore = createTestWorldDocument({
      baseId: "draft_box",
      entities: [createEntity("manual-core", "sp_hub_1")],
    });
    const draftProblems = collectMergedBaseProblems({
      document: draftBoxWithCore,
      registry,
      multiBaseEnabled: false,
    });
    expect(draftProblems).toHaveLength(1);
    expect(draftProblems[0]).toMatchObject({
      code: "BUILTIN_ENTITY_UNSUPPORTED",
      severity: "warning",
      entityId: "manual-core",
    });
    expect(draftProblems.some((p) => p.code === "NO_EXPORTABLE_ENTITIES")).toBe(false);
  });

  it("协议储存箱双箱对照：仅关闭无线提交的箱体标黄并可定位，开启后消失", () => {
    const enabledBox = createEntityAt("box-on", "storager_1", 2, 3, {
      channelRecipes: { warehouse_submit: "r_warehouse_submit" },
    });
    const disabledBox = createEntityAt("box-off", "storager_1", 8, 5, {});
    const core = createEntity("protocol-core:wuling_protocol_core", "sp_hub_1");

    const problems = collectMergedBaseProblems({
      document: createTestWorldDocument({
        baseId: "wuling_protocol_core",
        entities: [core, enabledBox, disabledBox],
      }),
      registry,
      multiBaseEnabled: false,
    });

    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({
      code: "STORAGER_WIRELESS_SUBMIT_DISABLED",
      severity: "warning",
      entityId: "box-off",
      position: { x: 8, y: 5 },
    });
    expect(problems[0]?.message).toContain("无法导出已关闭的无线提交");
    expect(problems[0]?.tooltip).toContain("(8, 5)");

    const reEnabledProblems = collectMergedBaseProblems({
      document: createTestWorldDocument({
        baseId: "wuling_protocol_core",
        entities: [
          core,
          enabledBox,
          createEntityAt("box-off", "storager_1", 8, 5, {
            channelRecipes: { warehouse_submit: "r_warehouse_submit" },
          }),
        ],
      }),
      registry,
      multiBaseEnabled: false,
    });
    expect(reEnabledProblems).toEqual([]);
  });

  it("按同一实体与同一原因去重既有黄色提示与兼容性告警，并保留实体定位能力", () => {
    const cheatEntity = createEntityAt("cheat-1", "cheat_infinite_solid", 0, 0);
    const infiniteStorage = createEntityAt("storage-inf", "storager_1", 4, 0, {
      channelRecipes: { warehouse_submit: "r_warehouse_submit" },
      "storageSlotGroups[0].slots[0].ignoreStock": true,
    });
    const pipeOver60 = createEntityAt("pipe-fast", "pipe_admission", 8, 0, {
      "portGroups[0].ports[0].admissionRule": {
        itemId: "item_liquid_water",
        limit: null,
        perMinuteLimit: 120,
      },
    });
    const customPriorityBox = createEntityAt("priority-box", "storager_1", 12, 0, {
      channelRecipes: { warehouse_submit: "r_warehouse_submit" },
      customPortPriorityGroups: true,
      portPriorityGroups: { "item_input:in_s_0": 2 },
    });
    const legacyPriorityGrinder = createEntityAt("priority-grinder", "grinder_1", 16, 0, {
      "portGroups[0].ports[0].priorityGroup": 3,
      "portGroups[0].ports[1].priorityGroup": 4,
    });
    const unknownEntity = createEntityAt("unknown-1", "non_existent_machine", 20, 0);

    const problems = collectMergedBaseProblems({
      document: createTestWorldDocument({
        baseId: "wuling_protocol_core",
        entities: [
          cheatEntity,
          infiniteStorage,
          pipeOver60,
          customPriorityBox,
          legacyPriorityGrinder,
          unknownEntity,
        ],
      }),
      registry,
      multiBaseEnabled: false,
      unknownEntityProblems: [
        {
          message: "存在无法识别的设备「unknown-1」，仿真时将忽略",
          severity: "error",
          tooltip: "存在无法识别的设备",
          unknownEntity: { baseId: "wuling_protocol_core", entityId: "unknown-1" },
        },
      ],
      resolveDeviceName: (defId) => defId,
    });

    expect(problems.filter((p) => p.entityId === "cheat-1")).toHaveLength(1);
    expect(problems.find((p) => p.entityId === "cheat-1")?.tooltip).toContain("导出时将省略该设备");

    expect(problems.filter((p) => p.entityId === "storage-inf")).toHaveLength(1);
    expect(problems.find((p) => p.entityId === "storage-inf")?.tooltip).toContain("ignoreStock");

    expect(problems.filter((p) => p.entityId === "pipe-fast")).toHaveLength(1);

    const priorityBoxProblems = problems.filter((p) => p.entityId === "priority-box");
    expect(priorityBoxProblems).toHaveLength(1);
    expect(priorityBoxProblems[0]?.message).toContain("配置了端口优先级组");
    expect(priorityBoxProblems[0]?.tooltip).toContain("恢复默认优先级");

    const legacyPriorityProblems = problems.filter((p) => p.entityId === "priority-grinder");
    expect(legacyPriorityProblems).toHaveLength(1);
    expect(legacyPriorityProblems[0]?.code).toBe("CUSTOM_PORT_PRIORITY_UNSUPPORTED");

    expect(problems.filter((p) =>
      p.entityId === "unknown-1" || p.unknownEntity?.entityId === "unknown-1",
    )).toHaveLength(1);
  });

  it("保留其他未重复的兼容性问题（如净水节点、孤立暗管、管道总限速、区域标注）且不报空蓝图错误", () => {
    const waterPurifier = createEntityAt("wp-1", "water_purifier_node_1", 0, 0);
    const orphanDarkPipe = createEntityAt("dp-1", "udpipe_loader_1", 4, 0);
    const pipeTotalLimit = createEntityAt("pipe-total", "pipe_admission", 8, 0, {
      "portGroups[0].ports[0].admissionRule": {
        itemId: "item_liquid_water",
        limit: 50,
        perMinuteLimit: 30,
      },
    });

    const problems = collectMergedBaseProblems({
      document: createTestWorldDocument({
        baseId: "wuling_old_dam_construction_site",
        entities: [waterPurifier, orphanDarkPipe, pipeTotalLimit],
      }),
      registry,
      multiBaseEnabled: false,
    });

    expect(problems.map((p) => p.code)).toEqual([
      "WATER_PURIFIER_NODE_UNSUPPORTED",
      "UNLINKED_DARK_PIPE",
      "PIPE_ADMISSION_TOTAL_LIMIT_UNSUPPORTED",
    ]);
    expect(problems.every((p) => p.entityId !== undefined)).toBe(true);
  });
});

function createTestWorldDocument(options: {
  readonly baseId?: string;
  readonly entities: readonly WorldEntity[];
  readonly slotLinks?: readonly SlotLinkDefinition[];
}): WorldDocument {
  const base = createWorldDocument({ baseId: options.baseId ?? "wuling_protocol_core" });
  const entities: Record<string, WorldEntity> = {};
  const entityOrder: string[] = [];
  for (const entity of options.entities) {
    entities[entity.id] = entity;
    entityOrder.push(entity.id);
  }
  return {
    ...base,
    entities,
    entityOrder,
    slotLinks: [...(options.slotLinks ?? [])],
  };
}

function createEntityAt(
  id: string,
  definitionId: string,
  x: number,
  y: number,
  config: Record<string, unknown> = {},
): WorldEntity {
  return {
    id,
    definitionId,
    position: { x, y },
    rotation: 0,
    config,
    tags: [],
  };
}

function collectProblems(options: {
  readonly entities: readonly WorldEntity[];
  readonly slotLinks?: readonly SlotLinkDefinition[];
  readonly multiBaseEnabled?: boolean;
  readonly runtimeInfiniteStorageEntityIds?: ReadonlySet<string>;
}) {
  return collectBaseConfigurationProblems({
    entities: options.entities,
    entityDefinitions: registry.entityDefinitions,
    itemDefinitions: registry.itemDefinitions,
    slotLinks: options.slotLinks ?? [],
    multiBaseEnabled: options.multiBaseEnabled ?? false,
    runtimeInfiniteStorageEntityIds: options.runtimeInfiniteStorageEntityIds,
    registryQueries: registry.queries,
  });
}

function createEntity(
  id: string,
  definitionId: string,
  config: Record<string, unknown> = {},
): WorldEntity {
  return {
    id,
    definitionId,
    position: { x: 0, y: 0 },
    rotation: 0,
    config,
    tags: [],
  };
}

function createWarehouseInfiniteEntry(
  entityId: string,
  definitionId: string,
  itemId: string,
  ignoreStock = true,
): { entity: WorldEntity; slotLink: SlotLinkDefinition } {
  const definition = getDefinition(definitionId);
  const declaration = definition.inspectors.find(
    (inspector) => inspector.type === INSPECTOR_TYPE.warehouseItemLink,
  );
  if (declaration?.type !== INSPECTOR_TYPE.warehouseItemLink) {
    throw new Error(`Definition ${definitionId} has no warehouse item link inspector.`);
  }
  const storageGroupId = declaration.slotGroupIds[0];
  const storageGroupIndex = definition.storageSlotGroups.findIndex(
    (storageGroup) => storageGroup.id === storageGroupId,
  );
  const storageGroup = definition.storageSlotGroups[storageGroupIndex];
  const slot = storageGroup?.slots.find((candidate) =>
    declaration.slotIds === undefined || declaration.slotIds.includes(candidate.id),
  );
  if (
    storageGroupId === undefined ||
    storageGroupIndex < 0 ||
    storageGroup === undefined ||
    slot === undefined
  ) {
    throw new Error(`Definition ${definitionId} has no declared warehouse slot.`);
  }
  const slotIndex = storageGroup.slots.indexOf(slot);
  const entity = createEntity(entityId, definitionId, {
    [`storageSlotGroups[${storageGroupIndex}].slots[${slotIndex}].ignoreStock`]: ignoreStock,
  });
  return {
    entity,
    slotLink: {
      id: `warehouse-link:${entityId}:${storageGroupId}:${slot.id}`,
      linkType: "share-all",
      source: {
        entityId,
        storageSlotGroupId: storageGroupId,
        slotId: slot.id,
      },
      target: {
        entityId: "warehouse",
        storageSlotGroupId: "warehouse",
        slotId: itemId,
      },
    },
  };
}

function createRuntimeSlotItem(
  definitionId: string,
  ignoreStock: boolean,
): SimulationDeviceRuntimeSlotItemReadModel {
  const definition = getDefinition(definitionId);
  const declaration = definition.inspectors.find(
    (inspector) => inspector.type === INSPECTOR_TYPE.slotConfig,
  );
  if (declaration?.type !== INSPECTOR_TYPE.slotConfig) {
    throw new Error(`Definition ${definitionId} has no slot config inspector.`);
  }
  const storageGroupId = declaration.slotGroupIds[0];
  const storageGroup = definition.storageSlotGroups.find(
    (candidate) => candidate.id === storageGroupId,
  );
  const slot = storageGroup?.slots[0];
  if (storageGroupId === undefined || slot === undefined) {
    throw new Error(`Definition ${definitionId} has no declared slot config slot.`);
  }
  return {
    storageGroupId,
    slotId: slot.id,
    viewRole: "single-view",
    itemType: "item_copper_ore",
    count: 1,
    reserved: 0,
    ignoreStock,
  };
}

function getDefinition(definitionId: string): EntityDefinition {
  const definition = registry.entityDefinitions.find((candidate) => candidate.id === definitionId);
  if (definition === undefined) {
    throw new Error(`Definition ${definitionId} does not exist.`);
  }
  return definition;
}

function createExpectedProblem(message: string, entityId: string) {
  return {
    message,
    severity: "warning",
    tooltip: message,
    entityId,
  };
}

function createAdmissionEntity(
  id: string,
  definitionId: string,
  perMinuteLimit: number | null,
): WorldEntity {
  return createEntity(id, definitionId, {
    "portGroups[0].ports[0].admissionRule": {
      itemId: "item_liquid_water",
      limit: null,
      perMinuteLimit,
    },
  });
}

function createAdmissionRateProblem(entityId: string, rate: number) {
  return {
    message: `管道准入口限速 ${rate}/分钟 超过 60/分钟`,
    severity: "warning",
    tooltip: "游戏内管道准入口的每分钟准入上限为 60，超过该值的配置不会生效，请把限速下调到 60 或以下。",
    entityId,
  };
}
