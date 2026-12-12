import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import { getRegionalWarehouseItemCapacity } from "@/shared/regional-warehouse-capacity";
import { isDraftBase } from "@/shared/simulation-engine";

export function resolveWarehouseCapacity(workspace: WorkspaceContract, baseId: string): number | null {
  const base = workspace.registry.baseDefinitions.find((definition) => definition.id === baseId);
  if (base === undefined || isDraftBase(base) || workspace.app?.state.settings.warehouseCapacityEnabledByRegion?.[base.tag] !== true) {
    return null;
  }
  return getRegionalWarehouseItemCapacity(base.tag);
}
