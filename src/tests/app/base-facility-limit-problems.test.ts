import { collectBaseFacilityLimitViolations } from "@/app/shell/panels/base-configuration-problems";
import type { WorldEntity } from "@/domain/document/world-document";
import { createRegistryContract } from "@/registry";
import { collectBaseFacilityUsage } from "@/shared/base-facility-limits";
import { describe, expect, it } from "vitest";

function entity(id: string, definitionId: string, x: number, y: number): WorldEntity {
  return { id, definitionId, position: { x, y }, rotation: 0, config: {}, tags: [] };
}

function entitiesById(entities: WorldEntity[]) {
  return Object.fromEntries(entities.map((device) => [device.id, device]));
}

describe("基地上限诊断", () => {
  it("设备总数、设备压力和跨基地天有洪炉只在超限时提示，删除后立即消失", () => {
    const registry = createRegistryContract();
    const baseId = "wuling_tianwangping_aid";
    const coreId = "wuling_protocol_core";
    const damId = "wuling_old_dam_construction_site";
    const entities = entitiesById([
      ...Array.from({ length: 288 }, (_, i) =>
        entity(`splitter-${i}`, "log_splitter", 2 + i % 32, 2 + Math.floor(i / 32))),
      ...Array.from({ length: 256 }, (_, i) =>
        entity(`belt-${i}`, "belt_straight_1x1", 2 + 2 * (i % 16), 14 + Math.floor(i / 16))),
    ]);
    const furnaces = (base: string) => entitiesById(Array.from({ length: 8 }, (_, i) =>
      entity(`${base}-furnace-${i}`, "xiranite_oven_1", 4 + (i % 4) * 10, 4 + Math.floor(i / 4) * 10),
    ));
    const coreFurnaces = furnaces(coreId);
    const damFurnaces = furnaces(damId);
    const collect = (current: Record<string, WorldEntity>, dam: Record<string, WorldEntity>) => {
      const usage = collectBaseFacilityUsage({
        registry,
        document: { baseId, entities: current },
        relatedDocuments: [{ baseId: coreId, entities: coreFurnaces }, { baseId: damId, entities: dam }],
      });
      return { usage, problems: collectBaseFacilityLimitViolations(usage) };
    };

    const atLimit = collect(entities, damFurnaces);
    expect(atLimit.usage.maps).toMatchObject([{ id: "map02_lv001", deviceCount: 288, pressure: 544 }]);
    expect(atLimit.usage.regionFacilities).toMatchObject([{ count: 16, limit: 16 }]);
    expect(atLimit.problems).toEqual([]);

    const excessDevice = entity("excess-splitter", "log_splitter", 34, 30);
    const excessFurnace = entity("excess-furnace", "xiranite_oven_1", 4, 28);
    const current = { ...entities, [excessDevice.id]: excessDevice };
    const dam = { ...damFurnaces, [excessFurnace.id]: excessFurnace };
    expect(collect(current, dam).problems).toMatchObject([
      { code: "facility-device-count-limit", scope: "map", count: 289, limit: 288, excess: 1, contributingBaseIds: [baseId] },
      { code: "facility-pressure-limit", scope: "map", count: 545, limit: 544, excess: 1, contributingBaseIds: [baseId] },
      { code: "facility-placement-limit", scope: "region", count: 17, limit: 16, excess: 1,
        definitionId: "xiranite_oven_1", contributingBaseIds: [coreId, damId] },
    ]);

    delete current[excessDevice.id];
    expect(collect(current, dam).problems).toMatchObject([{ scope: "region", definitionId: "xiranite_oven_1" }]);
    delete dam[excessFurnace.id];
    expect(collect(current, dam).problems).toEqual([]);
  });

  it("同图其他基地只出现在它实际贡献的指标诊断里", () => {
    const registry = createRegistryContract();
    const grinder = registry.queries.findEntityDefinition("grinder_1")!;
    const mapLoad = { ...grinder, id: "map-load", facilityUsage: { deviceCount: 609, pressure: 1281 } };
    const countOnly = { ...grinder, id: "count-only", facilityUsage: { deviceCount: 1, pressure: 0 } };
    const weightedRegistry = createRegistryContract({
      ...registry,
      entityDefinitions: [...registry.entityDefinitions, mapLoad, countOnly],
      customContent: {
        ...registry.customContent,
        customEntityUuids: { [countOnly.id]: "count-only" },
      },
    });
    const core = "wuling_protocol_core";
    const farm = "wuling_agricultural_land";
    const document = { baseId: core, entities: entitiesById([entity("workload", mapLoad.id, 10, 10)]) };
    const collectForFarm = (definitionId: string) => collectBaseFacilityLimitViolations(collectBaseFacilityUsage({
      registry: weightedRegistry,
      document,
      relatedDocuments: [{ baseId: farm, entities: entitiesById([entity("local", definitionId, 10, 10)]) }],
    }));

    expect(collectForFarm("belt_straight_1x1")).toMatchObject([
      { code: "facility-device-count-limit", count: 609, contributingBaseIds: [core] },
      { code: "facility-pressure-limit", count: 1282, contributingBaseIds: [core, farm] },
    ]);
    expect(collectForFarm(countOnly.id)).toMatchObject([
      { code: "facility-device-count-limit", count: 610, contributingBaseIds: [core, farm] },
      { code: "facility-pressure-limit", count: 1281, contributingBaseIds: [core] },
    ]);
  });
});
