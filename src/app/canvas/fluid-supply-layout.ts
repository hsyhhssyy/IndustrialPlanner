import type { SlotLinkDefinition, WorldDocument, WorldEntity } from "@/domain/document/world-document";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import { resolveBaseBuiltinEntities } from "@/domain/registry/types/base-definition";
import type { EntityDefinition } from "@/domain/registry/types/entity-definition";
import type { GridEdge, GridPoint, GridRotation } from "@/domain/shared/grid";
import { LOGISTICS_KIND } from "@/domain/shared/logistics";
import {
  createDarkPipeSlotLink,
  DARK_PIPE_INLET_DEFINITION_IDS,
  DARK_PIPE_OUTLET_DEFINITION_IDS,
  DARK_PIPE_INLET_STORAGE_GROUP_ID,
  DARK_PIPE_SLOT_ID,
} from "@/shared/dark-pipe-link";
import { getRotatedGridFootprint } from "@/shared/geometry/grid";
import { GridRectIndex } from "@/shared/geometry/grid-rect-index";
import { createLogger } from "@/shared/logging/logger";
import { resolveGridEdgeDelta, resolveRotatedPortGeometry, rotateGridEdge } from "@/shared/geometry/port";
import {
  createInfiniteFluidSource, findInfiniteFluidSourceDefinition, FluidSupplyLayoutError,
  resolveFluidSupplyDomain, type FluidSupplyDomain,
} from "./infinite-fluid-source";

type Emitter = ReturnType<typeof createInfiniteFluidSource>;
const ROTATIONS = [0, 90, 180, 270] as const;
const logger = createLogger("fluid-supply");

export interface FluidSupplyEndpoint {
  readonly key: string;
  readonly entityId: string;
  readonly portId: string;
  readonly sourcePosition: GridPoint;
  readonly sourceEdge: GridEdge;
  readonly darkPipeOutlet?: true;
  readonly itemIds: readonly string[];
}

interface FluidSupplyLayout {
  readonly emitters: readonly Emitter[];
  readonly relays: readonly WorldEntity[];
  readonly link?: SlotLinkDefinition;
}

