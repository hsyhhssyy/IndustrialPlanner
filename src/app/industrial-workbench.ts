import type { BaseDefinition } from "@/domain/registry";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import { isDraftBase, isRegionalBaseId } from "@/shared/simulation-engine";
import type { ActivePanel, DialogKey, HelpDialogTabId, ToolboxDialogTabId } from "./state";

export function baseDisplayName(base: BaseDefinition, translate: (key: string) => string): string {
  const key = isDraftBase(base) ? "baseProblems.baseName.draft_box" : `baseProblems.baseName.${base.id}`;
  const label = translate(key);
  return label === key ? base.name : label;
}

export function splitBaseGroup(bases: readonly BaseDefinition[]): {
  formalBases: BaseDefinition[];
  draftBases: BaseDefinition[];
} {
  const formalBases: BaseDefinition[] = [];
  const draftBases: BaseDefinition[] = [];
  for (const base of bases) {
    (isDraftBase(base) ? draftBases : formalBases).push(base);
  }
  return { formalBases, draftBases };
}

export function isRegionalWorkbench(workspace: WorkspaceContract): boolean {
  const baseId = workspace.editor?.document.getSnapshot().baseId;
  return baseId !== undefined && isRegionalBaseId(baseId);
}

export function supportsBlueprintPlanner(workspace: WorkspaceContract): boolean {
  return !isRegionalWorkbench(workspace);
}

/** 面板资格由工作台恢复、按钮和直接动作入口共用。 */
export function supportsPanel(workspace: WorkspaceContract, panel: Exclude<ActivePanel, null>): boolean {
  switch (panel) {
    case "blueprint":
      return workspace.editor?.queries.getOperationAvailability("blueprint-placement").supported ?? true;
    case "region":
      return workspace.editor?.queries.getOperationAvailability("region-edit").supported ?? true;
    case "simulation":
      return !isRegionalWorkbench(workspace);
    default:
      return true;
  }
}

const productionToolboxTabs: ReadonlySet<string> = new Set([
  "production-planning", "module-balancing",
] satisfies ToolboxDialogTabId[]);
const productionHelpTabs: ReadonlySet<string> = new Set([
  "getting-started", "feature-guide",
] satisfies HelpDialogTabId[]);

export function supportsDialog(workspace: WorkspaceContract, dialog: DialogKey, tab: string | null = null): boolean {
  switch (dialog) {
    case "save-blueprint":
      return workspace.editor?.queries.getOperationAvailability("save-blueprint").supported ?? true;
    case "timeline":
    case "warehouse-stats":
      return !isRegionalWorkbench(workspace);
    case "toolbox":
      return tab === null || !productionToolboxTabs.has(tab) || !isRegionalWorkbench(workspace);
    case "help":
      return tab === null || !productionHelpTabs.has(tab) || !isRegionalWorkbench(workspace);
    default:
      return true;
  }
}
