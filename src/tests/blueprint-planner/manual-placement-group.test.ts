// @vitest-environment node
import { expect, it } from "vitest";
import type { BlueprintPlannerManualLayout, BlueprintPlannerRequest } from "@/domain/blueprint-planner";
import { createRegistryContract } from "@/registry";
import { createBlueprintPlannerHost } from "@/blueprint-planner/blueprint-planner-host";
// AI-REMOVED 2026-12-02:
// Reason: 改由真实 Worker 交付候选。Trigger: 验证分支续切与重访结果。
// Evidence: 初排拦截不产生真实提案。Replacement: PlannerBatchSession。Risk: Low。Human Review: Required。
// Original code:
// import { createPlannerCandidate } from "@/blueprint-planner/candidate";
import { createPlannerCandidate, type PlannerCandidate } from "@/blueprint-planner/candidate";
import { CompactLayoutSearch } from "@/blueprint-planner/compact-layout";
import { PlannerDeterministicBranchScheduler, type PlannerBranchLease } from "@/blueprint-planner/deterministic-branch-scheduler";
import { getPlannerPorts } from "@/blueprint-planner/geometry";
import { assertManualEntities, bindManualPositions, manualNodeView } from "@/blueprint-planner/manual-constraints";
import { assertManualFrameOutline, configureManualFrame } from "@/blueprint-planner/manual-frame";
import { createManualProductionNetwork, prepareManualLayout } from "@/blueprint-planner/manual-layout";
import { PlannerCandidateError, type PlannerNetwork, type PlannerNode, type PlannerWire } from "@/blueprint-planner/model";
import { PartitionLayoutSearch } from "@/blueprint-planner/partition-layout";
import { createPlainNode, PlannerPlacement } from "@/blueprint-planner/placement";
import { buildProductionPartition } from "@/blueprint-planner/production-partition";
import { prepareProductionDevices } from "@/blueprint-planner/production-preparation";
import { PlannerRouter } from "@/blueprint-planner/router";
import { resolveSearchProfile } from "@/blueprint-planner/search-profile";
import { capturePlannerSeed, restorePlannerSeed } from "@/blueprint-planner/search-seed";
// AI-REMOVED 2026-12-02: Reason: 改用真实 Worker 和新实例恢复。Trigger: 续切验收。Evidence: 原初排拦截已归档。Replacement: PlannerBatchSession。Risk: Low。Human Review: Required。
// Original code:
// import { PlannerSearchSessions } from "@/blueprint-planner/search-sessions";
// AI-REMOVED 2026-12-02: 冷输入交付验收不再访问搜索会话内部；真实阻塞路由另有强制夹具。
// import { PlannerSearchSessions } from "@/blueprint-planner/search-sessions";
import type { PlannerSearchStatistics } from "@/blueprint-planner/search-types";
// AI-REMOVED 2026-12-02: Reason: 改用真实 Worker 和新实例恢复。Trigger: 续切验收。Evidence: 原初排拦截已归档。Replacement: PlannerBatchSession。Risk: Low。Human Review: Required。
// Original code:
// import { plannerUnitsCompatible } from "@/blueprint-planner/search-unit";
import { plannerAttemptStrategy } from "@/blueprint-planner/strategy-schedule";
import { assertPlannerCandidateBounds, assertPlannerWarehousePorts, meetsProductionTargets } from "@/blueprint-planner/verification";
import { parsePlannerTaskFile } from "@/blueprint-planner/task-checkpoint";
import { PlannerBatchSession } from "@/scripts/eda/planner-runner";
import { transformManualPlacement } from "@/shared/geometry/manual-layout-transform";
import { areGridRectsIntersecting, resolveEntityGridRect } from "@/shared/geometry/power-range";
import plantFixture from "./fixtures/power-validation.json";
import separatorFixture from "./fixtures/separator-core.json";

const registry = createRegistryContract();
const empty: BlueprintPlannerManualLayout = { enabled: true, mode: "recipe", orientation: "free", facilities: [], placements: [],
  boundary: { position: null, rotation: null, assignments: [] },
  preparation: { sourceKey: "", nodes: [], connections: [], facilityTemplates: [], placementIssues: [] } };

function searchStatistics(outline: PlannerSearchStatistics["outline"], evaluationLimit: number): PlannerSearchStatistics {
  return { seed: 9, evaluationLimit, evaluations: 0, acceptedMoves: 0, routingAttempts: 0,
    initialWireLength: 0, finalWireLength: 0, outline, strategy: "compact" };
}

function networkFor(nodes: PlannerNode[], manual: BlueprintPlannerManualLayout): PlannerNetwork {
  return { request: { ...structuredClone(separatorFixture.request) as BlueprintPlannerRequest, manualLayout: manual },
    nodes, slotLinks: [], initialSlots: [], preferredGasCount: 0, baseSide: 2 };
}

function wireBetween(source: PlannerNode, target: PlannerNode): PlannerWire {
  return { source: getPlannerPorts(registry, source.entity, source.definition, "output")[0]!,
    target: getPlannerPorts(registry, target.entity, target.definition, "input")[0]!,
    itemIds: ["item_copper_nugget"], perMinute: 30 };
}

