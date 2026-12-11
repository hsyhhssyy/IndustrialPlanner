// @vitest-environment jsdom

import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { WarehouseStatsDialog } from "@/app/shell/dialogs/warehouse-stats-dialog";
import { BasePanel } from "@/app/shell/panels/base-panel";
import {
  advanceCompactWarehouseOrderState,
  buildWarehouseStatsEntries,
  COMPACT_REORDER_INTERVAL_MS,
  COMPACT_WAREHOUSE_MAX_ITEMS,
  compareWarehouseStatsEntry,
  createInitialCompactWarehouseOrderState,
  resolveCompactWarehouseEntries,
  useStabilizedCompactWarehouseEntries,
  type WarehouseStatsEntry,
} from "@/app/shell/shared/warehouse-stats-view";
import type { ItemDefinition } from "@/domain/registry/types/item-definition";
import type { WarehouseStatsReadModel } from "@/domain/simulation";
import { createNetworkRegistryContract } from "@/registry";
import { createSimulationHost } from "@/simulation/simulation-host";
import { createAppTestWorkspace, createEditorTestHost } from "@/tests/helpers/app-test-workspace";
import { changeTestValue, clickTestElement, mountTestComponent, settleTestDom } from "@/tests/helpers/react-test-dom";
import { createFakeIndexedDbFactory } from "@/tests/shared/fake-indexed-db";
import { createWorldDocumentFromBlueprint, loadBlueprintFromFile } from "@/tests/simulation/blueprint-test-helpers";

const WAREHOUSE_PINNED_ITEMS_KEY = "v3-warehouse-pinned-items";
const WULING = "武陵";
const FINITE_ITEM = "item_originium_ore";
const UNPRODUCED_ITEM = "item_proc_battery_1";
const SECOND_UNPRODUCED_ITEM = "item_iron_cmpt";
const CARBON_ITEM = "item_carbon_mtl";
const STABILIZED_CARBON_ITEM = "item_carbon_enr";
const CUSTOM_ITEM_UUID = "22222222-2222-4222-8222-222222222222";
const CUSTOM_ITEM = `custom:item:${CUSTOM_ITEM_UUID}`;
const CUSTOM_ITEM_NAME = "星海晶核";
const REGIONAL_SINGLE_BLUEPRINT =
  "src/tests/fixtures/blueprints/simulation/regional-resource-supply/scene-01-regional-resource-single-7396c6c1.schema7.json";
const PUMP_BLUEPRINT =
  "src/tests/fixtures/blueprints/simulation/dense-projection/scene-03-dense-v2-warehouse-stats-c45d5354.schema7.json";

function createWarehouseTestRegistry() {
  return createNetworkRegistryContract({
    formatVersion: 1,
    items: [{ uuid: CUSTOM_ITEM_UUID, name: CUSTOM_ITEM_NAME, phase: "solid" }],
    entities: [],
    recipes: [],
  });
}

function createTestItemDefinition(id: string, displayOrder: number): ItemDefinition {
  return {
    id,
    nameKey: `registry.item.${id}.name`,
    iconId: id,
    displayOrder,
    tags: [],
  };
}

function createStatsEntry(
  itemId: string,
  options: {
    readonly displayOrder?: number;
    readonly item?: ItemDefinition | null;
    readonly label?: string;
    readonly producedPerMinute?: number;
    readonly consumedPerMinute?: number;
    readonly warehouseCount?: number;
    readonly infinite?: boolean;
    readonly lastChangedTick?: number;
    readonly pinned?: boolean;
    readonly statsWindowReady?: boolean;
  } = {},
): WarehouseStatsEntry {
  const item = options.item !== undefined
    ? options.item
    : createTestItemDefinition(itemId, options.displayOrder ?? 100);
  return {
    itemId,
    item,
    label: options.label ?? itemId,
    iconSrc: `/icons/${itemId}.png`,
    producedPerMinute: options.producedPerMinute ?? 0,
    consumedPerMinute: options.consumedPerMinute ?? 0,
    warehouseCount: options.warehouseCount ?? 0,
    infinite: options.infinite ?? false,
    lastChangedTick: options.lastChangedTick ?? 0,
    pinned: options.pinned ?? false,
    statsWindowReady: options.statsWindowReady ?? true,
  };
}

function StabilizedCompactHarness({
  entries,
  active = true,
  resetKey,
  hasStats,
  reorderIntervalMs,
}: {
  readonly entries: readonly WarehouseStatsEntry[];
  readonly active?: boolean;
  readonly resetKey: string;
  readonly hasStats: boolean;
  readonly reorderIntervalMs?: number;
}) {
  const compactEntries = useStabilizedCompactWarehouseEntries({
    entries,
    active,
    resetKey,
    hasStats,
    reorderIntervalMs,
  });

  return (
    <ul data-testid="stabilized-compact-list">
      {compactEntries.map((entry) => (
        <li
          data-item-id={entry.itemId}
          data-pinned={entry.pinned ? "true" : "false"}
          key={entry.itemId}
        >
          {entry.itemId}:{entry.producedPerMinute}:{entry.warehouseCount}
        </li>
      ))}
    </ul>
  );
}

