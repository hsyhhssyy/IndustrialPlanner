import { Fragment } from "react";
import { OrangeCloudAccountButton } from "./orange-cloud-account-button";
import { observer } from "mobx-react-lite";
import { WorkbenchIcon } from "@/app/shell/shared/workbench-icons";
import {
  handleUiEvent,
} from "@/app/shell/shared/ui-shell-null-handlers";
import type { AppHost } from "@/app/host/app-host";
import { useEditorDocumentSnapshot } from "../hooks";
import { supportsBlueprintPlanner, supportsPanel } from "@/app/industrial-workbench";
import { selectDocumentBaseId } from "@/shared/snapshot/world-document-selection";
import type { ActivePanel } from "@/app/state/state-impl";
import styles from "@/app/shell/app-shell.module.scss";
import { cm } from "@/app/shell/shared/css-module-class";

// AI-REMOVED 2026-05-10:
// Reason: 左侧删除模式按钮已废弃，不再注册到主工具栏。
// Trigger: 产品要求移除左侧“删除模式”和整个删除面板。
// Evidence: 删除面板只通过 LeftToolbar 和 LeftDock 暴露，没有其他入口设置 activePanel 为 delete。
// Replacement: None
// Risk: Low
// Human Review: Required
//
// Original code:
// {
//   id: "primary-delete",
//   icon: "delete" as const,
//   labelKey: "workbench.leftRail.delete",
//   panel: "delete" as LeftToolbarPanel,
// },

type LeftToolbarPanel = Exclude<ActivePanel, null>;

const PRIMARY_TOOLBAR_ITEMS = [
  {
    id: "primary-placement",
    icon: "placement" as const,
    labelKey: "workbench.leftRail.placement",
    panel: "placement" as LeftToolbarPanel,
  },
  {
    id: "primary-region",
    icon: "region" as const,
    labelKey: "workbench.leftRail.region",
    panel: "region" as LeftToolbarPanel,
  },
  {
    id: "primary-blueprint",
    icon: "blueprint" as const,
    labelKey: "workbench.leftRail.blueprint",
    panel: "blueprint" as LeftToolbarPanel,
  },
  {
    id: "primary-history",
    icon: "history" as const,
    labelKey: "workbench.leftRail.history",
    panel: "history" as LeftToolbarPanel,
  },
  {
    id: "primary-base",
    icon: "base" as const,
    labelKey: "workbench.leftRail.base",
    panel: "base" as LeftToolbarPanel,
  },
  {
    id: "primary-simulation",
    icon: "simulation" as const,
    labelKey: "workbench.leftRail.simulation",
    panel: "simulation" as LeftToolbarPanel,
    debugOnly: true,
  },
];

const UTILITY_TOOLBAR_ITEMS = [
  {
    id: "utility-debug-log",
    icon: "debug-log" as const,
    labelKey: "workbench.utility.debugLogs",
    dialogKey: "debug-log",
    debugOnly: true,
  },
  {
    id: "utility-toolbox",
    icon: "toolbox" as const,
    labelKey: "workbench.utility.toolbox",
    dialogKey: "toolbox",
  },
  {
    id: "utility-help",
    icon: "help" as const,
    labelKey: "workbench.utility.help",
    dialogKey: "help",
  },
  {
    id: "utility-feedback",
    icon: "feedback" as const,
    labelKey: "workbench.utility.feedback",
    dialogKey: "feedback",
  },
  {
    id: "utility-settings",
    icon: "settings" as const,
    labelKey: "workbench.utility.settings",
    dialogKey: "settings",
  },
];

