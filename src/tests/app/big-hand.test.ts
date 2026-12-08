// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";

async function loadNewPage() {
  vi.resetModules();
  const { isBigHandEnabledForPage } = await import("@/app/host/big-hand");
  return isBigHandEnabledForPage;
}

describe("big_hand", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    sessionStorage.removeItem("big_hand");
    localStorage.removeItem("big_hand");
  });

  it("写入后首次刷新时开启并消费标记，当前页持续开启，再刷新关闭", async () => {
    const initialPage = await loadNewPage();
    expect(initialPage()).toBe(false);

    sessionStorage.setItem("big_hand", "1");
    expect(initialPage()).toBe(false);
    expect(sessionStorage.getItem("big_hand")).toBe("1");

    const enabledPage = await loadNewPage();
    expect(enabledPage()).toBe(true);
    expect(sessionStorage.getItem("big_hand")).toBeNull();
    expect(enabledPage()).toBe(true);

    const nextPage = await loadNewPage();
    expect(nextPage()).toBe(false);
  });

  it("只接受会话存储中的精确值 1", async () => {
    localStorage.setItem("big_hand", "1");
    sessionStorage.setItem("big_hand", "true");

    const page = await loadNewPage();
    expect(page()).toBe(false);
    expect(sessionStorage.getItem("big_hand")).toBe("true");
  });

  it.each(["getItem", "removeItem"] as const)("存储 %s 失败时保持关闭", async (method) => {
    sessionStorage.setItem("big_hand", "1");
    const failure = vi.spyOn(Storage.prototype, method).mockImplementation(() => {
      throw new DOMException("Storage is unavailable", "SecurityError");
    });

    const page = await loadNewPage();
    expect(page()).toBe(false);
    failure.mockRestore();
    expect(page()).toBe(false);
  });
});
