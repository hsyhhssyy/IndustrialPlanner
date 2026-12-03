import type { RegistryContract } from "@/domain/registry/registry-contract";
import { cellKey, getPlannerPorts, opposite, plannerAdmissionBufferTarget, plannerLogisticsChannelKey, ROTATIONS, transportBufferCells } from "./geometry";
import type { DeliveryEdit } from "./delivery-proposals";
import type { DeliveryLayout, DeliveryLine } from "./delivery-routing";
import type { PlannerNode, PlannerWire } from "./model";

export function rateLimitedAdmissionIds(registry: RegistryContract, layout: DeliveryLayout): string[] {
  const nodes = new Map(layout.network.nodes.map(node => [node.entity.id, node]));
  const ids = new Set<string>();
  for (const { wire: { target } } of layout.lines) {
    const node = nodes.get(target.entityId);
    if (node && registry.queries.resolveLogisticsRole(node.definition.id) === "admission"
      && plannerAdmissionBufferTarget(node.entity, node.definition, target) > 0) {
      ids.add(node.entity.id);
    }
  }
  return [...ids];
}

/** 追踪实际净物流的最短源路径。一条闭合回流不会比首次到达同一库存通道更短。 */
export function measureAdmissionBuffer(registry: RegistryContract, layout: DeliveryLayout, entityId: string): number | null {
  const nodes = new Map(layout.network.nodes.map(node => [node.entity.id, node]));
  const incoming = new Map<string, DeliveryLine[]>();
  for (const line of layout.lines) {
    if (!(line.wire.perMinute > 0)) continue;
    const id = line.wire.target.entityId, group = incoming.get(id);
    if (group) group.push(line);
    else incoming.set(id, [line]);
  }
  const pending = (incoming.get(entityId) ?? []).flatMap(line =>
    line.wire.itemIds.map(item => ({ line, item, length: line.cells.length })));
  const reached = new Map<string, number>();
  let shortest = Infinity;
  while (pending.length) {
    const { line, item, length } = pending.pop()!;
    if (length >= shortest) continue;
    const source = line.wire.source, node = nodes.get(source.entityId);
    if (!node || node.entity.id === entityId) continue;
    const definitionId = node.definition.id;
    if (node.boundaryPort || node.external || registry.queries.resolveLogisticsRole(definitionId) === "splitter"
      || !registry.queries.isGeneralLogisticsDevice(definitionId)) {
      shortest = length;
      continue;
    }
    const channel = plannerLogisticsChannelKey(node.definition, source);
    const key = JSON.stringify([channel, item]);
    if (length >= (reached.get(key) ?? Infinity)) continue;
    reached.set(key, length);
    const total = length + transportBufferCells(registry, definitionId);
    for (const parent of incoming.get(source.entityId) ?? []) {
      if (parent.wire.itemIds.includes(item) && plannerLogisticsChannelKey(node.definition, parent.wire.target) === channel) {
        pending.push({ line: parent, item, length: total + parent.cells.length });
      }
    }
  }
  return Number.isFinite(shortest) ? shortest : null;
}

