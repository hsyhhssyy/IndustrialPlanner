import type { BaseDefinition } from "@/domain/registry";
import type { SimulationEngineKind } from "@/domain/simulation";

type IndustrialMode = "factorio";

const regionModes: ReadonlyMap<string, IndustrialMode> = new Map<string, IndustrialMode>([
  ["四号谷地", "factorio"],
  ["武陵", "factorio"],
  ["草稿箱", "factorio"],
]);

const defaultEngineByMode: Record<IndustrialMode, SimulationEngineKind> = {
  factorio: "factorio-dense",
};

export function resolveSimulationEngineForBase(
  baseDefinitions: readonly BaseDefinition[],
  baseId: string,
): SimulationEngineKind | null {
  const regionTag = baseDefinitions.find((base) => base.id === baseId)?.tag;
  const mode = regionTag === undefined ? undefined : regionModes.get(regionTag);
  return mode === undefined ? null : defaultEngineByMode[mode];
}
