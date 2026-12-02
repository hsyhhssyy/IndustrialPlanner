// @vitest-environment node
import { expect, it } from "vitest";
import { createRegistryContract } from "@/registry";
import type { BlueprintPlannerRequest } from "@/domain/blueprint-planner";
import { prepareManualLayout, createManualProductionNetwork, stabilizeManualNodes } from "@/blueprint-planner/manual-layout";
import { assertManualLayoutReady, bindManualPositions, manualLayoutSpace, validateManualLayout } from "@/blueprint-planner/manual-constraints";
import { configureManualFrame, manualFrameBounds, manualWarehouseMask } from "@/blueprint-planner/manual-frame";
import { PlannerBoundary } from "@/blueprint-planner/boundary";
import { createPlainNode, PlannerPlacement } from "@/blueprint-planner/placement";
import { prepareProductionDevices } from "@/blueprint-planner/production-preparation";
import { resolveSearchProfile } from "@/blueprint-planner/search-profile";
import { capturePlannerSeed, restorePlannerSeed } from "@/blueprint-planner/search-seed";
import { transformManualPlacement } from "@/shared/geometry/manual-layout-transform";
import { resolveEntityGridRect } from "@/shared/geometry/power-range";
import { PlannerLayoutKernel } from "@/blueprint-planner/cpu-layout";
import { PLANNER_LAYOUT_GEOMETRY_STRIDE as G, plannerBusConflictCount } from "@/blueprint-planner/layout-backend";
import fixture from "./fixtures/separator-core.json";

const registry = createRegistryContract();

it.each(["fixed", "free"] as const)("%s：锁定存取口和设备群共享整体变换，初排及缩盒不移动单个设备", async orientation => {
  const base = await prepared(), manual = base.manualLayout!;
  const production = manual.preparation.nodes.find(node => node.purpose === "production")!;
  const port = manual.preparation.nodes.find(node => node.definitionId === "unloader_1")!;
  const request = { ...base, options: { ...base.options, warehousePortPlacement: "any" as const }, manualLayout: { ...manual, orientation,
    boundary: { position: null, rotation: null, assignments: [{ referenceNode: port, side: "base" as const }] }, placements: [
      { referenceNode: production, position: { x: -10, y: -10 }, rotation: 0 as const },
      { referenceNode: port, position: { x: -12, y: 4 }, rotation: 180 as const },
    ] } };
  request.manualLayout.preparation = await prepareManualLayout(registry, request);
  const network = createManualProductionNetwork(registry, request);
  const outline = { width: 30, height: 27 };
  configureManualFrame(registry, network, outline, orientation === "fixed" ? 0 : 1);
  await prepareProductionDevices(registry, network, new PlannerPlacement(registry, 30, 0, 0, 1), 0,
    resolveSearchProfile(), { strategy: "compact" }, () => {});
  stabilizeManualNodes(registry, network, request.manualLayout.preparation);
  bindManualPositions(registry, network);
  const before = network.nodes.filter(node => node.manualPlacement).map(node => structuredClone(node.entity));
  const matchingPorts = network.nodes.filter(node => node.manualBoundaryReference?.id === port.id);
  expect(matchingPorts).toHaveLength(1);
  expect(matchingPorts[0]!.entity.id).toBe(port.id);
  expect(matchingPorts[0]!.manualPlacement?.referenceNode.id).toBe(port.id);
  new PlannerBoundary(registry, network, outline).arrange(0);
  for (const entity of before) expect(network.nodes.find(node => node.entity.id === entity.id)!.entity).toEqual(entity);
  for (const size of [outline, { width: 27, height: 24 }]) {
    configureManualFrame(registry, network, size, 0, true); bindManualPositions(registry, network);
    for (const placement of request.manualLayout.placements) {
      const entity = network.nodes.find(node => node.entity.id === placement.referenceNode.id)!.entity;
      const pose = transformManualPlacement(placement, registry.queries.findEntityDefinition(entity.definitionId)!, network.manualTransform!);
      expect(entity.position).toEqual(pose.position); expect(entity.rotation).toBe(pose.rotation);
    }
    const boundary = new PlannerBoundary(registry, network, size);
    const index = network.nodes.findIndex(node => node.entity.id === port.id);
    const entity = network.nodes[index]!.entity;
    expect(boundary.resolve(network.nodes.map(node => ({ ...node.entity.position, rotation: node.entity.rotation })), new Set([index])).violations).toBe(0);
  // AI-CORRECTION 2026-11-21：最终底边固定南向，left身份恒为西，旧free方向不再共转所属边。
  // Original assertion: expect(entity.rotation).toBe(orientation === "fixed" ? 180 : 270);
    expect(entity.rotation).toBe(180);
  }
});

