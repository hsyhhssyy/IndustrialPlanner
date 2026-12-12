import { performance } from "node:perf_hooks";

import type { BlueprintDocument } from "@/domain/document/blueprint-document";
import {
  createWorldDocument,
  type SlotLinkDefinition,
  type WorldDocument,
  type WorldEntity,
} from "@/domain/document/world-document";
import { createWorkspaceState } from "@/domain/document/workspace-state";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import type { GridPoint } from "@/domain/shared/grid";
import { ensureProtocolCoreEntity } from "@/editor/ensure-protocol-core";
import { resolvePlacementValidations } from "@/editor/placement-validation";
import { createEditorStateReadWrite } from "@/editor/state-impl";
import { createSimulationHost, type SimulationEngineKind } from "@/simulation/simulation-host";
import { readSimulationSnapshot } from "@/simulation/testkit";
import type { RegionalResourceSupplySetting, RuntimeTickSnapshot } from "@/simulation/contracts/types";
import { createHeadlessWorkspace, resolveConfiguredSimulationEngineKind } from "./blueprint-runner";
import { resolveFirstTickNumberAtSimulationMilliseconds } from "./blueprint-test-helpers";

export interface RegionalBlueprintPlacement {
  readonly blueprint: BlueprintDocument;
  /** 目标锚点；省略时保持蓝图原始坐标。 */
  readonly anchor?: GridPoint;
}

export interface RegionalBlueprintScenario {
  readonly name: string;
  readonly regionTag: string;
  readonly currentBaseId: string;
  /** 未声明或空数组的同区域基地会以空基地参与仿真。 */
  readonly placementsByBaseId?: Readonly<Record<string, readonly RegionalBlueprintPlacement[]>>;
  /** 已保存地图的测试场景可直接提供世界文档。 */
  readonly documentsByBaseId?: Readonly<Record<string, WorldDocument>>;
  readonly untilSeconds: number;
  readonly timeoutMs: number;
  /** 当前区域使用的资源供给策略；所有基地共享同一份区域配置。 */
  readonly regionalResources?: readonly RegionalResourceSupplySetting[];
  /** 以整数毫秒声明采样相位；最终 untilSeconds 对应的毫秒相位会自动加入。 */
  readonly captureMilliseconds?: readonly number[];
  // AI-REMOVED 2026-09-08:
  // Reason: 秒制采样点允许 9.5 等小数，并且旧换算遗漏了“相位下第一 tick”的 +1 语义。
  // Trigger: 用户要求固定 tick 类设置统一改用毫秒，并以 0ms/1000ms 下第一 tick 表达门禁。
  // Evidence: 公共 resolveFirstTickNumberAtSimulationMilliseconds 已定义 tick 1 = 0ms。
  // Replacement: captureMilliseconds。
  // Risk: Low；所有现有调用点同步迁移。
  // Human Review: Required
  //
  // Original code:
  // /** 只保留明确要求的采样点；最终 untilTick 会自动加入。 */
  // /** AI-CORRECTION 2026-09-04: 场景现以秒声明采样点，最终 untilSeconds 会自动加入并由引擎 standardTickRate 换算。 */
  // readonly captureSeconds?: readonly number[];
}

export interface RunRegionalBlueprintSimulationOptions {
  readonly scenario: RegionalBlueprintScenario;
  readonly registry: RegistryContract;
  readonly engineKind?: SimulationEngineKind;
}

export interface RegionalBlueprintTickCapture {
  readonly requestedTickNumber: number;
  readonly committedTickNumber: number;
  readonly warehouseCounts: Readonly<Record<string, number>>;
  readonly warehouseStats: RuntimeTickSnapshot["warehouseStats"];
  readonly transfers: RuntimeTickSnapshot["transfers"];
}

export interface RegionalBlueprintSimulationReport {
  readonly scenarioName: string;
  readonly currentBaseId: string;
  readonly baseIds: readonly string[];
  readonly standardTickRate: number;
  readonly documents: readonly WorldDocument[];
  readonly captures: readonly RegionalBlueprintTickCapture[];
  readonly elapsedMs: number;
}

