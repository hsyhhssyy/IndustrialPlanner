import {
  BLUEPRINT_SCHEMA_VERSION,
  type BlueprintDocument,
} from "@/domain/document/blueprint-document";
import type {
  SlotLinkDefinition,
  WorldEntity,
} from "@/domain/document/world-document";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import type {
  EntityDefinition,
  // AI-REMOVED 2026-12-07:
  // Reason: 未使用的类型导入导致 tsc noUnusedLocals 报错
  // Trigger: tsc 编译检查报错
  // Evidence: src/shared/game-blueprint-export.ts L12-L13
  // Replacement: None
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // EntityPortGroupDefinition,
  // EntityStorageSlotDefinition,
} from "@/domain/registry/types/entity-definition";
import type { GridEdge, GridPoint, GridRotation } from "@/domain/shared/grid";
import { hasDomain } from "@/domain/shared/item-domain-flags";
import {
  LOGISTICS_KIND,
  type LogisticsKind,
  type LogisticsPathShape,
} from "@/domain/shared/logistics";
import { normalizeBlueprintDocument } from "./blueprints/blueprint-document-codec";
import {
  MAX_BLUEPRINT_ENTITIES,
  MAX_BLUEPRINT_GRID_COORDINATE,
} from "./blueprints/blueprint-input-limits";
import {
  DARK_PIPE_INLET_STORAGE_GROUP_ID,
  DARK_PIPE_LINK_ID_PREFIX,
  DARK_PIPE_OUTLET_BUFFER_STORAGE_GROUP_ID,
  DARK_PIPE_OUTLET_STORAGE_GROUP_ID,
  DARK_PIPE_SLOT_ID,
  resolveDarkPipeRole,
} from "./dark-pipe-link";
import {
  resolveEntityCraftGroupKey,
  resolveEntityVariantName,
} from "./entity-variants";
import { getRotatedGridFootprint } from "./geometry/grid";
import { resolveGridEdgeDelta, rotateGridEdge } from "./geometry/port";
import {
  CUSTOM_PORT_PRIORITY_GROUPS_CONFIG_KEY,
  PORT_PRIORITY_GROUP_OVERRIDES_CONFIG_KEY,
  isCustomPortPriorityGroupsEnabled,
} from "./port-priority-groups";
import {
  isProtocolCoreDefinitionId,
  resolveProtocolCoreDefinitionIdForBase,
} from "./protocol-core";
import { readAdmissionRule } from "./registry/admission-rule";

const GAME_BLUEPRINT_FORMAT = "akeblueprint/1";
const PIPE_ELEVATION_Y = 3;
const PIPE_ADMISSION_RATE_MAX_PER_MINUTE = 60;
const STORAGER_WIRELESS_SUBMIT_CHANNEL_ID = "warehouse_submit";
const STORAGER_WIRELESS_SUBMIT_RECIPE_ID = "r_warehouse_submit";

const PATH_SHAPES: readonly LogisticsPathShape[] = ["straight", "turn-cw", "turn-ccw"];

const REVERSE_TEMPLATE_ALIASES: ReadonlyMap<string, string> = new Map([
  ["cmpt_mc_1", "component_mc_1"],
  ["filling_pd_mc_1", "filling_powder_mc_1"],
  ["log_admission", "log_conditioner"],
  ["pipe_admission", "log_pipe_conditioner"],
  ["pipe_connector", "log_pipe_connector"],
  ["pipe_converger", "log_pipe_converger"],
  ["pipe_splitter", "log_pipe_splitter"],
  ["power_sta_1", "power_station_1"],
  ["water_pump_1", "pump_1"],
  ["seedcol_1", "seedcollector_1"],
  ["tools_asm_mc_1", "tools_assebling_mc_1"],
]);

const SINGLE_FORM_FORMULA_MODES: ReadonlyMap<string, string> = new Map([
  ["cmpt_mc_1", "normal"],
  ["grinder_1", "normal"],
  ["seedcol_1", "normal"],
  ["winder_1", "normal"],
  ["tools_asm_mc_1", "normal"],
  ["thickener_1", "normal"],
  ["dismantler_1", "normal"],
  ["magic_balancer_1", "normal"],
  ["xiranite_oven_1", "gasliquid"],
  ["gas_reactor_1", "gas"],
  ["mix_pool_1", "liquid"],
  ["mix_pool_2", "liquid"],
]);

const REACTOR_SELECTOR_POSITIONS = [
  { comPos: 61, groupId: "item_output" },
  { comPos: 62, groupId: "fluid_output_a" },
  { comPos: 63, groupId: "fluid_output_b" },
] as const;

const BUILTIN_NON_EXPORTABLE_DEFINITION_IDS = new Set([
  "sp_hub_1",
  "sp_sub_hub_1",
  "int_system_farm_terminal",
  "wuling_fence_rail_5",
  "wuling_fence_rail_2",
  "wuling_fence_rail_3",
  "wuling_fence_post",
]);

const WATER_PURIFIER_CONFIG_KEYS = new Set([
  "waterPurifierOutputMode",
  "waterPurifierManualOutputPerMinute",
  "waterPurifierDisabled",
  "waterPurifierUseWhenAvailable",
  "waterPurifierPolicy",
]);

const OPPOSITE_EDGE: Readonly<Record<GridEdge, GridEdge>> = {
  NORTH: "SOUTH",
  EAST: "WEST",
  SOUTH: "NORTH",
  WEST: "EAST",
};

const DIRECTION_IN_YAW: Readonly<Record<GridEdge, GridRotation>> = {
  SOUTH: 0,
  WEST: 90,
  NORTH: 180,
  EAST: 270,
};

const DIRECTION_OUT_YAW: Readonly<Record<GridEdge, GridRotation>> = {
  NORTH: 0,
  EAST: 90,
  SOUTH: 180,
  WEST: 270,
};

const PORT_CONFIG_PATTERN = /^portGroups\[(\d+)\]\.ports\[(\d+)\]\.([A-Za-z0-9_]+)$/;
const SLOT_CONFIG_PATTERN = /^storageSlotGroups\[(\d+)\]\.slots\[(\d+)\]\.([A-Za-z0-9_]+)$/;
const RECIPE_CHANNEL_CONFIG_PATTERN = /^recipeChannels\[(\d+)\]\.([A-Za-z0-9_]+)$/;

export type GameBlueprintCompatibilitySeverity = "warning" | "error";

export interface GameBlueprintCompatibilityIssue {
  readonly code: string;
  readonly severity: GameBlueprintCompatibilitySeverity;
  readonly message: string;
  readonly entityId?: string;
  readonly path?: string;
  readonly position?: GridPoint;
  readonly linkId?: string;
}

export interface GameBlueprintVector3 {
  readonly x?: number;
  readonly y?: number;
  readonly z?: number;
}

export interface GameBlueprintYaw {
  readonly y?: GridRotation;
}

export interface GameBlueprintComponent {
  readonly com_type: number;
  readonly com_pos: number;
  readonly formula_man?: { readonly cur_mode: string };
  readonly selector?: { readonly selected_item_id?: string };
  readonly fluid_reaction?: { readonly auto_clear_cache_when_all_block?: boolean };
  readonly box_valve?: {
    readonly selected_item_id?: string;
    readonly valve_enable?: boolean;
    readonly valve_passed?: number;
    readonly speed_limit_enable?: boolean;
    readonly speed_limit?: number;
  };
  readonly fluid_valve?: {
    readonly selected_item_id?: string;
    readonly speed_limit_enable?: boolean;
    readonly speed_limit?: number;
  };
  readonly formation_stake?: { readonly selected_formation_ids: readonly string[] };
  readonly fluid_ud_pipe?: { readonly peer_blueprint_node_id?: number };
}

export interface GameBlueprintDeviceTransform {
  readonly position: GameBlueprintVector3;
  readonly direction: GameBlueprintYaw;
  readonly interactive_param: {
    readonly position: GameBlueprintVector3;
    readonly rotation: GameBlueprintYaw;
  };
}

export interface GameBlueprintLogisticsTransform {
  readonly direction_in: GameBlueprintYaw;
  readonly direction_out: GameBlueprintYaw;
  readonly points: readonly GameBlueprintVector3[];
}

export interface GameBlueprintExportNode {
  readonly template_id: string;
  readonly node_id: number;
  readonly transform: GameBlueprintDeviceTransform | GameBlueprintLogisticsTransform;
  readonly coms?: readonly GameBlueprintComponent[];
  readonly product_icon?: string;
}

export interface GameBlueprintExportData {
  readonly name: string;
  readonly bp_size: {
    readonly x_len: number;
    readonly z_len: number;
  };
  readonly nodes: readonly GameBlueprintExportNode[];
}

export interface GameBlueprintExportExchangeFile {
  readonly format: typeof GAME_BLUEPRINT_FORMAT;
  readonly blueprint_name: string;
  readonly blue_print_data: GameBlueprintExportData;
  readonly share_code: "";
}

export interface GameBlueprintExportResult {
  readonly blueprint: GameBlueprintExportExchangeFile | null;
  readonly issues: readonly GameBlueprintCompatibilityIssue[];
}

interface ExportableDevicePlan {
  readonly entity: WorldEntity;
  readonly definition: EntityDefinition;
  readonly templateId: string;
  readonly formulaMode: string | null;
  readonly localX: number;
  readonly localY: number;
  readonly rotatedWidth: number;
  readonly rotatedHeight: number;
  readonly unloaderItemId: string | null;
  readonly productIcon: string | null;
  readonly reactorOutputs: ReadonlyMap<number, string>;
  readonly reactorAutoClear: boolean;
  readonly admissionExport: AdmissionExportData | null;
  readonly formationIds: readonly string[] | null;
}

