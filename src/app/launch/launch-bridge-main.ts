import {
  createLaunchBridgeController,
  type LaunchBridgeSnapshot,
} from "./launch-bridge-controller";
import {
  applyLaunchBridgeDocumentSettings,
  LAUNCH_SETTINGS_STORAGE_KEY,
  readLaunchBridgeSettings,
} from "./launch-bridge-i18n";
import { renderLaunchBridgeCard } from "./launch-bridge-view";
import "./launch-bridge.scss";

// AI-REMOVED 2026-12-07:
// Reason: 抽出轻量双语与 Ayu 主题视图模块，移除已知无效的「切换至应用」聚焦按钮并接入动态标题指引与请求关闭。
// Trigger: Launch 页面基于 ACK 的分阶段交互、主题与双语国际化、移动端/矮屏适配需求。
// Evidence: launch-bridge-i18n.ts 与 launch-bridge-view.ts 以纯 DOM 方式接管渲染，保持零 React/MobX/Pixi/全量词典依赖。
// Replacement: ./launch-bridge-i18n 与 ./launch-bridge-view
// Risk: Low
// Human Review: Required
//
// Original code:
// import {
//   createLaunchBridgeController,
//   type LaunchBridgeController,
//   type LaunchBridgeSnapshot,
// } from "./launch-bridge-controller";
// import "./launch-bridge.scss";
//
// function resolveCardTone(snapshot: LaunchBridgeSnapshot): "working" | "success" | "warning" | "error" {
//   if (snapshot.state === "FAILED") {
//     return "error";
//   }
//   if (snapshot.state === "COMPLETED") {
//     return snapshot.focusState === "failed" ? "warning" : "success";
//   }
//   return "working";
// }
//
// function resolveMarkGlyph(tone: "working" | "success" | "warning" | "error"): string {
//   switch (tone) {
//     case "success":
//       return "✓";
//     case "warning":
//     case "error":
//       return "!";
//     default:
//       return "…";
//   }
// }
//
// function resolveBridgeStatusMessage(snapshot: LaunchBridgeSnapshot): string {
//   if (snapshot.state === "COMPLETED" && snapshot.focusState === "failed") {
//     return "蓝图已发送至已打开的仿真器窗口，请切换至该标签页完成保存。";
//   }
//   return snapshot.statusMessage;
// }
//
// function resolveBridgeDetailMessage(snapshot: LaunchBridgeSnapshot): string | null {
//   if (snapshot.state === "COMPLETED" && snapshot.focusState === "failed" && !snapshot.isRetryingFocus) {
//     return "浏览器未能自动切换窗口，请点击“切换至应用”重试或手动切换到该标签页。";
//   }
//   return snapshot.detailMessage;
// }
//
// function renderLaunchBridge(
//   container: HTMLElement,
//   snapshot: LaunchBridgeSnapshot,
//   controller: LaunchBridgeController,
// ): void {
//   const tone = resolveCardTone(snapshot);
//   const card = document.createElement("section");
//   card.className = `launch-bridge-card is-${tone}`;
//   card.dataset.launchState = snapshot.state;
//   card.dataset.focusState = snapshot.focusState;
//
//   const mark = document.createElement("span");
//   mark.className = "launch-bridge-mark";
//   mark.setAttribute("aria-hidden", "true");
//   mark.textContent = resolveMarkGlyph(tone);
//
//   const title = document.createElement("h1");
//   title.textContent = "终末地工业系统仿真器";
//
//   const status = document.createElement("p");
//   status.id = "launch-status";
//   status.className = "launch-bridge-status";
//   status.setAttribute("role", tone === "error" ? "alert" : "status");
//   status.textContent = resolveBridgeStatusMessage(snapshot);
//
//   card.append(mark, title, status);
//
//   const detailMessage = resolveBridgeDetailMessage(snapshot);
//   if (detailMessage !== null && detailMessage.length > 0) {
//     const detail = document.createElement("p");
//     detail.className = "launch-bridge-detail";
//     detail.textContent = detailMessage;
//     card.append(detail);
//   }
//
//   if (snapshot.canRetryFocus || snapshot.canManualClose) {
//     const actions = document.createElement("div");
//     actions.className = "launch-bridge-actions";
//
//     if (snapshot.canRetryFocus) {
//       const retryButton = document.createElement("button");
//       retryButton.type = "button";
//       retryButton.className = "launch-bridge-button";
//       retryButton.disabled = snapshot.isRetryingFocus;
//       retryButton.textContent = snapshot.isRetryingFocus ? "正在切换…" : "切换至应用";
//       retryButton.addEventListener("click", () => {
//         void controller.retryFocus();
//       });
//       actions.append(retryButton);
//     }
//
//     if (snapshot.canManualClose) {
//       const closeButton = document.createElement("button");
//       closeButton.type = "button";
//       closeButton.className = snapshot.canRetryFocus
//         ? "launch-bridge-button is-secondary"
//         : "launch-bridge-button";
//       closeButton.textContent = "关闭页面";
//       closeButton.addEventListener("click", () => {
//         globalThis.close();
//       });
//       actions.append(closeButton);
//     }
//
//     card.append(actions);
//   }
//
//   container.replaceChildren(card);
// }

const root = document.querySelector<HTMLElement>("#launch-bridge-root");
if (root === null) {
  throw new Error("Launch bridge root element is missing.");
}

let currentSettings = readLaunchBridgeSettings();
applyLaunchBridgeDocumentSettings(currentSettings);

const controller = createLaunchBridgeController();
let latestSnapshot: LaunchBridgeSnapshot = controller.getSnapshot();

const renderCurrent = () => {
  renderLaunchBridgeCard(root, latestSnapshot, controller, currentSettings.locale);
};

const unsubscribe = controller.subscribe((snapshot) => {
  latestSnapshot = snapshot;
  renderCurrent();
});

const handleStorageChange = (event: StorageEvent) => {
  if (event.key !== null && event.key !== LAUNCH_SETTINGS_STORAGE_KEY) {
    return;
  }
  currentSettings = readLaunchBridgeSettings();
  applyLaunchBridgeDocumentSettings(currentSettings);
  renderCurrent();
};

window.addEventListener("storage", handleStorageChange);
window.addEventListener("pagehide", () => {
  window.removeEventListener("storage", handleStorageChange);
  unsubscribe();
  controller.dispose();
}, { once: true });

void controller.start();
