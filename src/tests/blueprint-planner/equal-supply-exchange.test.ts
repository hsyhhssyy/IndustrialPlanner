// @vitest-environment node
import { expect, it } from "vitest";
import type { BlueprintPlannerRequest } from "@/domain/blueprint-planner";
import { createRegistryContract } from "@/registry";
import { findEqualSupplyExchange } from "@/blueprint-planner/equal-supply-exchange";
import { getPlannerPorts } from "@/blueprint-planner/geometry";
import type { PlannerNetwork, PlannerWire } from "@/blueprint-planner/model";
import { createPlainNode } from "@/blueprint-planner/placement";
import { createRecipeNode } from "@/blueprint-planner/production-network";
import { PlannerRouter } from "@/blueprint-planner/router";
import fixture from "./fixtures/separator-core.json";

function sharedSupplyScene(rate = 6, pinned = false) {
  const registry = createRegistryContract();
  const itemId = "item_liquid_water";
  const recipe = registry.queries.findRecipeDefinition("r_mix_pool_liquid_xiranite_from_xiranite_powder_and_water_basic")!;
  const consumers = [8, 24].map((x, index) => {
    const node = createRecipeNode(registry, recipe, `pool-${index}`, 6, "production");
    node.entity.position = { x, y: 7 };
    return node;
  });
  const sources = [1, 27].map((x, index) => {
    const node = createPlainNode(registry, "udpipe_unloader_1", `source-${index}`, "supply");
    node.entity.position = { x, y: 1 };
    node.outputs.push({ itemId, perMinute: index === 0 ? 6 : rate });
    const target = consumers[1 - index]!;
    return pinned ? { ...node, supplyTarget: { entityId: target.entity.id, storageGroupIds: ["shared_input_buffer"] } } : node;
  });
  const wall = Array.from({ length: 15 }, (_, y) => y).filter(y => y !== 7).map(y => {
    const node = createPlainNode(registry, "pipe_straight_1x1", `wall-${y}`, "logistics");
    node.entity.position = { x: 16, y };
    return node;
  });
  const network: PlannerNetwork = { request: fixture.request as BlueprintPlannerRequest,
    nodes: [...sources, ...consumers, ...wall], slotLinks: [], initialSlots: [], preferredGasCount: 0, baseSide: 2 };
  const wires: PlannerWire[] = sources.map((node, index) => {
    const target = consumers[1 - index]!;
    return {
      source: getPlannerPorts(registry, node.entity, node.definition, "output", itemId)[0]!,
      target: getPlannerPorts(registry, target.entity, target.definition, "input", itemId, ["shared_input_buffer"])[0]!,
      itemIds: [itemId], perMinute: node.outputs[0]!.perMinute,
    };
  });
  const routerFor = (wires: readonly PlannerWire[]) => new PlannerRouter(
    registry, network.nodes.map(node => node.entity), wires.flatMap(wire => [wire.source, wire.target]),
    { minimumX: 0, minimumY: 0, maximumX: 33, maximumY: 14, escapeLength: 0 },
  );
  const evaluate = (wires: readonly PlannerWire[]) => routerFor(wires).staticBottleneck(wires, "pipe", () => {});
  return { registry, network, wires, evaluate, routerFor };
}

it("同物料同流率换配只改变目标端点，真实 A* 同时连通且去掉原跨桥占用", async () => {
  const { registry, network, wires, evaluate, routerFor } = sharedSupplyScene();
  const before = structuredClone(wires);
  const originalPose = structuredClone(network.nodes.map(node => node.entity));
  const cut = evaluate(wires)!;
  expect(cut.wireIndices).toEqual([0, 1]);

  let proposals = 0;
  const exchanged = findEqualSupplyExchange(registry, network, wires, cut, () => { proposals++; return true; }, evaluate)!;
  expect(proposals).toBe(1);
  expect(exchanged).toEqual([
    { ...before[0]!, target: before[1]!.target },
    { ...before[1]!, target: before[0]!.target },
  ]);
  expect(wires).toEqual(before);
  expect(network.nodes.map(node => node.entity)).toEqual(originalPose);
  expect(evaluate(exchanged)).toBeUndefined();
  const router = routerFor(exchanged);
  for (const wire of exchanged) await router.connect(wire.source, wire.target, () => {}, wire.minimumCells);
  expect(router.routes).toHaveLength(2);
});