export async function runRegionalBlueprintSimulation(
  options: RunRegionalBlueprintSimulationOptions,
): Promise<RegionalBlueprintSimulationReport> {
  const startedAt = performance.now();
  const { scenario, registry } = options;
  const engineKind = options.engineKind ?? resolveConfiguredSimulationEngineKind();
  const documents = createRegionalBlueprintDocuments(scenario, registry);
  const documentsByBaseId = new Map(documents.map((document) => [document.baseId, document]));
  const current = documentsByBaseId.get(scenario.currentBaseId);
  if (current === undefined) {
    throw new Error(`Regional blueprint current base ${scenario.currentBaseId} has no document.`);
  }
  const workspace = createHeadlessWorkspace(current, registry);
  const host = createSimulationHost({
    ...workspace,
    app: { state: { settings: { regionalMultiBaseEnabled: true } } } as NonNullable<WorkspaceContract["app"]>,
    editor: {
      ...workspace.editor!,
      queries: {
        readLatestBaseDocuments: async (baseIds: readonly string[]) => baseIds.map((id) => documentsByBaseId.get(id)!),
      } as unknown as NonNullable<WorkspaceContract["editor"]>["queries"],
    },
  }, {
    engineKind,
    workerMode: "runtime",
    ...(scenario.regionalResources === undefined
      ? {}
      : { getRegionalResourceSettings: () => scenario.regionalResources! }),
  });
  const deadline = startedAt + scenario.timeoutMs;
  const timeoutMessage = `Regional blueprint scenario ${scenario.name} did not reach ${scenario.untilSeconds}s within ${scenario.timeoutMs}ms.`;
  try {
    await waitForRunnerDeadline(host.actions.start(), deadline, timeoutMessage);
    const status = host.queries.getDocumentRuntimeStatus();
    if (host.state.runningState !== "start" || status === null) {
      throw new Error(`Regional blueprint scenario ${scenario.name} could not start.`);
    }
    const standardTickRate = status.standardTickRate;
    const captures: RegionalBlueprintTickCapture[] = [];
    for (const elapsedMilliseconds of normalizeCaptureMilliseconds(scenario)) {
      const requestedTickNumber = resolveFirstTickNumberAtSimulationMilliseconds(
        standardTickRate,
        elapsedMilliseconds,
      );
      const result = await waitForRunnerDeadline(
        host.internalActions.syncToTick(requestedTickNumber),
        deadline,
        timeoutMessage,
      );
      const snapshot = readSimulationSnapshot(host);
      if (result.status !== "ready" || snapshot?.tickNumber !== requestedTickNumber) {
        throw new Error(`Regional blueprint scenario ${scenario.name} did not present tick ${requestedTickNumber}.`);
      }
      const warehouseStats = snapshot.warehouseStats;
      captures.push({
        requestedTickNumber,
        committedTickNumber: snapshot.tickNumber,
        warehouseCounts: Object.fromEntries(Object.entries(warehouseStats?.items ?? {})
          .filter(([, item]) => !item.infinite)
          .map(([itemId, item]) => [itemId, item.warehouseCount])),
        warehouseStats,
        transfers: snapshot.transfers,
      });
    }
    return {
      scenarioName: scenario.name,
      currentBaseId: scenario.currentBaseId,
      baseIds: documents.map((document) => document.baseId),
      standardTickRate,
      documents,
      captures,
      elapsedMs: performance.now() - startedAt,
    };
  } finally {
    host.dispose();
  }
}

export function createRegionalBlueprintDocuments(
  scenario: RegionalBlueprintScenario,
  registry: RegistryContract,
): WorldDocument[] {
  validateScenario(scenario, registry);
  const regionDefinitions = registry.baseDefinitions.filter(
    (definition) => definition.tag === scenario.regionTag && !definition.isDraft,
  );

  return regionDefinitions.map((definition) => scenario.documentsByBaseId?.[definition.id] ?? composeBaseDocument({
    scenarioName: scenario.name,
    baseId: definition.id,
    placements: scenario.placementsByBaseId?.[definition.id] ?? [],
    registry,
  }));
}