export function planFluidSupplyLayout(
  document: WorldDocument, registry: RegistryContract,
  targets: readonly FluidSupplyEndpoint[], idPrefix = "fluid-supply",
): ReadonlyMap<string, FluidSupplyLayout> {
  const plans = new Map<string, FluidSupplyLayout>();
  if (targets.length === 0) return plans;

  const builtins = resolveBaseBuiltinEntities({ baseDefinitions: registry.baseDefinitions, baseId: document.baseId });
  const reservedIds = new Set([...document.entityOrder, ...Object.keys(document.entities), ...builtins.map(entity => entity.id)]);
  const rectangles = [...Object.values(document.entities), ...builtins].flatMap(entity => {
    const definition = registry.queries.findEntityDefinition(entity.definitionId);
    return definition === null ? [] : [{ ...entity.position, ...getRotatedGridFootprint(definition.footprint, entity.rotation) }];
  });
  const occupied = new GridRectIndex(rectangles, rect => rect);
  const headTargets = new Map<string, FluidSupplyEndpoint[]>();
  for (const target of targets) {
    if (target.darkPipeOutlet) continue;
    const key = pointKey(target.sourcePosition);
    const entries = headTargets.get(key) ?? [];
    entries.push(target);
    headTargets.set(key, entries);
  }
  const sharedBridges = new Map<string, WorldEntity>();
  const placed = new Set<string>();
  const remoteX = rectangles.reduce((minimum, rect) => Math.min(minimum, rect.x), 0) - 10;
  let nextRemoteY = rectangles.reduce((minimum, rect) => Math.min(minimum, rect.y), 0);

  function allocateId(id: string): string {
    while (reservedIds.has(id)) id += ":";
    reservedIds.add(id);
    return id;
  }

  const sourceAt = (name: string, domain: FluidSupplyDomain, position: GridPoint, edge: GridEdge) =>
    createInfiniteFluidSource(registry, allocateId(name), domain, position, edge);

  function createRemoteBranch(prefix: string, domains: readonly FluidSupplyDomain[], inletDefinitionId: string) {
    const inletDefinition = requireDefinition(registry, inletDefinitionId);
    const inletPosition = { x: remoteX, y: nextRemoteY };
    nextRemoteY += inletDefinition.footprint.height + 6;
    const inlet = makeEntity(allocateId(`${prefix}:inlet`), inletDefinition.id, inletPosition, 0);
    const segment = requireDefinition(registry, registry.queries.resolveLogisticsDefinitionId(LOGISTICS_KIND.pipe, "straight"));
    const emitters: Emitter[] = [];
    const relays: WorldEntity[] = [inlet];
    const inputs = inletDefinition.portGroups.filter(group => group.isPipe && group.direction === "input")
      .flatMap(group => group.ports).map(port => resolveRotatedPortGeometry({
        port, footprint: inletDefinition.footprint, rotation: inlet.rotation,
      }));

    for (const [index, input] of inputs.entries()) {
      const lanePrefix = `${prefix}:lane:${index}`;
      const outward = input.edge;
      const forward = rotateGridEdge(outward, 180);
      const pipePosition = adjacent({ x: inletPosition.x + input.cell.x, y: inletPosition.y + input.cell.y }, outward);
      relays.push(makeEntity(allocateId(`${lanePrefix}:pipe`), segment.id, pipePosition, rotationForOutput(segment, forward)));
      const nextPosition = adjacent(pipePosition, outward);
      if (domains.length === 1) {
        emitters.push(sourceAt(`${lanePrefix}:source`, domains[0]!, nextPosition, forward));
        continue;
      }
      const merge = requireDefinition(registry, "pipe_converger");
      const mergeRotation = rotationForOutput(merge, forward);
      // 两路入口设备的管口沿同一边排列，相邻两格。每一路用背面和同一个侧面，两个分支互不覆盖。
      const sides = [outward, rotateGridEdge(outward, 90)];
      relays.push(makeIsolatedRelay(allocateId(`${lanePrefix}:merge`), merge, nextPosition, mergeRotation, sides, [forward]));
      for (const [domainIndex, domain] of domains.entries()) {
        const side = sides[domainIndex]!;
        emitters.push(sourceAt(`${lanePrefix}:source:${domain}`, domain, adjacent(nextPosition, side), rotateGridEdge(side, 180)));
      }
    }
    return { inlet, emitters, relays };
  }

  function planTarget(target: FluidSupplyEndpoint) {
    const entity = document.entities[target.entityId];
    if (entity === undefined) return;
    // 跨图接通会移除已被供给的端口，其他端口保留各自的仿真身份。
    const prefix = `${idPrefix}:${encodeURIComponent(target.key)}`;
    const requestedDomains = [...new Set(target.itemIds.flatMap(id => resolveFluidSupplyDomain(registry, id) ?? []))];
    const domains = requestedDomains.filter(domain => {
      if (findInfiniteFluidSourceDefinition(registry, domain) !== null) return true;
      logger.warn("当前 Registry 缺少流体域所需的无限供料设备。", {
        entityId: target.entityId, portId: target.portId, domain,
      });
      return false;
    });
    if (domains.length === 0) return;
    const { key } = target;
    if (target.darkPipeOutlet) {
      const inletId = DARK_PIPE_INLET_DEFINITION_IDS[DARK_PIPE_OUTLET_DEFINITION_IDS.findIndex(id => id === entity.definitionId)];
      if (inletId === undefined) throw new FluidSupplyLayoutError(`无法识别暗管出口：${target.entityId}`);
      const branch = createRemoteBranch(prefix, domains, inletId);
      const link = createDarkPipeSlotLink({ inletEntityId: branch.inlet.id, outletEntityId: target.entityId });
      plans.set(key, { ...branch, link });
      return;
    }

    const at = target.sourcePosition;
    const headKey = pointKey(at);
    const neighbors = headTargets.get(headKey)!;
    if (occupied.at(at).length > 0 || (neighbors.length > 1 && !hasIndependentAxes(neighbors))) {
      logger.warn("外接流体入口缺少独立接入格，保留原有管路。", { entityId: target.entityId, portId: target.portId });
      return;
    }
    if (neighbors.length === 2) {
      const connector = requireDefinition(registry, "pipe_connector");
      const branch = createRemoteBranch(prefix, domains, DARK_PIPE_INLET_DEFINITION_IDS[0]);
      let bridge = sharedBridges.get(headKey);
      if (bridge === undefined) {
        bridge = makeIsolatedRelay(allocateId(`${prefix}:bridge`), connector, at, 0, [],
          neighbors.map(neighbor => neighbor.sourceEdge));
        sharedBridges.set(headKey, bridge);
        placed.add(headKey);
      }
      plans.set(key, { emitters: branch.emitters, relays: [bridge, ...branch.relays],
        link: makeRelayLink(`${prefix}:relay-link`, bridge, connector, target.sourceEdge, branch.inlet) });
      return;
    }
    if (domains.length === 1) {
      plans.set(key, { emitters: [sourceAt(prefix, domains[0]!, at, target.sourceEdge)], relays: [] });
      placed.add(headKey);
      return;
    }

    const merge = requireDefinition(registry, "pipe_converger");
    const mergeRotation = rotationForOutput(merge, target.sourceEdge);
    const sides = merge.portGroups.filter(group => group.direction === "input" && group.isPipe).flatMap(group =>
      group.ports.map(port => rotateGridEdge(port.edge, mergeRotation))).filter(side => {
      const point = adjacent(at, side);
      const key = pointKey(point);
      return !headTargets.has(key) && !placed.has(key) && occupied.at(point).length === 0;
    }).slice(0, domains.length);

    if (sides.length === domains.length) {
      const emitters = domains.map((domain, domainIndex) => {
        const side = sides[domainIndex]!;
        const position = adjacent(at, side);
        return sourceAt(`${prefix}:source:${domain}`, domain, position, rotateGridEdge(side, 180));
      });
      plans.set(key, {
        emitters,
        relays: [makeIsolatedRelay(allocateId(`${prefix}:merge`), merge, at, mergeRotation, sides, [target.sourceEdge])],
      });
      placed.add(headKey);
      for (const side of sides) placed.add(pointKey(adjacent(at, side)));
      return;
    }

    const relay = requireDefinition(registry, "pipe_admission");
    const local = makeIsolatedRelay(allocateId(`${prefix}:entry`), relay, at,
      rotationForOutput(relay, target.sourceEdge), [], [target.sourceEdge]);
    const branch = createRemoteBranch(prefix, domains, DARK_PIPE_INLET_DEFINITION_IDS[0]);
    // 合法链接将外置入口的有限缓存代理到本地中继输入槽，原图管路仍走真实的物理输出与准入口。
    plans.set(key, {
      emitters: branch.emitters,
      relays: [local, ...branch.relays],
      link: makeRelayLink(`${prefix}:relay-link`, local, relay, target.sourceEdge, branch.inlet),
    });
    placed.add(headKey);
  }

  for (const target of targets) {
    try {
      planTarget(target);
    } catch (error) {
      if (!(error instanceof FluidSupplyLayoutError)) throw error;
      logger.warn("外接流体线路无法装配，保留原有管路。", {
        entityId: target.entityId, portId: target.portId, reason: error.message,
      });
    }
  }
  return plans;
}

