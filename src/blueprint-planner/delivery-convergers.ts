import type { RegistryContract } from "@/domain/registry/registry-contract";
import type { EntityAcceptRuleDefinition } from "@/domain/registry/types/entity-definition";
import type { GridEdge, GridPoint } from "@/domain/shared/grid";
import { blueprintPortKey, blueprintRebuildableNodes } from "./blueprint-optimizations";
import type { DeliveryEdit } from "./delivery-proposals";
import type { DeliveryLayout, DeliveryLine } from "./delivery-routing";
import {
  acceptsItem,
  cellKey,
  DELTAS,
  EDGES,
  findLogisticsDevice,
  getPlannerPorts,
  opposite,
  plannerLogisticsChannelKey,
  ROTATIONS,
  transportCapacity,
  type PlannerPort,
} from "./geometry";
import { frozenManualTopology } from "./manual-constraints";
import type { PlannerNode } from "./model";
import { createPlainNode } from "./placement";
import { restrictPort } from "./wiring";

interface BridgePass {
  readonly incoming: DeliveryLine;
  readonly outgoing: DeliveryLine;
  readonly before: readonly GridPoint[];
  readonly after: readonly GridPoint[];
}

interface RouteVisit {
  readonly line: DeliveryLine;
  readonly index: number;
}

interface DeliveryBridge {
  readonly position: GridPoint;
  readonly passes: readonly [BridgePass, BridgePass];
  readonly node?: PlannerNode;
}

interface ConvergerPortSettings {
  readonly rule: EntityAcceptRuleDefinition;
  readonly priority: number;
  readonly defaultPriority: number;
  readonly defaultRule: EntityAcceptRuleDefinition;
}

const RATE_EPSILON = 1e-6;

function edgeToward(position: GridPoint, neighbor: GridPoint): GridEdge | undefined {
  return EDGES[DELTAS.findIndex(({ x, y }) => position.x + x === neighbor.x && position.y + y === neighbor.y)];
}

function routeCellKey(line: DeliveryLine, cell: GridPoint): string {
  return line.wire.source.kind + cellKey(cell);
}

function implicitBridge(visits: readonly RouteVisit[]): DeliveryBridge | null {
  const [left, right] = visits;
  if (visits.length !== 2 || !left || !right || left.line === right.line
    || left.line.wire.target.entityId !== right.line.wire.target.entityId) return null;
  const position = left.line.cells[left.index]!;
  const sides = new Set<GridEdge>();
  const passes: BridgePass[] = [];
  for (const { line, index } of visits) {
    const before = line.cells.slice(0, index), after = line.cells.slice(index + 1);
    const inlet = edgeToward(position, before.at(-1) ?? line.wire.source.cell);
    const outlet = edgeToward(position, after[0] ?? line.wire.target.cell);
    if (!inlet || !outlet || inlet !== opposite(outlet) || sides.has(inlet) || sides.has(outlet)) return null;
    sides.add(inlet);
    sides.add(outlet);
    passes.push({ incoming: line, outgoing: line, before, after });
  }
  return { position, passes: [passes[0]!, passes[1]!] };
}

function explicitBridge(node: PlannerNode, incoming: readonly DeliveryLine[], outgoing: readonly DeliveryLine[]): DeliveryBridge | null {
  if (incoming.length !== 2 || outgoing.length !== 2) return null;
  const channels = new Set<string>();
  const passes: BridgePass[] = [];
  for (const line of incoming) {
    const inlet = line.wire.target;
    const channel = plannerLogisticsChannelKey(node.definition, inlet);
    if (channel === `${node.entity.id}/` || channels.has(channel)) return null;
    const matches = outgoing.filter(({ wire: { source } }) => source.kind === inlet.kind
      && source.edge === opposite(inlet.edge) && plannerLogisticsChannelKey(node.definition, source) === channel);
    if (matches.length !== 1) return null;
    const [exit] = matches;
    channels.add(channel);
    passes.push({ incoming: line, outgoing: exit!, before: line.cells, after: exit!.cells });
  }
  return { position: node.entity.position, passes: [passes[0]!, passes[1]!], node };
}

function sameAcceptRule(a: EntityAcceptRuleDefinition, b: EntityAcceptRuleDefinition): boolean {
  if (a.base.kind !== b.base.kind || !a.exclude.every(item => b.exclude.includes(item))
    || !b.exclude.every(item => a.exclude.includes(item))) return false;
  if (a.base.kind === "item") return b.base.kind === "item" && a.base.itemId === b.base.itemId;
  if (a.base.kind === "domain") return b.base.kind === "domain" && a.base.flags === b.base.flags;
  return true;
}

