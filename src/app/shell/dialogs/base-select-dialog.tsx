import { readOrangeBusinessDirectory, refreshOrangeBusiness } from "@/shared/storage/orange-cloud-business-access";
import { readOrangeCloudAccount, subscribeToOrangeCloudAccount } from "@/shared/storage/orange-cloud-account";
import { selectDocumentIdentity } from "@/shared/snapshot/world-document-selection";
import { shallowSnapshotEqual } from "@/shared/snapshot/snapshot-selector";
import { isDraftBase, REGIONAL_BASE_ID, REGIONAL_REGION, resolveIndustrialModeForBase } from "@/shared/simulation-engine";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties } from "react";
import { observer } from "mobx-react-lite";

import type { AppHost } from "@/app/host/app-host";
import { baseDisplayName } from "@/app/industrial-workbench";
import { useEditorDocumentSnapshot } from "../hooks";
import { DialogShell } from "@/app/shell/shared/dialog-shell";
import { OverlayStackLayer } from "../shared";
import type { EditorBaseDocumentSummary } from "@/domain/editor/editor-document";
import type { BaseDefinition } from "@/domain/registry/types/base-definition";
import styles from "@/app/shell/app-shell.module.scss";
import { cm } from "@/app/shell/shared/css-module-class";

function shouldUseImmersiveMaximizedDialog(
  screenProfile: AppHost["state"]["screenProfile"],
): boolean {
  return screenProfile.deviceClass === "mobile" || screenProfile.deviceClass === "tablet";
}

const WORKBENCH_INPUT_EVENTS = [
  "pointerdown", "pointermove", "pointerup", "pointercancel",
  "mousedown", "mousemove", "mouseup", "click", "dblclick", "auxclick", "contextmenu",
  "touchstart", "touchmove", "touchend", "touchcancel", "wheel",
  "keydown", "keyup", "keypress",
  "beforeinput", "input", "change", "submit", "copy", "cut", "paste",
  "dragstart", "dragenter", "dragover", "drop",
] as const;

