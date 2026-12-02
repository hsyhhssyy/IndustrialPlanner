import type { RegistryContract } from "@/domain/registry/registry-contract";
import type { GridPoint } from "@/domain/shared/grid";
import { getPlannerPorts, opposite } from "./geometry";
import { frozenManualTopology } from "./manual-constraints";
import type { PlannerNetwork, PlannerNode, PlannerWire } from "./model";
import type { PlannerRoutingBottleneck } from "./routing-bottleneck";

function isTouching(source: PlannerWire["source"], target: PlannerWire["target"]): boolean {
  return source.outside.x === target.cell.x && source.outside.y === target.cell.y && opposite(source.edge) === target.edge;
}

function storageGroups(node: PlannerNode, port: PlannerWire["target"]): string[] {
  const group = node.definition.portGroups[port.groupIndex]!;
  return node.definition.portStorageBindings.filter(binding => binding.portGroupId === group.id).map(binding => binding.storageSlotGroupId);
}

function portDistance(source: PlannerWire["source"], target: PlannerWire["target"]): number {
  return Math.abs(source.outside.x - target.outside.x) + Math.abs(source.outside.y - target.outside.y);
}

function rankedSupplyPairs(registry: RegistryContract, network: PlannerNetwork, wires: readonly PlannerWire[], wireIndices: readonly number[]) {
  if (network.request.blueprintSource || frozenManualTopology(network)) return [];
  const nodes = new Map(network.nodes.map(node => [node.entity.id, node]));
  const incoming = new Map<string, PlannerWire[]>();
  for (const wire of wires) {
    const entries = incoming.get(wire.target.entityId) ?? [];
    entries.push(wire);
    incoming.set(wire.target.entityId, entries);
  }

  const supplyRoot = (wire: PlannerWire, visited = new Set<string>()): { node: PlannerNode; port: PlannerWire["source"] } | undefined => {
    const source = nodes.get(wire.source.entityId);
    // AI-CORRECTION 2026-11-30：指定仓口边不会改变该物理口供给相同物料的下游资格。
    // Original code: if (!source || source.manualBoundaryReference || source.external || visited.has(source.entity.id) || wire.itemIds.length !== 1) return undefined;
    if (!source || source.external || visited.has(source.entity.id) || wire.itemIds.length !== 1) return undefined;
    if (source.purpose === "supply" && !incoming.has(source.entity.id) && source.outputs.some(output => output.itemId === wire.itemIds[0])) {
      return { node: source, port: wire.source };
    }
    if (registry.queries.resolveLogisticsRole(source.definition.id) !== "splitter") return undefined;
    const upstream = incoming.get(source.entity.id);
    if (upstream?.length !== 1 || upstream[0]!.itemIds[0] !== wire.itemIds[0]) return undefined;
    visited.add(source.entity.id);
    return supplyRoot(upstream[0]!, visited);
  };
  const accepts = (wire: PlannerWire, root: { node: PlannerNode; port: PlannerWire["source"] }): boolean => {
    const target = nodes.get(wire.target.entityId);
    const item = wire.itemIds[0]!;
    // AI-CORRECTION 2026-11-30：配方节点的普通来料按实有准入判断，来源名单只限制不在名单的设备。
    // Original code: if (target?.purpose !== "production" || !target.recipe || target.outputSource || target.outputSources?.length) return false;
    if (!target?.recipe || target.external || target.purpose === "startup") return false;
    if (!getPlannerPorts(registry, target.entity, target.definition, "input", item)
      .some(port => port.groupIndex === wire.target.groupIndex && port.portIndex === wire.target.portIndex)) return false;
    const groups = storageGroups(target, wire.target);
    // AI-CORRECTION 2026-11-30：和生产配料一致，未指定储槽时允许任一物料合格的实际口。
    // Original code: const roles = target.inputs.filter(input => input.itemId === item && input.storageGroupIds?.some(id => groups.includes(id)));
    // Original code: if (!roles.length || roles.some(role => role.sourceEntityIds?.length)) return false;
    const roles = target.inputs.filter(input => input.itemId === item
      && (input.storageGroupIds === undefined || input.storageGroupIds.some(id => groups.includes(id))));
    if (!roles.length || roles.some(role => role.sourceEntityIds && !role.sourceEntityIds.includes(root.node.entity.id))) return false;
    if (target.definition.recipeChannels.some(channel => channel.type === "consumption-channel"
      && channel.ingredientStorageGroupIds.some(id => roles.some(role => role.storageGroupIds?.includes(id))))) return false;
    const suppliers = target.outputSource ? [target.outputSource] : target.outputSources;
    const supplyGroups = storageGroups(root.node, root.port);
    if (suppliers?.length && !suppliers.some(role => role.entityId === root.node.entity.id
      && (!role.storageGroupIds || role.storageGroupIds.some(id => supplyGroups.includes(id))))) return false;
    const permitted = root.node.supplyTarget ? [root.node.supplyTarget] : root.node.supplyTargets;
    return !permitted?.length || permitted.some(role => role.entityId === target.entity.id
      && (!role.storageGroupIds || role.storageGroupIds.some(id => groups.includes(id))));
  };

  const choices = wireIndices.flatMap(index => {
    const wire = wires[index];
    if (!wire || wire.perMinute <= 0 || isTouching(wire.source, wire.target)) return [];
    const root = supplyRoot(wire);
    return root && accepts(wire, root) ? [{ index, wire, root }] : [];
  });
  const pairs = choices.flatMap((left, index) => choices.slice(index + 1).flatMap(right => {
    const a = left.wire, b = right.wire;
    if (a.itemIds[0] !== b.itemIds[0] || a.source.kind !== b.source.kind || a.perMinute !== b.perMinute
      || (a.minimumCells ?? 0) !== (b.minimumCells ?? 0) || a.source.entityId === b.source.entityId || a.target.entityId === b.target.entityId
      || !accepts(a, right.root) || !accepts(b, left.root) || isTouching(a.source, b.target) || isTouching(b.source, a.target)) return [];
    const gain = portDistance(a.source, a.target) + portDistance(b.source, b.target)
      - portDistance(a.source, b.target) - portDistance(b.source, a.target);
    return [{ left, right, gain }];
  }));
  pairs.sort((a, b) => b.gain - a.gain);
  return pairs;
}

