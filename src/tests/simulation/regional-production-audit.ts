import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { resolve } from "node:path";
import { setImmediate as yieldToEventLoop } from "node:timers/promises";
import { expect } from "vitest";

import { normalizeVersionResourcePreset } from "@/app/shell/module-balancing/version-resource-library";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import type { WorldDocument } from "@/domain/document/world-document";
import type { RegistryContract } from "@/domain/registry/registry-contract";
import type { WarehouseItemStatsReadModel } from "@/domain/simulation/types/simulation-types";
import { createRegistryContract } from "@/registry";
import { getRegionalWarehouseItemCapacity } from "@/shared/regional-warehouse-capacity";
import type { RegionalResourceSupplySetting } from "@/simulation/contracts/types";
import { createSimulationHost, type SimulationEngineKind, type SimulationHost } from "@/simulation/simulation-host";
import { readSimulationSnapshot } from "@/simulation/testkit";
import { createHeadlessWorkspace, resolveConfiguredSimulationEngineKind } from "./blueprint-runner";
import { resolveFirstTickNumberAtSimulationMilliseconds } from "./blueprint-test-helpers";
import {
  createRegionalBlueprintDocuments,
  type RegionalBlueprintPlacement,
  type RegionalBlueprintScenario,
} from "./regional-blueprint-runner";

const VERSION_RESOURCE_DIRECTORY = resolve(process.cwd(), "public/module-balancing/version-resources");
const VERSION_RESOURCE_PREFIX = "version-resource:";
const FLOAT_EPSILON = 1e-9;

export interface LoadedRegionalVersionResources {
  readonly id: string;
  readonly name: string;
  readonly regionTag: string;
  readonly resources: RegionalResourceSupplySetting[];
}

export interface RegionalStockAction {
  readonly atMinute: number;
  readonly action: "fill" | "clear";
  readonly itemIds: readonly string[];
}

export interface RegionalMeasurementWindow {
  readonly startMinute: number;
  readonly durationMinutes: number;
  readonly sampleIntervalMinutes?: number;
}

interface RegionalBlueprintSoak {
  readonly clock: "simulation" | "wall";
  readonly minutes: number;
}

export function readRegionalBlueprintSoak(): RegionalBlueprintSoak | undefined {
  const input = process.env.REGIONAL_BLUEPRINT_SOAK;
  if (input === undefined) return undefined;
  const [clock, rawMinutes, trailing] = input.split(":");
  const minutes = Number(rawMinutes);
  if (trailing !== undefined || (clock !== "simulation" && clock !== "wall")
    || !Number.isFinite(minutes) || minutes <= 0 || minutes > Number.MAX_SAFE_INTEGER / 60_000
    || (clock === "simulation" && !Number.isSafeInteger(minutes))) {
    throw new Error("REGIONAL_BLUEPRINT_SOAK must be simulation:<integer minutes> or wall:<minutes>.");
  }
  return { clock, minutes };
}

export interface RunStagedRegionalBlueprintSimulationOptions {
  readonly name: string;
  readonly regionTag: string;
  readonly currentBaseId: string;
  readonly placementsByBaseId?: Readonly<Record<string, readonly RegionalBlueprintPlacement[]>>;
  readonly documentsByBaseId?: Readonly<Record<string, WorldDocument>>;
  readonly regionalResources?: readonly RegionalResourceSupplySetting[];
  readonly enableRegionalWarehouseCapacity?: boolean;
  readonly stockActions?: readonly RegionalStockAction[];
  readonly measurement: RegionalMeasurementWindow;
  readonly timeoutMs: number;
  readonly soak?: RegionalBlueprintSoak;
  readonly afterMinute?: (host: SimulationHost, minute: number, tickNumber: number) => void | Promise<void>;
  readonly registry?: RegistryContract;
  readonly engineKind?: SimulationEngineKind;
}

export interface RegionalWarehouseMinuteSample {
  readonly minute: number;
  readonly statsWindowReady: boolean;
  readonly items: Readonly<Record<string, WarehouseItemStatsReadModel>>;
}

export interface StagedRegionalBlueprintSimulationReport {
  readonly scenarioName: string;
  readonly regionTag: string;
  readonly currentBaseId: string;
  readonly baseIds: readonly string[];
  readonly standardTickRate: number;
  readonly documents: readonly WorldDocument[];
  readonly samples: readonly RegionalWarehouseMinuteSample[];
  readonly elapsedMs: number;
}

