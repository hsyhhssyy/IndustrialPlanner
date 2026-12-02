// @vitest-environment node
import { expect, it } from "vitest";
import type { WorldEntity } from "@/domain/document/world-document";
import type { GridPoint } from "@/domain/shared/grid";
import { createRegistryContract } from "@/registry";
import { type PlannerPort } from "@/blueprint-planner/geometry";
import { findPlannerRoutingBottleneck, verifyPlannerRoutingCut } from "@/blueprint-planner/routing-bottleneck";
import { PlannerRouter } from "@/blueprint-planner/router";

const bounds = { x: 0, y: 0, width: 7, height: 5 };
const routes = [
  { index: 12, source: { x: 1, y: 0 }, target: { x: 5, y: 0 } },
  { index: 4, source: { x: 5, y: 4 }, target: { x: 1, y: 4 } },
  { index: 21, source: { x: 1, y: 1 }, target: { x: 1, y: 3 } },
];
const openCell = (x: number, y: number) => x !== 3 || y === 2;

it("容量为一的无向桥边由两条反向同族需求共同跨越，局部需求不计入证明", () => {
  const cut = findPlannerRoutingBottleneck(bounds, "pipe", routes, openCell, () => {});
  expect(cut).toMatchObject({ kind: "pipe", wireIndices: [12, 4] });
  expect(cut!.edges).toHaveLength(1);
  const [left, right] = cut!.edges[0]!;
  expect([left.y, right.y]).toEqual([2, 2]);
  expect([left.x, right.x]).toContain(3);
  expect(Math.abs(left.x - right.x)).toBe(1);
});

it("打开次通道或移除其中一条跨桥需求后，不能继续用原容量证明排除摆位", () => {
  expect(findPlannerRoutingBottleneck(bounds, "pipe", routes, (x, y) => openCell(x, y) || x === 3 && y === 3, () => {}))
    .toBeUndefined();
  expect(findPlannerRoutingBottleneck(bounds, "pipe", [routes[0]!, routes[2]!], openCell, () => {})).toBeUndefined();
  expect(findPlannerRoutingBottleneck(bounds, "pipe", routes, x => x !== 3, () => {})).toBeUndefined();
});

function port(entityId: string, cell: GridPoint, direction: "input" | "output", edge: "EAST" | "WEST",
  kind: PlannerPort["kind"] = "pipe"): PlannerPort {
  return { entityId, groupIndex: 0, portIndex: 0, direction, edge, kind, cell,
    outside: { x: cell.x + (edge === "EAST" ? 1 : -1), y: cell.y } };
}

it("正式 Router 只计同族且实际占道的线路，开放外框不作容量证明", () => {
  const registry = createRegistryContract();
  const entities: WorldEntity[] = [0, 1, 3, 4].map(y => ({
    id: `wall-${y}`, definitionId: "pipe_straight_1x1", position: { x: 3, y }, rotation: 0, config: {}, tags: [],
  }));
  const first = { source: port("source-a", { x: 0, y: 0 }, "output", "EAST"),
    target: port("target-a", { x: 6, y: 0 }, "input", "WEST") };
  const second = { source: port("source-b", { x: 6, y: 4 }, "output", "WEST"),
    target: port("target-b", { x: 0, y: 4 }, "input", "EAST") };
  const direct = { source: port("direct-source", { x: 2, y: 2 }, "output", "EAST"),
    target: port("direct-target", { x: 3, y: 2 }, "input", "WEST") };
  const belt = { source: { ...second.source, kind: "belt" as const }, target: { ...second.target, kind: "belt" as const } };
  const scene = (wires: readonly { source: PlannerPort; target: PlannerPort }[], bounded = true) =>
    new PlannerRouter(registry, entities, wires.flatMap(wire => [wire.source, wire.target]), bounded
      ? { minimumX: 0, minimumY: 0, maximumX: 6, maximumY: 4, escapeLength: 0 }
      : { minimumX: 0, escapeLength: 0 });
  const both = [first, second];
  expect(scene(both).staticBottleneck(both, "pipe", () => {})).toMatchObject({ wireIndices: [0, 1] });
  const mixed = [first, belt];
  expect(scene(mixed).staticBottleneck(mixed, "pipe", () => {})).toBeUndefined();
  const adjacent = [first, direct];
  expect(scene(adjacent).staticBottleneck(adjacent, "pipe", () => {})).toBeUndefined();
  expect(scene(both, false).staticBottleneck(both, "pipe", () => {})).toBeUndefined();
});

it("两条获准通道不足以承载五条必跨同族线路，打开第三通道会撤销该证明", () => {
  const region = { x: 0, y: 0, width: 9, height: 7 };
  const entrances = [1, 2, 3, 4, 5].map(y => ({
    index: y, source: { x: y % 2 === 0 ? 7 : 1, y }, target: { x: y % 2 === 0 ? 1 : 7, y },
  }));
  const roomsConnectedByTwoEdges = (x: number, y: number) => x !== 4 || y === 1 || y === 5;
  const cut = findPlannerRoutingBottleneck(region, "pipe", entrances, roomsConnectedByTwoEdges, () => {});
  expect(cut).toMatchObject({ kind: "pipe", wireIndices: [1, 2, 3, 4, 5] });
  expect(cut!.edges).toHaveLength(2);
  const cellKey = (p: GridPoint) => `${p.x},${p.y}`;
  const edgeKey = (a: GridPoint, b: GridPoint) => [cellKey(a), cellKey(b)].sort().join("/");
  const disconnected = new Set(cut!.edges.map(([a, b]) => {
    expect(roomsConnectedByTwoEdges(a.x, a.y) && roomsConnectedByTwoEdges(b.x, b.y)).toBe(true);
    expect(Math.abs(a.x - b.x) + Math.abs(a.y - b.y)).toBe(1);
    return edgeKey(a, b);
  }));

  for (const { source, target } of entrances) {
    const reached = new Set([cellKey(source)]);
    const queue = [source];
    for (const point of queue) {
      const adjacent = [{ x: point.x - 1, y: point.y }, { x: point.x + 1, y: point.y },
        { x: point.x, y: point.y - 1 }, { x: point.x, y: point.y + 1 }];
      for (const next of adjacent) {
        if (next.x < 0 || next.x >= region.width || next.y < 0 || next.y >= region.height
          || !roomsConnectedByTwoEdges(next.x, next.y) || disconnected.has(edgeKey(point, next))
          || reached.has(cellKey(next))) continue;
        reached.add(cellKey(next));
        queue.push(next);
      }
    }
    expect(reached.has(cellKey(target))).toBe(false);
  }
  expect(verifyPlannerRoutingCut(region, "pipe", entrances, roomsConnectedByTwoEdges, cut!.edges, () => {})).toEqual(cut);
  const roomsConnectedByThreeEdges = (x: number, y: number) => roomsConnectedByTwoEdges(x, y) || x === 4 && y === 3;
  expect(verifyPlannerRoutingCut(region, "pipe", entrances, roomsConnectedByThreeEdges, cut!.edges, () => {})).toBeUndefined();
  expect(findPlannerRoutingBottleneck(region, "pipe", entrances, roomsConnectedByThreeEdges, () => {})).toBeUndefined();
});