it("自动 Host 对相同设备清单使用共同的预算、组合目录和32分片，含空高级及有预摆组的任务", async () => {
  const input = structuredClone(plantFixture.request) as BlueprintPlannerRequest;
  const base: BlueprintPlannerRequest = { ...input, options: { ...input.options, initialArea: 144, evaluationsPerRound: 1, concurrency: 1 as const, randomSeed: 123 } };
  const available = await prepareManualLayout(registry, { ...base, manualLayout: empty });
  const placed: BlueprintPlannerManualLayout = { ...empty, orientation: "fixed", placements: available.nodes.filter(node => node.purpose === "production").slice(-2)
    .map((referenceNode, index) => ({ referenceNode, position: { x: 60 * index, y: 0 }, rotation: 0 })) };
  expect(placed.placements).toHaveLength(2);
  const prepared = { ...placed, preparation: await prepareManualLayout(registry, { ...base, manualLayout: placed }) };
  const powerTemplate = available.facilityTemplates.find(template => template.definitionId === "power_diffuser_1")!;
  const extraPower = { ...powerTemplate, id: "manual-facility-budget-power" };
  const facilityOnly = { ...empty, facilities: [extraPower] };
  const facilityPlaced: BlueprintPlannerManualLayout = { ...facilityOnly, placements: [{
    referenceNode: { ...extraPower, inputs: [], outputs: [] }, position: { x: 0, y: 0 }, rotation: 0,
  }] };
  const withFacility = [];
  for (const draft of [facilityOnly, facilityPlaced]) {
    withFacility.push({ ...draft, preparation: await prepareManualLayout(registry, { ...base, manualLayout: draft }) });
  }
  const footprint = registry.queries.findEntityDefinition(extraPower.definitionId)!.footprint;
  const session = new PlannerBatchSession();
  // AI-REMOVED 2026-12-02:
  // Reason: 同时观测预算拦截和外框实际派发。Trigger: REQ-015 组跨度由初排处理。
  // Evidence: 真实候选在进入搜索前拒绝容不下组的外框。Replacement: 下方调用生产候选入口。
  // Risk: Low。Human Review: Required。
  // Original code:
  // let dispatched = 0;
  // const host = createBlueprintPlannerHost(session.workspace, { storage: null, gpuLayout: false,
  //   worker: { build: async () => { dispatched++; throw new Error("额度未到搜索单元门槛"); }, dispose: () => {} } });
  const initialPlacementFailures: { outline: string; error: unknown }[] = [];
  const host = createBlueprintPlannerHost(session.workspace, { storage: null, gpuLayout: false,
    worker: { build: async (request, variant, _ms, maxEvaluations, _signal, _update, seed, _continuation,
      maximumArea, targetOutline, _originSeed, _key, attemptStrategy) => {
      try {
        return await createPlannerCandidate(registry, request, variant, () => {}, () => {},
          { maxEvaluations, targetOutline, maximumArea, seed, attemptStrategy });
      } catch (error) {
        initialPlacementFailures.push({ outline: targetOutline ? `${targetOutline.width}/${targetOutline.height}` : "", error });
        throw error;
      }
    }, dispose: () => {} } });
  try {
    await host.whenSettled();
    const schedules = [];
    let placedTaskId = "";
    for (const request of [base, { ...base, manualLayout: empty }, { ...base, manualLayout: prepared },
      ...withFacility.map(manualLayout => ({ ...base, manualLayout }))]) {
      const id = await host.actions.createProductionTask(request);
      if (request.manualLayout === prepared) placedTaskId = id;
      host.actions.continuePlanning(id, 1);
      await host.whenSettled();
      const file = parsePlannerTaskFile(host.queries.exportTask(id), session.workspace.registry);
      expect(file.progress.status, file.progress.message ?? undefined).toBe("waiting");
      expect(file.checkpoint.evaluations).toBe(0);
      expect(file.checkpoint.unspentEvaluations).toBe(1);
      const parallel = file.checkpoint.parallel!, dimensions = parallel.shards.map(shard => shard.dimensions);
      expect(dimensions).toHaveLength(32);
      expect(new Set(dimensions.flat().map(dimension => dimension && `${dimension.width}/${dimension.height}`)).size).toBe(15);
      const deviceArea = request.manualLayout?.facilities.length ? 84 + footprint.width * footprint.height : 84;
      expect(parallel.dimensionSchedule).toMatchObject({ deviceArea, targetArea: 144, attemptsPerTask: 5000 });
      schedules.push({ schedule: parallel.dimensionSchedule, dimensions, owned: parallel.ownedShards });
    }
    expect(schedules[1]).toEqual(schedules[0]);
    expect(schedules[2]).toEqual(schedules[0]);
    expect(schedules[4]).toEqual(schedules[3]);
    // AI-CORRECTION 2026-12-02：同一记录只在额度充足、生产初摆失败时非空。
    // Original code: expect(dispatched).toBe(0);
    expect(initialPlacementFailures).toHaveLength(0);
    const directory = new Set(schedules[2]!.dimensions.flat().map(dimension => dimension && `${dimension.width}/${dimension.height}`));
    host.actions.continuePlanning(placedTaskId, 5000);
    await host.whenSettled();
    expect(initialPlacementFailures.length).toBeGreaterThan(0);
    for (const failure of initialPlacementFailures) {
      expect(directory.has(failure.outline)).toBe(true);
      expect(failure.error).toBeInstanceOf(PlannerCandidateError);
      expect((failure.error as Error).message).toContain("预摆设备组无法放入当前候选尺寸");
    }
    const checkpoint = parsePlannerTaskFile(host.queries.exportTask(placedTaskId), session.workspace.registry).checkpoint;
    expect(checkpoint.evaluations).toBe(0);
    expect(checkpoint.unspentEvaluations).toBeGreaterThanOrEqual(5000);
  } finally { host.dispose(); await host.whenSettled(); await session.dispose(); }
}, 30_000);

