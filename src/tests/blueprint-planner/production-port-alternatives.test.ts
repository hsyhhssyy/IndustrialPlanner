// @vitest-environment node
import { expect, it } from "vitest";
import type { BlueprintPlannerRequest } from "@/domain/blueprint-planner";
import { createRegistryContract } from "@/registry";
import { CompactLayoutSearch } from "@/blueprint-planner/compact-layout";
import { getPlannerPorts } from "@/blueprint-planner/geometry";
import type { PlannerNetwork, PlannerWire } from "@/blueprint-planner/model";
import { createPlainNode, PlannerPlacement } from "@/blueprint-planner/placement";
import { PlannerRouter } from "@/blueprint-planner/router";
import { resolveSearchProfile } from "@/blueprint-planner/search-profile";
import type { PlannerSearchStatistics } from "@/blueprint-planner/search-types";
import { restrictPort, wireProductionNetwork } from "@/blueprint-planner/wiring";
import fixture from "./fixtures/separator-core.json";

const outline = { width: 47, height: 69 };

function emptyStatistics(): PlannerSearchStatistics {
  return { seed: 1, strategy: "compact", outline, evaluations: 0, evaluationLimit: 1,
    acceptedMoves: 0, routingAttempts: 0, initialWireLength: 0, finalWireLength: 0 };
}

it.each(["available", "both-blocked", "fixed-node", "required-port"] as const)(
  "初排仅用同物料同储槽的可达备用口，情况：%s", async restriction => {
  const registry = createRegistryContract();
  const itemId = "item_liquid_xiranite";
  const storageGroupIds = ["shared_input_buffer"];
  const source = createPlainNode(registry, "mix_pool_1", "pool", "production");
  source.entity.position = { x: 24, y: 54 };
  source.outputs.push({ itemId, storageGroupIds, perMinute: 6 });
  const target = createPlainNode(registry, "pipe_admission", "limiter", "logistics");
  target.entity.position = { x: 34, y: 53 };
  target.inputs.push({ itemId, perMinute: 6 });
  const [primary, alternate] = getPlannerPorts(registry, source.entity, source.definition, "output", itemId, storageGroupIds);
  expect([primary?.groupIndex, alternate?.groupIndex]).toEqual([2, 3]);
  restrictPort(registry, source, primary!, [itemId]);
  restrictPort(registry, source, alternate!, []);
  const ports = restriction === "both-blocked" ? [primary!, alternate!] : [primary!];
  const blockers = ports.map((port, index) => {
    const pipe = createPlainNode(registry, "pipe_straight_1x1", `obstacle-${index}`, "logistics");
    pipe.entity.position = port.outside;
    return pipe;
  });
  const network: PlannerNetwork = { request: fixture.request as BlueprintPlannerRequest, nodes: [source, target, ...blockers],
    preferredGasCount: 0, slotLinks: [], initialSlots: [], baseSide: 2 };
  const wires: PlannerWire[] = [{
    source: primary!, target: getPlannerPorts(registry, target.entity, target.definition, "input", itemId)[0]!,
    itemIds: [itemId], perMinute: 6,
  }];
  const statistics = emptyStatistics();
  const fixed = new Set(restriction === "fixed-node" ? [source.entity.id] : []);
  const required = restriction === "required-port" ? [alternate!] : [];
  const search = new CompactLayoutSearch(registry, network, wires, statistics, resolveSearchProfile(), undefined, fixed, required);
  expect(await search.advance(0, () => {})).toBe(restriction === "available");
  expect(statistics.evaluations).toBe(0);
  if (restriction !== "available") {
    expect(wires[0]!.source).toEqual(primary);
    return;
  }

  search.applyBest();
  expect(source.entity.position).toEqual({ x: 24, y: 54 });
  expect(target.entity.position).toEqual({ x: 34, y: 53 });
  const wire = wires[0]!;
  expect(wire.source).toEqual(alternate);
  expect(source.entity.config["portGroups[2].ports[0].acceptRule"]).toMatchObject({ base: { kind: "none" } });
  expect(source.entity.config["portGroups[3].ports[0].acceptRule"]).toMatchObject({ base: { kind: "item", itemId } });
  const router = new PlannerRouter(registry, network.nodes.map(node => node.entity), [wire.source, wire.target],
    { minimumX: 0, minimumY: 0, maximumX: outline.width - 1, maximumY: outline.height - 1, escapeLength: 0 });
  expect(await router.connect(wire.source, wire.target, () => {})).toBe(9);
});

