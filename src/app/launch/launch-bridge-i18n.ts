export type LaunchBridgeThemeId = "ayu-light" | "ayu-dark";
export type LaunchBridgeLocale = "zh-CN" | "en-US";

export const LAUNCH_SETTINGS_STORAGE_KEY = "v3-app-settings";
export const DEFAULT_LAUNCH_THEME_ID: LaunchBridgeThemeId = "ayu-light";
export const DEFAULT_LAUNCH_LOCALE: LaunchBridgeLocale = "zh-CN";

export interface LaunchBridgeSettings {
  readonly themeId: LaunchBridgeThemeId;
  readonly locale: LaunchBridgeLocale;
}

export interface LaunchBridgeCopy {
  readonly appTitle: string;
  readonly stageLookingUp: string;
  readonly stageLoadingBlueprint: string;
  readonly stageWaitingAck: string;
  readonly stageOpeningSimulator: string;
  readonly completedTitle: string;
  readonly completedSubtitle: string;
  readonly completedDetail: string;
  readonly formatCompletedTargetTab: (pageTitle: string) => string;
  readonly completedTargetTabGeneric: string;
  readonly closeBlockedHint: string;
  readonly failedStatus: string;
  readonly failedInvalidUrl: string;
  readonly failedMissingUrl: string;
  readonly failedMissingOpener: string;
  readonly failedInvalidBridgeUrl: string;
  readonly failedHandshakeTimeout: string;
  readonly failedUrlHandleDetail: string;
  readonly failedTimeoutDetail: string;
  readonly failedCommunicationDetail: string;
  readonly retryButton: string;
  readonly closeButton: string;
}

const LAUNCH_BRIDGE_COPY: Readonly<Record<LaunchBridgeLocale, LaunchBridgeCopy>> = {
  "zh-CN": {
    appTitle: "终末地工业系统仿真器",
    stageLookingUp: "正在查找仿真器……",
    stageLoadingBlueprint: "正在加载蓝图……",
    stageWaitingAck: "蓝图已发送，正在等待仿真器处理……",
    stageOpeningSimulator: "正在打开仿真器……",
    completedTitle: "蓝图已发送至仿真器",
    completedSubtitle: "蓝图已准备就绪，请切换至仿真器完成保存。",
    completedDetail: "已在您之前打开的仿真器中弹出蓝图保存对话框，请切换至该标签页完成保存。",
    formatCompletedTargetTab: (pageTitle: string) => `请切换至标题为「${pageTitle}」的标签页。`,
    completedTargetTabGeneric: "请切换至已打开的仿真器标签页。",
    closeBlockedHint: "浏览器限制了自动关闭，请手动关闭当前标签页。",
    failedStatus: "蓝图加载失败，请重试。",
    failedInvalidUrl: "链接无效，无法打开目标内容。",
    failedMissingUrl: "缺少有效的目标链接，无法加载蓝图。",
    failedMissingOpener: "未能获取发起页面连接，无法读取蓝图链接。",
    failedInvalidBridgeUrl: "当前启动页面地址无效。",
    failedHandshakeTimeout: "等待链接传递超时，请重新从原页面打开。",
    failedUrlHandleDetail: "仿真器未能加载该蓝图链接，请确认链接有效后重试。",
    failedTimeoutDetail: "仿真器窗口未及时响应，未能确认蓝图加载结果。",
    failedCommunicationDetail: "无法与仿真器窗口完成通信，请重试或关闭此页面。",
    retryButton: "重试",
    closeButton: "关闭此页面",
  },
  "en-US": {
    appTitle: "Endfield Industrial System Simulator",
    stageLookingUp: "Looking for simulator...",
    stageLoadingBlueprint: "Loading blueprint...",
    stageWaitingAck: "Blueprint sent, waiting for simulator...",
    stageOpeningSimulator: "Opening simulator...",
    completedTitle: "Blueprint Sent to Simulator",
    completedSubtitle: "The blueprint is ready. Please switch to the simulator to save it.",
    completedDetail: "A save blueprint dialog has opened in your previously opened simulator. Please switch to that tab to finish saving.",
    formatCompletedTargetTab: (pageTitle: string) => `Please switch to the tab titled "${pageTitle}".`,
    completedTargetTabGeneric: "Please switch to the opened simulator tab.",
    closeBlockedHint: "Your browser blocked closing this tab automatically. Please close this tab manually.",
    failedStatus: "Failed to load blueprint. Please try again.",
    failedInvalidUrl: "The link is invalid and cannot be opened.",
    failedMissingUrl: "A valid target blueprint link is missing.",
    failedMissingOpener: "Unable to connect to the initiating page.",
    failedInvalidBridgeUrl: "The current launch page URL is invalid.",
    failedHandshakeTimeout: "Timed out waiting for the link. Please reopen it from the source page.",
    failedUrlHandleDetail: "The simulator could not load this blueprint link. Please verify the link and try again.",
    failedTimeoutDetail: "The simulator window did not respond in time to confirm the result.",
    failedCommunicationDetail: "Could not communicate with the simulator window. Please retry or close this page.",
    retryButton: "Retry",
    closeButton: "Close This Page",
  },
};