export function hasEqualSupplyExchangeCandidates(registry: RegistryContract, network: PlannerNetwork, wires: readonly PlannerWire[]): boolean {
  return rankedSupplyPairs(registry, network, wires, wires.map((_, index) => index)).length > 0;
}

/** 只在已证过载的当前割中尝试一个实际可减少跨区需求的等量配对。 */
export function findEqualSupplyExchange(registry: RegistryContract, network: PlannerNetwork, wires: readonly PlannerWire[],
  bottleneck: PlannerRoutingBottleneck, spendProposal: () => boolean, evaluateCut: (wires: readonly PlannerWire[]) => PlannerRoutingBottleneck | undefined,
  cursor = { next: 0 },
): PlannerWire[] | undefined {
  const pairs = rankedSupplyPairs(registry, network, wires, bottleneck.wireIndices);
  const previousExcess = bottleneck.wireIndices.length - bottleneck.edges.length;
  // AI-CORRECTION 2026-11-30：距离仅决定考察顺序，真候选额度和续搜游标决定本次停止点。
  // Original code: for (const { left, right } of pairs.slice(0, 4)) {
  while (cursor.next < pairs.length) {
    if (!spendProposal()) break;
    const { left, right } = pairs[cursor.next]!;
    const next = wires.slice();
    next[left.index] = { ...left.wire, target: right.wire.target };
    next[right.index] = { ...right.wire, target: left.wire.target };
    const remaining = evaluateCut(next);
    cursor.next++;
    if (!remaining || remaining.wireIndices.length - remaining.edges.length < previousExcess) return next;
  }
  return undefined;
}

export interface PlannerSupplyExchangeProgress {
  readonly layoutKey: string;
  readonly frames: readonly {
    readonly bottleneck: PlannerRoutingBottleneck;
    readonly next: number;
    readonly selected: boolean;
  }[];
}

