import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";

import type { AppHost } from "@/app/host/app-host";
import type { BaseDefinition } from "@/domain/registry/types/base-definition";
import { REGIONAL_REGION } from "@/shared/simulation-engine";
import { readOrangeCloudAccount } from "@/shared/storage/orange-cloud-account";
import { refreshOrangeBusiness } from "@/shared/storage/orange-cloud-business-access";

const WORKBENCH_INPUT_EVENTS = [
  "pointerdown", "pointermove", "pointerup", "pointercancel",
  "mousedown", "mousemove", "mouseup", "click", "dblclick", "auxclick", "contextmenu",
  "touchstart", "touchmove", "touchend", "touchcancel", "wheel",
  "keydown", "keyup", "keypress",
  "beforeinput", "input", "change", "submit", "copy", "cut", "paste",
  "dragstart", "dragenter", "dragover", "drop",
] as const;

export function useBaseSwitch(appHost: AppHost, regionalModeEnabled: boolean) {
  const submissionPending = useRef(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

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

  const canSelect = useCallback(
    (base: BaseDefinition) => regionalModeEnabled || base.tag !== REGIONAL_REGION,
    [regionalModeEnabled],
  );

  const switchTo = useCallback(async (base: BaseDefinition): Promise<void> => {
    const editor = appHost.workspace.editor;
    if (editor?.document.getSnapshot().baseId === base.id) return;

    const locale = appHost.state.settings.locale;
    const loadFailed = locale === "zh-CN" ? "读取基地失败。" : "Failed to load base.";
    if (editor === null || !canSelect(base)) {
      throw new Error(loadFailed);
    }
    if (submissionPending.current) {
      throw new Error(appHost.actions.translate("workbench.base.switching"));
    }

    const { sessionId, canSync } = readOrangeCloudAccount();
    submissionPending.current = true;
    setIsSubmitting(true);
    try {
      appHost.gestureAdapter.handleBlur();
      await refreshOrangeBusiness(["world-documents"], base.id);
      const activeAccount = readOrangeCloudAccount();
      if (activeAccount.sessionId !== sessionId || activeAccount.canSync !== canSync) {
        throw new Error(locale === "zh-CN" ? "账号状态已变更，请重新选择基地。" : "Account changed. Select the base again.");
      }
      if (!await editor.actions.loadLatestBaseDocument(base.id)) {
        throw new Error(loadFailed);
      }
    } finally {
      submissionPending.current = false;
      setIsSubmitting(false);
    }
  }, [appHost, canSelect]);

  return useMemo(() => ({ isSubmitting, canSelect, switchTo }), [isSubmitting, canSelect, switchTo]);
}

export type BaseSwitch = ReturnType<typeof useBaseSwitch>;
