import { Container, Sprite, Texture } from "pixi.js";
import { GridRectIndex } from "@/shared/geometry/grid-rect-index";

import type { WorldEntity } from "@/domain/document/world-document";
import { EntityCollectionType } from "@/domain/editor/types/editor-types";
import type { EntityDefinition } from "@/domain/registry/types/entity-definition";
import type { RegistryQuery } from "@/domain/registry/registry-query";
import { resolveStrongPortOverlayEntityIds } from "@/renderer/move-visual-policy";
import type { GridEdge, GridPoint, GridRectSize, GridRotation } from "@/domain/shared/grid";
import type { SceneBounds } from "@/domain/shared/scene-space";
import { isPointInSceneBounds } from "@/shared/geometry/scene-space";
// AI-REMOVED 2026-11-12:
// Reason: 端口过滤直接读取会话空间。
// Trigger: REQ-048 独立空间。
// Evidence: currentBase 查询已退出。
// Replacement: SceneSource.snapshot.space
// Risk: Low
// Human Review: Required
// Original code:
// import { resolveBaseAreas } from "@/shared/geometry/base-areas";
import {
  FluidDomain,
  ItemDomainFlag,
} from "@/domain/shared/item-domain-flags";
import {
  LOGISTICS_KIND,
  type LogisticsDraftReadonlyState,
  type LogisticsKind,
  type LogisticsPortDirection,
  type LogisticsPortKind,
} from "@/domain/shared/logistics";
import { getRotatedGridFootprint } from "@/shared/geometry/grid";
import { resolveViewportRectFromWorldGridRect } from "@/shared/geometry/viewport-transform";
import { isLogisticsDefinitionSuppressed } from "@/shared/logistics-suppression";
import { resolveAppThemeColorNumber } from "@/shared/theme/app-theme-color";

import type { DecorationLayer } from "./DecorationLayer";
import type { DecorationSyncContext } from "./DecorationSyncContext";

type PortGroupDefinition = EntityDefinition["portGroups"][number];
type PortDefinition = PortGroupDefinition["ports"][number];
type PortChevronMaterial = "solid" | "liquid";
type PortChevronDirection = "input" | "output";
type PortChevronTextureKey = `${PortChevronMaterial}-${PortChevronDirection}`;

const DEGREE_TO_RADIAN = Math.PI / 180;
const PORT_CHEVRON_TEXTURE_KEYS = [
  "solid-input",
  "solid-output",
  "liquid-input",
  "liquid-output",
] as const satisfies readonly PortChevronTextureKey[];

export interface PortOverlayEntry {
  readonly entityId: string;
  readonly portGroupId: string;
  readonly portId: string;
  readonly outsideGridPoint: GridPoint;
  readonly edge: GridEdge;
  readonly material: PortChevronMaterial;
  readonly direction: PortChevronDirection;
  readonly state: "chevron" | "cross";
}

export interface ProductionPipePortGhostEntry {
  readonly entityId: string;
  readonly portGroupId: string;
  readonly portId: string;
  readonly insideGridPoint: GridPoint;
  readonly outsideGridPoint: GridPoint;
  readonly edge: GridEdge;
  readonly variant: "ordinary" | "consumption";
}

interface ResolvedPortEndpoint {
  readonly entityId: string;
  readonly portGroupId: string;
  readonly portId: string;
  readonly insideGridPoint: GridPoint;
  readonly outsideGridPoint: GridPoint;
  readonly edge: GridEdge;
  readonly kind: LogisticsPortKind;
  readonly isPipe: boolean;
  readonly direction: "input" | "output" | "bidirectional";
  readonly material: PortChevronMaterial;
}

interface PortOverlayCandidate {
  readonly endpoint: ResolvedPortEndpoint;
  readonly state: PortOverlayEntry["state"];
}

