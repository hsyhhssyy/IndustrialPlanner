import type { WorldDocument, WorldEntity } from "@/domain/document/world-document";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import { isBaseBuiltinEntityId, resolveBaseBuiltinEntities, type BaseDefinition } from "@/domain/registry/types/base-definition";
import type { EntityDefinition } from "@/domain/registry/types/entity-definition";
import type { SceneAreaDefinition } from "@/domain/shared/scene-space";
import { resolveBaseAreas } from "./geometry/base-areas";
import { isRectInSceneBounds } from "./geometry/scene-space";
import { getRotatedGridFootprint } from "./geometry/grid";
import { resolveRotatedPortGeometry } from "./geometry/port";
import { isDraftBase, isRegionalMember } from "./simulation-engine";

type FacilityDocument = Pick<WorldDocument, "baseId" | "entities">;

export interface FacilityUsage {
  readonly definitionId: string;
  readonly count: number;
  readonly limit: number;
  readonly contributingBaseIds: readonly string[];
}

interface FacilityTotals {
  deviceCount: number;
  pressure: number;
}

interface MapFacilityUsage extends Readonly<FacilityTotals> {
  readonly id: string;
  readonly name: string;
  readonly deviceCountLimit: number | null;
  readonly pressureLimit: number | null;
  readonly deviceCountContributingBaseIds: readonly string[];
  readonly pressureContributingBaseIds: readonly string[];
}

export interface BaseFacilityUsage {
  readonly maps: readonly MapFacilityUsage[];
  readonly areas: readonly {
    readonly id: string;
    readonly baseId: string;
    readonly name: string;
    readonly facilities: readonly FacilityUsage[];
  }[];
  readonly regionFacilities: readonly FacilityUsage[];
}

interface FacilityEntity {
  readonly entity: WorldEntity;
  readonly definition: EntityDefinition;
}

function resolveAreaMapId(base: BaseDefinition, area: Pick<SceneAreaDefinition, "id">): string {
  const configuredMapId = base.facilityLimits?.areas?.[area.id]?.mapId;
  if (configuredMapId !== undefined) return configuredMapId;
  if (area.id === base.id || base.facilityLimits?.maps?.some((map) => map.id === area.id)) return area.id;
  return `${base.id}:${area.id}`;
}

function resolveRegionFacilities(
  registry: RegistryContract,
  base: BaseDefinition,
): Readonly<Record<string, readonly number[]>> {
  return registry.baseDefinitions.find((definition) =>
    isRegionalMember(definition, base) && definition.facilityLimits?.regionFacilities !== undefined
  )?.facilityLimits?.regionFacilities ?? {};
}

export function resolveBaseFacilityScopeBaseIds(registry: RegistryContract, baseId: string): readonly string[] {
  const base = registry.baseDefinitions.find((definition) => definition.id === baseId);
  if (base === undefined || isDraftBase(base)) return [];

  const mapIds = new Set(base.areas.map((area) => resolveAreaMapId(base, area)));
  const hasRegionLimits = Object.keys(resolveRegionFacilities(registry, base)).length > 0;
  return registry.baseDefinitions.filter((definition) =>
    definition.id !== baseId && !isDraftBase(definition) && (
      (hasRegionLimits && isRegionalMember(definition, base))
      || definition.areas.some((area) => mapIds.has(resolveAreaMapId(definition, area)))
    )
  ).map((definition) => definition.id);
}

