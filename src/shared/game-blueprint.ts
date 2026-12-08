import { createBlueprintDocument, type BlueprintDocument } from "@/domain/document/blueprint-document";
import type { SlotLinkDefinition, WorldEntity } from "@/domain/document/world-document";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import type { EntityDefinition } from "@/domain/registry/types/entity-definition";
import type { GridEdge, GridPoint, GridRotation } from "@/domain/shared/grid";
import { hasDomain, type ItemDomainFlag } from "@/domain/shared/item-domain-flags";
import { LOGISTICS_KIND, type LogisticsKind, type LogisticsPathShape } from "@/domain/shared/logistics";
import { MAX_BLUEPRINT_ENTITIES, MAX_BLUEPRINT_GRID_COORDINATE } from "./blueprints/blueprint-input-limits";
import { readGameBlueprintInput } from "./blueprints/game-blueprint-input";
import { createDarkPipeSlotLink, resolveDarkPipeRole } from "./dark-pipe-link";
import {
  MAIN_CRAFT_GROUP_TAG,
  resolveEntityCraftGroupKey,
  resolveEntityVariantName,
} from "./entity-variants";
import { getRotatedGridFootprint } from "./geometry/grid";
import { rotateGridEdge } from "./geometry/port";
import { isRecipeAvailableInChannel } from "./registry/recipe-channel-eligibility";

const DEFAULT_BASE_ID = "draft_box";
const DEFAULT_BLUEPRINT_NAME = "未命名蓝图";
const ROTATIONS = [0, 90, 180, 270] as const;
const PATH_SHAPES = ["straight", "turn-cw", "turn-ccw"] as const satisfies readonly LogisticsPathShape[];
const TEMPLATE_ALIASES = new Map([
  ["component_mc_1", "cmpt_mc_1"],
  ["filling_powder_mc_1", "filling_pd_mc_1"],
  ["log_conditioner", "log_admission"],
  ["log_pipe_conditioner", "pipe_admission"],
  ["log_pipe_connector", "pipe_connector"],
  ["log_pipe_converger", "pipe_converger"],
  ["log_pipe_splitter", "pipe_splitter"],
  ["power_diffuser_2", "power_diffuser_1"],
  ["power_station_1", "power_sta_1"],
  ["pump_1", "water_pump_1"],
  ["seedcollector_1", "seedcol_1"],
  ["tools_assebling_mc_1", "tools_asm_mc_1"],
]);
// 实样的 62 和 63 均选了液化息壤，据此推定为液体口。同类端口暂按 com_pos 递增对应注册表顺序。
// AI-CORRECTION 2026-11-29: 61 对整个固体输出组选料。《中容武陵电池产线》的双料和单开液口样本确认 62 对应流体输出组 A、63 对应 B。64 的含义未确认。
// AI-REMOVED 2026-11-29:
// Reason: 固体选料按输出组生效，不能按物理口拆分。
// Trigger: 用户确认游戏和规划器均按固体输出组选料。
// Evidence: 规划器的端口组检查器将选料广播到组内所有端口，多个实样中的 64 均为空。
// Replacement: REACTOR_SELECTOR_GROUPS
// Risk: 64 带选料时报告未知位置，防止误配输出。
// Human Review: Required
//
// Original code:
// const REACTOR_SELECTOR_PORTS = new Map<number, { groupId: string; portIndex: number }>([
//   [61, { groupId: "item_output", portIndex: 0 }],
//   [62, { groupId: "fluid_output_a", portIndex: 0 }],
//   [63, { groupId: "fluid_output_b", portIndex: 0 }],
//   [64, { groupId: "item_output", portIndex: 1 }],
// ]);
// AI-CORRECTION 2026-11-30: 未确认的 selector 位置只丢弃对应设置，避免误配输出。
const REACTOR_SELECTOR_GROUPS = new Map([
  [61, "item_output"],
  [62, "fluid_output_a"],
  [63, "fluid_output_b"],
]);
const SUPPORTED_COMPONENT_KEYS = new Set([
  "box_valve", "fluid_reaction", "fluid_ud_pipe", "fluid_valve", "formation_stake", "formula_man", "selector",
]);