export interface WarehouseItemSamplePoint {
  readonly minute: number;
  readonly producedPerMinute: number;
  readonly consumedPerMinute: number;
  readonly warehouseCount: number;
  readonly warehouseDelta: number | null;
  readonly infinite: boolean;
}

export interface NumericRangeSummary {
  readonly min: number;
  readonly max: number;
  readonly mean: number;
}

export interface WarehouseItemSeriesSummary {
  readonly itemId: string;
  readonly points: readonly WarehouseItemSamplePoint[];
  readonly produced: NumericRangeSummary;
  readonly consumed: NumericRangeSummary;
  readonly warehouse: NumericRangeSummary & {
    readonly start: number;
    readonly end: number;
    readonly netDelta: number;
  };
  readonly intervalCount: number;
  readonly decreasingMinuteCount: number;
  readonly decreasingMinuteRatio: number;
}

export interface StableItemFlowSummary {
  readonly itemId: string;
  readonly sampleCount: number;
  readonly producedMin: number;
  readonly producedMax: number;
  readonly producedMean: number;
  readonly consumedMin: number;
  readonly consumedMax: number;
  readonly consumedMean: number;
  readonly warehouseStart: number;
  readonly warehouseEnd: number;
  readonly warehouseMin: number;
  readonly warehouseMax: number;
}

export function loadRegionalVersionResources(
  versionIdOrPath: string,
): LoadedRegionalVersionResources {
  const filePath = resolveVersionResourceFilePath(versionIdOrPath);
  const raw = JSON.parse(readFileSync(filePath, "utf8")) as unknown;
  const preset = normalizeVersionResourcePreset(raw);
  if (preset === null) {
    throw new Error(`Invalid regional version resource file: ${filePath}`);
  }
  if (preset.regionTag === undefined || preset.regionTag.trim() === "") {
    throw new Error(`Regional version resource ${filePath} is missing regionTag.`);
  }

  return {
    id: preset.id,
    name: preset.name,
    regionTag: preset.regionTag,
    resources: preset.inputs.map((input) => ({
      itemId: input.itemId,
      mode: input.infinite === true ? "infinite" : "rate",
      perMinute: input.perMinute,
    })),
  };
}

export function resolveRegionalNaturalResourceOreIds(
  registry: RegistryContract,
  resources: readonly RegionalResourceSupplySetting[],
): string[] {
  const itemById = new Map(registry.itemDefinitions.map((item) => [item.id, item]));
  const result: string[] = [];
  const seen = new Set<string>();

  for (const resource of resources) {
    if (resource.mode !== "rate" || seen.has(resource.itemId)) {
      continue;
    }
    const item = itemById.get(resource.itemId);
    if (
      item !== undefined
      && item.tags.includes("自然资源")
      && item.tags.includes("矿石")
    ) {
      seen.add(resource.itemId);
      result.push(resource.itemId);
    }
  }

  return result;
}

