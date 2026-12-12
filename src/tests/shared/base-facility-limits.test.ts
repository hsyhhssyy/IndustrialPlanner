import type { WorldEntity } from "@/domain/document/world-document";
import type { EntityDefinition } from "@/domain/registry/types/entity-definition";
import { createRegistryContract } from "@/registry";
import { collectBaseFacilityUsage, resolveBaseFacilityScopeBaseIds } from "@/shared/base-facility-limits";
import { describe, expect, it } from "vitest";

const registry = createRegistryContract();
const core = "wuling_protocol_core";
const farm = "wuling_agricultural_land";
const aid = "wuling_tianwangping_aid";

function entity(
  definitionId: string,
  x: number,
  y: number,
  rotation: WorldEntity["rotation"] = 0,
): WorldEntity {
  return {
    id: `${definitionId}:${x},${y}`,
    definitionId,
    position: { x, y },
    rotation,
    config: {},
    tags: [],
  };
}

function documentFor(baseId: string, ...entities: WorldEntity[]) {
  return { baseId, entities: Object.fromEntries(entities.map((device) => [device.id, device])) };
}

describe("基地设施用量", () => {
  it.each([
    ["log_admission", 1, 1],
    ["pipe_admission", 0, 1],
    ["cheat_belt_admission", 0, 0],
    ["cheat_pipe_admission", 0, 0],
  ] as const)("%s 计入 %i 台设备和 %i 点压力", (definitionId, deviceCount, pressure) => {
    expect(registry.queries.findEntityDefinition(definitionId)).toMatchObject({ id: definitionId });
    const document = documentFor(core, entity(definitionId, 15, 15));
    expect(collectBaseFacilityUsage({ registry, document }).maps).toMatchObject([{ deviceCount, pressure }]);
  });

  it("按相容端口连接带和管，附件切段且按自身类别贡献设备数和压力", () => {
    const document = documentFor(core,
      entity("grinder_1", 30, 30),
      entity("belt_straight_1x1", 11, 10, 180),
      entity("belt_turn_cw_1x1", 10, 10),
      entity("belt_straight_1x1", 10, 9, 270),
      entity("belt_straight_1x1", 12, 10),
      entity("pipe_straight_1x1", 21, 10, 180),
      entity("pipe_turn_cw_1x1", 20, 10),
      entity("pipe_straight_1x1", 20, 9, 270),
      entity("pipe_straight_1x1", 22, 10),
      entity("belt_straight_1x1", 11, 19, 90),
      entity("log_splitter", 11, 20),
      entity("belt_straight_1x1", 11, 21, 90),
      entity("pipe_straight_1x1", 21, 19, 90),
      entity("pipe_splitter", 21, 20),
      entity("pipe_straight_1x1", 21, 21, 90),
    );

    const result = collectBaseFacilityUsage({ registry, document });
    expect(result.maps).toMatchObject([{
      deviceCount: 2,
      pressure: 11,
    }]);
  });

  it("端口相连但贡献不同的线路段各应用自己的贡献", () => {
    const testRegistry = createRegistryContract({
      ...registry,
      entityDefinitions: registry.entityDefinitions.map((definition) =>
        definition.id === "belt_turn_cw_1x1"
          ? { ...definition, facilityUsage: { deviceCount: 2, pressure: 0 } }
          : definition
      ),
    });
    const result = collectBaseFacilityUsage({
      registry: testRegistry,
      document: documentFor(core,
        entity("belt_straight_1x1", 11, 10, 180),
        entity("belt_turn_cw_1x1", 10, 10),
        entity("belt_straight_1x1", 10, 9, 270),
      ),
    });
    expect(result.maps).toMatchObject([{ deviceCount: 2, pressure: 2 }]);
  });

  const usageCases: Array<[EntityDefinition["facilityUsage"], number, number]> = [
    [undefined, 1, 1],
    [{}, 1, 1],
    [{ deviceCount: 2 }, 2, 1],
    [{ pressure: 2 }, 1, 2],
    [{ deviceCount: 0 }, 0, 1],
    [{ pressure: 0 }, 1, 0],
    [{ deviceCount: 0, pressure: 0 }, 0, 0],
  ];
  it.each(usageCases)("分别解释设施贡献 %j：设备 %i，压力 %i", (facilityUsage, deviceCount, pressure) => {
    const definition = registry.queries.findEntityDefinition("grinder_1")!;
    const testRegistry = {
      ...registry,
      queries: {
        ...registry.queries,
        findEntityDefinition: (id: string) => id === definition.id
          ? { ...definition, facilityUsage }
          : registry.queries.findEntityDefinition(id),
      },
    };

    const result = collectBaseFacilityUsage({ registry: testRegistry, document: documentFor(core,
      entity(definition.id, 15, 15),
    ) });
    expect(result.maps).toMatchObject([{ deviceCount, pressure }]);
  });

  it("在真实地图、单基地和武陵地区三个作用域中独立统计", () => {
    const document = documentFor(farm,
      entity("grinder_1", 15, 15),
      entity("grinder_1", 115, 15),
    );
    const relatedDocuments = [
      documentFor(core, entity("xiranite_oven_1", 15, 15)),
      documentFor(aid, entity("xiranite_oven_1", 15, 15)),
      documentFor("valley4_protocol_core", entity("xiranite_oven_1", 15, 15)),
    ];
    expect(resolveBaseFacilityScopeBaseIds(registry, farm)).toEqual(expect.arrayContaining([core, aid]));
    expect(resolveBaseFacilityScopeBaseIds(registry, farm)).not.toContain("valley4_protocol_core");

    const result = collectBaseFacilityUsage({ registry, document, relatedDocuments });
    expect(result.maps).toMatchObject([
      { id: "map02_lv002", deviceCount: 2 },
      { id: "map02_lv010", deviceCount: 1 },
    ]);
    expect(result.regionFacilities).toMatchObject([{
      definitionId: "xiranite_oven_1", count: 2, limit: 16, contributingBaseIds: [core, aid],
    }]);

    const coreUsage = collectBaseFacilityUsage({
      registry,
      document: documentFor(core, entity("log_hongs_bus", 15, 15)),
      relatedDocuments: [documentFor(aid, entity("log_hongs_bus", 15, 15))],
    });
    expect(coreUsage.areas).toMatchObject([{
      baseId: core,
      facilities: [
        { definitionId: "log_hongs_bus", count: 1, limit: 25, contributingBaseIds: [core] },
        { definitionId: "log_hongs_bus_source", count: 0, limit: 2, contributingBaseIds: [] },
      ],
    }]);
  });

  it("农牧用地的两张地图各自计入外圈和跨核心区边界的设备", () => {
    const baseline = collectBaseFacilityUsage({ registry, document: documentFor(farm) });
    const result = collectBaseFacilityUsage({
      registry,
      document: documentFor(farm,
        entity("grinder_1", 47, 8),
        entity("grinder_1", 43, 17),
        entity("grinder_1", 145, 8),
        entity("grinder_1", 141, 17),
      ),
    });
    expect(result.maps).toMatchObject([
      { id: "map02_lv002", deviceCount: baseline.maps[0]!.deviceCount + 2, pressure: baseline.maps[0]!.pressure + 2 },
      { id: "map02_lv010", deviceCount: baseline.maps[1]!.deviceCount + 2, pressure: baseline.maps[1]!.pressure + 2 },
    ]);
  });

  it("已注册的自定义设备应用相同的贡献默认值和数值", () => {
    const builtin = registry.queries.findEntityDefinition("grinder_1")!;
    const customDefault = { ...builtin, id: "custom-default", facilityUsage: {} };
    const customWeighted = { ...builtin, id: "custom-weighted", facilityUsage: { deviceCount: 2, pressure: 0 } };
    const customRegistry = createRegistryContract({
      ...registry,
      entityDefinitions: [...registry.entityDefinitions, customDefault, customWeighted],
      customContent: {
        ...registry.customContent,
        customEntityUuids: { [customDefault.id]: "test-default", [customWeighted.id]: "test-weighted" },
      },
    });
    const result = collectBaseFacilityUsage({
      registry: customRegistry,
      document: documentFor(core, entity(customDefault.id, 10, 10), entity(customWeighted.id, 20, 20)),
    });
    expect(result.maps).toMatchObject([{ deviceCount: 3, pressure: 1 }]);
  });

  it("计算四号谷地满解锁扩建的固定用量并避免重复计算预置仓库访问线", () => {
    const result = collectBaseFacilityUsage({ registry, document: documentFor("valley4_protocol_core") });
    expect(result.maps).toMatchObject([{
      id: "map01_lv001", deviceCount: 6, deviceCountLimit: 512, pressure: 6, pressureLimit: 768,
    }]);
  });

  it("新登记的地图未配置某一项时，保留当前用量并将该项视为无限", () => {
    const draft = registry.baseDefinitions.find((base) => base.id === "draft_box")!;
    const id = "new_test_map";
    const document = documentFor(id, entity("grinder_1", 10, 10));
    const base = { ...draft, id, isDraft: false, areas: [{ ...draft.areas[0]!, id }] };
    const testRegistry = { ...registry, baseDefinitions: [...registry.baseDefinitions, base] };

    const unlimited = collectBaseFacilityUsage({ registry: testRegistry, document });
    expect(unlimited.maps).toMatchObject([{
      id, deviceCount: 1, pressure: 1, deviceCountLimit: null, pressureLimit: null,
    }]);

    const partialRegistry = {
      ...registry,
      baseDefinitions: [...registry.baseDefinitions, {
        ...base,
        facilityLimits: { maps: [{ id, name: "试验地图", pressure: 1 }] },
      }],
    };
    const partiallyLimited = collectBaseFacilityUsage({ registry: partialRegistry, document });
    expect(partiallyLimited.maps).toMatchObject([{
      id, deviceCount: 1, pressure: 1, deviceCountLimit: null, pressureLimit: 1,
    }]);
  });
});