type RecordValue = Record<string, unknown>;
type ConvertedDevice = { entity: WorldEntity; warehouseLink?: SlotLinkDefinition; peerNodeIds: Set<number> };
type Segment = Pick<WorldEntity, "definitionId" | "rotation">;

class InvalidGameBlueprintNode extends Error {}
class GameBlueprintLimitExceeded extends Error {}

function isRecord(value: unknown): value is RecordValue {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireRecord(value: unknown, field: string): RecordValue {
  if (!isRecord(value)) throw new InvalidGameBlueprintNode(`Invalid game blueprint ${field}`);
  return value;
}

function requireInteger(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) {
    throw new InvalidGameBlueprintNode(`Invalid game blueprint ${field}`);
  }
  return value;
}

function readNonBlankText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value : undefined;
}

function requireText(value: unknown, field: string): string {
  const text = readNonBlankText(value);
  if (text === undefined) {
    throw new InvalidGameBlueprintNode(`Invalid game blueprint ${field}`);
  }
  return text;
}

function requireGridCoordinate(value: unknown, field: string): number {
  if (typeof value === "number" && Math.abs(value) > MAX_BLUEPRINT_GRID_COORDINATE) {
    throw new GameBlueprintLimitExceeded(`Game blueprint coordinate exceeds ${MAX_BLUEPRINT_GRID_COORDINATE}: ${field}`);
  }
  return requireInteger(value, field);
}

function requireEntityCapacity(remaining: number, count: number): void {
  if (count > remaining) throw new GameBlueprintLimitExceeded(`Game blueprint exceeds ${MAX_BLUEPRINT_ENTITIES} entities`);
}

export function isGameBlueprint(input: unknown): boolean {
  return readGameBlueprintInput(input) !== undefined;
}

