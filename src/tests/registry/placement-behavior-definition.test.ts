import { describe, expect, it } from "vitest";

import { PLACEMENT_BEHAVIOR_TYPE } from "@/domain/registry/types/entity-placement-behavior";
import { createRegistryContract } from "@/registry";
import { WATER_PURIFIER_NODE_ENTITY_ID } from "@/shared/water-purifier-node";

describe("placement behavior definitions", () => {
  it("declares outer-ring edge snapping on water edge devices", () => {
    const registry = createRegistryContract();
    const behavior = { type: PLACEMENT_BEHAVIOR_TYPE.snapToOuterRingEdge };

    expect(
      registry.entityDefinitions.find((candidate) => candidate.id === "water_pump_1")
        ?.placementBehaviors,
    ).toEqual(expect.arrayContaining([behavior]));
    expect(
      registry.entityDefinitions.find((candidate) => candidate.id === WATER_PURIFIER_NODE_ENTITY_ID)
        ?.placementBehaviors,
    ).toEqual(expect.arrayContaining([behavior]));
  });

  it("declares warehouse-building rotation assistance on both warehouse ports", () => {
    const registry = createRegistryContract();
    const behavior = {
      type: PLACEMENT_BEHAVIOR_TYPE.rotateToSnapOnBuilding,
      targetDeviceIds: ["log_hongs_bus", "log_hongs_bus_source"],
    };

    for (const definitionId of ["loader_1", "unloader_1"]) {
      expect(
        registry.entityDefinitions.find((candidate) => candidate.id === definitionId)
          ?.placementBehaviors,
      ).toEqual(expect.arrayContaining([behavior]));
    }
  });

  it.each([
    ["belt_straight_1x1", PLACEMENT_BEHAVIOR_TYPE.allowPipeOverlap],
    ["belt_turn_cw_1x1", PLACEMENT_BEHAVIOR_TYPE.allowPipeOverlap],
    ["belt_turn_ccw_1x1", PLACEMENT_BEHAVIOR_TYPE.allowPipeOverlap],
    ["pipe_straight_1x1", PLACEMENT_BEHAVIOR_TYPE.allowBeltOverlap],
    ["pipe_turn_cw_1x1", PLACEMENT_BEHAVIOR_TYPE.allowBeltOverlap],
    ["pipe_turn_ccw_1x1", PLACEMENT_BEHAVIOR_TYPE.allowBeltOverlap],
  ] as const)("%s 的重叠声明只允许另一种物流节", (definitionId, allowedOverlap) => {
    const registry = createRegistryContract();
    const definition = registry.queries.findEntityDefinition(definitionId);
    const overlapBehaviors = definition?.placementBehaviors?.filter(({ type }) =>
      type === PLACEMENT_BEHAVIOR_TYPE.allowBeltOverlap || type === PLACEMENT_BEHAVIOR_TYPE.allowPipeOverlap);

    expect(overlapBehaviors).toEqual([{ type: allowedOverlap }]);
  });

  it("同一类物流节和设备的许可不会形成互补重叠", () => {
    const registry = createRegistryContract();
    const { allowBeltOverlap, allowPipeOverlap } = PLACEMENT_BEHAVIOR_TYPE;

    for (const definition of registry.entityDefinitions) {
      const behaviorTypes = definition.placementBehaviors?.map(({ type }) => type) ?? [];
      if (registry.queries.isBeltFamily(definition.id)) {
        expect(behaviorTypes, definition.id).not.toContain(allowBeltOverlap);
      }
      if (registry.queries.isPipeFamily(definition.id)) {
        expect(behaviorTypes, definition.id).not.toContain(allowPipeOverlap);
      }
    }
  });

  it("管道准入口和作弊管口保留与传送带重叠的许可", () => {
    const registry = createRegistryContract();

    for (const definitionId of ["pipe_admission", "cheat_pipe_admission"]) {
      expect(registry.queries.findEntityDefinition(definitionId)?.placementBehaviors)
        .toContainEqual({ type: PLACEMENT_BEHAVIOR_TYPE.allowBeltOverlap });
    }
  });
});
