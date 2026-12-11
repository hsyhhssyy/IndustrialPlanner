import { useMemo, useState, type CSSProperties } from "react";
import { observer } from "mobx-react-lite";
import LucideSearch from "~icons/lucide/search";

import type { AppHost } from "@/app/host/app-host";
import { createPinyinSearchTerms, type PinyinSearchTerms } from "@/shared/pinyin-search";
import { getRegionalWarehouseItemCapacity } from "@/shared/regional-warehouse-capacity";
import { selectDocumentBaseId } from "@/shared/snapshot/world-document-selection";
import { useEditorDocumentSnapshot } from "../hooks";
import { DialogShell } from "@/app/shell/shared/dialog-shell";
import {
  buildWarehouseStatsEntries,
  useWarehousePinnedItems,
  useWarehouseStats,
  WarehouseStatsView,
} from "@/app/shell/shared/warehouse-stats-view";
import styles from "@/app/shell/app-shell.module.scss";
import { cm } from "@/app/shell/shared/css-module-class";

function shouldUseImmersiveMaximizedDialog(
  screenProfile: AppHost["state"]["screenProfile"],
): boolean {
  return screenProfile.deviceClass === "mobile" || screenProfile.deviceClass === "tablet";
}

export const WarehouseStatsDialog = observer(function WarehouseStatsDialog({
  appHost,
}: {
  appHost: AppHost;
}) {
  const t = appHost.actions.translate;
  const dialogState = appHost.internalState.workbench.dialogState["warehouse-stats"];
  const isPhoneLayout = appHost.state.screenProfile.deviceClass === "mobile";
  const isMobileCompactLayout = appHost.state.screenProfile.deviceClass === "mobile";
  const [query, setQuery] = useState("");
  const stats = useWarehouseStats(appHost, dialogState.visible);
  const simulation = appHost.workspace.simulation;
  const baseId = useEditorDocumentSnapshot(appHost.workspace.editor, selectDocumentBaseId);
  const regionTag = appHost.workspace.registry.baseDefinitions.find((base) => base.id === baseId)?.tag;
  const canChangeStock = simulation?.state.runningState === "start"
    && regionTag !== undefined
    && getRegionalWarehouseItemCapacity(regionTag) !== null
    && appHost.state.settings.warehouseCapacityEnabledByRegion[regionTag] === true;
  const pinnedItems = useWarehousePinnedItems(appHost);
  const locale = appHost.state.settings.locale;
  const registry = appHost.workspace.registry;
  const entries = useMemo(() => buildWarehouseStatsEntries({
    appHost,
    stats,
    pinnedItemIds: pinnedItems.pinnedItemIds,
    scope: "all-items",
    locale,
    itemDefinitions: registry.itemDefinitions,
  }), [appHost, locale, pinnedItems.pinnedItemIds, registry, stats]);
  const indexPinyin = dialogState.visible && locale === "zh-CN";
  const pinyinByLabel = useMemo(() => {
    if (!indexPinyin) return undefined;
    const termsByLabel = new Map<string, PinyinSearchTerms>();
    for (const item of registry.itemDefinitions) {
      const label = t(item.nameKey);
      if (!termsByLabel.has(label)) {
        termsByLabel.set(label, createPinyinSearchTerms(label.toLocaleLowerCase()));
      }
    }
    return termsByLabel;
  }, [indexPinyin, registry, t]);

  if (!dialogState.visible) {
    return null;
  }

  const shellStyle: CSSProperties | undefined = isPhoneLayout
    ? {
      width: "100%",
      height: "100%",
      minHeight: 0,
      transform: "none",
    }
    : dialogState.width === null && dialogState.height === null
      ? {
        width: "min(880px, 94vw)",
        height: "min(680px, 88vh)",
        minHeight: "480px",
      }
      : undefined;

  return (
    <DialogShell
      bodyClassName="warehouse-stats-dialog-body"
      className="warehouse-stats-dialog"
      closeTitle={t("action.close")}
      compactMobileLayout={isMobileCompactLayout}
      dialogKey="warehouse-stats"
      dialogState={dialogState}
      immersiveMaximized={isPhoneLayout || (dialogState.maximized && shouldUseImmersiveMaximizedDialog(appHost.state.screenProfile))}
      maximizeTitle={t("dialog.maximize")}
      onClose={() => appHost.internalActions.closeDialog("warehouse-stats")}
      onOffsetChange={isPhoneLayout ? undefined : (offsetX, offsetY) => appHost.internalActions.setDialogOffset("warehouse-stats", offsetX, offsetY)}
      onResize={isPhoneLayout ? undefined : (width, height) => appHost.internalActions.setDialogSize("warehouse-stats", width, height)}
      onToggleMaximized={() => appHost.internalActions.toggleDialogMaximized("warehouse-stats")}
      restoreTitle={t("dialog.restore")}
      shellStyle={shellStyle}
      showMaximizeButton={!isPhoneLayout}
      title={t("warehouseStats.dialogTitle")}
      titleId="warehouse-stats-dialog-title"
    >
      <div className={cm(styles, "warehouse-stats-dialog-content")}> 
        <div className={cm(styles, "warehouse-stats-dialog-toolbar")}> 
          <label className={cm(styles, "warehouse-stats-search")}> 
            <LucideSearch aria-hidden="true" />
            <input
              aria-label={t("warehouseStats.search")}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={t("warehouseStats.search")}
              type="search"
              value={query}
            />
          </label>
          <span className={cm(styles, "warehouse-stats-pin-counter")}> 
            {t("warehouseStats.pinnedCount")} {pinnedItems.pinnedItemIds.length}/{pinnedItems.maxPinnedItems}
          </span>
        </div>
        {/* AI-REMOVED 2026-12-06:
         * Reason: 未运行仿真时仓库统计详情弹窗也应展示全量已登记物品并支持搜索和置顶/取消置顶。
         * Trigger: Issue #50 要求未仿真时可打开详情弹窗并展示全物品底表。
         * Evidence: buildWarehouseStatsEntries(scope: "all-items") 已支持 stats === null 时返回全物品条目。
         * Replacement: 直接渲染 WarehouseStatsView，并在 stats !== null && simulation !== null && canChangeStock 时提供库存操作回调。
         * Risk: Low
         * Human Review: Required
         *
         * Original code:
         * {stats === null ? (
         *   <div className={cm(styles, "warehouse-stats-dialog-empty")}>{t("warehouseStats.runToView")}</div>
         * ) : (
         *   <WarehouseStatsView
         *     appHost={appHost}
         *     entries={entries}
         *     mode="dialog"
         *     onSetStock={canChangeStock
         *       ? (itemId, target) => simulation.actions.setWarehouseItemStock(itemId, target)
         *       : undefined}
         *     onTogglePinned={pinnedItems.togglePinned}
         *     pinnedItemIds={pinnedItems.pinnedItemIds}
         *     query={query}
         *   />
         * )}
         */}
        <WarehouseStatsView
          appHost={appHost}
          entries={entries}
          mode="dialog"
          onSetStock={simulation !== null && canChangeStock && stats !== null
            ? (itemId, target) => simulation.actions.setWarehouseItemStock(itemId, target)
            : undefined}
          onTogglePinned={pinnedItems.togglePinned}
          pinnedItemIds={pinnedItems.pinnedItemIds}
          pinyinByLabel={pinyinByLabel}
          query={query}
        />
      </div>
    </DialogShell>
  );
});
