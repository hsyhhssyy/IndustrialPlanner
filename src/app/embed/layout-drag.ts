import { observable, runInAction } from "mobx";
import type { BlueprintDocument } from "@/domain/document/blueprint-document";
import type { ScenePresentation } from "@/domain/document/scene-view-input";
import type { WorldDocument } from "@/domain/document/world-document";
import type { GridPoint } from "@/domain/shared/grid";
import type { EmbedLayout, EmbedLayoutPlacementValidator } from "./blueprint-source";
import type { EmbedInteractiveSupplyTarget } from "./supply-session";

export interface BlueprintEmbedLayoutDrag {
  start(entityId: string): boolean;
  preview(delta: GridPoint): void;
  finish(delta: GridPoint): void;
  cancel(): void;
  getSupplyTarget(target: EmbedInteractiveSupplyTarget): EmbedInteractiveSupplyTarget;
}

interface EmbedLayoutFrame {
  readonly blueprint: BlueprintDocument;
  readonly regionAnnotations: ScenePresentation["regionAnnotations"];
}

export function applyEmbedLayoutDocument(document: WorldDocument, blueprint: BlueprintDocument): WorldDocument {
  return { ...document, entities: blueprint.entities, entityOrder: blueprint.entityOrder,
    slotLinks: blueprint.slotLinks, regions: blueprint.regions };
}

export function createBlueprintEmbedLayoutDrag({ layout, initialFrame, validatePlacement, present, commit }: {
  readonly layout: EmbedLayout;
  readonly initialFrame: EmbedLayoutFrame;
  readonly validatePlacement: EmbedLayoutPlacementValidator;
  present(frame: EmbedLayoutFrame, invalidEntityIds: readonly string[]): void;
  commit(frame: EmbedLayoutFrame, movedIndex: number): void;
}): BlueprintEmbedLayoutDrag {
  let committed = initialFrame;
  let drag: { index: number; origin: GridPoint; entityIds: readonly string[] } | null = null;
  const visualOffset = observable.box<{ index: number; delta: GridPoint } | null>(null, { deep: false });

  function cancel() {
    drag = null;
    if (visualOffset.get() === null) return;
    runInAction(() => {
      visualOffset.set(null);
      present(committed, []);
    });
  }

  return {
    start(entityId) {
      if (drag !== null) return false;
      const index = layout.getInstanceIndex(entityId);
      if (index === undefined) return false;
      const origin = layout.getPosition(index);
      if (origin === undefined) return false;
      const entityIds = committed.blueprint.entityOrder.filter(id => layout.getInstanceIndex(id) === index);
      drag = { index, origin, entityIds };
      return true;
    },
    preview(delta) {
      if (drag === null) return;
      const { index, origin, entityIds } = drag;
      const previous = visualOffset.get()?.delta ?? { x: 0, y: 0 };
      if (delta.x === previous.x && delta.y === previous.y) return;
      const candidate = delta.x === 0 && delta.y === 0 ? null : layout.preview(index, translate(origin, delta), validatePlacement);
      runInAction(() => {
        visualOffset.set(candidate === null ? null : { index, delta });
        present(candidate ?? committed, candidate?.valid === false ? entityIds : []);
      });
    },
    finish(delta) {
      if (drag === null) return;
      const result = layout.move(drag.index, translate(drag.origin, delta), validatePlacement);
      if (result === null) { cancel(); return; }
      drag = null;
      committed = result;
      runInAction(() => {
        visualOffset.set(null);
        commit(result, result.movedIndex);
      });
    },
    cancel,
    getSupplyTarget(target) {
      const offset = visualOffset.get();
      if (offset === null || layout.getInstanceIndex(target.entityId) !== offset.index) return target;
      const position = translate(target.position, offset.delta);
      return target.kind === "fluid" ? { ...target, position, sourcePosition: translate(target.sourcePosition, offset.delta) }
        : { ...target, position };
    },
  };
}

function translate(point: GridPoint, delta: GridPoint): GridPoint {
  return { x: point.x + delta.x, y: point.y + delta.y };
}
