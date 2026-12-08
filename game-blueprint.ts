import type { BlueprintDocument } from "./src/domain/document/blueprint-document";
import { createRegistryContract } from "./src/registry";
import { convertGameBlueprint as convertWithRegistry } from "./src/shared/game-blueprint";
import {
  exportGameBlueprint as exportWithRegistry,
  type GameBlueprintExportResult,
} from "./src/shared/game-blueprint-export";

const registry = createRegistryContract();

export function convertGameBlueprint(input: unknown, options?: { baseId?: string }): BlueprintDocument {
  return convertWithRegistry(input, registry, options);
}

export function exportGameBlueprint(input: unknown): GameBlueprintExportResult {
  return exportWithRegistry(input, registry);
}