function requireDefinition(registry: RegistryContract, id: string): EntityDefinition {
  const definition = registry.queries.findEntityDefinition(id);
  if (definition === null) throw new FluidSupplyLayoutError(`外接流体中继缺少真实工作台设备：${id}`);
  return definition;
}

function makeEntity(id: string, definitionId: string, position: GridPoint, rotation: GridRotation): WorldEntity {
  return { id, definitionId, position, rotation, tags: [], config: {} };
}

function makeIsolatedRelay(
  id: string, definition: EntityDefinition, position: GridPoint, rotation: GridRotation,
  inputEdges: readonly GridEdge[], outputEdges: readonly GridEdge[],
): WorldEntity {
  if (definition.footprint.width !== 1 || definition.footprint.height !== 1) {
    throw new FluidSupplyLayoutError(`外接流体中继占地不是单格：${definition.id}`);
  }
  const entity = makeEntity(id, definition.id, position, rotation);
  for (const [groupIndex, group] of definition.portGroups.entries()) {
    for (const [portIndex, port] of group.ports.entries()) {
      const edge = rotateGridEdge(port.edge, rotation);
      const allowed = group.isPipe && (group.direction === "input" ? inputEdges.includes(edge)
        : group.direction === "output" && outputEdges.includes(edge));
      if (!allowed) entity.config[`portGroups[${groupIndex}].ports[${portIndex}].acceptRule`] =
        { base: { kind: "none" }, exclude: [] };
    }
  }
  return entity;
}

function makeRelayLink(
  id: string, local: WorldEntity, definition: EntityDefinition, edge: GridEdge, inlet: WorldEntity,
): SlotLinkDefinition {
  const outputGroup = definition.portGroups.find(group => group.isPipe && group.direction === "output"
    && group.ports.some(port => rotateGridEdge(port.edge, local.rotation) === edge));
  const binding = definition.portStorageBindings.find(candidate => candidate.portGroupId === outputGroup?.id);
  const storage = definition.storageSlotGroups.find(group => group.id === binding?.storageSlotGroupId);
  if (storage?.slots.length !== 1) throw new FluidSupplyLayoutError(`外接流体中继缺少真实储存槽：${definition.id}`);
  return {
    id, linkType: "share-all",
    source: { entityId: local.id, storageSlotGroupId: storage.id, slotId: storage.slots[0]!.id },
    target: { entityId: inlet.id, storageSlotGroupId: DARK_PIPE_INLET_STORAGE_GROUP_ID, slotId: DARK_PIPE_SLOT_ID },
  };
}

function hasIndependentAxes(targets: readonly FluidSupplyEndpoint[]): boolean {
  if (targets.length !== 2) return false;
  const firstEdge = targets[0]!.sourceEdge;
  const nextEdge = targets[1]!.sourceEdge;
  return firstEdge !== nextEdge && rotateGridEdge(firstEdge, 180) !== nextEdge;
}

function rotationForOutput(definition: EntityDefinition, edge: GridEdge): GridRotation {
  const outputs = definition.portGroups.filter(group => group.isPipe && group.direction === "output").flatMap(group => group.ports);
  const port = outputs[0];
  const rotation = port === undefined ? undefined : ROTATIONS.find(value => rotateGridEdge(port.edge, value) === edge);
  if (outputs.length !== 1 || rotation === undefined) throw new FluidSupplyLayoutError(`外接流体中继缺少唯一出口：${definition.id}`);
  return rotation;
}

function adjacent(point: GridPoint, edge: GridEdge): GridPoint {
  const direction = resolveGridEdgeDelta(edge);
  return { x: point.x + direction.x, y: point.y + direction.y };
}

function pointKey(point: GridPoint): string {
  return `${point.x},${point.y}`;
}