export function resolveLogisticsPortOverlayEntries(options: {
  readonly entities: readonly WorldEntity[];
  readonly entityDefinitionMap: ReadonlyMap<string, EntityDefinition>;
  readonly kind: LogisticsKind;
  readonly direction: LogisticsPortDirection;
  readonly queries: RegistryQuery;
  readonly occupiedDraftPortKeys?: ReadonlySet<string>;
  // AI-REMOVED 2026-09-26:
  // Reason: 只传主基地尺寸会漏报分区端口，并把空隙当作可连接范围。
  // Trigger: 草稿箱新增独立分区。
  // Evidence: 分区占地必须保留每块矩形的原点。
  // Replacement: basePlaceableRects。
  // Risk: Low。
  // Human Review: Required
  // Original code:
  // readonly basePlaceableArea?: GridRectSize;
  readonly basePlaceableBounds?: readonly SceneBounds[];
}): PortOverlayEntry[] {
  const occupancy = createPortOccupancyIndex(options);
  const candidates: PortOverlayCandidate[] = [];
  const isPipe = options.kind === LOGISTICS_KIND.pipe;

  for (const entity of options.entities) {
    const definition = options.entityDefinitionMap.get(entity.definitionId);
    if (definition === undefined) {
      continue;
    }

    const endpoints = resolveEntityPortEndpoints(entity, definition);
    const occupiedPhysicalPortKeys = resolveOccupiedPhysicalPortKeys(
      endpoints,
      options.occupiedDraftPortKeys,
    );

    for (const endpoint of endpoints) {
      if (occupiedPhysicalPortKeys.has(resolvePhysicalPortKey(endpoint))) {
        continue;
      }

      const directionMatches = endpoint.direction === options.direction
        || endpoint.direction === "bidirectional";
      const kindMatches = endpoint.isPipe === isPipe;
      const endpointKind = resolveLogisticsKindForPortKind(endpoint.isPipe);
      const endpointDirection = endpoint.direction === "bidirectional"
        ? options.direction
        : endpoint.direction;

      if (!canLegallyLeadLogisticsFromPort({
        occupancy,
        endpoint,
        kind: endpointKind,
        direction: endpointDirection,
        entities: options.entities,
        entityDefinitionMap: options.entityDefinitionMap,
        queries: options.queries,
        basePlaceableBounds: endpointKind === LOGISTICS_KIND.belt
          ? options.basePlaceableBounds
          : undefined,
      })) {
        continue;
      }

      candidates.push({
        endpoint,
        state: directionMatches && kindMatches ? "chevron" : "cross",
      });
    }
  }

  return resolvePhysicalPortOverlayEntries(candidates);
}

export function resolveSelectedPortOverlayEntries(options: {
  readonly entities: readonly WorldEntity[];
  readonly selectedEntityIds: ReadonlySet<string>;
  readonly entityDefinitionMap: ReadonlyMap<string, EntityDefinition>;
}): PortOverlayEntry[] {
  if (options.selectedEntityIds.size !== 1) {
    return [];
  }

  const selectedId = options.selectedEntityIds.values().next().value as string | undefined;
  const entity = options.entities.find((candidate) => candidate.id === selectedId);
  if (entity === undefined) {
    return [];
  }

  const definition = options.entityDefinitionMap.get(entity.definitionId);
  if (definition === undefined || definition.tags.includes("ChevronHidden")) {
    return [];
  }

  return resolvePhysicalPortOverlayEntries(
    resolveEntityPortEndpoints(entity, definition).map((endpoint) => ({
      endpoint,
      state: "chevron" as const,
    })),
  );
}

export function resolveProductionPipePortGhostEntries(options: {
  readonly entities: readonly WorldEntity[];
  readonly entityDefinitionMap: ReadonlyMap<string, EntityDefinition>;
  readonly queries: RegistryQuery;
  readonly hiddenEntityIds?: ReadonlySet<string>;
}): ProductionPipePortGhostEntry[] {
  const occupancy = createPortOccupancyIndex(options);
  const entries: ProductionPipePortGhostEntry[] = [];

  for (const entity of options.entities) {
    const definition = options.entityDefinitionMap.get(entity.definitionId);
    if (
      definition === undefined
      || !definition.tags.includes("Producer")
      || definition.tags.includes("ChevronHidden")
      || options.hiddenEntityIds?.has(entity.id)
    ) {
      continue;
    }

    for (const endpoint of resolveEntityPortEndpoints(entity, definition)) {
      if (
        !endpoint.isPipe
        || !canLegallyLeadPipeFromEndpoint({
          occupancy,
          endpoint,
          entities: options.entities,
          entityDefinitionMap: options.entityDefinitionMap,
          queries: options.queries,
        })
      ) {
        continue;
      }

      entries.push({
        entityId: endpoint.entityId,
        portGroupId: endpoint.portGroupId,
        portId: endpoint.portId,
        insideGridPoint: endpoint.insideGridPoint,
        outsideGridPoint: endpoint.outsideGridPoint,
        edge: endpoint.edge,
        variant: isConsumptionPortGroup(definition, endpoint.portGroupId)
          ? "consumption"
          : "ordinary",
      });
    }
  }

  return entries;
}

