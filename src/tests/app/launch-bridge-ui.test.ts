// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import type { LaunchBridgeSnapshot } from "@/app/launch";
import {
  applyLaunchBridgeDocumentSettings,
  readLaunchBridgeSettings,
} from "@/app/launch/launch-bridge-i18n";
import { renderLaunchBridgeCard } from "@/app/launch/launch-bridge-view";

function createSnapshot(overrides: Partial<LaunchBridgeSnapshot> = {}): LaunchBridgeSnapshot {
  return {
    state: "INITIALIZING",
    focusState: "pending",
    accepted: false,
    handled: false,
    targetPageTitle: null,
    closeBlocked: false,
    canRetry: false,
    statusMessage: "",
    detailMessage: null,
    errorCode: null,
    targetClientId: null,
    canRetryFocus: false,
    isRetryingFocus: false,
    canManualClose: false,
    history: [],
    ...overrides,
  };
}

describe("launch-bridge i18n, theme settings & card view", () => {
  const previousTheme = document.documentElement.dataset.appTheme;
  const previousLang = document.documentElement.lang;
  const previousTitle = document.title;

  afterEach(() => {
    if (previousTheme === undefined) {
      delete document.documentElement.dataset.appTheme;
    } else {
      document.documentElement.dataset.appTheme = previousTheme;
    }
    document.documentElement.lang = previousLang;
    document.title = previousTitle;
    localStorage.clear();
  });

  it("reads themeId and locale from v3-app-settings with ayu-light and navigator.language fallbacks", () => {
    expect(readLaunchBridgeSettings({ storage: null, navigatorLanguage: "zh-CN" })).toEqual({
      themeId: "ayu-light",
      locale: "zh-CN",
    });

    expect(readLaunchBridgeSettings({ storage: null, navigatorLanguage: "en-US" })).toEqual({
      themeId: "ayu-light",
      locale: "en-US",
    });

    const settingsStorage = {
      getItem: () => JSON.stringify({ themeId: "ayu-dark", locale: "en-US" }),
    };
    const settings = readLaunchBridgeSettings({
      storage: settingsStorage,
      navigatorLanguage: "zh-CN",
    });
    expect(settings).toEqual({
      themeId: "ayu-dark",
      locale: "en-US",
    });

    applyLaunchBridgeDocumentSettings(settings);
    expect(document.documentElement.dataset.appTheme).toBe("ayu-dark");
    expect(document.documentElement.lang).toBe("en-US");
    expect(document.title).toBe("Endfield Industrial System Simulator");
  });

  it("renders ACK-driven phases, dynamic targetPageTitle, closeBlocked hint, and never renders focus button", () => {
    const container = document.createElement("div");
    const retry = vi.fn(async () => {});
    const requestClose = vi.fn();

    renderLaunchBridgeCard(container, createSnapshot({ state: "DISCOVERING" }), { retry, requestClose }, "zh-CN");
    expect(container.querySelector("#launch-status")?.textContent).toBe("正在查找仿真器……");

    renderLaunchBridgeCard(container, createSnapshot({ state: "DELIVERING", accepted: false }), { retry, requestClose }, "zh-CN");
    expect(container.querySelector("#launch-status")?.textContent).toBe("正在加载蓝图……");

    renderLaunchBridgeCard(container, createSnapshot({ state: "WAITING_ACK", accepted: true, handled: false }), { retry, requestClose }, "zh-CN");
    expect(container.querySelector("#launch-status")?.textContent).toBe("蓝图已发送，正在等待仿真器处理……");

    renderLaunchBridgeCard(
      container,
      createSnapshot({
        state: "COMPLETED",
        focusState: "failed",
        accepted: true,
        handled: true,
        targetPageTitle: "🔔 待保存蓝图 - 终末地工业系统仿真器",
        closeBlocked: true,
        canRetryFocus: true,
        canManualClose: true,
      }),
      { retry, requestClose },
      "zh-CN",
    );

    expect(container.querySelector("h1")?.textContent).toBe("蓝图已发送至仿真器");
    expect(container.querySelector("#launch-status")?.textContent).toBe("蓝图已准备就绪，请切换至仿真器完成保存。");
    expect(container.querySelector(".launch-bridge-detail")?.textContent).toBe(
      "已在您之前打开的仿真器中弹出蓝图保存对话框，请切换至该标签页完成保存。",
    );
    expect(container.querySelector(".launch-bridge-target-hint")?.textContent).toBe(
      "请切换至标题为「🔔 待保存蓝图 - 终末地工业系统仿真器」的标签页。",
    );
    expect(container.querySelector(".launch-bridge-close-hint")?.textContent).toBe(
      "浏览器限制了自动关闭，请手动关闭当前标签页。",
    );

    const buttons = Array.from(container.querySelectorAll("button"));
    expect(buttons.map((b) => b.textContent)).toEqual(["关闭此页面"]);
    buttons[0]?.click();
    expect(requestClose).toHaveBeenCalledTimes(1);

    // 英文与无 targetPageTitle 通用提示
    renderLaunchBridgeCard(
      container,
      createSnapshot({
        state: "COMPLETED",
        focusState: "failed",
        accepted: true,
        handled: true,
        targetPageTitle: null,
        canManualClose: true,
      }),
      { retry, requestClose },
      "en-US",
    );
    expect(container.querySelector("h1")?.textContent).toBe("Blueprint Sent to Simulator");
    expect(container.querySelector(".launch-bridge-target-hint")?.textContent).toBe(
      "Please switch to the opened simulator tab.",
    );
    expect(container.querySelector("button")?.textContent).toBe("Close This Page");

    // FAILED 状态：URL 非法不提供重试；URL 合法提供重试按钮
    renderLaunchBridgeCard(
      container,
      createSnapshot({
        state: "FAILED",
        errorCode: "INVALID_URL",
        canRetry: false,
        canManualClose: true,
      }),
      { retry, requestClose },
      "zh-CN",
    );
    expect(container.querySelector("#launch-status")?.textContent).toBe("链接无效，无法打开目标内容。");
    expect(Array.from(container.querySelectorAll("button")).map((b) => b.textContent)).toEqual(["关闭此页面"]);

    renderLaunchBridgeCard(
      container,
      createSnapshot({
        state: "FAILED",
        errorCode: "ACK_TIMEOUT",
        canRetry: true,
        canManualClose: true,
      }),
      { retry, requestClose },
      "zh-CN",
    );
    expect(container.querySelector("#launch-status")?.textContent).toBe("蓝图加载失败，请重试。");
    const failedButtons = Array.from(container.querySelectorAll("button"));
    expect(failedButtons.map((b) => b.textContent)).toEqual(["重试", "关闭此页面"]);
    failedButtons[0]?.click();
    expect(retry).toHaveBeenCalledTimes(1);
  });
});