function composeBaseDocument(options: {
  readonly scenarioName: string;
  readonly baseId: string;
  readonly placements: readonly RegionalBlueprintPlacement[];
  readonly registry: RegistryContract;
}): WorldDocument {
  const initialDocument = createWorldDocument({ baseId: options.baseId });
  let document: WorldDocument = {
    ...initialDocument,
    documentKey: `blueprint-regional-${sanitizeKey(options.scenarioName)}-${options.baseId}`,
    meta: {
      ...initialDocument.meta,
      id: `world-blueprint-regional-${sanitizeKey(options.scenarioName)}-${options.baseId}`,
      name: `${options.scenarioName}-${options.baseId}`,
    },
  };
  const state = createEditorStateReadWrite();
  const workspace = createRunnerWorkspace(options.registry);

  for (const [placementIndex, placement] of options.placements.entries()) {
    const blueprint = placement.blueprint;
    const anchor = placement.anchor ?? blueprint.initialGridPoint;
    const offset = {
      x: anchor.x - blueprint.initialGridPoint.x,
      y: anchor.y - blueprint.initialGridPoint.y,
    };
    const idMap = new Map<string, string>();
    const placedEntities: WorldEntity[] = [];

    for (const entityId of blueprint.entityOrder) {
      const source = blueprint.entities[entityId];
      if (source === undefined) {
        throw new Error(`Blueprint ${blueprint.name} is missing ordered entity ${entityId}.`);
      }
      if (!options.registry.entityDefinitions.some(
        (definition) => definition.id === source.definitionId,
      )) {
        throw new Error(
          `Blueprint ${blueprint.name} uses unknown entity definition ${source.definitionId}.`,
        );
      }

      const placedId = `runner:${placementIndex}:${source.id}`;
      idMap.set(source.id, placedId);
      placedEntities.push({
        ...structuredClone(source),
        id: placedId,
        position: {
          x: source.position.x + offset.x,
          y: source.position.y + offset.y,
        },
      });
    }

    if (placedEntities.some(
      (entity) => options.registry.queries.isProtocolCore(entity.definitionId),
    )) {
      document = removeProtocolCore(document, options.registry);
    }

    const validations = resolvePlacementValidations({
      document,
      state,
      workspace,
      drafts: placedEntities,
    });
    const invalid = placedEntities.flatMap((entity) => {
      const validation = validations[entity.id];
      return validation?.canPlace === false
        ? [{ entityId: entity.id, reasons: validation.reasons }]
        : [];
    });
    if (invalid.length > 0) {
      throw new Error(
        `Blueprint ${blueprint.name} cannot be placed on ${options.baseId}: ${JSON.stringify(invalid)}`,
      );
    }

    const placedLinks = blueprint.slotLinks.flatMap((link, linkIndex) => {
      const sourceEntityId = resolvePlacementEndpoint(link.source.entityId, idMap);
      const targetEntityId = resolvePlacementEndpoint(link.target.entityId, idMap);
      if (sourceEntityId === null || targetEntityId === null) {
        return [];
      }
      return [{
        ...structuredClone(link),
        id: `runner:${placementIndex}:${linkIndex}:${link.id}`,
        source: { ...link.source, entityId: sourceEntityId },
        target: { ...link.target, entityId: targetEntityId },
      } satisfies SlotLinkDefinition];
    });
    document = {
      ...document,
      entities: {
        ...document.entities,
        ...Object.fromEntries(placedEntities.map((entity) => [entity.id, entity])),
      },
      entityOrder: [
        ...document.entityOrder,
        ...placedEntities.map((entity) => entity.id),
      ],
      slotLinks: [...document.slotLinks, ...placedLinks],
      documentSettings: {
        ...document.documentSettings,
        viewport: {
          ...document.documentSettings.viewport,
          center: { ...anchor },
        },
      },
    };
  }

  return ensureProtocolCoreEntity({
    document,
    queries: options.registry.queries,
    baseDefinitions: options.registry.baseDefinitions,
  });
}

function createRunnerWorkspace(registry: RegistryContract): WorkspaceContract {
  return {
    state: createWorkspaceState(),
    registry,
    app: null,
    editor: null,
    render: null,
    simulation: null,
    sync: null,
    audio: null,
    blueprintPlanner: null,
  };
}

