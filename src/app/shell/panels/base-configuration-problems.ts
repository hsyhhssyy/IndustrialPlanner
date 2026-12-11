import type {
  SlotLinkDefinition,
  WorldDocument,
  WorldEntity,
} from "@/domain/document/world-document";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import type { EntityDefinition } from "@/domain/registry/types/entity-definition";
import {
  INSPECTOR_TYPE,
  type InfiniteStorageInspectorDeclaration,
  type SlotConfigInspectorDeclaration,
  type WarehouseItemLinkInspectorDeclaration,
} from "@/domain/registry/types/entity-inspector";
import type { ItemDefinition } from "@/domain/registry/types/item-definition";
import type { RegistryQuery } from "@/domain/registry/registry-query";
import type { GridPoint } from "@/domain/shared/grid";
import type { BaseFacilityUsage } from "@/shared/base-facility-limits";
import type {
  SimulationDeviceRuntimeSlotItemReadModel,
} from "@/domain/simulation/types/simulation-types";
import {
  analyzeGameBlueprintCompatibility,
  type GameBlueprintCompatibilityIssue,
} from "@/shared/game-blueprint-export";
import {
  DEFAULT_PORT_PRIORITY_PROBLEM_DESCRIPTION,
  DEFAULT_PORT_PRIORITY_PROBLEM_TITLE,
  isCustomPortPriorityGroupsEnabled,
} from "@/shared/port-priority-groups";
import {
  allowsFreeProtocolCorePlacement,
  isProtocolCoreDefinitionId,
} from "@/shared/protocol-core";
import { readAdmissionRule } from "@/shared/registry/admission-rule";
import { isLocalSlotLinkEndpoint } from "@/shared/slot-link";

const CHEAT_ITEM_PROBLEM = "使用了作弊物品";
const MISSING_INFINITE_RESOURCE_PROBLEM = "设置了不存在的无限资源";
const IMPOSSIBLE_INFINITE_RESOURCE_PROBLEM = "设置了不可能实现的无限资源";

/**
 * 游戏对管道准入口每分钟准入量的硬性上限。
 *
 * AI-CORRECTION 2026-09-23: 用户确认该值由游戏规定，超过它的限速不会生效。
 * Inspector 的可调上限仍是 120/分钟，这里只用于标记无效配置。
 */
const PIPE_ADMISSION_RATE_MAX_PER_MINUTE = 60;

// AI-REMOVED 2026-08-19:
// Reason: 两类资源泵不再声明 warehouseItemLink inspector，也不再允许以仓库链接配置无限资源。
// Trigger: 新版泵改为手选配方真实生产。
// Evidence: Registry 中 gas_pump_1/water_pump_1 的仓库链接 inspector 与 placementDefaults 已移除。
// Replacement: 泵的 recipeChannels.default；非法旧产物由 schema 5 迁移为作弊设备。
// Risk: Low
// Human Review: Required
//
// Original code:
// const GAS_PUMP_INFINITE_ITEM_IDS = new Set([
//   "item_gas_inert",
//   "item_gas_xiranite",
// ]);
// const WATER_PUMP_INFINITE_ITEM_IDS = new Set([
//   "item_liquid_acid",
//   "item_liquid_water",
// ]);

export interface BaseConfigurationProblem {
  readonly message: string;
  readonly severity: "warning";
  readonly tooltip: string;
  readonly entityId: string;
}

interface CollectBaseConfigurationProblemsOptions {
  readonly entities: readonly WorldEntity[];
  readonly entityDefinitions: readonly EntityDefinition[];
  readonly itemDefinitions: readonly ItemDefinition[];
  readonly slotLinks: readonly SlotLinkDefinition[];
  readonly multiBaseEnabled: boolean;
  readonly runtimeInfiniteStorageEntityIds?: ReadonlySet<string>;
  readonly registryQueries: RegistryQuery;
}

interface CollectRuntimeInfiniteStorageEntityIdsOptions {
  readonly entities: readonly WorldEntity[];
  readonly entityDefinitions: readonly EntityDefinition[];
  readonly runtimeSlotItemsByEntityId: ReadonlyMap<
    string,
    readonly SimulationDeviceRuntimeSlotItemReadModel[]
  >;
}

