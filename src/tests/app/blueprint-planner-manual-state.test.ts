import { transformManualPlacement } from "@/shared/geometry/manual-layout-transform";
import { projectManualBoundaryRect } from "@/shared/geometry/manual-boundary-position";
import { resolveEntityGridRect } from "@/shared/geometry/power-range";
import { expect, it } from "vitest";
import { createAppTestWorkspace } from "../helpers/app-test-workspace";
import { createBlueprintPlannerHost } from "@/blueprint-planner/blueprint-planner-host";
import { parsePlannerTaskFile } from "@/blueprint-planner/task-checkpoint";
import type { BlueprintPlannerRequest } from "@/domain/blueprint-planner";
import separator from "../blueprint-planner/fixtures/separator-core.json";
import input from "../blueprint-planner/fixtures/environment-supply.json";

it.each([{ request: input, hasPorts: false }, { request: separator.request, hasPorts: true }])("人工草稿保存、关闭、复制、导出及撤销保持独立：存取口 $hasPorts", async ({ request, hasPorts }) => {
  const { workspace, app } = createAppTestWorkspace();
  const planner = createBlueprintPlannerHost(workspace, { storage: null });
  const controller = app.blueprintPlannerDialog;
  try {
    await controller.open((request as BlueprintPlannerRequest).plan);
    controller.updateOptions((request as BlueprintPlannerRequest).options);
    const id = controller.viewTaskId!;
    controller.manual.setEnabled(true);
    await controller.manual.prepare(controller.getRequest());
    expect(controller.manual.error).toBeNull();
    expect(controller.manual.layout?.mode).toBe("recipe");
    const node = controller.manual.layout!.preparation.nodes.find(node => node.purpose === "production")!;
    const port = controller.manual.layout!.preparation.nodes.find(node => node.definitionId === "unloader_1")!;
    controller.manual.setOrientation("fixed");
    controller.manual.setBoundaryRotation(90);
    if (hasPorts) {
      expect(port).toBeDefined();
      controller.manual.setBoundarySide(port, "base");
      expect(controller.manual.layout!.boundary.assignments).toHaveLength(1);
      controller.manual.undo();
      expect(controller.manual.layout!.boundary.assignments).toHaveLength(0);
      controller.manual.redo();
    }
    await controller.manual.prepare(controller.getRequest());
    const position = hasPorts ? { x: -140, y: -250 } : { x: 4, y: 5 };
    controller.manual.place(node, position);
    controller.manual.rotate();
    // 2026-11-13：新增存取口场景的设备不是正方形；保存的是旋转后锚点，而非放置前锚点。
    const rotated = structuredClone(controller.manual.layout!.placements[0]!);
    expect(rotated.rotation).toBe(90);
    if (hasPorts) expect(rotated.position.x < 0 && rotated.position.y < 0).toBe(true);
    const definition = workspace.registry.queries.findEntityDefinition(rotated.referenceNode.definitionId)!;
    const rect = projectManualBoundaryRect(resolveEntityGridRect({ definition, entity: {
      id: rotated.referenceNode.id, definitionId: definition.id, position: rotated.position,
      rotation: rotated.rotation, config: {}, tags: [],
    } }), 90);
    const boundaryPosition = { base: rect.y + rect.height + 3, left: rect.x - 4, right: rect.x + rect.width + 5 };
    controller.manual.setBoundaryPosition(boundaryPosition);
    await controller.manual.prepare(controller.getRequest());
    await controller.saveProductionTask();
    const draft = planner.queries.exportTask(id);
    expect(parsePlannerTaskFile(JSON.parse(JSON.stringify(draft)), workspace.registry).request.manualLayout)
      .toMatchObject({ orientation: "fixed", boundary: { rotation: 90, position: boundaryPosition, assignments: hasPorts ? [{ referenceNode: { id: port.id }, side: "base" }] : [] } });
    expect((parsePlannerTaskFile(JSON.parse(JSON.stringify(draft)), workspace.registry).request as BlueprintPlannerRequest)
      .manualLayout?.placements[0]).toEqual(rotated);
    controller.manual.setEnabled(false);
    await controller.saveProductionTask();
    expect(controller.manual.layout?.placements).toHaveLength(1);
    await controller.duplicateTask();
    const copy = controller.viewTaskId!;
    expect(copy).not.toBe(id);
    controller.manual.setEnabled(true);
    // AI-CORRECTION 2026-11-21：复制旧固定草稿后首次编辑将逆转角落到实体，原任务导出仍保留旧表达。
    expect(controller.manual.layout).toMatchObject({ orientation: "fixed", boundary: { rotation: 0, position: boundaryPosition, assignments: hasPorts ? [{ side: "base" }] : [] } });
    const materialized = transformManualPlacement(rotated, definition, { rotation: 270, translation: { x: 0, y: 0 } });
    expect(controller.manual.layout!.placements[0]).toEqual(materialized);
    controller.manual.select(node.id); controller.manual.remove();
    expect(controller.manual.layout?.placements).toHaveLength(0);
    controller.manual.undo();
    expect(controller.manual.layout?.placements).toHaveLength(1);
    await controller.saveProductionTask();
    expect((planner.queries.getLastRequest(id) as BlueprintPlannerRequest).manualLayout?.enabled).toBe(false);
    expect((planner.queries.getLastRequest(copy) as BlueprintPlannerRequest).manualLayout?.enabled).toBe(true);
    const restoredId = await planner.actions.importTask(JSON.parse(JSON.stringify(draft)));
    expect(restoredId).not.toBe(id);
    await controller.selectTask(restoredId, planner.queries.getLastRequest(restoredId) ?? undefined);
    expect(controller.manual.layout).toMatchObject({ enabled: true, orientation: "fixed",
      boundary: { rotation: 90, position: boundaryPosition,
        assignments: hasPorts ? [{ referenceNode: { id: port.id }, side: "base" }] : [] } });
    expect(controller.manual.layout!.placements[0]).toEqual(rotated);
    const restoredSession = controller.manual.ensureSession();
    expect(controller.manual.layout!.boundary.rotation).toBe(0);
    expect(controller.manual.layout!.placements[0]).toEqual(materialized);
    expect(restoredSession.source.snapshot.getSnapshot().space.areas[0]!.bounds).toEqual({
      minX: boundaryPosition.left, maxX: boundaryPosition.right, minY: null, maxY: boundaryPosition.base,
    });
  } finally { planner.dispose(); app.dispose(); }
});