export function convertGameBlueprint(
  input: unknown,
  registry: RegistryContract,
  options: { readonly baseId?: string } = {},
): BlueprintDocument {
  const inputRecord = readGameBlueprintInput(input);
  if (inputRecord === undefined) throw new Error("Unsupported game blueprint format");
  const data = requireRecord(inputRecord.data, inputRecord.field);
  const name = readNonBlankText(data.name) ?? readNonBlankText(inputRecord.fallbackName) ?? DEFAULT_BLUEPRINT_NAME;
  const size = requireRecord(data.bp_size, "bp_size");
  const width = requireInteger(size.x_len ?? 0, "bp_size.x_len");
  const depth = requireInteger(size.z_len ?? 0, "bp_size.z_len");
  if (width < 1 || depth < 1 || !Array.isArray(data.nodes)) {
    throw new Error("Invalid game blueprint size or nodes");
  }
  requireEntityCapacity(MAX_BLUEPRINT_ENTITIES, data.nodes.length);
  const initialGridPoint = {
    x: requireGridCoordinate(Math.floor(width / 2), "bp_size.x_len center"),
    y: requireGridCoordinate(Math.floor(depth / 2), "bp_size.z_len center"),
  };

  const baseId = options.baseId ?? DEFAULT_BASE_ID;
  if (!registry.baseDefinitions.some((base) => base.id === baseId)) {
    throw new Error(`Unknown game blueprint baseId: ${baseId}`);
  }

  const entities: Record<string, WorldEntity> = {};
  const entityOrder: string[] = [];
  const slotLinks: SlotLinkDefinition[] = [];
  const nodeIds = new Set<number>();
  const devices = new Map<number, ConvertedDevice>();
  const segmentsByKind = new Map<LogisticsKind, ReadonlyMap<string, Segment>>();
  let firstInvalidNode: Error | undefined;
  let remaining = MAX_BLUEPRINT_ENTITIES;
  const reserveEntities = (count: number) => {
    requireEntityCapacity(remaining, count);
    remaining -= count;
  };
  const addEntity = (entity: WorldEntity) => {
    entities[entity.id] = entity;
    entityOrder.push(entity.id);
  };

  for (const [index, value] of data.nodes.entries()) {
    let nodeLabel = `at index ${index}`;
    try {
      const node = requireRecord(value, "node");
      const nodeId = requireInteger(node.node_id, "node_id");
      nodeLabel = String(nodeId);
      if (nodeId < 1 || nodeIds.has(nodeId)) {
        throw new InvalidGameBlueprintNode(`Invalid or duplicate game blueprint node_id: ${nodeId}`);
      }
      const template = requireText(node.template_id, `node ${nodeId} template_id`);
      nodeLabel = `${nodeId} (${template})`;
      const id = `game-node:${nodeId}`;
      const transform = requireRecord(node.transform, "transform");
      const kind = readLogisticsKind(template);
      if (kind !== null) {
        let segments = segmentsByKind.get(kind);
        if (segments === undefined) {
          segments = createSegmentLookup(registry, kind);
          segmentsByKind.set(kind, segments);
        }
        expandLogistics({ id, transform, width, depth, segments, reserveEntities }).forEach(addEntity);
      } else {
        const result = convertDevice(id, template, node, transform, depth, registry);
        reserveEntities(1);
        addEntity(result.entity);
        if (result.warehouseLink !== undefined) slotLinks.push(result.warehouseLink);
        if (result.peerNodeIds.size > 0) devices.set(nodeId, result);
      }
      nodeIds.add(nodeId);
    } catch (error) {
      if (!(error instanceof InvalidGameBlueprintNode) && !(error instanceof GameBlueprintLimitExceeded)) throw error;
      if (error instanceof InvalidGameBlueprintNode && firstInvalidNode !== undefined) continue;
      const reason = new Error(`Game blueprint node ${nodeLabel}: ${error.message}`, { cause: error });
      if (error instanceof GameBlueprintLimitExceeded) throw reason;
      firstInvalidNode = reason;
    }
  }
  if (entityOrder.length === 0 && firstInvalidNode !== undefined) throw firstInvalidNode;

  const linkedOutlets = new Set<number>();
  for (const [nodeId, device] of devices) {
    if (resolveDarkPipeRole(device.entity.definitionId) !== "inlet") continue;
    for (const peerNodeId of device.peerNodeIds) {
      const peer = devices.get(peerNodeId);
      if (peer === undefined || linkedOutlets.has(peerNodeId) || !peer.peerNodeIds.has(nodeId)
        || resolveDarkPipeRole(peer.entity.definitionId) !== "outlet") continue;
      slotLinks.push(createDarkPipeSlotLink({
        inletEntityId: device.entity.id,
        outletEntityId: peer.entity.id,
      }));
      linkedOutlets.add(peerNodeId);
      break;
    }
  }

  return createBlueprintDocument({
    name,
    baseId,
    initialGridPoint,
    entities,
    entityOrder,
    slotLinks,
  });
}

function readYaw(value: unknown): GridRotation {
  // 游戏 JSON 省略数值为零的坐标及旋转分量。
  const yaw = requireRecord(value ?? {}, "rotation").y ?? 0;
  if (yaw === 0 || yaw === 90 || yaw === 180 || yaw === 270) return yaw;
  throw new InvalidGameBlueprintNode(`Invalid game blueprint yaw: ${String(yaw)}`);
}

function readCoordinate(value: unknown, axis: "x" | "z"): number {
  if (value === undefined) return 0;
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new InvalidGameBlueprintNode(`Invalid game blueprint coordinate ${axis}`);
  }
  return value;
}

function isReactorTemplate(id: string): boolean {
  return id === "mix_pool_1" || id === "mix_pool_2";
}

