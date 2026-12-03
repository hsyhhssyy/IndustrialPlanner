// @vitest-environment node
import { expect, it } from "vitest";
import { createRegistryContract } from "@/registry";
import { createBlueprintDocument } from "@/domain/document/blueprint-document";
import type { GridEdge, GridPoint, GridRotation } from "@/domain/shared/grid";
import { admissionBufferEdits, measureAdmissionBuffer } from "@/blueprint-planner/delivery-admissions";
import type { PlannerCandidate } from "@/blueprint-planner/candidate";
import { earlyConvergerEdits } from "@/blueprint-planner/delivery-convergers";
import { getPlannerPorts, ROTATIONS, type PlannerPort } from "@/blueprint-planner/geometry";
import { routeDeliveryGroup, type DeliveryLayout, type DeliveryLine } from "@/blueprint-planner/delivery-routing";
import type { PlannerNode } from "@/blueprint-planner/model";
import { createPlainNode } from "@/blueprint-planner/placement";
import { capturePlannerSeed } from "@/blueprint-planner/search-seed";
import { straightenVerifiedDelivery } from "@/blueprint-planner/delivery-straightening";
import { auditPlannerSupply } from "@/blueprint-planner/supply-audit";
import { restrictPort } from "@/blueprint-planner/wiring";
import { PlannerBatchSession } from "@/scripts/eda/planner-runner";
import { readPlanningInput } from "@/scripts/eda/planning-input";
import { DEFAULT_BLUEPRINT_OPTIMIZATIONS } from "@/shared/planner-task";
import production from "@/scripts/eda/examples/pyrrolite-nugget.json";

const registry = createRegistryContract();
const request = readPlanningInput(registry, production.request);
const water = "item_liquid_water";
const acid = "item_liquid_acid";
const ore = "item_copper_ore";

function device(id: string, definitionId: string, x: number, y: number, rotation: GridRotation): PlannerNode {
  const node = createPlainNode(registry, definitionId, id, "logistics");
  node.entity.position = { x, y };
  node.entity.rotation = rotation;
  return node;
}

function port(node: PlannerNode, direction: PlannerPort["direction"], edge: GridEdge): PlannerPort {
  const match = getPlannerPorts(registry, node.entity, node.definition, direction).find((candidate) => candidate.edge === edge);
  if (!match) throw new Error(`${node.entity.id} 缺少 ${edge} ${direction} 端口`);
  return match;
}

function terminal(id: string, direction: PlannerPort["direction"], edge: GridEdge, x: number, y: number, kind = "pipe"): PlannerNode {
  const definitionId = kind === "belt"
    ? direction === "output" ? "unloader_1" : "loader_1"
    : direction === "output" ? "udpipe_unloader_1" : "udpipe_loader_1";
  const node = createPlainNode(registry, definitionId, id, direction === "output" ? "supply" : "product");
  for (const rotation of ROTATIONS) {
    node.entity.rotation = rotation;
    const candidate = getPlannerPorts(registry, node.entity, node.definition, direction).find((entry) => entry.edge === edge);
    if (candidate) {
      node.entity.position = { x: x - candidate.cell.x, y: y - candidate.cell.y };
      return node;
    }
  }
  throw new Error(`${id} 无法朝 ${edge} ${direction}`);
}

function metered(id: string, x: number, y: number, kind = "pipe"): PlannerNode {
  const node = device(id, kind === "belt" ? "log_admission" : "pipe_admission", x, y, 270);
  const input = port(node, "input", "WEST");
  node.entity.config[`portGroups[${input.groupIndex}].ports[${input.portIndex}].admissionRule`] = {
    itemId: kind === "belt" ? ore : water, limit: null, perMinuteLimit: 18,
  };
  return node;
}

function line(
  source: PlannerPort, target: PlannerPort, cells: readonly GridPoint[], itemId = water, perMinute = 18,
): DeliveryLine {
  return { wire: { source, target, itemIds: [itemId], perMinute }, cells };
}