it("数值搜索对每个口执行所属边吸附，存取线掩码排除相反方向", () => {
  const geometry = new Int32Array(4 * G);
  for (let turn = 0; turn < 4; turn++) {
    const start = turn * G;
    geometry[start] = turn % 2 ? 1 : 3; geometry[start + 1] = turn % 2 ? 3 : 1;
    geometry[start + 2] = turn; geometry[start + 3] = 1;
    geometry[start + 75] = 3; geometry[start + 76] = 3;
  }
  const input = { chains: 1, parameters: new Int32Array([1, 0, 10, 10, 50, 123, 8000, 1, 0, 0]),
    geometry, edges: new Int32Array(), overlaps: new Int32Array(1), poses: new Int32Array([2, 0, 0]) };
  const kernel = new PlannerLayoutKernel(input);
  const legal = new PlannerLayoutKernel({ ...input, poses: new Int32Array([9, 2, 1]) });
  expect(kernel.score()).toBeGreaterThan(legal.score() + 9000);
  for (let index = 0; index < 50; index++) {
    kernel.propose();
    expect(kernel.poses[2]).toBe(1);
    expect(kernel.poses[0]).toBe(9);
  }
  expect(plannerBusConflictCount(3, [0, 1, 0, 1], [0, 0, 0, 0], 14)).toBe(0);
  expect(plannerBusConflictCount(3, [0, 1, 0, 1], [0, 0, 1, 0], 14)).toBe(1);
});
async function prepared(): Promise<BlueprintPlannerRequest> {
  const request: BlueprintPlannerRequest = { ...structuredClone(fixture.request) as BlueprintPlannerRequest,
    manualLayout: { enabled: true, mode: "recipe", orientation: "fixed", boundary: { position: null, rotation: 0, assignments: [] },
      facilities: [], placements: [], preparation: { sourceKey: "", nodes: [], connections: [], facilityTemplates: [], placementIssues: [] } } };
  return { ...request, manualLayout: { ...request.manualLayout!, preparation: await prepareManualLayout(registry, request) } };
}

it.each([0, 90, 180, 270] as const)("非正方形设备整体旋转 %s 度保留完整占地，四次旋转回到原位", rotation => {
  const node = createPlainNode(registry, "unloader_1", "test", "supply");
  const placement = { referenceNode: { id: "test", definitionId: node.definition.id, recipeId: null, purpose: "supply" as const, inputs: [], outputs: [] },
    position: { x: -12, y: 7 }, rotation: 90 as const };
  const rect = resolveEntityGridRect({ definition: node.definition, entity: { ...node.entity, ...placement } });
  const expected = rotation === 0 ? { x: rect.x, y: rect.y } : rotation === 90 ? { x: -rect.y - rect.height, y: rect.x }
    : rotation === 180 ? { x: -rect.x - rect.width, y: -rect.y - rect.height } : { x: rect.y, y: -rect.x - rect.width };
  const transformed = transformManualPlacement(placement, node.definition, { rotation, translation: { x: 20, y: 30 } });
  expect(transformed.position).toEqual({ x: expected.x + 20, y: expected.y + 30 });
  expect(transformed.rotation).toBe((90 + rotation) % 360);
  let full = placement;
  for (let index = 0; index < 4; index++) full = transformManualPlacement(full, node.definition, { rotation: 90, translation: { x: 0, y: 0 } }) as typeof full;
  expect(full).toEqual(placement);
});

it("无界草稿接受负坐标和远离原点的设备群，有限搜索按跨度归一化", async () => {
  const request = await prepared(), manual = request.manualLayout!;
  const referenceNode = manual.preparation.nodes.find(node => node.purpose === "production")!;
  const current = { ...request, manualLayout: { ...manual, placements: [{ referenceNode, position: { x: -1200, y: 800 }, rotation: 0 as const }] } };
  current.manualLayout.preparation = await prepareManualLayout(registry, current);
  expect(() => assertManualLayoutReady(registry, current)).not.toThrow();
  expect(manualLayoutSpace(current).areas[0]!.bounds).toEqual({ minX: null, minY: null, maxX: null, maxY: null });
  const bounds = manualFrameBounds(registry, current.manualLayout, 0);
  expect(bounds.x).toBe(-1200);
  const network = createManualProductionNetwork(registry, current);
  configureManualFrame(registry, network, { width: 25, height: 20 });
  bindManualPositions(registry, network, 0, false);
  const entity = network.nodes.find(node => node.manualPlacement)!.entity;
  expect(entity.position).toEqual({ x: Math.floor((25 - bounds.width) / 2), y: Math.floor((20 - bounds.height) / 2) });
  expect(entity.rotation).toBe(0);
});

