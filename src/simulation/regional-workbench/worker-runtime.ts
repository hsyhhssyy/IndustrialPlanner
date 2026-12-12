import type { RegistryContract } from "@/domain/registry";
import { REGIONAL_BUILDING_ID, resolveSimulationEngineForBase } from "@/shared/simulation-engine";

export type RegionalWorkerRequest =
  | { readonly type: "regional-initialize"; readonly baseId: string; readonly definitionIds: readonly string[] }
  | { readonly type: "regional-advance"; readonly steps: number };

export interface RegionalWorkerResponse {
  readonly type: "regional-state";
  readonly buildingCount: number;
  readonly tickNumber: number;
}

export function createRegionalWorkerRuntime(registry: RegistryContract) {
  let buildingCount = 0;
  let tickNumber = 0;

  return (request: RegionalWorkerRequest): RegionalWorkerResponse => {
    if (request.type === "regional-initialize") {
      if (resolveSimulationEngineForBase(registry.baseDefinitions, request.baseId) !== "regional") {
        throw new Error("The requested base has no regional simulation engine.");
      }
      const building = registry.entityDefinitions.find((definition) => definition.id === REGIONAL_BUILDING_ID);
      if (building === undefined) {
        throw new Error(`Missing regional building definition "${REGIONAL_BUILDING_ID}".`);
      }
      buildingCount = request.definitionIds.filter((id) => id === building.id).length;
    } else {
      const nextTick = tickNumber + request.steps;
      if (!Number.isSafeInteger(request.steps) || request.steps <= 0 || !Number.isSafeInteger(nextTick)) {
        throw new Error("Invalid regional simulation step count.");
      }
      tickNumber = nextTick;
    }

    return { type: "regional-state", buildingCount, tickNumber };
  };
}