interface AdmissionExportData {
  readonly kind: "belt" | "pipe";
  readonly selectedItemId: string | null;
  readonly limit: number | null;
  readonly perMinuteLimit: number | null;
}

interface LogisticsCellInfo {
  readonly entity: WorldEntity;
  readonly kind: LogisticsKind;
  readonly localX: number;
  readonly localY: number;
  readonly inputEdge: GridEdge;
  readonly outputEdge: GridEdge;
}

interface LogisticsPolylinePlan {
  readonly kind: LogisticsKind;
  readonly templateId: "grid_belt_01" | "log_pipe_01";
  readonly entryEdge: GridEdge;
  readonly exitEdge: GridEdge;
  readonly points: readonly GridPoint[];
}

interface AnalysisResult {
  readonly document: BlueprintDocument | null;
  readonly issues: readonly GameBlueprintCompatibilityIssue[];
  readonly width: number;
  readonly depth: number;
  readonly devices: readonly ExportableDevicePlan[];
  readonly polylines: readonly LogisticsPolylinePlan[];
  readonly darkPipePeerByEntityId: ReadonlyMap<string, string>;
}

export function analyzeGameBlueprintCompatibility(
  input: unknown,
  registry: RegistryContract,
): readonly GameBlueprintCompatibilityIssue[] {
  return analyzeBlueprintInternal(input, registry).issues;
}

export function exportGameBlueprint(
  input: unknown,
  registry: RegistryContract,
): GameBlueprintExportResult {
  const analysis = analyzeBlueprintInternal(input, registry);
  const hasBlockingError = analysis.issues.some((issue) => issue.severity === "error");
  if (hasBlockingError || analysis.document === null) {
    return {
      blueprint: null,
      issues: analysis.issues,
    };
  }

  const nodeIdByEntityId = new Map<string, number>();
  let nextNodeId = 1;
  for (const device of analysis.devices) {
    nodeIdByEntityId.set(device.entity.id, nextNodeId);
    nextNodeId += 1;
  }

  const nodes: GameBlueprintExportNode[] = [];
  for (const device of analysis.devices) {
    const nodeId = nodeIdByEntityId.get(device.entity.id)!;
    nodes.push(buildDeviceNode(device, nodeId, analysis.depth, analysis.darkPipePeerByEntityId, nodeIdByEntityId));
  }

  for (const polyline of analysis.polylines) {
    nodes.push(buildLogisticsNode(polyline, nextNodeId, analysis.depth));
    nextNodeId += 1;
  }

  const name = analysis.document.name;
  return {
    blueprint: {
      format: GAME_BLUEPRINT_FORMAT,
      blueprint_name: name,
      blue_print_data: {
        name,
        bp_size: {
          x_len: analysis.width,
          z_len: analysis.depth,
        },
        nodes,
      },
      share_code: "",
    },
    issues: analysis.issues,
  };
}

function analyzeBlueprintInternal(
  input: unknown,
  registry: RegistryContract,
): AnalysisResult {
  const issues: GameBlueprintCompatibilityIssue[] = [];
  const dedupeKeys = new Set<string>();
  const addIssue = (issue: GameBlueprintCompatibilityIssue, dedupeByEntityAndCode = false) => {
    const key = dedupeByEntityAndCode
      ? `ec:${issue.severity}:${issue.code}:${issue.entityId ?? ""}`
      : `full:${issue.severity}:${issue.code}:${issue.entityId ?? ""}:${issue.path ?? ""}:${issue.linkId ?? ""}`;
    if (dedupeKeys.has(key)) return;
    dedupeKeys.add(key);
    issues.push(issue);
  };

  if (!isRecord(input)) {
    addIssue({
      code: "INVALID_BLUEPRINT_INPUT",
      severity: "error",
      message: "输入不是有效的规划器蓝图对象。",
    });
    return emptyAnalysis(issues);
  }

  // 在 normalizeBlueprintDocument 迁移或裁切前，先检查将被静默丢弃的原始引用与内置核心。
  const preNormalizationIssues = collectPreNormalizationIssues(input);
  const document = normalizeBlueprintDocument(input);
  if (document === null) {
    addIssue({
      code: "INVALID_BLUEPRINT_INPUT",
      severity: "error",
      message: "无法解析或迁移该规划器蓝图，请确认文件格式与 schemaVersion 是否受支持。",
    });
    return emptyAnalysis(issues);
  }

  for (const issue of preNormalizationIssues) {
    addIssue(issue);
  }

  if (document.description.trim().length > 0) {
    addIssue({
      code: "BLUEPRINT_DESCRIPTION_UNSUPPORTED",
      severity: "warning",
      path: "description",
      message: "游戏蓝图不支持保存蓝图说明文本，导出后将丢失说明内容。",
    });
  }

  if (document.regions.length > 0) {
    addIssue({
      code: "BLUEPRINT_REGIONS_UNSUPPORTED",
      severity: "warning",
      path: "regions",
      message: `游戏蓝图不支持区域标注，导出后将丢失 ${document.regions.length} 处区域标记。`,
    });
  }

  const orderedEntities = collectOrderedEntities(document);
  if (orderedEntities.length > MAX_BLUEPRINT_ENTITIES) {
    addIssue({
      code: "ENTITY_LIMIT_EXCEEDED",
      severity: "error",
      message: `蓝图实体数量（${orderedEntities.length}）超过上限 ${MAX_BLUEPRINT_ENTITIES}。`,
    });
  }

  const logisticsKindByDefId = buildLogisticsKindLookup(registry);
  const warehouseItemByEntityId = new Map<string, string>();
  const darkPipePeerByEntityId = new Map<string, string>();
  const entityMap = new Map(orderedEntities.map((entity) => [entity.id, entity]));

  // 第一遍：分类实体，校验基础结构（定义、坐标、旋转）与设备级兼容性。
  interface ClassifiedEntity {
    readonly entity: WorldEntity;
    readonly definition: EntityDefinition;
    readonly logisticsKind: LogisticsKind | null;
    readonly templateId: string | null;
  }

  const exportableEntities: ClassifiedEntity[] = [];
  const omittedEntityIds = new Set<string>();

  for (const entity of orderedEntities) {
    if (!isValidCoordinate(entity.position?.x) || !isValidCoordinate(entity.position?.y)) {
      addIssue({
        code: "INVALID_ENTITY_COORDINATE",
        severity: "error",
        entityId: entity.id,
        path: "position",
        message: `实体 ${entity.id} 的坐标非法或超出允许范围（±${MAX_BLUEPRINT_GRID_COORDINATE}）。`,
      });
      continue;
    }

    if (!isValidRotation(entity.rotation)) {
      addIssue({
        code: "INVALID_ENTITY_ROTATION",
        severity: "error",
        entityId: entity.id,
        path: "rotation",
        position: { x: entity.position.x, y: entity.position.y },
        message: `实体 ${entity.id} 的旋转角度无效（仅支持 0/90/180/270）。`,
      });
      continue;
    }

    const definition = registry.queries.findEntityDefinition(entity.definitionId);
    if (definition === null) {
      addIssue({
        code: "UNKNOWN_ENTITY_DEFINITION",
        severity: "error",
        entityId: entity.id,
        position: { x: entity.position.x, y: entity.position.y },
        message: `无法识别的设备模板 ${entity.definitionId}，无法确定占地与导出规则。`,
      });
      continue;
    }

    if (entity.tags.length > 0) {
      addIssue({
        code: "ENTITY_TAGS_UNSUPPORTED",
        severity: "warning",
        entityId: entity.id,
        path: "tags",
        position: { x: entity.position.x, y: entity.position.y },
        message: "游戏蓝图不支持保存实体自定义标签，导出后将忽略标签。",
      });
    }

    const omitIssue = checkEntityOmission(entity, definition);
    if (omitIssue !== null) {
      omittedEntityIds.add(entity.id);
      addIssue(omitIssue);
      continue;
    }

    const logisticsKind = logisticsKindByDefId.get(definition.id) ?? null;
    const templateId = logisticsKind === null ? resolveGameTemplateId(definition) : null;
    exportableEntities.push({ entity, definition, logisticsKind, templateId });
  }

  // 检查 slotLinks：暗管配对、仓库单槽选料、无法导出的其他链接。
  const exportableEntityMap = new Map(exportableEntities.map((entry) => [entry.entity.id, entry]));
  analyzeSlotLinks({
    document,
    entityMap,
    exportableEntityMap,
    omittedEntityIds,
    registry,
    warehouseItemByEntityId,
    darkPipePeerByEntityId,
    addIssue,
  });

  // 检查未配对的孤立暗管。
  for (const entry of exportableEntities) {
    const role = resolveDarkPipeRole(entry.definition.id);
    if (role !== null && !darkPipePeerByEntityId.has(entry.entity.id)) {
      addIssue({
        code: "UNLINKED_DARK_PIPE",
        severity: "warning",
        entityId: entry.entity.id,
        position: { x: entry.entity.position.x, y: entry.entity.position.y },
        message: "该暗管未与图内另一端配对，导出后将不包含暗管配对引用。",
      });
    }
  }

  if (exportableEntities.length === 0) {
    addIssue({
      code: "NO_EXPORTABLE_ENTITIES",
      severity: "error",
      message: "蓝图中没有可导出到游戏蓝图的设备或物流线路。",
    });
    return emptyAnalysis(issues);
  }

  // 计算包围盒与局部平移。
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const { entity, definition } of exportableEntities) {
    const rotated = getRotatedGridFootprint(definition.footprint, entity.rotation);
    minX = Math.min(minX, entity.position.x);
    minY = Math.min(minY, entity.position.y);
    maxX = Math.max(maxX, entity.position.x + rotated.width);
    maxY = Math.max(maxY, entity.position.y + rotated.height);
  }

  const width = maxX - minX;
  const depth = maxY - minY;
  if (
    !Number.isSafeInteger(width)
    || !Number.isSafeInteger(depth)
    || width < 1
    || depth < 1
    || width > MAX_BLUEPRINT_GRID_COORDINATE
    || depth > MAX_BLUEPRINT_GRID_COORDINATE
  ) {
    addIssue({
      code: "INVALID_ENTITY_COORDINATE",
      severity: "error",
      message: `蓝图整体尺寸（${width}×${depth}）超出允许范围。`,
    });
    return emptyAnalysis(issues);
  }

  const devicePlans: ExportableDevicePlan[] = [];
  const beltCells: LogisticsCellInfo[] = [];
  const pipeCells: LogisticsCellInfo[] = [];

  for (const entry of exportableEntities) {
    const { entity, definition, logisticsKind, templateId } = entry;
    const localX = entity.position.x - minX;
    const localY = entity.position.y - minY;
    const rotated = getRotatedGridFootprint(definition.footprint, entity.rotation);

    if (logisticsKind !== null) {
      checkLogisticsEntityConfig(entity, definition, addIssue);
      const cell = extractLogisticsCell(entity, definition, logisticsKind, localX, localY);
      if (cell === null) {
        addIssue({
          code: "LOGISTICS_TOPOLOGY_UNEXPORTABLE",
          severity: "error",
          entityId: entity.id,
          position: { x: entity.position.x, y: entity.position.y },
          message: `无法解析物流格 ${entity.definitionId} 的进出口方向。`,
        });
        continue;
      }
      if (logisticsKind === LOGISTICS_KIND.belt) beltCells.push(cell);
      else pipeCells.push(cell);
      continue;
    }

    const deviceConfigPlan = analyzeDeviceConfig({
      entity,
      definition,
      registry,
      unloaderItemId: warehouseItemByEntityId.get(entity.id) ?? null,
      addIssue,
    });

    devicePlans.push({
      entity,
      definition,
      templateId: templateId!,
      formulaMode: resolveFormulaMode(definition),
      localX,
      localY,
      rotatedWidth: rotated.width,
      rotatedHeight: rotated.height,
      unloaderItemId: warehouseItemByEntityId.get(entity.id) ?? null,
      productIcon: deviceConfigPlan.productIcon,
      reactorOutputs: deviceConfigPlan.reactorOutputs,
      reactorAutoClear: deviceConfigPlan.reactorAutoClear,
      admissionExport: deviceConfigPlan.admissionExport,
      formationIds: deviceConfigPlan.formationIds,
    });
  }

  // 稳定排序设备节点，确保重复导出 node_id 确定一致。
  devicePlans.sort((left, right) =>
    left.localX - right.localX
    || left.localY - right.localY
    || left.templateId.localeCompare(right.templateId)
    || left.entity.id.localeCompare(right.entity.id),
  );

  // 按带/管两层分别重建有向折线。
  const beltPolylines = reconstructLogisticsPolylines(beltCells, LOGISTICS_KIND.belt, addIssue);
  const pipePolylines = reconstructLogisticsPolylines(pipeCells, LOGISTICS_KIND.pipe, addIssue);
  const polylines = [...beltPolylines, ...pipePolylines];

  return {
    document,
    issues,
    width,
    depth,
    devices: devicePlans,
    polylines,
    darkPipePeerByEntityId,
  };
}

