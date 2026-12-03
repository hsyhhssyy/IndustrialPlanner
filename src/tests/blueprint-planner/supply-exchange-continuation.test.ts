// @vitest-environment node
import { expect, it } from "vitest";
import { createPlannerCandidate } from "@/blueprint-planner/candidate";
import { getPlannerPorts } from "@/blueprint-planner/geometry";
import { PlannerCandidateError, type PlannerNetwork, type PlannerNode, type PlannerWire } from "@/blueprint-planner/model";
import { createPlainNode } from "@/blueprint-planner/placement";
import { createRecipeNode } from "@/blueprint-planner/production-network";
import { capturePlannerSeed, restorePlannerSeed, type PlannerSearchSeed } from "@/blueprint-planner/search-seed";
import { PlannerSearchSessions } from "@/blueprint-planner/search-sessions";
import { plannerAttemptStrategy } from "@/blueprint-planner/strategy-schedule";
import { configureSource } from "@/blueprint-planner/terminals";
import type { BlueprintPlannerRequest } from "@/domain/blueprint-planner";
import { createWorkspaceState } from "@/domain/document/workspace-state";
import type { GridRotation } from "@/domain/shared/grid";
import { createRegistryContract } from "@/registry";
import { createSimulationHost } from "@/simulation/simulation-host";
import fixture from "./fixtures/separator-core.json";