function convertDevice(
  id: string,
  template: string,
  node: RecordValue,
  transform: RecordValue,
  depth: number,
  registry: RegistryContract,
): ConvertedDevice {
  const reactor = isReactorTemplate(template);
  const components = readComponents(node.coms, reactor);
  const formulae = components.get("formula_man") ?? [];
  const { definition, recipeModeMatches } = resolveDefinition(template, formulae, registry);
  const interactive = requireRecord(transform.interactive_param, "interactive_param");
  const center = requireRecord(interactive.position, "interactive_param.position");
  const rotation = readYaw(interactive.rotation ?? transform.direction);
  const footprint = getRotatedGridFootprint(definition.footprint, rotation);
  // 交互位置是连续坐标的占地中心，物流折点是格坐标。
  const position = {
    x: requireGridCoordinate(readCoordinate(center.x, "x") - footprint.width / 2, "device grid x"),
    y: requireGridCoordinate(depth - readCoordinate(center.z, "z") - footprint.height / 2, "device grid y"),
  };
  const placementConfig = definition.id === "storager_1" || isReactorTemplate(definition.id)
    ? definition.placementDefaults?.config
    : undefined;
  const config: WorldEntity["config"] = placementConfig === undefined
    ? {}
    : structuredClone(placementConfig);
  const valves = components.get("fluid_valve");
  if (valves !== undefined) writeAdmissionConfig(config, definition, valves, registry);
  if (reactor) {
    writeReactorOutputConfig(config, definition, components, registry);
    const reaction = components.get("fluid_reaction")?.find((settings) =>
      typeof settings.auto_clear_cache_when_all_block === "boolean");
    const enabled = reaction?.auto_clear_cache_when_all_block;
    const configKey = definition.blockageAutoClearance?.enabledConfigKey;
    if (configKey !== undefined && typeof enabled === "boolean") config[configKey] = enabled;
  }

  let warehouseLink: SlotLinkDefinition | undefined;
  const selectors = components.get("selector");
  if (selectors !== undefined) {
    const groupIds = new Set(definition.inspectors.flatMap((inspector) =>
      inspector.type === "warehouse-item-link" ? inspector.slotGroupIds : []));
    const groups = definition.storageSlotGroups.filter((group) => groupIds.has(group.id));
    const group = groups[0];
    const slot = group?.slots[0];
    if (groups.length === 1 && group !== undefined && slot !== undefined && group.slots.length === 1) {
      const itemId = readItemId(selectors, group.kind, registry);
      if (itemId !== null) {
        const link = registry.queries.buildWarehouseSlotLinkForEntity({
          entityId: id, storageSlotGroupId: group.id, slotId: slot.id, itemId,
        });
        warehouseLink = { ...link, id: `warehouse-link:${id}:${group.id}:${slot.id}` };
      }
    }
  }

  const channelRecipes = {
    ...readFormationRecipes(components.get("formation_stake") ?? [], definition, registry),
    ...(recipeModeMatches && formulae.length > 0 ? readProductionRecipe(node.product_icon, definition, registry) : {}),
  };
  if (Object.keys(channelRecipes).length > 0) {
    const defaults = config.channelRecipes;
    config.channelRecipes = { ...(isRecord(defaults) ? defaults : {}), ...channelRecipes };
  }

  const peerNodeIds = new Set<number>();
  for (const pipe of components.get("fluid_ud_pipe") ?? []) {
    const peerId = pipe.peer_blueprint_node_id;
    if (typeof peerId === "number" && Number.isSafeInteger(peerId) && peerId > 0) peerNodeIds.add(peerId);
  }
  return {
    entity: { id, definitionId: definition.id, position, rotation, config, tags: [] },
    ...(warehouseLink === undefined ? {} : { warehouseLink }),
    peerNodeIds,
  };
}

function readComponents(value: unknown, reactor: boolean): Map<string | number, RecordValue[]> {
  const components = new Map<string | number, RecordValue[]>();
  if (!Array.isArray(value)) return components;
  for (const input of value) {
    if (!isRecord(input)) continue;
    for (const key in input) {
      if (!SUPPORTED_COMPONENT_KEYS.has(key) || !Object.hasOwn(input, key)) continue;
      const settings = input[key];
      if (!isRecord(settings)) continue;
      let componentKey: string | number = key === "box_valve" ? "fluid_valve" : key;
      if (key === "selector") {
        const position = input.com_pos;
        if (position !== undefined && (typeof position !== "number" || !Number.isSafeInteger(position) || position < 0)) continue;
        if (reactor) {
          if (typeof position !== "number" || !REACTOR_SELECTOR_GROUPS.has(position)) continue;
          componentKey = position;
        }
      }
      const entries = components.get(componentKey);
      if (entries === undefined) components.set(componentKey, [settings]);
      else entries.push(settings);
    }
  }
  return components;
}