export const BaseSelectDialog = observer(function BaseSelectDialog({
  appHost,
  readRegionalModeEnabled,
}: {
  appHost: AppHost;
  readRegionalModeEnabled: () => boolean;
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
  const baseDefinitions = appHost.workspace.registry.baseDefinitions;
  const regionalModeEnabled = readRegionalModeEnabled();
  const [browsedRegion, setBrowsedRegion] = useState<string | null>(null);
  const [selectedBaseId, setSelectedBaseId] = useState<string | null>(null);
  const submissionPending = useRef(false);
  const summaryRequest = useMemo(() => ({
    editor, visible: dialogState.visible, documentKey: currentDocument?.documentKey, sessionId, canSync,
  }), [editor, dialogState.visible, currentDocument?.documentKey, sessionId, canSync]);
  const [summaryResult, setSummaryResult] = useState<{
    request: typeof summaryRequest;
  } & ({ summaries: readonly EditorBaseDocumentSummary[]; error?: never } | { summaries?: never; error: unknown })>();
  const currentSummaryResult = summaryResult?.request === summaryRequest ? summaryResult : undefined;
  const isLoading = currentSummaryResult === undefined;
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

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
  const statusError = isSubmitting ? null : (submitError ?? summaryError);

  const groupedBases = useMemo(
    () => groupBaseDefinitionsByTag(baseDefinitions.filter((base) => regionalModeEnabled || base.tag !== REGIONAL_REGION)),
    [baseDefinitions, regionalModeEnabled],
  );
  const browsedGroup = groupedBases.find((group) => group.tag === browsedRegion);
  const activeGroup = groupedBases.find((group) => group.bases.some((base) => base.id === currentDocument?.baseId));

  useLayoutEffect(() => {
    if (!isSubmitting) return;
    const blockInputDuringSwitch = (event: Event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    for (const event of WORKBENCH_INPUT_EVENTS) {
      window.addEventListener(event, blockInputDuringSwitch, { capture: true, passive: false });
    }
    return () => {
      for (const event of WORKBENCH_INPUT_EVENTS) {
        window.removeEventListener(event, blockInputDuringSwitch, true);
      }
    };
  }, [isSubmitting]);

  useEffect(() => {
    if (!dialogState.visible) {
      // AI-REMOVED 2026-12-12:
      // Reason: 窗口隐藏不能提前结束工作台的切换锁。
      // Trigger: REQ-027 要求等待目标激活成功或失败后再解锁。
      // Evidence: 窗口可在切换处理结束前被关闭。
      // Replacement: 本组件 handleConfirm 的 finally。
      // Risk: Low
      // Human Review: Required
      //
      // Original code:
      // setIsSubmitting(false);
      setSubmitError(null);
      return;
    }

    setBrowsedRegion(activeGroup?.tag ?? null);
    setSelectedBaseId(activeGroup ? currentDocument?.baseId ?? null : null);
    setSubmitError(null);
  }, [activeGroup, currentDocument?.baseId, dialogState.visible]);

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

  const summaryByBaseId = useMemo(
    () => new Map(currentSummaryResult?.summaries?.map((summary) => [summary.baseId, summary])),
    [currentSummaryResult],
  );

  const handleClose = useCallback(() => {
    if (submissionPending.current) {
      return;
    }

    appHost.internalActions.closeDialog("base-select");
  }, [appHost]);

  const handleConfirm = async (targetBaseId: string | null) => {
    if (editor === null || targetBaseId === null || submissionPending.current) {
      return;
    }

    const targetBase = browsedGroup?.bases.find((base) => base.id === targetBaseId);
    if (!targetBase || (targetBase.tag === REGIONAL_REGION && !readRegionalModeEnabled())) return;
    if (targetBaseId === currentDocument?.baseId) {
      handleClose();
      return;
    }

    submissionPending.current = true;
    setIsSubmitting(true);
    setSubmitError(null);

    try {
      appHost.gestureAdapter.handleBlur();
      await refreshOrangeBusiness(["world-documents"], targetBaseId);
      const activeAccount = readOrangeCloudAccount();
      if (activeAccount.sessionId !== sessionId || activeAccount.canSync !== canSync) {
        throw new Error(locale === "zh-CN" ? "账号状态已变更，请重新选择基地。" : "Account changed. Select the base again.");
      }
      const didLoad = await editor.actions.loadLatestBaseDocument(targetBaseId);

      if (!didLoad) {
        setSubmitError(copy.loadFailed);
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
      setSubmitError(error instanceof Error ? error.message : copy.loadFailed);
    } finally {
      submissionPending.current = false;
      setIsSubmitting(false);
    }
  };

  if ((!dialogState.visible || editor === null) && !isSubmitting) {
    return null;
  }

  const initialShellStyle: CSSProperties | undefined = dialogState.width === null && dialogState.height === null
    ? {
      width: isPhoneLayout ? "100%" : isTabletLayout ? "620px" : "560px",
      height: isPhoneLayout ? "min(620px, 100%)" : isTabletLayout ? "470px" : "420px",
      minHeight: isPhoneLayout ? "min(320px, 100%)" : "300px",
    }
    : undefined;

  return (
    <>
    <DialogShell
      bodyClassName="base-select-dialog-body"
      className="base-select-dialog"
      closeTitle={t("action.close")}
      compactMobileLayout={isMobileCompactLayout}
      dialogKey="base-select"
      dialogState={dialogState}
      dismissible={!isSubmitting}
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
          {browsedGroup ? (
            <section className={cm(styles, "base-select-group")} key={browsedGroup.tag}>
              <div className={cm(styles, "base-select-group-heading")}>
                <button
                  className={cm(styles, "save-blueprint-secondary-button")}
                  disabled={isSubmitting}
                  onClick={() => {
                    setBrowsedRegion(null);
                    setSelectedBaseId(null);
                    setSubmitError(null);
                  }}
                  type="button"
                >
                  {t("workbench.base.returnToRegions")}
                </button>
                <h3>{regionDisplayName(browsedGroup.tag, t)}</h3>
              </div>
              <div className={cm(styles, "base-select-option-list")}>
                {browsedGroup.bases.map((baseDefinition) => {
                  const summary = summaryByBaseId.get(baseDefinition.id);
                  const selected = selectedBaseId === baseDefinition.id;
                  const draft = isDraftBase(baseDefinition);
                  const directEntry = draft || baseDefinition.id === REGIONAL_BASE_ID;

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
                        if (directEntry) void handleConfirm(baseDefinition.id);
                      }}
                      type="button"
                    >
                      <span className={cm(styles, "base-select-option-main")}>
                        <span className={cm(styles, "base-select-option-name")}>
                          {baseDisplayName(baseDefinition, t)}
                        </span>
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
          ) : (
            <div className={cm(styles, "base-select-option-list", "base-select-region-list")}>
              {groupedBases.map((group) => {
                const firstBase = group.bases[0];
                const mode = firstBase ? resolveIndustrialModeForBase(baseDefinitions, firstBase.id) : null;
                return (
                  <button
                    className={cm(styles, "base-select-option")}
                    disabled={isSubmitting}
                    key={group.tag}
                    onClick={() => {
                      setBrowsedRegion(group.tag);
                      setSelectedBaseId(group === activeGroup ? currentDocument?.baseId ?? null : null);
                      setSubmitError(null);
                    }}
                    type="button"
                  >
                    <span className={cm(styles, "base-select-option-main")}>
                      <span className={cm(styles, "base-select-option-name")}>{regionDisplayName(group.tag, t)}</span>
                      {mode && (
                        <span className={cm(styles, "base-select-option-meta")}>
                          {t(mode === "factorio" ? "workbench.base.mode.pipeline" : "workbench.base.mode.regional")}
                        </span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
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
          {browsedGroup?.bases.some((base) => !isDraftBase(base) && base.id !== REGIONAL_BASE_ID) && (
            <button
              className={cm(styles, "save-blueprint-primary-button")}
              disabled={isSubmitting || selectedBaseId === null}
              onClick={() => {
                void handleConfirm(selectedBaseId);
              }}
              type="button"
            >
              {copy.confirm}
            </button>
          )}
        </div>
      </div>
    </DialogShell>
    <OverlayStackLayer kind="system" layerId="base-switch" visible={isSubmitting}>
      {({ zIndex }) => (
        <div className={cm(styles, "base-switch-overlay")} style={{ zIndex }}>
          <div className={cm(styles, "base-switch-notice")} role="status">{t("workbench.base.switching")}</div>
        </div>
      )}
    </OverlayStackLayer>
    </>
  );
});

function regionDisplayName(tag: string, translate: AppHost["actions"]["translate"]): string {
  if (tag === "四号谷地") return translate("workbench.base.valley4");
  if (tag === "武陵") return translate("workbench.base.wuling");
  return tag;
}

function groupBaseDefinitionsByTag(
  baseDefinitions: readonly BaseDefinition[],
): Array<{ tag: string; bases: BaseDefinition[] }> {
  const TAG_ORDER: Record<string, number> = { "四号谷地": 0, "武陵": 1, [REGIONAL_REGION]: 2 };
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

  for (const group of groups) {
    group.bases.sort((a, b) => Number(isDraftBase(b)) - Number(isDraftBase(a)));
  }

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
  const unit = locale === "en-US" && summary.entityCount === 1 ? "device" : copy.entityUnit;
  const entityLine = `${summary.entityCount} ${unit}`;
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