export function collectBaseFacilityUsage({
  registry, document, relatedDocuments = [],
}: {
  registry: RegistryContract;
  document: FacilityDocument;
  relatedDocuments?: readonly FacilityDocument[];
}): BaseFacilityUsage {
  const baseById = new Map(registry.baseDefinitions.map((base) => [base.id, base]));
  const currentBase = baseById.get(document.baseId);
  if (currentBase === undefined) return { maps: [], areas: [], regionFacilities: [] };

  const mapDefinitions = new Map(registry.baseDefinitions.flatMap((base) =>
    (isDraftBase(currentBase) ? base.id === currentBase.id : !isDraftBase(base))
      ? (base.facilityLimits?.maps ?? []).map((map) => [map.id, map] as const)
      : [],
  ));
  const mapTotals = new Map(currentBase.areas.map((area) => [
    resolveAreaMapId(currentBase, area),
    {
      name: area.nameplate ?? currentBase.name,
      deviceCount: 0,
      pressure: 0,
      deviceCountContributingBaseIds: new Set<string>(),
      pressureContributingBaseIds: new Set<string>(),
    },
  ]));
  const regionLimits = resolveRegionFacilities(registry, currentBase);
  const regionCounts = new Map<string, Map<string, number>>();
  const areaUsage: BaseFacilityUsage["areas"][number][] = [];
  const documents = new Map(relatedDocuments.map((other) => [other.baseId, other]));
  documents.set(document.baseId, document);

  for (const contributorBaseId of [document.baseId, ...resolveBaseFacilityScopeBaseIds(registry, document.baseId)]) {
    const contributor = documents.get(contributorBaseId);
    const base = baseById.get(contributorBaseId);
    if (contributor === undefined || base === undefined) continue;

    const areas = resolveBaseAreas(base);
    const entitiesByMap = new Map<string, { entities: FacilityEntity[]; fixedDeviceCount: number }>();
    const coreFacilities = new Map<string, Map<string, number>>();
    for (const area of base.areas) {
      const mapId = resolveAreaMapId(base, area);
      if (!mapTotals.has(mapId)) continue;
      const usage = entitiesByMap.get(mapId) ?? { entities: [], fixedDeviceCount: 0 };
      usage.fixedDeviceCount += base.facilityLimits?.areas?.[area.id]?.fixedDeviceCount ?? 0;
      entitiesByMap.set(mapId, usage);
    }
    const entities = new Map(Object.values(contributor.entities).map((entity) => [entity.id, entity]));
    for (const builtin of resolveBaseBuiltinEntities({ baseDefinitions: registry.baseDefinitions, baseId: base.id })) {
      entities.set(builtin.id, builtin);
    }

    for (const entity of entities.values()) {
      const definition = registry.queries.findEntityDefinition(entity.definitionId);
      if (definition === null) continue;

      if (base.tag === currentBase.tag && Object.hasOwn(regionLimits, definition.id)) {
        const byBase = regionCounts.get(definition.id) ?? new Map<string, number>();
        byBase.set(base.id, (byBase.get(base.id) ?? 0) + 1);
        regionCounts.set(definition.id, byBase);
      }

      const footprint = getRotatedGridFootprint(definition.footprint, entity.rotation);
      const rect = { ...entity.position, ...footprint };
      const coreArea = areas.find((area) => isRectInSceneBounds(area.placeableBounds, rect));
      const area = coreArea ?? areas.find((candidate) => isRectInSceneBounds(candidate.outerBounds, rect));
      if (area === undefined) continue;
      const rules = base.facilityLimits?.areas?.[area.id];
      if (isBaseBuiltinEntityId(entity.id) && rules?.ignoredBuiltinDefinitionIds?.includes(definition.id)) continue;

      const mapId = resolveAreaMapId(base, area);
      entitiesByMap.get(mapId)?.entities.push({ entity, definition });
      if (coreArea !== undefined && rules?.facilities !== undefined && Object.hasOwn(rules.facilities, definition.id)) {
        const counts = coreFacilities.get(coreArea.id) ?? new Map<string, number>();
        counts.set(definition.id, (counts.get(definition.id) ?? 0) + 1);
        coreFacilities.set(coreArea.id, counts);
      }
    }

    for (const [mapId, usage] of entitiesByMap) {
      const mapTotal = mapTotals.get(mapId);
      if (mapTotal === undefined) continue;
      const totals = countMapFacilities(registry, usage.entities, usage.fixedDeviceCount);
      mapTotal.deviceCount += totals.deviceCount;
      mapTotal.pressure += totals.pressure;
      if (totals.deviceCount > 0) mapTotal.deviceCountContributingBaseIds.add(base.id);
      if (totals.pressure > 0) mapTotal.pressureContributingBaseIds.add(base.id);
    }

    for (const area of base.areas) {
      const rules = base.facilityLimits?.areas?.[area.id];
      if (base.id === currentBase.id && rules?.facilities !== undefined) {
        areaUsage.push({
          id: area.id,
          baseId: base.id,
          name: area.nameplate ?? base.name,
          facilities: Object.entries(rules.facilities).map(([definitionId, limit]) => {
            const count = coreFacilities.get(area.id)?.get(definitionId) ?? 0;
            return { definitionId, count, limit, contributingBaseIds: count > 0 ? [base.id] : [] };
          }),
        });
      }
    }
  }

  return {
    maps: [...mapTotals.entries()].map(([id, total]) => {
      const map = mapDefinitions.get(id);
      return {
        ...total,
        id,
        name: map?.name ?? total.name,
        deviceCountLimit: map?.deviceCount ?? null,
        pressureLimit: map?.pressure ?? null,
        deviceCountContributingBaseIds: [...total.deviceCountContributingBaseIds],
        pressureContributingBaseIds: [...total.pressureContributingBaseIds],
      };
    }),
    areas: areaUsage,
    regionFacilities: Object.entries(regionLimits).flatMap(([definitionId, tiers]) => {
      if (tiers.length === 0) return [];
      const byBase = regionCounts.get(definitionId) ?? new Map<string, number>();
      return [{
        definitionId,
        count: [...byBase.values()].reduce((total, count) => total + count, 0),
        limit: Math.max(...tiers),
        contributingBaseIds: [...byBase.keys()],
      }];
    }),
  };
}

