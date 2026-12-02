// @vitest-environment node
import { expect, it } from "vitest";
import type { BlueprintPlannerManualLayout, BlueprintPlannerRequest } from "@/domain/blueprint-planner";
import { createRegistryContract } from "@/registry";
import { CompactLayoutSearch } from "@/blueprint-planner/compact-layout";
import { getPlannerPorts } from "@/blueprint-planner/geometry";
import { manualNodeView } from "@/blueprint-planner/manual-constraints";
import type { PlannerNetwork, PlannerWire } from "@/blueprint-planner/model";
import { createPlainNode } from "@/blueprint-planner/placement";
import { PlannerRouter } from "@/blueprint-planner/router";
import type { PlannerSearchStatistics } from "@/blueprint-planner/search-types";
import fixture from "./fixtures/separator-core.json";

function bridgeScene(withGroup: boolean) {
  const registry = createRegistryContract();
  const outline = { width: 15, height: 9 };
  const endpoints = [1, 7].flatMap(y => [1, 12].map(x => {
    const node = createPlainNode(registry, "pipe_admission", `endpoint-${x}-${y}`, "logistics");
    node.entity.position = { x, y };
    node.entity.rotation = 270;
    return node;
  }));
  const walls = [0, 1, 2, 3, 5, 6, 7, 8].map(y => {
    const node = createPlainNode(registry, "pipe_straight_1x1", `wall-${y}`, "logistics");
    node.entity.position = { x: 7, y };
    return node;
  });
  const members = withGroup ? [0, 12].map(x => {
    const node = createPlainNode(registry, "furnance_1", `fixed-${x}`, "production");
    node.entity.position = { x, y: 3 };
    node.manualPlacement = { referenceNode: manualNodeView(node), position: node.entity.position, rotation: 0 };
    return node;
  }) : [];
  const layout: BlueprintPlannerManualLayout = {
    enabled: true, mode: "recipe", orientation: "fixed", facilities: [],
    placements: members.map(node => node.manualPlacement!),
    boundary: { position: null, rotation: null, assignments: [] },
    preparation: { sourceKey: "", nodes: members.map(manualNodeView), connections: [], facilityTemplates: [], placementIssues: [] },
  };
  const network: PlannerNetwork = {
    request: { ...fixture.request as BlueprintPlannerRequest, manualLayout: withGroup ? layout : undefined },
    nodes: [...endpoints, ...walls, ...members], slotLinks: [], initialSlots: [], preferredGasCount: 0, baseSide: 2,
    ...(withGroup ? { manualTransform: { translation: { x: 0, y: 0 }, rotation: 0 } } : {}),
  };
  const itemId = "item_liquid_xiranite";
  const wires: PlannerWire[] = [0, 2].map(index => {
    const source = endpoints[index]!, target = endpoints[index + 1]!;
    source.outputs.push({ itemId, perMinute: 6 });
    target.inputs.push({ itemId, perMinute: 6 });
    return { source: getPlannerPorts(registry, source.entity, source.definition, "output", itemId)[0]!,
      target: getPlannerPorts(registry, target.entity, target.definition, "input", itemId)[0]!, itemIds: [itemId], perMinute: 6 };
  });
  const fixed = new Set([...endpoints, ...walls.filter(node => node.entity.id !== "wall-5")].map(node => node.entity.id));
  const bottleneck = () => {
    const router = new PlannerRouter(registry, network.nodes.map(node => node.entity), wires.flatMap(wire => [wire.source, wire.target]),
      { minimumX: 0, minimumY: 0, maximumX: outline.width - 1, maximumY: outline.height - 1, escapeLength: 0 });
    return router.staticBottleneck(wires, "pipe", () => {});
  };
  return { registry, network, wires, members, fixed, outline, bottleneck };
}

it("自动避开已证窄道时，余下一个正式提案仍只扣一次", async () => {
  const { registry, network, wires, fixed, outline, bottleneck } = bridgeScene(false);
  const statistics: PlannerSearchStatistics = { seed: 1, strategy: "compact", outline, evaluations: 5, evaluationLimit: 6,
    acceptedMoves: 0, routingAttempts: 0, initialWireLength: 0, finalWireLength: 0 };
  const layout = new CompactLayoutSearch(registry, network, wires, statistics, undefined, undefined, fixed);
  const certificate = bottleneck()!;
  expect(certificate.wireIndices).toEqual([0, 1]);
  layout.penalize(0, certificate);

  await layout.advance(750, () => {});
  expect(statistics.evaluations).toBe(6);
  await layout.advance(750, () => {});
  expect(statistics.evaluations).toBe(6);
});

it("已开始的绕桥提案结算一次，取消后保持上次已发布的整组位姿", async () => {
  const { registry, network, wires, members, fixed, outline, bottleneck } = bridgeScene(true);
  const statistics: PlannerSearchStatistics = { seed: 1, strategy: "compact", outline, evaluations: 0, evaluationLimit: 100,
    acceptedMoves: 0, routingAttempts: 0, initialWireLength: 0, finalWireLength: 0 };
  const layout = new CompactLayoutSearch(registry, network, wires, statistics, undefined, undefined, fixed);
  const original = structuredClone(network.nodes.map(node => node.entity));
  expect(members).toHaveLength(2);
  const group = structuredClone(network.manualTransform);
  const certificate = bottleneck()!;
  expect(certificate.wireIndices).toEqual([0, 1]);
  layout.penalize(0, certificate);
  const cancelled = new DOMException("结束本轮", "AbortError");
  await expect(layout.advance(750, () => {
    if (statistics.evaluations > 0) throw cancelled;
  })).rejects.toBe(cancelled);

  expect(statistics.evaluations).toBe(1);
  layout.applyBest();
  expect(network.nodes.map(node => node.entity)).toEqual(original);
  expect(network.manualTransform).toEqual(group);
});

it("绕桥只移自由设备，保持两台预摆成员的共同位姿并能真实布通两线", async () => {
  const { registry, network, wires, members, fixed, outline, bottleneck } = bridgeScene(true);
  const statistics: PlannerSearchStatistics = { seed: 1, strategy: "compact", outline, evaluations: 0, evaluationLimit: 96,
    acceptedMoves: 0, routingAttempts: 0, initialWireLength: 0, finalWireLength: 0 };
  const layout = new CompactLayoutSearch(registry, network, wires, statistics, undefined, undefined, fixed);
  const originalGroup = structuredClone(network.manualTransform);
  const originalMembers = structuredClone(members.map(node => node.entity));
  const certificate = bottleneck()!;
  expect(certificate.wireIndices).toEqual([0, 1]);
  layout.penalize(0, certificate);
  expect(await layout.advance(96, () => {})).toBe(true);
  layout.applyBest();

  expect(statistics.evaluations).toBeGreaterThan(0);
  expect(statistics.evaluations).toBeLessThanOrEqual(32);
  expect(network.manualTransform).toEqual(originalGroup);
  expect(members.map(node => node.entity)).toEqual(originalMembers);
  expect(bottleneck()).toBeUndefined();
  const router = new PlannerRouter(registry, network.nodes.map(node => node.entity), wires.flatMap(wire => [wire.source, wire.target]),
    { minimumX: 0, minimumY: 0, maximumX: outline.width - 1, maximumY: outline.height - 1, escapeLength: 0 });
  for (const wire of wires) await router.connect(wire.source, wire.target, () => {}, wire.minimumCells);
  expect(router.routes).toHaveLength(2);
});
