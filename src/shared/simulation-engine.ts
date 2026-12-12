import type { BaseDefinition } from "@/domain/registry";
import type { SimulationEngineKind } from "@/domain/simulation";

export type IndustrialMode = "factorio" | "regional";

export const REGIONAL_REGION = "白垩洲";
export const REGIONAL_BASE_ID = "regional_main";
export const REGIONAL_DRAFT_ID = "regional_draft_box";
export const REGIONAL_BUILDING_ID = "regional_test_building";
export const VALLEY_DRAFT_ID = "valley4_draft_box";
export const WULING_DRAFT_ID = "draft_box";

export function isDraftBase(base: BaseDefinition): boolean {
  return base.isDraft === true;
}

export function isDraftBaseId(baseId: string): boolean {
  return baseId === WULING_DRAFT_ID || baseId === VALLEY_DRAFT_ID || baseId === REGIONAL_DRAFT_ID;
}

export function isRegionalBaseId(baseId: string): boolean {
  return baseId === REGIONAL_BASE_ID || baseId === REGIONAL_DRAFT_ID;
}

/** 工业模式的可用范围先于活动筛选和具体地块的放置规则。 */
export function isEntityAvailableForBase(definitionId: string, baseId: string): boolean {
  if (definitionId === REGIONAL_BUILDING_ID) return baseId === REGIONAL_DRAFT_ID;
  return !isRegionalBaseId(baseId);
}

export function isRegionalMember(base: BaseDefinition, current: BaseDefinition): boolean {
  return !isDraftBase(current) && !isDraftBase(base) && base.tag === current.tag;
}

const regionModes: ReadonlyMap<string, IndustrialMode> = new Map<string, IndustrialMode>([
  ["四号谷地", "factorio"],
  ["武陵", "factorio"],
  [REGIONAL_REGION, "regional"],
]);

const defaultEngineByMode: Record<IndustrialMode, SimulationEngineKind> = {
  factorio: "factorio-dense",
  regional: "regional",
};

export function resolveIndustrialModeForBase(
  baseDefinitions: readonly BaseDefinition[],
  baseId: string,
): IndustrialMode | null {
  const regionTag = baseDefinitions.find((base) => base.id === baseId)?.tag;
  const mode = regionTag === undefined ? undefined : regionModes.get(regionTag);
  return mode ?? null;
}

export function resolveSimulationEngineForBase(
  baseDefinitions: readonly BaseDefinition[],
  baseId: string,
): SimulationEngineKind | null {
  const mode = resolveIndustrialModeForBase(baseDefinitions, baseId);
  // 本期区域经营引擎只在地区草稿箱开放。
  if (mode === "regional" && baseId !== REGIONAL_DRAFT_ID) return null;
  return mode === null ? null : defaultEngineByMode[mode];
}