it.each(["different-rate", "explicit-target", "exhausted"] as const)(
  "原网不能换配时保留设备与已选端点：%s", reason => {
    const { registry, network, wires, evaluate } = sharedSupplyScene(reason === "different-rate" ? 12 : 6, reason === "explicit-target");
    const original = structuredClone(wires);
    const cut = evaluate(wires)!;
    expect(cut.wireIndices).toEqual([0, 1]);
    let proposals = 0, examined = 0;
    expect(findEqualSupplyExchange(registry, network, wires, cut, () => { proposals++; return false; },
      candidate => { examined++; return evaluate(candidate); })).toBeUndefined();
    expect(proposals).toBe(reason === "exhausted" ? 1 : 0);
    expect(examined).toBe(0);
    expect(wires).toEqual(original);
  },
);

it.each([true, false])("按两个水源的实际准入名单换配：另一来源准入=%s", async allowOtherSource => {
  const { registry, network, wires, evaluate, routerFor } = sharedSupplyScene();
  const sources = network.nodes.slice(0, 2);
  const originalWires = structuredClone(wires);
  for (const source of sources) {
    source.manualBoundarySide = 0;
    source.manualBoundaryReference = {
      id: source.entity.id, definitionId: source.definition.id,
      recipeId: null, purpose: "supply", inputs: [], outputs: source.outputs,
    };
  }
  for (const [index, node] of network.nodes.entries()) {
    if (node.purpose !== "production") continue;
    const originallyConnected = wires.find(wire => wire.target.entityId === node.entity.id)!.source.entityId;
    const sourceEntityIds = allowOtherSource ? sources.map(source => source.entity.id) : [originallyConnected];
    const inputs = node.inputs.map(input => input.itemId === wires[0]!.itemIds[0]
      ? { itemId: input.itemId, perMinute: input.perMinute, sourceEntityIds } : input);
    network.nodes[index] = { ...node, inputs, outputSources: sourceEntityIds.map(entityId => ({ entityId })) };
  }

  const cut = evaluate(wires)!;
  expect(cut.wireIndices).toEqual([0, 1]);
  const exchanged = findEqualSupplyExchange(registry, network, wires, cut, () => true, evaluate);
  expect(wires).toEqual(originalWires);
  if (!allowOtherSource) {
    expect(exchanged).toBeUndefined();
    return;
  }

  expect(exchanged?.map(wire => wire.target.entityId)).toEqual(originalWires.map(wire => wire.target.entityId).reverse());
  const router = routerFor(exchanged!);
  for (const wire of exchanged!) await router.connect(wire.source, wire.target, () => {});
  expect(router.routes).toHaveLength(2);
});

it("四次实际评价用完仍保留第五个配对，续算从未试组合继续", () => {
  const { registry, network, wires, evaluate } = sharedSupplyScene();
  const first = wires[0]!;
  const cut = evaluate(wires)!;
  const candidates = [...wires];
  for (let index = 1; index <= 4; index++) {
    const [source, target] = [first.source, first.target].map(port => {
      const node = network.nodes.find(entry => entry.entity.id === port.entityId)!;
      const id = `${port.entityId}-${index}`;
      const offset = 16 * index;
      network.nodes.push({ ...node, entity: { ...node.entity, id, position: {
        ...node.entity.position, y: node.entity.position.y + offset,
      } } });
      return { ...port, entityId: id, cell: { ...port.cell, y: port.cell.y + offset },
        outside: { ...port.outside, y: port.outside.y + offset } };
    });
    candidates.push({ ...first, source: source!, target: target! });
  }
  const overload = { ...cut, wireIndices: candidates.map((_, index) => index) };
  const cursor = { next: 0 };
  const examined: string[] = [];
  // 控制割复验的结果，单独检查配对顺序及其实际计费边界。
  const check = (wires: readonly PlannerWire[]) => {
    examined.push(wires.map(wire => wire.target.entityId).join(","));
    return examined.length === 5 ? undefined : overload;
  };
  let charged = 0;
  const charge = () => {
    if (charged === 4) return false;
    charged++;
    return true;
  };
  expect(findEqualSupplyExchange(registry, network, candidates, overload, charge, check, cursor)).toBeUndefined();
  expect(cursor.next).toBe(4);
  expect(examined).toHaveLength(4);
  const remaining = { ...cursor };
  expect(findEqualSupplyExchange(registry, network, candidates, overload, () => true, check, remaining)).toBeDefined();
  expect(remaining.next).toBe(5);
  expect(new Set(examined).size).toBe(5);
});