interface StorageSlotRef {
  readonly storageGroupId: string;
  readonly storageGroupIndex: number;
  readonly slotId: string;
  readonly slotIndex: number;
  readonly defaultIgnoreStock: boolean;
}

export function collectBaseConfigurationProblems(
  options: CollectBaseConfigurationProblemsOptions,
): BaseConfigurationProblem[] {
  const problems: BaseConfigurationProblem[] = [];
  const definitionById = new Map(
    options.entityDefinitions.map((definition) => [definition.id, definition]),
  );
  const itemById = new Map(
    options.itemDefinitions.map((item) => [item.id, item]),
  );
  const warehouseItemIdBySourceSlot = buildWarehouseItemIdBySourceSlot(options.slotLinks);

  for (const entity of options.entities) {
    const definition = definitionById.get(entity.definitionId);
    if (definition?.uiGroup === "cheat") {
      problems.push(createWarning(CHEAT_ITEM_PROBLEM, entity.id));
    }
  }

  for (const entity of options.entities) {
    const definition = definitionById.get(entity.definitionId);
    if (
      definition !== undefined
      && hasInvalidWarehouseInfiniteResource({
        definition,
        entity,
        itemById,
        multiBaseEnabled: options.multiBaseEnabled,
        warehouseItemIdBySourceSlot,
      })
    ) {
      problems.push(createWarning(MISSING_INFINITE_RESOURCE_PROBLEM, entity.id));
    }
  }

  const runtimeInfiniteStorageEntityIds = options.runtimeInfiniteStorageEntityIds
    ?? new Set<string>();
  for (const entity of options.entities) {
    const definition = definitionById.get(entity.definitionId);
    if (
      definition !== undefined
      && (
        hasConfiguredInfiniteStorageSlot(definition, entity)
        || runtimeInfiniteStorageEntityIds.has(entity.id)
      )
    ) {
      problems.push(createWarning(IMPOSSIBLE_INFINITE_RESOURCE_PROBLEM, entity.id));
    }
  }

  for (const entity of options.entities) {
    const definition = definitionById.get(entity.definitionId);
    if (definition === undefined || definition.uiGroup === "cheat") continue;
    if (!isPipeAdmissionDefinition(definition.id, options.registryQueries)) continue;

    const exceededRate = resolveExceededAdmissionRate(definition, entity);
    if (exceededRate === null) continue;

    problems.push(createAdmissionRateProblem(exceededRate, entity.id));
  }

  return problems;
}

/** 管道准入口判定与 Inspector 保持同一口径：物流角色为准入口，且属于管道物流设备。 */
function isPipeAdmissionDefinition(definitionId: string, registryQueries: RegistryQuery): boolean {
  return registryQueries.resolveLogisticsRole(definitionId) === "admission"
    && registryQueries.isPipeLogistics(definitionId);
}

/** 返回该设备已配置的、超过游戏上限的最大每分钟准入速率；未超限时返回 null。 */
function resolveExceededAdmissionRate(
  definition: EntityDefinition,
  entity: WorldEntity,
): number | null {
  let exceeded: number | null = null;

  for (let groupIndex = 0; groupIndex < definition.portGroups.length; groupIndex += 1) {
    const group = definition.portGroups[groupIndex];
    if (group === undefined) continue;

    for (let portIndex = 0; portIndex < group.ports.length; portIndex += 1) {
      const rule = readAdmissionRule(
        entity.config[`portGroups[${groupIndex}].ports[${portIndex}].admissionRule`],
      );
      const rate = rule?.perMinuteLimit ?? null;
      if (rate === null || rate <= PIPE_ADMISSION_RATE_MAX_PER_MINUTE) continue;

      exceeded = exceeded === null ? rate : Math.max(exceeded, rate);
    }
  }

  return exceeded;
}

