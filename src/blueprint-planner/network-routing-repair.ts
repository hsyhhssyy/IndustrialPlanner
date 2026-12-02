import { PlannerCandidateError, type PlannerWire } from "./model";
import type { PlannerRouter } from "./router";
import { startPlannerRouting } from "./search-diagnostics";
import type { PlannerSearchStatistics } from "./search-types";

interface RoutingFailure {
  readonly index: number;
  readonly blockers: ReadonlySet<string>;
}

const plannerRouteId = (sourcePort: string, targetPort: string): string => `${sourcePort}>${targetPort}`;

function plannerWireRouteId(wire: PlannerWire): string {
  const { source, target } = wire;
  return plannerRouteId(`${source.entityId}/${source.groupIndex}/${source.portIndex}`,
    `${target.entityId}/${target.groupIndex}/${target.portIndex}`);
}

/** 从仍合法的首轮前缀继续同一布局，后续每轮只清退本轮首条失败线路的阻挡者。 */
export async function negotiatePlannerRoutes(
  wires: readonly PlannerWire[],
  order: readonly number[],
  prefix: PlannerRouter,
  blockedIndex: number,
  makeRouter: (history: ReadonlyMap<string, number>) => PlannerRouter,
  checkBudget: () => void,
  reportWire: (index: number) => void,
  statistics?: PlannerSearchStatistics,
): Promise<{ readonly router: PlannerRouter; readonly failure?: RoutingFailure }> {
  const history = new Map<string, number>();
  const indexByRoute = new Map(wires.map((wire, index) => [plannerWireRouteId(wire), index]));
  const diagnose = (router: PlannerRouter, index: number): RoutingFailure => {
    for (const [route, cells] of router.conflicts) for (const cell of cells) {
      const key = `${route}|${cell}`;
      history.set(key, (history.get(key) ?? 0) + 3);
    }
    return { index, blockers: new Set(router.conflicts.keys()) };
  };
  const firstFailure = diagnose(prefix, blockedIndex);
  let retained = prefix;
  let best = { router: prefix, failure: firstFailure };
  let previousFailure: RoutingFailure | undefined;
  let routeOrder = [...order];
  // 限制额外单线搜索次数，重复使用已验路径仅支付重放成本。
  let remaining = 2 * wires.length;
  let sweepsWithoutProgress = 0;
  for (let sweep = 0; sweep < 6 && remaining > 0; sweep++) {
    checkBudget();
    const finishRouting = statistics && startPlannerRouting(statistics, "negotiation");
    const router = makeRouter(history);
    const replayed = new Set<number>();
    for (const route of retained.routes) {
      checkBudget();
      const routeId = plannerRouteId(route.sourcePort, route.targetPort);
      if (previousFailure?.blockers.has(routeId)) continue;
      const index = indexByRoute.get(routeId);
      if (index === undefined) continue;
      const wire = wires[index]!;
      if (router.reuse(wire.source, wire.target, route.cells, wire.minimumCells)) replayed.add(index);
    }
    let failure = sweep === 0 ? firstFailure : undefined;
    let staticallyBlocked = false;
    for (const index of routeOrder) {
      if (replayed.has(index) || sweep === 0 && index === blockedIndex) continue;
      if (remaining === 0) break;
      const wire = wires[index]!;
      checkBudget();
      reportWire(index);
      remaining--;
      try {
        await router.connect(wire.source, wire.target, checkBudget, wire.minimumCells);
      } catch (error) {
        if (!(error instanceof PlannerCandidateError)) throw error;
        const blocked = diagnose(router, index);
        failure ??= blocked;
        staticallyBlocked ||= blocked.blockers.size === 0;
      }
    }
    const routed = router.routes.length === wires.length;
    if (routed) {
      finishRouting?.("fullyRouted");
      return { router };
    }
    if (!failure) break;
    finishRouting?.("blocked");
    if (router.routes.length > best.router.routes.length) {
      best = { router, failure };
      sweepsWithoutProgress = 0;
    } else {
      sweepsWithoutProgress++;
    }
    if (staticallyBlocked || sweepsWithoutProgress >= 2) break;
    retained = router;
    previousFailure = failure;
    routeOrder = [failure.index, ...routeOrder.filter(index => index !== failure.index)];
  }
  return best;
}