function row(y: number, from: number, to: number): GridPoint[] {
  return Array.from({ length: Math.abs(to - from) + 1 }, (_, index) => ({
    x: from + index * (to < from ? -1 : 1), y,
  }));
}

function column(x: number, from: number, to: number): GridPoint[] {
  return row(x, from, to).map(({ x: y, y: columnX }) => ({ x: columnX, y }));
}

function layoutOf(nodes: PlannerNode[], lines: DeliveryLine[]): DeliveryLayout {
  return { network: { request, nodes, slotLinks: [], initialSlots: [], preferredGasCount: 0 }, lines };
}

function audit(layout: DeliveryLayout) {
  const router = routeDeliveryGroup(registry, layout, [], 30, 20, [], () => true);
  expect(router).not.toBeNull();
  return auditPlannerSupply(registry, layout.network, layout.lines.map(({ wire }) => wire), router!.routes);
}

it.each([
  { label: "三格和十格均可交付时，先选三格", sinkX: 17, after: 3 },
  { label: "直供只余一格落点时，从一格改善到两格", sinkX: 9, after: 2 },
  { label: "直供没有下游落点时，维持原来的合格布局", sinkX: 8, after: null },
])("18/min 准入口规则：$label", ({ sinkX, after }) => {
  const source = terminal("source", "output", "EAST", 5, 6, "belt");
  const admission = metered("admission", 7, 6, "belt");
  const sink = terminal("sink", "input", "WEST", sinkX, 6, "belt");
  const layout = layoutOf([source, admission, sink], [
    line(port(source, "output", "EAST"), port(admission, "input", "WEST"), row(6, 6, 6), ore),
    line(port(admission, "output", "EAST"), port(sink, "input", "WEST"), sinkX === 8 ? [] : row(6, 8, sinkX - 1), ore),
  ]);
  expect(measureAdmissionBuffer(registry, layout, admission.entity.id)).toBe(1);
  expect(() => audit(layout)).not.toThrow();
  const edits = [...admissionBufferEdits(registry, layout, admission.entity.id)];
  if (after === null) {
    expect(edits).toHaveLength(0);
    return;
  }
  const first = edits[0]!.layout;
  expect(measureAdmissionBuffer(registry, first, admission.entity.id)).toBe(after);
  expect(first.network.nodes.find((node) => node.entity.id === admission.entity.id)?.entity.position).toEqual({ x: 6 + after, y: 6 });
  expect(() => audit(first)).not.toThrow();
  if (sinkX === 17) {
    const far = edits.find((edit) => measureAdmissionBuffer(registry, edit.layout, admission.entity.id) === 10);
    expect(far).toBeDefined();
    expect(() => audit(far!.layout)).not.toThrow();
    const linked = {
      ...layout,
      network: { ...layout.network, initialSlots: [
        { entityId: admission.entity.id, storageGroupId: "item_buffer", slotId: "slot", itemType: ore, count: 1, ignoreStock: false },
      ] },
    };
    expect([...admissionBufferEdits(registry, linked, admission.entity.id)]).toHaveLength(0);
  }
});