export async function runStagedRegionalBlueprintSimulation(
  options: RunStagedRegionalBlueprintSimulationOptions,
): Promise<StagedRegionalBlueprintSimulationReport> {
  const startedAt = performance.now();
  const registry = options.registry ?? createRegistryContract();
  const engineKind = options.engineKind ?? resolveConfiguredSimulationEngineKind();
  const { startMinute, durationMinutes, sampleIntervalMinutes = 1 } = validateMeasurementWindow(options.measurement);
  const endMinute = startMinute + durationMinutes;
  const soak = options.soak;
  const finalSimulationMinute = soak?.clock === "simulation" ? soak.minutes : endMinute;
  if (finalSimulationMinute < endMinute) {
    throw new Error(`Soak must reach at least the original ${endMinute}-minute measurement endpoint.`);
  }
  const runForMs = soak?.clock === "wall" ? soak.minutes * 60_000 : 0;
  const actionsByMinute = groupStockActionsByMinute(
    options.stockActions ?? [],
    endMinute,
    options.regionTag,
    options.enableRegionalWarehouseCapacity === true,
  );

  const scenario: RegionalBlueprintScenario = {
    name: options.name,
    regionTag: options.regionTag,
    currentBaseId: options.currentBaseId,
    ...(options.placementsByBaseId === undefined ? {} : { placementsByBaseId: options.placementsByBaseId }),
    ...(options.documentsByBaseId === undefined ? {} : { documentsByBaseId: options.documentsByBaseId }),
    ...(options.regionalResources === undefined ? {} : { regionalResources: options.regionalResources }),
    untilSeconds: Math.max(1, endMinute * 60),
    timeoutMs: options.timeoutMs,
  };
  const documents = createRegionalBlueprintDocuments(scenario, registry);
  const documentsByBaseId = new Map(documents.map((document) => [document.baseId, document]));
  const current = documentsByBaseId.get(options.currentBaseId);
  if (current === undefined) {
    throw new Error(`Regional staged simulation current base ${options.currentBaseId} has no document.`);
  }

  const workspace = createHeadlessWorkspace(current, registry);
  const warehouseCapacityEnabledByRegion = options.enableRegionalWarehouseCapacity === true
    ? { [options.regionTag]: true }
    : {};
  const host = createSimulationHost({
    ...workspace,
    app: {
      state: {
        settings: {
          regionalMultiBaseEnabled: true,
          warehouseCapacityEnabledByRegion,
        },
      },
    } as NonNullable<WorkspaceContract["app"]>,
    editor: {
      ...workspace.editor!,
      queries: {
        readLatestBaseDocuments: async (baseIds: readonly string[]) =>
          baseIds.map((id) => documentsByBaseId.get(id)!),
      } as unknown as NonNullable<WorkspaceContract["editor"]>["queries"],
    },
  }, {
    engineKind,
    workerMode: "runtime",
    ...(options.regionalResources === undefined
      ? {}
      : { getRegionalResourceSettings: () => options.regionalResources! }),
  });

  const deadline = startedAt + options.timeoutMs;
  const timeoutMessage = `Staged regional simulation ${options.name} did not reach ${endMinute}min within ${options.timeoutMs}ms.`;
  const expectedCapacity = options.enableRegionalWarehouseCapacity === true
    ? getRegionalWarehouseItemCapacity(options.regionTag)
    : null;

  const applyStockActionsAtMinute = async (
    minute: number,
    actionDeadline = deadline,
  ): Promise<void> => {
    const actions = actionsByMinute.get(minute);
    if (actions === undefined || actions.length === 0) {
      return;
    }
    if (expectedCapacity === null) {
      throw new Error(
        `Cannot execute warehouse stock actions at minute ${minute}: regional warehouse capacity is disabled for ${options.regionTag}.`,
      );
    }
    for (const action of actions) {
      const target = action.action === "fill" ? "full" : "empty";
      for (const itemId of action.itemIds) {
        await waitForDeadline(
          host.actions.setWarehouseItemStock(itemId, target),
          actionDeadline,
          timeoutMessage,
        );
        const itemStats = host.queries.getWarehouseStats()?.items[itemId];
        if (action.action === "fill") {
          if (itemStats === undefined || itemStats.infinite || itemStats.warehouseCount !== expectedCapacity) {
            throw new Error(
              `Stock fill for ${itemId} at minute ${minute} did not reach capacity ${expectedCapacity}; actual=${JSON.stringify(itemStats)}.`,
            );
          }
        } else if (itemStats !== undefined && (itemStats.infinite || itemStats.warehouseCount !== 0)) {
          throw new Error(
            `Stock clear for ${itemId} at minute ${minute} did not empty warehouse; actual=${JSON.stringify(itemStats)}.`,
          );
        }
      }
    }
  };

  let runStartedAt = startedAt;
  let lastProgressAt = startedAt;
  let simulatedMinute = 0;
  let lastTickNumber: number | null = null;
  const logSoak = (event: "started" | "progress" | "completed" | "failed", error?: unknown): void => {
    lastProgressAt = performance.now();
    const { rss, heapUsed, external } = process.memoryUsage();
    console.log(`[blueprint-soak] ${JSON.stringify({
      event,
      at: new Date().toISOString(),
      scenario: options.name,
      engineKind,
      goal: soak,
      baseIds: documents.map((document) => document.baseId),
      simulatedMinute,
      tickNumber: lastTickNumber,
      elapsedWallMs: Math.round(lastProgressAt - runStartedAt),
      rss,
      heapUsed,
      external,
      ...(event === "failed"
        ? { error: error instanceof Error ? error.message : String(error) }
        : { warehouse: host.queries.getWarehouseStats() }),
    })}`);
  };

  try {
    await waitForDeadline(host.actions.start(), deadline, timeoutMessage);
    const status = host.queries.getDocumentRuntimeStatus();
    if (host.state.runningState !== "start" || status === null) {
      throw new Error(`Staged regional simulation ${options.name} could not start.`);
    }
    const standardTickRate = status.standardTickRate;
    const samples: RegionalWarehouseMinuteSample[] = [];

    await applyStockActionsAtMinute(0);
    runStartedAt = performance.now();
    lastTickNumber = status.tickNumber;
    if (soak !== undefined) logSoak("started");

    const recordSampleIfNeeded = (minute: number): void => {
      if (minute < startMinute || (minute - startMinute) % sampleIntervalMinutes !== 0) {
        return;
      }
      const warehouseStats = host.queries.getWarehouseStats();
      if (warehouseStats === null) {
        throw new Error(`Warehouse stats unavailable at minute ${minute}.`);
      }
      samples.push({
        minute,
        statsWindowReady: warehouseStats.statsWindowReady,
        items: cloneWarehouseStatsItems(warehouseStats.items),
      });
    };

    if (startMinute === 0) {
      const tickZero = resolveFirstTickNumberAtSimulationMilliseconds(standardTickRate, 0);
      const tickResult = await waitForDeadline(
        host.internalActions.syncToTick(tickZero),
        deadline,
        timeoutMessage,
      );
      const snapshot = readSimulationSnapshot(host);
      if (tickResult.status !== "ready" || snapshot?.tickNumber !== tickZero) {
        throw new Error(`Staged regional simulation ${options.name} did not reach tick ${tickZero} at minute 0.`);
      }
      recordSampleIfNeeded(0);
    }

    while (simulatedMinute < finalSimulationMinute || performance.now() - runStartedAt < runForMs) {
      const minute = simulatedMinute + 1;
      const withinOriginalRun = minute <= endMinute;
      const requestedTickNumber = resolveFirstTickNumberAtSimulationMilliseconds(
        standardTickRate,
        minute * 60_000,
      );
      const tickDeadline = soak === undefined ? deadline : performance.now() + options.timeoutMs;
      const tickResult = await waitForDeadline(
        host.internalActions.syncToTick(requestedTickNumber),
        tickDeadline,
        soak === undefined ? timeoutMessage : `Soak did not reach minute ${minute} within ${options.timeoutMs}ms.`,
      );
      const tickNumber = withinOriginalRun
        ? readSimulationSnapshot(host)?.tickNumber
        : host.queries.getDocumentRuntimeStatus()?.tickNumber;
      if (tickResult.status !== "ready" || tickNumber !== requestedTickNumber) {
        throw new Error(
          `Staged regional simulation ${options.name} did not reach tick ${requestedTickNumber} at minute ${minute}.`,
        );
      }
      if (withinOriginalRun) {
        await applyStockActionsAtMinute(minute, tickDeadline);
      }
      if (options.afterMinute !== undefined) {
        await options.afterMinute(host, minute, tickNumber);
      }
      if (withinOriginalRun) {
        recordSampleIfNeeded(minute);
      }
      simulatedMinute = minute;
      lastTickNumber = tickNumber;
      if (soak !== undefined) {
        if (performance.now() - lastProgressAt >= 60_000) logSoak("progress");
        await yieldToEventLoop();
      }
    }
    if (soak !== undefined) logSoak("completed");

    return {
      scenarioName: options.name,
      regionTag: options.regionTag,
      currentBaseId: options.currentBaseId,
      baseIds: documents.map((document) => document.baseId),
      standardTickRate,
      documents,
      samples,
      elapsedMs: performance.now() - startedAt,
    };
  } catch (error) {
    if (soak !== undefined) logSoak("failed", error);
    throw error;
  } finally {
    host.dispose();
  }
}