function emptyAnalysis(issues: readonly GameBlueprintCompatibilityIssue[]): AnalysisResult {
  return {
    document: null,
    issues,
    width: 0,
    depth: 0,
    devices: [],
    polylines: [],
    darkPipePeerByEntityId: new Map(),
  };
}

function collectPreNormalizationIssues(raw: Record<string, unknown>): GameBlueprintCompatibilityIssue[] {
  const issues: GameBlueprintCompatibilityIssue[] = [];
  const baseId = typeof raw.baseId === "string" ? raw.baseId : undefined;

  if (Array.isArray(raw.slotLinks)) {
    for (const entry of raw.slotLinks) {
      if (!isRecord(entry) || !isRecord(entry.source) || !isRecord(entry.target)) continue;
      const sourceBaseId = typeof entry.source.baseId === "string" ? entry.source.baseId : undefined;
      const targetBaseId = typeof entry.target.baseId === "string" ? entry.target.baseId : undefined;
      const isCrossBase = (sourceBaseId !== undefined && sourceBaseId !== baseId)
        || (targetBaseId !== undefined && targetBaseId !== baseId);
      if (!isCrossBase) continue;
      const linkId = typeof entry.id === "string" ? entry.id : undefined;
      const entityId = typeof entry.source.entityId === "string" ? entry.source.entityId : undefined;
      issues.push({
        code: "CROSS_BASE_SLOT_LINK_UNSUPPORTED",
        severity: "warning",
        ...(entityId !== undefined ? { entityId } : {}),
        ...(linkId !== undefined ? { linkId } : {}),
        path: "slotLinks",
        message: "游戏蓝图不支持跨基地槽位/暗管链接，导出后该跨基地链接将被丢弃。",
      });
    }
  }

  // 检查是否包含会被 removeForbiddenProtocolCoreEntities 在迁移阶段自动清理的协议核心。
  // AI-REMOVED 2026-12-07:
  // Reason: 允许自由放置协议核心的是 draft_box，禁止协议核心（迁移时清理）的是 resolveProtocolCoreDefinitionIdForBase(baseId) === null 的基地（如 wuling_agricultural_land）。
  // Trigger: 独立代码审查发现 baseId === "draft_box" 判断写反。
  // Evidence: src/shared/protocol-core.ts 中 resolveProtocolCoreDefinitionIdForBase 规则。
  // Replacement: typeof baseId === "string" && resolveProtocolCoreDefinitionIdForBase(baseId) === null
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // if (isRecord(raw.entities) && baseId === "draft_box") {
  if (isRecord(raw.entities) && typeof baseId === "string" && resolveProtocolCoreDefinitionIdForBase(baseId) === null) {
    for (const [entityId, entityValue] of Object.entries(raw.entities)) {
      if (!isRecord(entityValue) || typeof entityValue.definitionId !== "string") continue;
      if (!isProtocolCoreDefinitionId(entityValue.definitionId)) continue;
      const pos = isRecord(entityValue.position)
        && typeof entityValue.position.x === "number"
        && typeof entityValue.position.y === "number"
        ? { x: entityValue.position.x, y: entityValue.position.y }
        : undefined;
      issues.push({
        code: "BUILTIN_ENTITY_UNSUPPORTED",
        severity: "warning",
        entityId,
        ...(pos !== undefined ? { position: pos } : {}),
        message: `基地内置设备 ${entityValue.definitionId} 不能写入游戏蓝图，导出时将省略该设备。`,
      });
    }
  }

  return issues;
}

function collectOrderedEntities(document: BlueprintDocument): WorldEntity[] {
  const result: WorldEntity[] = [];
  const seen = new Set<string>();
  for (const entityId of document.entityOrder) {
    const entity = document.entities[entityId];
    if (entity === undefined || seen.has(entityId)) continue;
    seen.add(entityId);
    result.push(entity);
  }
  for (const [entityId, entity] of Object.entries(document.entities)) {
    if (seen.has(entityId)) continue;
    seen.add(entityId);
    result.push(entity);
  }
  return result;
}

function checkEntityOmission(
  entity: WorldEntity,
  definition: EntityDefinition,
): GameBlueprintCompatibilityIssue | null {
  const position = { x: entity.position.x, y: entity.position.y };
  if (definition.uiGroup === "custom") {
    return {
      code: "CUSTOM_ENTITY_UNSUPPORTED",
      severity: "warning",
      entityId: entity.id,
      position,
      message: `自定义设备 ${definition.id} 不存在于官方游戏中，导出时将省略该设备（相关接口将变为开放端点）。`,
    };
  }
  if (definition.uiGroup === "cheat") {
    return {
      code: "CHEAT_ENTITY_UNSUPPORTED",
      severity: "warning",
      entityId: entity.id,
      position,
      message: `作弊设备 ${definition.id} 不存在于游戏中，导出时将省略该设备（相关接口将变为开放端点）。`,
    };
  }
  if (definition.id === "water_purifier_node_1") {
    return {
      code: "WATER_PURIFIER_NODE_UNSUPPORTED",
      severity: "warning",
      entityId: entity.id,
      position,
      message: "基地固定净水节点（water_purifier_node_1）及其输出配置无法写入游戏蓝图，导出时将省略该设备。",
    };
  }
  // AI-REMOVED 2026-12-07:
  // Reason: EntityDefinition 类型未定义 placeable 属性，不可摆放仅通过 tags.includes("不可摆放") 判定
  // Trigger: tsc 编译检查报错
  // Evidence: src/shared/game-blueprint-export.ts L714
  // Replacement: definition.tags.includes("不可摆放")
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // if (definition.tags.includes("不可摆放") || definition.placeable === false) {
  if (definition.tags.includes("不可摆放")) {
    return {
      code: "UNPLACEABLE_ENTITY_UNSUPPORTED",
      severity: "warning",
      entityId: entity.id,
      position,
      message: `不可摆放设备 ${definition.id} 无法写入游戏蓝图，导出时将省略该设备。`,
    };
  }
  if (
    BUILTIN_NON_EXPORTABLE_DEFINITION_IDS.has(definition.id)
    || definition.tags.includes("EnvironmentRange")
  ) {
    return {
      code: "BUILTIN_ENTITY_UNSUPPORTED",
      severity: "warning",
      entityId: entity.id,
      position,
      message: `内置或派生设备 ${definition.id} 无法写入游戏蓝图，导出时将省略该设备。`,
    };
  }
  return null;
}