/** 只迁移可验证的物品过滤和优先级。准入、轮询及其他覆写可能有独立业务语义。 */
function convergerSettings(registry: RegistryContract, node: PlannerNode): Map<string, ConvergerPortSettings> | null {
  const ports = (["input", "output"] as const).flatMap(direction =>
    getPlannerPorts(registry, node.entity, node.definition, direction));
  const config = node.entity.config;
  const usedKeys = new Set<string>();
  const result = new Map<string, ConvergerPortSettings>();
  for (const port of ports) {
    const definition = node.definition.portGroups[port.groupIndex]!.ports[port.portIndex]!;
    if (definition.admissionRule) return null;
    const prefix = `portGroups[${port.groupIndex}].ports[${port.portIndex}].`;
    let base: unknown = definition.acceptRule.base, exclude: unknown = definition.acceptRule.exclude;
    let priority: unknown = definition.priorityGroup;
    for (const [key, value] of Object.entries(config)) {
      if (!key.startsWith(prefix)) continue;
      const field = key.slice(prefix.length);
      if (field === "acceptRule") {
        if (!value || typeof value !== "object" || Object.keys(value).some(part => part !== "base" && part !== "exclude")) return null;
        if ("base" in value) base = value.base;
        if ("exclude" in value) exclude = value.exclude;
      } else if (field === "acceptRule.base") base = value;
      else if (field === "acceptRule.exclude") exclude = value;
      else if (field === "priorityGroup") priority = value;
      else return null;
      usedKeys.add(key);
    }
    if (typeof priority !== "number" || !Number.isFinite(priority) || !Array.isArray(exclude)
      || exclude.some(value => typeof value !== "string") || !base || typeof base !== "object" || !("kind" in base)) return null;
    let filter: EntityAcceptRuleDefinition["base"];
    if (base.kind === "none") filter = { kind: "none" };
    else if (base.kind === "item" && "itemId" in base && typeof base.itemId === "string") filter = { kind: "item", itemId: base.itemId };
    else if (base.kind === "domain" && "flags" in base && typeof base.flags === "number") filter = { kind: "domain", flags: base.flags };
    else return null;
    result.set(blueprintPortKey(port), { rule: { base: filter, exclude }, priority,
      defaultPriority: definition.priorityGroup, defaultRule: definition.acceptRule });
  }
  return usedKeys.size === Object.keys(config).length ? result : null;
}

function sameFlow(line: DeliveryLine, kind: PlannerPort["kind"], item: string): boolean {
  const { wire } = line;
  return wire.source.kind === kind && wire.target.kind === kind && wire.itemIds.length === 1 && wire.itemIds[0] === item
    && Number.isFinite(wire.perMinute) && wire.perMinute > RATE_EPSILON;
}

function canDemoteConverger(
  settings: ReadonlyMap<string, ConvergerPortSettings>, inlets: readonly DeliveryLine[],
  outlet: DeliveryLine, common: ConvergerPortSettings,
): boolean {
  const active = new Set(inlets.map(({ wire }) => blueprintPortKey(wire.target)));
  active.add(blueprintPortKey(outlet.wire.source));
  if ([...settings.values()].some(port => port.priority !== port.defaultPriority)) return false;
  const output = settings.get(blueprintPortKey(outlet.wire.source))!;
  // 原出口的额外过滤不能提前到仍可接收其他物料的输入之前。
  if (!sameAcceptRule(output.rule, output.defaultRule) && !sameAcceptRule(output.rule, common.rule)) return false;
  return [...settings].every(([key, port]) => active.has(key) || port.rule.base.kind === "none"
    || sameAcceptRule(port.rule, port.defaultRule) || sameAcceptRule(port.rule, common.rule));
}

