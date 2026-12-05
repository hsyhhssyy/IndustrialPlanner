import type { ItemDefinition } from "@/domain/registry/types/item-definition";
import { getRegionalWarehouseItemCapacity } from "@/shared/regional-warehouse-capacity";
import {
  createRegionalDarkPipeLink,
  type RegionalDarkPipeEndpoint,
  type RegionalDarkPipeLink,
} from "@/shared/dark-pipe-link";

export const REGIONAL_SETTINGS_SCHEMA_VERSION = 2 as const;
export const REGIONAL_SETTINGS_ASSET_ID = "default";

export type RegionalResourceSupplyMode = "infinite" | "rate";

export interface RegionalResourceSetting {
  readonly itemId: string;
  readonly mode: RegionalResourceSupplyMode;
  /** infinite 模式下保留最近一次有限编辑值，不参与仿真。 */
  readonly perMinute: number;
}

export interface RegionalResourceConfig {
  readonly resources: readonly RegionalResourceSetting[];
}

export interface RegionalSettingsAsset {
  readonly schemaVersion: typeof REGIONAL_SETTINGS_SCHEMA_VERSION;
  readonly multiBaseEnabled: boolean;
  readonly warehouseCapacityEnabledByRegion: Readonly<Record<string, boolean>>;
  readonly regions: Readonly<Record<string, RegionalResourceConfig>>;
  readonly darkPipeLinks: readonly RegionalDarkPipeLink[];
}

export function createDefaultRegionalSettingsAsset(): RegionalSettingsAsset {
  return {
    schemaVersion: REGIONAL_SETTINGS_SCHEMA_VERSION,
    multiBaseEnabled: false,
    warehouseCapacityEnabledByRegion: {},
    regions: {},
    darkPipeLinks: [],
  };
}

export function resolveDefaultNaturalRegionalResourceItems(
  itemDefinitions: readonly ItemDefinition[],
): readonly ItemDefinition[] {
  return [...itemDefinitions]
    .filter((item) => (
      item.tags.includes("自然资源")
      && !item.tags.includes("无限供应")
    ))
    .sort(compareItemDefinitions);
}

export function resolveConfigurableRegionalResourceItems(
  itemDefinitions: readonly ItemDefinition[],
): readonly ItemDefinition[] {
  return [...itemDefinitions]
    .filter((item) => !(
      item.tags.includes("自然资源")
      && item.tags.includes("无限供应")
    ))
    .sort(compareItemDefinitions);
}

export function resolveFixedInfiniteRegionalResourceItemIds(
  itemDefinitions: readonly ItemDefinition[],
): readonly string[] {
  return [...itemDefinitions]
    .filter((item) => (
      item.tags.includes("自然资源")
      && item.tags.includes("无限供应")
    ))
    .sort(compareItemDefinitions)
    .map((item) => item.id);
}

export function createInfiniteRegionalResourceSettings(
  itemDefinitions: readonly ItemDefinition[],
): readonly RegionalResourceSetting[] {
  return resolveDefaultNaturalRegionalResourceItems(itemDefinitions).map((item) => ({
    itemId: item.id,
    mode: "infinite",
    perMinute: 10,
  }));
}

export function resolveRegionalResourceSettings(
  asset: RegionalSettingsAsset,
  regionTag: string,
  itemDefinitions: readonly ItemDefinition[],
): readonly RegionalResourceSetting[] {
  const configured = asset.regions[regionTag];
  return configured === undefined
    ? createInfiniteRegionalResourceSettings(itemDefinitions)
    : configured.resources.map(cloneRegionalResourceSetting);
}

export function normalizeRegionalSettingsAsset(
  value: unknown,
  itemDefinitions: readonly ItemDefinition[],
): RegionalSettingsAsset | null {
  if (!isRecord(value)) {
    return null;
  }

  const schemaVersion = value.schemaVersion;
  if (schemaVersion !== 1 && schemaVersion !== REGIONAL_SETTINGS_SCHEMA_VERSION) {
    return null;
  }

  const configurableItemIds = new Set(
    resolveConfigurableRegionalResourceItems(itemDefinitions).map((item) => item.id),
  );
  const rawWarehouseCapacitySettings = value.warehouseCapacityEnabledByRegion;
  const warehouseCapacityEnabledByRegion = Object.fromEntries(
    isRecord(rawWarehouseCapacitySettings)
      ? Object.entries(rawWarehouseCapacitySettings).filter(
          (entry): entry is [string, boolean] =>
            getRegionalWarehouseItemCapacity(entry[0]) !== null && typeof entry[1] === "boolean",
        )
      : [],
  );
  const regionsValue = isRecord(value.regions) ? value.regions : {};
  const regions: Record<string, RegionalResourceConfig> = {};

  for (const [rawRegionTag, rawConfig] of Object.entries(regionsValue)) {
    const regionTag = rawRegionTag.trim();
    if (regionTag.length === 0 || !isRecord(rawConfig) || !Array.isArray(rawConfig.resources)) {
      continue;
    }

    const seenItemIds = new Set<string>();
    const resources = rawConfig.resources.flatMap((rawResource) => {
      const resource = normalizeRegionalResourceSetting(rawResource, configurableItemIds);
      if (resource === null || seenItemIds.has(resource.itemId)) {
        return [];
      }
      seenItemIds.add(resource.itemId);
      return [resource];
    });
    resources.sort((left, right) => left.itemId.localeCompare(right.itemId));
    regions[regionTag] = { resources };
  }

  return {
    schemaVersion: REGIONAL_SETTINGS_SCHEMA_VERSION,
    multiBaseEnabled: value.multiBaseEnabled === true,
    warehouseCapacityEnabledByRegion,
    regions: Object.fromEntries(
      Object.entries(regions).sort(([left], [right]) => left.localeCompare(right)),
    ),
    darkPipeLinks: schemaVersion === 1
      ? []
      : normalizeRegionalDarkPipeLinks(value.darkPipeLinks),
  };
}

