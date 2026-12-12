import type { SimulationEngineKind } from "@/domain/simulation";
import type { BlueprintRunner } from "./blueprint";
import { executeFactorioDenseBlueprint } from "./factorio-dense/blueprint-execution";

export const BLUEPRINT_RUNNERS = {
  "factorio-dense": executeFactorioDenseBlueprint,
} satisfies Partial<Record<SimulationEngineKind, BlueprintRunner>>;