function createAdmissionRateProblem(rate: number, entityId: string): BaseConfigurationProblem {
  return {
    message: `管道准入口限速 ${rate}/分钟 超过 ${PIPE_ADMISSION_RATE_MAX_PER_MINUTE}/分钟`,
    severity: "warning",
    tooltip: `游戏内管道准入口的每分钟准入上限为 ${PIPE_ADMISSION_RATE_MAX_PER_MINUTE}，超过该值的配置不会生效，请把限速下调到 ${PIPE_ADMISSION_RATE_MAX_PER_MINUTE} 或以下。`,
    entityId,
  };
}

export function collectRuntimeInfiniteStorageEntityIds(
  options: CollectRuntimeInfiniteStorageEntityIdsOptions,
): ReadonlySet<string> {
  const result = new Set<string>();
  const definitionById = new Map(
    options.entityDefinitions.map((definition) => [definition.id, definition]),
  );

  for (const entity of options.entities) {
    const definition = definitionById.get(entity.definitionId);
    const runtimeSlotItems = options.runtimeSlotItemsByEntityId.get(entity.id);
    if (definition === undefined || runtimeSlotItems === undefined) {
      continue;
    }

    const genericSlotKeys = new Set(
      collectGenericSlotConfigRefs(definition).map(createStorageSlotKey),
    );
    if (runtimeSlotItems.some((slotItem) =>
      slotItem.ignoreStock
      && genericSlotKeys.has(createStorageSlotKey(slotItem)),
    )) {
      result.add(entity.id);
    }
  }

  return result;
}

function hasInvalidWarehouseInfiniteResource(options: {
  readonly definition: EntityDefinition;
  readonly entity: WorldEntity;
  readonly itemById: ReadonlyMap<string, ItemDefinition>;
  readonly multiBaseEnabled: boolean;
  readonly warehouseItemIdBySourceSlot: ReadonlyMap<string, string>;
}): boolean {
  for (const slotRef of collectWarehouseSlotRefs(options.definition)) {
    if (!readConfiguredIgnoreStock(options.entity, slotRef)) {
      continue;
    }

    if (options.multiBaseEnabled) {
      if (options.definition.id === "unloader_1") {
        return true;
      }
      continue;
    }

    const itemId = options.warehouseItemIdBySourceSlot.get(
      createWarehouseSourceSlotKey(
        options.entity.id,
        slotRef.storageGroupId,
        slotRef.slotId,
      ),
    ) ?? null;
    if (!isAllowedSingleBaseInfiniteResource(options.definition.id, itemId, options.itemById)) {
      return true;
    }
  }

  return false;
}

function isAllowedSingleBaseInfiniteResource(
  definitionId: string,
  itemId: string | null,
  itemById: ReadonlyMap<string, ItemDefinition>,
): boolean {
  if (itemId === null) {
    return false;
  }
  if (definitionId === "unloader_1") {
    const item = itemById.get(itemId);
    return item?.tags.includes("自然资源") === true
      && item.tags.includes("矿石");
  }
  // AI-REMOVED 2026-08-19:
  // Reason: 新版资源泵不再属于仓库无限资源白名单。
  // Trigger: 新版泵彻底移除 warehouseItemLink inspector。
  // Evidence: collectWarehouseSlotRefs 已无法从两类泵定义中得到任何仓库槽位。
  // Replacement: 泵的手选配方 channel。
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // if (definitionId === "gas_pump_1") {
  //   return GAS_PUMP_INFINITE_ITEM_IDS.has(itemId);
  // }
  // if (definitionId === "water_pump_1") {
  //   return WATER_PUMP_INFINITE_ITEM_IDS.has(itemId);
  // }
  return false;
}

function hasConfiguredInfiniteStorageSlot(
  definition: EntityDefinition,
  entity: WorldEntity,
): boolean {
  return collectGenericSlotConfigRefs(definition).some((slotRef) =>
    readConfiguredIgnoreStock(entity, slotRef),
  );
}

