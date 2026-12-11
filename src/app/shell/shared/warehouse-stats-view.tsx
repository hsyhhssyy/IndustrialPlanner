import { useCallback, useEffect, useMemo, useState } from "react";

import type { AppHost } from "@/app/host/app-host";
import type { WarehouseItemStatsReadModel, WarehouseStatsReadModel } from "@/domain/simulation";
import type { ItemDefinition } from "@/domain/registry/types/item-definition";
import styles from "@/app/shell/app-shell.module.scss";
import { cm } from "@/app/shell/shared/css-module-class";
import LucidePackagePlus from "~icons/lucide/package-plus";
import LucidePackageMinus from "~icons/lucide/package-minus";
import LucidePin from "~icons/lucide/pin";
import LucidePinOff from "~icons/lucide/pin-off";
import { createItemIconAssetUrl } from "@/shared/browser/public-asset-url";
import type { PinyinSearchTerms } from "@/shared/pinyin-search";

const WAREHOUSE_STATS_INTERVAL_MS = 250;
const WAREHOUSE_PINNED_ITEMS_KEY = "v3-warehouse-pinned-items";
const WAREHOUSE_PINNED_ITEMS_EVENT = "warehouse-pinned-items-changed";
const MAX_PINNED_ITEMS = 10;
export const COMPACT_WAREHOUSE_MAX_ITEMS = 10;
export const COMPACT_REORDER_INTERVAL_MS = 3000;
export const COMPACT_THROUGHPUT_HYSTERESIS_RATIO = 1.1;
export const COMPACT_THROUGHPUT_HYSTERESIS_OFFSET = 1;

export type WarehouseStatsEntry = {
  readonly itemId: string;
  readonly item: ItemDefinition | null;
  readonly label: string;
  readonly iconSrc: string;
  readonly producedPerMinute: number;
  readonly consumedPerMinute: number;
  readonly warehouseCount: number;
  readonly infinite: boolean;
  readonly lastChangedTick: number;
  readonly pinned: boolean;
  readonly statsWindowReady: boolean;
};

export type WarehouseStatsViewMode = "compact" | "dialog";

/** 仓库统计条目构造底表范围 */
export type WarehouseStatsScope = "recorded" | "recorded-and-pinned" | "all-items";

/** 构造仓库统计条目列表的参数 */
export interface BuildWarehouseStatsEntriesOptions {
  readonly appHost: AppHost;
  readonly stats: WarehouseStatsReadModel | null;
  readonly pinnedItemIds: readonly string[];
  readonly scope?: WarehouseStatsScope;
  /** 显式传入当前语言（用于触发上层 useMemo 与 MobX 依赖刷新） */
  readonly locale?: string;
  /** 显式传入物品定义表（用于触发上层 useMemo 依赖刷新） */
  readonly itemDefinitions?: readonly ItemDefinition[];
}

/** 左侧紧凑仓库统计表去抖动排序状态 */
export interface CompactWarehouseOrderState {
  readonly orderedRecentIds: readonly string[];
  readonly lastReorderAtMs: number | null;
}

interface CompactWarehouseStabilizerHookState {
  readonly resetKey: string;
  readonly hasStats: boolean;
  readonly orderState: CompactWarehouseOrderState;
}

const INITIAL_COMPACT_ORDER_STATE: CompactWarehouseOrderState = {
  orderedRecentIds: [],
  lastReorderAtMs: null,
};

