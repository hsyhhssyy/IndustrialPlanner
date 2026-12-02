// @vitest-environment node
import { expect, it } from "vitest";
import type { WorldEntity } from "@/domain/document/world-document";
import type { GridRotation } from "@/domain/shared/grid";
import { createRegistryContract } from "@/registry";
import { getPlannerPorts } from "@/blueprint-planner/geometry";
import { PlannerCandidateError, type PlannerWire } from "@/blueprint-planner/model";
import { negotiatePlannerRoutes } from "@/blueprint-planner/network-routing-repair";
import { PlannerRouter } from "@/blueprint-planner/router";
import fixture from "./fixtures/network-routing-prefix-conflict.json";

async function prepareBlockedPrefix() {
  const registry = createRegistryContract();
  const entities: WorldEntity[] = fixture.entities.map(entity => ({
    ...entity, rotation: entity.rotation as GridRotation, config: {}, tags: [],
  }));
  const byId = new Map(entities.map(entity => [entity.id, entity]));
  const resolvePort = (reference: typeof fixture.wires[number]["source"], direction: "input" | "output") => {
    const entity = byId.get(reference.entityId)!;
    const definition = registry.queries.findEntityDefinition(entity.definitionId)!;
    return getPlannerPorts(registry, entity, definition, direction).find(port =>
      port.groupIndex === reference.groupIndex && port.portIndex === reference.portIndex)!;
  };
  const wires: PlannerWire[] = fixture.wires.map(wire => ({
    ...wire, source: resolvePort(wire.source, "output"), target: resolvePort(wire.target, "input"),
  }));
  const { outline } = fixture;
  const ports = wires.flatMap(wire => [wire.source, wire.target]);
  const makeRouter = (history?: ReadonlyMap<string, number>) =>
    new PlannerRouter(registry, entities, ports, {
      minimumX: 0, minimumY: 0, maximumX: outline.width - 1, maximumY: outline.height - 1, escapeLength: 0, history,
    });
  const length = (wire: PlannerWire) =>
    Math.abs(wire.source.outside.x - wire.target.outside.x) + Math.abs(wire.source.outside.y - wire.target.outside.y);
  const order = wires.map((_, index) => index).sort((left, right) => length(wires[left]!) - length(wires[right]!));
  const prefix = makeRouter();
  for (const index of order) {
    const wire = wires[index]!;
    try {
      await prefix.connect(wire.source, wire.target, () => {}, wire.minimumCells);
    } catch (error) {
      if (!(error instanceof PlannerCandidateError)) throw error;
      expect(prefix.routes.length).toBeGreaterThan(0);
      expect(prefix.conflicts.size).toBeGreaterThan(0);
      return { wires, order, prefix, blockedIndex: index, makeRouter };
    }
  }
  throw new Error("此固定路网应在第一次顺序布线时报告冲突");
}

it("固定路网首扫冲突后重放合法前缀，在有限新搜索内完成全部原线路", async () => {
  const { wires, order, prefix, blockedIndex, makeRouter } = await prepareBlockedPrefix();
  const retained = structuredClone(prefix.routes);
  expect(prefix.staticBottleneck(wires, "pipe", () => {})).toBeUndefined();
  expect(prefix.staticBottleneck(wires, "belt", () => {})).toBeUndefined();
  const requested: number[] = [];
  const repair = await negotiatePlannerRoutes(wires, order, prefix, blockedIndex, makeRouter, () => {}, index => requested.push(index));

  expect(repair.failure).toBeUndefined();
  expect(repair.router.routes).toHaveLength(wires.length);
  expect(requested.length).toBeGreaterThan(0);
  expect(requested.length).toBeLessThanOrEqual(wires.length * 2);
  expect(prefix.routes).toEqual(retained);

  const replay = makeRouter();
  for (const route of repair.router.routes) {
    const wire = wires.find(candidate =>
      route.sourcePort === `${candidate.source.entityId}/${candidate.source.groupIndex}/${candidate.source.portIndex}`
      && route.targetPort === `${candidate.target.entityId}/${candidate.target.groupIndex}/${candidate.target.portIndex}`);
    expect(wire).toBeDefined();
    expect(replay.reuse(wire!.source, wire!.target, route.cells, wire!.minimumCells)).toBe(true);
  }
  expect(replay.routes).toEqual(repair.router.routes);
});

it("固定网部分线路保留时，补线中的用户取消原样传回", async () => {
  const { wires, order, prefix, blockedIndex, makeRouter } = await prepareBlockedPrefix();
  const abort = new AbortController();
  const cancellation = new DOMException("测试暂停", "AbortError");
  await expect(negotiatePlannerRoutes(wires, order, prefix, blockedIndex, makeRouter,
    () => abort.signal.throwIfAborted(), () => abort.abort(cancellation))).rejects.toBe(cancellation);
});
