// @vitest-environment node
import { expect, it } from "vitest";
import type { BlueprintPlannerManualLayout, BlueprintPlannerRequest } from "@/domain/blueprint-planner";
import { createRegistryContract } from "@/registry";
import { configureManualFrame } from "@/blueprint-planner/manual-frame";
import { createManualProductionNetwork, prepareManualLayout } from "@/blueprint-planner/manual-layout";
import { PlannerPlacement } from "@/blueprint-planner/placement";
import { prepareProductionDevices } from "@/blueprint-planner/production-preparation";
import { resolveSearchProfile } from "@/blueprint-planner/search-profile";
import { transformManualPlacement } from "@/shared/geometry/manual-layout-transform";
import { areGridRectsContaining, resolveEntityGridRect, resolveGasDiffusionRangeGridRect } from "@/shared/geometry/power-range";
import fixture from "./fixtures/environment-supply.json";

const registry = createRegistryContract();
const input = fixture as BlueprintPlannerRequest;
const draft: BlueprintPlannerManualLayout = {
  enabled: true, mode: "recipe", orientation: "fixed", facilities: [], placements: [],
  boundary: { position: null, rotation: null, assignments: [] },
  preparation: { sourceKey: "", nodes: [], connections: [], facilityTemplates: [], placementIssues: [] },
};

it.each([{ distance: 5, stationCount: 1 }, { distance: 24, stationCount: 2 }])(
  "同配方预摆环境站相距 $distance 格时保留位姿，并按真实覆盖决定是否补放自由站",
  async ({ distance, stationCount }) => {
    const preparation = await prepareManualLayout(registry, { ...input, manualLayout: draft });
    const consumerRef = preparation.nodes.find(node => node.recipeId === input.plan.recipes[0]!.recipeId)!;
    const stationRef = preparation.nodes.find(node => node.purpose === "environment")!;
    expect(consumerRef).toBeDefined();
    expect(stationRef).toBeDefined();
    const placements: BlueprintPlannerManualLayout["placements"] = [
      { referenceNode: consumerRef, position: { x: 4, y: 4 }, rotation: 180 },
      { referenceNode: stationRef, position: { x: 4 + distance, y: 4 }, rotation: 270 },
    ];
    const manualLayout = { ...draft, preparation, placements };
    const request = { ...input, manualLayout };
    const network = createManualProductionNetwork(registry, request);
    const outline = { width: 48, height: 36, baseSide: 2 as const };
    configureManualFrame(registry, network, outline, 0);
    const placement = new PlannerPlacement(registry, outline.width, 0, 0, 0);
    placement.maximumX = outline.width;
    placement.maximumY = outline.height;
    await prepareProductionDevices(registry, network, placement, 0, resolveSearchProfile(), {}, () => {});

    const consumer = network.nodes.find(node => node.entity.id === consumerRef.id)!;
    const fixedStation = network.nodes.find(node => node.entity.id === stationRef.id)!;
    expect(consumer).toBeDefined();
    expect(fixedStation).toBeDefined();
    expect(fixedStation.recipe?.id).toBe(stationRef.recipeId);
    for (const [node, expected] of [[consumer, placements[0]!], [fixedStation, placements[1]!]] as const) {
      const pose = transformManualPlacement(expected, node.definition, network.manualTransform!);
      expect(node.entity).toMatchObject({ position: pose.position, rotation: pose.rotation });
      expect(node.manualPlacement?.referenceNode.id).toBe(expected.referenceNode.id);
    }
    const stations = network.nodes.filter(node => node.purpose === "environment");
    expect(stations).toHaveLength(stationCount);
    const consumerRect = resolveEntityGridRect({ entity: consumer.entity, definition: consumer.definition });
    const covering = stations.filter(station => {
      const output = station.recipe!.environmentOutput!;
      const range = resolveGasDiffusionRangeGridRect({ entity: station.entity, definition: station.definition, rangeId: output.rangeId });
      return range && areGridRectsContaining(range, consumerRect);
    });
    expect(covering).toHaveLength(1);
    if (stationCount === 1) expect(covering[0]).toBe(fixedStation);
    else {
      expect(covering[0]?.manualPlacement).toBeUndefined();
      expect(covering[0]?.entity.id).not.toBe(stationRef.id);
      expect(covering[0]?.recipe?.id).toBe(stationRef.recipeId);
    }
  },
);
