import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import { getRegionalWarehouseItemCapacity } from "@/shared/regional-warehouse-capacity";

export function resolveWarehouseCapacity(workspace: WorkspaceContract, baseId: string): number | null {
  const regionTag = workspace.registry.baseDefinitions.find((base) => base.id === baseId)?.tag;
  if (regionTag === undefined || workspace.app?.state.settings.warehouseCapacityEnabledByRegion?.[regionTag] !== true) {
    return null;
  }
  return getRegionalWarehouseItemCapacity(regionTag);
}