export function cloneRegionalSettingsAsset(
  asset: RegionalSettingsAsset,
): RegionalSettingsAsset {
  return {
    schemaVersion: REGIONAL_SETTINGS_SCHEMA_VERSION,
    multiBaseEnabled: asset.multiBaseEnabled,
    warehouseCapacityEnabledByRegion: { ...asset.warehouseCapacityEnabledByRegion },
    regions: Object.fromEntries(
      Object.entries(asset.regions).map(([regionTag, config]) => [
        regionTag,
        { resources: config.resources.map(cloneRegionalResourceSetting) },
      ]),
    ),
    darkPipeLinks: asset.darkPipeLinks.map((link) => ({
      id: link.id,
      inlet: { ...link.inlet },
      outlet: { ...link.outlet },
    })),
  };
}

function normalizeRegionalDarkPipeLinks(value: unknown): readonly RegionalDarkPipeLink[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const endpointKeys = new Set<string>();
  const linkIds = new Set<string>();
  const links: RegionalDarkPipeLink[] = [];
  for (const rawLink of value) {
    if (!isRecord(rawLink)) {
      continue;
    }
    const inlet = normalizeRegionalDarkPipeEndpoint(rawLink.inlet);
    const outlet = normalizeRegionalDarkPipeEndpoint(rawLink.outlet);
    if (inlet === null || outlet === null || inlet.baseId === outlet.baseId) {
      continue;
    }
    const normalized = createRegionalDarkPipeLink({ inlet, outlet });
    const inletKey = createRegionalDarkPipeEndpointKey(inlet);
    const outletKey = createRegionalDarkPipeEndpointKey(outlet);
    if (
      linkIds.has(normalized.id)
      || endpointKeys.has(inletKey)
      || endpointKeys.has(outletKey)
    ) {
      continue;
    }
    linkIds.add(normalized.id);
    endpointKeys.add(inletKey);
    endpointKeys.add(outletKey);
    links.push(normalized);
  }
  return links.sort((left, right) => left.id.localeCompare(right.id));
}

function normalizeRegionalDarkPipeEndpoint(value: unknown): RegionalDarkPipeEndpoint | null {
  if (!isRecord(value) || typeof value.baseId !== "string" || typeof value.entityId !== "string") {
    return null;
  }
  const baseId = value.baseId.trim();
  const entityId = value.entityId.trim();
  return baseId === "" || entityId === "" ? null : { baseId, entityId };
}

function createRegionalDarkPipeEndpointKey(endpoint: RegionalDarkPipeEndpoint): string {
  return `${endpoint.baseId}\u0000${endpoint.entityId}`;
}

export function normalizeRegionalPerMinute(value: number): number {
  if (!Number.isFinite(value)) {
    return 10;
  }
  return Math.max(1, Math.round(value));
}

function normalizeRegionalResourceSetting(
  value: unknown,
  configurableItemIds: ReadonlySet<string>,
): RegionalResourceSetting | null {
  if (!isRecord(value) || typeof value.itemId !== "string") {
    return null;
  }

  const itemId = value.itemId.trim();
  if (!configurableItemIds.has(itemId)) {
    return null;
  }

  const mode = value.mode === "infinite" || value.mode === "rate"
    ? value.mode
    : null;
  if (mode === null) {
    return null;
  }

  if (
    mode === "rate"
    && (
      typeof value.perMinute !== "number"
      || !Number.isSafeInteger(value.perMinute)
      || value.perMinute < 1
    )
  ) {
    return null;
  }

  const perMinute = typeof value.perMinute === "number"
    ? normalizeRegionalPerMinute(value.perMinute)
    : 10;
  return { itemId, mode, perMinute };
}

function cloneRegionalResourceSetting(
  setting: RegionalResourceSetting,
): RegionalResourceSetting {
  return {
    itemId: setting.itemId,
    mode: setting.mode,
    perMinute: setting.perMinute,
  };
}

function compareItemDefinitions(left: ItemDefinition, right: ItemDefinition): number {
  return left.displayOrder - right.displayOrder || left.id.localeCompare(right.id);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