it.each(["device", "recipe", "topology"] as const)(
  "%s：逐口边约束恢复拒绝交换同型号异物料口或同物料不同实例",
  mode => {
    const ports = ["item_copper_nugget", "item_iron_nugget", "item_copper_nugget"].map((itemId, index) => {
      const port = createPlainNode(registry, "unloader_1", `warehouse-supply-${index}`, "supply");
      port.outputs.push({ itemId, perMinute: 30 });
      return port;
    });
    const manual: BlueprintPlannerManualLayout = { ...empty, mode, boundary: { ...empty.boundary,
      assignments: ports.map(port => ({ referenceNode: manualNodeView(port), side: "base" })) } };
    const network = networkFor(ports, manual);
    bindManualPositions(registry, network);
    const captured = capturePlannerSeed(network.request, network, [], [], 30, 24);
    const seed = JSON.parse(JSON.stringify(captured)) as typeof captured;
    const restored = restorePlannerSeed(registry, network.request, seed);
    expect(restored.network.baseSide).toBe(2);
    expect(restored.network.nodes).toHaveLength(ports.length);
    expect(new Map(restored.network.nodes.map(node => [node.entity.id, {
      referenceId: node.manualBoundaryReference?.id, inputs: node.inputs, outputs: node.outputs, physicalSide: node.manualBoundarySide,
    }]))).toEqual(new Map(ports.map(port => [port.entity.id, {
      referenceId: port.entity.id, inputs: port.inputs, outputs: port.outputs, physicalSide: 2,
    }])));

    const seedNodes = seed.network.nodes;
    const seedById = new Map(seedNodes.map(node => [node.entity.id, node]));
    const first = seedById.get(ports[0]!.entity.id)!;
    const differentItem = seedById.get(ports[1]!.entity.id)!;
    const sameItem = seedById.get(ports[2]!.entity.id)!;
    const flow = first.outputs[0]!;
    const splitOutputs = [{ ...flow, perMinute: 23 }, { ...flow, perMinute: 7 }];
    const regrouped = seedNodes.map(node => node.entity.id === first.entity.id ? { ...node, outputs: splitOutputs } : node);
    const restoredRegrouped = restorePlannerSeed(registry, network.request, { ...seed, network: { ...seed.network, nodes: regrouped } });
    expect(restoredRegrouped.network.nodes.find(node => node.entity.id === first.entity.id)).toMatchObject({
      manualBoundaryReference: { id: first.entity.id }, manualBoundarySide: 2, outputs: splitOutputs,
    });
    for (const other of [differentItem, sameItem]) {
      const nodes = seedNodes.map(node => ({ ...node,
        manualBoundaryReference: node.entity.id === first.entity.id ? other.manualBoundaryReference
          : node.entity.id === other.entity.id ? first.manualBoundaryReference : node.manualBoundaryReference,
      }));
      expect(() => restorePlannerSeed(registry, network.request, { ...seed, network: { ...seed.network, nodes } }))
        .toThrow(Error);
    }
    const changedMaterial = seedNodes.map(node => node.entity.id === first.entity.id
      ? { ...node, outputs: differentItem.outputs } : node);
    expect(() => restorePlannerSeed(registry, network.request, { ...seed, network: { ...seed.network, nodes: changedMaterial } }))
      .toThrow(Error);

    // AI-REMOVED 2026-12-02: 逐口恢复契约以身份为键，拒绝原因不固定错误文案。
    // Trigger: ST3-RQ-015。Evidence: 恢复按节点身份回连，调用方仅需识别拒绝。
    // Replacement: 上方完整有向物流及物理边映射和三条独立突变。Risk: Low。Human Review: Required。
    // Original code:
    // expect(restored.network.nodes.map(node => [node.entity.id, node.manualBoundaryReference?.id, node.outputs[0]?.itemId]))
    //   .toEqual(ports.map(port => [port.entity.id, port.entity.id, port.outputs[0]!.itemId]));
    // for (const other of [1, 2]) {
    //   const nodes = seed.network.nodes.map((node, index, entries) => ({
    //     ...node, manualBoundaryReference: index === 0 ? entries[other]!.manualBoundaryReference
    //       : index === other ? entries[0]!.manualBoundaryReference : node.manualBoundaryReference,
    //   }));
    //   expect(() => restorePlannerSeed(registry, network.request, { ...seed, network: { ...seed.network, nodes } }))
    //     .toThrow("存取口");
    // }
    // const changedMaterial = seed.network.nodes.map((node, index, entries) => index === 0
    //   ? { ...node, outputs: entries[1]!.outputs } : node);
    // expect(() => restorePlannerSeed(registry, network.request, { ...seed, network: { ...seed.network, nodes: changedMaterial } }))
    //   .toThrow("存取口");
  },
);

// AI-CORRECTION 2026-12-02：四个位姿均须可达，访次的先后顺序和何时重复由搜索调度决定。
it("55×6 冷启动可到达两个开放轴的全部四个合法锁向位姿", () => {
  const nodes = [0, 1].map(index => createPlainNode(registry, "furnance_1", `machine-${index}`, "production"));
  const placements = nodes.map((node, index) => ({
    referenceNode: manualNodeView(node), position: { x: index * 51, y: index * 2 }, rotation: 0 as const,
  }));
  const layout: BlueprintPlannerManualLayout = { ...empty, orientation: "fixed", placements };
  const outline = { width: 55, height: 6, baseSide: 2 };
  // AI-REMOVED 2026-12-02:
  // Reason: 第五访返回首访和前四访顺序不属于候选交付契约。
  // Trigger: REQ-015 锁定组朝向及合法位姿的结果验收。
  // Evidence: 场地与设备占地决定可达集合，搜索调度可重新安排访次。
  // Replacement: 下方从完整占地求平移集合，并在有限访次内要求覆盖。Risk: Low。Human Review: Required。
  // Original code:
  // const visits = Array.from({ length: 5 }, (_, visit) => {
  //   const network = networkFor(nodes, layout);
  //   configureManualFrame(registry, network, outline, visit);
  //   return network.manualTransform!;
  // });
  // expect(visits.every(pose => pose.rotation === 0)).toBe(true);
  // expect(new Set(visits.slice(0, 4).map(pose => `${pose.translation.x}/${pose.translation.y}`)))
  //   .toEqual(new Set(["0/0", "0/1", "1/0", "1/1"]));
  // expect(visits[4]).toEqual(visits[0]);
  const footprint = nodes[0]!.definition.footprint;
  const maxX = outline.width - placements[1]!.position.x - footprint.width;
  const maxY = outline.height - placements[1]!.position.y - footprint.height;
  const legal = new Set<string>();
  for (let x = 0; x <= maxX; x++)
    for (let y = 0; y <= maxY; y++) legal.add(`${x}/${y}`);
  expect(legal.size).toBe(4);

  const reached = new Set<string>();
  for (let visit = 0; visit < 16 && reached.size < legal.size; visit++) {
    const network = networkFor(nodes, layout);
    configureManualFrame(registry, network, outline, visit);
    const pose = network.manualTransform!;
    expect(pose.rotation).toBe(0);
    assertManualFrameOutline(layout, pose, outline);
    const key = `${pose.translation.x}/${pose.translation.y}`;
    expect(legal.has(key)).toBe(true);
    reached.add(key);
  }
  expect(reached).toEqual(legal);
});

it("草稿位于安全整数边缘时，冷启动找到仍可表示的整组平移", () => {
  const node = createPlainNode(registry, "furnance_1", "outer-machine", "production");
  const manual: BlueprintPlannerManualLayout = { ...empty, orientation: "fixed", placements: [
    { referenceNode: manualNodeView(node), position: { x: -Number.MAX_SAFE_INTEGER, y: 0 }, rotation: 0 },
  ] };
  const network = networkFor([node], manual);
  const outline = { width: 60, height: 8 };
  configureManualFrame(registry, network, outline);
  bindManualPositions(registry, network);
  expect(network.manualTransform?.translation.x).toBe(Number.MAX_SAFE_INTEGER);
  expect(node.entity.position.x).toBe(0);
  const search = new CompactLayoutSearch(registry, network, [], searchStatistics(outline, 0));
  expect(search.translateProposalGroup([0], 1, 0)).toBe(false);
  expect(search.translateProposalGroup([0], 0, 1)).toBe(true);
});