export function createPortOverlayDecoration(): DecorationLayer {
  const container = new Container();
  const chevronSprites: Sprite[] = [];
  const crossSprites: Sprite[] = [];
  const chevronTextures = new Map<PortChevronTextureKey, Texture>();
  let crossTexture: Texture | null = null;
  let textureVariant: "desktop" | "mobile" | null = null;
  let textureLoadVersion = 0;

  const hideSprites = (): void => {
    for (const sprite of chevronSprites) sprite.visible = false;
    for (const sprite of crossSprites) sprite.visible = false;
  };

  const ensureTextures = (ctx: DecorationSyncContext, useMobile: boolean): boolean => {
    const nextVariant = useMobile ? "mobile" : "desktop";
    if (
      textureVariant === nextVariant
      && chevronTextures.size === PORT_CHEVRON_TEXTURE_KEYS.length
      && crossTexture !== null
    ) {
      return true;
    }

    if (textureVariant === nextVariant) {
      return false;
    }

    textureVariant = nextVariant;
    chevronTextures.clear();
    crossTexture = null;
    hideSprites();
    textureLoadVersion += 1;
    const activeLoadVersion = textureLoadVersion;
    const suffix = useMobile ? "-mobile" : "";

    void Promise.all([
      ...PORT_CHEVRON_TEXTURE_KEYS.map(async (key) => {
        const [material, direction] = key.split("-");
        const texture = await ctx.renderHost.textureManager.getTexture(
          `texture-${material}-port-chevron-${direction}${suffix}`,
        );
        return [key, texture] as const;
      }),
      ctx.renderHost.textureManager.getTexture(`texture-port-cross${suffix}`),
    ]).then((loaded) => {
      if (activeLoadVersion !== textureLoadVersion) {
        return;
      }

      for (let index = 0; index < PORT_CHEVRON_TEXTURE_KEYS.length; index += 1) {
        const entry = loaded[index] as readonly [PortChevronTextureKey, Texture] | undefined;
        if (entry !== undefined) {
          chevronTextures.set(entry[0], entry[1]);
        }
      }
      crossTexture = loaded[PORT_CHEVRON_TEXTURE_KEYS.length] as Texture;
    }).catch(() => {
      // texture manager 自带 fallback；异步异常不应中断 renderer ticker。
    });

    return false;
  };

  return {
    container,
    sync(ctx): void {
      hideSprites();

      const source = ctx.renderHost.input.source;
      const app = ctx.renderHost.input.presentation.getSnapshot();
      if (source === null || app === null) {
        return;
      }

      const entities = source.queries.listEntities().filter((entity) =>
        !isLogisticsDefinitionSuppressed({
          definitionId: entity.definitionId,
          suppressBelts: source.snapshot.getSnapshot().interaction?.suppressBelts ?? false,
          suppressPipes: source.snapshot.getSnapshot().interaction?.suppressPipes ?? false,
          queries: ctx.renderHost.input.source.registry.queries,
        })
      );
      const entityDefinitionMap = new Map(
        ctx.renderHost.input.source.registry.entityDefinitions.map((definition) => [
          definition.id,
          definition,
        ]),
      );
      const draft = source.queries.resolveLogisticsDraftState();
      const logisticsKind = draft?.kind ?? app.logisticsPlacementKind;
      let entries: PortOverlayEntry[];

      if (app.activeTool === "logistics-placement" && logisticsKind !== null) {
        const direction: LogisticsPortDirection = draft !== null
          && draft.headDraftEntityId !== null
          ? "input"
          : "output";
        // AI-REMOVED 2026-11-12:
        // Reason: 端口过滤必须使用会话实际空间，不能回退来源基地。
        // Trigger: REQ-048 无界及内存会话。
        // Evidence: 独立会话允许空间与 sourceBaseId 不同。
        // Replacement: source.snapshot.space.areas
        // Risk: Low
        // Human Review: Required
        // Original code:
        // const currentBase = ctx.renderHost.input.source.registry.baseDefinitions.find(
        // (definition) => definition.id === source.snapshot.getSnapshot().document.baseId,
        // );

        entries = resolveLogisticsPortOverlayEntries({
          entities,
          entityDefinitionMap,
          kind: logisticsKind,
          direction,
          queries: ctx.renderHost.input.source.registry.queries,
          occupiedDraftPortKeys: resolveOccupiedDraftPortKeys(draft),
          basePlaceableBounds: source.snapshot.getSnapshot().space.areas.map(area => area.bounds),
        });
      } else {
        entries = resolveSelectedPortOverlayEntries({
          entities,
          selectedEntityIds: resolveSingleSelectedOrPreviewEntityIds(ctx),
          entityDefinitionMap,
        });
      }

      const useMobile = app.screenProfile.deviceClass === "mobile"
        || app.screenProfile.deviceClass === "tablet";

      if (useMobile) {
        entries = deduplicateEntriesByGridCell(entries);
      }

      if (entries.length === 0) {
        return;
      }
      if (!ensureTextures(ctx, useMobile)) {
        return;
      }

      let chevronIndex = 0;
      let crossIndex = 0;
      for (const entry of entries) {
        const layout = resolvePortEntryViewportLayout(ctx, entry);
        if (layout === null) {
          continue;
        }

        if (entry.state === "cross") {
          if (crossTexture === null) continue;
          const sprite = getOrCreateSprite(crossSprites, crossIndex, container);
          crossIndex += 1;
          sprite.texture = crossTexture;
          // AI-CORRECTION 2026-06-18: 实机端口叉号使用高亮橙红色而非纯红色，配合贴图中的 alpha 柔光还原发光标记。
          sprite.tint = 0xff4b24;
          applyPortSpriteLayout(sprite, layout);
          continue;
        }

        const texture = chevronTextures.get(`${entry.material}-${entry.direction}`);
        if (texture === undefined) continue;
        const sprite = getOrCreateSprite(chevronSprites, chevronIndex, container);
        chevronIndex += 1;
        sprite.texture = texture;
        sprite.tint = resolveAppThemeColorNumber(
          ctx.theme,
          ctx.theme.renderer.portChevronColorKey,
        );
        applyPortSpriteLayout(sprite, layout);
      }
    },
    destroy(): void {
      textureLoadVersion += 1;
      container.destroy({ children: true });
    },
  };
}

