import { expect, it } from "vitest";
import { createBlueprintPlannerHost } from "@/blueprint-planner/blueprint-planner-host";
import type { BlueprintPlannerRequest } from "@/domain/blueprint-planner";
import { createWorldDocument, type WorldEntity } from "@/domain/document/world-document";
import { EntityCollectionType } from "@/domain/editor/types/editor-types";
import { createAppTestWorkspace, createEditorTestHost } from "../helpers/app-test-workspace";
import fixture from "../blueprint-planner/fixtures/separator-core.json";

it.each(["unloader_1", "loader_1"])("EDA 草图可按边分配仓库口 %s，兼容已摆实体且保留几何和工作台校验", async definitionId => {
  const { app, workspace } = createAppTestWorkspace();
  const planner = createBlueprintPlannerHost(workspace, { storage: null });
  const workbench = createEditorTestHost(workspace);
  const controller = app.blueprintPlannerDialog;
  const request = fixture.request as BlueprintPlannerRequest;
  try {
    await controller.open(request.plan);
    controller.updateOptions({ solidSupply: "warehouse", solidOutput: "warehouse", warehousePortPlacement: "any" });
    controller.manual.setEnabled(true);
    await controller.manual.prepare(controller.getRequest());
    const preparation = controller.manual.preparation;
    const port = preparation.nodes.find(node => node.definitionId === definitionId)!;
    const machine = preparation.nodes.find(node => node.purpose === "production")!;
    expect(port).toBeDefined();
    expect(machine).toBeDefined();
    const original = structuredClone(controller.manual.layout!);
    controller.manual.setBoundarySide(port, "base");
    expect(controller.manual.layout!.boundary.assignments).toEqual([{ referenceNode: port, side: "base" }]);
    expect(controller.manual.layout!.placements).toEqual([]);
    await controller.manual.prepare(controller.getRequest());
    expect(controller.manual.blocked()).toBe(false);

    const position = { x: 20, y: 20 };
    const saved = { ...original, placements: [{ referenceNode: port, position, rotation: 0 as const }] };
    controller.manual.load(saved);
    const restored = controller.manual.ensureSession();
    const entity = Object.values(restored.snapshot.getSnapshot().document.entities)[0]!;
    expect(entity.definitionId).toBe(definitionId);
    expect(restored.editor.queries.getEntityPlacementValidation(entity.id)).toMatchObject({ canPlace: true, reasons: [] });
    expect(restored.editor.state.collections[EntityCollectionType.invalidPlacement]).toEqual([]);

    controller.manual.select(entity.id);
    restored.editor.actions.createMoveOperationDraft();
    const moved = { x: position.x + 3, y: position.y + 2 };
    restored.editor.actions.moveCollectionTo({ collectionType: EntityCollectionType.preview,
      startGridPoint: position, endGridPoint: moved });
    expect(restored.editor.actions.applyMoveOerationDraft()).toBe(true);
    expect(controller.manual.layout!.placements[0]?.position).toEqual(moved);
    expect(restored.editor.state.collections[EntityCollectionType.invalidPlacement]).toEqual([]);
    controller.manual.undo();
    expect(controller.manual.layout!.placements[0]?.position).toEqual(position);

    await controller.manual.prepare(controller.getRequest());
    expect(controller.manual.blocked()).toBe(false);

    controller.manual.place(machine, position);
    expect(controller.manual.layout!.placements).toHaveLength(2);
    expect(restored.editor.queries.getEntityPlacementValidation(entity.id).reasons.map(reason => reason.code)).toContain("overlap");
    expect(controller.manual.blocked()).toBe(true);
    const colliding = { referenceNode: machine, position, rotation: 0 as const };
    controller.manual.load({ ...saved, placements: [...saved.placements, colliding] });
    const imported = controller.manual.ensureSession();
    const importedPort = Object.values(imported.snapshot.getSnapshot().document.entities).find(value => value.definitionId === definitionId)!;
    expect(imported.editor.queries.getEntityPlacementValidation(importedPort.id).reasons.map(reason => reason.code)).toContain("overlap");
    expect(controller.manual.invalidPositions()).not.toEqual([]);

    const actual: WorldEntity = { ...entity, id: "disconnected-depot-port" };
    const document = createWorldDocument({ baseId: request.plan.sourceBaseId });
    workbench.internalDocument.setSnapshot({ ...document, entities: { [actual.id]: actual }, entityOrder: [actual.id] });
    expect(workbench.queries.getEntityPlacementValidation(actual.id)).toMatchObject({ canPlace: false,
      reasons: [expect.objectContaining({ code: "warehouse-bus-disconnected" })] });
    expect(workbench.state.collections[EntityCollectionType.invalidPlacement]).toContain(actual.id);
  } finally {
    planner.dispose();
    app.dispose();
    workbench.dispose();
  }
});