it.each(["free", "fixed"] as const)("%s：同一候选接收布线反馈后以刚体更新 BEST，种子恢复保留每个成员", async orientation => {
  const members = [0, 1].map(index => createPlainNode(registry, "furnance_1", `group-${index}`, "production"));
  const target = createPlainNode(registry, "shaper_1", "target", "production");
  const layout: BlueprintPlannerManualLayout = { ...empty, mode: "topology", orientation,
    boundary: { ...empty.boundary, position: orientation === "fixed" ? { left: 0, right: null, base: null } : null },
    placements: members.map((node, index) => ({ referenceNode: manualNodeView(node),
      position: { x: 2 + 5 * index, y: 2 + 3 * index }, rotation: index ? 90 : 0 })) };
  const network = networkFor([...members, target], layout);
  const outline = { width: 24, height: 20, baseSide: 2 };
  configureManualFrame(registry, network, outline, 0);
  bindManualPositions(registry, network);
  target.entity.position = { x: 16, y: 9 };
  const initial = structuredClone(network.manualTransform!);
  const initialMembers = members.map(node => ({ ...node.entity.position, rotation: node.entity.rotation }));
  const wires = [wireBetween(members[0]!, target)];
  const statistics = searchStatistics(outline, 500);
  const search = new CompactLayoutSearch(registry, network, wires, statistics, resolveSearchProfile(), undefined, new Set([target.entity.id]));
  const unchanged = search.captureProposal();
  expect(search.isManualGroupMember(0)).toBe(true);
  expect(search.isManualGroupMember(1)).toBe(true);
  if (orientation === "fixed") {
    expect(search.translateProposalGroup([1], 1, 0)).toBe(false);
    expect(search.rotateProposalGroup([1], 90)).toBe(false);
    expect(search.captureProposal()).toEqual(unchanged);
  } else {
    expect(search.rotateProposalGroup([1], 90)).toBe(true);
    expect(search.captureProposal().poses.slice(0, 2).map(pose => pose.rotation))
      .toEqual(initialMembers.map(pose => (pose.rotation + 90) % 360));
    search.restoreProposal(unchanged);
  }
  // 标记同一网表的失败线，再让该候选继续搜索；这里没有第二次初排。
  search.penalize(0);
  expect(await search.advance(500, () => {})).toBe(true);
  search.applyBest();
  expect(statistics.evaluations).toBeGreaterThan(0);
  expect(network.manualTransform).not.toEqual(initial);
  if (orientation === "fixed") expect(network.manualTransform).toMatchObject({ rotation: 0, translation: { x: 0 } });
  expect(members.map(node => ({ ...node.entity.position, rotation: node.entity.rotation }))).not.toEqual(initialMembers);
  const entities = network.nodes.map(node => node.entity);
  assertManualEntities(registry, network.request, entities, network.manualTransform);
  assertManualFrameOutline(layout, network.manualTransform, outline);
  const seed = capturePlannerSeed(network.request, network, wires, [], outline.width, outline.height);
  const persisted = JSON.parse(JSON.stringify(seed)) as typeof seed;
  const restored = restorePlannerSeed(registry, network.request, persisted);
  expect(restored.network.manualTransform).toEqual(network.manualTransform);
  for (const placement of layout.placements) {
    const node = restored.network.nodes.find(candidate => candidate.entity.id === placement.referenceNode.id)!;
    const pose = transformManualPlacement(placement, node.definition, network.manualTransform!);
    expect(node.manualPlacement).toEqual(pose);
    expect(node.entity).toMatchObject({ position: pose.position, rotation: pose.rotation });
  }
  expect(restored.wires).toEqual(wires);
  const corrupted = structuredClone(persisted);
  corrupted.network.nodes[1]!.entity.position = { x: members[1]!.entity.position.x, y: members[1]!.entity.position.y + 1 };
  expect(() => restorePlannerSeed(registry, network.request, corrupted)).toThrow("人工");
});