function canLegallyLeadLogisticsFromPort(options: {
  occupancy: GridRectIndex<WorldEntity>;
  endpoint: ResolvedPortEndpoint;
  kind: LogisticsKind;
  direction: LogisticsPortDirection;
  entities: readonly WorldEntity[];
  entityDefinitionMap: ReadonlyMap<string, EntityDefinition>;
  queries: RegistryQuery;
  // AI-REMOVED 2026-09-26:
  // Reason: 端口合法范围从单区域尺寸改为多区域完整矩形。
  // Trigger: 草稿箱分离建造区。
  // Evidence: 全部区域的 placeableRect 含各自位置。
  // Replacement: basePlaceableRects。
  // Risk: Low。
  // Human Review: Required
  // Original code:
  // basePlaceableArea?: GridRectSize;
  basePlaceableBounds?: readonly SceneBounds[];
}): boolean {
  const point = options.endpoint.outsideGridPoint;
  // AI-REMOVED 2026-09-26:
  // Reason: 单矩形点判定只接受从原点开始的主区域。
  // Trigger: 不连续分区端口提示。
  // Evidence: 新分区坐标为负，旧检查立即拒绝。
  // Replacement: 下方逐矩形点包含判定。
  // Risk: Low。
  // Human Review: Required
  // Original code:
  // if (
  //   options.basePlaceableArea !== undefined
  //   && (
  //     point.x < 0
  //     || point.y < 0
  //     || point.x >= options.basePlaceableArea.width
  //     || point.y >= options.basePlaceableArea.height
  //   )
  // ) {
  //   return false;
  // }
  if (
    options.basePlaceableBounds !== undefined
    && !options.basePlaceableBounds.some((rect) =>
      isPointInSceneBounds(rect, point)
    )
  ) {
    return false;
  }

  const occupants = findEntitiesAtGridPoint({
    occupancy: options.occupancy,
    gridPoint: point,
    entities: options.entities,
    entityDefinitionMap: options.entityDefinitionMap,
  }).filter((entity) => entity.id !== options.endpoint.entityId);
  if (occupants.length === 0) {
    return true;
  }

  const sameFamilyOccupant = occupants.find((entity) => {
    const definition = options.entityDefinitionMap.get(entity.definitionId);
    return definition !== undefined
      && isDefinitionForLogisticsKind(definition, options.kind, options.queries);
  });
  if (sameFamilyOccupant === undefined) {
    return occupants.every((entity) => {
      const definition = options.entityDefinitionMap.get(entity.definitionId);
      return definition !== undefined
        && isOppositeDedicatedLogisticsDefinition(definition, options.kind, options.queries);
    });
  }

  const neighborDefinition = options.entityDefinitionMap.get(sameFamilyOccupant.definitionId);
  if (neighborDefinition === undefined) {
    return false;
  }

  if (hasFacingConnectedPort({
    sourceEndpoint: options.endpoint,
    neighbor: sameFamilyOccupant,
    neighborDefinition,
    kind: options.kind,
    direction: options.direction,
  })) {
    return false;
  }

  if (!isOrdinaryLogisticsDefinition(
    neighborDefinition,
    options.kind,
    options.queries,
  )) {
    return false;
  }

  const neighborAxis = resolveOrdinaryLogisticsAxis({
    entity: sameFamilyOccupant,
    definition: neighborDefinition,
    kind: options.kind,
  });
  if (neighborAxis === null || neighborAxis === resolveEdgeAxis(options.endpoint.edge)) {
    return false;
  }

  return hasAnyConnectedOrdinaryLogisticsPort({
    occupancy: options.occupancy,
    entity: sameFamilyOccupant,
    definition: neighborDefinition,
    kind: options.kind,
    entities: options.entities,
    entityDefinitionMap: options.entityDefinitionMap,
  });
}