function buildLogisticsKindLookup(registry: RegistryContract): ReadonlyMap<string, LogisticsKind> {
  const map = new Map<string, LogisticsKind>();
  for (const kind of [LOGISTICS_KIND.belt, LOGISTICS_KIND.pipe] as const) {
    for (const shape of PATH_SHAPES) {
      const defId = registry.queries.resolveLogisticsDefinitionId(kind, shape);
      map.set(defId, kind);
    }
  }
  return map;
}

function resolveGameTemplateId(definition: EntityDefinition): string {
  const craftGroupKey = resolveEntityCraftGroupKey(definition);
  const baseId = craftGroupKey ?? definition.id;
  return REVERSE_TEMPLATE_ALIASES.get(baseId) ?? baseId;
}

function resolveFormulaMode(definition: EntityDefinition): string | null {
  const variantName = resolveEntityVariantName(definition);
  if (variantName !== null) {
    const craftGroupKey = resolveEntityCraftGroupKey(definition);
    if (craftGroupKey === "filling_pd_mc_1" && variantName === "liquid") {
      return "gasliquid";
    }
    return variantName;
  }
  return SINGLE_FORM_FORMULA_MODES.get(definition.id) ?? null;
}

function isDarkPipeLinkCandidate(link: SlotLinkDefinition): boolean {
  if (link.id.startsWith(DARK_PIPE_LINK_ID_PREFIX)) return true;
  if (link.linkType !== "share-all") return false;
  const isOutletSource = link.source.storageSlotGroupId === DARK_PIPE_OUTLET_STORAGE_GROUP_ID
    || link.source.storageSlotGroupId === DARK_PIPE_OUTLET_BUFFER_STORAGE_GROUP_ID;
  const isInletTarget = link.target.storageSlotGroupId === DARK_PIPE_INLET_STORAGE_GROUP_ID;
  return isOutletSource && isInletTarget;
}

function isWarehouseLinkTarget(target: SlotLinkDefinition["target"]): boolean {
  return (target.entityId === "warehouse" || target.entityId.startsWith("warehouse:"))
    && target.storageSlotGroupId === "warehouse";
}

function analyzeSlotLinks(options: {
  readonly document: BlueprintDocument;
  readonly entityMap: ReadonlyMap<string, WorldEntity>;
  readonly exportableEntityMap: ReadonlyMap<string, { readonly entity: WorldEntity; readonly definition: EntityDefinition }>;
  readonly omittedEntityIds: ReadonlySet<string>;
  readonly registry: RegistryContract;
  readonly warehouseItemByEntityId: Map<string, string>;
  readonly darkPipePeerByEntityId: Map<string, string>;
  readonly addIssue: (issue: GameBlueprintCompatibilityIssue, dedupeByEntityAndCode?: boolean) => void;
}): void {
  const {
    document,
    entityMap,
    exportableEntityMap,
    omittedEntityIds,
    registry,
    warehouseItemByEntityId,
    darkPipePeerByEntityId,
    addIssue,
  } = options;

  for (const link of document.slotLinks) {
    if (isDarkPipeLinkCandidate(link)) {
      const sourceEntity = entityMap.get(link.source.entityId);
      const targetEntity = entityMap.get(link.target.entityId);
      if (sourceEntity === undefined || targetEntity === undefined) {
        addIssue({
          code: "DARK_PIPE_LINK_BROKEN",
          severity: "error",
          linkId: link.id,
          entityId: sourceEntity?.id ?? targetEntity?.id,
          path: "slotLinks",
          message: `暗管配对链接 ${link.id} 指向不存在的实体，无法导出有效的暗管配对。`,
        });
        continue;
      }

      const sourceRole = resolveDarkPipeRole(sourceEntity.definitionId);
      const targetRole = resolveDarkPipeRole(targetEntity.definitionId);
      // AI-REMOVED 2026-12-07:
      // Reason: 早期 schemaVersion=6 蓝图（如 public/blueprints/getting-started-tutorial.json）中的暗管出口链接仍使用历史槽位组 "unloader_buffer"，需兼容识别为合法暗管出口侧。
      // Trigger: Playwright 实测示例蓝图 getting-started-tutorial.json 因历史槽位组被误阻断。
      // Evidence: public/blueprints/getting-started-tutorial.json 中 2 条暗管直连槽位组为 "unloader_buffer"。
      // Replacement: 同时接受 DARK_PIPE_OUTLET_STORAGE_GROUP_ID 与历史 DARK_PIPE_OUTLET_BUFFER_STORAGE_GROUP_ID
      // Risk: Low；仍严格校验 sourceRole === "outlet" 与 targetRole === "inlet" 及 slotId。
      // Human Review: Required
      //
      // Original code:
      // if (
      //   sourceRole !== "outlet"
      //   || targetRole !== "inlet"
      //   || link.source.storageSlotGroupId !== DARK_PIPE_OUTLET_STORAGE_GROUP_ID
      //   || link.target.storageSlotGroupId !== DARK_PIPE_INLET_STORAGE_GROUP_ID
      //   || link.source.slotId !== DARK_PIPE_SLOT_ID
      //   || link.target.slotId !== DARK_PIPE_SLOT_ID
      // ) {
      const validOutletStorageGroup = link.source.storageSlotGroupId === DARK_PIPE_OUTLET_STORAGE_GROUP_ID
        || link.source.storageSlotGroupId === DARK_PIPE_OUTLET_BUFFER_STORAGE_GROUP_ID;
      if (
        sourceRole !== "outlet"
        || targetRole !== "inlet"
        || !validOutletStorageGroup
        || link.target.storageSlotGroupId !== DARK_PIPE_INLET_STORAGE_GROUP_ID
        || link.source.slotId !== DARK_PIPE_SLOT_ID
        || link.target.slotId !== DARK_PIPE_SLOT_ID
      ) {
        addIssue({
          code: "DARK_PIPE_LINK_INVALID_ROLE",
          severity: "error",
          linkId: link.id,
          entityId: sourceEntity.id,
          position: { x: sourceEntity.position.x, y: sourceEntity.position.y },
          path: "slotLinks",
          message: `暗管配对链接 ${link.id} 的端点角色或槽位无效，必须从暗管出口连接到暗管入口。`,
        });
        continue;
      }

      const existingSourcePeer = darkPipePeerByEntityId.get(sourceEntity.id);
      const existingTargetPeer = darkPipePeerByEntityId.get(targetEntity.id);
      if (
        (existingSourcePeer !== undefined && existingSourcePeer !== targetEntity.id)
        || (existingTargetPeer !== undefined && existingTargetPeer !== sourceEntity.id)
      ) {
        addIssue({
          code: "DARK_PIPE_LINK_CONFLICT",
          severity: "error",
          linkId: link.id,
          entityId: sourceEntity.id,
          position: { x: sourceEntity.position.x, y: sourceEntity.position.y },
          path: "slotLinks",
          message: `暗管端点存在一对多配对冲突（链接 ${link.id}），游戏蓝图仅支持一对一暗管配对。`,
        });
        continue;
      }

      darkPipePeerByEntityId.set(sourceEntity.id, targetEntity.id);
      darkPipePeerByEntityId.set(targetEntity.id, sourceEntity.id);
      continue;
    }

    if (isWarehouseLinkTarget(link.target)) {
      if (omittedEntityIds.has(link.source.entityId)) {
        addIssue({
          code: "SLOT_LINK_OMITTED_WITH_ENTITY",
          severity: "warning",
          linkId: link.id,
          entityId: link.source.entityId,
          path: "slotLinks",
          message: `实体 ${link.source.entityId} 已被省略，其关联的仓库链接（${link.target.slotId}）不会导出。`,
        });
        continue;
      }

      const sourceEntry = exportableEntityMap.get(link.source.entityId);
      if (sourceEntry === undefined) {
        addIssue({
          code: "DANGLING_SLOT_LINK",
          severity: "warning",
          linkId: link.id,
          path: "slotLinks",
          message: `仓库链接 ${link.id} 指向不存在的实体 ${link.source.entityId}，导出时将忽略。`,
        });
        continue;
      }

      const { entity, definition } = sourceEntry;
      const singleSlotWarehouseGroup = resolveSingleSlotWarehouseGroup(definition);
      if (
        singleSlotWarehouseGroup !== null
        && link.source.storageSlotGroupId === singleSlotWarehouseGroup.group.id
        && link.source.slotId === singleSlotWarehouseGroup.slot.id
      ) {
        const itemId = link.target.slotId;
        const itemDomain = registry.queries.resolveItemDomain(itemId);
        if (itemDomain !== null && hasDomain(singleSlotWarehouseGroup.group.kind, itemDomain)) {
          warehouseItemByEntityId.set(entity.id, itemId);
          continue;
        }
      }

      addIssue({
        code: "SLOT_LINK_UNSUPPORTED",
        severity: "warning",
        linkId: link.id,
        entityId: entity.id,
        position: { x: entity.position.x, y: entity.position.y },
        path: "slotLinks",
        message: `设备 ${definition.id} 的仓库选料链接无法写入游戏蓝图，导出后将丢失该链接。`,
      });
      continue;
    }

    const sourceEntity = entityMap.get(link.source.entityId);
    addIssue({
      code: "SLOT_LINK_UNSUPPORTED",
      severity: "warning",
      linkId: link.id,
      ...(sourceEntity !== undefined
        ? { entityId: sourceEntity.id, position: { x: sourceEntity.position.x, y: sourceEntity.position.y } }
        : {}),
      path: "slotLinks",
      message: `槽位链接 ${link.id} 不是受支持的游戏蓝图链接类型，导出后将丢失。`,
    });
  }
}