describe("仓库统计纯函数与方案 A 防抖排序", () => {
  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("buildWarehouseStatsEntries 支持 recorded、recorded-and-pinned 与 all-items 三种 scope", () => {
    const { app } = createAppTestWorkspace();
    try {
      const totalRegisteredItems = app.workspace.registry.itemDefinitions.length;
      const stats: WarehouseStatsReadModel = {
        statsWindowReady: true,
        items: {
          [FINITE_ITEM]: {
            producedPerMinute: 60,
            consumedPerMinute: 12,
            warehouseCount: 320,
            infinite: false,
            lastChangedTick: 400,
          },
          unknown_recorded_item: {
            producedPerMinute: 5,
            consumedPerMinute: 0,
            warehouseCount: 15,
            infinite: false,
            lastChangedTick: 250,
          },
        },
      };

      // 1. 默认 recorded 范围
      expect(buildWarehouseStatsEntries({
        appHost: app,
        stats: null,
        pinnedItemIds: [UNPRODUCED_ITEM],
      })).toEqual([]);
      expect(buildWarehouseStatsEntries({
        appHost: app,
        stats: null,
        pinnedItemIds: [UNPRODUCED_ITEM],
        scope: "recorded",
      })).toEqual([]);

      const recordedEntries = buildWarehouseStatsEntries({
        appHost: app,
        stats,
        pinnedItemIds: [FINITE_ITEM, UNPRODUCED_ITEM],
        scope: "recorded",
      });
      expect(recordedEntries.map((entry) => entry.itemId)).toEqual([FINITE_ITEM, "unknown_recorded_item"]);
      expect(recordedEntries[0]).toMatchObject({
        itemId: FINITE_ITEM,
        producedPerMinute: 60,
        consumedPerMinute: 12,
        warehouseCount: 320,
        infinite: false,
        lastChangedTick: 400,
        pinned: true,
        statsWindowReady: true,
      });
      expect(recordedEntries[1]).toMatchObject({
        itemId: "unknown_recorded_item",
        item: null,
        label: "unknown_recorded_item",
        pinned: false,
      });

      // 2. recorded-and-pinned 范围
      expect(buildWarehouseStatsEntries({
        appHost: app,
        stats: null,
        pinnedItemIds: [],
        scope: "recorded-and-pinned",
      })).toEqual([]);

      const unsimulatedPinned = buildWarehouseStatsEntries({
        appHost: app,
        stats: null,
        pinnedItemIds: [UNPRODUCED_ITEM, FINITE_ITEM],
        scope: "recorded-and-pinned",
      });
      expect(unsimulatedPinned.map((entry) => entry.itemId)).toEqual([FINITE_ITEM, UNPRODUCED_ITEM]);
      expect(unsimulatedPinned.every((entry) =>
        entry.pinned
        && entry.producedPerMinute === 0
        && entry.consumedPerMinute === 0
        && entry.warehouseCount === 0
        && entry.infinite === false
        && entry.lastChangedTick === 0
        && entry.statsWindowReady === false,
      )).toBe(true);

      const runningPinned = buildWarehouseStatsEntries({
        appHost: app,
        stats,
        pinnedItemIds: [UNPRODUCED_ITEM, FINITE_ITEM],
        scope: "recorded-and-pinned",
      });
      expect(runningPinned.map((entry) => entry.itemId)).toEqual([
        FINITE_ITEM,
        UNPRODUCED_ITEM,
        "unknown_recorded_item",
      ]);
      expect(runningPinned[0]).toMatchObject({
        itemId: FINITE_ITEM,
        pinned: true,
        producedPerMinute: 60,
        warehouseCount: 320,
      });
      expect(runningPinned[1]).toMatchObject({
        itemId: UNPRODUCED_ITEM,
        pinned: true,
        producedPerMinute: 0,
        consumedPerMinute: 0,
        warehouseCount: 0,
        lastChangedTick: 0,
        statsWindowReady: true,
      });
      expect(runningPinned[2]).toMatchObject({
        itemId: "unknown_recorded_item",
        pinned: false,
        producedPerMinute: 5,
      });

      // 3. all-items 范围
      const allItemsNullStats = buildWarehouseStatsEntries({
        appHost: app,
        stats: null,
        pinnedItemIds: [UNPRODUCED_ITEM],
        scope: "all-items",
      });
      expect(allItemsNullStats).toHaveLength(totalRegisteredItems);
      expect(allItemsNullStats.find((entry) => entry.itemId === UNPRODUCED_ITEM)).toMatchObject({
        pinned: true,
        producedPerMinute: 0,
        consumedPerMinute: 0,
        warehouseCount: 0,
        statsWindowReady: false,
      });
      expect(allItemsNullStats.find((entry) => entry.itemId === FINITE_ITEM)).toMatchObject({
        pinned: false,
        producedPerMinute: 0,
        warehouseCount: 0,
        statsWindowReady: false,
      });

      const allItemsWithStats = buildWarehouseStatsEntries({
        appHost: app,
        stats,
        pinnedItemIds: [UNPRODUCED_ITEM, "unknown_pinned_item"],
        scope: "all-items",
      });
      expect(allItemsWithStats).toHaveLength(totalRegisteredItems + 2);
      expect(allItemsWithStats.find((entry) => entry.itemId === FINITE_ITEM)).toMatchObject({
        producedPerMinute: 60,
        consumedPerMinute: 12,
        warehouseCount: 320,
        pinned: false,
      });
      expect(allItemsWithStats.find((entry) => entry.itemId === UNPRODUCED_ITEM)).toMatchObject({
        producedPerMinute: 0,
        warehouseCount: 0,
        pinned: true,
        statsWindowReady: true,
      });
      expect(allItemsWithStats.find((entry) => entry.itemId === "unknown_recorded_item")).toMatchObject({
        item: null,
        label: "unknown_recorded_item",
        producedPerMinute: 5,
      });
      expect(allItemsWithStats.find((entry) => entry.itemId === "unknown_pinned_item")).toMatchObject({
        item: null,
        label: "unknown_pinned_item",
        pinned: true,
        producedPerMinute: 0,
      });
    } finally {
      app.dispose();
    }
  });

  it("compareWarehouseStatsEntry 不以 pinned 为第一排序键，严格按 displayOrder → itemId 升序", () => {
    const unorderedEntries = [
      createStatsEntry("item_z", { displayOrder: 20, pinned: true }),
      createStatsEntry("item_b", { displayOrder: 10, pinned: false }),
      createStatsEntry("item_a", { displayOrder: 10, pinned: false }),
      createStatsEntry("item_c", { displayOrder: 10, pinned: true }),
      createStatsEntry("unknown_b", { item: null, pinned: true }),
      createStatsEntry("unknown_a", { item: null, pinned: false }),
    ];

    const sorted = [...unorderedEntries].sort(compareWarehouseStatsEntry);
    expect(sorted.map((entry) => entry.itemId)).toEqual([
      "item_a",
      "item_b",
      "item_c",
      "item_z",
      "unknown_a",
      "unknown_b",
    ]);

    expect(compareWarehouseStatsEntry(
      createStatsEntry("item_early", { displayOrder: 1, pinned: false }),
      createStatsEntry("item_late", { displayOrder: 2, pinned: true }),
    )).toBeLessThan(0);
    expect(compareWarehouseStatsEntry(
      createStatsEntry("item_alpha", { displayOrder: 10, pinned: false }),
      createStatsEntry("item_beta", { displayOrder: 10, pinned: true }),
    )).toBeLessThan(0);
  });

  it("前 60 秒（statsWindowReady: false）交替更新 lastChangedTick 时，活跃物品按 displayOrder → itemId 稳定排列不抢位", () => {
    const entriesRound1 = [
      createStatsEntry("item_c", { displayOrder: 20, statsWindowReady: false, lastChangedTick: 999 }),
      createStatsEntry("item_b", { displayOrder: 10, statsWindowReady: false, lastChangedTick: 50 }),
      createStatsEntry("item_a", { displayOrder: 10, statsWindowReady: false, lastChangedTick: 10 }),
      createStatsEntry("item_silent", { displayOrder: 5, statsWindowReady: false, lastChangedTick: 0 }),
    ];
    const entriesRound2 = [
      createStatsEntry("item_c", { displayOrder: 20, statsWindowReady: false, lastChangedTick: 10 }),
      createStatsEntry("item_b", { displayOrder: 10, statsWindowReady: false, lastChangedTick: 2000 }),
      createStatsEntry("item_a", { displayOrder: 10, statsWindowReady: false, lastChangedTick: 500 }),
      createStatsEntry("item_silent", { displayOrder: 5, statsWindowReady: false, lastChangedTick: 0 }),
    ];

    expect(resolveCompactWarehouseEntries(entriesRound1).map((entry) => entry.itemId)).toEqual([
      "item_a",
      "item_b",
      "item_c",
      "item_silent",
    ]);
    expect(resolveCompactWarehouseEntries(entriesRound2).map((entry) => entry.itemId)).toEqual([
      "item_a",
      "item_b",
      "item_c",
      "item_silent",
    ]);

    const step1 = advanceCompactWarehouseOrderState(createInitialCompactWarehouseOrderState(), {
      entries: entriesRound1,
      nowMs: 1_000,
    });
    expect(step1.compactEntries.map((entry) => entry.itemId)).toEqual([
      "item_a",
      "item_b",
      "item_c",
      "item_silent",
    ]);

    // 即使过了冷却期，statsWindowReady 仍为 false 时也不会按 lastChangedTick 抢位
    const step2 = advanceCompactWarehouseOrderState(step1.state, {
      entries: entriesRound2,
      nowMs: 1_000 + COMPACT_REORDER_INTERVAL_MS + 500,
    });
    expect(step2.compactEntries.map((entry) => entry.itemId)).toEqual([
      "item_a",
      "item_b",
      "item_c",
      "item_silent",
    ]);
  });

  it("窗口就绪后按总吞吐量 producedPerMinute + consumedPerMinute 降序排列", () => {
    const entries = [
      createStatsEntry("item_a", { displayOrder: 1, producedPerMinute: 10, consumedPerMinute: 5 }),
      createStatsEntry("item_b", { displayOrder: 2, producedPerMinute: 0, consumedPerMinute: 25 }),
      createStatsEntry("item_c", { displayOrder: 3, producedPerMinute: 18, consumedPerMinute: 0 }),
      createStatsEntry("item_d", { displayOrder: 4, producedPerMinute: 10, consumedPerMinute: 5 }),
      createStatsEntry("item_silent", { displayOrder: 0, producedPerMinute: 0, consumedPerMinute: 0 }),
    ];

    expect(resolveCompactWarehouseEntries(entries).map((entry) => entry.itemId)).toEqual([
      "item_b",
      "item_c",
      "item_a",
      "item_d",
      "item_silent",
    ]);

    const initial = advanceCompactWarehouseOrderState(createInitialCompactWarehouseOrderState(), {
      entries,
      nowMs: 5_000,
    });
    expect(initial.compactEntries.map((entry) => entry.itemId)).toEqual([
      "item_b",
      "item_c",
      "item_a",
      "item_d",
      "item_silent",
    ]);
  });

  it("3000ms 冷却期内行序保持不变但数值实时更新，空位立即补齐，消失/新置顶项立即处理", () => {
    const makeTenEntries = (overrides: Record<string, Partial<Parameters<typeof createStatsEntry>[1]>> = {}) =>
      Array.from({ length: 11 }, (_, index) => {
        const itemId = `item_${String(index + 1).padStart(2, "0")}`;
        return createStatsEntry(itemId, {
          displayOrder: index + 1,
          producedPerMinute: 110 - index * 10,
          warehouseCount: (index + 1) * 10,
          ...overrides[itemId],
        });
      });

    const step1 = advanceCompactWarehouseOrderState(createInitialCompactWarehouseOrderState(), {
      entries: makeTenEntries(),
      nowMs: 10_000,
    });
    expect(step1.compactEntries).toHaveLength(COMPACT_WAREHOUSE_MAX_ITEMS);
    expect(step1.compactEntries.map((entry) => entry.itemId)).toEqual([
      "item_01",
      "item_02",
      "item_03",
      "item_04",
      "item_05",
      "item_06",
      "item_07",
      "item_08",
      "item_09",
      "item_10",
    ]);

    // 冷却期内（+2000ms < 3000ms）：item_10 吞吐暴涨，item_01 数值变化，行序不变但数值实时更新
    const step2 = advanceCompactWarehouseOrderState(step1.state, {
      entries: makeTenEntries({
        item_01: { producedPerMinute: 95, warehouseCount: 999 },
        item_10: { producedPerMinute: 500, warehouseCount: 888 },
      }),
      nowMs: 12_000,
    });
    expect(step2.compactEntries.map((entry) => entry.itemId)).toEqual(
      step1.compactEntries.map((entry) => entry.itemId),
    );
    expect(step2.compactEntries[0]).toMatchObject({ itemId: "item_01", producedPerMinute: 95, warehouseCount: 999 });
    expect(step2.compactEntries[9]).toMatchObject({ itemId: "item_10", producedPerMinute: 500, warehouseCount: 888 });
    expect(step2.state.lastReorderAtMs).toBe(10_000);

    // 冷却期内消失项 item_02 被移除，池外候补 item_11 立即补齐空位
    const withoutItem02 = makeTenEntries().filter((entry) => entry.itemId !== "item_02");
    const step3 = advanceCompactWarehouseOrderState(step2.state, {
      entries: withoutItem02,
      nowMs: 12_500,
    });
    expect(step3.compactEntries.map((entry) => entry.itemId)).toEqual([
      "item_01",
      "item_03",
      "item_04",
      "item_05",
      "item_06",
      "item_07",
      "item_08",
      "item_09",
      "item_10",
      "item_11",
    ]);

    // 冷却期内新置顶池内的 item_08 与池外新增 item_12：置顶项立即置顶，其他既有非置顶项不重排
    const withNewPin = [
      ...withoutItem02.map((entry) =>
        entry.itemId === "item_08" ? { ...entry, pinned: true } : entry,
      ),
      createStatsEntry("item_12", { displayOrder: 12, producedPerMinute: 2, pinned: true }),
    ];
    const step4 = advanceCompactWarehouseOrderState(step3.state, {
      entries: withNewPin,
      nowMs: 12_800,
    });
    expect(step4.compactEntries).toHaveLength(COMPACT_WAREHOUSE_MAX_ITEMS);
    expect(step4.compactEntries.map((entry) => entry.itemId)).toEqual([
      "item_08",
      "item_12",
      "item_01",
      "item_03",
      "item_04",
      "item_05",
      "item_06",
      "item_07",
      "item_09",
      "item_10",
    ]);
    expect(step4.compactEntries.slice(0, 2).every((entry) => entry.pinned)).toBe(true);

    // 少于 10 行时，冷却期内新增条目也立即补齐空位
    const partialStep1 = advanceCompactWarehouseOrderState(createInitialCompactWarehouseOrderState(), {
      entries: [
        createStatsEntry("p1", { displayOrder: 1, producedPerMinute: 40 }),
        createStatsEntry("p2", { displayOrder: 2, producedPerMinute: 20 }),
      ],
      nowMs: 1_000,
    });
    const partialStep2 = advanceCompactWarehouseOrderState(partialStep1.state, {
      entries: [
        createStatsEntry("p1", { displayOrder: 1, producedPerMinute: 40 }),
        createStatsEntry("p2", { displayOrder: 2, producedPerMinute: 20 }),
        createStatsEntry("p3", { displayOrder: 3, producedPerMinute: 100 }),
      ],
      nowMs: 1_500,
    });
    expect(partialStep2.compactEntries.map((entry) => entry.itemId)).toEqual(["p1", "p2", "p3"]);
  });

  it("冷却期满后的边缘替换滞回：差值在 1.1x + 1 内不替换，显著反超或末位掉出活跃层时替换", () => {
    const baseEntries = (outsiderThroughput: number, overrides: Record<string, number> = {}) => [
      createStatsEntry("top_01", { displayOrder: 1, producedPerMinute: overrides.top_01 ?? 100 }),
      createStatsEntry("top_02", { displayOrder: 2, producedPerMinute: overrides.top_02 ?? 90 }),
      createStatsEntry("top_03", { displayOrder: 3, producedPerMinute: 80 }),
      createStatsEntry("top_04", { displayOrder: 4, producedPerMinute: 70 }),
      createStatsEntry("top_05", { displayOrder: 5, producedPerMinute: 60 }),
      createStatsEntry("top_06", { displayOrder: 6, producedPerMinute: 50 }),
      createStatsEntry("top_07", { displayOrder: 7, producedPerMinute: 40 }),
      createStatsEntry("top_08", { displayOrder: 8, producedPerMinute: 35 }),
      createStatsEntry("top_09", { displayOrder: 9, producedPerMinute: 30 }),
      createStatsEntry("top_10", { displayOrder: 10, producedPerMinute: overrides.top_10 ?? 20 }),
      createStatsEntry("outsider", { displayOrder: 11, producedPerMinute: outsiderThroughput }),
    ];

    const step1 = advanceCompactWarehouseOrderState(createInitialCompactWarehouseOrderState(), {
      entries: baseEntries(10),
      nowMs: 10_000,
    });
    expect(step1.compactEntries.map((entry) => entry.itemId)).not.toContain("outsider");

    // 1. 候补刚好等于 20 * 1.1 + 1 = 23，池内 top_02 为 90 * 1.1 + 1 = 100 的边界，冷却期满均不换位
    //    同时冷却期满后即便顺序未变，lastReorderAtMs 也应推进为当前 nowMs (13_000)
    const atThreshold = advanceCompactWarehouseOrderState(step1.state, {
      entries: baseEntries(23, { top_02: 111 }), // 100 * 1.1 + 1 = 111
      nowMs: 13_000,
    });
    expect(atThreshold.compactEntries.map((entry) => entry.itemId)).toEqual(
      step1.compactEntries.map((entry) => entry.itemId),
    );
    expect(atThreshold.state.lastReorderAtMs).toBe(13_000);

    // 2. 候补达到 23.1（> 20 * 1.1 + 1），显著反超末位 top_10，下一冷却期满（16_000）替换进入活跃榜；
    //    池内 top_02 升至 111.1（> 100 * 1.1 + 1），显著反超 top_01 而前移
    const exceeded = advanceCompactWarehouseOrderState(atThreshold.state, {
      entries: baseEntries(23.1, { top_02: 111.1 }),
      nowMs: 16_000,
    });
    expect(exceeded.compactEntries.map((entry) => entry.itemId)).toContain("outsider");
    expect(exceeded.compactEntries.map((entry) => entry.itemId)).not.toContain("top_10");
    expect(exceeded.compactEntries[0]?.itemId).toBe("top_02");
    expect(exceeded.compactEntries[1]?.itemId).toBe("top_01");
    expect(exceeded.state.lastReorderAtMs).toBe(16_000);

    // 3. 末位掉出活跃层（吞吐归 0），池外活跃项哪怕仅 0.5（<= 0 * 1.1 + 1）也会在冷却期满时替换末位
    const entriesWithDroppedTail = [
      ...baseEntries(0.5).slice(0, 9),
      createStatsEntry("top_10", { displayOrder: 10, producedPerMinute: 0, consumedPerMinute: 0 }),
      createStatsEntry("outsider", { displayOrder: 11, producedPerMinute: 0.5 }),
    ];
    const displacedSilentTail = advanceCompactWarehouseOrderState(step1.state, {
      entries: entriesWithDroppedTail,
      nowMs: 13_000,
    });
    expect(displacedSilentTail.compactEntries.map((entry) => entry.itemId)).toContain("outsider");
    expect(displacedSilentTail.compactEntries.map((entry) => entry.itemId)).not.toContain("top_10");
  });

  it("消除滞回墙：跨中间项显著领先时可直接前移或抢占最前，微幅差值仍不抖动", () => {
    // 1. [A(100), B(109), C(118)] 在冷却期满重排时，C(118) > A(100) * 1.1 + 1 (111)，应前移至 A 之前
    const wallInit = advanceCompactWarehouseOrderState(createInitialCompactWarehouseOrderState(), {
      entries: [
        createStatsEntry("A", { displayOrder: 1, producedPerMinute: 100 }),
        createStatsEntry("B", { displayOrder: 2, producedPerMinute: 90 }),
        createStatsEntry("C", { displayOrder: 3, producedPerMinute: 80 }),
      ],
      nowMs: 10_000,
    });
    const wallReordered = advanceCompactWarehouseOrderState(wallInit.state, {
      entries: [
        createStatsEntry("A", { displayOrder: 1, producedPerMinute: 100 }),
        createStatsEntry("B", { displayOrder: 2, producedPerMinute: 109 }),
        createStatsEntry("C", { displayOrder: 3, producedPerMinute: 118 }),
      ],
      nowMs: 13_000,
    });
    expect(wallReordered.compactEntries.map((entry) => entry.itemId)).toEqual(["C", "A", "B"]);

    // 2. [100, 110, 121, 134] + 新入高吞吐项 X(145)，X(145) 应排到最前而不被 134 阻挡
    const chainInitEntries = [
      createStatsEntry("I1", { displayOrder: 1, producedPerMinute: 100 }),
      createStatsEntry("I2", { displayOrder: 2, producedPerMinute: 90 }),
      createStatsEntry("I3", { displayOrder: 3, producedPerMinute: 80 }),
      createStatsEntry("I4", { displayOrder: 4, producedPerMinute: 70 }),
      createStatsEntry("I5", { displayOrder: 5, producedPerMinute: 60 }),
      createStatsEntry("I6", { displayOrder: 6, producedPerMinute: 50 }),
      createStatsEntry("I7", { displayOrder: 7, producedPerMinute: 40 }),
      createStatsEntry("I8", { displayOrder: 8, producedPerMinute: 30 }),
      createStatsEntry("I9", { displayOrder: 9, producedPerMinute: 20 }),
      createStatsEntry("I10", { displayOrder: 10, producedPerMinute: 10 }),
      createStatsEntry("X", { displayOrder: 11, producedPerMinute: 5 }),
    ];
    const chainInit = advanceCompactWarehouseOrderState(createInitialCompactWarehouseOrderState(), {
      entries: chainInitEntries,
      nowMs: 10_000,
    });
    const chainWithSurge = [
      createStatsEntry("I1", { displayOrder: 1, producedPerMinute: 100 }),
      createStatsEntry("I2", { displayOrder: 2, producedPerMinute: 110 }),
      createStatsEntry("I3", { displayOrder: 3, producedPerMinute: 121 }),
      createStatsEntry("I4", { displayOrder: 4, producedPerMinute: 134 }),
      createStatsEntry("I5", { displayOrder: 5, producedPerMinute: 60 }),
      createStatsEntry("I6", { displayOrder: 6, producedPerMinute: 50 }),
      createStatsEntry("I7", { displayOrder: 7, producedPerMinute: 40 }),
      createStatsEntry("I8", { displayOrder: 8, producedPerMinute: 30 }),
      createStatsEntry("I9", { displayOrder: 9, producedPerMinute: 20 }),
      createStatsEntry("I10", { displayOrder: 10, producedPerMinute: 10 }),
      createStatsEntry("X", { displayOrder: 11, producedPerMinute: 145 }),
    ];
    const chainReordered = advanceCompactWarehouseOrderState(chainInit.state, {
      entries: chainWithSurge,
      nowMs: 13_000,
    });
    expect(chainReordered.compactEntries[0]?.itemId).toBe("X");
    expect(chainReordered.compactEntries.map((entry) => entry.itemId)).not.toContain("I10");

    // 3. [A(100), B(109)] 未超过 100 * 1.1 + 1 (111)，维持原序不抖动
    const pairInit = advanceCompactWarehouseOrderState(createInitialCompactWarehouseOrderState(), {
      entries: [
        createStatsEntry("A", { displayOrder: 1, producedPerMinute: 100 }),
        createStatsEntry("B", { displayOrder: 2, producedPerMinute: 90 }),
      ],
      nowMs: 10_000,
    });
    const pairReordered = advanceCompactWarehouseOrderState(pairInit.state, {
      entries: [
        createStatsEntry("A", { displayOrder: 1, producedPerMinute: 100 }),
        createStatsEntry("B", { displayOrder: 2, producedPerMinute: 109 }),
      ],
      nowMs: 13_000,
    });
    expect(pairReordered.compactEntries.map((entry) => entry.itemId)).toEqual(["A", "B"]);
  });

  it("冷却到期满 3000ms 时即使顺序未变化，lastReorderAtMs 也推进为当前 nowMs 并开启新冷却周期", () => {
    const stableEntries = [
      createStatsEntry("a", { displayOrder: 1, producedPerMinute: 100 }),
      createStatsEntry("b", { displayOrder: 2, producedPerMinute: 50 }),
    ];
    const step1 = advanceCompactWarehouseOrderState(createInitialCompactWarehouseOrderState(), {
      entries: stableEntries,
      nowMs: 10_000,
    });
    expect(step1.state.lastReorderAtMs).toBe(10_000);

    // 冷却期满 3000ms 但数值和顺序均未变：lastReorderAtMs 推进到 13_000
    const step2 = advanceCompactWarehouseOrderState(step1.state, {
      entries: stableEntries,
      nowMs: 13_000,
    });
    expect(step2.compactEntries.map((entry) => entry.itemId)).toEqual(["a", "b"]);
    expect(step2.state.lastReorderAtMs).toBe(13_000);

    // 14_500（距 13_000 仅 1500ms < 3000ms）b 暴涨反超，仍在新的冷却期内故保持原序
    const surgedEntries = [
      createStatsEntry("a", { displayOrder: 1, producedPerMinute: 100 }),
      createStatsEntry("b", { displayOrder: 2, producedPerMinute: 500 }),
    ];
    const step3 = advanceCompactWarehouseOrderState(step2.state, {
      entries: surgedEntries,
      nowMs: 14_500,
    });
    expect(step3.compactEntries.map((entry) => entry.itemId)).toEqual(["a", "b"]);
    expect(step3.state.lastReorderAtMs).toBe(13_000);

    // 满 16_000 后才重新排位
    const step4 = advanceCompactWarehouseOrderState(step3.state, {
      entries: surgedEntries,
      nowMs: 16_000,
    });
    expect(step4.compactEntries.map((entry) => entry.itemId)).toEqual(["b", "a"]);
    expect(step4.state.lastReorderAtMs).toBe(16_000);
  });

  it("reset: true 时立即重置状态；置顶项始终排顶部且不延迟，总行数不超过 10", () => {
    const initialEntries = [
      createStatsEntry("a", { displayOrder: 1, producedPerMinute: 10 }),
      createStatsEntry("b", { displayOrder: 2, producedPerMinute: 5 }),
    ];
    const locked = advanceCompactWarehouseOrderState(createInitialCompactWarehouseOrderState(), {
      entries: initialEntries,
      nowMs: 10_000,
    });
    expect(locked.compactEntries.map((entry) => entry.itemId)).toEqual(["a", "b"]);

    // 冷却期内但 reset: true：立即按照最新数据重置排序与冷却基准时间
    const updatedEntries = [
      createStatsEntry("a", { displayOrder: 1, producedPerMinute: 5 }),
      createStatsEntry("b", { displayOrder: 2, producedPerMinute: 500 }),
    ];
    const resetResult = advanceCompactWarehouseOrderState(locked.state, {
      entries: updatedEntries,
      nowMs: 10_100,
      reset: true,
    });
    expect(resetResult.compactEntries.map((entry) => entry.itemId)).toEqual(["b", "a"]);
    expect(resetResult.state.lastReorderAtMs).toBe(10_100);

    // 3 个置顶 + 12 个非置顶 → 置顶立即排顶部且按 displayOrder → itemId，总行数不超过 10
    const mixedEntries = [
      createStatsEntry("pin_z", { displayOrder: 30, pinned: true, producedPerMinute: 0 }),
      createStatsEntry("pin_a", { displayOrder: 10, pinned: true, producedPerMinute: 0 }),
      createStatsEntry("pin_b", { displayOrder: 20, pinned: true, producedPerMinute: 0 }),
      ...Array.from({ length: 12 }, (_, index) =>
        createStatsEntry(`recent_${index}`, { displayOrder: index, producedPerMinute: 100 - index }),
      ),
    ];
    const mixedCompact = advanceCompactWarehouseOrderState(resetResult.state, {
      entries: mixedEntries,
      nowMs: 10_200,
    });
    expect(mixedCompact.compactEntries).toHaveLength(COMPACT_WAREHOUSE_MAX_ITEMS);
    expect(mixedCompact.compactEntries.slice(0, 3).map((entry) => entry.itemId)).toEqual([
      "pin_a",
      "pin_b",
      "pin_z",
    ]);
    expect(resolveCompactWarehouseEntries(mixedEntries)).toHaveLength(COMPACT_WAREHOUSE_MAX_ITEMS);

    // 10 个置顶 + 多个非置顶 → 全为置顶，总行数仍为 10
    const tenPinned = [
      ...Array.from({ length: 11 }, (_, index) =>
        createStatsEntry(`pin_${String(index).padStart(2, "0")}`, { displayOrder: index, pinned: true }),
      ),
      createStatsEntry("extra_recent", { displayOrder: 0, producedPerMinute: 9999 }),
    ];
    const fullPinned = advanceCompactWarehouseOrderState(locked.state, {
      entries: tenPinned,
      nowMs: 10_300,
    });
    expect(fullPinned.compactEntries).toHaveLength(COMPACT_WAREHOUSE_MAX_ITEMS);
    expect(fullPinned.compactEntries.every((entry) => entry.pinned)).toBe(true);
    expect(fullPinned.compactEntries.map((entry) => entry.itemId)).not.toContain("extra_recent");
  });
});

