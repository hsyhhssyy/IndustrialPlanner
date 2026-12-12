import { observer } from "mobx-react-lite";
import { useCallback } from "react";
import type { WorldDocument } from "@/domain/document/world-document";
import { useEditorDocumentSnapshot } from "../hooks";

import {
  SWITCH_DEVICE_MODE_BUTTON_ID,
  canSwitchEntityVariantDefinition,
} from "@/app/entity-variant-availability";
import type { AppHost } from "@/app/host/app-host";
import { CanvasFloatingToolbarButtonStrip } from "@/app/shell/shared/canvas-floating-toolbar-button-strip";
import type { CanvasFloatingToolbarButtonId } from "@/app/state/state-impl";
import styles from "@/app/shell/app-shell.module.scss";
import { cm } from "@/app/shell/shared/css-module-class";

export const SELECTION_LOGISTICS_SEGMENT_BUTTON_IDS = [
  "canvas-floating-toolbar-button-delete-upstream-segment",
  "canvas-floating-toolbar-button-delete-many",
  "canvas-floating-toolbar-button-delete-downstream-segment",
] as const satisfies readonly CanvasFloatingToolbarButtonId[];

export const SelectionInspectorActionStrip = observer(function SelectionInspectorActionStrip({
  appHost,
  variant = "sticky",
}: {
  appHost: AppHost;
  variant?: "sticky" | "inline";
}) {
  const editor = appHost.workspace.editor;
  const selectedIds = JSON.stringify(editor?.state.collections.selection ?? []);
  const selectDefinitions = useCallback((document: WorldDocument) => JSON.stringify([
    document.baseId,
    ...(JSON.parse(selectedIds) as string[]).map((id) => document.entities[id]?.definitionId),
  ]), [selectedIds]);
  useEditorDocumentSnapshot(editor, selectDefinitions);

  if (editor === null) {
    return null;
  }

  const selectionIds = [...editor.state.collections.selection];
  const canSaveBlueprint = selectionIds.length > 1;
  const canSwitchVariant = canSwitchSelectedEntityVariant(appHost, selectionIds);

  if (selectionIds.length === 0) {
    return null;
  }

  const isLogisticsSelection = selectionIds.every((entityId) => {
    const entity = editor.queries.getEntityById(entityId);

    return (
      entity !== null
      && appHost.workspace.registry.queries.isDedicatedLogisticsDevice(entity.definitionId)
    );
  });
  const generalButtonIds = resolveSelectionActionButtonIds({
    canSaveBlueprint,
    canSwitchVariant,
    isDedicatedLogistics: isLogisticsSelection,
  }).filter((buttonId) => appHost.mainCanvas.getFloatingButtonAvailability(buttonId).supported);
  if (generalButtonIds.length === 0) {
    return null;
  }

  const locale = appHost.state.settings.locale;

  return (
    <section
      aria-label={locale === "zh-CN" ? "选中操作" : "Selection Actions"}
      className={cm(styles, variant === "inline"
        ? "selection-inspector-action-group is-inline"
        : "selection-inspector-action-group")}
      data-selection-action-strip
    >
      <div
        className={cm(styles, "selection-inspector-action-button-list")}
        style={{
          gridTemplateColumns: `repeat(${generalButtonIds.length}, minmax(0, 1fr))`,
        }}
      >
        <CanvasFloatingToolbarButtonStrip
          canvas={appHost.mainCanvas}
          buttonClassName={cm(styles, "selection-inspector-action-button")}
          buttonIds={generalButtonIds}
          iconClassName={cm(styles, "selection-inspector-action-icon")}
          labelClassName={cm(styles, "selection-inspector-action-label")}
          showLabels
        />
      </div>
    </section>
  );
});

function resolveSelectionActionButtonIds(options: {
  canSaveBlueprint: boolean;
  canSwitchVariant: boolean;
  isDedicatedLogistics: boolean;
}): readonly CanvasFloatingToolbarButtonId[] {
  const buttonIds: CanvasFloatingToolbarButtonId[] = [];

  if (!options.isDedicatedLogistics) {
    buttonIds.push("canvas-floating-toolbar-button-move");
  }

  if (options.canSwitchVariant) {
    buttonIds.push(SWITCH_DEVICE_MODE_BUTTON_ID);
  }

  if (options.canSaveBlueprint) {
    buttonIds.push("canvas-floating-toolbar-button-save-blueprint");
  }

  buttonIds.push("canvas-floating-toolbar-button-delete");
  return buttonIds;
}

function canSwitchSelectedEntityVariant(
  appHost: AppHost,
  selectionIds: readonly string[],
): boolean {
  if (selectionIds.length !== 1) {
    return false;
  }

  const entityId = selectionIds[0];
  if (entityId === undefined) {
    return false;
  }

  const entity = appHost.workspace.editor?.queries.getEntityById(entityId) ?? null;
  return entity !== null && canSwitchEntityVariantDefinition({
    canvas: appHost.mainCanvas,
    definitionId: entity.definitionId,
  });
}