function resolveSingleSlotWarehouseGroup(definition: EntityDefinition) {
  const groupIds = new Set(
    definition.inspectors.flatMap((inspector) =>
      inspector.type === "warehouse-item-link" ? inspector.slotGroupIds : [],
    ),
  );
  const groups = definition.storageSlotGroups.filter((group) => groupIds.has(group.id));
  if (groups.length !== 1) return null;
  const group = groups[0]!;
  if (group.slots.length !== 1) return null;
  // 仅当设备不是暗管（udpipe_unloader_1/2 的仓库直出无法用 selector 表达）
  if (resolveDarkPipeRole(definition.id) !== null) return null;
  return { group, slot: group.slots[0]! };
}

function checkLogisticsEntityConfig(
  entity: WorldEntity,
  definition: EntityDefinition,
  addIssue: (issue: GameBlueprintCompatibilityIssue, dedupeByEntityAndCode?: boolean) => void,
): void {
  const position = { x: entity.position.x, y: entity.position.y };
  for (const [key, value] of Object.entries(entity.config)) {
    if (value === undefined) continue;
    const portMatch = PORT_CONFIG_PATTERN.exec(key);
    if (portMatch !== null) {
      const prop = portMatch[3]!;
      if (prop === "priorityGroup") {
        addIssue({
          code: "CUSTOM_PORT_PRIORITY_UNSUPPORTED",
          severity: "warning",
          entityId: entity.id,
          path: key,
          position,
          message: "游戏蓝图不支持自定义端口优先级，导出后将恢复默认优先级。",
        }, true);
        continue;
      }
      if (prop === "acceptRule") {
        addIssue({
          code: "CUSTOM_PORT_ACCEPT_RULE_UNSUPPORTED",
          severity: "warning",
          entityId: entity.id,
          path: key,
          position,
          message: "游戏蓝图不支持该设备的自定义端口过滤规则，导出后将丢失。",
        }, true);
        continue;
      }
    }

    const slotMatch = SLOT_CONFIG_PATTERN.exec(key);
    if (slotMatch !== null) {
      checkSlotConfigEntry(entity, definition, Number(slotMatch[1]), Number(slotMatch[2]), slotMatch[3]!, key, value, addIssue);
      continue;
    }

    addIssue({
      code: "UNVERIFIED_ENTITY_CONFIG",
      severity: "warning",
      entityId: entity.id,
      path: key,
      position,
      message: `配置项 ${key} 尚未在官方蓝图导出器中验证，导出时将被忽略。`,
    });
  }
}