describe("WarehouseStatsDialog 与 BasePanel 仓库统计组件行为", () => {
  beforeEach(() => {
    vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  });

  afterEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("WarehouseStatsDialog 未运行仿真时展示全量已登记物品，速率 --- 库存 0，可搜索置顶且不渲染补满/清仓按钮", async () => {
    const { app, workspace } = createAppTestWorkspace();
    const editor = createEditorTestHost(workspace, {
      initialDocument: createWorldDocumentFromBlueprint(loadBlueprintFromFile(REGIONAL_SINGLE_BLUEPRINT)),
    });
    let mounted: Awaited<ReturnType<typeof mountTestComponent>> | undefined;
    try {
      app.regionalSettings.setWarehouseCapacityEnabled(WULING, true);
      app.internalActions.openDialog("warehouse-stats");
      mounted = await mountTestComponent(createElement(WarehouseStatsDialog, { appHost: app }));
      const { container } = mounted;

      expect(container.textContent).not.toContain(app.actions.translate("warehouseStats.runToView"));

      const rows = [...container.querySelectorAll<HTMLElement>(".warehouse-stats-row:not(.warehouse-stats-row-head)")];
      expect(rows).toHaveLength(workspace.registry.itemDefinitions.length);

      // 所有条目在未仿真下速率为 ---，库存为 0
      for (const sampleRow of rows.slice(0, 5)) {
        const numbers = [...sampleRow.querySelectorAll(".warehouse-stats-number")].map((cell) => cell.textContent);
        expect(numbers).toEqual(["---", "---", "0"]);
      }

      // 未仿真不渲染补满 / 一键清仓按钮
      const fillLabel = app.actions.translate("warehouseStats.fillStock");
      const clearLabel = app.actions.translate("warehouseStats.clearStock");
      expect(container.querySelectorAll(`button[title="${fillLabel}"]`)).toHaveLength(0);
      expect(container.querySelectorAll(`button[title="${clearLabel}"]`)).toHaveLength(0);

      // 搜索并置顶 / 取消置顶
      const finiteDef = workspace.registry.itemDefinitions.find((item) => item.id === FINITE_ITEM)!;
      const finiteLabel = app.actions.translate(finiteDef.nameKey);
      const searchInput = container.querySelector<HTMLInputElement>('input[type="search"]')!;
      await changeTestValue(searchInput, finiteLabel);

      const filteredRows = [...container.querySelectorAll<HTMLElement>(".warehouse-stats-row:not(.warehouse-stats-row-head)")];
      expect(filteredRows.some((row) =>
        row.querySelector(".warehouse-stats-item-cell")?.getAttribute("title") === finiteLabel,
      )).toBe(true);
      const targetRow = filteredRows.find((row) =>
        row.querySelector(".warehouse-stats-item-cell")?.getAttribute("title") === finiteLabel,
      )!;
      const pinButton = targetRow.querySelector<HTMLButtonElement>("button.warehouse-stats-pin-button")!;
      expect(pinButton.getAttribute("aria-pressed")).toBe("false");

      await act(async () => {
        pinButton.click();
      });
      expect(pinButton.getAttribute("aria-pressed")).toBe("true");
      expect(container.querySelector(".warehouse-stats-pin-counter")?.textContent).toContain("1/10");
      expect(JSON.parse(localStorage.getItem(WAREHOUSE_PINNED_ITEMS_KEY) ?? "[]")).toEqual([FINITE_ITEM]);

      await act(async () => {
        pinButton.click();
      });
      expect(pinButton.getAttribute("aria-pressed")).toBe("false");
      expect(container.querySelector(".warehouse-stats-pin-counter")?.textContent).toContain("0/10");
      expect(JSON.parse(localStorage.getItem(WAREHOUSE_PINNED_ITEMS_KEY) ?? "[]")).toEqual([]);
    } finally {
      await mounted?.unmount();
      editor.dispose();
      app.dispose();
    }
  });

  it("WarehouseStatsDialog 未运行仿真也可用中文当前名称、拼音或物品 ID 搜索，切换英语后沿用名称和 ID 匹配", async () => {
    const { app, workspace } = createAppTestWorkspace(createWarehouseTestRegistry());
    const editor = createEditorTestHost(workspace);
    let mounted: Awaited<ReturnType<typeof mountTestComponent>> | undefined;
    try {
      app.internalActions.setLocale("zh-CN");
      app.internalActions.openDialog("warehouse-stats");
      mounted = await mountTestComponent(createElement(WarehouseStatsDialog, { appHost: app }));
      const { container } = mounted;
      const searchInput = container.querySelector<HTMLInputElement>('input[type="search"]')!;
      const readLabels = () =>
        [...container.querySelectorAll(".warehouse-stats-item-cell")].map((cell) => cell.getAttribute("title"));

      expect(readLabels()).toHaveLength(workspace.registry.itemDefinitions.length);
      for (const query of ["碳块", "tk", "TK", "tankuai", CARBON_ITEM, " TK "]) {
        await changeTestValue(searchInput, query);
        expect(readLabels().filter((label) => label === "碳块"), query).toEqual(["碳块"]);
      }
      for (const query of [CUSTOM_ITEM_NAME, "XHJH", "xinghaijinghe"]) {
        await changeTestValue(searchInput, query);
        expect(readLabels(), query).toEqual([CUSTOM_ITEM_NAME]);
      }

      await changeTestValue(searchInput, "tankuai");
      await act(async () => { app.internalActions.setLocale("en-US"); });
      expect(readLabels()).not.toContain("Carbon");
      await changeTestValue(searchInput, " CARBON ");
      expect(readLabels()).toEqual(expect.arrayContaining(["Carbon", "Stabilized Carbon"]));
      await changeTestValue(searchInput, " ITEM_CARBON_MTL ");
      expect(readLabels()).toEqual(["Carbon"]);
      await changeTestValue(searchInput, CUSTOM_ITEM_NAME);
      expect(readLabels()).toEqual([CUSTOM_ITEM_NAME]);
      await changeTestValue(searchInput, "XHJH");
      expect(readLabels()).toEqual([]);
    } finally {
      await mounted?.unmount();
      editor.dispose();
      app.dispose();
    }
  });

  it("WarehouseStatsDialog 运行仿真时可搜到当前蓝图未生产且无统计记录的物品并置顶，也支持跨蓝图取消置顶", async () => {
    localStorage.setItem(WAREHOUSE_PINNED_ITEMS_KEY, JSON.stringify([SECOND_UNPRODUCED_ITEM]));
    const { app, workspace } = createAppTestWorkspace();
    const editor = createEditorTestHost(workspace, {
      initialDocument: createWorldDocumentFromBlueprint(loadBlueprintFromFile(PUMP_BLUEPRINT)),
    });
    const host = createSimulationHost(workspace, {
      engineKind: "factorio-dense",
      workerMode: "runtime",
    });
    let mounted: Awaited<ReturnType<typeof mountTestComponent>> | undefined;
    try {
      await host.actions.start();
      expect((await host.internalActions.syncToTick(20)).status).toBe("ready");
      const stats = host.queries.getWarehouseStats();
      expect(stats).not.toBeNull();
      expect(stats?.items[UNPRODUCED_ITEM]).toBeUndefined();
      expect(stats?.items[SECOND_UNPRODUCED_ITEM]).toBeUndefined();

      app.internalActions.openDialog("warehouse-stats");
      mounted = await mountTestComponent(createElement(WarehouseStatsDialog, { appHost: app }));
      const { container } = mounted;
      const searchInput = container.querySelector<HTMLInputElement>('input[type="search"]')!;

      // 1. 跨蓝图遗留在 localStorage 的无统计置顶项可在弹窗找到并取消置顶
      expect(container.querySelector(".warehouse-stats-pin-counter")?.textContent).toContain("1/10");
      const secondDef = workspace.registry.itemDefinitions.find((item) => item.id === SECOND_UNPRODUCED_ITEM)!;
      const secondLabel = app.actions.translate(secondDef.nameKey);
      await changeTestValue(searchInput, SECOND_UNPRODUCED_ITEM);
      const prePinnedRow = [...container.querySelectorAll<HTMLElement>(".warehouse-stats-row:not(.warehouse-stats-row-head)")]
        .find((row) => row.querySelector(".warehouse-stats-item-cell")?.getAttribute("title") === secondLabel)!;
      const prePinBtn = prePinnedRow.querySelector<HTMLButtonElement>("button.warehouse-stats-pin-button")!;
      expect(prePinBtn.getAttribute("aria-pressed")).toBe("true");

      await act(async () => {
        prePinBtn.click();
      });
      expect(prePinBtn.getAttribute("aria-pressed")).toBe("false");
      expect(container.querySelector(".warehouse-stats-pin-counter")?.textContent).toContain("0/10");
      expect(JSON.parse(localStorage.getItem(WAREHOUSE_PINNED_ITEMS_KEY) ?? "[]")).toEqual([]);

      // 2. 搜索当前蓝图从未生产且无统计记录的物品并置顶
      const unproducedDef = workspace.registry.itemDefinitions.find((item) => item.id === UNPRODUCED_ITEM)!;
      const unproducedLabel = app.actions.translate(unproducedDef.nameKey);
      await changeTestValue(searchInput, unproducedLabel);
      const targetRow = [...container.querySelectorAll<HTMLElement>(".warehouse-stats-row:not(.warehouse-stats-row-head)")]
        .find((row) => row.querySelector(".warehouse-stats-item-cell")?.getAttribute("title") === unproducedLabel)!;
      expect([...targetRow.querySelectorAll(".warehouse-stats-number")].map((cell) => cell.textContent)).toEqual([
        "---",
        "---",
        "0",
      ]);
      const pinBtn = targetRow.querySelector<HTMLButtonElement>("button.warehouse-stats-pin-button")!;
      await act(async () => {
        pinBtn.click();
      });
      expect(pinBtn.getAttribute("aria-pressed")).toBe("true");
      expect(JSON.parse(localStorage.getItem(WAREHOUSE_PINNED_ITEMS_KEY) ?? "[]")).toEqual([UNPRODUCED_ITEM]);
    } finally {
      await mounted?.unmount();
      host.dispose();
      editor.dispose();
      app.dispose();
    }
  });

  it("WarehouseStatsDialog 搜索条件相同时，刷新仿真数值或点击置顶/取消置顶，物品行 DOM 顺序保持严格固定，且表头对齐类名存在", async () => {
    localStorage.setItem(WAREHOUSE_PINNED_ITEMS_KEY, JSON.stringify([CUSTOM_ITEM, CARBON_ITEM]));
    const { app, workspace } = createAppTestWorkspace(createWarehouseTestRegistry());
    const editor = createEditorTestHost(workspace, {
      initialDocument: createWorldDocumentFromBlueprint(loadBlueprintFromFile(REGIONAL_SINGLE_BLUEPRINT)),
    });
    const host = createSimulationHost(workspace, {
      engineKind: "factorio-dense",
      workerMode: "runtime",
      getRegionalResourceSettings: (tag) => app.regionalSettings.getRegionResources(tag),
    });
    let mounted: Awaited<ReturnType<typeof mountTestComponent>> | undefined;
    let mountedPanel: Awaited<ReturnType<typeof mountTestComponent>> | undefined;
    try {
      app.internalActions.setLocale("zh-CN");
      app.regionalSettings.setRegionResources(WULING, [{ itemId: FINITE_ITEM, mode: "rate", perMinute: 60 }]);
      await host.actions.start();
      const standardTickRate = host.queries.getDocumentRuntimeStatus()!.standardTickRate;
      expect((await host.internalActions.syncToTick(standardTickRate * 10 + 1)).status).toBe("ready");
      expect(host.queries.getWarehouseStats()?.items[FINITE_ITEM]?.warehouseCount).toBe(10);

      mountedPanel = await mountTestComponent(createElement(BasePanel, { appHost: app }));
      mounted = await mountTestComponent(createElement(WarehouseStatsDialog, { appHost: app }));
      const { container } = mounted;
      const panel = mountedPanel.container;
      const moreButton = panel.querySelector<HTMLButtonElement>(".warehouse-stats-more-button")!;
      expect(container.querySelector('[role="dialog"]')).toBeNull();
      await clickTestElement(moreButton);

      // 校验表头对齐类名与文本（无补满/清仓回调时显示“置顶”）
      const headRow = container.querySelector(".warehouse-stats-row-head")!;
      const headNumbers = [...headRow.querySelectorAll(".warehouse-stats-head-number")].map((cell) => cell.textContent);
      expect(headNumbers).toEqual([
        app.actions.translate("warehouseStats.produced"),
        app.actions.translate("warehouseStats.consumed"),
        app.actions.translate("warehouseStats.stock"),
      ]);
      expect(headRow.querySelector(".warehouse-stats-head-actions")?.textContent).toBe(
        app.actions.translate("warehouseStats.pin"),
      );

      const readRowOrder = () =>
        [...container.querySelectorAll<HTMLElement>(".warehouse-stats-row:not(.warehouse-stats-row-head)")]
          .map((row) => row.querySelector(".warehouse-stats-item-cell")?.getAttribute("title") ?? "");
      const initialOrder = readRowOrder();
      expect(initialOrder).toHaveLength(workspace.registry.itemDefinitions.length);
      const registryOrder = [...workspace.registry.itemDefinitions].sort(
        (left, right) => left.displayOrder - right.displayOrder || left.id.localeCompare(right.id),
      );
      const standardLabelsExcept = (...itemIds: string[]) => registryOrder
        .filter((item) => !itemIds.includes(item.id))
        .map((item) => app.actions.translate(item.nameKey));
      expect(initialOrder).toEqual([
        "碳块",
        CUSTOM_ITEM_NAME,
        ...standardLabelsExcept(CARBON_ITEM, CUSTOM_ITEM),
      ]);

      // 点击靠后行的置顶与取消置顶，DOM 行顺序保持严格不变
      const targetIndex = Math.min(80, initialOrder.length - 1);
      const targetPinButton = container.querySelectorAll<HTMLElement>(
        ".warehouse-stats-row:not(.warehouse-stats-row-head)",
      )[targetIndex]!.querySelector<HTMLButtonElement>("button.warehouse-stats-pin-button")!;
      await act(async () => {
        targetPinButton.click();
      });
      expect(readRowOrder()).toEqual(initialOrder);
      await act(async () => {
        targetPinButton.click();
      });
      expect(readRowOrder()).toEqual(initialOrder);

      // 推进仿真并等待 250ms 轮询刷新库存数值，DOM 行顺序依然严格固定
      const finiteDef = workspace.registry.itemDefinitions.find((item) => item.id === FINITE_ITEM)!;
      const finiteLabel = app.actions.translate(finiteDef.nameKey);
      const readFiniteStockText = () => {
        const row = [...container.querySelectorAll<HTMLElement>(".warehouse-stats-row:not(.warehouse-stats-row-head)")]
          .find((candidate) => candidate.querySelector(".warehouse-stats-item-cell")?.getAttribute("title") === finiteLabel)!;
        return row.querySelectorAll(".warehouse-stats-number")[2]!.textContent;
      };
      expect(readFiniteStockText()).toBe("10");

      expect((await host.internalActions.syncToTick(standardTickRate * 20 + 1)).status).toBe("ready");
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 300));
      });
      await vi.waitFor(() => {
        expect(readFiniteStockText()).toBe("20");
      });
      expect(readRowOrder()).toEqual(initialOrder);

      // 保持非空搜索条件不变时，置顶/取消置顶与刷新仿真数值后行 DOM 顺序依然固定
      const searchInput = container.querySelector<HTMLInputElement>('input[type="search"]')!;
      await changeTestValue(searchInput, "碳块");
      expect(readRowOrder()).toEqual(["碳块", "稳定碳块"]);
      const [carbonPin, stabilizedCarbonPin] = container.querySelectorAll<HTMLButtonElement>(
        "button.warehouse-stats-pin-button",
      );
      const readPinCount = () => container.querySelector(".warehouse-stats-pin-counter")?.textContent;
      const readPanelPinnedLabels = () =>
        [...panel.querySelectorAll(".warehouse-stats-row.is-pinned .warehouse-stats-item-cell")]
          .map((cell) => cell.getAttribute("title"));
      expect(readPinCount()).toContain("2/10");
      expect(readPanelPinnedLabels()).toContain("碳块");
      expect(stabilizedCarbonPin!.getAttribute("aria-pressed")).toBe("false");
      await clickTestElement(stabilizedCarbonPin!);
      await settleTestDom();
      expect(stabilizedCarbonPin!.getAttribute("aria-pressed")).toBe("true");
      expect(readPinCount()).toContain("3/10");
      expect(readPanelPinnedLabels()).toContain("稳定碳块");
      expect(readRowOrder()).toEqual(["碳块", "稳定碳块"]);

      expect(carbonPin!.getAttribute("aria-pressed")).toBe("true");
      await clickTestElement(carbonPin!);
      await settleTestDom();
      expect(carbonPin!.getAttribute("aria-pressed")).toBe("false");
      expect(readPinCount()).toContain("2/10");
      expect(readPanelPinnedLabels()).not.toContain("碳块");
      expect(readPanelPinnedLabels()).toContain("稳定碳块");
      expect(readRowOrder()).toEqual(["碳块", "稳定碳块"]);
      await changeTestValue(searchInput, "");
      expect(readRowOrder()).toEqual(initialOrder);

      await changeTestValue(searchInput, "矿");
      const filteredOrder = readRowOrder();
      expect(filteredOrder.length).toBeGreaterThan(1);
      const lastFilteredPinButton = [...container.querySelectorAll<HTMLElement>(
        ".warehouse-stats-row:not(.warehouse-stats-row-head)",
      )].at(-1)!.querySelector<HTMLButtonElement>("button.warehouse-stats-pin-button")!;
      await act(async () => {
        lastFilteredPinButton.click();
      });
      expect(readRowOrder()).toEqual(filteredOrder);
      expect((await host.internalActions.syncToTick(standardTickRate * 30 + 1)).status).toBe("ready");
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 300));
      });
      await vi.waitFor(() => {
        expect(readFiniteStockText()).toBe("30");
      });
      expect(readRowOrder()).toEqual(filteredOrder);
      await act(async () => {
        lastFilteredPinButton.click();
      });
      expect(readRowOrder()).toEqual(filteredOrder);

      // 开启地区上限后，表头操作列标题切换为“操作”且仍保有 .warehouse-stats-head-actions
      await act(async () => {
        app.regionalSettings.setWarehouseCapacityEnabled(WULING, true);
      });
      expect(headRow.querySelector(".warehouse-stats-head-actions")?.textContent).toBe(
        app.actions.translate("warehouseStats.actions"),
      );

      await changeTestValue(searchInput, "");
      expect(readRowOrder()).toEqual(initialOrder);
      await clickTestElement(container.querySelector<HTMLButtonElement>(".warehouse-stats-dialog-close")!);
      expect(container.querySelector('[role="dialog"]')).toBeNull();
      await clickTestElement(moreButton);
      expect(readRowOrder()).toEqual([
        "稳定碳块",
        CUSTOM_ITEM_NAME,
        ...standardLabelsExcept(STABILIZED_CARBON_ITEM, CUSTOM_ITEM),
      ]);
      expect(readPinCount()).toContain("2/10");
    } finally {
      await mounted?.unmount();
      await mountedPanel?.unmount();
      host.dispose();
      editor.dispose();
      app.dispose();
    }
  });

  it("BasePanel 未运行仿真时无置顶显示请运行仿真、有置顶直接展示置顶物品，且更多按钮均可点击", async () => {
    const { app, workspace } = createAppTestWorkspace();
    const editor = createEditorTestHost(workspace, {
      initialDocument: createWorldDocumentFromBlueprint(loadBlueprintFromFile(REGIONAL_SINGLE_BLUEPRINT)),
    });
    let mounted: Awaited<ReturnType<typeof mountTestComponent>> | undefined;
    try {
      // 1. 未运行仿真且无置顶
      mounted = await mountTestComponent(createElement(BasePanel, { appHost: app }));
      const { container } = mounted;
      const placeholder = container.querySelector(".warehouse-stats-placeholder");
      expect(placeholder?.textContent).toBe(app.actions.translate("warehouseStats.runToView"));

      const moreButton = container.querySelector<HTMLButtonElement>(".warehouse-stats-more-button")!;
      expect(moreButton.disabled).toBe(false);
      await act(async () => {
        moreButton.click();
      });
      expect(app.internalState.workbench.dialogState["warehouse-stats"].visible).toBe(true);
    } finally {
      await mounted?.unmount();
      editor.dispose();
      app.dispose();
    }

    // 2. 未运行仿真但预先有置顶物品
    localStorage.setItem(WAREHOUSE_PINNED_ITEMS_KEY, JSON.stringify([UNPRODUCED_ITEM]));
    const { app: appWithPin, workspace: wsWithPin } = createAppTestWorkspace();
    const editorWithPin = createEditorTestHost(wsWithPin, {
      initialDocument: createWorldDocumentFromBlueprint(loadBlueprintFromFile(REGIONAL_SINGLE_BLUEPRINT)),
    });
    let mountedWithPin: Awaited<ReturnType<typeof mountTestComponent>> | undefined;
    try {
      mountedWithPin = await mountTestComponent(createElement(BasePanel, { appHost: appWithPin }));
      const { container } = mountedWithPin;
      expect(container.querySelector(".warehouse-stats-placeholder")).toBeNull();

      const unproducedDef = wsWithPin.registry.itemDefinitions.find((item) => item.id === UNPRODUCED_ITEM)!;
      const unproducedLabel = appWithPin.actions.translate(unproducedDef.nameKey);
      const rows = [...container.querySelectorAll<HTMLElement>(".warehouse-stats-row:not(.warehouse-stats-row-head)")];
      expect(rows).toHaveLength(1);
      expect(rows[0]!.classList.contains("is-pinned")).toBe(true);
      expect(rows[0]!.querySelector(".warehouse-stats-item-cell")?.getAttribute("title")).toBe(unproducedLabel);
      expect([...rows[0]!.querySelectorAll(".warehouse-stats-number")].map((cell) => cell.textContent)).toEqual([
        "---",
        "---",
        "0",
      ]);

      const moreButton = container.querySelector<HTMLButtonElement>(".warehouse-stats-more-button")!;
      expect(moreButton.disabled).toBe(false);
      await act(async () => {
        moreButton.click();
      });
      expect(appWithPin.internalState.workbench.dialogState["warehouse-stats"].visible).toBe(true);
    } finally {
      await mountedWithPin?.unmount();
      editorWithPin.dispose();
      appWithPin.dispose();
    }
  });

  it("BasePanel 运行仿真时，与产线无关的已置顶物品依然显示在左侧紧凑表顶部", async () => {
    localStorage.setItem(WAREHOUSE_PINNED_ITEMS_KEY, JSON.stringify([UNPRODUCED_ITEM]));
    const { app, workspace } = createAppTestWorkspace();
    const editor = createEditorTestHost(workspace, {
      initialDocument: createWorldDocumentFromBlueprint(loadBlueprintFromFile(REGIONAL_SINGLE_BLUEPRINT)),
    });
    const host = createSimulationHost(workspace, {
      engineKind: "factorio-dense",
      workerMode: "runtime",
      getRegionalResourceSettings: (tag) => app.regionalSettings.getRegionResources(tag),
    });
    let mounted: Awaited<ReturnType<typeof mountTestComponent>> | undefined;
    try {
      app.regionalSettings.setRegionResources(WULING, [{ itemId: FINITE_ITEM, mode: "rate", perMinute: 60 }]);
      await host.actions.start();
      const standardTickRate = host.queries.getDocumentRuntimeStatus()!.standardTickRate;
      expect((await host.internalActions.syncToTick(standardTickRate * 10 + 1)).status).toBe("ready");

      const stats = host.queries.getWarehouseStats();
      expect(stats?.items[FINITE_ITEM]).toBeDefined();
      expect(stats?.items[UNPRODUCED_ITEM]).toBeUndefined();

      mounted = await mountTestComponent(createElement(BasePanel, { appHost: app }));
      const { container } = mounted;
      await act(async () => {
        await Promise.resolve();
      });

      const resolveLabel = (itemId: string) => app.actions.translate(
        workspace.registry.itemDefinitions.find((item) => item.id === itemId)!.nameKey,
      );
      const unproducedLabel = resolveLabel(UNPRODUCED_ITEM);
      const finiteLabel = resolveLabel(FINITE_ITEM);

      await vi.waitFor(() => {
        const rows = [...container.querySelectorAll<HTMLElement>(".warehouse-stats-row:not(.warehouse-stats-row-head)")];
        expect(rows.length).toBeGreaterThanOrEqual(2);
        expect(rows[0]!.classList.contains("is-pinned")).toBe(true);
        expect(rows[0]!.querySelector(".warehouse-stats-item-cell")?.getAttribute("title")).toBe(unproducedLabel);
        expect(rows.slice(1).some((row) =>
          row.querySelector(".warehouse-stats-item-cell")?.getAttribute("title") === finiteLabel,
        )).toBe(true);
      });
    } finally {
      await mounted?.unmount();
      host.dispose();
      editor.dispose();
      app.dispose();
    }
  });

  it("localStorage 预先写入重复的合法 itemId 时自动去重，不重复显示也不重复占用 10 个置顶名额", async () => {
    const { app, workspace } = createAppTestWorkspace();
    const editor = createEditorTestHost(workspace, {
      initialDocument: createWorldDocumentFromBlueprint(loadBlueprintFromFile(REGIONAL_SINGLE_BLUEPRINT)),
    });
    const itemIds = workspace.registry.itemDefinitions.slice(0, 11).map((item) => item.id);
    const dirtyStored = [
      itemIds[0]!,
      itemIds[0]!,
      itemIds[1]!,
      itemIds[0]!,
      itemIds[2]!,
      itemIds[1]!,
      itemIds[3]!,
      itemIds[4]!,
      itemIds[5]!,
      itemIds[6]!,
      itemIds[7]!,
      itemIds[8]!,
    ];
    localStorage.setItem(WAREHOUSE_PINNED_ITEMS_KEY, JSON.stringify(dirtyStored));

    let mountedPanel: Awaited<ReturnType<typeof mountTestComponent>> | undefined;
    let mountedDialog: Awaited<ReturnType<typeof mountTestComponent>> | undefined;
    try {
      // BasePanel 中不重复显示，严格显示 9 条唯一置顶物品
      mountedPanel = await mountTestComponent(createElement(BasePanel, { appHost: app }));
      await act(async () => {
        await Promise.resolve();
      });
      const panelRows = [...mountedPanel.container.querySelectorAll<HTMLElement>(
        ".warehouse-stats-row:not(.warehouse-stats-row-head)",
      )];
      expect(panelRows).toHaveLength(9);
      const panelLabels = panelRows.map(
        (row) => row.querySelector(".warehouse-stats-item-cell")?.getAttribute("title"),
      );
      expect(new Set(panelLabels).size).toBe(9);

      // WarehouseStatsDialog 中仅占用 9/10 名额，仍可置顶第 10 个不重复物品达到 10/10
      app.internalActions.openDialog("warehouse-stats");
      mountedDialog = await mountTestComponent(createElement(WarehouseStatsDialog, { appHost: app }));
      const { container } = mountedDialog;
      expect(container.querySelector(".warehouse-stats-pin-counter")?.textContent).toContain("9/10");

      const resolveLabel = (itemId: string) => app.actions.translate(
        workspace.registry.itemDefinitions.find((item) => item.id === itemId)!.nameKey,
      );
      const tenthLabel = resolveLabel(itemIds[9]!);
      const eleventhLabel = resolveLabel(itemIds[10]!);
      const findDialogRow = (label: string) =>
        [...container.querySelectorAll<HTMLElement>(".warehouse-stats-row:not(.warehouse-stats-row-head)")]
          .find((row) => row.querySelector(".warehouse-stats-item-cell")?.getAttribute("title") === label)!;

      const tenthButton = findDialogRow(tenthLabel).querySelector<HTMLButtonElement>("button.warehouse-stats-pin-button")!;
      expect(tenthButton.disabled).toBe(false);
      await act(async () => {
        tenthButton.click();
      });

      expect(container.querySelector(".warehouse-stats-pin-counter")?.textContent).toContain("10/10");
      expect(tenthButton.getAttribute("aria-pressed")).toBe("true");
      const eleventhButton = findDialogRow(eleventhLabel).querySelector<HTMLButtonElement>("button.warehouse-stats-pin-button")!;
      expect(eleventhButton.disabled).toBe(true);
      expect(JSON.parse(localStorage.getItem(WAREHOUSE_PINNED_ITEMS_KEY) ?? "[]")).toEqual(itemIds.slice(0, 10));

      await clickTestElement(eleventhButton);
      expect(eleventhButton.getAttribute("aria-pressed")).toBe("false");
      expect(container.querySelector(".warehouse-stats-pin-counter")?.textContent).toContain("10/10");
      await clickTestElement(tenthButton);
      expect(container.querySelector(".warehouse-stats-pin-counter")?.textContent).toContain("9/10");
      expect(eleventhButton.disabled).toBe(false);
      await clickTestElement(eleventhButton);
      expect(eleventhButton.getAttribute("aria-pressed")).toBe("true");
      expect(container.querySelector(".warehouse-stats-pin-counter")?.textContent).toContain("10/10");
      expect(JSON.parse(localStorage.getItem(WAREHOUSE_PINNED_ITEMS_KEY) ?? "[]")).toEqual([
        ...itemIds.slice(0, 9),
        itemIds[10],
      ]);
    } finally {
      await mountedDialog?.unmount();
      await mountedPanel?.unmount();
      editor.dispose();
      app.dispose();
    }
  });
});

