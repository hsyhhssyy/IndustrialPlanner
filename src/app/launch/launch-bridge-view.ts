import type { LaunchBridgeController, LaunchBridgeSnapshot } from "./launch-bridge-controller";
import { getLaunchBridgeCopy, type LaunchBridgeLocale } from "./launch-bridge-i18n";

export type LaunchBridgeCardTone = "working" | "success" | "error";

export interface LaunchBridgeViewModel {
  readonly tone: LaunchBridgeCardTone;
  readonly markGlyph: string;
  readonly eyebrow: string | null;
  readonly heading: string;
  readonly statusMessage: string;
  readonly statusRole: "status" | "alert";
  readonly detailMessage: string | null;
  readonly targetTabMessage: string | null;
  readonly closeBlockedMessage: string | null;
  readonly showRetryButton: boolean;
  readonly showCloseButton: boolean;
  readonly retryButtonLabel: string;
  readonly closeButtonLabel: string;
}

function resolveFailedMessages(
  snapshot: LaunchBridgeSnapshot,
  locale: LaunchBridgeLocale,
): { readonly statusMessage: string; readonly detailMessage: string | null } {
  const copy = getLaunchBridgeCopy(locale);

  switch (snapshot.errorCode) {
    case "INVALID_URL":
      return { statusMessage: copy.failedInvalidUrl, detailMessage: null };
    case "MISSING_URL":
      return { statusMessage: copy.failedMissingUrl, detailMessage: null };
    case "MISSING_OPENER":
      return { statusMessage: copy.failedMissingOpener, detailMessage: null };
    case "INVALID_BRIDGE_URL":
      return { statusMessage: copy.failedInvalidBridgeUrl, detailMessage: null };
    case "HANDSHAKE_TIMEOUT":
      return { statusMessage: copy.failedHandshakeTimeout, detailMessage: null };
    case "URL_HANDLE_FAILED":
      return { statusMessage: copy.failedStatus, detailMessage: copy.failedUrlHandleDetail };
    case "ACK_TIMEOUT":
    case "DELIVERY_TIMEOUT":
      return { statusMessage: copy.failedStatus, detailMessage: copy.failedTimeoutDetail };
    default:
      return { statusMessage: copy.failedStatus, detailMessage: copy.failedCommunicationDetail };
  }
}

/** 将 Launch 控制器快照与当前语言映射为纯净的 UI 展示模型。 */
export function resolveLaunchBridgeViewModel(
  snapshot: LaunchBridgeSnapshot,
  locale: LaunchBridgeLocale,
): LaunchBridgeViewModel {
  const copy = getLaunchBridgeCopy(locale);

  if (snapshot.state === "FAILED") {
    const failed = resolveFailedMessages(snapshot, locale);
    return {
      tone: "error",
      markGlyph: "!",
      eyebrow: null,
      heading: copy.appTitle,
      statusMessage: failed.statusMessage,
      statusRole: "alert",
      detailMessage: failed.detailMessage,
      targetTabMessage: null,
      closeBlockedMessage: snapshot.closeBlocked ? copy.closeBlockedHint : null,
      showRetryButton: snapshot.canRetry,
      showCloseButton: snapshot.canManualClose,
      retryButtonLabel: copy.retryButton,
      closeButtonLabel: copy.closeButton,
    };
  }

  if (snapshot.state === "COMPLETED" && snapshot.handled) {
    const targetTabMessage = snapshot.targetPageTitle !== null && snapshot.targetPageTitle.length > 0
      ? copy.formatCompletedTargetTab(snapshot.targetPageTitle)
      : copy.completedTargetTabGeneric;

    return {
      tone: "success",
      markGlyph: "✓",
      eyebrow: copy.appTitle,
      heading: copy.completedTitle,
      statusMessage: copy.completedSubtitle,
      statusRole: "status",
      detailMessage: copy.completedDetail,
      targetTabMessage,
      closeBlockedMessage: snapshot.closeBlocked ? copy.closeBlockedHint : null,
      showRetryButton: false,
      showCloseButton: snapshot.canManualClose,
      retryButtonLabel: copy.retryButton,
      closeButtonLabel: copy.closeButton,
    };
  }

  let statusMessage = copy.stageLookingUp;
  if (snapshot.state === "FALLBACK") {
    statusMessage = copy.stageOpeningSimulator;
  } else if (snapshot.state === "FOCUSING" || snapshot.accepted) {
    statusMessage = copy.stageWaitingAck;
  } else if (snapshot.state === "INSTANCE_FOUND" || snapshot.state === "DELIVERING") {
    statusMessage = copy.stageLoadingBlueprint;
  }

  return {
    tone: "working",
    markGlyph: "…",
    eyebrow: null,
    heading: copy.appTitle,
    statusMessage,
    statusRole: "status",
    detailMessage: null,
    targetTabMessage: null,
    closeBlockedMessage: null,
    showRetryButton: false,
    showCloseButton: false,
    retryButtonLabel: copy.retryButton,
    closeButtonLabel: copy.closeButton,
  };
}