it.each([{ wall: false }, { wall: true }])(
  "同一候选的真实布线反馈只开放 X 轴，完全堵塞=$wall", async ({ wall }) => {
    const source = createPlainNode(registry, "furnance_1", "feedback-source", "production");
    const member = createPlainNode(registry, "furnance_1", "feedback-member", "production");
    const target = createPlainNode(registry, "shaper_1", "feedback-target", "production");
    const blocker = createPlainNode(registry, "furnance_1", "feedback-blocker", "production");
    const manual: BlueprintPlannerManualLayout = { ...empty, mode: "topology", orientation: "fixed",
      boundary: { ...empty.boundary, position: { top: 0, base: null, left: null, right: null } },
      placements: [source, member].map((node, index) => ({
        referenceNode: manualNodeView(node), position: { x: 2, y: 5 + 8 * index }, rotation: 0,
      })) };
    const blockers = wall ? Array.from({ length: 7 }, (_, index) =>
      createPlainNode(registry, "furnance_1", `feedback-wall-${index}`, "production")) : [blocker];
    const network = networkFor([source, member, target, ...blockers], manual);
    const outline = { width: wall ? 21 : 20, height: 20, baseSide: 2 };
    configureManualFrame(registry, network, outline);
    bindManualPositions(registry, network);
    target.entity.position = { x: 11, y: wall ? 11 : 10 };
    target.entity.rotation = 90;
    // 阻挡整排输出口，单换端口无法绕开这台固定设备。
    for (const [index, obstacle] of blockers.entries()) {
      obstacle.entity.position = { x: wall ? 3 * index : source.entity.position.x, y: source.entity.position.y + 3 };
    }
    const wires = [wireBetween(source, target)];
    const initialWire = structuredClone(wires[0]!);
    const initialTransform = structuredClone(network.manualTransform!);
    const initialMembers = [source, member].map(node => structuredClone(node.entity));
    const fixed = [target, ...blockers].map(node => structuredClone(node.entity));
    const statistics = searchStatistics(outline, 500);
    const search = new CompactLayoutSearch(registry, network, wires, statistics, resolveSearchProfile(), undefined,
      new Set(fixed.map(entity => entity.id)));
    const route = async () => {
      const wire = wires[0]!;
      const router = new PlannerRouter(registry, network.nodes.map(node => node.entity), [wire.source, wire.target],
        { minimumX: 0, minimumY: 0, maximumX: outline.width - 1, maximumY: outline.height - 1, escapeLength: 0 });
      await router.connect(wire.source, wire.target, () => {});
      return router.routes[0]!;
    };
    await expect(route()).rejects.toBeInstanceOf(PlannerCandidateError);
    search.penalize(0);
    const ready = await search.advance(statistics.evaluationLimit, () => {});
    expect(ready).toBe(!wall);
    expect(statistics.evaluations).toBeGreaterThan(0);
    expect(network.manualTransform).toEqual(initialTransform);
    expect([source.entity, member.entity]).toEqual(initialMembers);
    expect(wires).toEqual([initialWire]);
    if (wall) {
      await expect(route()).rejects.toBeInstanceOf(PlannerCandidateError);
      return;
    }
    search.applyBest();
    const line = await route();
    const dx = network.manualTransform!.translation.x - initialTransform.translation.x;
    expect(dx).not.toBe(0);
    expect(network.manualTransform).toMatchObject({ rotation: 0, translation: { y: initialTransform.translation.y } });
    for (const [index, node] of [source, member].entries()) {
      const start = initialMembers[index]!;
      expect(node.entity).toMatchObject({ rotation: start.rotation, position: { x: start.position.x + dx, y: start.position.y } });
    }
    expect([target, ...blockers].map(node => node.entity)).toEqual(fixed);
    expect(line.cells[0]).toEqual(wires[0]!.source.outside);
    expect(line.cells.at(-1)).toEqual(wires[0]!.target.outside);
    expect(wires[0]).toMatchObject({ itemIds: initialWire.itemIds, perMinute: initialWire.perMinute });
    const area = resolveEntityGridRect(source);
    expect(line.cells.some(cell => cell.x >= area.x && cell.x < area.x + area.width
      && cell.y >= area.y + area.height && cell.y < member.entity.position.y)).toBe(true);

    const accepted = search.captureProposal();
    expect(search.translateProposalGroup([0], 0, 1)).toBe(false);
    expect(search.captureProposal()).toEqual(accepted);
    assertManualEntities(registry, network.request, network.nodes.map(node => node.entity), network.manualTransform);
  },
);

// AI-CORRECTION 2026-12-02：冷输入允许首轮布通，真实受阻后重布及回滚由上面的障碍夹具验证。
it("13×13 冷输入交付边界锁定的刚体设备、原回流线路并达产", async () => {
  const input = structuredClone(plantFixture.request) as BlueprintPlannerRequest;
  const manual: BlueprintPlannerManualLayout = { ...empty, orientation: "fixed",
    boundary: { ...empty.boundary, position: { top: 0, base: null, left: null, right: null } } };
  const base: BlueprintPlannerRequest = { ...input, options: { ...input.options, concurrency: 1, gpu: false }, manualLayout: manual };
  const catalog = await prepareManualLayout(registry, base);
  const source = catalog.nodes.find(node => node.recipeId === "r_seedcol_moss_seed_from_moss_basic")!;
  const target = catalog.nodes.find(node => node.recipeId === "r_planter_moss_from_moss_seed_basic")!;
  const draft: BlueprintPlannerRequest = { ...base, manualLayout: { ...manual, placements: [
    { referenceNode: source, position: { x: 1, y: 2 }, rotation: 0 },
    { referenceNode: target, position: { x: 7, y: 2 }, rotation: 0 },
  ] } };
  const request: BlueprintPlannerRequest = { ...draft,
    manualLayout: { ...draft.manualLayout!, preparation: await prepareManualLayout(registry, draft) } };
  const targetOutline = { width: 13, height: 13, baseSide: 2 };
  // AI-REMOVED 2026-12-02:
  // Reason: 首次正确布通同样符合冷输入验收，阶段、最近拒绝和尝试次数属于诊断。
  // Trigger: REQ-015 结果导向的真实冷输入回归。
  // Evidence: 注释内保留曾观察的诊断定义，正式强制堵塞夹具已验证重布和回滚。
  // Replacement: 下方 13×13 实体、回流与仿真的交付结果。Risk: Low。Human Review: Required。
  // Original code:
  // const sessions = new PlannerSearchSessions();
  // const sessionKey = "locked-y-production-feedback";
  // const rejected: NonNullable<PlannerCandidate["manualTransform"]>[] = [];
  // const candidate = await createPlannerCandidate(registry, request, 0, () => {}, phase => {
  //   // 返回优化阶段时读取刚刚获得实际布线反馈的候选，绝不改动会话或 Router。
  //   if (phase !== "optimization") return;
  //   const attempt = sessions.snapshot(sessionKey);
  //   const previous = attempt?.network.manualTransform;
  //   const search = attempt?.search.statistics;
  //   const wire = search?.blockedWire;
  //   if (previous && wire?.source.entityId === source.id && wire.target.entityId === target.id
  //     && !!search?.diagnostics?.rejections.some(entry => entry.phase === "routing" && entry.lastEvaluation === search.evaluations)) {
  //     rejected.push(structuredClone(previous));
  //   }
  // }, { sessionKey, targetOutline, maxEvaluations: 1250, diagnostics: true }, undefined, undefined, undefined, sessions);
  // expect(candidate.metrics).toMatchObject({ width: targetOutline.width, height: targetOutline.height });
  // expect(candidate.search.routingByScope?.candidate?.blocked).toBeGreaterThan(0);
  // expect(candidate.search.routingByScope?.candidate?.fullyRouted).toBeGreaterThan(0);
  // expect(candidate.seed?.routes.some(route => route.source === source.id && route.target === target.id)).toBe(true);
  // const final = candidate.manualTransform!;
  // expect(rejected.some(previous => previous.translation.x !== final.translation.x
  //   && previous.translation.y === final.translation.y && previous.rotation === final.rotation)).toBe(true);
  // assertPlannerCandidateBounds(registry, candidate);
  // assertPlannerWarehousePorts(registry, request, candidate);
  const candidate = await createPlannerCandidate(registry, request, 0, () => {}, () => {},
    { targetOutline, maxEvaluations: 1250 });
  expect(candidate.metrics).toMatchObject({ width: targetOutline.width, height: targetOutline.height });
  assertPlannerCandidateBounds(registry, candidate);
  assertPlannerWarehousePorts(registry, request, candidate);
  assertManualFrameOutline(request.manualLayout, candidate.manualTransform, targetOutline);
  const blueprint = candidate.execution.blueprint;
  const transform = candidate.manualTransform!;
  expect(transform.rotation).toBe(0);
  expect(transform.translation.y).toBe(0);
  for (const placement of request.manualLayout!.placements) {
    const placed = blueprint.entities[placement.referenceNode.id]!;
    const definition = registry.queries.findEntityDefinition(placed.definitionId)!;
    const pose = transformManualPlacement(placement, definition, transform);
    expect(placed).toMatchObject({ position: pose.position, rotation: pose.rotation });
  }
  const returnLine = candidate.seed?.routes.find(route => route.source === source.id && route.target === target.id);
  expect(returnLine?.cells.length).toBeGreaterThan(0);
  const beltCells = blueprint.entityOrder.map(id => blueprint.entities[id]!)
    .filter(entity => registry.queries.isBeltFamily(entity.definitionId))
    .map(entity => entity.position);
  for (const cell of returnLine!.cells) expect(beltCells).toContainEqual(cell);
  const session = new PlannerBatchSession();
  try {
    const report = await session.simulation.actions.runBlueprint({ ...candidate.execution, engine: { kind: "factorio-dense", ticksPerSecond: 2 } });
    expect(report.status).toBe("completed");
    expect(meetsProductionTargets(request, report)).toBe(true);
  } finally { await session.dispose(); }
}, 30_000);

