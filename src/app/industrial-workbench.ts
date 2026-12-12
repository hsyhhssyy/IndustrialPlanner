import type { BaseDefinition } from "@/domain/registry";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import { isDraftBase, isRegionalBaseId, REGIONAL_DRAFT_ID } from "@/shared/simulation-engine";
import { SHORTCUT_KEY } from "./actions/keyboard-shortcut-manager";

export function baseDisplayName(base: BaseDefinition, translate: (key: string) => string): string {
  const key = isDraftBase(base) ? "baseProblems.baseName.draft_box" : `baseProblems.baseName.${base.id}`;
  const label = translate(key);
  return label === key ? base.name : label;
}

const sharedShortcuts = new Set<string>([
  SHORTCUT_KEY.OPEN_TOOLBOX, SHORTCUT_KEY.TOGGLE_BASE_PANEL, SHORTCUT_KEY.TOGGLE_HISTORY_PANEL,
  SHORTCUT_KEY.TOGGLE_PLACEMENT_PANEL, SHORTCUT_KEY.ROTATE_VIEWPORT, SHORTCUT_KEY.PAN_VIEWPORT_UP,
  SHORTCUT_KEY.PAN_VIEWPORT_DOWN, SHORTCUT_KEY.PAN_VIEWPORT_LEFT, SHORTCUT_KEY.PAN_VIEWPORT_RIGHT,
]);
const draftShortcuts = new Set<string>([
  SHORTCUT_KEY.ROTATE, SHORTCUT_KEY.QUICK_PLACE, SHORTCUT_KEY.BASIC_PRODUCTION, SHORTCUT_KEY.UNDO, SHORTCUT_KEY.REDO,
]);

export function supportsShortcut(baseId: string | null, key: string): boolean {
  return baseId === null || !isRegionalBaseId(baseId) || sharedShortcuts.has(key)
    || (baseId === REGIONAL_DRAFT_ID && draftShortcuts.has(key));
}

/** 共享同一份入口资格，供工作台恢复、按钮和直接动作调用使用。 */
export function isRegionalWorkbench(workspace: WorkspaceContract): boolean {
  const baseId = workspace.editor?.document.getSnapshot().baseId;
  return baseId !== undefined && isRegionalBaseId(baseId);
}

export function supportsPanel(regional: boolean, panel: string): boolean {
  return !regional || panel === "placement" || panel === "base" || panel === "history";
}

export function supportsDialog(regional: boolean, dialog: string, tab: string | null): boolean {
  if (!regional) return true;
  if (dialog === "toolbox") return tab === null || tab === "item-encyclopedia";
  return dialog !== "timeline" && dialog !== "warehouse-stats" && dialog !== "save-blueprint";
}