export function summarizeWarehouseItemSeries(
  samples: readonly RegionalWarehouseMinuteSample[],
  itemId: string,
): WarehouseItemSeriesSummary {
  const points: WarehouseItemSamplePoint[] = [];
  let decreasingMinuteCount = 0;

  for (let index = 0; index < samples.length; index += 1) {
    const sample = samples[index]!;
    const item = sample.items[itemId];
    const producedPerMinute = item?.producedPerMinute ?? 0;
    const consumedPerMinute = item?.consumedPerMinute ?? 0;
    const warehouseCount = item?.warehouseCount ?? 0;
    const infinite = item?.infinite ?? false;
    const warehouseDelta = index === 0 ? null : warehouseCount - points[index - 1]!.warehouseCount;
    if (warehouseDelta !== null && warehouseDelta < 0) {
      decreasingMinuteCount += 1;
    }
    points.push({
      minute: sample.minute,
      producedPerMinute,
      consumedPerMinute,
      warehouseCount,
      warehouseDelta,
      infinite,
    });
  }

  const intervalCount = Math.max(0, points.length - 1);
  const start = points[0]?.warehouseCount ?? 0;
  const end = points.at(-1)?.warehouseCount ?? 0;

  return {
    itemId,
    points,
    produced: summarizeNumbers(points.map((point) => point.producedPerMinute)),
    consumed: summarizeNumbers(points.map((point) => point.consumedPerMinute)),
    warehouse: {
      ...summarizeNumbers(points.map((point) => point.warehouseCount)),
      start,
      end,
      netDelta: end - start,
    },
    intervalCount,
    decreasingMinuteCount,
    decreasingMinuteRatio: intervalCount === 0 ? 0 : decreasingMinuteCount / intervalCount,
  };
}