function collectGenericSlotConfigRefs(definition: EntityDefinition): StorageSlotRef[] {
  const managedSlotKeys = new Set<string>();
  for (const slotRef of collectWarehouseSlotRefs(definition)) {
    managedSlotKeys.add(createStorageSlotKey(slotRef));
  }
  for (const inspector of definition.inspectors) {
    if (inspector.type !== INSPECTOR_TYPE.infiniteStorage) {
      continue;
    }
    for (const slotRef of collectDeclaredSlotRefs(definition, inspector)) {
      managedSlotKeys.add(createStorageSlotKey(slotRef));
    }
  }

  const genericSlotRefs = new Map<string, StorageSlotRef>();
  for (const inspector of definition.inspectors) {
    if (inspector.type !== INSPECTOR_TYPE.slotConfig) {
      continue;
    }
    for (const slotRef of collectDeclaredSlotRefs(definition, inspector)) {
      const slotKey = createStorageSlotKey(slotRef);
      if (!managedSlotKeys.has(slotKey)) {
        genericSlotRefs.set(slotKey, slotRef);
      }
    }
  }

  return [...genericSlotRefs.values()];
}

function collectWarehouseSlotRefs(definition: EntityDefinition): StorageSlotRef[] {
  const slotRefs = new Map<string, StorageSlotRef>();
  for (const inspector of definition.inspectors) {
    if (inspector.type !== INSPECTOR_TYPE.warehouseItemLink) {
      continue;
    }
    for (const slotRef of collectDeclaredSlotRefs(definition, inspector)) {
      slotRefs.set(createStorageSlotKey(slotRef), slotRef);
    }
  }
  return [...slotRefs.values()];
}

function collectDeclaredSlotRefs(
  definition: EntityDefinition,
  declaration:
    | InfiniteStorageInspectorDeclaration
    | SlotConfigInspectorDeclaration
    | WarehouseItemLinkInspectorDeclaration,
): StorageSlotRef[] {
  const result: StorageSlotRef[] = [];
  const explicitSlotIds = declaration.type === INSPECTOR_TYPE.warehouseItemLink
    ? new Set(declaration.slotIds ?? [])
    : null;

  for (const storageGroupId of declaration.slotGroupIds) {
    const storageGroupIndex = definition.storageSlotGroups.findIndex(
      (storageGroup) => storageGroup.id === storageGroupId,
    );
    if (storageGroupIndex < 0) {
      continue;
    }
    const storageGroup = definition.storageSlotGroups[storageGroupIndex];
    if (storageGroup === undefined) {
      continue;
    }

    for (let slotIndex = 0; slotIndex < storageGroup.slots.length; slotIndex += 1) {
      const slot = storageGroup.slots[slotIndex];
      if (
        slot === undefined
        || (explicitSlotIds !== null && explicitSlotIds.size > 0 && !explicitSlotIds.has(slot.id))
      ) {
        continue;
      }
      result.push({
        storageGroupId,
        storageGroupIndex,
        slotId: slot.id,
        slotIndex,
        defaultIgnoreStock: slot.ignoreStock,
      });
    }
  }

  return result;
}

function buildWarehouseItemIdBySourceSlot(
  slotLinks: readonly SlotLinkDefinition[],
): ReadonlyMap<string, string> {
  const itemIdBySourceSlot = new Map<string, string>();
  for (const slotLink of slotLinks) {
    if (slotLink.target.entityId !== "warehouse") {
      continue;
    }
    itemIdBySourceSlot.set(
      createWarehouseSourceSlotKey(
        slotLink.source.entityId,
        slotLink.source.storageSlotGroupId,
        slotLink.source.slotId,
      ),
      slotLink.target.slotId,
    );
  }
  return itemIdBySourceSlot;
}

function readConfiguredIgnoreStock(entity: WorldEntity, slotRef: StorageSlotRef): boolean {
  const path = `storageSlotGroups[${slotRef.storageGroupIndex}].slots[${slotRef.slotIndex}].ignoreStock`;
  const configuredValue = entity.config[path];
  return typeof configuredValue === "boolean"
    ? configuredValue
    : slotRef.defaultIgnoreStock;
}

function createWarning(message: string, entityId: string): BaseConfigurationProblem {
  return {
    message,
    severity: "warning",
    tooltip: message,
    entityId,
  };
}