it("分流器硬审计仅计算同轴的显式桥格，恰好三格不移动，只有两格拒绝", () => {
  const splitter = device("splitter", "pipe_splitter", 5, 6, 270);
  const bridge = device("bridge", "pipe_connector", 7, 6, 0);
  const otherSource = terminal("other-source", "output", "SOUTH", 7, 3);
  const otherSink = terminal("other-sink", "input", "NORTH", 7, 11);
  const sink = terminal("sink", "input", "WEST", 15, 6);
  const makeLayout = (admissionX: 8 | 9) => {
    const admission = metered("admission", admissionX, 6);
    return layoutOf([splitter, bridge, otherSource, otherSink, sink, admission], [
      line(port(splitter, "output", "EAST"), port(bridge, "input", "WEST"), row(6, 6, 6)),
      line(port(bridge, "output", "EAST"), port(admission, "input", "WEST"), admissionX === 8 ? [] : row(6, 8, 8)),
      line(port(admission, "output", "EAST"), port(sink, "input", "WEST"), row(6, admissionX + 1, 14)),
      line(port(otherSource, "output", "SOUTH"), port(bridge, "input", "NORTH"), column(7, 4, 5), acid),
      line(port(bridge, "output", "SOUTH"), port(otherSink, "input", "NORTH"), column(7, 7, 10), acid),
    ]);
  };
  const enough = makeLayout(9);
  expect(measureAdmissionBuffer(registry, enough, "admission")).toBe(3);
  expect(audit(enough).bufferedAdmissions).toBe(1);
  expect([...admissionBufferEdits(registry, enough, "admission")]).toHaveLength(0);
  const short = makeLayout(8);
  expect(measureAdmissionBuffer(registry, short, "admission")).toBe(2);
  expect(() => audit(short)).toThrow(/仅 2 格，至少需要 3 格/);
});

it("上游汇流按最短实际来源路径决定是否后移准入口", () => {
  const near = terminal("near", "output", "SOUTH", 10, 4);
  const far = terminal("far", "output", "EAST", 5, 6);
  const merger = device("merger", "pipe_converger", 10, 6, 270);
  const admission = metered("admission", 12, 6);
  const sink = terminal("sink", "input", "WEST", 16, 6);
  const layout = layoutOf([near, far, merger, admission, sink], [
    line(port(near, "output", "SOUTH"), port(merger, "input", "NORTH"), column(10, 5, 5), water, 9),
    line(port(far, "output", "EAST"), port(merger, "input", "WEST"), row(6, 6, 9), water, 9),
    line(port(merger, "output", "EAST"), port(admission, "input", "WEST"), row(6, 11, 11)),
    line(port(admission, "output", "EAST"), port(sink, "input", "WEST"), row(6, 13, 15)),
  ]);
  expect(measureAdmissionBuffer(registry, layout, admission.entity.id)).toBe(2);
  const first = [...admissionBufferEdits(registry, layout, admission.entity.id)][0]!.layout;
  expect(first.network.nodes.find((node) => node.entity.id === admission.entity.id)?.entity.position).toEqual({ x: 13, y: 6 });
  expect(measureAdmissionBuffer(registry, first, admission.entity.id)).toBe(3);
  expect(() => audit(first)).not.toThrow();
});