export function useWarehouseStats(appHost: AppHost, active = true) {
  const [stats, setStats] = useState<WarehouseStatsReadModel | null>(() => (
    active ? appHost.workspace.simulation?.queries.getWarehouseStats() ?? null : null
  ));

  useEffect(() => {
    if (!active) return;
    const tick = () => {
      const next = appHost.workspace.simulation?.queries.getWarehouseStats() ?? null;
      // 暂停时 Query 仍返回副本；相同数值保留引用，避免整个面板重新创建 JSX。
      setStats((previous) => sameWarehouseStats(previous, next) ? previous : next);
    };

    tick();
    const intervalId = window.setInterval(tick, WAREHOUSE_STATS_INTERVAL_MS);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [active, appHost]);

  return stats;
}

function sameWarehouseStats(left: WarehouseStatsReadModel | null, right: WarehouseStatsReadModel | null): boolean {
  if (left === right) return true;
  if (left === null || right === null || left.statsWindowReady !== right.statsWindowReady) return false;
  const keys = Object.keys(left.items);
  return keys.length === Object.keys(right.items).length && keys.every((key) => {
    const a = left.items[key]!;
    const b = right.items[key];
    return b !== undefined && a.producedPerMinute === b.producedPerMinute
      && a.consumedPerMinute === b.consumedPerMinute && a.warehouseCount === b.warehouseCount
      && a.infinite === b.infinite && a.lastChangedTick === b.lastChangedTick;
  });
}

export function useWarehousePinnedItems(appHost: AppHost) {
  const [pinnedItemIds, setPinnedItemIds] = useState<readonly string[]>(() => loadPinnedItemIds(appHost));

  useEffect(() => {
    const syncPinnedItems = () => {
      setPinnedItemIds(loadPinnedItemIds(appHost));
    };

    window.addEventListener(WAREHOUSE_PINNED_ITEMS_EVENT, syncPinnedItems);
    window.addEventListener("storage", syncPinnedItems);

    return () => {
      window.removeEventListener(WAREHOUSE_PINNED_ITEMS_EVENT, syncPinnedItems);
      window.removeEventListener("storage", syncPinnedItems);
    };
  }, [appHost]);

  const togglePinned = useCallback((itemId: string) => {
    setPinnedItemIds((current) => {
      const exists = current.includes(itemId);
      const next = exists
        ? current.filter((candidate) => candidate !== itemId)
        : current.length >= MAX_PINNED_ITEMS
          ? current
          : [...current, itemId];
      savePinnedItemIds(next);
      window.setTimeout(() => {
        window.dispatchEvent(new Event(WAREHOUSE_PINNED_ITEMS_EVENT));
      }, 0);
      return next;
    });
  }, []);

  return { pinnedItemIds, togglePinned, maxPinnedItems: MAX_PINNED_ITEMS };
}

/**
 * 根据选定底表范围构造并固定排序仓库统计条目。
 * - `recorded`（默认）：仅包含 `stats.items`，`stats === null` 时返回空数组。
 * - `recorded-and-pinned`：包含 `stats.items` 与 `pinnedItemIds` 并集，未产生统计的置顶项补默认零值。
 * - `all-items`：以全部已登记物品为底表，合并 `stats?.items` 并防御性保留仅存在于统计或置顶列表中的条目。
 */
export function buildWarehouseStatsEntries(
  options: BuildWarehouseStatsEntriesOptions,
): readonly WarehouseStatsEntry[] {
  const scope = options.scope ?? "recorded";
  // AI-REMOVED 2026-12-06:
  // Reason: recorded-and-pinned 与 all-items 模式需要在 stats === null 时继续构造底表条目。
  // Trigger: Issue #50 要求详情弹窗在未仿真时展示全量物品，且左侧紧凑面板在未仿真时保留已置顶物品。
  // Evidence: 仅当默认 recorded 模式且 stats === null 时直接返回空数组以保持向后兼容。
  // Replacement: scope === "recorded" && options.stats === null 时早返回，其余模式按目标集合补默认零值。
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // if (options.stats === null) {
  //   return [];
  // }
  if (scope === "recorded" && options.stats === null) {
    return [];
  }

  const t = options.appHost.actions.translate;
  const itemDefinitions = options.itemDefinitions ?? options.appHost.workspace.registry.itemDefinitions;
  const itemById = new Map(itemDefinitions.map((item) => [item.id, item]));
  const pinnedSet = new Set(options.pinnedItemIds);
  const statsItems: Readonly<Record<string, WarehouseItemStatsReadModel>> = options.stats?.items ?? {};
  const statsWindowReady = options.stats?.statsWindowReady ?? false;

  // AI-REMOVED 2026-12-06:
  // Reason: 底表不再局限于 options.stats.items，需按 scope 合并已登记物品、统计记录与置顶列表。
  // Trigger: Issue #50 详情弹窗全物品底表及未仿真显示置顶物品需求。
  // Evidence: targetItemIds 统一去重收集后映射默认数值与实时统计数值。
  // Replacement: 下方基于 targetItemIds 的集合构造流程。
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // return Object.entries(options.stats.items)
  //   .map(([itemId, stats]) => {
  //     const item = itemById.get(itemId) ?? null;
  //     return {
  //       itemId,
  //       item,
  //       label: item === null ? itemId : t(item.nameKey),
  //       iconSrc: createItemIconAssetUrl(item?.iconId ?? itemId),
  //       producedPerMinute: stats.producedPerMinute,
  //       consumedPerMinute: stats.consumedPerMinute,
  //       warehouseCount: stats.warehouseCount,
  //       infinite: stats.infinite,
  //       lastChangedTick: stats.lastChangedTick,
  //       pinned: pinnedSet.has(itemId),
  //       statsWindowReady,
  //     };
  //   })
  //   .sort(compareWarehouseStatsEntry);
  const targetItemIds = new Set<string>();
  if (scope === "all-items") {
    for (const item of itemDefinitions) {
      targetItemIds.add(item.id);
    }
  }
  for (const itemId of Object.keys(statsItems)) {
    targetItemIds.add(itemId);
  }
  if (scope === "recorded-and-pinned" || scope === "all-items") {
    for (const itemId of options.pinnedItemIds) {
      targetItemIds.add(itemId);
    }
  }

  return Array.from(targetItemIds)
    .map((itemId) => {
      const item = itemById.get(itemId) ?? null;
      const itemStats = Object.hasOwn(statsItems, itemId) ? statsItems[itemId] : undefined;
      return {
        itemId,
        item,
        label: item === null ? itemId : t(item.nameKey),
        iconSrc: createItemIconAssetUrl(item?.iconId ?? itemId),
        producedPerMinute: itemStats?.producedPerMinute ?? 0,
        consumedPerMinute: itemStats?.consumedPerMinute ?? 0,
        warehouseCount: itemStats?.warehouseCount ?? 0,
        infinite: itemStats?.infinite ?? false,
        lastChangedTick: itemStats?.lastChangedTick ?? 0,
        pinned: pinnedSet.has(itemId),
        statsWindowReady,
      };
    })
    .sort(compareWarehouseStatsEntry);
}

export function WarehouseStatsView({
  appHost,
  entries,
  mode,
  pinnedItemIds,
  pinyinByLabel,
  query = "",
  onTogglePinned,
  onSetStock,
}: {
  readonly appHost: AppHost;
  readonly entries: readonly WarehouseStatsEntry[];
  readonly mode: WarehouseStatsViewMode;
  readonly pinnedItemIds: readonly string[];
  readonly pinyinByLabel?: ReadonlyMap<string, PinyinSearchTerms>;
  readonly query?: string;
  readonly onTogglePinned: (itemId: string) => void;
  readonly onSetStock?: (itemId: string, target: "full" | "empty") => Promise<void>;
}) {
  const t = appHost.actions.translate;
  const normalizedQuery = query.trim().toLocaleLowerCase();
  const pinnedSet = new Set(pinnedItemIds);
  // 详情视图随弹窗关闭而卸载，打开时的置顶集合用于固定本次的分组。
  const [pinnedOnOpen] = useState(() => mode === "dialog" ? new Set(pinnedItemIds) : null);
  const orderedEntries = useMemo(() => {
    if (pinnedOnOpen === null || pinnedOnOpen.size === 0) return entries;
    const pinned: WarehouseStatsEntry[] = [];
    const unpinned: WarehouseStatsEntry[] = [];
    for (const entry of entries) {
      (pinnedOnOpen.has(entry.itemId) ? pinned : unpinned).push(entry);
    }
    return pinned.concat(unpinned);
  }, [entries, pinnedOnOpen]);
  const filteredEntries = normalizedQuery.length === 0
    ? orderedEntries
    : orderedEntries.filter((entry) => {
      const pinyin = pinyinByLabel?.get(entry.label);
      return entry.label.toLocaleLowerCase().includes(normalizedQuery)
        || entry.itemId.toLocaleLowerCase().includes(normalizedQuery)
        || (pinyin !== undefined && (pinyin.full.includes(normalizedQuery) || pinyin.initial.includes(normalizedQuery)));
    });

  if (filteredEntries.length === 0) {
    const emptyKey = normalizedQuery.length === 0 ? "warehouseStats.empty" : "warehouseStats.noResults";
    return (
      <div className={cm(styles, mode === "compact" ? "warehouse-stats-empty" : "warehouse-stats-dialog-empty")}>
        {t(emptyKey)}
      </div>
    );
  }

  return (
    <div
      className={cm(styles, mode === "compact" ? "warehouse-stats-table" : "warehouse-stats-table warehouse-stats-table-dialog")}
      data-device-class={mode === "compact" ? appHost.state.screenProfile.deviceClass : undefined}
      data-stock-actions={mode === "dialog" && onSetStock !== undefined ? "enabled" : undefined}
    >
      <div className={cm(styles, "warehouse-stats-row warehouse-stats-row-head")}>
        <span>{t("warehouseStats.item")}</span>
        <span className={cm(styles, "warehouse-stats-head-number")}>{t("warehouseStats.produced")}</span>
        <span className={cm(styles, "warehouse-stats-head-number")}>{t("warehouseStats.consumed")}</span>
        <span className={cm(styles, "warehouse-stats-head-number")}>{t("warehouseStats.stock")}</span>
        {mode === "dialog" ? (
          <span className={cm(styles, "warehouse-stats-head-actions")}>
            {t(onSetStock === undefined ? "warehouseStats.pin" : "warehouseStats.actions")}
          </span>
        ) : null}
      </div>
      {filteredEntries.map((entry) => {
        const canPin = entry.pinned || pinnedSet.size < MAX_PINNED_ITEMS;
        return (
          <div className={cm(styles, entry.pinned ? "warehouse-stats-row is-pinned" : "warehouse-stats-row")} key={entry.itemId}>
            <span className={cm(styles, "warehouse-stats-item-cell")} title={entry.label}>
              <img alt="" aria-hidden="true" draggable={false} src={entry.iconSrc} />
              <span>{entry.label}</span>
            </span>
            <span className={cm(styles, "warehouse-stats-number")}>{entry.statsWindowReady ? formatStatsNumber(entry.producedPerMinute) : "---"}</span>
            <span className={cm(styles, "warehouse-stats-number")}>{entry.statsWindowReady ? formatStatsNumber(entry.consumedPerMinute) : "---"}</span>
            <span className={cm(styles, "warehouse-stats-number")}>{entry.infinite ? "∞" : formatStatsNumber(entry.warehouseCount)}</span>
            {mode === "dialog" ? (
              <div className={cm(styles, "warehouse-stats-row-actions")}>
                <button
                  aria-pressed={entry.pinned}
                  className={cm(styles, entry.pinned ? "warehouse-stats-pin-button is-active" : "warehouse-stats-pin-button")}
                  disabled={!canPin}
                  onClick={() => onTogglePinned(entry.itemId)}
                  title={entry.pinned ? t("warehouseStats.unpin") : t("warehouseStats.pin")}
                  type="button"
                >
                  {entry.pinned ? <LucidePinOff /> : <LucidePin />}
                </button>
                {!entry.infinite && onSetStock !== undefined ? (
                  <>
                    <button
                      aria-label={`${t("warehouseStats.fillStock")} ${entry.label}`}
                      className={cm(styles, "warehouse-stats-pin-button")}
                      onClick={async () => { await onSetStock(entry.itemId, "full"); }}
                      title={t("warehouseStats.fillStock")}
                      type="button"
                    >
                      <LucidePackagePlus aria-hidden="true" />
                    </button>
                    <button
                      aria-label={`${t("warehouseStats.clearStock")} ${entry.label}`}
                      className={cm(styles, "warehouse-stats-pin-button")}
                      onClick={async () => { await onSetStock(entry.itemId, "empty"); }}
                      title={t("warehouseStats.clearStock")}
                      type="button"
                    >
                      <LucidePackageMinus aria-hidden="true" />
                    </button>
                  </>
                ) : null}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/** 判断仓库条目是否属于当前活跃产线物品 */
export function isActiveWarehouseEntry(entry: WarehouseStatsEntry): boolean {
  if (entry.statsWindowReady) {
    return entry.producedPerMinute > 0 || entry.consumedPerMinute > 0;
  }
  return entry.lastChangedTick > 0;
}

/** 左侧紧凑表非置顶项的目标优先级比较器 */
export function compareCompactRecentTarget(left: WarehouseStatsEntry, right: WarehouseStatsEntry): number {
  const leftActive = isActiveWarehouseEntry(left);
  const rightActive = isActiveWarehouseEntry(right);
  if (leftActive !== rightActive) {
    return leftActive ? -1 : 1;
  }

  if (leftActive && left.statsWindowReady && right.statsWindowReady) {
    const throughputDiff = getEntryThroughput(right) - getEntryThroughput(left);
    if (throughputDiff !== 0) {
      return throughputDiff;
    }
  }

  return compareWarehouseStatsEntry(left, right);
}

/** 创建紧凑仓库统计表稳定器的初始状态 */
export function createInitialCompactWarehouseOrderState(): CompactWarehouseOrderState {
  return INITIAL_COMPACT_ORDER_STATE;
}

/**
 * 推进左侧紧凑仓库统计表的去抖动排序状态。
 * - 置顶项始终即时响应，固定排在顶部（最多 10 个）。
 * - 冷却期内保持已有非置顶项顺序不变，仅刷新数据、移除已消失项并立即补齐空位。
 * - 冷却期满后按分层优先级与边缘滞回阈值执行一次重排。
 */
export function advanceCompactWarehouseOrderState(
  state: CompactWarehouseOrderState,
  options: {
    readonly entries: readonly WarehouseStatsEntry[];
    readonly nowMs: number;
    readonly reorderIntervalMs?: number;
    readonly reset?: boolean;
  },
): {
  readonly state: CompactWarehouseOrderState;
  readonly compactEntries: readonly WarehouseStatsEntry[];
} {
  const reorderIntervalMs = options.reorderIntervalMs ?? COMPACT_REORDER_INTERVAL_MS;
  const baseState = options.reset === true ? INITIAL_COMPACT_ORDER_STATE : state;
  const pinned = resolveCompactPinnedEntries(options.entries);
  const slotCount = Math.max(0, COMPACT_WAREHOUSE_MAX_ITEMS - pinned.length);
  const recentPool = options.entries.filter((entry) => !entry.pinned);
  const recentById = new Map(recentPool.map((entry) => [entry.itemId, entry]));

  if (slotCount === 0 || recentPool.length === 0) {
    return {
      state: INITIAL_COMPACT_ORDER_STATE,
      compactEntries: pinned,
    };
  }

  const filledIds = resolveImmediateCompactRecentIds(
    baseState.orderedRecentIds,
    recentPool,
    recentById,
    slotCount,
  );

  if (baseState.lastReorderAtMs === null) {
    return {
      state: {
        orderedRecentIds: filledIds,
        lastReorderAtMs: options.nowMs,
      },
      compactEntries: mapCompactEntries(pinned, filledIds, recentById),
    };
  }

  const elapsedMs = options.nowMs - baseState.lastReorderAtMs;
  if (elapsedMs < reorderIntervalMs) {
    return {
      state: {
        orderedRecentIds: filledIds,
        lastReorderAtMs: baseState.lastReorderAtMs,
      },
      compactEntries: mapCompactEntries(pinned, filledIds, recentById),
    };
  }

  const reorderedIds = reorderCompactRecentIds(filledIds, recentPool, recentById);
  const orderChanged = !areStringArraysEqual(reorderedIds, filledIds);
  const nextIds = orderChanged ? reorderedIds : filledIds;

  return {
    state: {
      orderedRecentIds: nextIds,
      lastReorderAtMs: options.nowMs,
    },
    compactEntries: mapCompactEntries(pinned, nextIds, recentById),
  };
}

/** 在 React 组件中维护左侧紧凑仓库统计表的去抖动顺序并实时刷新数值 */
export function useStabilizedCompactWarehouseEntries(options: {
  readonly entries: readonly WarehouseStatsEntry[];
  readonly active: boolean;
  readonly resetKey: string;
  readonly hasStats: boolean;
  readonly reorderIntervalMs?: number;
}): readonly WarehouseStatsEntry[] {
  const {
    entries,
    active,
    resetKey,
    hasStats,
    reorderIntervalMs = COMPACT_REORDER_INTERVAL_MS,
  } = options;

  const [hookState, setHookState] = useState<CompactWarehouseStabilizerHookState>(() => ({
    resetKey,
    hasStats,
    orderState: INITIAL_COMPACT_ORDER_STATE,
  }));

  const effectiveOrderState = useMemo(
    () => (
      hookState.resetKey === resetKey && hookState.hasStats === hasStats
        ? hookState.orderState
        : INITIAL_COMPACT_ORDER_STATE
    ),
    [hasStats, hookState, resetKey],
  );

  const compactEntries = useMemo(
    () => projectCompactWarehouseEntries(effectiveOrderState, entries),
    [effectiveOrderState, entries],
  );

  useEffect(() => {
    let cancelled = false;
    let timeoutId: number | null = null;

    const commitAdvance = (nowMs: number) => {
      if (cancelled) return;
      setHookState((previous) => {
        const shouldReset = previous.resetKey !== resetKey || previous.hasStats !== hasStats;
        const baseState = shouldReset ? INITIAL_COMPACT_ORDER_STATE : previous.orderState;
        const { state: nextOrderState } = advanceCompactWarehouseOrderState(baseState, {
          entries,
          nowMs,
          reorderIntervalMs,
          reset: shouldReset,
        });
        if (!shouldReset && sameCompactWarehouseOrderState(previous.orderState, nextOrderState)) {
          return previous;
        }
        return {
          resetKey,
          hasStats,
          orderState: nextOrderState,
        };
      });
    };

    queueMicrotask(() => {
      if (cancelled) return;
      if (!active) {
        setHookState((previous) => (
          previous.resetKey === resetKey && previous.hasStats === hasStats
            ? previous
            : {
              resetKey,
              hasStats,
              orderState: INITIAL_COMPACT_ORDER_STATE,
            }
        ));
        return;
      }
      commitAdvance(Date.now());
    });

    const scheduleReorderCheck = () => {
      if (!active || !hasStats || cancelled) {
        return;
      }
      const lastAt = effectiveOrderState.lastReorderAtMs;
      if (lastAt === null) {
        return;
      }
      const elapsedMs = Math.max(0, Date.now() - lastAt);
      if (elapsedMs >= reorderIntervalMs) {
        return;
      }
      const remainingMs = reorderIntervalMs - elapsedMs;
      timeoutId = window.setTimeout(() => {
        if (cancelled) return;
        const nowMs = Date.now();
        if (nowMs - lastAt < reorderIntervalMs) {
          scheduleReorderCheck();
          return;
        }
        commitAdvance(nowMs);
      }, remainingMs);
    };

    scheduleReorderCheck();

    return () => {
      cancelled = true;
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
      }
    };
  }, [active, effectiveOrderState.lastReorderAtMs, entries, hasStats, reorderIntervalMs, resetKey]);

  return compactEntries;
}

/** 单帧无状态计算左侧紧凑仓库统计表展示条目 */
export function resolveCompactWarehouseEntries(entries: readonly WarehouseStatsEntry[]): readonly WarehouseStatsEntry[] {
  const pinned = resolveCompactPinnedEntries(entries);
  // AI-REMOVED 2026-12-06:
  // Reason: 紧凑面板非置顶项禁止按瞬时 lastChangedTick 抢位，统一改为分层 + 吞吐量目标比较器。
  // Trigger: Issue #47 修复左侧仓库统计频繁换位与顺序抖动。
  // Evidence: compareCompactRecentTarget 在窗口未就绪或静默层按固定顺序排列，就绪活跃层按吞吐量降序。
  // Replacement: compareCompactRecentTarget。
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // const pinned = entries.filter((entry) => entry.pinned);
  // const recent = entries
  //   .filter((entry) => !entry.pinned)
  //   .sort((left, right) => right.lastChangedTick - left.lastChangedTick || compareWarehouseStatsEntry(left, right))
  //   .slice(0, Math.max(0, 10 - pinned.length));
  const recent = entries
    .filter((entry) => !entry.pinned)
    .sort(compareCompactRecentTarget)
    .slice(0, Math.max(0, COMPACT_WAREHOUSE_MAX_ITEMS - pinned.length));
  return [...pinned, ...recent];
}

export function formatStatsNumber(value: number): string {
  if (!Number.isFinite(value)) {
    return "∞";
  }
  if (Math.abs(value) < 0.005) {
    return "0";
  }
  const rounded = Math.round(value * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2).replace(/0+$/, "").replace(/\.$/, "");
}

/** 按固定配置权重（displayOrder → itemId）比较仓库统计条目 */
export function compareWarehouseStatsEntry(left: WarehouseStatsEntry, right: WarehouseStatsEntry): number {
  // AI-REMOVED 2026-12-06:
  // Reason: 详情弹窗全物品顺序应保持严格固定，置顶操作不应引起整行位置跳动；紧凑面板另行将 pinned 置顶。
  // Trigger: Issue #50 要求详情弹窗全物品固定排序。
  // Evidence: resolveCompactWarehouseEntries 与 advanceCompactWarehouseOrderState 显式将置顶项排在前面。
  // Replacement: 仅按 displayOrder 升序与 itemId 字典序排序。
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // if (left.pinned !== right.pinned) {
  //   return left.pinned ? -1 : 1;
  // }

  const leftOrder = left.item?.displayOrder ?? Number.MAX_SAFE_INTEGER;
  const rightOrder = right.item?.displayOrder ?? Number.MAX_SAFE_INTEGER;
  if (leftOrder !== rightOrder) {
    return leftOrder - rightOrder;
  }

  return left.itemId.localeCompare(right.itemId);
}

function getEntryThroughput(entry: WarehouseStatsEntry): number {
  return entry.producedPerMinute + entry.consumedPerMinute;
}

function hasSignificantThroughputLead(
  candidate: WarehouseStatsEntry,
  incumbent: WarehouseStatsEntry,
): boolean {
  return (
    getEntryThroughput(candidate)
    > getEntryThroughput(incumbent) * COMPACT_THROUGHPUT_HYSTERESIS_RATIO
      + COMPACT_THROUGHPUT_HYSTERESIS_OFFSET
  );
}

function canDisplaceKeptEntry(
  candidate: WarehouseStatsEntry,
  weakestKept: WarehouseStatsEntry,
): boolean {
  if (compareCompactRecentTarget(candidate, weakestKept) >= 0) {
    return false;
  }
  const candidateActive = isActiveWarehouseEntry(candidate);
  const weakestActive = isActiveWarehouseEntry(weakestKept);
  if (candidateActive && !weakestActive) {
    return true;
  }
  if (
    candidateActive
    && weakestActive
    && candidate.statsWindowReady
    && weakestKept.statsWindowReady
  ) {
    return hasSignificantThroughputLead(candidate, weakestKept);
  }
  return true;
}

function resolveCompactPinnedEntries(entries: readonly WarehouseStatsEntry[]): readonly WarehouseStatsEntry[] {
  return entries
    .filter((entry) => entry.pinned)
    .sort(compareWarehouseStatsEntry)
    .slice(0, COMPACT_WAREHOUSE_MAX_ITEMS);
}

function resolveImmediateCompactRecentIds(
  orderedRecentIds: readonly string[],
  recentPool: readonly WarehouseStatsEntry[],
  recentById: ReadonlyMap<string, WarehouseStatsEntry>,
  slotCount: number,
): readonly string[] {
  if (slotCount <= 0 || recentPool.length === 0) {
    return [];
  }

  const keptIds: string[] = [];
  const keptSet = new Set<string>();
  for (const itemId of orderedRecentIds) {
    if (!recentById.has(itemId) || keptSet.has(itemId)) {
      continue;
    }
    keptIds.push(itemId);
    keptSet.add(itemId);
    if (keptIds.length >= slotCount) {
      return keptIds;
    }
  }

  if (keptIds.length < slotCount) {
    const missingCount = slotCount - keptIds.length;
    const additions = recentPool
      .filter((entry) => !keptSet.has(entry.itemId))
      .sort(compareCompactRecentTarget)
      .slice(0, missingCount);
    for (const entry of additions) {
      keptIds.push(entry.itemId);
    }
  }

  return keptIds;
}

function projectCompactWarehouseEntries(
  orderState: CompactWarehouseOrderState,
  entries: readonly WarehouseStatsEntry[],
): readonly WarehouseStatsEntry[] {
  const pinned = resolveCompactPinnedEntries(entries);
  const slotCount = Math.max(0, COMPACT_WAREHOUSE_MAX_ITEMS - pinned.length);
  const recentPool = entries.filter((entry) => !entry.pinned);
  const recentById = new Map(recentPool.map((entry) => [entry.itemId, entry]));
  const recentIds = resolveImmediateCompactRecentIds(
    orderState.orderedRecentIds,
    recentPool,
    recentById,
    slotCount,
  );
  return mapCompactEntries(pinned, recentIds, recentById);
}

function mapCompactEntries(
  pinned: readonly WarehouseStatsEntry[],
  recentIds: readonly string[],
  recentById: ReadonlyMap<string, WarehouseStatsEntry>,
): readonly WarehouseStatsEntry[] {
  const recentEntries: WarehouseStatsEntry[] = [];
  for (const itemId of recentIds) {
    const entry = recentById.get(itemId);
    if (entry !== undefined) {
      recentEntries.push(entry);
    }
  }
  return [...pinned, ...recentEntries];
}

function reorderCompactRecentIds(
  filledIds: readonly string[],
  recentPool: readonly WarehouseStatsEntry[],
  recentById: ReadonlyMap<string, WarehouseStatsEntry>,
): readonly string[] {
  const filledIdSet = new Set(filledIds);
  const keptEntries = filledIds
    .map((itemId) => recentById.get(itemId))
    .filter((entry): entry is WarehouseStatsEntry => entry !== undefined);
  const outsideEntries = recentPool
    .filter((entry) => !filledIdSet.has(entry.itemId))
    .sort(compareCompactRecentTarget);

  const workingKept = [...keptEntries];
  for (const candidate of outsideEntries) {
    let weakestIndex = 0;
    for (let index = 1; index < workingKept.length; index += 1) {
      const current = workingKept[index];
      const weakest = workingKept[weakestIndex];
      if (
        current !== undefined
        && weakest !== undefined
        && compareCompactRecentTarget(current, weakest) > 0
      ) {
        weakestIndex = index;
      }
    }
    const weakestKept = workingKept[weakestIndex];
    if (weakestKept === undefined || !canDisplaceKeptEntry(candidate, weakestKept)) {
      break;
    }
    workingKept[weakestIndex] = candidate;
  }

  const workingIdSet = new Set(workingKept.map((entry) => entry.itemId));
  const survivingExisting = filledIds
    .filter((itemId) => workingIdSet.has(itemId))
    .map((itemId) => recentById.get(itemId))
    .filter((entry): entry is WarehouseStatsEntry => entry !== undefined);
  const incomingEntries = workingKept
    .filter((entry) => !filledIdSet.has(entry.itemId))
    .sort(compareCompactRecentTarget);

  const existingActive = survivingExisting.filter((entry) => isActiveWarehouseEntry(entry));
  const incomingActive = incomingEntries.filter((entry) => isActiveWarehouseEntry(entry));
  const orderedActive = orderActiveCompactEntries(existingActive, incomingActive);

  const silentEntries = [...survivingExisting, ...incomingEntries]
    .filter((entry) => !isActiveWarehouseEntry(entry))
    .sort(compareWarehouseStatsEntry);

  return [...orderedActive, ...silentEntries].map((entry) => entry.itemId);
}

function orderActiveCompactEntries(
  existingActive: readonly WarehouseStatsEntry[],
  incomingActive: readonly WarehouseStatsEntry[],
): readonly WarehouseStatsEntry[] {
  const combined = [...existingActive, ...incomingActive];
  if (combined.length <= 1) {
    return combined;
  }

  if (!combined.every((entry) => entry.statsWindowReady)) {
    return combined.sort(compareCompactRecentTarget);
  }

  // 自顶向下全局滞回比对：找到第一个被当前项显著领先的在位项并插入其前，
  // 既消除相邻滞回阻塞墙，又在数学上保证已排序列满足全局滞回不变式。
  const ordered: WarehouseStatsEntry[] = [];
  const insertByHysteresis = (entry: WarehouseStatsEntry) => {
    const insertIndex = ordered.findIndex((incumbent) => hasSignificantThroughputLead(entry, incumbent));
    if (insertIndex === -1) {
      ordered.push(entry);
    } else {
      ordered.splice(insertIndex, 0, entry);
    }
  };

  for (const entry of existingActive) {
    insertByHysteresis(entry);
  }
  for (const entry of incomingActive) {
    insertByHysteresis(entry);
  }

  return ordered;
}

function areStringArraysEqual(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index]);
}

function sameCompactWarehouseOrderState(
  left: CompactWarehouseOrderState,
  right: CompactWarehouseOrderState,
): boolean {
  return (
    left.lastReorderAtMs === right.lastReorderAtMs
    && areStringArraysEqual(left.orderedRecentIds, right.orderedRecentIds)
  );
}

function loadPinnedItemIds(appHost: AppHost): readonly string[] {
  try {
    const raw = window.localStorage.getItem(WAREHOUSE_PINNED_ITEMS_KEY);
    if (raw === null) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const validItemIds = new Set(appHost.workspace.registry.itemDefinitions.map((item) => item.id));
    return Array.from(
      new Set(
        parsed.filter((value): value is string => typeof value === "string" && validItemIds.has(value)),
      ),
    ).slice(0, MAX_PINNED_ITEMS);
  } catch {
    return [];
  }
}

function savePinnedItemIds(itemIds: readonly string[]): void {
  try {
    window.localStorage.setItem(WAREHOUSE_PINNED_ITEMS_KEY, JSON.stringify(itemIds.slice(0, MAX_PINNED_ITEMS)));
  } catch {
    // localStorage may be unavailable in private contexts.
  }
}