function resolveDefinition(
  template: string, formulae: readonly RecordValue[], registry: RegistryContract,
): { definition: EntityDefinition; recipeModeMatches: boolean } {
  const id = TEMPLATE_ALIASES.get(template) ?? template;
  const exact = registry.queries.findEntityDefinition(id);
  const variants = registry.entityDefinitions.filter((definition) => resolveEntityCraftGroupKey(definition) === id);
  let recipeModeMatches = true;
  for (const { cur_mode: mode } of formulae) {
    if (mode === undefined || mode === "") continue;
    recipeModeMatches = false;
    if (typeof mode !== "string") continue;
    const match = variants.find((definition) => {
      const variantName = resolveEntityVariantName(definition);
      return variantName === mode || (mode === "gasliquid" && variantName === "liquid");
    });
    if (match !== undefined) return { definition: match, recipeModeMatches: true };
    // 单形态设备的游戏工艺名并不生成规划器变体 ID。
    if ((mode === "normal" && exact !== null && resolveEntityVariantName(exact) === null)
      || (mode === "liquid" && isReactorTemplate(id) && exact !== null)
      || (mode === "gas" && id === "gas_reactor_1" && exact !== null)) {
      return { definition: exact, recipeModeMatches: true };
    }
  }
  const definition = exact ?? variants.find((variant) => variant.tags.includes(MAIN_CRAFT_GROUP_TAG));
  if (definition === undefined) throw new InvalidGameBlueprintNode("Unsupported device template");
  return { definition, recipeModeMatches };
}

function readItemId(
  settings: readonly RecordValue[], acceptedDomain: ItemDomainFlag, registry: RegistryContract,
): string | null {
  for (const { selected_item_id: itemId } of settings) {
    if (typeof itemId !== "string" || itemId.trim() === "") continue;
    const domain = registry.queries.resolveItemDomain(itemId);
    if (domain !== null && hasDomain(acceptedDomain, domain)) return itemId;
  }
  return null;
}

function writeReactorOutputConfig(
  config: WorldEntity["config"],
  definition: EntityDefinition,
  components: ReadonlyMap<string | number, readonly RecordValue[]>,
  registry: RegistryContract,
): void {
  for (const [position, groupId] of REACTOR_SELECTOR_GROUPS) {
    const selectors = components.get(position);
    if (selectors === undefined) continue;
    const groupIndex = definition.portGroups.findIndex((group) => group.id === groupId && group.direction === "output");
    const group = definition.portGroups[groupIndex];
    if (group === undefined || group.ports.length === 0) {
      throw new Error(`Cannot identify game blueprint reactor output group: ${position}`);
    }
    const itemId = readItemId(selectors, group.kind, registry);
    if (itemId !== null) {
      for (const portIndex of group.ports.keys()) {
        config[`portGroups[${groupIndex}].ports[${portIndex}].acceptRule`] = { base: { kind: "item", itemId }, exclude: [] };
      }
    }
  }
}

function writeAdmissionConfig(
  config: WorldEntity["config"],
  definition: EntityDefinition,
  valves: readonly RecordValue[],
  registry: RegistryContract,
): void {
  const paths = definition.portGroups.flatMap((group, groupIndex) =>
    group.ports.flatMap((port, portIndex) =>
      group.direction === "input" && port.admissionRule !== undefined
        ? [{ path: `portGroups[${groupIndex}].ports[${portIndex}]`, domain: group.kind }] : []));
  const admission = paths[0];
  if (paths.length !== 1 || admission === undefined) return;
  const { path, domain } = admission;
  const itemId = readItemId(valves, domain, registry);
  let limit: number | null | undefined;
  for (const valve of valves) {
    if (valve.valve_enable === false) {
      limit = null;
      break;
    }
    if (valve.valve_enable === true) {
      const passed = valve.valve_passed === undefined ? 0 : valve.valve_passed;
      if (typeof passed === "number" && Number.isSafeInteger(passed) && passed >= 0) {
        limit = passed;
        break;
      }
    }
  }
  let perMinuteLimit: number | null | undefined;
  for (const valve of valves) {
    if (valve.speed_limit_enable === false) {
      perMinuteLimit = null;
      break;
    }
    const speed = valve.speed_limit === undefined ? 0 : valve.speed_limit;
    if (valve.speed_limit_enable === true && typeof speed === "number" && Number.isSafeInteger(speed) && speed >= 0) {
      perMinuteLimit = speed;
      break;
    }
  }
  if (itemId === null && limit === undefined && perMinuteLimit === undefined && !valves.some((valve) => Object.keys(valve).length === 0)) return;
  config[`${path}.admissionRule`] = { itemId, limit: limit ?? null, perMinuteLimit: perMinuteLimit ?? null };
  if (itemId !== null) config[`${path}.acceptRule`] = { base: { kind: "item", itemId }, exclude: [] };
}