function crossing(variant: "positive" | "different-item" | "different-merger" | "splitter" | "capacity" | "protected" | "third-input") {
  const north = terminal("north", "output", "SOUTH", 10, 5);
  const east = terminal("east", "output", "WEST", 12, 7);
  const merger = device("merger", "pipe_converger", 10, 11, 270);
  const sink = terminal("sink", "input", "WEST", 12, 11);
  const westIn = port(merger, "input", "WEST");
  const northIn = port(merger, "input", "NORTH");
  const out = port(merger, "output", "EAST");
  const eastItem = variant === "different-item" ? acid : water;
  const rate = variant === "capacity" ? 66 : 18;
  restrictPort(registry, merger, northIn, [water]);
  restrictPort(registry, merger, westIn, [eastItem]);
  restrictPort(registry, merger, out, eastItem === water ? [water] : [water, eastItem]);
  const southIn = port(merger, "input", "SOUTH");
  restrictPort(registry, merger, southIn, []);
  const nodes = [north, east, merger, sink];
  const lines = [
    line(port(north, "output", "SOUTH"), northIn, column(10, 6, 10), water, rate),
    line(out, port(sink, "input", "WEST"), row(11, 11, 11), water, rate * 2),
  ];
  const eastOut = port(east, "output", "WEST");
  const crossingRow = row(7, 11, 9);
  if (variant === "different-merger") {
    const other = device("other-merger", "pipe_converger", 8, 11, 0);
    const otherSink = terminal("other-sink", "input", "NORTH", 8, 13);
    nodes.push(other, otherSink);
    lines.push(line(eastOut, port(other, "input", "EAST"), [...crossingRow, ...column(9, 8, 11)]),
      line(port(other, "output", "SOUTH"), port(otherSink, "input", "NORTH"), column(8, 12, 12)));
  } else if (variant === "splitter") {
    const splitter = device("splitter", "pipe_splitter", 9, 9, 0);
    const branchSink = terminal("branch-sink", "input", "EAST", 7, 9);
    nodes.push(splitter, branchSink);
    lines.push(line(eastOut, port(splitter, "input", "NORTH"), [...crossingRow, ...column(9, 8, 8)]),
      line(port(splitter, "output", "SOUTH"), westIn, column(9, 10, 11), water, 9),
      line(port(splitter, "output", "WEST"), port(branchSink, "input", "EAST"), row(9, 8, 8), water, 9));
  } else {
    lines.push(line(eastOut, westIn, [...crossingRow, ...column(9, 8, 11)], eastItem, rate));
  }
  if (variant === "protected") merger.entity.tags.push("保留汇流位置");
  if (variant === "third-input") {
    const south = terminal("south", "output", "NORTH", 10, 14);
    nodes.push(south);
    restrictPort(registry, merger, southIn, [water]);
    lines[1] = line(out, port(sink, "input", "WEST"), row(11, 11, 11), water, 54);
    lines.push(line(port(south, "output", "NORTH"), southIn, column(10, 12, 13).reverse()));
  }
  return layoutOf(nodes, lines);
}

it.each([
  { variant: "different-item", label: "桥上两路物料不同" },
  { variant: "different-merger", label: "桥上两路通往不同汇流器" },
  { variant: "splitter", label: "桥尾段有第三方分支" },
  { variant: "capacity", label: "合计流量超过主管运力" },
  { variant: "protected", label: "原汇流器受手动标记保护" },
] as const)("保持不能安全提前汇流的布局：$label", ({ variant }) => {
  const layout = crossing(variant);
  expect(() => audit(layout)).not.toThrow();
  expect([...earlyConvergerEdits(registry, layout)]).toHaveLength(0);
});

it.each(["positive", "third-input"] as const)("提前汇流按原位置的有效入口处理单入或保留第三路（%s）", (variant) => {
  const layout = crossing(variant);
  expect(() => audit(layout)).not.toThrow();
  const edit = [...earlyConvergerEdits(registry, layout)][0]!;
  expect(edit).toBeDefined();
  const early = edit.layout.network.nodes.find((node) => node.entity.position.x === 10 && node.entity.position.y === 7);
  expect(early?.definition.id).toBe("pipe_converger");
  const trunk = edit.layout.lines.find(({ wire }) => wire.source.entityId === early?.entity.id);
  expect(trunk?.wire.perMinute).toBe(36);
  const routed = routeDeliveryGroup(registry, edit.layout, [], 30, 20, edit.changed, () => true);
  expect(routed).not.toBeNull();
  expect(routed!.entities.some((entity) => entity.definitionId === "pipe_connector")).toBe(false);
  if (variant === "third-input") {
    expect(edit.layout.network.nodes.find((node) => node.entity.id === "merger")?.definition.id).toBe("pipe_converger");
    expect(edit.layout.lines.filter(({ wire }) => wire.target.entityId === "merger").map(({ wire }) => wire.source.entityId))
      .toEqual(expect.arrayContaining([early!.entity.id, "south"]));
  } else {
    const bend = routed!.entities.find((entity) => entity.position.x === 10 && entity.position.y === 11);
    expect(bend).toMatchObject({ definitionId: "pipe_turn_ccw_1x1", rotation: 0 });
  }
});