/** 在交付前沿真实有向线路合并同料交叉，控制设备和原有端口的占用仍由 Router 验证。 */
export function* earlyConvergerEdits(registry: RegistryContract, layout: DeliveryLayout): Generator<DeliveryEdit> {
  const { network, lines } = layout;
  const original = network.request.blueprintSource?.blueprint;
  if (frozenManualTopology(network) || original && !network.request.options.blueprintOptimizations?.rebuildLogistics) return;

  const wires = lines.map(({ wire }) => wire);
  const rebuildable = original ? blueprintRebuildableNodes(registry, network, wires) : null;
  const protectedIds = new Set([
    ...network.slotLinks.flatMap(link => [link.source.entityId, link.target.entityId]),
    ...network.initialSlots.map(slot => slot.entityId),
    ...(original?.slotLinks.flatMap(link => [link.source.entityId, link.target.entityId]) ?? []),
  ]);
  for (const constraint of network.request.manualLayout?.enabled ? network.request.manualLayout.placements : []) {
    protectedIds.add(constraint.referenceNode.id);
  }
  for (const node of network.nodes) {
    const bindings = [node.supplyTarget, node.outputSource, ...(node.supplyTargets ?? []), ...(node.outputSources ?? [])];
    for (const binding of bindings) if (binding) {
      protectedIds.add(node.entity.id);
      protectedIds.add(binding.entityId);
    }
    for (const flow of [...node.inputs, ...node.outputs]) for (const id of flow.sourceEntityIds ?? []) protectedIds.add(id);
  }
  const mutable = (node: PlannerNode) => node.purpose === "logistics" && !node.recipe && !node.external && !node.boundaryPort
    && !node.manualPlacement && !node.manualFacility && !node.manualBoundaryReference && node.manualBoundarySide === undefined
    && !node.entity.tags.length && !protectedIds.has(node.entity.id) && (!rebuildable || rebuildable.has(node.entity.id));
  const nodes = new Map(network.nodes.map(node => [node.entity.id, node]));
  const inputs = new Map<string, DeliveryLine[]>(), outputs = new Map<string, DeliveryLine[]>();
  const visits = new Map<string, RouteVisit[]>();
  for (const line of lines) {
    for (const [map, id] of [[inputs, line.wire.target.entityId], [outputs, line.wire.source.entityId]] as const) {
      const routes = map.get(id) ?? [];
      if (!map.has(id)) map.set(id, routes);
      routes.push(line);
    }
    for (const [index, cell] of line.cells.entries()) {
      const key = routeCellKey(line, cell);
      const owners = visits.get(key) ?? [];
      if (!visits.has(key)) visits.set(key, owners);
      owners.push({ line, index });
    }
  }
  const bridges = function* () {
    for (const owners of visits.values()) {
      if (owners.length !== 2) continue;
      const bridge = implicitBridge(owners);
      if (bridge) yield bridge;
    }
    for (const node of network.nodes) {
      if (registry.queries.resolveLogisticsRole(node.definition.id) !== "connector" || !mutable(node)
        || Object.keys(node.entity.config).length) continue;
      const bridge = explicitBridge(node, inputs.get(node.entity.id) ?? [], outputs.get(node.entity.id) ?? []);
      if (bridge) yield bridge;
    }
  };

  for (const { position, passes, node: bridgeNode } of bridges()) {
    const [left, right] = passes;
    const { target, itemIds } = left.outgoing.wire;
    const item = itemIds[0], kind = target.kind;
    const originalConverger = nodes.get(target.entityId);
    if (!item || !originalConverger || !mutable(originalConverger)
      || registry.queries.resolveLogisticsRole(originalConverger.definition.id) !== "converger"
      || target.entityId !== right.outgoing.wire.target.entityId
      || blueprintPortKey(target) === blueprintPortKey(right.outgoing.wire.target)
      || passes.some(pass => pass.incoming.wire.source.entityId === target.entityId
        || pass.incoming.wire.source.entityId === bridgeNode?.entity.id
        || !sameFlow(pass.incoming, kind, item) || !sameFlow(pass.outgoing, kind, item)
        || pass.before.length < (pass.incoming.wire.minimumCells ?? 0))) continue;
    const originalInputs = inputs.get(target.entityId) ?? [];
    const originalOutputs = outputs.get(target.entityId) ?? [];
    if (originalInputs.length < 2 || originalInputs.length > 3 || originalOutputs.length !== 1
      || new Set(originalInputs.map(({ wire }) => blueprintPortKey(wire.target))).size !== originalInputs.length
      || originalInputs.some(line => !sameFlow(line, kind, item))) continue;
    const [originalOutput] = originalOutputs;
    if (!originalOutput || !sameFlow(originalOutput, kind, item)
      || originalOutput.wire.target.entityId === target.entityId || originalOutput.wire.target.entityId === bridgeNode?.entity.id) continue;

    const settings = convergerSettings(registry, originalConverger);
    const common = settings?.get(blueprintPortKey(target));
    const output = settings?.get(blueprintPortKey(originalOutput.wire.source));
    if (!settings || !common || !output || !acceptsItem(registry, common.rule, item) || !acceptsItem(registry, output.rule, item)
      || originalInputs.some(({ wire }) => {
        const port = settings.get(blueprintPortKey(wire.target));
        return !port || port.priority !== common.priority || !acceptsItem(registry, port.rule, item);
      }) || !sameAcceptRule(common.rule, settings.get(blueprintPortKey(right.outgoing.wire.target))!.rule)) continue;

    const capacity = transportCapacity(kind);
    const reservedRate = passes.reduce((sum, { incoming, outgoing }) =>
      sum + Math.max(incoming.wire.perMinute, outgoing.wire.perMinute), 0);
    const combinedRate = left.incoming.wire.perMinute + right.incoming.wire.perMinute;
    const extraRate = originalInputs.filter(line => line !== left.outgoing && line !== right.outgoing)
      .reduce((sum, line) => sum + line.wire.perMinute, 0);
    if (Math.max(reservedRate + extraRate, originalOutput.wire.perMinute) > capacity + RATE_EPSILON) continue;
    const demote = originalInputs.length === 2 && canDemoteConverger(settings, originalInputs, originalOutput, common);
    const definition = findLogisticsDevice(registry, kind, "converger");
    let id = `delivery-converger-${cellKey(position)}-${kind}`;
    while (nodes.has(id) || original?.entities[id] || protectedIds.has(id)) id += "_";
    const affected = new Set(passes.flatMap(pass => [pass.incoming, pass.outgoing]));
    if (demote) affected.add(originalOutput);

    for (const [keep, drop] of [[left, right], [right, left]] as const) {
      if (drop.after.some(cell => visits.get(routeCellKey(drop.outgoing, cell))!.length !== 1)
        || drop.outgoing !== drop.incoming && (drop.outgoing.wire.minimumCells ?? 0) > 0) continue;
      const next = keep.after[0] ?? keep.outgoing.wire.target.cell;
      const predecessors = passes.map(pass => pass.before.at(-1) ?? pass.incoming.wire.source.cell);
      const merged = createPlainNode(registry, definition.id, id, "logistics");
      merged.entity.position = { ...position };
      for (const rotation of ROTATIONS) {
        merged.entity.rotation = rotation;
        const outlet = getPlannerPorts(registry, merged.entity, definition, "output")
          .find(port => cellKey(port.outside) === cellKey(next));
        if (!outlet) continue;
        const inlets = getPlannerPorts(registry, merged.entity, definition, "input");
        const entries = predecessors.map(cell => inlets.find(port => cellKey(port.outside) === cellKey(cell)));
        const [a, b] = entries;
        if (!a || !b || a === b) continue;
        for (const inlet of inlets) {
          if (inlet !== a && inlet !== b) {
            restrictPort(registry, merged, inlet, []);
            continue;
          }
          const prefix = `portGroups[${inlet.groupIndex}].ports[${inlet.portIndex}].`;
          merged.entity.config[`${prefix}acceptRule`] = structuredClone(common.rule);
          merged.entity.config[`${prefix}priorityGroup`] = common.priority;
        }
        if (demote) merged.entity.config[`portGroups[${outlet.groupIndex}].ports[${outlet.portIndex}].acceptRule`] =
          structuredClone(output.rule);
        const downstream = demote ? originalOutput : keep.outgoing;
        const trunk: DeliveryLine = {
          wire: {
            ...downstream.wire,
            source: outlet,
            perMinute: combinedRate,
            minimumCells: Math.max(keep.outgoing === keep.incoming ? 0 : keep.outgoing.wire.minimumCells ?? 0,
              downstream === keep.incoming ? 0 : downstream.wire.minimumCells ?? 0),
          },
          cells: demote ? [...keep.after, originalConverger.entity.position, ...originalOutput.cells] : keep.after,
        };
        yield {
          layout: {
            network: {
              ...network,
              nodes: [...network.nodes.filter(node => node !== bridgeNode && (!demote || node !== originalConverger)), merged],
            },
            lines: [
              ...lines.filter(line => !affected.has(line)),
              { wire: { ...left.incoming.wire, target: a }, cells: left.before },
              { wire: { ...right.incoming.wire, target: b }, cells: right.before },
              trunk,
            ],
          },
          changed: [],
        };
        break;
      }
    }
  }
}