function analyzeDeviceConfig(options: {
  readonly entity: WorldEntity;
  readonly definition: EntityDefinition;
  readonly registry: RegistryContract;
  readonly unloaderItemId: string | null;
  readonly addIssue: (issue: GameBlueprintCompatibilityIssue, dedupeByEntityAndCode?: boolean) => void;
}): {
  readonly productIcon: string | null;
  readonly reactorOutputs: ReadonlyMap<number, string>;
  readonly reactorAutoClear: boolean;
  readonly admissionExport: AdmissionExportData | null;
  readonly formationIds: readonly string[] | null;
} {
  const { entity, definition, registry, unloaderItemId, addIssue } = options;
  const position = { x: entity.position.x, y: entity.position.y };
  const handledKeys = new Set<string>();
  const reactor = isReactorDefinition(definition.id);
  const reactorOutputs = new Map<number, string>();
  let reactorAutoClear = false;
  let productIcon: string | null = unloaderItemId;
  let admissionExport: AdmissionExportData | null = null;
  let formationIds: string[] | null = null;

  // 1. 协议储存箱：检查「无线提交到仓库」开关。
  if (definition.id === "storager_1") {
    handledKeys.add("channelRecipes");
    const channelRecipes = isRecord(entity.config.channelRecipes) ? entity.config.channelRecipes : null;
    const submitRecipe = channelRecipes?.[STORAGER_WIRELESS_SUBMIT_CHANNEL_ID];
    if (submitRecipe !== STORAGER_WIRELESS_SUBMIT_RECIPE_ID) {
      addIssue({
        code: "STORAGER_WIRELESS_SUBMIT_DISABLED",
        severity: "warning",
        entityId: entity.id,
        path: `channelRecipes.${STORAGER_WIRELESS_SUBMIT_CHANNEL_ID}`,
        position,
        message: "无法导出已关闭的无线提交。用规划器重新导入后，此箱会恢复无线提交。",
      });
    }
    if (channelRecipes !== null) {
      for (const channelId of Object.keys(channelRecipes)) {
        if (channelId !== STORAGER_WIRELESS_SUBMIT_CHANNEL_ID) {
          addIssue({
            code: "UNVERIFIED_ENTITY_CONFIG",
            severity: "warning",
            entityId: entity.id,
            path: `channelRecipes.${channelId}`,
            position,
            message: `配置项 channelRecipes.${channelId} 尚未在官方蓝图导出器中验证，导出时将被忽略。`,
          });
        }
      }
    }
  }

  // 2. 反应池（mix_pool_1 / mix_pool_2）：自动模式、堵料自动清理、输出选料。
  if (reactor) {
    handledKeys.add("recipeChannelAutomaticModeEnabled");
    if (entity.config.recipeChannelAutomaticModeEnabled === false) {
      addIssue({
        code: "REACTOR_MANUAL_RECIPE_UNSUPPORTED",
        severity: "warning",
        entityId: entity.id,
        path: "recipeChannelAutomaticModeEnabled",
        position,
        message: "游戏蓝图不支持反应池手动配方模式，导出后将恢复自动匹配模式。",
      }, true);
    }

    if (entity.config.channelRecipes !== undefined) {
      handledKeys.add("channelRecipes");
      if (isRecord(entity.config.channelRecipes) && Object.keys(entity.config.channelRecipes).length > 0) {
        addIssue({
          code: "REACTOR_MANUAL_RECIPE_UNSUPPORTED",
          severity: "warning",
          entityId: entity.id,
          path: "channelRecipes",
          position,
          message: "游戏蓝图不支持反应池手动指定配方，导出后将恢复自动匹配模式。",
        }, true);
      }
    }

    const clearanceKey = definition.blockageAutoClearance?.enabledConfigKey;
    if (clearanceKey !== undefined && entity.config[clearanceKey] !== undefined) {
      handledKeys.add(clearanceKey);
      if (typeof entity.config[clearanceKey] === "boolean") {
        reactorAutoClear = entity.config[clearanceKey] as boolean;
      } else {
        addIssue({
          code: "UNVERIFIED_ENTITY_CONFIG",
          severity: "warning",
          entityId: entity.id,
          path: clearanceKey,
          position,
          message: `配置项 ${clearanceKey} 的值类型无法识别，导出时将被忽略。`,
        });
      }
    }

    for (const { comPos, groupId } of REACTOR_SELECTOR_POSITIONS) {
      const groupIndex = definition.portGroups.findIndex(
        (group) => group.id === groupId && group.direction === "output",
      );
      if (groupIndex < 0) continue;
      const group = definition.portGroups[groupIndex]!;
      const portRules: (string | null | "invalid")[] = [];
      for (let portIndex = 0; portIndex < group.ports.length; portIndex += 1) {
        const key = `portGroups[${groupIndex}].ports[${portIndex}].acceptRule`;
        if (!Object.hasOwn(entity.config, key) || entity.config[key] === undefined) {
          portRules.push(null);
          continue;
        }
        handledKeys.add(key);
        const parsedItemId = readSingleItemAcceptRule(entity.config[key], group.kind, registry);
        portRules.push(parsedItemId ?? "invalid");
      }

      const hasInvalid = portRules.some((value) => value === "invalid");
      const nonNullItems = new Set(portRules.filter((value): value is string => typeof value === "string"));
      const allSameItem = nonNullItems.size === 1 && portRules.every((value) => value === [...nonNullItems][0]);
      const allEmpty = portRules.every((value) => value === null);

      if (allSameItem) {
        reactorOutputs.set(comPos, [...nonNullItems][0]!);
      } else if (hasInvalid || !allEmpty) {
        addIssue({
          code: "REACTOR_OUTPUT_RULE_UNSUPPORTED",
          severity: "warning",
          entityId: entity.id,
          path: `portGroups[${groupIndex}]`,
          position,
          message: `反应池输出组 ${groupId} 包含无法用单一选料表达的端口过滤配置，导出后该组选料将留空。`,
        });
      }
    }
  }

  // 3. 准入口（log_admission / pipe_admission）。
  const admissionTarget = resolveAdmissionPortTarget(definition);
  if (admissionTarget !== null) {
    const admissionRuleKey = `${admissionTarget.path}.admissionRule`;
    const acceptRuleKey = `${admissionTarget.path}.acceptRule`;
    const hasAdmissionRule = Object.hasOwn(entity.config, admissionRuleKey) && entity.config[admissionRuleKey] !== undefined;
    const hasAcceptRule = Object.hasOwn(entity.config, acceptRuleKey) && entity.config[acceptRuleKey] !== undefined;

    if (hasAdmissionRule || hasAcceptRule) {
      if (hasAdmissionRule) handledKeys.add(admissionRuleKey);
      if (hasAcceptRule) handledKeys.add(acceptRuleKey);

      const parsedAdmission = hasAdmissionRule ? readAdmissionRule(entity.config[admissionRuleKey]) : null;
      const acceptItemId = hasAcceptRule
        ? readSingleItemAcceptRule(entity.config[acceptRuleKey], admissionTarget.domain, registry)
        : null;

      if (hasAcceptRule && acceptItemId === null) {
        addIssue({
          code: "CUSTOM_PORT_ACCEPT_RULE_UNSUPPORTED",
          severity: "warning",
          entityId: entity.id,
          path: acceptRuleKey,
          position,
          message: "准入口的自定义端口过滤规则无法用单一选中物品表达，导出后将忽略额外过滤条件。",
        }, true);
      }

      const selectedItemId = parsedAdmission?.itemId ?? acceptItemId ?? null;
      const limit = parsedAdmission?.limit ?? null;
      const perMinuteLimit = parsedAdmission?.perMinuteLimit ?? null;
      const kind = definition.id === "pipe_admission" ? "pipe" : "belt";

      if (kind === "pipe" && perMinuteLimit !== null && perMinuteLimit > PIPE_ADMISSION_RATE_MAX_PER_MINUTE) {
        addIssue({
          code: "PIPE_ADMISSION_RATE_EXCEEDS_GAME_LIMIT",
          severity: "warning",
          entityId: entity.id,
          path: admissionRuleKey,
          position,
          message: `管道准入口限速 ${perMinuteLimit}/分钟 超过游戏上限 ${PIPE_ADMISSION_RATE_MAX_PER_MINUTE}/分钟，游戏内超过该值的配置不会生效。`,
        });
      }

      if (kind === "pipe" && limit !== null) {
        addIssue({
          code: "PIPE_ADMISSION_TOTAL_LIMIT_UNSUPPORTED",
          severity: "warning",
          entityId: entity.id,
          path: admissionRuleKey,
          position,
          message: "游戏蓝图的管道准入口不支持总准入数量限制，导出后该数量上限将丢失。",
        });
      }

      if (selectedItemId !== null || limit !== null || perMinuteLimit !== null) {
        admissionExport = {
          kind,
          selectedItemId,
          limit: kind === "belt" ? limit : null,
          perMinuteLimit,
        };
        if (selectedItemId !== null) {
          productIcon = selectedItemId;
        }
      }
    }
  }

  // 4. 阵型投影设备（magic_spawner_1 / magic_spawner_2）。
  const projectionChannels = definition.recipeChannels.filter(
    (channel) => channel.projectionRangeIds !== undefined,
  );
  if (projectionChannels.length > 0 && entity.config.channelRecipes !== undefined) {
    handledKeys.add("channelRecipes");
    if (isRecord(entity.config.channelRecipes)) {
      const selectedIds: string[] = [];
      let hasAnyFormation = false;
      for (const channel of projectionChannels) {
        const recipeId = entity.config.channelRecipes[channel.id];
        if (typeof recipeId !== "string" || recipeId.trim() === "") {
          selectedIds.push("");
          continue;
        }
        const recipe = registry.queries.findRecipeDefinition(recipeId);
        const side = recipe?.periodicRangeConversion?.side;
        if (side === 0) {
          selectedIds.push("magic_ming");
          hasAnyFormation = true;
        } else if (side === 1) {
          selectedIds.push("magic_hui");
          hasAnyFormation = true;
        } else {
          selectedIds.push("");
          addIssue({
            code: "RECIPE_UNSUPPORTED_IN_GAME_BLUEPRINT",
            severity: "warning",
            entityId: entity.id,
            path: `channelRecipes.${channel.id}`,
            position,
            message: `阵型通道 ${channel.id} 的配方 ${recipeId} 无法映射到官方阵型 ID，导出后该通道将留空。`,
          });
        }
      }
      if (hasAnyFormation) {
        formationIds = selectedIds;
      }

      const projectionChannelIds = new Set(projectionChannels.map((c) => c.id));
      for (const channelId of Object.keys(entity.config.channelRecipes)) {
        if (!projectionChannelIds.has(channelId)) {
          addIssue({
            code: "RECIPE_UNSUPPORTED_IN_GAME_BLUEPRINT",
            severity: "warning",
            entityId: entity.id,
            path: `channelRecipes.${channelId}`,
            position,
            message: `通道 ${channelId} 的手动配方设置无法写入游戏蓝图，导出后将丢失。`,
          });
        }
      }
    }
  }

  // 5. 普通生产设备的 channelRecipes -> product_icon。
  if (
    !handledKeys.has("channelRecipes")
    && entity.config.channelRecipes !== undefined
  ) {
    handledKeys.add("channelRecipes");
    if (isRecord(entity.config.channelRecipes)) {
      const normalChannels = definition.recipeChannels.filter(
        (channel) => channel.type !== "consumption-channel" && channel.projectionRangeIds === undefined,
      );
      const hasFormulaMan = resolveFormulaMode(definition) !== null;
      for (const [channelId, recipeId] of Object.entries(entity.config.channelRecipes)) {
        if (typeof recipeId !== "string" || recipeId.trim() === "") continue;
        if (hasFormulaMan && normalChannels.length === 1 && normalChannels[0]!.id === channelId) {
          const uniqueProduct = resolveUniqueProductIconForRecipe(definition.id, recipeId, registry);
          if (uniqueProduct !== null) {
            productIcon = uniqueProduct;
            continue;
          }
        }
        addIssue({
          code: "RECIPE_UNSUPPORTED_IN_GAME_BLUEPRINT",
          severity: "warning",
          entityId: entity.id,
          path: `channelRecipes.${channelId}`,
          position,
          message: `设备 ${definition.id} 的手动配方（${recipeId}）无法在游戏蓝图中唯一表达，重新导入后可能恢复自动或空配方。`,
        });
      }
    }
  }

  // 6. 检查剩余所有配置键：已知不支持项 vs 未验证配置键。
  for (const [key, value] of Object.entries(entity.config)) {
    if (handledKeys.has(key) || value === undefined) continue;

    if (
      key === CUSTOM_PORT_PRIORITY_GROUPS_CONFIG_KEY
      || key === PORT_PRIORITY_GROUP_OVERRIDES_CONFIG_KEY
    ) {
      if (isCustomPortPriorityGroupsEnabled(entity.config)) {
        addIssue({
          code: "CUSTOM_PORT_PRIORITY_UNSUPPORTED",
          severity: "warning",
          entityId: entity.id,
          path: CUSTOM_PORT_PRIORITY_GROUPS_CONFIG_KEY,
          position,
          message: "游戏蓝图不支持自定义端口优先级，导出后将恢复默认优先级。",
        }, true);
      }
      continue;
    }

    if (WATER_PURIFIER_CONFIG_KEYS.has(key)) {
      addIssue({
        code: "WATER_PURIFIER_CONFIG_UNSUPPORTED",
        severity: "warning",
        entityId: entity.id,
        path: key,
        position,
        message: "游戏蓝图不支持净水节点输出配置，导出后该设置将丢失。",
      }, true);
      continue;
    }

    const portMatch = PORT_CONFIG_PATTERN.exec(key);
    if (portMatch !== null) {
      const groupIndex = Number(portMatch[1]);
      const portIndex = Number(portMatch[2]);
      const prop = portMatch[3]!;
      const group = definition.portGroups[groupIndex];
      const port = group?.ports[portIndex];

      if (prop === "priorityGroup") {
        const defaultPriority = port?.priorityGroup ?? 0;
        if (value !== defaultPriority) {
          addIssue({
            code: "CUSTOM_PORT_PRIORITY_UNSUPPORTED",
            severity: "warning",
            entityId: entity.id,
            path: key,
            position,
            message: "游戏蓝图不支持自定义端口优先级，导出后将恢复默认优先级。",
          }, true);
        }
        continue;
      }

      if (prop === "acceptRule") {
        addIssue({
          code: "CUSTOM_PORT_ACCEPT_RULE_UNSUPPORTED",
          severity: "warning",
          entityId: entity.id,
          path: key,
          position,
          message: "游戏蓝图不支持该端口的自定义物品过滤规则，导出后将恢复默认。",
        }, true);
        continue;
      }

      if (prop === "admissionRule") {
        addIssue({
          code: "CUSTOM_PORT_ADMISSION_RULE_UNSUPPORTED",
          severity: "warning",
          entityId: entity.id,
          path: key,
          position,
          message: "游戏蓝图不支持该设备的端口准入规则配置，导出后将丢失。",
        }, true);
        continue;
      }
    }

    const slotMatch = SLOT_CONFIG_PATTERN.exec(key);
    if (slotMatch !== null) {
      checkSlotConfigEntry(
        entity,
        definition,
        Number(slotMatch[1]),
        Number(slotMatch[2]),
        slotMatch[3]!,
        key,
        value,
        addIssue,
      );
      continue;
    }

    const channelMatch = RECIPE_CHANNEL_CONFIG_PATTERN.exec(key);
    if (channelMatch !== null && channelMatch[2] === "manualRecipeOnly") {
      if (value === true) {
        addIssue({
          code: "MANUAL_RECIPE_ONLY_UNSUPPORTED",
          severity: "warning",
          entityId: entity.id,
          path: key,
          position,
          message: "游戏蓝图不支持通道仅手动配方开关，导出后将丢失。",
        }, true);
      }
      continue;
    }

    addIssue({
      code: "UNVERIFIED_ENTITY_CONFIG",
      severity: "warning",
      entityId: entity.id,
      path: key,
      position,
      message: `配置项 ${key} 尚未在官方蓝图导出器中验证，导出时将被忽略。`,
    });
  }

  return {
    productIcon,
    reactorOutputs,
    reactorAutoClear,
    admissionExport,
    formationIds,
  };
}