function readProductionRecipe(
  product: unknown,
  definition: EntityDefinition,
  registry: RegistryContract,
): Record<string, string> {
  if (typeof product !== "string" || product.trim() === "") return {};
  const productId = product;
  const recipes = registry.queries.findRecipeDefinitionsByMachine(definition.id)
    .filter((recipe) => (recipe.primaryOutputs ?? recipe.outputs.map((output) => output.itemId)).includes(productId));
  const channels = definition.recipeChannels.filter((channel) =>
    channel.type !== "consumption-channel" && channel.projectionRangeIds === undefined);
  if (recipes.length !== 1 || channels.length !== 1) {
    return {};
  }
  return { [channels[0]!.id]: recipes[0]!.id };
}

function readFormationRecipes(
  settings: readonly RecordValue[],
  definition: EntityDefinition,
  registry: RegistryContract,
): Record<string, string> {
  const channels = definition.recipeChannels.filter((channel) => channel.projectionRangeIds !== undefined);
  const selections = settings.flatMap(({ selected_formation_ids }) =>
    Array.isArray(selected_formation_ids) ? [selected_formation_ids] : []);
  if (selections.length === 0 || channels.length === 0) return {};
  const recipes = registry.queries.findRecipeDefinitionsByMachineScope(definition.id);
  const channelRecipes: Record<string, string> = {};
  for (const [index, channel] of channels.entries()) {
    for (const selection of selections) {
      const formation = selection[index];
      const side = formation === "magic_ming" ? 0 : formation === "magic_hui" ? 1 : null;
      if (side === null) continue;
      const recipe = recipes.find((candidate) => candidate.periodicRangeConversion?.side === side
        && isRecipeAvailableInChannel(candidate, channel.id, channels, definition.id));
      if (recipe === undefined) continue;
      channelRecipes[channel.id] = recipe.id;
      break;
    }
  }
  return channelRecipes;
}

function readLogisticsKind(template: string): LogisticsKind | null {
  if (template === "grid_belt_01") return LOGISTICS_KIND.belt;
  if (template === "log_pipe_01") return LOGISTICS_KIND.pipe;
  return null;
}

function createSegmentLookup(registry: RegistryContract, kind: LogisticsKind): ReadonlyMap<string, Segment> {
  const segments = new Map<string, Segment>();
  for (const shape of PATH_SHAPES) {
    const definitionId = registry.queries.resolveLogisticsDefinitionId(kind, shape);
    const definition = registry.queries.findEntityDefinition(definitionId);
    const input = definition?.portGroups.find((group) => group.direction === "input")?.ports[0]?.edge;
    const output = definition?.portGroups.find((group) => group.direction === "output")?.ports[0]?.edge;
    if (input === undefined || output === undefined) {
      throw new Error(`Missing registry segment port: ${definitionId}`);
    }
    if (input === output) throw new Error(`Invalid registry segment port direction: ${definitionId}`);
    for (const rotation of ROTATIONS) {
      segments.set(`${rotateGridEdge(input, rotation)}:${rotateGridEdge(output, rotation)}`, {
        definitionId, rotation,
      });
    }
  }
  if (segments.size !== PATH_SHAPES.length * ROTATIONS.length) {
    throw new Error(`Duplicate registry segment port directions: ${kind}`);
  }
  return segments;
}