it("原图只有授权重建物流后才能提前汇流，关闭换线仍保留同一供料端点", () => {
  const layout = crossing("positive");
  const router = routeDeliveryGroup(registry, layout, [], 30, 20, [], () => true);
  expect(router).not.toBeNull();
  const entities = [...layout.network.nodes.map((node) => node.entity), ...router!.entities];
  const blueprint = createBlueprintDocument({
    name: "同料交叉",
    baseId: request.plan.sourceBaseId,
    initialGridPoint: { x: 0, y: 0 },
    entities: Object.fromEntries(entities.map((entity) => [entity.id, entity])),
    entityOrder: entities.map((entity) => entity.id),
    slotLinks: [],
  });
  const original = (rebuildLogistics: boolean): DeliveryLayout => ({
    ...layout,
    network: {
      ...layout.network,
      request: {
        ...request,
        blueprintSource: { blueprint, boundaries: [], activeActivityIds: [] },
        options: { ...request.options, blueprintOptimizations: { ...DEFAULT_BLUEPRINT_OPTIMIZATIONS, rebuildLogistics } },
      },
    },
  });
  expect([...earlyConvergerEdits(registry, original(false))]).toHaveLength(0);
  const edit = [...earlyConvergerEdits(registry, original(true))][0]!;
  expect(edit).toBeDefined();
  const routes = edit.layout.lines.map(({ wire }) => wire);
  expect(routes.map((wire) => wire.source.entityId)).toEqual(expect.arrayContaining(["north", "east"]));
  expect(routes.filter((wire) => wire.target.entityId === "sink")).toHaveLength(1);
});

it.each(["完整规则", "点路径覆盖"])("6.1/min 的不筛物料准入口仍需两格（%s）", (encoding) => {
  const splitter = device("splitter", "pipe_splitter", 5, 6, 270);
  const admission = metered("admission", 7, 6);
  const sink = terminal("sink", "input", "WEST", 9, 6);
  const input = port(admission, "input", "WEST");
  const path = `portGroups[${input.groupIndex}].ports[${input.portIndex}].admissionRule`;
  admission.entity.config[path] = { itemId: null, limit: null, perMinuteLimit: encoding === "完整规则" ? 6.1 : null };
  if (encoding === "点路径覆盖") admission.entity.config[`${path}.perMinuteLimit`] = 6.1;
  const layout = layoutOf([splitter, admission, sink], [
    line(port(splitter, "output", "EAST"), input, row(6, 6, 6), water, 6.1),
    line(port(admission, "output", "EAST"), port(sink, "input", "WEST"), row(6, 8, 8), water, 6.1),
  ]);
  expect(() => audit(layout)).toThrow(/仅 1 格，至少需要 2 格/);
  const edit = [...admissionBufferEdits(registry, layout, admission.entity.id)][0]!;
  expect(edit).toBeDefined();
  expect(measureAdmissionBuffer(registry, edit.layout, admission.entity.id)).toBe(2);
  expect(audit(edit.layout).bufferedAdmissions).toBe(1);
});