it("存取口只关联所属边；边方向、种子恢复与独立边界裁判保持一致", async () => {
  const request = await prepared(), manual = request.manualLayout!;
  const referenceNode = manual.preparation.nodes.find(node => node.definitionId === "unloader_1")!;
  const current = { ...request, options: { ...request.options, warehouseBus: "u-shaped" as const }, manualLayout: { ...manual,
    orientation: "free" as const, boundary: { position: null, rotation: 90 as const, assignments: [{ referenceNode, side: "left" as const }] } } };
  current.manualLayout.preparation = await prepareManualLayout(registry, current);
  expect(() => assertManualLayoutReady(registry, current)).not.toThrow();
  const network = createManualProductionNetwork(registry, current);
  configureManualFrame(registry, network, { width: 35, height: 35 }, 1);
  const placement = new PlannerPlacement(registry, 35, 1, 1, 1, 1);
  await prepareProductionDevices(registry, network, placement, 0, resolveSearchProfile(), { strategy: "compact" }, () => {});
  stabilizeManualNodes(registry, network, current.manualLayout.preparation);
  bindManualPositions(registry, network);
  // AI-CORRECTION 2026-11-29：逐口选边绑定真实口，空画布没有实际设备组或虚拟方向。
  // Original assertion: expect(network.manualTransform!.rotation).toBe(90);
  expect(network.manualTransform).toBeUndefined();
  // AI-CORRECTION 2026-11-21：最终底边固定南向，left身份恒为西，旧free方向不再共转所属边。
  // Original assertion: expect(network.manualBoundaryRotation).toBe(180);
  // AI-CORRECTION 2026-11-29：独立物理边不再依赖已废弃的方向标记。
  // Original assertion: expect(network.manualBoundaryRotation).toBe(0);
  expect(network.manualBoundaryRotation).toBeUndefined();
  // AI-CORRECTION 2026-11-21：最终底边固定南向，left身份恒为西，旧free方向不再共转所属边。
  // Original assertion: expect(manualWarehouseMask(network)).toBe(11);
  expect(manualWarehouseMask(network)).toBe(14);
  const index = network.nodes.findIndex(node => node.manualBoundaryReference?.id === referenceNode.id);
  expect(network.nodes[index]!.manualPlacement).toBeUndefined();
  const boundary = new PlannerBoundary(registry, network, { width: 35, height: 35 });
  // AI-CORRECTION 2026-11-21：最终底边固定南向，left身份恒为西，旧free方向不再共转所属边。
  // Original assertion: expect(boundary.allowedSides(index)).toBe(2);
  expect(boundary.allowedSides(index)).toBe(8);
  // AI-CORRECTION 2026-11-21：最终底边固定南向，left身份恒为西，旧free方向不再共转所属边。
  // Original assertion: expect(boundary.proposals(index).every(pose => boundary.entries.find(entry => entry.index === index)!.geometry[pose.rotation / 90]!.edge === "EAST")).toBe(true);
  expect(boundary.proposals(index).every(pose => boundary.entries.find(entry => entry.index === index)!.geometry[pose.rotation / 90]!.edge === "WEST")).toBe(true);
  const seed = capturePlannerSeed(current, network, [], [], 35, 35);
  // AI-CORRECTION 2026-11-21：最终底边固定南向，left身份恒为西，旧free方向不再共转所属边。
  // Original assertion: expect(restorePlannerSeed(registry, current, seed).network.nodes[index]!.manualBoundarySide).toBe(1);
  expect(restorePlannerSeed(registry, current, seed).network.nodes[index]!.manualBoundarySide).toBe(3);
  // AI-CORRECTION 2026-11-21：最终底边固定南向，left身份恒为西，旧free方向不再共转所属边。
  // Original assertion: const forged = structuredClone(seed); forged.network.manualBoundaryRotation = 0;
  // AI-CORRECTION 2026-11-29：恢复按逐口职责重建方向，篡改真实关联仍应拒绝。
  // Original code: const forged = structuredClone(seed); forged.network.manualBoundaryRotation = 90;
  // Original assertion: expect(() => restorePlannerSeed(registry, current, forged)).toThrow("方向");
  const forged = structuredClone(seed);
  forged.network.nodes[index]!.manualBoundaryReference = { ...referenceNode, id: "unrelated-warehouse-port" };
  expect(() => restorePlannerSeed(registry, current, forged)).toThrow("职责");
  // AI-CORRECTION 2026-11-29：同一存取口可同时指定摆位和所属边，但两个引用必须一致。
  const placed = { referenceNode, position: { x: 0, y: 0 }, rotation: 180 as const };
  expect(() => validateManualLayout(registry, { ...current, manualLayout: { ...current.manualLayout, placements: [placed] } })).not.toThrow();
  expect(() => validateManualLayout(registry, { ...current, manualLayout: { ...current.manualLayout,
    placements: [{ ...placed, referenceNode: { ...referenceNode, purpose: "product" } }] } })).toThrow("不同职责");
  const narrowed = { ...current, options: { ...current.options, warehouseBus: "straight" as const } };
  const preparation = await prepareManualLayout(registry, narrowed);
  expect(preparation.placementIssues).toContainEqual({ kind: "boundary-side-unavailable", nodeIds: [referenceNode.id] });
  expect(() => assertManualLayoutReady(registry, { ...narrowed, manualLayout: { ...narrowed.manualLayout, preparation } })).toThrow("标红");
});