export function assertSteadyProductionAndConsumption(
  series: WarehouseItemSeriesSummary,
  options: {
    readonly expectedProduced: number;
    readonly expectedConsumed: number;
    readonly toleranceRatio?: number;
  },
): WarehouseItemSeriesSummary {
  expect(series.points.length, `${series.itemId}: expected non-empty sample points`).toBeGreaterThan(0);
  const toleranceRatio = options.toleranceRatio ?? 0;
  if (!Number.isFinite(toleranceRatio) || toleranceRatio < 0) {
    throw new Error(`Invalid toleranceRatio: ${toleranceRatio}`);
  }

  assertRateBounds(
    series,
    "producedPerMinute",
    options.expectedProduced,
    toleranceRatio,
  );
  assertRateBounds(
    series,
    "consumedPerMinute",
    options.expectedConsumed,
    toleranceRatio,
  );
  return series;
}

export interface ProbabilisticStabilityOptions {
  /** 可选：若提供预期标称产/耗率，则校验全窗口均值在 ±rateToleranceRatio 内 */
  readonly expectedProduced?: number;
  readonly expectedConsumed?: number;
  readonly rateToleranceRatio?: number;
  /** 防归零底线：全程最低仓存下限，默认 1（要求 min(stock) >= 1，即不归零） */
  readonly minWarehouseCount?: number;
  /** 允许的微观相位/批次锯齿容差（用于全窗口净变化与前后半段均仓对比），默认 5 */
  readonly stockJitterTolerance?: number;
  /** 收支平衡容差：要求 mean(prod) >= mean(cons) * (1 - balanceToleranceRatio)，默认 0.01 */
  readonly balanceToleranceRatio?: number;
  /** 自身稳态漂移上限：前后两半段均值相对漂移 <= maxHalfDriftRatio，默认 0.10 */
  readonly maxHalfDriftRatio?: number;
}