function createStorageSlotKey(slot: {
  readonly storageGroupId: string;
  readonly slotId: string;
}): string {
  return `${slot.storageGroupId}\u0000${slot.slotId}`;
}

function createWarehouseSourceSlotKey(
  entityId: string,
  storageGroupId: string,
  slotId: string,
): string {
  return `${entityId}\u0000${createStorageSlotKey({ storageGroupId, slotId })}`;
}

export interface BaseFacilityLimitViolation {
  readonly code: "facility-device-count-limit" | "facility-pressure-limit" | "facility-placement-limit";
  readonly scope: "map" | "area" | "region";
  readonly scopeId?: string;
  readonly scopeName?: string;
  readonly count: number;
  readonly limit: number;
  readonly excess: number;
  readonly contributingBaseIds: readonly string[];
  readonly definitionId?: string;
}

export function collectBaseFacilityLimitViolations(usage: BaseFacilityUsage): BaseFacilityLimitViolation[] {
  const violations: BaseFacilityLimitViolation[] = [];
  const addViolation = (
    details: Omit<BaseFacilityLimitViolation, "limit" | "excess"> & { readonly limit: number | null },
  ) => {
    const { count, limit } = details;
    if (limit === null || count <= limit) return;
    violations.push({ ...details, limit, excess: count - limit });
  };

  for (const map of usage.maps) {
    const scope = {
      scope: "map" as const,
      scopeId: map.id,
      scopeName: map.name,
    };
    addViolation({
      ...scope,
      code: "facility-device-count-limit",
      count: map.deviceCount,
      limit: map.deviceCountLimit,
      contributingBaseIds: map.deviceCountContributingBaseIds,
    });
    addViolation({
      ...scope,
      code: "facility-pressure-limit",
      count: map.pressure,
      limit: map.pressureLimit,
      contributingBaseIds: map.pressureContributingBaseIds,
    });
  }
  for (const area of usage.areas) {
    for (const facility of area.facilities) {
      addViolation({
        ...facility,
        code: "facility-placement-limit",
        scope: "area",
        scopeId: area.id,
        scopeName: area.name,
      });
    }
  }
  for (const facility of usage.regionFacilities) {
    addViolation({ ...facility, code: "facility-placement-limit", scope: "region" });
  }

  return violations;
}

export interface BasePanelDiagnosticProblem {
  readonly message: string;
  readonly severity: "error" | "warning" | "info";
  readonly tooltip: string;
  /** 关联的设备 ID，用于点击聚焦 */
  readonly entityId?: string;
  readonly code?: string;
  readonly definitionId?: string;
  readonly position?: GridPoint;
  readonly path?: string;
  readonly linkId?: string;
  readonly unknownEntity?: {
    readonly baseId: string;
    readonly entityId: string;
  };
}

export interface CollectMergedBaseProblemsOptions {
  readonly document: WorldDocument;
  readonly registry: RegistryContract;
  readonly multiBaseEnabled: boolean;
  readonly runtimeInfiniteStorageEntityIds?: ReadonlySet<string>;
  readonly unknownEntityProblems?: readonly BasePanelDiagnosticProblem[];
  readonly invalidPlacementEntityIds?: readonly string[];
  readonly defaultPortPriorities?: ReadonlyMap<string, unknown>;
  readonly pipeLogisticsDeviceCount?: number;
  readonly maxPipeLogisticsDevices?: number | null;
  readonly facilityLimitProblems?: readonly BasePanelDiagnosticProblem[];
  readonly resolveDeviceName?: (definitionId: string) => string;
}

type ProblemDedupeReason =
  | "custom-port-priority"
  | "cheat-entity"
  | "slot-ignore-stock"
  | "pipe-admission-rate"
  | "unknown-entity-definition";

interface MutableMergedProblem {
  readonly message: string;
  readonly severity: "error" | "warning" | "info";
  tooltip: string;
  readonly entityId?: string;
  readonly code?: string;
  readonly definitionId?: string;
  readonly position?: GridPoint;
  readonly path?: string;
  readonly linkId?: string;
  readonly unknownEntity?: {
    readonly baseId: string;
    readonly entityId: string;
  };
}