describe("useStabilizedCompactWarehouseEntries 定时器重排与重置", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("在冷却期到期后自动触发定时重排，并在 resetKey 变更时重置顺序", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);

    const baseEntries = Array.from({ length: 11 }, (_, index) =>
      createStatsEntry(`item_${String(index + 1).padStart(2, "0")}`, {
        displayOrder: index + 1,
        producedPerMinute: 110 - index * 10,
        warehouseCount: index + 1,
      }),
    );

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    const readIds = () => [...container.querySelectorAll("li")].map((li) => li.dataset.itemId);
    const readTexts = () => [...container.querySelectorAll("li")].map((li) => li.textContent);

    try {
      await act(async () => {
        root.render(createElement(StabilizedCompactHarness, {
          entries: baseEntries,
          resetKey: "base_1",
          hasStats: true,
        }));
        await Promise.resolve();
      });
      expect(readIds()).toEqual([
        "item_01",
        "item_02",
        "item_03",
        "item_04",
        "item_05",
        "item_06",
        "item_07",
        "item_08",
        "item_09",
        "item_10",
      ]);

      // 冷却期内 item_11 显著反超且 item_01 数值变化：行序保持不变但数值实时更新
      const surgedEntries = baseEntries.map((entry) => {
        if (entry.itemId === "item_01") return { ...entry, producedPerMinute: 105, warehouseCount: 99 };
        if (entry.itemId === "item_11") return { ...entry, producedPerMinute: 999, warehouseCount: 77 };
        return entry;
      });
      await act(async () => {
        root.render(createElement(StabilizedCompactHarness, {
          entries: surgedEntries,
          resetKey: "base_1",
          hasStats: true,
        }));
        await Promise.resolve();
      });
      expect(readIds()).not.toContain("item_11");
      expect(readTexts()[0]).toBe("item_01:105:99");

      // 推进未满 3000ms 时仍不重排
      await act(async () => {
        vi.advanceTimersByTime(COMPACT_REORDER_INTERVAL_MS - 1);
        await Promise.resolve();
      });
      expect(readIds()).not.toContain("item_11");

      // 到期满 3000ms 后定时器自动触发重排，item_11 进入榜单并升至顶部
      await act(async () => {
        vi.advanceTimersByTime(1);
        await Promise.resolve();
      });
      expect(readIds()[0]).toBe("item_11");
      expect(readIds()).not.toContain("item_10");

      // resetKey 改变时立即重置排序状态
      const resetEntries = baseEntries.map((entry) =>
        entry.itemId === "item_10" ? { ...entry, producedPerMinute: 2000 } : entry,
      );
      await act(async () => {
        root.render(createElement(StabilizedCompactHarness, {
          entries: resetEntries,
          resetKey: "base_2",
          hasStats: true,
        }));
        await Promise.resolve();
      });
      expect(readIds()[0]).toBe("item_10");
    } finally {
      await act(async () => {
        root.unmount();
      });
      container.remove();
    }
  });
});