function removeProtocolCore(
  document: WorldDocument,
  registry: RegistryContract,
): WorldDocument {
  const removedIds = new Set(
    document.entityOrder.filter((entityId) => {
      const entity = document.entities[entityId];
      return entity !== undefined && registry.queries.isProtocolCore(entity.definitionId);
    }),
  );
  if (removedIds.size === 0) {
    return document;
  }

  return {
    ...document,
    entities: Object.fromEntries(
      Object.entries(document.entities).filter(([entityId]) => !removedIds.has(entityId)),
    ),
    entityOrder: document.entityOrder.filter((entityId) => !removedIds.has(entityId)),
    slotLinks: document.slotLinks.filter((link) =>
      !removedIds.has(link.source.entityId) && !removedIds.has(link.target.entityId)
    ),
  };
}

function resolvePlacementEndpoint(
  entityId: string,
  idMap: ReadonlyMap<string, string>,
): string | null {
  const mapped = idMap.get(entityId);
  if (mapped !== undefined) {
    return mapped;
  }
  return entityId === "warehouse"
    || entityId.startsWith("warehouse:")
    || entityId.startsWith("base-builtin:")
    ? entityId
    : null;
}

function normalizeCaptureMilliseconds(scenario: RegionalBlueprintScenario): number[] {
  const untilMilliseconds = scenario.untilSeconds * 1_000;
  if (!Number.isSafeInteger(untilMilliseconds) || untilMilliseconds <= 0) {
    throw new Error(
      `Regional scenario duration must resolve to positive integer milliseconds; received ${scenario.untilSeconds}s.`,
    );
  }
  const requested = [...(scenario.captureMilliseconds ?? []), untilMilliseconds];
  for (const elapsedMilliseconds of requested) {
    if (!Number.isSafeInteger(elapsedMilliseconds) || elapsedMilliseconds <= 0) {
      throw new Error(
        `Regional capture phase must be positive integer milliseconds; received ${elapsedMilliseconds}.`,
      );
    }
    if (elapsedMilliseconds > untilMilliseconds) {
      throw new Error(
        `Regional capture phase ${elapsedMilliseconds}ms exceeds scenario duration ${untilMilliseconds}ms.`,
      );
    }
  }
  return [...new Set(requested)].sort((left, right) => left - right);
}

async function waitForRunnerDeadline<T>(
  promise: Promise<T>,
  deadline: number,
  timeoutMessage: string,
): Promise<T> {
  const remainingMs = deadline - performance.now();
  if (remainingMs <= 0) {
    throw new Error(timeoutMessage);
  }

  let timerId: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timerId = setTimeout(() => reject(new Error(timeoutMessage)), remainingMs);
      }),
    ]);
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  }
}

function validateScenario(
  scenario: RegionalBlueprintScenario,
  registry: RegistryContract,
): void {
  if (scenario.name.trim() === "") {
    throw new Error("Regional blueprint scenario requires a name.");
  }
  if (!Number.isFinite(scenario.timeoutMs) || scenario.timeoutMs <= 0) {
    throw new Error(`Regional scenario timeout must be positive; received ${scenario.timeoutMs}.`);
  }
  normalizeCaptureMilliseconds(scenario);

  const regionDefinitions = registry.baseDefinitions.filter(
    (definition) => definition.tag === scenario.regionTag && !definition.isDraft,
  );
  if (regionDefinitions.length < 2) {
    throw new Error(`Region ${scenario.regionTag} must contain at least two registered bases.`);
  }
  if (!regionDefinitions.some((definition) => definition.id === scenario.currentBaseId)) {
    throw new Error(
      `Current base ${scenario.currentBaseId} does not belong to region ${scenario.regionTag}.`,
    );
  }

  const regionBaseIds = new Set(regionDefinitions.map((definition) => definition.id));
  for (const baseId of Object.keys(scenario.placementsByBaseId ?? {})) {
    if (!regionBaseIds.has(baseId)) {
      throw new Error(`Scenario placement base ${baseId} does not belong to region ${scenario.regionTag}.`);
    }
  }
}

function sanitizeKey(value: string): string {
  return value.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-");
}
