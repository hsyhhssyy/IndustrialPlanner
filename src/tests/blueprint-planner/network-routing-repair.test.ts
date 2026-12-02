// @vitest-environment node
import { expect, it } from "vitest";
import type { WorldEntity } from "@/domain/document/world-document";
import type { GridRotation } from "@/domain/shared/grid";
import { createRegistryContract } from "@/registry";
import { getPlannerPorts } from "@/blueprint-planner/geometry";
import { PlannerCandidateError, type PlannerWire } from "@/blueprint-planner/model";
import { negotiatePlannerRoutes } from "@/blueprint-planner/network-routing-repair";
import { PlannerRouter } from "@/blueprint-planner/router";
import type { PlannerSearchStatistics } from "@/blueprint-planner/search-types";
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
  const statistics: PlannerSearchStatistics = { seed: 0, evaluationLimit: 0, evaluations: 0,
    acceptedMoves: 0, routingAttempts: 0, initialWireLength: 0, finalWireLength: 0, outline };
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
      return { wires, order, prefix, blockedIndex: index, makeRouter, statistics };
    }
  }
  throw new Error("此固定路网应在第一次顺序布线时报告冲突");
}

it("固定路网首扫冲突后重放合法前缀，在有限新搜索内完成全部原线路", async () => {
  const { wires, order, prefix, blockedIndex, makeRouter, statistics } = await prepareBlockedPrefix();
  const retained = structuredClone(prefix.routes);
  expect(prefix.staticBottleneck(wires, "pipe", () => {})).toBeUndefined();
  expect(prefix.staticBottleneck(wires, "belt", () => {})).toBeUndefined();
  const requested: number[] = [];
  const routers: PlannerRouter[] = [];
  const repair = await negotiatePlannerRoutes(wires, order, prefix, blockedIndex, history => {
    const router = makeRouter(history);
    routers.push(router);
    return router;
  }, () => {}, index => requested.push(index), statistics);

  expect(repair.failure).toBeUndefined();
  expect(repair.router.routes).toHaveLength(wires.length);
  expect(requested.length).toBeGreaterThan(0);
  expect(requested.length).toBeLessThanOrEqual(wires.length * 2);
  expect(prefix.routes).toEqual(retained);
  const counts = statistics.routingByScope!.negotiation!;
  expect(statistics.routingAttempts).toBe(routers.length);
  expect(counts.attempts).toBe(routers.length);
  expect(counts.fullyRouted).toBe(routers.filter(router => router.routes.length === wires.length).length);
  expect(counts.blocked + counts.interrupted).toBe(routers.filter(router => router.routes.length < wires.length).length);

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
  const { wires, order, prefix, blockedIndex, makeRouter, statistics } = await prepareBlockedPrefix();
  const abort = new AbortController();
  const cancellation = new DOMException("测试暂停", "AbortError");
  let opened = 0;
  let interrupted = 0;
  await expect(negotiatePlannerRoutes(wires, order, prefix, blockedIndex, history => {
    opened++;
    return makeRouter(history);
  }, () => abort.signal.throwIfAborted(), () => {
    interrupted++;
    abort.abort(cancellation);
  }, statistics)).rejects.toBe(cancellation);
  expect(interrupted).toBeGreaterThan(0);
  expect(statistics.routingByScope?.negotiation).toMatchObject({ attempts: opened, interrupted });
});

it("协商用尽单线搜索额度时，本轮尚未检查的线路不计为阻断", async () => {
  const { wires, order, prefix, blockedIndex, makeRouter, statistics } = await prepareBlockedPrefix();
  const conflict = prefix.conflicts.entries().next().value!;
  const controlledWire = order.findLast(index => index !== blockedIndex)!;
  const observations: Array<{ router: PlannerRouter; searched: number[]; errors: Set<number> }> = [];
  const replay = await negotiatePlannerRoutes(wires, order, prefix, blockedIndex, history => {
    const router = makeRouter(history);
    const observation: (typeof observations)[number] = { router, searched: [], errors: new Set<number>() };
    observations.push(observation);
    // 指定线路需要优先铺设，排在已铺线路之后时会遇到动态阻挡。
    router.reuse = () => false;
    router.connect = async (source, target) => {
      const index = observation.searched.at(-1)!;
      if (index === controlledWire && router.routes.length > 0) {
        observation.errors.add(index);
        router.conflicts.set(...conflict);
        throw new PlannerCandidateError("指定线路受动态阻挡");
      }
      router.routes.push({ source: source.entityId, target: target.entityId,
        sourcePort: `${source.entityId}/${source.groupIndex}/${source.portIndex}`,
        targetPort: `${target.entityId}/${target.groupIndex}/${target.portIndex}`,
        sourceEdge: source.edge, targetEdge: target.edge, cells: [], turns: 0 });
      return 0;
    };
    return router;
  }, () => {}, index => observations.at(-1)!.searched.push(index), statistics);
  const completed = observations.filter(({ router }) => router.routes.length === wires.length);
  const blocked = observations.filter(({ router, errors, searched }, index) => router.routes.length < wires.length
    && (errors.size > 0 || index === 0 && !searched.includes(blockedIndex)));
  expect(statistics.routingAttempts).toBe(observations.length);
  expect(statistics.routingByScope?.negotiation).toEqual({
    attempts: observations.length,
    fullyRouted: completed.length,
    blocked: blocked.length,
    interrupted: observations.length - completed.length - blocked.length,
  });
  if (replay.failure) {
    const result = observations.find(({ router }) => router === replay.router);
    expect(result?.errors.has(replay.failure.index) || replay.failure.index === blockedIndex).toBe(true);
  } else {
    expect(completed.some(({ router }) => router === replay.router)).toBe(true);
  }
});