export const LeftToolbar = observer(function LeftToolbar({
  appHost,
}: {
  appHost: AppHost;
}) {
  const t = appHost.actions.translate;
  const leftDockOpen = appHost.state.workbench.leftDockOpen && !appHost.internalState.workbench.leftDockSuppressed;
  const activePanel = appHost.internalState.runtime.activePanel ?? "placement";
  const toolboxDialogVisible = appHost.internalState.workbench.dialogState.toolbox.visible;
  const helpDialogVisible = appHost.internalState.workbench.dialogState.help.visible;
  const settingsDialogVisible = appHost.internalState.workbench.dialogState.settings.visible;
  const debugLogDialogVisible = appHost.internalState.workbench.dialogState["debug-log"]?.visible ?? false;
  const plannerVisible = appHost.blueprintPlannerDialog.dialogState.visible;
  const plannerBusy = appHost.blueprintPlannerDialog.taskLocked;
  const plannerIndicator = plannerBusy && !plannerVisible;
  const plannerStatus = appHost.workspace.blueprintPlanner?.queries.getTask(appHost.blueprintPlannerDialog.activeTaskId ?? undefined)?.status;
  const plannerLabel = plannerBusy ? `${t("eda.toolbar")} · ${t(plannerStatus === "saving" ? "eda.saving" : "eda.running")}` : t("eda.toolbar");
  useEditorDocumentSnapshot(appHost.workspace.editor, selectDocumentBaseId);
  const primaryToolbarItems = PRIMARY_TOOLBAR_ITEMS.filter((item) => {
    if (!supportsPanel(appHost.workspace, item.panel)) return false;
    if (item.panel === "region" && !appHost.state.settings.showRegionAnnotations) {
      return false;
    }
    return item.debugOnly !== true || appHost.state.settings.debugMode;
  });
  const utilityToolbarItems = UTILITY_TOOLBAR_ITEMS.filter((item) => {
    return item.debugOnly !== true || appHost.state.settings.debugMode;
  });

  return (
    <aside className={cm(styles, "left-toolbar panel-surface")}>
      <div className={cm(styles, "toolbar-rail-group")}>
        {primaryToolbarItems.map((item) => {
          const label = t(item.labelKey);
          const isActive = leftDockOpen && activePanel === item.panel;

          return (
            <button
              aria-label={label}
              aria-pressed={isActive}
              className={cm(styles, isActive ? "rail-button is-active" : "rail-button")}
              key={item.id}
              onClick={() => {
                if (leftDockOpen && isActive) {
                  appHost.internalActions.toggleLeftDock();

                  return;
                }

                appHost.internalActions.setActivePanel(item.panel);
              }}
              title={label}
              type="button"
            >
              <span className={cm(styles, "rail-button-short")}>
                <WorkbenchIcon kind={item.icon} />
              </span>
              <span className={cm(styles, "rail-button-label")}>{label}</span>
            </button>
          );
        })}
      </div>
      <div className={cm(styles, "toolbar-rail-group toolbar-rail-utility")}>
        {/*
        AI-REMOVED 2026-10-14:
        Reason: 自动规划产线（EDA）转为正式功能，不再保留实验性启用开关。
        Trigger: 用户要求 EDA 默认可用且不再需要开启。
        Evidence: 设置注册、控制器持久化和三处入口均依赖同一实验性开关。
        Replacement: EDA 入口直接显示，BlueprintPlannerDialogController 不再持有启用状态。
        Risk: Low；规划任务与业务可用性校验保持原行为。
        Human Review: Required

        Original code:
                {appHost.blueprintPlannerDialog.enabled ? <button
                  type="button" aria-label={plannerLabel} title={plannerBusy ? plannerLabel : t("eda.title")}
                  aria-pressed={plannerVisible}
                  className={cm(styles, `rail-button rail-button-utility${plannerVisible ? " is-active" : ""}${plannerIndicator ? " eda-task-indicator" : ""}`)}
                  onClick={() => appHost.blueprintPlannerDialog.open()}>
                  <span className={cm(styles, "rail-button-short")}><WorkbenchIcon kind="toolbox" /></span>
                  <span className={cm(styles, "rail-button-label")}>{t("eda.toolbar")}</span>
                </button> : null}
        */}
        {supportsBlueprintPlanner(appHost.workspace) && <button
          type="button" aria-label={plannerLabel} title={plannerBusy ? plannerLabel : t("eda.title")}
          aria-pressed={plannerVisible}
          className={cm(styles, `rail-button rail-button-utility${plannerVisible ? " is-active" : ""}${plannerIndicator ? " eda-task-indicator" : ""}`)}
          onClick={() => appHost.blueprintPlannerDialog.open()}>
          <span className={cm(styles, `rail-button-short${plannerBusy ? " eda-task-running" : ""}`)}><WorkbenchIcon kind="search" /></span>
          <span className={cm(styles, "rail-button-label")}>{t("eda.toolbar")}</span>
        </button>}
        {utilityToolbarItems.map((item) => {
          const label = t(item.labelKey);
          const isDebugLogButton = item.id === "utility-debug-log";
          const isToolboxButton = item.id === "utility-toolbox";
          const isHelpButton = item.id === "utility-help";
          const isSettingsButton = item.id === "utility-settings";
          const isActive = (isDebugLogButton && debugLogDialogVisible)
            || (isToolboxButton && toolboxDialogVisible)
            || (isHelpButton && helpDialogVisible)
            || (isSettingsButton && settingsDialogVisible);
          const handleClick = item.dialogKey === undefined
            ? handleUiEvent
            : () => {
              appHost.internalActions.openDialog(item.dialogKey);
            };

          return (
            <Fragment key={item.id}>
              {isSettingsButton ? <OrangeCloudAccountButton appHost={appHost} /> : null}
            <button
              aria-label={label}
              aria-pressed={isDebugLogButton || isToolboxButton || isHelpButton || isSettingsButton ? isActive : undefined}
              className={cm(styles, isActive
                ? "rail-button rail-button-utility is-active"
                : "rail-button rail-button-utility")}
              key={item.id}
              onClick={handleClick}
              title={label}
              type="button"
            >
              <span className={cm(styles, "rail-button-short")}>
                <WorkbenchIcon kind={item.icon} />
              </span>
              <span className={cm(styles, "rail-button-label")}>{label}</span>
            </button>
            </Fragment>
          );
        })}
      </div>
    </aside>
  );
});