export function assertProbabilisticItemStability(
  series: WarehouseItemSeriesSummary,
  options: ProbabilisticStabilityOptions = {},
): WarehouseItemSeriesSummary {
  expect(series.points.length, `${series.itemId}: expected non-empty sample points`).toBeGreaterThan(1);

  const minWarehouseCount = options.minWarehouseCount ?? 1;
  const stockJitterTolerance = options.stockJitterTolerance ?? 5;
  const balanceToleranceRatio = options.balanceToleranceRatio ?? 0.01;
  const maxHalfDriftRatio = options.maxHalfDriftRatio ?? 0.1;
  const rateToleranceRatio = options.rateToleranceRatio ?? 0.1;

  // 1. 底线防归零（防缺料断供）
  expect(
    series.warehouse.min,
    `${series.itemId}: min warehouseCount=${series.warehouse.min} < ${minWarehouseCount}（发生触零/断料风险）`,
  ).toBeGreaterThanOrEqual(minWarehouseCount);

  // 2. 长期防净流失：全窗口净变化不亏 + 后半段均仓不低于前半段
  expect(
    series.warehouse.netDelta,
    `${series.itemId}: warehouse netDelta=${series.warehouse.netDelta} (${series.warehouse.start} -> ${series.warehouse.end}) < -${stockJitterTolerance}`,
  ).toBeGreaterThanOrEqual(-stockJitterTolerance - FLOAT_EPSILON);

  const splitIndex = Math.floor(series.points.length / 2);
  const firstHalf = series.points.slice(0, splitIndex);
  const secondHalf = series.points.slice(splitIndex);
  const firstHalfStockMean = summarizeNumbers(firstHalf.map((point) => point.warehouseCount)).mean;
  const secondHalfStockMean = summarizeNumbers(secondHalf.map((point) => point.warehouseCount)).mean;
  expect(
    secondHalfStockMean,
    `${series.itemId}: second-half mean warehouseCount=${secondHalfStockMean.toFixed(2)} < first-half ${firstHalfStockMean.toFixed(2)} - ${stockJitterTolerance}`,
  ).toBeGreaterThanOrEqual(firstHalfStockMean - stockJitterTolerance - FLOAT_EPSILON);

  // 3. 产耗收支不倒挂 + 前后半段自身稳态无衰减
  expect(
    series.produced.mean,
    `${series.itemId}: mean produced=${series.produced.mean.toFixed(2)} < consumed=${series.consumed.mean.toFixed(2)} * ${(1 - balanceToleranceRatio).toFixed(3)}`,
  ).toBeGreaterThanOrEqual(series.consumed.mean * (1 - balanceToleranceRatio) - FLOAT_EPSILON);

  for (const field of ["producedPerMinute", "consumedPerMinute"] as const) {
    const overallMean = field === "producedPerMinute" ? series.produced.mean : series.consumed.mean;
    if (overallMean <= FLOAT_EPSILON) {
      continue;
    }
    const half1Mean = summarizeNumbers(firstHalf.map((point) => point[field])).mean;
    const half2Mean = summarizeNumbers(secondHalf.map((point) => point[field])).mean;
    const driftRatio = Math.abs(half2Mean - half1Mean) / overallMean;
    expect(
      driftRatio,
      `${series.itemId}: ${field} half-window drift=${(driftRatio * 100).toFixed(2)}% (half1=${half1Mean.toFixed(2)}, half2=${half2Mean.toFixed(2)}) exceeds ${(maxHalfDriftRatio * 100).toFixed(1)}%`,
    ).toBeLessThanOrEqual(maxHalfDriftRatio + FLOAT_EPSILON);
  }

  // 4. 可选：若提供预期标称值，按全窗口均值校验
  if (options.expectedProduced !== undefined) {
    const minAllowed = options.expectedProduced * (1 - rateToleranceRatio) - FLOAT_EPSILON;
    const maxAllowed = options.expectedProduced * (1 + rateToleranceRatio) + FLOAT_EPSILON;
    expect(
      series.produced.mean,
      `${series.itemId}: mean produced=${series.produced.mean.toFixed(2)}, expected ${options.expectedProduced} ± ${(rateToleranceRatio * 100).toFixed(1)}%`,
    ).toBeGreaterThanOrEqual(minAllowed);
    expect(
      series.produced.mean,
      `${series.itemId}: mean produced=${series.produced.mean.toFixed(2)}, expected ${options.expectedProduced} ± ${(rateToleranceRatio * 100).toFixed(1)}%`,
    ).toBeLessThanOrEqual(maxAllowed);
  }
  if (options.expectedConsumed !== undefined) {
    const minAllowed = options.expectedConsumed * (1 - rateToleranceRatio) - FLOAT_EPSILON;
    const maxAllowed = options.expectedConsumed * (1 + rateToleranceRatio) + FLOAT_EPSILON;
    expect(
      series.consumed.mean,
      `${series.itemId}: mean consumed=${series.consumed.mean.toFixed(2)}, expected ${options.expectedConsumed} ± ${(rateToleranceRatio * 100).toFixed(1)}%`,
    ).toBeGreaterThanOrEqual(minAllowed);
    expect(
      series.consumed.mean,
      `${series.itemId}: mean consumed=${series.consumed.mean.toFixed(2)}, expected ${options.expectedConsumed} ± ${(rateToleranceRatio * 100).toFixed(1)}%`,
    ).toBeLessThanOrEqual(maxAllowed);
  }

  return series;
}