function canLegallyLeadPipeFromEndpoint(options: {
  occupancy: GridRectIndex<WorldEntity>;
  endpoint: ResolvedPortEndpoint;
  entities: readonly WorldEntity[];
  entityDefinitionMap: ReadonlyMap<string, EntityDefinition>;
  queries: RegistryQuery;
}): boolean {
  const directions: readonly LogisticsPortDirection[] = options.endpoint.direction === "bidirectional"
    ? ["input", "output"]
    : [options.endpoint.direction];

  return directions.some((direction) =>
    canLegallyLeadLogisticsFromPort({
      occupancy: options.occupancy,
      endpoint: options.endpoint,
      kind: LOGISTICS_KIND.pipe,
      direction,
      entities: options.entities,
      entityDefinitionMap: options.entityDefinitionMap,
      queries: options.queries,
    })
  );
}

function hasFacingConnectedPort(options: {
  sourceEndpoint: ResolvedPortEndpoint;
  neighbor: WorldEntity;
  neighborDefinition: EntityDefinition;
  kind: LogisticsKind;
  direction: LogisticsPortDirection;
}): boolean {
  const expectedDirection = options.direction === "output" ? "input" : "output";
  const isPipe = options.kind === LOGISTICS_KIND.pipe;
  return resolveEntityPortEndpoints(options.neighbor, options.neighborDefinition).some((endpoint) =>
    endpoint.isPipe === isPipe
    && (endpoint.direction === expectedDirection || endpoint.direction === "bidirectional")
    && pointsEqual(endpoint.outsideGridPoint, options.sourceEndpoint.insideGridPoint)
  );
}

function hasAnyConnectedOrdinaryLogisticsPort(options: {
  occupancy: GridRectIndex<WorldEntity>;
  entity: WorldEntity;
  definition: EntityDefinition;
  kind: LogisticsKind;
  entities: readonly WorldEntity[];
  entityDefinitionMap: ReadonlyMap<string, EntityDefinition>;
}): boolean {
  const isPipe = options.kind === LOGISTICS_KIND.pipe;
  return resolveEntityPortEndpoints(options.entity, options.definition).some((endpoint) => {
    if (endpoint.isPipe !== isPipe) return false;
    const expectedDirection = endpoint.direction === "input" ? "output" : "input";
    return findEntitiesAtGridPoint({
      occupancy: options.occupancy,
      gridPoint: endpoint.outsideGridPoint,
      entities: options.entities,
      entityDefinitionMap: options.entityDefinitionMap,
    }).some((neighbor) => {
      if (neighbor.id === options.entity.id) return false;
      const definition = options.entityDefinitionMap.get(neighbor.definitionId);
      return definition !== undefined
        && resolveEntityPortEndpoints(neighbor, definition).some((neighborEndpoint) =>
          neighborEndpoint.isPipe === isPipe
          && (
            neighborEndpoint.direction === expectedDirection
            || neighborEndpoint.direction === "bidirectional"
          )
          && pointsEqual(neighborEndpoint.outsideGridPoint, endpoint.insideGridPoint)
        );
    });
  });
}

function resolveOrdinaryLogisticsAxis(options: {
  entity: WorldEntity;
  definition: EntityDefinition;
  kind: LogisticsKind;
}): "horizontal" | "vertical" | null {
  const isPipe = options.kind === LOGISTICS_KIND.pipe;
  const axes = new Set(
    resolveEntityPortEndpoints(options.entity, options.definition)
      .filter((endpoint) => endpoint.isPipe === isPipe)
      .map((endpoint) => resolveEdgeAxis(endpoint.edge)),
  );
  return axes.size === 1 ? axes.values().next().value ?? null : null;
}

function resolveEntityPortEndpoints(
  entity: WorldEntity,
  definition: EntityDefinition,
): ResolvedPortEndpoint[] {
  const endpoints: ResolvedPortEndpoint[] = [];
  for (const portGroup of definition.portGroups) {
    const material = resolvePortChevronMaterial(definition, portGroup);
    for (const port of portGroup.ports) {
      const localCell = rotateLocalPortCell({
        footprint: definition.footprint,
        port,
        rotation: entity.rotation,
      });
      const edge = rotateGridEdge(port.edge, entity.rotation);
      const insideGridPoint = {
        x: entity.position.x + localCell.x,
        y: entity.position.y + localCell.y,
      };
      const delta = resolveEdgeDelta(edge);
      endpoints.push({
        entityId: entity.id,
        portGroupId: portGroup.id,
        portId: port.id,
        insideGridPoint,
        outsideGridPoint: {
          x: insideGridPoint.x + delta.x,
          y: insideGridPoint.y + delta.y,
        },
        edge,
        kind: portGroup.kind,
        isPipe: portGroup.isPipe,
        direction: portGroup.direction,
        material,
      });
    }
  }
  return endpoints;
}