function expandLogistics(options: {
  id: string;
  transform: RecordValue;
  width: number;
  depth: number;
  segments: ReadonlyMap<string, Segment>;
  reserveEntities: (count: number) => void;
}): WorldEntity[] {
  const { id, transform, width, depth, segments, reserveEntities } = options;
  if (!Array.isArray(transform.points) || transform.points.length === 0) {
    throw new InvalidGameBlueprintNode("Missing logistics points");
  }
  const inputs = transform.points;
  const entry = rotateGridEdge("SOUTH", readYaw(transform.direction_in));
  const exit = rotateGridEdge("NORTH", readYaw(transform.direction_out));
  // 先验证折点途经的转向，再展开格子，损坏的长线路不会消耗其他节点的实体额度。
  const readVertices = () => readLogisticsVertices(inputs, width, depth, entry, exit, segments);
  let cellCount = 1;
  for (const { steps } of readVertices()) cellCount += steps;
  reserveEntities(cellCount);

  const entities: WorldEntity[] = [];
  const addSegment = (position: GridPoint, segment: Segment) => {
    entities.push({ id: `${id}:${entities.length}`, ...segment, position, config: {}, tags: [] });
  };
  for (const { position, segment, dx, dy, steps } of readVertices()) {
    addSegment(position, segment);
    if (steps < 2) continue;
    const next = { x: position.x + dx, y: position.y + dy };
    const input = edgeToward(next, position);
    const output = edgeToward(position, next);
    const straight = segments.get(`${input}:${output}`);
    if (straight === undefined) throw new Error(`Missing registry straight segment: ${input} → ${output}`);
    for (let step = 1; step < steps; step += 1) {
      addSegment({ x: position.x + Math.sign(dx) * step, y: position.y + Math.sign(dy) * step }, straight);
    }
  }
  return entities;
}

function* readLogisticsVertices(
  inputs: readonly unknown[], width: number, depth: number, entry: GridEdge, exit: GridEdge,
  segments: ReadonlyMap<string, Segment>,
) {
  let position: GridPoint | undefined;
  let inputEdge = entry;
  for (const input of inputs) {
    const point = requireRecord(input, "logistics point");
    const x = requireGridCoordinate(readCoordinate(point.x, "x"), "point.x");
    const z = requireInteger(readCoordinate(point.z, "z"), "point.z");
    const y = requireGridCoordinate(depth - 1 - z, "converted point.y");
    if (x < 0 || x >= width || y < 0 || y >= depth) {
      throw new InvalidGameBlueprintNode("Logistics point outside bp_size");
    }
    const next = { x, y };
    if (position !== undefined) {
      const dx = x - position.x;
      const dy = y - position.y;
      if (dx !== 0 && dy !== 0) throw new InvalidGameBlueprintNode("Non-orthogonal logistics segment");
      const steps = Math.abs(dx) + Math.abs(dy);
      if (steps === 0) continue;
      const segment = readLogisticsTurn(segments, inputEdge, edgeToward(position, next));
      yield { position, segment, dx, dy, steps };
      inputEdge = edgeToward(next, position);
    }
    position = next;
  }
  if (position !== undefined) {
    yield { position, segment: readLogisticsTurn(segments, inputEdge, exit), dx: 0, dy: 0, steps: 0 };
  }
}

function readLogisticsTurn(segments: ReadonlyMap<string, Segment>, input: GridEdge, output: GridEdge): Segment {
  if (input === output) throw new InvalidGameBlueprintNode(`Unsupported logistics turn: ${input} → ${output}`);
  const segment = segments.get(`${input}:${output}`);
  if (segment === undefined) throw new Error(`Missing registry segment: ${input} → ${output}`);
  return segment;
}

function edgeToward(from: GridPoint, to: GridPoint): GridEdge {
  if (to.x < from.x) return "WEST";
  if (to.x > from.x) return "EAST";
  return to.y < from.y ? "NORTH" : "SOUTH";
}