it("空画布设置物理边可以直接规划，冻结拓扑后需要确认相同任务的清单", async () => {
  const { workspace, app } = createAppTestWorkspace();
  const planner = createBlueprintPlannerHost(workspace, { storage: null });
  const controller = app.blueprintPlannerDialog;
  try {
    await controller.open((separator.request as BlueprintPlannerRequest).plan);
    controller.updateOptions((separator.request as BlueprintPlannerRequest).options);
    controller.manual.setEnabled(true);
    controller.manual.setBusEdge("base", "top");
    expect(controller.manual.layout?.placements).toEqual([]);
    expect(controller.manual.blocked()).toBe(false);
    controller.manual.setMode("topology");
    expect(controller.manual.blocked()).toBe(true);
    await controller.manual.prepare(controller.getRequest());
    expect(controller.manual.blocked()).toBe(false);
    expect(controller.manual.layout?.boundary.busEdges?.base).toBe("top");
    const saved = structuredClone(controller.manual.layout!);
    controller.manual.load({ ...saved, mode: "recipe", orientation: "free",
      boundary: { ...saved.boundary, position: { base: null, left: 0, right: 20 } } });
    expect(controller.manual.placementMode).toBe("absolute");
    expect(controller.manual.blocked()).toBe(false);
  } finally { planner.dispose(); app.dispose(); }
});

it("切换任务会取消旧准备，迟到的结果不能覆盖新任务", async () => {
  const { workspace, app } = createAppTestWorkspace();
  const planner = createBlueprintPlannerHost(workspace, { storage: null });
  const controller = app.blueprintPlannerDialog;
  try {
    await controller.open((input as BlueprintPlannerRequest).plan);
    controller.manual.setEnabled(true);
    const pending = controller.manual.prepare(controller.getRequest());
    await controller.open({ ...(input as BlueprintPlannerRequest).plan, name: "新的任务" });
    await pending;
    expect(controller.plan?.name).toBe("新的任务");
    expect(controller.manual.layout).toBeUndefined();
    expect(controller.manual.loading).toBe(false);
  } finally { planner.dispose(); app.dispose(); }
});

// AI-REMOVED 2026-11-21:
// Reason: 可编辑旧固定草稿需一次性物化朝向，画布与交付一致。
// Trigger: REQ-051 最新确认。
// Evidence: 复制后首次setEnabled进入ensureSession，完整footprint逆转角已应用。
// Replacement: 上方materialized实体与局部边界断言。
// Risk: Low。
// Human Review: Required
// Original code:
//     expect(controller.manual.layout).toMatchObject({ orientation: "fixed", boundary: { rotation: 90, position: boundaryPosition, assignments: hasPorts ? [{ side: "base" }] : [] } });
//       minX: -boundaryPosition.base, maxX: null, minY: boundaryPosition.left, maxY: boundaryPosition.right,

it("存取线物理边独立于朝向，随草稿撤销恢复并在跨形态时归一化", async () => {
  const { workspace, app } = createAppTestWorkspace();
  const planner = createBlueprintPlannerHost(workspace, { storage: null });
  const controller = app.blueprintPlannerDialog;
  try {
    await controller.open((separator.request as BlueprintPlannerRequest).plan);
    controller.updateOptions((separator.request as BlueprintPlannerRequest).options);
    controller.manual.setEnabled(true);
    await controller.manual.prepare(controller.getRequest());
    controller.updateOptions({ warehouseBus: "corner" });
    const port = controller.manual.layout!.preparation.nodes.find(node => node.definitionId === "unloader_1")!;
    controller.manual.setBoundarySide(port, "left");
    controller.manual.setBusEdge("base", "top");
    controller.manual.setBusEdge("left", "right");
    expect(controller.manual.layout!.boundary).toMatchObject({ busEdges: { base: "top", left: "right" }, assignments: [{ side: "left" }] });
    controller.manual.undo();
    expect(controller.manual.layout!.boundary.busEdges).toEqual({ base: "top", left: "left" });
    controller.manual.redo();
    expect(controller.manual.layout!.boundary.busEdges).toEqual({ base: "top", left: "right" });
    controller.manual.setPlacementMode("relative-free");
    expect(controller.manual.layout!.boundary.busEdges).toEqual({ base: "top", left: "right" });
    await controller.saveProductionTask();
    const id = controller.viewTaskId!;
    controller.close();
    await controller.selectTask(id);
    expect(controller.manual.layout!.boundary.busEdges).toEqual({ base: "top", left: "right" });
    controller.updateOptions({ warehouseBus: "straight" });
    expect(controller.manual.layout!.boundary.busEdges).toEqual({ base: "top" });
    controller.manual.setBusEdge("base", "right");
    controller.updateOptions({ warehouseBus: "u-shaped" });
    expect(controller.manual.layout!.boundary.busEdges).toEqual({ base: "bottom", left: "left", right: "right" });
  } finally { planner.dispose(); app.dispose(); }
});