function findEntitiesAtGridPoint(options: {
  occupancy: GridRectIndex<WorldEntity>;
  gridPoint: GridPoint;
  entities: readonly WorldEntity[];
  entityDefinitionMap: ReadonlyMap<string, EntityDefinition>;
}): WorldEntity[] {
  // AI-REMOVED 2026-09-16:
  // Reason: 每个端口扫描全场实体改为复用本轮矩形索引。
  // Trigger: 用户要求优化视口拖动与虚影移动。
  // Evidence: Trace 与调用链确认重复布局、全量候选扫描和缓存驱逐。
  // Replacement: GridRectIndex.at
  // Risk: 需验证平移、缩放、旋转与编辑后的正确性。
  // Human Review: Required
  // Original code:
  //   return options.entities.filter((entity) => {
  //     const definition = options.entityDefinitionMap.get(entity.definitionId);
  //     if (definition === undefined) return false;
  //     const footprint = getRotatedGridFootprint(definition.footprint, entity.rotation);
  //     return options.gridPoint.x >= entity.position.x
  //       && options.gridPoint.x < entity.position.x + footprint.width
  //       && options.gridPoint.y >= entity.position.y
  //       && options.gridPoint.y < entity.position.y + footprint.height;
  //   });
  return options.occupancy.at(options.gridPoint);
}

function isDefinitionForLogisticsKind(
  definition: EntityDefinition,
  kind: LogisticsKind,
  queries: RegistryQuery,
): boolean {
  return kind === LOGISTICS_KIND.belt
    ? queries.isBeltFamily(definition.id)
    : queries.isPipeFamily(definition.id);
}

function isOppositeDedicatedLogisticsDefinition(
  definition: EntityDefinition,
  kind: LogisticsKind,
  queries: RegistryQuery,
): boolean {
  return kind === LOGISTICS_KIND.belt
    ? queries.isPipeFamily(definition.id)
    : queries.isBeltFamily(definition.id);
}

function isOrdinaryLogisticsDefinition(
  definition: EntityDefinition,
  kind: LogisticsKind,
  queries: RegistryQuery,
): boolean {
  return kind === LOGISTICS_KIND.belt
    ? queries.isBelt(definition.id)
    : queries.isPipe(definition.id);
}

function resolveSingleSelectedOrPreviewEntityIds(ctx: DecorationSyncContext): ReadonlySet<string> {
  const collections = ctx.renderHost.input.source.snapshot.getSnapshot().interaction?.collections;
  if (collections === undefined) return new Set();
  return resolveStrongPortOverlayEntityIds(
    ctx.renderHost.input.presentation.getSnapshot().moveKind ?? null,
    collections?.[EntityCollectionType.preview],
    collections?.[EntityCollectionType.selection],
  );
}

// AI-REMOVED 2026-12-13:
// Reason: ScenePresentation 不包含 AppHost 或其内部状态。
// Trigger: 恢复未起笔时按传送带或管道选择端口提示。
// Evidence: 没有 Editor 物流草稿时，旧的 AppHost 探测让物流类型恒为空。
// Replacement: sync 优先读取现有 draft.kind，未起笔读取 ScenePresentation.logisticsPlacementKind。
// Risk: Low
// Human Review: Required
//
// Original code:
// function resolveActiveLogisticsKind(ctx: DecorationSyncContext): LogisticsKind | null {
//   const draft = ctx.renderHost.input.source?.queries.resolveLogisticsDraftState();
//   if (draft !== null && draft !== undefined) return draft.kind;
//   const app = ctx.renderHost.input.presentation.getSnapshot();
//   if (app === null || !("internalState" in app)) return null;
//   return (
//     app as unknown as {
//       internalState: {
//         runtime: {
//           logisticsPlacement: {
//             kind: LogisticsKind | null;
//           };
//         };
//       };
//     }
//   ).internalState.runtime.logisticsPlacement.kind;
// }

function resolveOccupiedDraftPortKeys(
  draft: LogisticsDraftReadonlyState | null,
): ReadonlySet<string> {
  if (draft === null || draft.headDraftEntityId === null) return new Set();
  const keys = new Set<string>();
  if (draft.source?.type === "device-port") {
    keys.add(`${draft.source.entityId}:${draft.source.portGroupId}:${draft.source.portId}`);
  }
  if (draft.target?.type === "device-port") {
    keys.add(`${draft.target.entityId}:${draft.target.portGroupId}:${draft.target.portId}`);
  }
  return keys;
}