/** 在原线路上列出足够且最近的落点，然后列出缓冲最大的不足落点。 */
export function* admissionBufferEdits(
  registry: RegistryContract, layout: DeliveryLayout, entityId: string,
): Generator<DeliveryEdit> {
  const { network, lines } = layout;
  const node = network.nodes.find(n => n.entity.id === entityId);
  const linked = (id: string) => network.slotLinks.some(link => link.source.entityId === id || link.target.entityId === id)
    || network.initialSlots.some(slot => slot.entityId === id);
  if (!node || registry.queries.resolveLogisticsRole(node.definition.id) !== "admission"
    || node.manualPlacement || node.manualFacility || node.external || node.boundaryPort || node.entity.tags.length || linked(entityId)) return;
  const inbound = lines.filter(l => l.wire.target.entityId === entityId);
  const outbound = lines.filter(l => l.wire.source.entityId === entityId);
  if (inbound.length !== 1 || outbound.length !== 1) return;
  const input = inbound[0]!, output = outbound[0]!;
  const target = plannerAdmissionBufferTarget(node.entity, node.definition, input.wire.target);
  if (target <= 0) return;
  const current = measureAdmissionBuffer(registry, layout, entityId);
  if (current === null || current >= target) return;

  const material = [...input.wire.itemIds].sort().join(",");
  const matches = (line: DeliveryLine) => line.wire.perMinute > 0
    && [...line.wire.itemIds].sort().join(",") === material;
  if (!matches(input) || !matches(output)) return;
  const occupied = new Set<string>(), bridges = new Set<string>();
  for (const line of lines) {
    if (line.wire.source.kind !== output.wire.source.kind) continue;
    for (const cell of line.cells) {
      const key = cellKey(cell);
      if (occupied.has(key)) bridges.add(key);
      occupied.add(key);
    }
  }

  type Site = { line: DeliveryLine; index: number; entity: PlannerNode["entity"]; inlet: PlannerWire["target"]; outlet: PlannerWire["source"] };
  const sufficient: Site[] = [], partial: Site[] = [];
  const visited = new Set<DeliveryLine>();
  let segment: DeliveryLine | undefined = output, atStart = current + 1;
  while (segment && segment !== input && !visited.has(segment)) {
    visited.add(segment);
    for (const [index, position] of segment.cells.entries()) {
      if (bridges.has(cellKey(position))) continue;
      const before = segment.cells[index - 1] ?? segment.wire.source.cell;
      const after = segment.cells[index + 1] ?? segment.wire.target.cell;
      for (const rotation of ROTATIONS) {
        const entity = { ...node.entity, position, rotation };
        const inlet = getPlannerPorts(registry, entity, node.definition, "input").find(
          port => port.groupIndex === input.wire.target.groupIndex && port.portIndex === input.wire.target.portIndex);
        const outlet = getPlannerPorts(registry, entity, node.definition, "output").find(
          port => port.groupIndex === output.wire.source.groupIndex && port.portIndex === output.wire.source.portIndex);
        if (inlet && outlet && cellKey(inlet.outside) === cellKey(before) && cellKey(outlet.outside) === cellKey(after)) {
          (atStart + index >= target ? sufficient : partial).push({ line: segment, index, entity, inlet, outlet });
          break;
        }
      }
    }
    const destination: PlannerWire["target"] = segment.wire.target;
    const bridge = network.nodes.find(n => n.entity.id === destination.entityId);
    if (!bridge || registry.queries.resolveLogisticsRole(bridge.definition.id) !== "connector"
      || bridge.external || bridge.boundaryPort || bridge.entity.tags.length || Object.keys(bridge.entity.config).length || linked(bridge.entity.id)) break;
    const channel = plannerLogisticsChannelKey(bridge.definition, destination);
    if (channel === `${bridge.entity.id}/`) break;
    const into = lines.filter(l => l.wire.target.entityId === bridge.entity.id
      && plannerLogisticsChannelKey(bridge.definition, l.wire.target) === channel);
    const next = lines.filter(l => l.wire.source.entityId === bridge.entity.id
      && plannerLogisticsChannelKey(bridge.definition, l.wire.source) === channel);
    if (into.length !== 1 || next.length !== 1 || !matches(next[0]!) || next[0]!.wire.source.edge !== opposite(destination.edge)) break;
    atStart += segment.cells.length + 1;
    segment = next[0];
  }

  const released = [...input.cells, node.entity.position];
  for (const { line, index, entity, inlet, outlet } of [...sufficient, ...partial.reverse()]) {
    const prefix = line.cells.slice(0, index), suffix = line.cells.slice(index + 1);
    const shortened = { wire: { ...line.wire, source: outlet }, cells: suffix };
    yield {
      changed: [],
      layout: {
        network: { ...network, nodes: network.nodes.map(n => n === node ? { ...node, entity } : n) },
        lines: lines.flatMap(entry => {
          if (line === output) {
            if (entry === input) return [{ wire: { ...input.wire, target: inlet }, cells: [...released, ...prefix] }];
            if (entry === output) return [shortened];
          } else {
            if (entry === input) return [{ wire: { ...output.wire, source: input.wire.source,
              minimumCells: Math.max(input.wire.minimumCells ?? 0, output.wire.minimumCells ?? 0) }, cells: [...released, ...output.cells] }];
            if (entry === output) return [];
            if (entry === line) return [{ wire: { ...line.wire, target: inlet, minimumCells: 0 }, cells: prefix }, shortened];
          }
          return [entry];
        }),
      },
    };
  }
}