it("同储槽混合物料合并不能缩掉原端口组特有的有效候选", async () => {
  const registry = createRegistryContract();
  const base = createPlainNode(registry, "mix_pool_1", "pool", "production");
  const definition = structuredClone(base.definition);
  const [primary] = definition.portGroups[2]!.ports;
  const itemId = "item_liquid_xiranite", water = "item_liquid_water";
  // 用真实混池的中间空格构造仅息壤可出的端口，另外两个出口兼容同槽的两种物料。
  definition.portGroups[2]!.ports.push({ ...primary!, id: "xiranite-only", localCellY: 2,
    acceptRule: { base: { kind: "item", itemId }, exclude: [] } });
  const pool = { ...base, definition };
  pool.entity.position = { x: 24, y: 54 };
  const storageGroupIds = ["shared_input_buffer"];
  pool.outputs.push({ itemId, storageGroupIds, perMinute: 6 }, { itemId: water, storageGroupIds, perMinute: 6 });
  const ports = getPlannerPorts(registry, pool.entity, definition, "output", itemId, storageGroupIds);
  const original = ports.find(port => port.groupIndex === 2 && port.portIndex === 1)!;
  const alternateGroup = ports.find(port => port.groupIndex === 3)!;
  expect(getPlannerPorts(registry, pool.entity, definition, "output", water, storageGroupIds).map(port => [port.groupIndex, port.portIndex]))
    .toEqual([[2, 0], [3, 0]]);
  const blocker = createPlainNode(registry, "pipe_straight_1x1", "obstacle", "logistics");
  blocker.entity.position = ports.find(port => port.groupIndex === 2 && port.portIndex === 0)!.outside;
  const targets = [itemId, water].map((item, index) => {
    const node = createPlainNode(registry, "pipe_admission", `limiter-${index}`, "logistics");
    node.entity.position = { x: 34 + index * 4, y: 53 };
    node.inputs.push({ itemId: item, perMinute: 6 });
    return node;
  });
  const network: PlannerNetwork = { request: fixture.request as BlueprintPlannerRequest, nodes: [pool, blocker, ...targets],
    preferredGasCount: 0, slotLinks: [], initialSlots: [], baseSide: 2 };
  const wires: PlannerWire[] = [original, alternateGroup].map((source, index) => {
    const item = [itemId, water][index]!, target = targets[index]!;
    return { source, target: getPlannerPorts(registry, target.entity, target.definition, "input", item)[0]!,
      itemIds: [item], perMinute: 6 };
  });
  const search = new CompactLayoutSearch(registry, network, wires, emptyStatistics());
  expect(await search.advance(0, () => {})).toBe(true);
  search.applyBest();
  expect(wires.map(wire => [wire.source.groupIndex, wire.source.portIndex])).toEqual([[2, 1], [3, 0]]);
});

it("同一储槽的两个出口接两路供料时，正式布线复用闲置口并可同时连通", async () => {
  const registry = createRegistryContract();
  const source = createPlainNode(registry, "mix_pool_1", "pool", "production");
  const targets = ["first", "second"].map(id => createPlainNode(registry, "udpipe_loader_1", id, "product"));
  const itemId = "item_liquid_xiranite";
  source.outputs.push({ itemId, perMinute: 12, storageGroupIds: ["shared_input_buffer"] });
  for (const sink of targets) sink.inputs.push({ itemId, perMinute: 6 });
  const network: PlannerNetwork = { request: fixture.request as BlueprintPlannerRequest, nodes: [source, ...targets],
    preferredGasCount: 0, slotLinks: [], initialSlots: [], baseSide: 2 };
  const placement = new PlannerPlacement(registry, 40, 1, 1, 1);
  placement.place(source, { x: 4, y: 8 });
  placement.place(targets[0]!, { x: 20, y: 8 });
  placement.place(targets[1]!, { x: 24, y: 8 });
  const wires = await wireProductionNetwork(registry, network, placement, () => {}, true);

  expect(network.nodes.map(node => node.entity.id)).toEqual(["pool", "first", "second"]);
  expect(wires).toHaveLength(2);
  expect(wires.map(wire => wire.source.groupIndex).sort()).toEqual([2, 3]);
  expect(wires.map(wire => [wire.source.entityId, wire.target.entityId, wire.perMinute, wire.itemIds]).sort())
    .toEqual([["pool", "first", 6, [itemId]], ["pool", "second", 6, [itemId]]]);
  const router = new PlannerRouter(registry, network.nodes.map(node => node.entity), wires.flatMap(wire => [wire.source, wire.target]),
    { minimumX: 0, minimumY: 0, maximumX: outline.width - 1, maximumY: outline.height - 1, escapeLength: 0 });
  for (const wire of wires) await router.connect(wire.source, wire.target, () => {}, wire.minimumCells);
  expect(router.routes).toHaveLength(2);
});