function checkSlotConfigEntry(
  entity: WorldEntity,
  definition: EntityDefinition,
  groupIndex: number,
  slotIndex: number,
  prop: string,
  path: string,
  value: unknown,
  addIssue: (issue: GameBlueprintCompatibilityIssue, dedupeByEntityAndCode?: boolean) => void,
): void {
  const position = { x: entity.position.x, y: entity.position.y };
  const slot = definition.storageSlotGroups[groupIndex]?.slots[slotIndex];

  if (prop === "ignoreStock") {
    const defaultIgnoreStock = slot?.ignoreStock ?? false;
    if (typeof value === "boolean" && value !== defaultIgnoreStock) {
      addIssue({
        code: "SLOT_IGNORE_STOCK_UNSUPPORTED",
        severity: "warning",
        entityId: entity.id,
        path,
        position,
        message: "游戏蓝图不支持槽位无限库存设置（ignoreStock），导出后将恢复默认有限库存。",
      }, true);
    }
    return;
  }

  if (prop === "initialItemType") {
    if (typeof value === "string" && value.trim().length > 0) {
      addIssue({
        code: "SLOT_INITIAL_STOCK_UNSUPPORTED",
        severity: "warning",
        entityId: entity.id,
        path,
        position,
        message: "游戏蓝图不支持保存槽位预置初始库存，导出后槽位将为空。",
      }, true);
    }
    return;
  }

  if (prop === "initialCount") {
    if (typeof value === "number" && value > 0) {
      addIssue({
        code: "SLOT_INITIAL_STOCK_UNSUPPORTED",
        severity: "warning",
        entityId: entity.id,
        path,
        position,
        message: "游戏蓝图不支持保存槽位预置初始库存，导出后槽位将为空。",
      }, true);
    }
    return;
  }

  if (prop === "lock" || prop === "submitMode") {
    addIssue({
      code: "SLOT_CONFIG_UNSUPPORTED",
      severity: "warning",
      entityId: entity.id,
      path,
      position,
      message: `游戏蓝图不支持槽位配置 ${prop}，导出后将恢复默认行为。`,
    }, true);
    return;
  }

  addIssue({
    code: "UNVERIFIED_ENTITY_CONFIG",
    severity: "warning",
    entityId: entity.id,
    path,
    position,
    message: `配置项 ${path} 尚未在官方蓝图导出器中验证，导出时将被忽略。`,
  });
}

function resolveAdmissionPortTarget(definition: EntityDefinition) {
  if (definition.id !== "log_admission" && definition.id !== "pipe_admission") return null;
  const targets = definition.portGroups.flatMap((group, groupIndex) =>
    group.ports.flatMap((port, portIndex) =>
      group.direction === "input" && port.admissionRule !== undefined
        ? [{ path: `portGroups[${groupIndex}].ports[${portIndex}]`, domain: group.kind }]
        : [],
    ),
  );
  return targets.length === 1 ? targets[0]! : null;
}

function readSingleItemAcceptRule(
  value: unknown,
  acceptedDomain: EntityDefinition["portGroups"][number]["kind"],
  registry: RegistryContract,
): string | null {
  if (!isRecord(value)) return null;
  const base = value.base;
  if (!isRecord(base) || base.kind !== "item" || typeof base.itemId !== "string") return null;
  if (Array.isArray(value.exclude) && value.exclude.length > 0) return null;
  const domain = registry.queries.resolveItemDomain(base.itemId);
  if (domain === null || !hasDomain(acceptedDomain, domain)) return null;
  return base.itemId;
}

function resolveUniqueProductIconForRecipe(
  definitionId: string,
  recipeId: string,
  registry: RegistryContract,
): string | null {
  const recipe = registry.queries.findRecipeDefinition(recipeId);
  if (recipe === null) return null;
  const primaryOutputs = recipe.primaryOutputs ?? recipe.outputs.map((output) => output.itemId);
  const machineRecipes = registry.queries.findRecipeDefinitionsByMachine(definitionId);
  for (const productId of primaryOutputs) {
    const matches = machineRecipes.filter((candidate) =>
      (candidate.primaryOutputs ?? candidate.outputs.map((output) => output.itemId)).includes(productId),
    );
    if (matches.length === 1 && matches[0]!.id === recipeId) {
      return productId;
    }
  }
  return null;
}

function extractLogisticsCell(
  entity: WorldEntity,
  definition: EntityDefinition,
  kind: LogisticsKind,
  localX: number,
  localY: number,
): LogisticsCellInfo | null {
  const inputPort = definition.portGroups.find((group) => group.direction === "input")?.ports[0];
  const outputPort = definition.portGroups.find((group) => group.direction === "output")?.ports[0];
  if (inputPort === undefined || outputPort === undefined) return null;
  const inputEdge = rotateGridEdge(inputPort.edge, entity.rotation);
  const outputEdge = rotateGridEdge(outputPort.edge, entity.rotation);
  if (inputEdge === outputEdge) return null;
  return { entity, kind, localX, localY, inputEdge, outputEdge };
}

function reconstructLogisticsPolylines(
  cells: readonly LogisticsCellInfo[],
  kind: LogisticsKind,
  addIssue: (issue: GameBlueprintCompatibilityIssue, dedupeByEntityAndCode?: boolean) => void,
): LogisticsPolylinePlan[] {
  if (cells.length === 0) return [];

  const templateId = kind === LOGISTICS_KIND.belt ? "grid_belt_01" : "log_pipe_01";
  const cellByCoord = new Map<string, LogisticsCellInfo>();
  const sortedCells = [...cells].sort((left, right) =>
    left.localX - right.localX
    || left.localY - right.localY
    || left.entity.id.localeCompare(right.entity.id),
  );

  let hasOverlapError = false;
  for (const cell of sortedCells) {
    const coordKey = `${cell.localX},${cell.localY}`;
    if (cellByCoord.has(coordKey)) {
      hasOverlapError = true;
      addIssue({
        code: "LOGISTICS_TOPOLOGY_UNEXPORTABLE",
        severity: "error",
        entityId: cell.entity.id,
        position: { x: cell.entity.position.x, y: cell.entity.position.y },
        message: `同层物流格在 (${cell.entity.position.x}, ${cell.entity.position.y}) 发生重叠，无法重建有效折线。`,
      });
      continue;
    }
    cellByCoord.set(coordKey, cell);
  }
  if (hasOverlapError) return [];

  const nextByCoord = new Map<string, LogisticsCellInfo>();
  const prevByCoord = new Map<string, LogisticsCellInfo>();

  for (const cell of sortedCells) {
    const delta = resolveGridEdgeDelta(cell.outputEdge);
    const nextCoordKey = `${cell.localX + delta.x},${cell.localY + delta.y}`;
    const neighbor = cellByCoord.get(nextCoordKey);
    if (neighbor === undefined) continue;
    if (neighbor.inputEdge !== OPPOSITE_EDGE[cell.outputEdge]) continue;

    const currentCoordKey = `${cell.localX},${cell.localY}`;
    nextByCoord.set(currentCoordKey, neighbor);
    prevByCoord.set(nextCoordKey, cell);
  }

  const visited = new Set<string>();
  const polylines: LogisticsPolylinePlan[] = [];

  // 1. 提取所有开链（无前驱的起点）。
  for (const cell of sortedCells) {
    const startKey = `${cell.localX},${cell.localY}`;
    if (visited.has(startKey) || prevByCoord.has(startKey)) continue;
    const chain: LogisticsCellInfo[] = [];
    let current: LogisticsCellInfo | undefined = cell;
    while (current !== undefined) {
      const currentKey = `${current.localX},${current.localY}`;
      if (visited.has(currentKey)) break;
      visited.add(currentKey);
      chain.push(current);
      current = nextByCoord.get(currentKey);
    }
    polylines.push(compressChainToPolyline(chain, kind, templateId));
  }

  // 2. 提取所有纯闭环：在确定性最小坐标格处安全拆成两段，确保每格只写一次且方向连续。
  for (const cell of sortedCells) {
    const startKey = `${cell.localX},${cell.localY}`;
    if (visited.has(startKey)) continue;

    const cycle: LogisticsCellInfo[] = [];
    let current: LogisticsCellInfo | undefined = cell;
    while (current !== undefined) {
      const currentKey = `${current.localX},${current.localY}`;
      if (visited.has(currentKey)) break;
      visited.add(currentKey);
      cycle.push(current);
      current = nextByCoord.get(currentKey);
    }

    if (cycle.length < 2) {
      addIssue({
        code: "LOGISTICS_TOPOLOGY_UNEXPORTABLE",
        severity: "error",
        entityId: cell.entity.id,
        position: { x: cell.entity.position.x, y: cell.entity.position.y },
        message: "检测到无法保真拆段的异常物流闭环。",
      });
      continue;
    }

    const splitIndex = Math.floor(cycle.length / 2);
    polylines.push(compressChainToPolyline(cycle.slice(0, splitIndex), kind, templateId));
    polylines.push(compressChainToPolyline(cycle.slice(splitIndex), kind, templateId));
  }

  polylines.sort((left, right) => {
    const leftStart = left.points[0]!;
    const rightStart = right.points[0]!;
    const leftEnd = left.points[left.points.length - 1]!;
    const rightEnd = right.points[right.points.length - 1]!;
    return leftStart.x - rightStart.x
      || leftStart.y - rightStart.y
      || leftEnd.x - rightEnd.x
      || leftEnd.y - rightEnd.y;
  });

  return polylines;
}

