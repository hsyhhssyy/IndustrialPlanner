import { readOrangeBusinessDirectory, refreshOrangeBusiness } from "@/shared/storage/orange-cloud-business-access";
import { readOrangeCloudAccount, subscribeToOrangeCloudAccount } from "@/shared/storage/orange-cloud-account";
import { selectDocumentIdentity } from "@/shared/snapshot/world-document-selection";
import { shallowSnapshotEqual } from "@/shared/snapshot/snapshot-selector";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type CSSProperties } from "react";
import { observer } from "mobx-react-lite";

import type { AppHost } from "@/app/host/app-host";
import { useEditorDocumentSnapshot } from "../hooks";
import { DialogShell } from "@/app/shell/shared/dialog-shell";
import type { EditorBaseDocumentSummary } from "@/domain/editor/editor-document";
import type { BaseDefinition } from "@/domain/registry/types/base-definition";
import styles from "@/app/shell/app-shell.module.scss";
import { cm } from "@/app/shell/shared/css-module-class";

function shouldUseImmersiveMaximizedDialog(
  screenProfile: AppHost["state"]["screenProfile"],
): boolean {
  return screenProfile.deviceClass === "mobile" || screenProfile.deviceClass === "tablet";
}

export const BaseSelectDialog = observer(function BaseSelectDialog({
  appHost,
}: {
  appHost: AppHost;
}) {
  const t = appHost.actions.translate;
  const locale = appHost.state.settings.locale;
  const editor = appHost.workspace.editor;
  const currentDocument = useEditorDocumentSnapshot(editor, selectDocumentIdentity, shallowSnapshotEqual);
  const dialogState = appHost.internalState.workbench.dialogState["base-select"];
  const { sessionId, canSync } = useSyncExternalStore(subscribeToOrangeCloudAccount, readOrangeCloudAccount);
  const isMobileCompactLayout = appHost.state.screenProfile.deviceClass === "mobile";
  const isPhoneLayout = appHost.state.screenProfile.deviceClass === "mobile";
  const isTabletLayout = appHost.state.screenProfile.deviceClass === "tablet";
  const [selectedBaseId, setSelectedBaseId] = useState<string | null>(null);
  const summaryRequest = useMemo(() => ({
    editor, visible: dialogState.visible, documentKey: currentDocument?.documentKey, sessionId, canSync,
  }), [editor, dialogState.visible, currentDocument?.documentKey, sessionId, canSync]);
  const [summaryResult, setSummaryResult] = useState<{
    request: typeof summaryRequest;
  } & ({ summaries: readonly EditorBaseDocumentSummary[]; error?: never } | { summaries?: never; error: unknown })>();
  const currentSummaryResult = summaryResult?.request === summaryRequest ? summaryResult : undefined;
  const isLoading = currentSummaryResult === undefined;
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<{ request: typeof summaryRequest; message: string } | null>(null);

  const copy = useMemo(() => (
    locale === "zh-CN"
      ? {
        title: "选择基地",
        cancel: "取消",
        confirm: "确定",
        loading: "正在读取...",
        loadFailed: "读取基地失败。",
        entityUnit: "台设备",
        updatedAt: "上次编辑",
        noEdit: "未编辑",
      }
      : {
        title: "Select Base",
        cancel: "Cancel",
        confirm: "OK",
        loading: "Loading...",
        loadFailed: "Failed to load base.",
        entityUnit: "devices",
        updatedAt: "Updated",
        noEdit: "Never edited",
      }
  ), [locale]);
  const summaryError = currentSummaryResult && "error" in currentSummaryResult
    ? currentSummaryResult.error instanceof Error ? currentSummaryResult.error.message : copy.loadFailed
    : null;
  const statusError = isSubmitting ? null : (submitError?.request === summaryRequest ? submitError.message : summaryError);

  useEffect(() => {
    if (!dialogState.visible) {
      setIsSubmitting(false);
      setSubmitError(null);
      return;
    }

    setSelectedBaseId(currentDocument?.baseId ?? appHost.workspace.registry.baseDefinitions[0]?.id ?? null);
    setSubmitError(null);
  }, [appHost.workspace.registry.baseDefinitions, currentDocument?.baseId, dialogState.visible]);

  useEffect(() => {
    const { editor, visible } = summaryRequest;
    if (!visible || editor === null) {
      return;
    }

    let disposed = false;

    void readOrangeBusinessDirectory().then((view) => {
      if (view === null) return editor.queries.listBaseDocumentSummaries();
      const summaries: EditorBaseDocumentSummary[] = [];
      for (const asset of Object.values(view.assets)) {
        if (asset.collection !== "world-documents" || asset.deletedAt !== null) continue;
        if (!asset.baseSummary) throw new Error(copy.loadFailed);
        summaries.push({ ...asset.baseSummary, baseId: asset.assetId });
      }
      return summaries;
    })
      .then((summaries) => {
        if (!disposed) {
          setSummaryResult({ request: summaryRequest, summaries });
        }
      })
      .catch((error: unknown) => {
        if (!disposed) {
          setSummaryResult({ request: summaryRequest, error });
        }
      });

    return () => {
      disposed = true;
    };
  }, [summaryRequest, copy.loadFailed]);

  const groupedBases = useMemo(
    () => groupBaseDefinitionsByTag(appHost.workspace.registry.baseDefinitions),
    [appHost.workspace.registry.baseDefinitions],
  );
  const summaryByBaseId = useMemo(
    () => new Map(currentSummaryResult?.summaries?.map((summary) => [summary.baseId, summary])),
    [currentSummaryResult],
  );

  const handleClose = useCallback(() => {
    if (isSubmitting) {
      return;
    }

    appHost.internalActions.closeDialog("base-select");
  }, [appHost, isSubmitting]);

  const handleConfirm = async () => {
    if (editor === null || selectedBaseId === null || isLoading || isSubmitting) {
      return;
    }

    setIsSubmitting(true);
    setSubmitError(null);

    try {
      await refreshOrangeBusiness(["world-documents"], selectedBaseId);
      const activeAccount = readOrangeCloudAccount();
      if (activeAccount.sessionId !== sessionId || activeAccount.canSync !== canSync) return;
      const didLoad = await editor.actions.loadLatestBaseDocument(selectedBaseId);

      if (!didLoad) {
        setSubmitError({ request: summaryRequest, message: copy.loadFailed });
        return;
      }

      // AI-REMOVED 2026-09-23:
      // Reason: 基地切换同步逻辑需要覆盖所有文档切换路径，并更新渲染器候选高亮。
      // Trigger: 同区域跨基地选点时，旧候选 ID 不属于新画布。
      // Evidence: DarkPipeLinkSelectionDecoration 读取 candidateEntityIds 绘制候选高亮。
      // Replacement: WorkbenchApp 的 editor.document 订阅。
      // Risk: Low
      // Human Review: Required
      // Original code:
      // const linkState = appHost.internalState.toolInfo.darkPipeLink;
      // if (linkState !== null && selectedBaseId !== linkState.sourceBaseId) {
      //   const sourceBase = appHost.workspace.registry.baseDefinitions.find(
      //     (base) => base.id === linkState.sourceBaseId,
      //   );
      //   const targetBase = appHost.workspace.registry.baseDefinitions.find(
      //     (base) => base.id === selectedBaseId,
      //   );
      //   if (
      //     !appHost.state.settings.regionalMultiBaseEnabled
      //     || sourceBase === undefined
      //     || targetBase === undefined
      //     || sourceBase.tag !== targetBase.tag
      //   ) {
      //     appHost.internalActions.setActiveTool(linkState.returnTool === "dark-pipe-link"
      //       ? "select"
      //       : linkState.returnTool);
      //   }
      // }
      appHost.internalActions.closeDialog("base-select");
    } catch (error) {
      setSubmitError({ request: summaryRequest, message: error instanceof Error ? error.message : copy.loadFailed });
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!dialogState.visible || editor === null) {
    return null;
  }

  const initialShellStyle: CSSProperties | undefined = dialogState.width === null && dialogState.height === null
    ? {
      width: isPhoneLayout ? "100%" : isTabletLayout ? "620px" : "560px",
      height: isPhoneLayout ? "min(620px, 100%)" : isTabletLayout ? "620px" : "560px",
      minHeight: isPhoneLayout ? "360px" : "420px",
    }
    : undefined;

  return (
    <DialogShell
      bodyClassName="base-select-dialog-body"
      className="base-select-dialog"
      closeTitle={t("action.close")}
      compactMobileLayout={isMobileCompactLayout}
      dialogKey="base-select"
      dialogState={dialogState}
      immersiveMaximized={dialogState.maximized && shouldUseImmersiveMaximizedDialog(appHost.state.screenProfile)}
      maximizeTitle={t("dialog.maximize")}
      onClose={handleClose}
      onOffsetChange={(offsetX, offsetY) => {
        appHost.internalActions.setDialogOffset("base-select", offsetX, offsetY);
      }}
      onResize={isPhoneLayout ? undefined : (width, height) => {
        appHost.internalActions.setDialogSize("base-select", width, height);
      }}
      onToggleMaximized={() => {
        appHost.internalActions.toggleDialogMaximized("base-select");
      }}
      restoreTitle={t("dialog.restore")}
      shellStyle={initialShellStyle}
      showMaximizeButton={!isPhoneLayout}
      title={copy.title}
      titleId="base-select-dialog-title"
    >
      <div className={cm(styles, "base-select-dialog-content")}>
        <div className={cm(styles, "base-select-group-list")}>
          {groupedBases.map((group) => (
            <section className={cm(styles, "base-select-group")} key={group.tag}>
              <h3>{group.tag}</h3>
              <div className={cm(styles, "base-select-option-list")}>
                {group.bases.map((baseDefinition) => {
                  const summary = summaryByBaseId.get(baseDefinition.id);
                  const selected = selectedBaseId === baseDefinition.id;

                  const meta = summary === undefined ? null : formatBaseSummary(copy, locale, summary);

                  return (
                    <button
                      aria-pressed={selected}
                      className={cm(styles, selected ? "base-select-option is-selected" : "base-select-option")}
                      data-base-id={baseDefinition.id}
                      disabled={isSubmitting}
                      key={baseDefinition.id}
                      onClick={() => {
                        setSelectedBaseId(baseDefinition.id);
                        setSubmitError(null);
                      }}
                      type="button"
                    >
                      <span className={cm(styles, "base-select-option-main")}>
                        <span className={cm(styles, "base-select-option-name")}>{baseDefinition.name}</span>
                        {meta && <span className={cm(styles, "base-select-option-meta")}>
                          <span className={cm(styles, "base-select-option-meta-line")}>{meta.entityLine}</span>
                          <span className={cm(styles, "base-select-option-meta-line")}>{meta.timeLine}</span>
                        </span>}
                      </span>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
        <div className={cm(styles, "base-select-actions")}>
          <div className={cm(styles, "base-select-status")} role={statusError === null ? "status" : "alert"}>
            {statusError ?? (isLoading || isSubmitting ? copy.loading : "")}
          </div>
          <button
            className={cm(styles, "save-blueprint-secondary-button")}
            disabled={isSubmitting}
            onClick={handleClose}
            type="button"
          >
            {copy.cancel}
          </button>
          <button
            className={cm(styles, "save-blueprint-primary-button")}
            disabled={isLoading || isSubmitting || selectedBaseId === null}
            onClick={() => {
              void handleConfirm();
            }}
            type="button"
          >
            {copy.confirm}
          </button>
        </div>
      </div>
    </DialogShell>
  );
});

function groupBaseDefinitionsByTag(
  baseDefinitions: readonly BaseDefinition[],
): Array<{ tag: string; bases: BaseDefinition[] }> {
  const TAG_ORDER: Record<string, number> = { "四号谷地": 0, "武陵": 1, "草稿箱": 100 };
  const groups: Array<{ tag: string; bases: BaseDefinition[] }> = [];
  const groupByTag = new Map<string, BaseDefinition[]>();

  for (const baseDefinition of baseDefinitions) {
    let group = groupByTag.get(baseDefinition.tag);

    if (group === undefined) {
      group = [];
      groupByTag.set(baseDefinition.tag, group);
      groups.push({ tag: baseDefinition.tag, bases: group });
    }

    group.push(baseDefinition);
  }

  groups.sort((a, b) => {
    const orderA = TAG_ORDER[a.tag] ?? 99;
    const orderB = TAG_ORDER[b.tag] ?? 99;
    return orderA - orderB;
  });

  return groups;
}

function formatBaseSummary(
  copy: {
    entityUnit: string;
    updatedAt: string;
    noEdit: string;
  },
  locale: AppHost["state"]["settings"]["locale"],
  summary: EditorBaseDocumentSummary,
): { entityLine: string; timeLine: string } {
  const entityLine = `${summary.entityCount} ${copy.entityUnit}`;
  const updatedAt = formatTimestamp(locale, summary.updatedAt);
  const timeLine = `${updatedAt ?? copy.noEdit}`;

  return { entityLine, timeLine };
}

function formatTimestamp(
  locale: AppHost["state"]["settings"]["locale"],
  value: string | null,
): string | null {
  if (value === null) {
    return null;
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return null;
  }

  return new Intl.DateTimeFormat(locale, {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}