export function assertPlannerSupplyExchangeProgress(value: unknown, wires: readonly PlannerWire[], width: number, height: number): void {
  if (value === undefined) return;
  const invalid = () => { throw new Error("续搜供料换配游标无效。"); };
  const record = (entry: unknown): entry is Record<string, unknown> => entry !== null && typeof entry === "object" && !Array.isArray(entry);
  const point = (entry: unknown): entry is GridPoint => record(entry)
    && typeof entry.x === "number" && Number.isSafeInteger(entry.x) && entry.x >= 0 && entry.x < width
    && typeof entry.y === "number" && Number.isSafeInteger(entry.y) && entry.y >= 0 && entry.y < height;
  if (!record(value) || typeof value.layoutKey !== "string" || !value.layoutKey || !Array.isArray(value.frames) || !value.frames.length) return invalid();
  for (const [index, frame] of value.frames.entries()) {
    if (!record(frame) || typeof frame.next !== "number" || !Number.isSafeInteger(frame.next) || typeof frame.selected !== "boolean"
      || frame.next < Number(frame.selected) || index < value.frames.length - 1 && !frame.selected) return invalid();
    const cut = frame.bottleneck;
    if (!record(cut) || cut.kind !== "belt" && cut.kind !== "pipe" || !Array.isArray(cut.edges) || !cut.edges.length
      || !Array.isArray(cut.wireIndices) || cut.wireIndices.length <= cut.edges.length) return invalid();
    if (new Set(cut.wireIndices).size !== cut.wireIndices.length || cut.wireIndices.some(wire =>
      typeof wire !== "number" || !Number.isSafeInteger(wire) || wire < 0 || wire >= wires.length
      || wires[wire]?.source.kind !== cut.kind || wires[wire]?.target.kind !== cut.kind)) return invalid();
    const edges = new Set<string>();
    for (const edge of cut.edges) {
      if (!Array.isArray(edge) || edge.length !== 2) return invalid();
      const [first, second] = edge;
      if (!point(first) || !point(second) || Math.abs(first.x - second.x) + Math.abs(first.y - second.y) !== 1) return invalid();
      const key = [`${first.x},${first.y}`, `${second.x},${second.y}`].sort().join(":");
      if (edges.has(key)) return invalid();
      edges.add(key);
    }
  }
}

type VerifyCut = (wires: readonly PlannerWire[], cut: PlannerRoutingBottleneck) => PlannerRoutingBottleneck | undefined;

interface SupplyExchangeFrame {
  readonly wires: readonly PlannerWire[];
  readonly bottleneck: PlannerRoutingBottleneck;
  next: number;
  selected: boolean;
}

function sameTargets(left: readonly PlannerWire[], right: readonly PlannerWire[]): boolean {
  return left.every(({ target }, index) => {
    const other = right[index]?.target;
    return other && target.entityId === other.entityId && target.groupIndex === other.groupIndex && target.portIndex === other.portIndex;
  });
}

/** 仅保留同摆位探索路径；每层都是另一个经过证实的现行瓶颈。 */
export class PlannerSupplyExchangeSearch {
  private readonly frames: SupplyExchangeFrame[];
  private interruptedTrial?: PlannerWire[];

  constructor(private readonly registry: RegistryContract, private readonly network: PlannerNetwork,
    private readonly layoutKey: string, wires: readonly PlannerWire[], bottleneck: PlannerRoutingBottleneck,
    private readonly verify: VerifyCut, saved?: PlannerSupplyExchangeProgress) {
    this.frames = [{ wires, bottleneck, next: 0, selected: false }];
    if (saved?.layoutKey !== layoutKey || !saved.frames.length) return;
    const restored: SupplyExchangeFrame[] = [];
    let current = wires;
    for (const frame of saved.frames) {
      const checked = verify(current, frame.bottleneck);
      if (!checked || checked.wireIndices.join(",") !== frame.bottleneck.wireIndices.join(",")) return;
      restored.push({ ...frame, wires: current, bottleneck: checked });
      if (!frame.selected) continue;
      const cursor = { next: frame.next - 1 };
      const alternative = findEqualSupplyExchange(registry, network, current, checked,
        () => cursor.next < frame.next, candidate => verify(candidate, checked), cursor);
      if (!alternative) return;
      current = alternative;
    }
    this.frames = restored;
    if (restored.at(-1)?.selected) this.interruptedTrial = [...current];
  }

  refine(wires: readonly PlannerWire[], bottleneck: PlannerRoutingBottleneck): void {
    if (this.frames.some(frame => sameTargets(frame.wires, wires))) return;
    this.frames.push({ wires, bottleneck, next: 0, selected: false });
  }

  next(spendProposal: () => boolean): PlannerWire[] | undefined {
    const interrupted = this.interruptedTrial;
    this.interruptedTrial = undefined;
    if (interrupted) return interrupted;
    while (this.frames.length) {
      const frame = this.frames.at(-1)!;
      frame.selected = false;
      let outOfProposals = false;
      const alternative = findEqualSupplyExchange(this.registry, this.network, frame.wires, frame.bottleneck, () => {
        if (spendProposal()) return true;
        outOfProposals = true;
        return false;
      }, candidate => this.verify(candidate, frame.bottleneck), frame);
      if (outOfProposals) return undefined;
      if (!alternative) { this.frames.pop(); continue; }
      if (this.frames.some(previous => sameTargets(previous.wires, alternative))) continue;
      frame.selected = true;
      return alternative;
    }
    return undefined;
  }

  snapshot(): PlannerSupplyExchangeProgress | undefined {
    return this.frames.length ? { layoutKey: this.layoutKey, frames: this.frames.map(({ bottleneck, next, selected }) => ({
      bottleneck, next, selected,
    })) } : undefined;
  }
}