function resolveEntityPortKey(endpoint: ResolvedPortEndpoint): string {
  return `${endpoint.entityId}:${endpoint.portGroupId}:${endpoint.portId}`;
}

function resolvePhysicalPortKey(endpoint: ResolvedPortEndpoint): string {
  return `${endpoint.entityId}:${endpoint.insideGridPoint.x},${endpoint.insideGridPoint.y}:${endpoint.edge}`;
}

function resolveOccupiedPhysicalPortKeys(
  endpoints: readonly ResolvedPortEndpoint[],
  occupiedDraftPortKeys: ReadonlySet<string> | undefined,
): ReadonlySet<string> {
  const keys = new Set<string>();
  if (occupiedDraftPortKeys === undefined || occupiedDraftPortKeys.size === 0) {
    return keys;
  }

  for (const endpoint of endpoints) {
    if (occupiedDraftPortKeys.has(resolveEntityPortKey(endpoint))) {
      keys.add(resolvePhysicalPortKey(endpoint));
    }
  }
  return keys;
}

/**
 * 同一设备、同一足印格、同一边方向的逻辑 Port 共用一个物理端口提示。
 * 该语义聚合先于桌面拼合与触控端按外侧格覆盖，优先级为 Chevron > Cross > Hidden。
 */
function resolvePhysicalPortOverlayEntries(
  candidates: readonly PortOverlayCandidate[],
): PortOverlayEntry[] {
  const candidateByPhysicalPort = new Map<string, PortOverlayCandidate>();

  for (const candidate of candidates) {
    const key = resolvePhysicalPortKey(candidate.endpoint);
    const current = candidateByPhysicalPort.get(key);
    if (
      current === undefined
      || (current.state === "cross" && candidate.state === "chevron")
    ) {
      candidateByPhysicalPort.set(key, candidate);
    }
  }

  return Array.from(
    candidateByPhysicalPort.values(),
    (candidate) => toPortOverlayEntry(candidate.endpoint, candidate.state),
  );
}

function resolveLogisticsKindForPortKind(isPipe: boolean): LogisticsKind {
  return isPipe ? LOGISTICS_KIND.pipe : LOGISTICS_KIND.belt;
}

/**
 * 触控模式端口去重（同一 grid cell 内）：
 * - 若存在箭头 → 过滤所有叉号，保留全部箭头
 * - 若全是叉号 → 只保留一个
 */
export function deduplicateEntriesByGridCell(
  entries: readonly PortOverlayEntry[],
): PortOverlayEntry[] {
  const groups = new Map<string, PortOverlayEntry[]>();
  for (const entry of entries) {
    const key = `${entry.outsideGridPoint.x},${entry.outsideGridPoint.y}`;
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, [entry]);
    } else {
      group.push(entry);
    }
  }

  const result: PortOverlayEntry[] = [];
  for (const group of groups.values()) {
    const chevrons = group.filter((entry) => entry.state === "chevron");
    if (chevrons.length > 0) {
      result.push(...chevrons);
    } else {
      // 全是叉号，只保留第一个
      result.push(group[0]!);
    }
  }
  return result;
}

function toPortOverlayEntry(
  endpoint: ResolvedPortEndpoint,
  state: PortOverlayEntry["state"],
): PortOverlayEntry {
  return {
    entityId: endpoint.entityId,
    portGroupId: endpoint.portGroupId,
    portId: endpoint.portId,
    outsideGridPoint: endpoint.outsideGridPoint,
    edge: endpoint.edge,
    material: endpoint.material,
    direction: endpoint.direction === "output" ? "output" : "input",
    state,
  };
}

function resolvePortEntryViewportLayout(
  ctx: DecorationSyncContext,
  entry: PortOverlayEntry,
): { x: number; y: number; width: number; height: number; rotation: number } | null {
  const rect = resolveViewportRectFromWorldGridRect({
    gridRect: {
      x: entry.outsideGridPoint.x,
      y: entry.outsideGridPoint.y,
      width: 1,
      height: 1,
    },
    viewportBounds: ctx.viewportBounds,
    viewportCenter: {
      x: ctx.viewportState.centerX,
      y: ctx.viewportState.centerY,
    },
    gridCellPixelSize: ctx.viewportState.gridCellPixelSize,
    displayRotation: ctx.viewportState.displayRotation,
  });
  if (rect === null) return null;
  return {
    x: rect.left + rect.width / 2,
    y: rect.top + rect.height / 2,
    width: rect.width,
    height: rect.height,
    rotation: resolvePortChevronRotation(
      rotateGridEdge(entry.edge, ctx.viewportState.displayRotation),
    ),
  };
}

