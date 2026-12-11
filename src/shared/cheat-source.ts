export const CHEAT_SOURCE_STORAGE_GROUP_ID = "infinite_output_buffer";
export const CHEAT_SOURCE_RATE_CONFIG_KEY = "cheatSource.itemsPerMinute";
export const CHEAT_SOURCE_BATCH_SECONDS = 60;

const maxItemsPerMinuteByDefinitionId: ReadonlyMap<string, number> = new Map([
  ["cheat_infinite_solid", 120],
  ["cheat_infinite_liquid", 480],
  ["cheat_infinite_gas", 480],
]);

export function getCheatSourceBatchLimit(definitionId: string): number | undefined {
  return maxItemsPerMinuteByDefinitionId.get(definitionId);
}

export function resolveCheatSourceBatchSize(configured: unknown, limit: number): number {
  return typeof configured === "number" && Number.isFinite(configured)
    ? Math.max(1, Math.min(limit, Math.trunc(configured)))
    : limit;
}