/**
 * 收集基地「问题」面板所需的全部诊断条目：
 * 合并既有基地配置/放置/端口优先级告警与官方蓝图兼容性分析，并按「同一实体 + 同一原因」去重。
 */
export function collectMergedBaseProblems(
  options: CollectMergedBaseProblemsOptions,
): BasePanelDiagnosticProblem[] {
  const {
    document,
    registry,
    multiBaseEnabled,
    runtimeInfiniteStorageEntityIds,
    unknownEntityProblems = [],
    invalidPlacementEntityIds = [],
    defaultPortPriorities,
    pipeLogisticsDeviceCount = 0,
    maxPipeLogisticsDevices = null,
    facilityLimitProblems = [],
  } = options;
  const resolveDeviceName = options.resolveDeviceName
    ?? ((definitionId: string) => definitionId);
  const entities = Object.values(document.entities);
  const problems: MutableMergedProblem[] = [];
  const dedupeMap = new Map<string, MutableMergedProblem>();
  const currentUnknownEntityIds = new Set<string>();

  const registerDedupeTarget = (
    entityId: string | undefined,
    reason: ProblemDedupeReason,
    problem: MutableMergedProblem,
  ) => {
    if (entityId === undefined) return;
    const key = createEntityReasonKey(entityId, reason);
    if (!dedupeMap.has(key)) {
      dedupeMap.set(key, problem);
    }
  };

  for (const problem of unknownEntityProblems) {
    const entry: MutableMergedProblem = { ...problem };
    problems.push(entry);
    if (
      problem.unknownEntity !== undefined
      && problem.unknownEntity.baseId === document.baseId
    ) {
      currentUnknownEntityIds.add(problem.unknownEntity.entityId);
      registerDedupeTarget(problem.unknownEntity.entityId, "unknown-entity-definition", entry);
    }
  }

  for (const entityId of invalidPlacementEntityIds) {
    const entity = document.entities[entityId];
    if (entity === undefined) continue;
    const deviceName = resolveDeviceName(entity.definitionId);
    const msg = `设备「${deviceName}」放置无效`;
    problems.push({
      message: msg,
      severity: "error",
      tooltip: msg,
      entityId: entity.id,
    });
  }

  if (maxPipeLogisticsDevices !== null && pipeLogisticsDeviceCount > maxPipeLogisticsDevices) {
    const msg = `管道物流设备数 (${pipeLogisticsDeviceCount}) 超过基地上限 (${maxPipeLogisticsDevices})`;
    problems.push({
      message: msg,
      severity: "error",
      tooltip: msg,
    });
  }

  for (const entity of entities) {
    if (defaultPortPriorities?.has(entity.id) === true) {
      problems.push({
        message: DEFAULT_PORT_PRIORITY_PROBLEM_TITLE,
        severity: "info",
        tooltip: DEFAULT_PORT_PRIORITY_PROBLEM_DESCRIPTION,
        entityId: entity.id,
      });
    }
    if (isCustomPortPriorityGroupsEnabled(entity.config)) {
      const deviceName = resolveDeviceName(entity.definitionId);
      const msg = `设备「${deviceName}」配置了端口优先级组`;
      const entry: MutableMergedProblem = {
        message: msg,
        severity: "warning",
        tooltip: msg,
        entityId: entity.id,
      };
      problems.push(entry);
      registerDedupeTarget(entity.id, "custom-port-priority", entry);
    }
  }

  const configurationProblems = collectBaseConfigurationProblems({
    entities,
    entityDefinitions: registry.entityDefinitions,
    itemDefinitions: registry.itemDefinitions,
    slotLinks: document.slotLinks,
    multiBaseEnabled,
    runtimeInfiniteStorageEntityIds,
    registryQueries: registry.queries,
  });

  for (const configProblem of configurationProblems) {
    const entry: MutableMergedProblem = {
      message: configProblem.message,
      severity: configProblem.severity,
      tooltip: configProblem.tooltip,
      entityId: configProblem.entityId,
    };
    problems.push(entry);
    const reason = resolveConfigurationProblemReason(configProblem.message);
    if (reason !== null) {
      registerDedupeTarget(configProblem.entityId, reason, entry);
    }
  }

  const compatibilityIssues = collectBaseCompatibilityIssues(document, registry);
  for (const issue of compatibilityIssues) {
    if (issue.code === "NO_EXPORTABLE_ENTITIES") {
      continue;
    }
    if (
      issue.code === "UNKNOWN_ENTITY_DEFINITION"
      && issue.entityId !== undefined
      && currentUnknownEntityIds.has(issue.entityId)
    ) {
      continue;
    }

    const dedupeReason = resolveCompatibilityIssueDedupeReason(issue, document.entities);
    if (dedupeReason !== null && issue.entityId !== undefined) {
      const existing = dedupeMap.get(createEntityReasonKey(issue.entityId, dedupeReason));
      if (existing !== undefined) {
        const compatibilityHint = dedupeReason === "custom-port-priority"
          ? "游戏蓝图不支持自定义端口优先级，导出后将恢复默认优先级。"
          : issue.message;
        existing.tooltip = appendCompatibilityTooltip(existing.tooltip, compatibilityHint);
        continue;
      }
    }

    const tooltip = formatCompatibilityIssueTooltip({
      issue,
      entities: document.entities,
      resolveDeviceName,
    });
    problems.push({
      message: issue.message,
      severity: issue.severity,
      tooltip,
      ...(issue.entityId !== undefined ? { entityId: issue.entityId } : {}),
      code: issue.code,
      ...(issue.position !== undefined ? { position: issue.position } : {}),
      ...(issue.path !== undefined ? { path: issue.path } : {}),
      ...(issue.linkId !== undefined ? { linkId: issue.linkId } : {}),
    });
  }

  return [...problems, ...facilityLimitProblems];
}