function applyPortSpriteLayout(
  sprite: Sprite,
  layout: { x: number; y: number; width: number; height: number; rotation: number },
): void {
  sprite.visible = true;
  sprite.x = layout.x;
  sprite.y = layout.y;
  sprite.width = layout.width;
  sprite.height = layout.height;
  sprite.rotation = layout.rotation;
}

function getOrCreateSprite(
  sprites: Sprite[],
  index: number,
  container: Container,
): Sprite {
  const existing = sprites[index];
  if (existing !== undefined) return existing;
  const sprite = new Sprite(Texture.EMPTY);
  sprite.anchor.set(0.5);
  sprite.roundPixels = true;
  sprite.visible = false;
  container.addChild(sprite);
  sprites[index] = sprite;
  return sprite;
}

function resolvePortChevronMaterial(
  definition: EntityDefinition,
  portGroup: PortGroupDefinition,
): PortChevronMaterial {
  if (portGroup.isPipe) return "liquid";
  const storageSlotGroupById = new Map(
    definition.storageSlotGroups.map((slotGroup) => [slotGroup.id, slotGroup]),
  );
  for (const binding of definition.portStorageBindings) {
    if (binding.portGroupId !== portGroup.id) continue;
    const storageSlotGroup = storageSlotGroupById.get(binding.storageSlotGroupId);
    if (
      (
        storageSlotGroup !== undefined
        && (storageSlotGroup.kind & FluidDomain) !== 0
        && (storageSlotGroup.kind & ItemDomainFlag.Solid) === 0
      )
      || storageSlotGroup?.slots.some((slot) => isFluidSlotFilter(slot.itemFilterType))
    ) {
      return "liquid";
    }
  }
  return "solid";
}

function isConsumptionPortGroup(
  definition: EntityDefinition,
  portGroupId: string,
): boolean {
  const consumptionIngredientStorageGroupIds = new Set(
    definition.recipeChannels
      .filter((channel) => channel.type === "consumption-channel")
      .flatMap((channel) => channel.ingredientStorageGroupIds),
  );

  return definition.portStorageBindings.some((binding) =>
    binding.portGroupId === portGroupId
    && consumptionIngredientStorageGroupIds.has(binding.storageSlotGroupId)
  );
}

function isFluidSlotFilter(
  itemFilterType: EntityDefinition["storageSlotGroups"][number]["slots"][number]["itemFilterType"],
): boolean {
  return itemFilterType !== undefined
    && (itemFilterType & FluidDomain) !== 0
    && (itemFilterType & ItemDomainFlag.Solid) === 0;
}

function rotateLocalPortCell(options: {
  footprint: GridRectSize;
  port: PortDefinition;
  rotation: GridRotation;
}): GridPoint {
  const { width, height } = options.footprint;
  const { localCellX: x, localCellY: y } = options.port;
  switch (options.rotation) {
    case 0: return { x, y };
    case 90: return { x: height - 1 - y, y: x };
    case 180: return { x: width - 1 - x, y: height - 1 - y };
    case 270: return { x: y, y: width - 1 - x };
  }
}

function rotateGridEdge(edge: GridEdge, rotation: GridRotation): GridEdge {
  const edges: readonly GridEdge[] = ["NORTH", "EAST", "SOUTH", "WEST"];
  const index = edges.indexOf(edge);
  return edges[(index + rotation / 90) % edges.length] ?? edge;
}

function resolveEdgeDelta(edge: GridEdge): GridPoint {
  switch (edge) {
    case "NORTH": return { x: 0, y: -1 };
    case "EAST": return { x: 1, y: 0 };
    case "SOUTH": return { x: 0, y: 1 };
    case "WEST": return { x: -1, y: 0 };
  }
}

function resolveEdgeAxis(edge: GridEdge): "horizontal" | "vertical" {
  return edge === "EAST" || edge === "WEST" ? "horizontal" : "vertical";
}

function resolvePortChevronRotation(edge: GridEdge): number {
  switch (edge) {
    case "NORTH": return 0;
    case "EAST": return 90 * DEGREE_TO_RADIAN;
    case "SOUTH": return 180 * DEGREE_TO_RADIAN;
    case "WEST": return 270 * DEGREE_TO_RADIAN;
  }
}

function pointsEqual(left: GridPoint, right: GridPoint): boolean {
  return left.x === right.x && left.y === right.y;
}

function createPortOccupancyIndex(options: {
  entities: readonly WorldEntity[];
  entityDefinitionMap: ReadonlyMap<string, EntityDefinition>;
}): GridRectIndex<WorldEntity> {
  return new GridRectIndex(options.entities.filter((entity) => options.entityDefinitionMap.has(entity.definitionId)), (entity) => {
    const footprint = getRotatedGridFootprint(options.entityDefinitionMap.get(entity.definitionId)!.footprint, entity.rotation);
    return { ...entity.position, ...footprint };
  });
}