export type LaunchBridgeControllerActions = Pick<LaunchBridgeController, "retry" | "requestClose">;

/** 渲染零重依赖的 Launch Bridge 卡片 DOM；已移除无效聚焦按钮，仅保留重试与关闭此页面。 */
export function renderLaunchBridgeCard(
  container: HTMLElement,
  snapshot: LaunchBridgeSnapshot,
  controller: LaunchBridgeControllerActions,
  locale: LaunchBridgeLocale,
): void {
  const vm = resolveLaunchBridgeViewModel(snapshot, locale);
  const card = document.createElement("section");
  card.className = `launch-bridge-card is-${vm.tone}`;
  card.dataset.launchState = snapshot.state;
  card.dataset.focusState = snapshot.focusState;
  card.dataset.accepted = String(snapshot.accepted);
  card.dataset.handled = String(snapshot.handled);
  card.dataset.closeBlocked = String(snapshot.closeBlocked);

  const mark = document.createElement("span");
  mark.className = "launch-bridge-mark";
  mark.setAttribute("aria-hidden", "true");
  mark.textContent = vm.markGlyph;
  card.append(mark);

  if (vm.eyebrow !== null) {
    const eyebrow = document.createElement("p");
    eyebrow.className = "launch-bridge-eyebrow";
    eyebrow.textContent = vm.eyebrow;
    card.append(eyebrow);
  }

  const title = document.createElement("h1");
  title.textContent = vm.heading;
  card.append(title);

  const status = document.createElement("p");
  status.id = "launch-status";
  status.className = "launch-bridge-status";
  status.setAttribute("role", vm.statusRole);
  status.textContent = vm.statusMessage;
  card.append(status);

  if (vm.detailMessage !== null) {
    const detail = document.createElement("p");
    detail.className = "launch-bridge-detail";
    detail.textContent = vm.detailMessage;
    card.append(detail);
  }

  if (vm.targetTabMessage !== null) {
    const targetHint = document.createElement("p");
    targetHint.className = "launch-bridge-target-hint";
    targetHint.textContent = vm.targetTabMessage;
    card.append(targetHint);
  }

  if (vm.closeBlockedMessage !== null) {
    const closeHint = document.createElement("p");
    closeHint.className = "launch-bridge-close-hint";
    closeHint.textContent = vm.closeBlockedMessage;
    card.append(closeHint);
  }

  if (vm.showRetryButton || vm.showCloseButton) {
    const actions = document.createElement("div");
    actions.className = "launch-bridge-actions";

    if (vm.showRetryButton) {
      const retryButton = document.createElement("button");
      retryButton.type = "button";
      retryButton.className = "launch-bridge-button";
      retryButton.textContent = vm.retryButtonLabel;
      retryButton.addEventListener("click", () => {
        void controller.retry();
      });
      actions.append(retryButton);
    }

    if (vm.showCloseButton) {
      const closeButton = document.createElement("button");
      closeButton.type = "button";
      closeButton.className = vm.showRetryButton
        ? "launch-bridge-button is-secondary"
        : "launch-bridge-button";
      closeButton.textContent = vm.closeButtonLabel;
      closeButton.addEventListener("click", () => {
        controller.requestClose();
      });
      actions.append(closeButton);
    }

    card.append(actions);
  }

  container.replaceChildren(card);
}