it("两个实际物流割分别换配，尾额暂停序列化后继续并通过 Dense", async () => {
  const registry = createRegistryContract();
  const water = "item_liquid_water", powder = "item_xiranite_powder", product = "item_liquid_xiranite";
  const original = fixture.request as BlueprintPlannerRequest;
  const request: BlueprintPlannerRequest = {
    ...original, manualLayout: undefined, plan: { ...original.plan, targets: [{ itemId: product, perMinute: 120 }] },
  };
  const recipe = registry.queries.findRecipeDefinition("r_mix_pool_liquid_xiranite_from_xiranite_powder_and_water_basic")!;
  const nodes: PlannerNode[] = [];
  const wires: PlannerWire[] = [];
  const place = (node: PlannerNode, x: number, y: number, rotation: GridRotation = 0) => {
    node.entity.position = { x, y };
    node.entity.rotation = rotation;
    nodes.push(node);
    return node;
  };
  const line = (source: PlannerNode, target: PlannerNode, itemId: string) => {
    wires.push({
      source: getPlannerPorts(registry, source.entity, source.definition, "output", itemId)[0]!,
      target: getPlannerPorts(registry, target.entity, target.definition, "input", itemId)[0]!,
      itemIds: [itemId], perMinute: 30,
    });
  };
  const source = (id: string, definition: string, itemId: string, x: number, y: number, rotation: GridRotation) => {
    const node = place(createPlainNode(registry, definition, id, "supply"), x, y, rotation);
    node.outputs.push({ itemId, perMinute: 30 });
    configureSource(node, itemId, true);
    return node;
  };

  for (const [room, offset] of [["west", 0], ["east", 32]] as const) {
    const leftWater = source(`${room}-water-left`, "udpipe_unloader_1", water, offset + 1, 3, 180);
    const rightWater = source(`${room}-water-right`, "udpipe_unloader_1", water, offset + 27, 3, 0);
    const leftPowder = source(`${room}-powder-left`, "cheat_infinite_solid", powder, offset + 2, 19, 180);
    const rightPowder = source(`${room}-powder-right`, "cheat_infinite_solid", powder, offset + 27, 19, 0);
    const leftMixer = place(createRecipeNode(registry, recipe, `${room}-mixer-left`, 30, "production"), offset + 6, 11);
    const rightMixer = place(createRecipeNode(registry, recipe, `${room}-mixer-right`, 30, "production"), offset + 20, 11, 180);
    const leftProduct = place(createPlainNode(registry, "udpipe_loader_1", `${room}-product-left`, "product"), offset + 1, 12);
    const rightProduct = place(createPlainNode(registry, "udpipe_loader_1", `${room}-product-right`, "product"), offset + 27, 12, 180);
    for (const output of [leftProduct, rightProduct]) output.inputs.push({ itemId: product, perMinute: 30 });
    place(createPlainNode(registry, "power_diffuser_1", `${room}-power-left`, "power"), offset + 9, 5);
    place(createPlainNode(registry, "power_diffuser_1", `${room}-power-right`, "power"), offset + 22, 5);
    for (let y = 0; y < 24; y++) {
      if (y !== 10) place(createPlainNode(registry, "pipe_straight_1x1", `${room}-wall-${y}`, "logistics"), offset + 15, y, 90);
    }
    line(leftWater, rightMixer, water);
    line(rightWater, leftMixer, water);
    line(leftPowder, leftMixer, powder);
    line(rightPowder, rightMixer, powder);
    line(leftMixer, leftProduct, product);
    line(rightMixer, rightProduct, product);
  }
  for (let y = 0; y < 24; y++) place(createPlainNode(registry, "pipe_straight_1x1", `divider-${y}`, "logistics"), 31, y, 90);
  const network: PlannerNetwork = { request, nodes, slotLinks: [], initialSlots: [], preferredGasCount: 0, baseSide: 2 };
  const seed = capturePlannerSeed(request, network, wires, [], 64, 24);
  const options = { seed, maxEvaluations: 1, targetOutline: { width: 64, height: 24, baseSide: 2 as const },
    strategy: "compact" as const, attemptStrategy: { ...plannerAttemptStrategy(0), unitKey: "two-supply-cuts" } };
  let saved: PlannerSearchSeed | undefined;
  try {
    await createPlannerCandidate(registry, request, 0, () => {}, () => {}, { ...options, sessionKey: "first" },
      undefined, undefined, undefined, new PlannerSearchSessions());
  } catch (error) {
    if (!(error instanceof PlannerCandidateError)) throw error;
    expect(error.search?.evaluations).toBe(1);
    saved = error.partialSeed;
  }
  expect(saved?.supplyExchange?.frames).toHaveLength(2);
  const resumedSeed = JSON.parse(JSON.stringify(saved)) as PlannerSearchSeed;
  const corrupted = structuredClone(resumedSeed);
  const invalidIndex = corrupted.wires.length;
  const [firstFrame, ...rest] = corrupted.supplyExchange!.frames;
  expect(() => restorePlannerSeed(registry, request, {
    ...corrupted,
    supplyExchange: { ...corrupted.supplyExchange!, frames: [
      { ...firstFrame!, bottleneck: { ...firstFrame!.bottleneck, wireIndices: [invalidIndex] } }, ...rest,
    ] },
  })).toThrow();
  const result = await createPlannerCandidate(registry, request, 0, () => {}, () => {},
    { ...options, seed: resumedSeed, sessionKey: "second" }, undefined, undefined, undefined, new PlannerSearchSessions());
  expect(result.search?.evaluations).toBe(1);
  expect(result.seed?.routes).toHaveLength(12);
  const received = result.seed!.wires.filter(wire => wire.itemIds[0] === water)
    .map(wire => [wire.source.entityId, wire.target.entityId, wire.perMinute]);
  expect(received).toEqual(["west", "east"].flatMap(room => ["left", "right"].map(side =>
    [`${room}-water-${side}`, `${room}-mixer-${side}`, 30])));

  const workspace = { state: createWorkspaceState(), registry, app: null, editor: null, render: null, sync: null,
    audio: null, simulation: null, blueprintPlanner: null };
  const simulation = createSimulationHost(workspace, { engineKind: "factorio-dense", workerMode: "runtime", blueprintFactorioDenseTickRate: 2 });
  try {
    const report = await simulation.actions.runBlueprint(result.execution);
    expect(report.status).toBe("completed");
    expect(report.diagnostics).toEqual([]);
    expect(report.probes).toContainEqual(expect.objectContaining({ id: product, perMinute: 120 }));
  } finally {
    simulation.dispose();
  }
});