export interface ReadLaunchBridgeSettingsOptions {
  readonly storage?: Pick<Storage, "getItem"> | null;
  readonly navigatorLanguage?: string | null;
}

function getDefaultLocalStorage(): Pick<Storage, "getItem"> | null {
  try {
    return typeof globalThis.localStorage !== "undefined" ? globalThis.localStorage : null;
  } catch {
    return null;
  }
}

function resolveLocaleFromNavigator(navigatorLanguage?: string | null): LaunchBridgeLocale {
  const rawLang = navigatorLanguage !== undefined
    ? navigatorLanguage
    : (typeof globalThis.navigator !== "undefined" ? globalThis.navigator.language : "");
  if (typeof rawLang === "string" && rawLang.trim().toLowerCase().startsWith("en")) {
    return "en-US";
  }
  return DEFAULT_LAUNCH_LOCALE;
}

/**
 * 轻量读取主程序持久化设置（`v3-app-settings`）中的主题与语言，避免引入 305KB 全量 i18n 词典。
 */
export function readLaunchBridgeSettings(
  options?: ReadLaunchBridgeSettingsOptions,
): LaunchBridgeSettings {
  const storage = options?.storage === undefined ? getDefaultLocalStorage() : options.storage;
  let parsed: Record<string, unknown> | null = null;

  if (storage !== null) {
    try {
      const raw = storage.getItem(LAUNCH_SETTINGS_STORAGE_KEY);
      if (raw !== null && raw.length > 0) {
        const candidate: unknown = JSON.parse(raw);
        if (candidate !== null && typeof candidate === "object" && !Array.isArray(candidate)) {
          parsed = candidate as Record<string, unknown>;
        }
      }
    } catch {
      parsed = null;
    }
  }

  const themeId: LaunchBridgeThemeId = parsed?.themeId === "ayu-dark"
    ? "ayu-dark"
    : DEFAULT_LAUNCH_THEME_ID;

  const locale: LaunchBridgeLocale = parsed?.locale === "zh-CN" || parsed?.locale === "en-US"
    ? parsed.locale
    : resolveLocaleFromNavigator(options?.navigatorLanguage);

  return { themeId, locale };
}

export function getLaunchBridgeCopy(locale: LaunchBridgeLocale): LaunchBridgeCopy {
  return LAUNCH_BRIDGE_COPY[locale];
}

/** 将主题与语言同步到 Launch 页面根节点及标题。 */
export function applyLaunchBridgeDocumentSettings(
  settings: LaunchBridgeSettings,
  targetDocument?: Document | null,
): void {
  const doc = targetDocument === undefined
    ? (typeof document !== "undefined" ? document : null)
    : targetDocument;
  if (doc === null) {
    return;
  }

  const root = doc.documentElement;
  root.dataset.appTheme = settings.themeId;
  root.style.colorScheme = settings.themeId === "ayu-dark" ? "dark" : "light";
  root.lang = settings.locale;
  doc.title = getLaunchBridgeCopy(settings.locale).appTitle;
}