function countMapFacilities(
  registry: RegistryContract,
  entities: readonly FacilityEntity[],
  fixedDeviceCount: number,
): FacilityTotals {
  let deviceCount = fixedDeviceCount;
  let pressure = fixedDeviceCount;
  const belts: FacilityEntity[] = [];
  const pipes: FacilityEntity[] = [];
  for (const entry of entities) {
    const { definition } = entry;
    if (registry.queries.isBelt(definition.id)) {
      belts.push(entry);
    } else if (registry.queries.isPipe(definition.id)) {
      pipes.push(entry);
    } else {
      deviceCount += definition.facilityUsage?.deviceCount ?? 1;
      pressure += definition.facilityUsage?.pressure ?? 1;
    }
  }

  const belt = countLogisticsUsage(belts, false);
  const pipe = countLogisticsUsage(pipes, true);
  return {
    deviceCount: deviceCount + belt.deviceCount + pipe.deviceCount,
    pressure: pressure + belt.pressure + pipe.pressure,
  };
}

function countLogisticsUsage(segments: readonly FacilityEntity[], isPipe: boolean): FacilityTotals {
  const inputs = new Map<string, { index: number; kind: number }[]>();
  const outputs: { key: string; index: number; kind: number }[] = [];
  const parents = segments.map((_, index) => index);
  const weights = segments.map(({ definition }) => ({
    deviceCount: definition.facilityUsage?.deviceCount ?? 1,
    pressure: definition.facilityUsage?.pressure ?? 1,
  }));

  // 以方向相对的端口边和相容的物料域配对。线路只合并贡献相同的纯物流节。
  segments.forEach(({ entity, definition }, index) => {
    for (const group of definition.portGroups) {
      if (group.isPipe !== isPipe) continue;
      for (const port of group.ports) {
        const { cell, delta } = resolveRotatedPortGeometry({
          footprint: definition.footprint, rotation: entity.rotation, port,
        });
        const x = entity.position.x + cell.x;
        const y = entity.position.y + cell.y;
        const inside = `${x},${y}`;
        const outside = `${x + delta.x},${y + delta.y}`;
        if (group.direction === "input") {
          const key = `${outside}:${inside}`;
          const bucket = inputs.get(key) ?? [];
          bucket.push({ index, kind: group.kind });
          inputs.set(key, bucket);
        } else if (group.direction === "output") {
          outputs.push({ key: `${inside}:${outside}`, index, kind: group.kind });
        }
      }
    }
  });

  const findRoot = (index: number): number => {
    while (parents[index] !== index) {
      parents[index] = parents[parents[index]!]!;
      index = parents[index]!;
    }
    return index;
  };

  for (const output of outputs) {
    for (const input of inputs.get(output.key) ?? []) {
      if ((output.kind & input.kind) === 0) continue;
      const outputWeight = weights[output.index]!;
      const inputWeight = weights[input.index]!;
      if (outputWeight.deviceCount !== inputWeight.deviceCount || outputWeight.pressure !== inputWeight.pressure) continue;
      const outputRoot = findRoot(output.index);
      const inputRoot = findRoot(input.index);
      if (outputRoot !== inputRoot) parents[inputRoot] = outputRoot;
    }
  }

  const totals: FacilityTotals = { deviceCount: 0, pressure: 0 };
  weights.forEach((weight, index) => {
    if (parents[index] !== index) return;
    totals.deviceCount += weight.deviceCount;
    totals.pressure += weight.pressure;
  });
  return totals;
}