export function assertMinimumProductionAndBalance(
  series: WarehouseItemSeriesSummary,
  options: {
    readonly minProduced: number;
    readonly minConsumed?: number;
    readonly stockJitterTolerance?: number;
  },
): WarehouseItemSeriesSummary {
  expect(series.points.length, `${series.itemId}: expected non-empty sample points`).toBeGreaterThan(0);
  const stockJitterTolerance = options.stockJitterTolerance ?? 5;
  for (const point of series.points) {
    expect(
      point.producedPerMinute,
      `${series.itemId} at minute ${point.minute}: producedPerMinute=${point.producedPerMinute}, expected >= ${options.minProduced}`,
    ).toBeGreaterThanOrEqual(options.minProduced - FLOAT_EPSILON);
    if (options.minConsumed !== undefined) {
      expect(
        point.consumedPerMinute,
        `${series.itemId} at minute ${point.minute}: consumedPerMinute=${point.consumedPerMinute}, expected >= ${options.minConsumed}`,
      ).toBeGreaterThanOrEqual(options.minConsumed - FLOAT_EPSILON);
    }
  }
  expect(
    series.warehouse.netDelta,
    `${series.itemId}: warehouse netDelta=${series.warehouse.netDelta} (${series.warehouse.start} -> ${series.warehouse.end}) < -${stockJitterTolerance}`,
  ).toBeGreaterThanOrEqual(-stockJitterTolerance - FLOAT_EPSILON);
  return series;
}

export function assertNetStockIncrease(
  series: WarehouseItemSeriesSummary,
  options: {
    readonly minNetDelta?: number;
    /** 若提供地区仓库上限，当物品全程维持接近满仓（持续爆仓）且均产 >= 均耗时亦视为通过 */
    readonly warehouseCapacity?: number;
    readonly fullStockTolerance?: number;
  } = {},
): WarehouseItemSeriesSummary {
  expect(series.points.length, `${series.itemId}: expected non-empty sample points`).toBeGreaterThan(0);
  const minNetDelta = options.minNetDelta ?? 1;
  const fullStockTolerance = options.fullStockTolerance ?? 100;
  const isSustainedFullStock = options.warehouseCapacity !== undefined
    && series.warehouse.min >= options.warehouseCapacity - fullStockTolerance
    && series.produced.mean >= series.consumed.mean - FLOAT_EPSILON;
  if (isSustainedFullStock) {
    return series;
  }
  expect(
    series.warehouse.netDelta,
    `${series.itemId}: warehouse netDelta=${series.warehouse.netDelta} (${series.warehouse.start} -> ${series.warehouse.end}), expected >= ${minNetDelta}`,
  ).toBeGreaterThanOrEqual(minNetDelta);
  return series;
}

export function assertConsumptionRate(
  series: WarehouseItemSeriesSummary,
  options: {
    readonly expectedConsumed: number;
    readonly toleranceRatio?: number;
  },
): WarehouseItemSeriesSummary {
  expect(series.points.length, `${series.itemId}: expected non-empty sample points`).toBeGreaterThan(0);
  const toleranceRatio = options.toleranceRatio ?? 0;
  if (!Number.isFinite(toleranceRatio) || toleranceRatio < 0) {
    throw new Error(`Invalid toleranceRatio: ${toleranceRatio}`);
  }
  assertRateBounds(
    series,
    "consumedPerMinute",
    options.expectedConsumed,
    toleranceRatio,
  );
  return series;
}

export function assertStableItemFlow(
  series: WarehouseItemSeriesSummary,
  options: {
    readonly maxProducedDelta?: number;
    readonly maxConsumedDelta?: number;
  } = {},
): StableItemFlowSummary {
  expect(series.points.length, `${series.itemId}: expected non-empty sample points`).toBeGreaterThan(0);
  const maxProducedDelta = options.maxProducedDelta ?? 0;
  const maxConsumedDelta = options.maxConsumedDelta ?? 0;
  const producedDelta = series.produced.max - series.produced.min;
  const consumedDelta = series.consumed.max - series.consumed.min;

  expect(
    producedDelta,
    `${series.itemId}: producedPerMinute range [${series.produced.min}, ${series.produced.max}] delta=${producedDelta} exceeds ${maxProducedDelta}`,
  ).toBeLessThanOrEqual(maxProducedDelta + FLOAT_EPSILON);
  expect(
    consumedDelta,
    `${series.itemId}: consumedPerMinute range [${series.consumed.min}, ${series.consumed.max}] delta=${consumedDelta} exceeds ${maxConsumedDelta}`,
  ).toBeLessThanOrEqual(maxConsumedDelta + FLOAT_EPSILON);

  return {
    itemId: series.itemId,
    sampleCount: series.points.length,
    producedMin: series.produced.min,
    producedMax: series.produced.max,
    producedMean: series.produced.mean,
    consumedMin: series.consumed.min,
    consumedMax: series.consumed.max,
    consumedMean: series.consumed.mean,
    warehouseStart: series.warehouse.start,
    warehouseEnd: series.warehouse.end,
    warehouseMin: series.warehouse.min,
    warehouseMax: series.warehouse.max,
  };
}

