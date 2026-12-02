// @vitest-environment node
import { expect, it } from "vitest";
import type { BlueprintPlannerRequest } from "@/domain/blueprint-planner";
import { createRegistryContract } from "@/registry";
import { getPlannerPorts, itemLogisticsKind, transportCapacity } from "@/blueprint-planner/geometry";
import { configureManualFrame } from "@/blueprint-planner/manual-frame";
import { createManualProductionNetwork, prepareManualLayout } from "@/blueprint-planner/manual-layout";
import { PlannerPlacement } from "@/blueprint-planner/placement";
import { prepareProductionDevices } from "@/blueprint-planner/production-preparation";
import { resolveSearchProfile } from "@/blueprint-planner/search-profile";
import { materialBalance } from "@/blueprint-planner/terminals";
import { transformManualPlacement } from "@/shared/geometry/manual-layout-transform";
import fixture from "./fixtures/manual-retained-terminals.json";

it("共享供料按净需求分配精确的预摆身份和容量，并保留剩余自由源", async () => {
  const registry = createRegistryContract();
  const input = structuredClone(fixture) as BlueprintPlannerRequest;
  const draft = input.manualLayout!;
  const placements = draft.placements.filter(({ referenceNode }) => referenceNode.purpose === "supply"
    && ["manual-retained-eda-source-22", "manual-retained-eda-source-24", "manual-retained-eda-source-26",
      "manual-retained-eda-source-27", "manual-retained-eda-source-29"].includes(referenceNode.id));
  expect(placements).toHaveLength(5);
  const manualLayout = { ...draft, mode: "recipe" as const, placements,
    boundary: { ...draft.boundary, busEdges: { base: "top" as const } } };
  const current = { ...input, manualLayout };
  const request = { ...current, manualLayout: { ...manualLayout, preparation: await prepareManualLayout(registry, current) } };
  const network = createManualProductionNetwork(registry, request);
  const outline = { width: 68, height: 68, baseSide: 2 as const };
  configureManualFrame(registry, network, outline);
  const placement = new PlannerPlacement(registry, outline.width, 0, 0, 0);
  placement.maximumX = outline.width;
  placement.maximumY = outline.height;
  await prepareProductionDevices(registry, network, placement, 0, resolveSearchProfile(),
    { strategy: "compact", conduitTopology: "shared" }, () => {});

  const sources = network.nodes.filter(node => node.purpose === "supply");
  expect(new Set(network.nodes.map(node => node.entity.id)).size).toBe(network.nodes.length);
  expect(sources.filter(node => node.manualPlacement)).toHaveLength(placements.length);
  for (const entry of placements) {
    const source = sources.find(node => node.entity.id === entry.referenceNode.id)!;
    expect(source).toBeDefined();
    const pose = transformManualPlacement(entry, source.definition, network.manualTransform!);
    expect(source.entity).toMatchObject({ definitionId: entry.referenceNode.definitionId, position: pose.position, rotation: pose.rotation });
    expect(source.outputs.map(flow => flow.itemId)).toEqual(entry.referenceNode.outputs.map(flow => flow.itemId));
    expect(source.outputs.every(flow => flow.perMinute > 0)).toBe(true);
  }
  const net = materialBalance({ ...network, nodes: network.nodes.filter(node => node.purpose !== "supply") });
  for (const itemId of new Set(placements.flatMap(entry => entry.referenceNode.outputs.map(flow => flow.itemId)))) {
    const deliveries = sources.flatMap(node => node.outputs.filter(flow => flow.itemId === itemId).map(flow => ({ node, flow })));
    expect(deliveries.reduce((total, delivery) => total + delivery.flow.perMinute, 0)).toBeCloseTo(-net.get(itemId)!);
    for (const { node, flow } of deliveries) {
      const ports = getPlannerPorts(registry, node.entity, node.definition, "output", itemId);
      expect(flow.perMinute).toBeLessThanOrEqual(ports.length * transportCapacity(itemLogisticsKind(registry, itemId)));
    }
  }
  expect(sources.some(node => !node.manualPlacement && node.outputs.some(flow => flow.itemId === "item_copper_ore" && flow.perMinute > 0))).toBe(true);
});