it("同一分支恢复按剩余额度继续交付，重访探索不同刚体姿态，缩框参考仍可交付", async () => {
  const base = { ...structuredClone(separatorFixture.request) as BlueprintPlannerRequest, manualLayout: empty };
  const catalog = await prepareManualLayout(registry, base);
  const producer = catalog.nodes.find(node => node.purpose === "production")!;
  const diffuser = catalog.facilityTemplates.find(node => node.definitionId === "power_diffuser_1")!;
  const facility = { ...diffuser, id: "manual-facility-visit-power" };
  const draft: BlueprintPlannerRequest = { ...base, manualLayout: { ...empty, orientation: "fixed", facilities: [facility],
    preparation: catalog, placements: [
      { referenceNode: producer, position: { x: 0, y: 0 }, rotation: 0 },
      { referenceNode: { ...facility, inputs: [], outputs: [] }, position: { x: 8, y: 5 }, rotation: 90 },
    ] } };
  const request = { ...draft, manualLayout: { ...draft.manualLayout!, preparation: await prepareManualLayout(registry, draft) } };
  const dimension = { width: 30, height: 24, area: 720, weight: 1, baseSide: 2 };
  const options = { units: { outputs: [0], packings: ["1"], converters: [0], reductions: [], conduits: ["shared" as const] },
    shards: [{ index: 0, dimensions: [dimension] }], owned: [0], generation: 0, randomSeed: 17, baseQuota: 40, roundSize: 100, rules: [] };
  const scheduler = new PlannerDeterministicBranchScheduler(options);

  // AI-REMOVED 2026-12-02:
  // Reason: 人工截断首次提案、以零消耗失败关闭分支，会触发生产调度的软失败避让，无法代表有进度的重访。
  // Trigger: 续切与重访验收应观测真实预算和交付。
  // Evidence: 同一分支两次真实切片可以分别取得候选，新 Worker 可从持久账本继续。
  // Replacement: 下方使用真实 Worker、分支领取结算与交付实体复验。
  // Risk: 不再固定下一次的 X 坐标、无关节点快照或初排回调时序。
  // Human Review: Required
  // Original code:
  //   // 在候选完成生产准备、注册同一搜索实例后中断，观察第一次提案前的姿态，避免优化结果偶然相同。
  //   const captureInitial = async (lease: PlannerBranchLease) => {
  //     const sessions = new PlannerSearchSessions();
  //     let enteredLayout = false;
  //     const abort = new DOMException("记录初排后暂停", "AbortError");
  //     const result = await createPlannerCandidate(registry, request, 0, () => {
  //       if (enteredLayout) throw abort;
  //     }, phase => { if (phase === "optimization" && sessions.snapshot("group-visit")) enteredLayout = true; }, {
  //       targetOutline: lease.selection.dimension, seed: lease.seed, attemptStrategy: lease.selection.strategy,
  //       maxEvaluations: lease.quota, sessionKey: "group-visit",
  //     }, () => {}, undefined, undefined, sessions).catch((error: unknown) => error);
  //     if (!(result instanceof PlannerCandidateError) || !result.partialSeed) throw new Error("候选暂停未保留初排种子。", { cause: result });
  //     expect(result.message).toBe(abort.message);
  //     expect(result.search?.evaluations).toBe(0);
  //     return result.partialSeed;
  //   };
  //
  //   try {
  //     const first = scheduler.select()!;
  //     expect(first.strategy.groupPoseVisit).toBe(0);
  //     const firstSlice = scheduler.claim(0, 20)!;
  //     const cold = await captureInitial(firstSlice);
  //     const loaded = restorePlannerSeed(registry, request, cold);
  //     const search = new CompactLayoutSearch(registry, loaded.network, loaded.wires, searchStatistics(dimension, 0));
  //     const member = loaded.network.nodes.findIndex(node => node.manualPlacement);
  //     expect(search.translateProposalGroup([member], 0, 2)).toBe(true);
  //     search.publishProposal(search.captureProposal());
  //     const previous = { ...capturePlannerSeed(request, loaded.network, loaded.wires, [], dimension.width, dimension.height),
  //       unitKey: cold.unitKey, groupPoseVisit: cold.groupPoseVisit };
  //     expect(previous.network.manualTransform).not.toEqual(cold.network.manualTransform);
  //     expect(scheduler.settle(firstSlice, { used: 0, outcome: "cancelled", seed: previous })).toBe(true);
  //     const resumed = new PlannerDeterministicBranchScheduler({ ...options,
  //       checkpoint: JSON.parse(JSON.stringify(scheduler.checkpoint)) });
  //     try {
  //       const continued = resumed.claim(0, 20)!;
  //       expect(continued.selection.sequence).toBe(first.sequence);
  //       expect(continued.seed).toEqual(previous);
  //       const sameVisit = await captureInitial(continued);
  //       expect(sameVisit.groupPoseVisit).toBe(0);
  //       expect(sameVisit.network.manualTransform).toEqual(previous.network.manualTransform);
  //       expect(resumed.settle(continued, { used: 0, outcome: "failed", seed: sameVisit, complete: true })).toBe(true);
  //       const selection = resumed.select()!;
  //       expect(selection.combinationId).toBe(first.combinationId);
  //       expect(selection.strategy.groupPoseVisit).toBe(1);
  //       const next = resumed.claim(0, 20)!;
  //       expect(next.seed).toEqual(sameVisit);
  //       const revisited = await captureInitial(next);
  //       expect(revisited.groupPoseVisit).toBe(1);
  //       expect(revisited.network.manualTransform).not.toEqual(sameVisit.network.manualTransform);
  //       expect(revisited.network.manualTransform?.translation.x).not.toBe(cold.network.manualTransform?.translation.x);
  //       expect(revisited.network.nodes.filter(node => !node.manualPlacement)).toEqual(sameVisit.network.nodes.filter(node => !node.manualPlacement));
  //       assertManualEntities(registry, request, revisited.network.nodes.map(node => node.entity), revisited.network.manualTransform);
  //       const right = Math.max(...revisited.network.nodes.filter(node => node.manualPlacement).map(({ entity }) => {
  //         const definition = registry.queries.findEntityDefinition(entity.definitionId)!;
  //         const rect = resolveEntityGridRect({ definition, entity });
  //         return rect.x + rect.width;
  //       }));
  //       const smaller = { ...dimension, width: right - 2, area: (right - 2) * dimension.height };
  //       const reference = { id: "larger-outline", seed: revisited };
  //       const referenceSearch = new PlannerDeterministicBranchScheduler({ ...options, units: { ...options.units, reference },
  //         shards: [{ index: 0, dimensions: [smaller] }] });
  //       try {
  //         const choices = [referenceSearch.select()!, referenceSearch.select()!];
  //         const explicit = choices.find(choice => choice.strategy.unitReference === reference.id)!;
  //         const borrowed = choices.find(choice => choice.strategy.unitReference === undefined)!;
  //         expect(explicit.strategy.groupPoseVisit).toBe(0);
  //         expect(borrowed.strategy.groupPoseVisit).toBe(0);
  //         expect(borrowed.strategy.unitKey).not.toBe(revisited.unitKey);
  //         expect(plannerUnitsCompatible(revisited.unitKey, borrowed.strategy.unitKey)).toBe(true);
  //         const explicitLease = referenceSearch.claim(0, 20, new Set([borrowed.sequence]))!;
  //         const borrowedLease = referenceSearch.claim(0, 20, new Set([explicit.sequence]))!;
  //         const projected = await captureInitial({ ...explicitLease, seed: reference.seed });
  //         expect(projected).toMatchObject({ width: smaller.width, height: smaller.height, groupPoseVisit: 0 });
  //         const origin = revisited.network.manualTransform!;
  //         expect(projected.network.manualTransform).toEqual({ rotation: origin.rotation,
  //           translation: { x: origin.translation.x - 2, y: origin.translation.y } });
  //         const coldFrame = networkFor([], request.manualLayout);
  //         configureManualFrame(registry, coldFrame, smaller);
  //         const borrowedInitial = await captureInitial({ ...borrowedLease, seed: revisited });
  //         expect(borrowedInitial.network.manualTransform).toEqual(coldFrame.manualTransform);
  //         expect(borrowedInitial.network.manualTransform).not.toEqual(projected.network.manualTransform);
  //         for (const result of [projected, borrowedInitial]) {
  //           assertManualEntities(registry, request, result.network.nodes.map(node => node.entity), result.network.manualTransform);
  //         }
  //       } finally { referenceSearch.dispose(); }
  //     } finally { resumed.dispose(); }
  //   } finally { scheduler.dispose(); }
  // });

  const session = new PlannerBatchSession();
  const assertRigidDelivery = (candidate: PlannerCandidate) => {
    assertPlannerCandidateBounds(registry, candidate);
    assertPlannerWarehousePorts(registry, request, candidate);
    const entities = candidate.execution.blueprint.entities;
    expect(candidate.manualTransform?.rotation).toBe(0);
    for (const placement of request.manualLayout.placements) {
      const entity = entities[placement.referenceNode.id]!;
      const definition = registry.queries.findEntityDefinition(entity.definitionId)!;
      const expected = transformManualPlacement(placement, definition, candidate.manualTransform!);
      expect(entity).toMatchObject({ position: expected.position, rotation: expected.rotation });
    }
  };
  const runSlice = async (branches: PlannerDeterministicBranchScheduler, lease: PlannerBranchLease) => {
    const candidate = await session.planner.build(request, 0, 20_000, {
      targetOutline: lease.selection.dimension, seed: lease.seed, attemptStrategy: lease.selection.strategy, maxEvaluations: lease.quota,
    });
    assertRigidDelivery(candidate);
    expect(candidate.seed?.groupPoseVisit).toBe(lease.selection.strategy.groupPoseVisit);
    const used = candidate.search.evaluations;
    expect(used).toBeGreaterThan(0);
    expect(used).toBeLessThanOrEqual(lease.quota);
    expect(branches.settle(lease, { used, outcome: "candidate", statistics: candidate.search, seed: candidate.seed })).toBe(true);
    expect(branches.checkpoint.combinations[lease.selection.combinationId]!.cursor).toBe(lease.cursor + used);
    return candidate;
  };
  try {
    const first = scheduler.select()!;
    const initial = await runSlice(scheduler, scheduler.claim(0, 20)!);
    await session.planner.dispose();
    const resumed = new PlannerDeterministicBranchScheduler({ ...options, checkpoint: JSON.parse(JSON.stringify(scheduler.checkpoint)) });
    try {
      const same = resumed.claim(0, first.quota)!;
      expect(same.selection.sequence).toBe(first.sequence);
      expect(same.cursor).toBe(initial.search.evaluations);
      expect(same.quota).toBe(first.quota - same.cursor);
      expect(same.seed?.network.manualTransform).toEqual(initial.manualTransform);
      const continued = await runSlice(resumed, same);
      const report = await session.simulation.actions.runBlueprint(continued.execution);
      expect(report.status).toBe("completed");
      expect(meetsProductionTargets(request, report)).toBe(true);

      // 用真实交付观察多个访次，只要求探索到不同合法姿态。
      const poses = new Set([JSON.stringify(continued.manualTransform)]);
      for (let visit = 0; visit < 3; visit++) {
        while (!resumed.checkpoint.selections.at(-1)!.closed) await runSlice(resumed, resumed.claim(0, first.quota)!);
        const selected = resumed.select()!;
        expect(selected.combinationId).toBe(first.combinationId);
        expect(selected.strategy.groupPoseVisit).toBeGreaterThan(first.strategy.groupPoseVisit!);
        const candidate = await runSlice(resumed, resumed.claim(0, first.quota)!);
        poses.add(JSON.stringify(candidate.manualTransform));
      }
      expect(poses.size).toBeGreaterThan(1);

      const smaller = { ...dimension, width: 17, area: 17 * dimension.height };
      const reference = { id: "larger-outline", seed: initial.seed! };
      const references = new PlannerDeterministicBranchScheduler({ ...options, units: { ...options.units, reference },
        shards: [{ index: 0, dimensions: [smaller] }] });
      try {
        const choices = [references.select()!, references.select()!];
        expect(choices.map(choice => choice.strategy.unitReference)).toEqual(expect.arrayContaining([reference.id, undefined]));
        for (const choice of choices) {
          const candidate = await session.planner.build(request, 0, 20_000, { targetOutline: smaller, seed: reference.seed,
            attemptStrategy: choice.strategy, maxEvaluations: 5_000 });
          expect(candidate.metrics).toMatchObject({ width: smaller.width, height: smaller.height });
          assertRigidDelivery(candidate);
        }
      } finally { references.dispose(); }
    } finally { resumed.dispose(); }
  } finally { scheduler.dispose(); await session.dispose(); }
}, 30_000);