it.each([
  { label: "缩短后仍够用", limit: 30, detourAtSplitter: true, entersVerification: true },
  { label: "原有短支路没改动", limit: 60, detourAtSplitter: false, entersVerification: true },
  { label: "缩短已不足的原有支路", limit: 60, detourAtSplitter: true, entersVerification: false },
])("原图交付复核分流硬间距：$label", async ({ limit, detourAtSplitter, entersVerification }) => {
  const source = terminal("source", "output", "EAST", 3, 8);
  const splitter = device("splitter", "pipe_splitter", 5, 8, 270);
  const admission = metered("admission", 11, 8);
  const sink = terminal("sink", "input", "WEST", 14, 8);
  const inlet = port(admission, "input", "WEST");
  admission.entity.config[`portGroups[${inlet.groupIndex}].ports[${inlet.portIndex}].admissionRule`] = {
    itemId: water, limit: null, perMinuteLimit: limit,
  };
  const lines = [
    line(port(source, "output", "EAST"), port(splitter, "input", "WEST"), row(8, 4, 4)),
    line(port(splitter, "output", "EAST"), inlet, detourAtSplitter
      ? [...row(8, 6, 7), ...row(7, 7, 9), ...row(8, 9, 10)] : row(8, 6, 10)),
    line(port(admission, "output", "EAST"), port(sink, "input", "WEST"), row(8, 12, 13)),
  ];
  const nodes = [source, splitter, admission, sink];
  if (!detourAtSplitter) {
    const otherSource = terminal("other-source", "output", "EAST", 5, 14);
    const otherSink = terminal("other-sink", "input", "WEST", 12, 14);
    nodes.push(otherSource, otherSink);
    lines.push(line(port(otherSource, "output", "EAST"), port(otherSink, "input", "WEST"),
      [...row(14, 6, 7), ...row(13, 7, 10), ...row(14, 10, 11)]));
  }
  const layout = layoutOf(nodes, lines);
  const width = 20, height = 18;
  const router = routeDeliveryGroup(registry, layout, [], width, height, [], () => true)!;
  expect(router).not.toBeNull();
  const entities = [...nodes.map((node) => node.entity), ...router.entities];
  const blueprint = createBlueprintDocument({
    name: "原图分流间距",
    baseId: request.plan.sourceBaseId,
    initialGridPoint: { x: 0, y: 0 },
    entities: Object.fromEntries(entities.map((entity) => [entity.id, entity])),
    entityOrder: entities.map((entity) => entity.id),
    slotLinks: [],
  });
  const original = {
    ...request,
    plan: { ...request.plan, targets: [] },
    options: { ...request.options, blueprintOptimizations: DEFAULT_BLUEPRINT_OPTIMIZATIONS },
    blueprintSource: { blueprint, boundaries: [], activeActivityIds: [] },
  };
  const outline = { width, height, baseSide: 2 as const };
  const seed = capturePlannerSeed(original, { ...layout.network, request: original }, lines.map(({ wire }) => wire), router.routes, width, height);
  const candidate: PlannerCandidate = {
    seed,
    metrics: { width, height, area: width * height, score: width * height, entityCount: entities.length,
      productionDeviceCount: 0, additionalGasDiffuserCount: 0, gasDiffuserCount: 0 },
    search: { seed: 0, evaluationLimit: 0, evaluations: 0, acceptedMoves: 0, routingAttempts: 0,
      initialWireLength: 0, finalWireLength: 0, outline },
    connections: [],
    supplyAudit: { operatingLimits: [], bufferedAdmissions: 0, splitterCount: 1 },
    execution: {
      blueprint, activeActivityIds: [], engine: { kind: "factorio-dense", ticksPerSecond: 2 },
      scene: { externalEntities: [], externalSlotLinks: [], initialSlots: [], powerMode: "infinite" },
      warmupSeconds: 0, observationSeconds: 1, inventorySampleCount: 2, maxWallTimeMs: 20000, probes: [],
    },
  };
  const session = new PlannerBatchSession();
  try {
    const report = await session.simulation.actions.runBlueprint(candidate.execution);
    expect(report.status).toBe("completed");
    const attempts: PlannerCandidate[] = [];
    const result = await straightenVerifiedDelivery(registry, original, { candidate, report }, async (next) => {
      attempts.push(next);
      throw new Error("停止复验");
    }, () => attempts.length > 0);
    expect(attempts.length > 0).toBe(entersVerification);
    if (entersVerification) {
      expect(attempts[0]?.seed?.routes.find((route) => route.target === "admission")?.cells).toHaveLength(5);
    } else {
      expect(result.candidate.search.straightening?.lastRejection).toMatch(/分流器到准入口仅 5 格，至少需要 10 格/);
    }
    expect(result.candidate.execution.blueprint).toBe(blueprint);
    expect(result.report).toBe(report);
  } finally {
    await session.dispose();
  }
});