function assertRateBounds(
  series: WarehouseItemSeriesSummary,
  field: "producedPerMinute" | "consumedPerMinute",
  expected: number,
  toleranceRatio: number,
): void {
  const minAllowed = expected * (1 - toleranceRatio) - FLOAT_EPSILON;
  const maxAllowed = expected * (1 + toleranceRatio) + FLOAT_EPSILON;
  for (const point of series.points) {
    const actual = point[field];
    const message = `${series.itemId} at minute ${point.minute}: ${field}=${actual}, expected ${expected} ± ${(toleranceRatio * 100).toFixed(1)}%`;
    expect(actual, message).toBeGreaterThanOrEqual(minAllowed);
    expect(actual, message).toBeLessThanOrEqual(maxAllowed);
  }
}

function summarizeNumbers(values: readonly number[]): NumericRangeSummary {
  if (values.length === 0) {
    return { min: 0, max: 0, mean: 0 };
  }
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  let sum = 0;
  for (const value of values) {
    if (value < min) min = value;
    if (value > max) max = value;
    sum += value;
  }
  return {
    min,
    max,
    mean: sum / values.length,
  };
}

function resolveVersionResourceFilePath(versionIdOrPath: string): string {
  const trimmed = versionIdOrPath.trim();
  if (trimmed === "") {
    throw new Error("Version resource id or path must not be empty.");
  }
  if (trimmed.endsWith(".json") || trimmed.includes("/") || trimmed.includes("\\")) {
    return resolve(trimmed);
  }
  const versionId = trimmed.startsWith(VERSION_RESOURCE_PREFIX)
    ? trimmed.slice(VERSION_RESOURCE_PREFIX.length)
    : trimmed;
  return resolve(VERSION_RESOURCE_DIRECTORY, `${versionId}.json`);
}

function validateMeasurementWindow(window: RegionalMeasurementWindow): {
  readonly startMinute: number;
  readonly durationMinutes: number;
  readonly sampleIntervalMinutes: number;
} {
  const sampleIntervalMinutes = window.sampleIntervalMinutes ?? 1;
  if (!Number.isSafeInteger(window.startMinute) || window.startMinute < 0) {
    throw new Error(`Measurement startMinute must be non-negative integer; received ${window.startMinute}.`);
  }
  if (!Number.isSafeInteger(window.durationMinutes) || window.durationMinutes <= 0) {
    throw new Error(`Measurement durationMinutes must be positive integer; received ${window.durationMinutes}.`);
  }
  if (!Number.isSafeInteger(sampleIntervalMinutes) || sampleIntervalMinutes <= 0) {
    throw new Error(`Measurement sampleIntervalMinutes must be positive integer; received ${sampleIntervalMinutes}.`);
  }
  if (window.durationMinutes % sampleIntervalMinutes !== 0) {
    throw new Error(
      `Measurement durationMinutes (${window.durationMinutes}) must be divisible by sampleIntervalMinutes (${sampleIntervalMinutes}).`,
    );
  }
  return {
    startMinute: window.startMinute,
    durationMinutes: window.durationMinutes,
    sampleIntervalMinutes,
  };
}

function groupStockActionsByMinute(
  actions: readonly RegionalStockAction[],
  endMinute: number,
  regionTag: string,
  capacityEnabled: boolean,
): Map<number, RegionalStockAction[]> {
  const map = new Map<number, RegionalStockAction[]>();
  if (actions.length > 0 && (!capacityEnabled || getRegionalWarehouseItemCapacity(regionTag) === null)) {
    throw new Error(
      `Stock actions require enableRegionalWarehouseCapacity=true for a region with finite capacity (received ${regionTag}).`,
    );
  }
  for (const action of actions) {
    if (!Number.isSafeInteger(action.atMinute) || action.atMinute < 0 || action.atMinute > endMinute) {
      throw new Error(`Stock action atMinute (${action.atMinute}) must be integer in [0, ${endMinute}].`);
    }
    const list = map.get(action.atMinute) ?? [];
    list.push(action);
    map.set(action.atMinute, list);
  }
  return map;
}

function cloneWarehouseStatsItems(
  items: Readonly<Record<string, WarehouseItemStatsReadModel>>,
): Record<string, WarehouseItemStatsReadModel> {
  return Object.fromEntries(
    Object.entries(items).map(([itemId, stats]) => [itemId, { ...stats }]),
  );
}

async function waitForDeadline<T>(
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
