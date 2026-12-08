import { describe, expect, it } from "vitest";

import { createRegistryContract } from "@/registry";
import { getRegionalWarehouseItemCapacity } from "@/shared/regional-warehouse-capacity";
import { BLUEPRINT_SIMULATION_ENGINE_KINDS } from "../blueprint-runner";
import { loadBlueprintFromFile } from "../blueprint-test-helpers";
import {
  assertMinimumProductionAndBalance,
  assertNetStockIncrease,
  assertSteadyProductionAndConsumption,
  loadRegionalVersionResources,
  readRegionalBlueprintSoak,
  resolveRegionalNaturalResourceOreIds,
  runStagedRegionalBlueprintSimulation,
  summarizeWarehouseItemSeries,
} from "../regional-production-audit";

const PROTOCOL_CORE_BLUEPRINT_PATH = "public/blueprints/v1.7-bio-wuling-protocol-core.json";
const TIANWANGPING_BLUEPRINT_PATH = "public/blueprints/v1.7-bio-wuling-tianwangping-aid.json";
const YINGLONG_PASS_BLUEPRINT_PATH = "public/blueprints/v1.7-bio-wuling-yinglong-pass.json";
const OLD_DAM_BLUEPRINT_PATH = "public/blueprints/v1.7-bio-wuling-old-dam.json";

const PROTOCOL_CORE_BASE_ID = "wuling_protocol_core";
const TIANWANGPING_BASE_ID = "wuling_tianwangping_aid";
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

const STEADY_GRADUATION_TARGETS = [
  { itemId: "item_xiranite_enr_powder", label: "重息壤", expectedProduced: 60, expectedConsumed: 14 },
  { itemId: "item_proc_battery_6", label: "高容武陵电池", expectedProduced: 6, expectedConsumed: 3 },
  { itemId: "item_bottled_rec_hp_5", label: "优质芽针针剂", expectedProduced: 6, expectedConsumed: 0 },
  { itemId: "item_equip_script_4_3", label: "灼铜装备原件", expectedProduced: 1, expectedConsumed: 0 },
] as const;

const MINIMUM_PRODUCTION_TARGETS = [
  { itemId: "item_copper_enr2_cmpt", label: "灼铜零件", minProduced: 12 },
  { itemId: "item_proc_battery_5", label: "中容武陵电池", minProduced: 6 },
  { itemId: "item_copper_xiranite_ming", label: "铜封明壤元件", minProduced: 5 },
  { itemId: "item_copper_xiranite_hui", label: "铜封重装组件", minProduced: 5 },
  { itemId: "item_copper_bright_cube", label: "辉铜能量块", minProduced: 10 },
] as const;

const NET_INCREASE_ITEMS = [
  { itemId: "item_xiranite_powder", label: "息壤" },
] as const;

describe.each(BLUEPRINT_SIMULATION_ENGINE_KINDS)(
  "Bio-Hazard 武陵 1.7 毕业多基地协同产耗验证 [%s]",
  (engineKind) => {
    it(
      "武陵城 + 景玉谷 + 应龙关 + 旧水坝 130 分钟分阶段仿真产耗达标",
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

        const protocolCore = loadBlueprintFromFile(PROTOCOL_CORE_BLUEPRINT_PATH);
        const tianwangping = loadBlueprintFromFile(TIANWANGPING_BLUEPRINT_PATH);
        const yinglongPass = loadBlueprintFromFile(YINGLONG_PASS_BLUEPRINT_PATH);
        const oldDam = loadBlueprintFromFile(OLD_DAM_BLUEPRINT_PATH);

        const report = await runStagedRegionalBlueprintSimulation({
          name: "bio-wuling-1.7-ultimate-multi-base",
          regionTag: versionResources.regionTag,
          currentBaseId: PROTOCOL_CORE_BASE_ID,
          placementsByBaseId: {
            [PROTOCOL_CORE_BASE_ID]: [{ blueprint: protocolCore }],
            [TIANWANGPING_BASE_ID]: [{ blueprint: tianwangping }],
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
          expect.arrayContaining([
            PROTOCOL_CORE_BASE_ID,
            TIANWANGPING_BASE_ID,
            YINGLONG_PASS_BASE_ID,
            OLD_DAM_BASE_ID,
          ]),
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
        const graduationSeriesList = STEADY_GRADUATION_TARGETS.map((target) => ({
          ...target,
          series: summarizeWarehouseItemSeries(report.samples, target.itemId),
        }));
        const minimumProductionSeriesList = MINIMUM_PRODUCTION_TARGETS.map((target) => ({
          ...target,
          series: summarizeWarehouseItemSeries(report.samples, target.itemId),
        }));
        const netIncreaseSeriesList = NET_INCREASE_ITEMS.map((entry) => ({
          ...entry,
          series: summarizeWarehouseItemSeries(report.samples, entry.itemId),
        }));

        console.log(
          [
            `[bio-wuling-1.7-ultimate] 耗时=${report.elapsedMs.toFixed(0)}ms, 采样点=${report.samples.length}`,
            "--- 地区有限气体 ---",
            ...gasSeriesList.map(({ label, series }) =>
              `  ${label}(${series.itemId}): 产=[${series.produced.min}, ${series.produced.max}] mean=${series.produced.mean.toFixed(2)}, 耗=[${series.consumed.min}, ${series.consumed.max}] mean=${series.consumed.mean.toFixed(2)}, 仓=${series.warehouse.start}->${series.warehouse.end}`,
            ),
            "--- 精确毕业产物 ---",
            ...graduationSeriesList.map(({ label, series }) =>
              `  ${label}(${series.itemId}): 产=[${series.produced.min}, ${series.produced.max}] mean=${series.produced.mean.toFixed(2)}, 耗=[${series.consumed.min}, ${series.consumed.max}] mean=${series.consumed.mean.toFixed(2)}, 仓=${series.warehouse.start}->${series.warehouse.end}`,
            ),
            "--- 下限达标产物 ---",
            ...minimumProductionSeriesList.map(({ label, series }) =>
              `  ${label}(${series.itemId}): 产=[${series.produced.min}, ${series.produced.max}] mean=${series.produced.mean.toFixed(2)}, 耗=[${series.consumed.min}, ${series.consumed.max}] mean=${series.consumed.mean.toFixed(2)}, 仓=${series.warehouse.start}->${series.warehouse.end} (净=${series.warehouse.netDelta})`,
            ),
            "--- 净增物品 ---",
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

        for (const { expectedProduced, expectedConsumed, series } of graduationSeriesList) {
          assertSteadyProductionAndConsumption(series, {
            expectedProduced,
            expectedConsumed,
            toleranceRatio: 0,
          });
        }

        for (const { minProduced, series } of minimumProductionSeriesList) {
          assertMinimumProductionAndBalance(series, {
            minProduced,
          });
        }

        const warehouseCapacity = getRegionalWarehouseItemCapacity(versionResources.regionTag) ?? undefined;
        for (const { series } of netIncreaseSeriesList) {
          assertNetStockIncrease(series, {
            ...(warehouseCapacity === undefined ? {} : { warehouseCapacity }),
          });
        }
      },
    );
  },
);
