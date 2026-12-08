import { describe, expect, it } from "vitest";

import { createRegistryContract } from "@/registry";
import { BLUEPRINT_SIMULATION_ENGINE_KINDS } from "../blueprint-runner";
import { loadBlueprintFromFile } from "../blueprint-test-helpers";
import {
  assertConsumptionRate,
  assertMinimumProductionAndBalance,
  assertNetStockIncrease,
  assertProbabilisticItemStability,
  assertSteadyProductionAndConsumption,
  loadRegionalVersionResources,
  readRegionalBlueprintSoak,
  resolveRegionalNaturalResourceOreIds,
  runStagedRegionalBlueprintSimulation,
  summarizeWarehouseItemSeries,
} from "../regional-production-audit";

const MAIN_BASE_BLUEPRINT_PATH = "public/blueprints/v1.7-wuling-ultimate-protocol-core.json";
const YINGLONG_PASS_BLUEPRINT_PATH = "public/blueprints/v1.7-wuling-ultimate-yinglong-pass.json";
const OLD_DAM_BLUEPRINT_PATH = "public/blueprints/v1.7-wuling-ultimate-old-dam.json";

const MAIN_BASE_ID = "wuling_protocol_core";
const YINGLONG_PASS_BASE_ID = "stm_hongs_3";
const OLD_DAM_BASE_ID = "wuling_old_dam_construction_site";

const MEASUREMENT_START_MINUTE = 70;
const MEASUREMENT_DURATION_MINUTES = 60;
const EXPECTED_SAMPLE_COUNT = MEASUREMENT_DURATION_MINUTES + 1;
const TEST_TIMEOUT_MS = 1_800_000;
const SIMULATION_DEADLINE_MS = 1_700_000;
const SOAK = readRegionalBlueprintSoak();

const FINITE_GAS_LIMITS = [
  { itemId: "item_gas_inert", label: "惰气", maxProducedPerMinute: 200 },
  { itemId: "item_gas_xiranite", label: "息壤气", maxProducedPerMinute: 340 },
] as const;

const ORE_CONSUMPTION_TARGETS = [
  { itemId: "item_copper_ore", label: "赤铜矿", expectedConsumed: 600, toleranceRatio: 0.1 },
] as const;

// 统一地区仓库下旧水坝固相转化机可满产 30/min（全图 510/min >= 496/min），允许高于标称产出且不亏仓
const MINIMUM_PRODUCTION_TARGETS = [
  { itemId: "item_xiranite_powder", label: "息壤", minProduced: 496 },
  { itemId: "item_proc_battery_6", label: "高容武陵电池", minProduced: 5, expectedConsumed: 3 },
  { itemId: "item_copper_xiranite_ming", label: "铜封明壤元件", minProduced: 5 },
  { itemId: "item_copper_xiranite_hui", label: "铜封重装组件", minProduced: 5 },
  { itemId: "item_copper_bright_cube", label: "辉铜能量块", minProduced: 10 },
] as const;

const STEADY_GRADUATION_TARGETS = [
  { itemId: "item_xiranite_enr_powder", label: "重息壤", expectedProduced: 60, expectedConsumed: 14 },
  { itemId: "item_bottled_rec_hp_5", label: "优质芽针针剂", expectedProduced: 1, expectedConsumed: 0 },
  { itemId: "item_equip_script_4_3", label: "灼铜装备原件", expectedProduced: 1, expectedConsumed: 0 },
] as const;

const PROBABILISTIC_TARGETS = [
  { itemId: "item_xiranite_ming", label: "明状息壤", expectedProduced: 180, expectedConsumed: 180 },
  { itemId: "item_xiranite_hui", label: "晦状息壤", expectedProduced: 150, expectedConsumed: 150 },
  { itemId: "item_copper_ming", label: "明状赤铜", expectedProduced: 210, expectedConsumed: 210 },
  { itemId: "item_copper_hui", label: "晦状赤铜", expectedProduced: 250, expectedConsumed: 250 },
] as const;

const NET_INCREASE_ITEMS = [
  { itemId: "item_copper_enr_cmpt", label: "赫铜零件" },
  { itemId: "item_copper_enr2_cmpt", label: "灼铜零件" },
] as const;

