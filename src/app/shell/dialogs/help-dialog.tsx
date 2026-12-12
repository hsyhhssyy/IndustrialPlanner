import type { ReactNode } from "react";
import { observer } from "mobx-react-lite";

import type { AppHost } from "@/app/host/app-host";
import { DialogShell, type DialogShellTab } from "@/app/shell/shared/dialog-shell";
import { HELP_DIALOG_TAB_IDS, type HelpDialogTabId } from "@/app/state/state-impl";
import styles from "@/app/shell/app-shell.module.scss";
import { cm } from "@/app/shell/shared/css-module-class";
import { useEditorDocumentSnapshot } from "../hooks";
import { isRegionalBaseId } from "@/shared/simulation-engine";
import { selectDocumentBaseId } from "@/shared/snapshot/world-document-selection";
import { OperationGuideContent } from "@/app/shell/dialogs/help-dialog-operation-guide";
import { ChangelogSection } from "@/app/shell/dialogs/changelog-section";
import { GettingStartedContent } from "@/app/shell/dialogs/help-dialog-getting-started";
import { FeatureGuideContent } from "@/app/shell/dialogs/help-dialog-feature-guide";

function shouldUseImmersiveMaximizedDialog(
  screenProfile: AppHost["state"]["screenProfile"],
): boolean {
  return screenProfile.deviceClass === "mobile" || screenProfile.deviceClass === "tablet";
}

const HELP_DIALOG_TABS: Array<{
  id: HelpDialogTabId;
  labelKey: string;
}> = [
  {
    id: HELP_DIALOG_TAB_IDS[0],
    labelKey: "helpDialog.tab.gettingStarted",
  },
  {
    id: HELP_DIALOG_TAB_IDS[1],
    labelKey: "helpDialog.tab.shortcuts",
  },
  {
    id: HELP_DIALOG_TAB_IDS[2],
    labelKey: "helpDialog.tab.featureGuide",
  },
  {
    id: HELP_DIALOG_TAB_IDS[3],
    labelKey: "helpDialog.tab.versionUpdates",
  },
];

export const HelpDialog = observer(function HelpDialog({ appHost }: { appHost: AppHost }) {
  const t = appHost.actions.translate;
  const dialogState = appHost.internalState.workbench.dialogState.help;
  const baseId = useEditorDocumentSnapshot(appHost.workspace.editor, selectDocumentBaseId);
  const isMobileCompactLayout = appHost.state.screenProfile.deviceClass === "mobile";
  const visibleTabs = baseId !== null && isRegionalBaseId(baseId)
    ? HELP_DIALOG_TABS.filter(tab => tab.id === "shortcuts" || tab.id === "version")
    : HELP_DIALOG_TABS;
  const tabs: DialogShellTab[] = visibleTabs.map((tab) => {
    let content: ReactNode;
    if (tab.id === "getting-started") {
      content = (
        <div className={cm(styles, "help-dialog-content")}>
          <GettingStartedContent />
        </div>
      );
    } else if (tab.id === "shortcuts") {
      content = (
        <div className={cm(styles, "help-dialog-content")}>
          <OperationGuideContent
            baseId={baseId}
            deviceClass={appHost.state.screenProfile.deviceClass}
            getShortcut={(key) => appHost.internalActions.getKeyboardShortcutFor(key)}
            settings={appHost.state.settings}
          />
        </div>
      );
    } else if (tab.id === "feature-guide") {
      content = (
        <div className={cm(styles, "help-dialog-content")}>
          <FeatureGuideContent translate={t} />
        </div>
      );
    } else if (tab.id === "version") {
      content = (
        <div className={cm(styles, "help-dialog-content")}>
          <ChangelogSection />
        </div>
      );
    } else {
      content = (
        <div className={cm(styles, "help-dialog-content")}>
          <div className={cm(styles, "help-dialog-placeholder")}>
            <h3>{t(tab.labelKey)}</h3>
            <p>{t("helpDialog.empty")}</p>
          </div>
        </div>
      );
    }
    return { id: tab.id, label: t(tab.labelKey), content };
  });

  return (
    <DialogShell
      className="help-dialog"
      closeTitle={t("action.close")}
      compactMobileLayout={isMobileCompactLayout}
      dialogKey="help"
      dialogState={dialogState}
      immersiveMaximized={dialogState.maximized && shouldUseImmersiveMaximizedDialog(appHost.state.screenProfile)}
      maximizeTitle={t("helpDialog.maximize")}
      onClose={() => {
        appHost.internalActions.closeDialog("help");
      }}
      onOffsetChange={(offsetX, offsetY) => {
        appHost.internalActions.setDialogOffset("help", offsetX, offsetY);
      }}
      onResize={(width, height) => {
        appHost.internalActions.setDialogSize("help", width, height);
      }}
      onTabChange={(tabId) => {
        appHost.internalActions.setDialogTab("help", tabId);
      }}
      onToggleMaximized={() => {
        appHost.internalActions.toggleDialogMaximized("help");
      }}
      restoreTitle={t("helpDialog.restore")}
      tabs={tabs}
      title={t("helpDialog.title")}
      titleId="help-dialog-title"
    />
  );
});