function collectBaseCompatibilityIssues(
  document: WorldDocument,
  registry: RegistryContract,
): readonly GameBlueprintCompatibilityIssue[] {
  const baseDefinition = registry.baseDefinitions.find((base) => base.id === document.baseId);
  const baseExists = baseDefinition !== undefined;
  const protectProtocolCore = baseExists
    && !allowsFreeProtocolCorePlacement(document.baseId, registry.baseDefinitions);
  const builtinEntityIds = new Set(baseDefinition?.builtinEntities?.map((item) => item.id) ?? []);

  const excludedEntityIds = new Set<string>();
  for (const entity of Object.values(document.entities)) {
    if (builtinEntityIds.has(entity.id)) {
      excludedEntityIds.add(entity.id);
      continue;
    }
    if (protectProtocolCore && isProtocolCoreDefinitionId(entity.definitionId)) {
      excludedEntityIds.add(entity.id);
    }
  }

  const entities = excludedEntityIds.size === 0
    ? document.entities
    : Object.fromEntries(
      Object.entries(document.entities).filter(([entityId]) => !excludedEntityIds.has(entityId)),
    );
  const entityOrder = excludedEntityIds.size === 0
    ? document.entityOrder
    : document.entityOrder.filter((entityId) => !excludedEntityIds.has(entityId));
  const slotLinks = excludedEntityIds.size === 0
    ? document.slotLinks
    : document.slotLinks.filter((link) =>
      !(isLocalSlotLinkEndpoint(link.source, document.baseId) && excludedEntityIds.has(link.source.entityId))
      && !(isLocalSlotLinkEndpoint(link.target, document.baseId) && excludedEntityIds.has(link.target.entityId)),
    );

  if (
    Object.keys(entities).length === 0
    && entityOrder.length === 0
    && slotLinks.length === 0
    && document.regions.length === 0
  ) {
    return [];
  }

  const createdAt = document.meta.createdAt.trim().length > 0
    ? document.meta.createdAt
    : new Date(0).toISOString();
  const updatedAt = document.meta.updatedAt.trim().length > 0
    ? document.meta.updatedAt
    : createdAt;
  const name = document.meta.name.trim().length > 0
    ? document.meta.name
    : document.baseId;
  const blueprintId = document.meta.id.trim().length > 0
    ? document.meta.id
    : (document.documentKey.trim().length > 0 ? document.documentKey : document.baseId);

  return analyzeGameBlueprintCompatibility({
    schemaVersion: document.schemaVersion,
    blueprintId,
    version: "",
    name,
    description: "",
    baseId: document.baseId,
    initialGridPoint: { x: 0, y: 0 },
    entities,
    entityOrder,
    slotLinks,
    regions: document.regions,
    createdAt,
    updatedAt,
  }, registry);
}