describe.each(BLUEPRINT_SIMULATION_ENGINE_KINDS)(
  "武陵 1.7 终极多基地协同产耗验证 [%s]",
  (engineKind) => {
    it(
      "主基地 + 应龙关 + 旧水坝 130 分钟分阶段仿真产耗与概率波动稳定达标",
      { timeout: SOAK === undefined ? TEST_TIMEOUT_MS : 0 },
      async () => {
        const registry = createRegistryContract();
        const versionResources = loadRegionalVersionResources("wuling-1.7");
        const oreIds = resolveRegionalNaturalResourceOreIds(registry, versionResources.resources);
        expect(oreIds).toEqual([
          "item_originium_ore",
          "item_iron_ore",
          "item_copper_ore",
        ]);

        const mainBase = loadBlueprintFromFile(MAIN_BASE_BLUEPRINT_PATH);
        const yinglongPass = loadBlueprintFromFile(YINGLONG_PASS_BLUEPRINT_PATH);
        const oldDam = loadBlueprintFromFile(OLD_DAM_BLUEPRINT_PATH);

        const report = await runStagedRegionalBlueprintSimulation({
          name: "wuling-1.7-ultimate-multi-base",
          regionTag: versionResources.regionTag,
          currentBaseId: MAIN_BASE_ID,
          placementsByBaseId: {
            [MAIN_BASE_ID]: [{ blueprint: mainBase }],
            [YINGLONG_PASS_BASE_ID]: [{ blueprint: yinglongPass }],
            [OLD_DAM_BASE_ID]: [{ blueprint: oldDam }],
          },
          regionalResources: versionResources.resources,
          enableRegionalWarehouseCapacity: true,
          stockActions: [
            { atMinute: 0, action: "fill", itemIds: oreIds },
            { atMinute: 60, action: "fill", itemIds: ["item_xiranite_powder"] },
          ],
          measurement: {
            startMinute: MEASUREMENT_START_MINUTE,
            durationMinutes: MEASUREMENT_DURATION_MINUTES,
            sampleIntervalMinutes: 1,
          },
          timeoutMs: SIMULATION_DEADLINE_MS,
          soak: SOAK,
          registry,
          engineKind,
        });

        expect(report.baseIds).toEqual(
          expect.arrayContaining([MAIN_BASE_ID, YINGLONG_PASS_BASE_ID, OLD_DAM_BASE_ID]),
        );
        expect(report.samples).toHaveLength(EXPECTED_SAMPLE_COUNT);
        expect(report.samples[0]?.minute).toBe(MEASUREMENT_START_MINUTE);
        expect(report.samples.at(-1)?.minute).toBe(
          MEASUREMENT_START_MINUTE + MEASUREMENT_DURATION_MINUTES,
        );
        expect(report.samples.every((sample) => sample.statsWindowReady)).toBe(true);

        const gasSeriesList = FINITE_GAS_LIMITS.map((entry) => ({
          ...entry,
          series: summarizeWarehouseItemSeries(report.samples, entry.itemId),
        }));
        const oreConsumptionSeriesList = ORE_CONSUMPTION_TARGETS.map((entry) => ({
          ...entry,
          series: summarizeWarehouseItemSeries(report.samples, entry.itemId),
        }));
        const minimumProductionSeriesList = MINIMUM_PRODUCTION_TARGETS.map((target) => ({
          ...target,
          series: summarizeWarehouseItemSeries(report.samples, target.itemId),
        }));
        const graduationSeriesList = STEADY_GRADUATION_TARGETS.map((target) => ({
          ...target,
          series: summarizeWarehouseItemSeries(report.samples, target.itemId),
        }));
        const probabilisticSeriesList = PROBABILISTIC_TARGETS.map((target) => ({
          ...target,
          series: summarizeWarehouseItemSeries(report.samples, target.itemId),
        }));
        const netIncreaseSeriesList = NET_INCREASE_ITEMS.map((entry) => ({
          ...entry,
          series: summarizeWarehouseItemSeries(report.samples, entry.itemId),
        }));
        const liquidXiraniteSeries = summarizeWarehouseItemSeries(report.samples, "item_liquid_xiranite");

        console.log(
          [
            `[wuling-1.7-ultimate] 耗时=${report.elapsedMs.toFixed(0)}ms, 采样点=${report.samples.length}`,
            "--- 观测参考 ---",
            `  液化息壤(item_liquid_xiranite): 产=[${liquidXiraniteSeries.produced.min}, ${liquidXiraniteSeries.produced.max}] mean=${liquidXiraniteSeries.produced.mean.toFixed(2)}, 耗=[${liquidXiraniteSeries.consumed.min}, ${liquidXiraniteSeries.consumed.max}] mean=${liquidXiraniteSeries.consumed.mean.toFixed(2)}, 仓=${liquidXiraniteSeries.warehouse.start}->${liquidXiraniteSeries.warehouse.end}`,
            "--- 地区有限气体 ---",
            ...gasSeriesList.map(({ label, series }) =>
              `  ${label}(${series.itemId}): 产=[${series.produced.min}, ${series.produced.max}] mean=${series.produced.mean.toFixed(2)}, 耗=[${series.consumed.min}, ${series.consumed.max}] mean=${series.consumed.mean.toFixed(2)}, 仓=${series.warehouse.start}->${series.warehouse.end}`,
            ),
            "--- 矿石消耗 ---",
            ...oreConsumptionSeriesList.map(({ label, series }) =>
              `  ${label}(${series.itemId}): 产=[${series.produced.min}, ${series.produced.max}] mean=${series.produced.mean.toFixed(2)}, 耗=[${series.consumed.min}, ${series.consumed.max}] mean=${series.consumed.mean.toFixed(2)}, 仓=${series.warehouse.start}->${series.warehouse.end}`,
            ),
            "--- 下限达标产物 ---",
            ...minimumProductionSeriesList.map(({ label, series }) =>
              `  ${label}(${series.itemId}): 产=[${series.produced.min}, ${series.produced.max}] mean=${series.produced.mean.toFixed(2)}, 耗=[${series.consumed.min}, ${series.consumed.max}] mean=${series.consumed.mean.toFixed(2)}, 仓=${series.warehouse.start}->${series.warehouse.end} (净=${series.warehouse.netDelta})`,
            ),
            "--- 精确毕业产物 ---",
            ...graduationSeriesList.map(({ label, series }) =>
              `  ${label}(${series.itemId}): 产=[${series.produced.min}, ${series.produced.max}] mean=${series.produced.mean.toFixed(2)}, 耗=[${series.consumed.min}, ${series.consumed.max}] mean=${series.consumed.mean.toFixed(2)}, 仓=${series.warehouse.start}->${series.warehouse.end}`,
            ),
            "--- 概率产出产物 ---",
            ...probabilisticSeriesList.map(({ label, series }) =>
              `  ${label}(${series.itemId}): 产=[${series.produced.min}, ${series.produced.max}] mean=${series.produced.mean.toFixed(2)}, 耗=[${series.consumed.min}, ${series.consumed.max}] mean=${series.consumed.mean.toFixed(2)}, 减仓=${series.decreasingMinuteCount}/${series.intervalCount} (${(series.decreasingMinuteRatio * 100).toFixed(2)}%), 仓=${series.warehouse.start}->${series.warehouse.end}`,
            ),
            "--- 净增物品汇总 ---",
            ...netIncreaseSeriesList.map(({ label, series }) =>
              `  ${label}(${series.itemId}): 产=${series.produced.mean.toFixed(2)} [${series.produced.min}, ${series.produced.max}], 耗=${series.consumed.mean.toFixed(2)} [${series.consumed.min}, ${series.consumed.max}], 仓=${series.warehouse.start}->${series.warehouse.end} (净增=${series.warehouse.netDelta})`,
            ),
          ].join("\n"),
        );

        for (const { label, maxProducedPerMinute, series } of gasSeriesList) {
          expect(
            series.consumed.min,
            `${label} (${series.itemId}) 应存在持续真实消耗`,
          ).toBeGreaterThan(0);
          expect(
            series.produced.max,
            `${label} (${series.itemId}) 产出不得超过地区上限 ${maxProducedPerMinute}/min`,
          ).toBeLessThanOrEqual(maxProducedPerMinute);
        }

        for (const { expectedConsumed, toleranceRatio, series } of oreConsumptionSeriesList) {
          assertConsumptionRate(series, {
            expectedConsumed,
            toleranceRatio,
          });
        }

        for (const target of minimumProductionSeriesList) {
          assertMinimumProductionAndBalance(target.series, {
            minProduced: target.minProduced,
          });
          if ("expectedConsumed" in target) {
            assertConsumptionRate(target.series, {
              expectedConsumed: target.expectedConsumed,
              toleranceRatio: 0,
            });
          }
        }

        for (const { expectedProduced, expectedConsumed, series } of graduationSeriesList) {
          assertSteadyProductionAndConsumption(series, {
            expectedProduced,
            expectedConsumed,
            toleranceRatio: 0,
          });
        }

        for (const { expectedProduced, expectedConsumed, series } of probabilisticSeriesList) {
          assertProbabilisticItemStability(series, {
            expectedProduced,
            expectedConsumed,
            rateToleranceRatio: 0.1,
            minWarehouseCount: 1,
            stockJitterTolerance: 5,
            balanceToleranceRatio: 0.01,
            maxHalfDriftRatio: 0.1,
          });
        }

        for (const { series } of netIncreaseSeriesList) {
          assertNetStockIncrease(series);
        }
      },
    );
  },
);