function compressChainToPolyline(
  chain: readonly LogisticsCellInfo[],
  kind: LogisticsKind,
  templateId: "grid_belt_01" | "log_pipe_01",
): LogisticsPolylinePlan {
  const first = chain[0]!;
  const last = chain[chain.length - 1]!;
  const points: GridPoint[] = [{ x: first.localX, y: first.localY }];

  for (let i = 1; i < chain.length - 1; i += 1) {
    const prev = chain[i - 1]!;
    const curr = chain[i]!;
    const next = chain[i + 1]!;
    const dx1 = curr.localX - prev.localX;
    const dy1 = curr.localY - prev.localY;
    const dx2 = next.localX - curr.localX;
    const dy2 = next.localY - curr.localY;
    if (dx1 !== dx2 || dy1 !== dy2) {
      points.push({ x: curr.localX, y: curr.localY });
    }
  }

  if (chain.length > 1) {
    points.push({ x: last.localX, y: last.localY });
  }

  return {
    kind,
    templateId,
    entryEdge: first.inputEdge,
    exitEdge: last.outputEdge,
    points,
  };
}

function buildDeviceNode(
  device: ExportableDevicePlan,
  nodeId: number,
  depth: number,
  darkPipePeerByEntityId: ReadonlyMap<string, string>,
  nodeIdByEntityId: ReadonlyMap<string, number>,
): GameBlueprintExportNode {
  const { entity, definition, templateId, localX, localY, rotatedWidth, rotatedHeight } = device;
  const yaw = entity.rotation;
  const baseWidth = definition.footprint.width;
  const baseHeight = definition.footprint.height;
  const icX = localX + rotatedWidth / 2;
  const icZ = depth - (localY + rotatedHeight / 2);

  let posX: number;
  let posZ: number;
  switch (yaw) {
    case 0:
      posX = icX - baseWidth / 2;
      posZ = icZ - baseHeight / 2;
      break;
    case 90:
      posX = icX - baseHeight / 2;
      posZ = icZ + baseWidth / 2 - 1;
      break;
    case 180:
      posX = icX + baseWidth / 2 - 1;
      posZ = icZ + baseHeight / 2 - 1;
      break;
    case 270:
      posX = icX + baseHeight / 2 - 1;
      posZ = icZ - baseWidth / 2;
      break;
  }

  const withPipeElevation = templateId === "log_pipe_conditioner";
  const transform: GameBlueprintDeviceTransform = {
    position: withPipeElevation
      ? { x: normalizeZero(posX), y: PIPE_ELEVATION_Y, z: normalizeZero(posZ) }
      : { x: normalizeZero(posX), z: normalizeZero(posZ) },
    direction: toGameYaw(yaw),
    interactive_param: {
      position: withPipeElevation
        ? { x: normalizeZero(icX), y: PIPE_ELEVATION_Y, z: normalizeZero(icZ) }
        : { x: normalizeZero(icX), z: normalizeZero(icZ) },
      rotation: toGameYaw(yaw),
    },
  };

  const coms = buildDeviceComponents(device, darkPipePeerByEntityId, nodeIdByEntityId);
  return {
    template_id: templateId,
    node_id: nodeId,
    transform,
    ...(coms.length > 0 ? { coms } : {}),
    ...(device.productIcon !== null ? { product_icon: device.productIcon } : {}),
  };
}

function buildDeviceComponents(
  device: ExportableDevicePlan,
  darkPipePeerByEntityId: ReadonlyMap<string, string>,
  nodeIdByEntityId: ReadonlyMap<string, number>,
): GameBlueprintComponent[] {
  const coms: GameBlueprintComponent[] = [];
  const { entity, definition } = device;

  if (isReactorDefinition(definition.id)) {
    coms.push({
      com_type: 35,
      com_pos: 37,
      fluid_reaction: device.reactorAutoClear
        ? { auto_clear_cache_when_all_block: true }
        : {},
    });
    coms.push({
      com_type: 9,
      com_pos: 18,
      formula_man: { cur_mode: device.formulaMode ?? "liquid" },
    });
    const selectorPositions = definition.id === "mix_pool_2"
      ? [66, 65, 64, 63, 62, 61]
      : [64, 63, 62, 61];
    for (const comPos of selectorPositions) {
      const selectedItemId = device.reactorOutputs.get(comPos);
      coms.push({
        com_type: 6,
        com_pos: comPos,
        selector: selectedItemId !== undefined ? { selected_item_id: selectedItemId } : {},
      });
    }
    return coms;
  }

  if (device.formulaMode !== null) {
    coms.push({
      com_type: 9,
      com_pos: 18,
      formula_man: { cur_mode: device.formulaMode },
    });
  }

  if (device.unloaderItemId !== null) {
    coms.push({
      com_type: 6,
      com_pos: 15,
      selector: { selected_item_id: device.unloaderItemId },
    });
  }

  if (device.admissionExport !== null) {
    if (device.admissionExport.kind === "belt") {
      const boxValve: NonNullable<GameBlueprintComponent["box_valve"]> = {
        ...(device.admissionExport.selectedItemId !== null
          ? { selected_item_id: device.admissionExport.selectedItemId }
          : {}),
        ...(device.admissionExport.limit !== null
          ? { valve_enable: true, valve_passed: device.admissionExport.limit }
          : {}),
        ...(device.admissionExport.perMinuteLimit !== null
          ? { speed_limit_enable: true, speed_limit: device.admissionExport.perMinuteLimit }
          : {}),
      };
      if (Object.keys(boxValve).length > 0) {
        coms.push({ com_type: 41, com_pos: 131, box_valve: boxValve });
      }
    } else {
      const fluidValve: NonNullable<GameBlueprintComponent["fluid_valve"]> = {
        ...(device.admissionExport.selectedItemId !== null
          ? { selected_item_id: device.admissionExport.selectedItemId }
          : {}),
        ...(device.admissionExport.perMinuteLimit !== null
          ? { speed_limit_enable: true, speed_limit: device.admissionExport.perMinuteLimit }
          : {}),
      };
      if (Object.keys(fluidValve).length > 0) {
        coms.push({ com_type: 42, com_pos: 141, fluid_valve: fluidValve });
      }
    }
  }

  if (device.formationIds !== null) {
    coms.push({
      com_type: 56,
      com_pos: 153,
      formation_stake: { selected_formation_ids: [...device.formationIds] },
    });
  }

  const peerEntityId = darkPipePeerByEntityId.get(entity.id);
  if (peerEntityId !== undefined) {
    const peerNodeId = nodeIdByEntityId.get(peerEntityId);
    if (peerNodeId !== undefined) {
      coms.push({
        com_type: 47,
        com_pos: 98,
        fluid_ud_pipe: { peer_blueprint_node_id: peerNodeId },
      });
    }
  }

  return coms;
}

function buildLogisticsNode(
  polyline: LogisticsPolylinePlan,
  nodeId: number,
  depth: number,
): GameBlueprintExportNode {
  const isPipe = polyline.kind === LOGISTICS_KIND.pipe;
  const points: GameBlueprintVector3[] = polyline.points.map((point) =>
    isPipe
      ? { x: normalizeZero(point.x), y: PIPE_ELEVATION_Y, z: normalizeZero(depth - 1 - point.y) }
      : { x: normalizeZero(point.x), z: normalizeZero(depth - 1 - point.y) },
  );
  // 官方蓝图要求单格传送带的起点和终点都写入同一坐标。
  if (!isPipe && points.length === 1) {
    points.push({ ...points[0]! });
  }

  return {
    template_id: polyline.templateId,
    node_id: nodeId,
    transform: {
      direction_in: toGameYaw(DIRECTION_IN_YAW[polyline.entryEdge]),
      direction_out: toGameYaw(DIRECTION_OUT_YAW[polyline.exitEdge]),
      points,
    },
  };
}

function toGameYaw(yaw: GridRotation): GameBlueprintYaw {
  return yaw === 0 ? {} : { y: yaw };
}

function isReactorDefinition(id: string): boolean {
  return id === "mix_pool_1" || id === "mix_pool_2";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidCoordinate(value: unknown): value is number {
  return typeof value === "number"
    && Number.isSafeInteger(value)
    && Math.abs(value) <= MAX_BLUEPRINT_GRID_COORDINATE;
}

function isValidRotation(value: unknown): value is GridRotation {
  return value === 0 || value === 90 || value === 180 || value === 270;
}

function normalizeZero(value: number): number {
  return Object.is(value, -0) ? 0 : value;
}

export { BLUEPRINT_SCHEMA_VERSION as SUPPORTED_EXPORT_BLUEPRINT_SCHEMA_VERSION };