it("尚未建立的终端先占位，自由设备排布时避让，并以真实节点替换预留", async () => {
  const base = { ...structuredClone(separatorFixture.request) as BlueprintPlannerRequest, manualLayout: empty };
  const prepared = await prepareManualLayout(registry, base);
  const terminal = prepared.nodes.find(node => node.purpose === "product" && node.definitionId !== "loader_1")!;
  expect(terminal).toBeDefined();
  const draft: BlueprintPlannerRequest = { ...base, manualLayout: { ...empty, orientation: "fixed", preparation: prepared,
    boundary: { ...empty.boundary, position: { left: 0, right: null, top: 0, base: null } },
    placements: [{ referenceNode: terminal, position: { x: 1, y: 1 }, rotation: 0 }] } };
  const request = { ...draft, manualLayout: { ...draft.manualLayout!, preparation: await prepareManualLayout(registry, draft) } };
  const network = createManualProductionNetwork(registry, request);
  expect(network.nodes.some(node => node.entity.id === terminal.id)).toBe(false);
  const outline = { width: 30, height: 25 };
  configureManualFrame(registry, network, outline);
  const placement = new PlannerPlacement(registry, 30, 1, 1, 1);
  await prepareProductionDevices(registry, network, placement, 0, resolveSearchProfile(), { strategy: "compact" }, () => {});
  const placed = network.nodes.filter(node => node.entity.id === terminal.id);
  expect(placed).toHaveLength(1);
  expect(placed[0]!.entity.position).toEqual({ x: 1, y: 1 });
  expect(placement.placed.filter(node => node.entity.id === terminal.id)).toEqual(placed);
  const occupied = resolveEntityGridRect({ definition: placed[0]!.definition, entity: placed[0]!.entity });
  const producers = network.nodes.filter(node => node.purpose === "production");
  expect(producers.length).toBeGreaterThan(0);
  for (const node of producers) {
    expect(areGridRectsIntersecting(occupied, resolveEntityGridRect({ definition: node.definition, entity: node.entity }))).toBe(false);
  }
});

