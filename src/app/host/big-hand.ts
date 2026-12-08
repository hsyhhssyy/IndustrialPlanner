const BIG_HAND_STORAGE_KEY = "big_hand";

let enabledForPage: boolean | undefined;

export function isBigHandEnabledForPage(): boolean {
  if (enabledForPage !== undefined) return enabledForPage;

  enabledForPage = false;
  try {
    const storage = window.sessionStorage;
    if (storage.getItem(BIG_HAND_STORAGE_KEY) === "1") {
      storage.removeItem(BIG_HAND_STORAGE_KEY);
      enabledForPage = true;
    }
  } catch {
    // 无法访问或清除启动标记时，实验入口保持关闭。
  }
  return enabledForPage;
}