function resolveConfigurationProblemReason(message: string): ProblemDedupeReason | null {
  if (message === CHEAT_ITEM_PROBLEM) {
    return "cheat-entity";
  }
  if (message === MISSING_INFINITE_RESOURCE_PROBLEM || message === IMPOSSIBLE_INFINITE_RESOURCE_PROBLEM) {
    return "slot-ignore-stock";
  }
  if (message.startsWith("管道准入口限速 ") && message.includes("超过")) {
    return "pipe-admission-rate";
  }
  return null;
}

function resolveCompatibilityIssueDedupeReason(
  issue: GameBlueprintCompatibilityIssue,
  _entities: Readonly<Record<string, WorldEntity>>,
): ProblemDedupeReason | null {
  if (issue.code === "CUSTOM_PORT_PRIORITY_UNSUPPORTED") {
    return "custom-port-priority";
  }
  // AI-REMOVED 2026-12-07:
  // Reason: 共享导出器 src/shared/game-blueprint-export.ts 已原生识别 customPortPriorityGroups/portPriorityGroups 并统一输出 CUSTOM_PORT_PRIORITY_UNSUPPORTED，无需侧边栏折叠补丁。
  // Trigger: 独立代码审查指出共享导出器与基地面板结果不一致。
  // Evidence: src/shared/game-blueprint-export.ts 已直接消费 CUSTOM_PORT_PRIORITY_GROUPS_CONFIG_KEY 与 PORT_PRIORITY_GROUP_OVERRIDES_CONFIG_KEY。
  // Replacement: 上方 CUSTOM_PORT_PRIORITY_UNSUPPORTED 分支统一去重。
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // if (
  //   issue.code === "UNVERIFIED_ENTITY_CONFIG"
  //   && (issue.path === "customPortPriorityGroups" || issue.path === "portPriorityGroups")
  //   && issue.entityId !== undefined
  //   && isCustomPortPriorityGroupsEnabled(entities[issue.entityId]?.config ?? {})
  // ) {
  //   return "custom-port-priority";
  // }
  if (issue.code === "CHEAT_ENTITY_UNSUPPORTED") {
    return "cheat-entity";
  }
  if (issue.code === "SLOT_IGNORE_STOCK_UNSUPPORTED") {
    return "slot-ignore-stock";
  }
  if (issue.code === "PIPE_ADMISSION_RATE_EXCEEDS_GAME_LIMIT") {
    return "pipe-admission-rate";
  }
  return null;
}

function appendCompatibilityTooltip(baseTooltip: string, compatibilityMessage: string): string {
  if (baseTooltip === compatibilityMessage || baseTooltip.includes(compatibilityMessage)) {
    return baseTooltip;
  }
  return `${baseTooltip}\n${compatibilityMessage}`;
}

function formatCompatibilityIssueTooltip(options: {
  readonly issue: GameBlueprintCompatibilityIssue;
  readonly entities: Readonly<Record<string, WorldEntity>>;
  readonly resolveDeviceName: (definitionId: string) => string;
}): string {
  const { issue, entities, resolveDeviceName } = options;
  if (issue.entityId === undefined) {
    return issue.message;
  }

  const entity = entities[issue.entityId];
  const deviceLabel = entity === undefined
    ? issue.entityId
    : resolveDeviceName(entity.definitionId);
  const coordText = issue.position === undefined
    ? ""
    : ` (${issue.position.x}, ${issue.position.y})`;

  return `设备「${deviceLabel}」${coordText}：${issue.message}`;
}

function createEntityReasonKey(entityId: string, reason: ProblemDedupeReason): string {
  return `${entityId}\u0000${reason}`;
}