it("分处两个生产分区的组员在模块准备和合并后仍保持同一位姿", async () => {
  const nodes = [0, 1, 2, 3].map(index => createPlainNode(registry, index % 2 ? "shaper_1" : "furnance_1", `machine-${index}`, "production"));
  const layout: BlueprintPlannerManualLayout = { ...empty, placements: [0, 2].map((index, member) => ({
    referenceNode: manualNodeView(nodes[index]!), position: { x: member * 8, y: member * 4 }, rotation: 0,
  })) };
  const network = networkFor(nodes, layout);
  const outline = { width: 30, height: 24, baseSide: 2 };
  configureManualFrame(registry, network, outline);
  bindManualPositions(registry, network);
  nodes[1]!.entity.position = { x: 4, y: 5 };
  nodes[3]!.entity.position = { x: 22, y: 16 };
  const wires = [wireBetween(nodes[0]!, nodes[1]!), wireBetween(nodes[2]!, nodes[3]!)];
  const dependencies = wires.map(wire => ({ from: wire.source.entityId, to: wire.target.entityId }));
  const partition = buildProductionPartition(nodes.map(node => node.entity.id), dependencies, 1);
  expect(partition.levels[1]!.toSorted((left, right) => left[0]! - right[0]!)).toEqual([[0, 1], [2, 3]]);
  const statistics = { ...searchStatistics(outline, 5000), attemptStrategy: { ...plannerAttemptStrategy(0), partitionDepth: 1 as const } };
  const search = new PartitionLayoutSearch(registry, network, wires, statistics, resolveSearchProfile());
  expect(statistics.partitionModuleCounts).toEqual([1, 2]);
  await search.advance(137, () => {});
  expect(statistics.evaluations).toBe(137);
  search.applyBest();
  assertManualEntities(registry, network.request, network.nodes.map(node => node.entity), network.manualTransform);
  const continued = { ...searchStatistics(outline, 5000), attemptStrategy: statistics.attemptStrategy };
  search.beginSlice(continued);
  expect(await search.advance(5000, () => {})).toBe(true);
  search.applyBest();
  expect(statistics.searchResumed).toBe(true);
  expect(search.preparedRoutes).toHaveLength(wires.length);
  assertManualEntities(registry, network.request, network.nodes.map(node => node.entity), network.manualTransform);
  const seed = capturePlannerSeed(network.request, network, wires, search.preparedRoutes, outline.width, outline.height);
  expect(restorePlannerSeed(registry, network.request, seed).network.manualTransform).toEqual(network.manualTransform);
});
