// @vitest-environment jsdom

import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createAppTestHost } from "@/tests/helpers/app-test-workspace";
import { PwaController } from "@/app/pwa/pwa-controller";
import { SettingsDialog } from "@/app/shell/dialogs/settings-dialog";
import { WorkbenchSettingsDialogController } from "@/app/shell/state/settings-dialog-state";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import { createWorkspaceState } from "@/domain/document/workspace-state";
import { createRegistryContract } from "@/registry";
import { queryBrowserStoragePersistence } from "@/shared/storage/browser-storage-persistence";
import { createFakeIndexedDbFactory } from "@/tests/shared/fake-indexed-db";

function createWorkspace(): WorkspaceContract {
  return {
    state: createWorkspaceState(),
    registry: createRegistryContract(),
    app: null,
    editor: null,
    render: null,
    simulation: null,
    sync: null,
    audio: null,
    blueprintPlanner: null,
  };
}

describe("SettingsDialog", () => {
  let container: HTMLDivElement;
  let root: Root;
  let scrollToDescriptor: PropertyDescriptor | undefined;
  let scrollIntoViewDescriptor: PropertyDescriptor | undefined;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    scrollToDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollTo");
    scrollIntoViewDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "scrollIntoView");

    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 1280,
    });

    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 800,
    });

    Object.defineProperty(window, "devicePixelRatio", {
      configurable: true,
      writable: true,
      value: 1,
    });

    Object.defineProperty(window.navigator, "userAgent", {
      configurable: true,
      value:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36",
    });

    Object.defineProperty(window.navigator, "maxTouchPoints", {
      configurable: true,
      value: 0,
    });

    Object.defineProperty(window.navigator, "userAgentData", {
      configurable: true,
      value: undefined,
    });

    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    vi.spyOn(console, "info").mockImplementation(() => undefined);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });

    container.remove();
    localStorage.clear();

    if (scrollToDescriptor) {
      Object.defineProperty(HTMLElement.prototype, "scrollTo", scrollToDescriptor);
    } else {
      delete (HTMLElement.prototype as Partial<HTMLElement>).scrollTo;
    }

    if (scrollIntoViewDescriptor) {
      Object.defineProperty(HTMLElement.prototype, "scrollIntoView", scrollIntoViewDescriptor);
    } else {
      delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
    }

    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("scrolls only the settings content container when selecting a group", async () => {
    const appHost = createAppTestHost(createWorkspace());
    const controller = new WorkbenchSettingsDialogController();
    const scrollToMock = vi.fn(function(this: HTMLElement, options?: ScrollToOptions | number) {
      if (typeof options === "object" && typeof options.top === "number") {
        this.scrollTop = options.top;
      }
    });
    const scrollIntoViewMock = vi.fn();

    Object.defineProperty(HTMLElement.prototype, "scrollTo", {
      configurable: true,
      value: scrollToMock,
    });

    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoViewMock,
    });

    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function(this: HTMLElement) {
      if (this.classList.contains("settings-dialog-content")) {
        return DOMRect.fromRect({ x: 0, y: 100, width: 360, height: 400 });
      }

      if (this.id === "settings-dialog-group-system") {
        return DOMRect.fromRect({ x: 0, y: 100, width: 340, height: 120 });
      }

      // AI-REMOVED 2026-08-03:
      // Reason: 通用设置页不再存在 shortcuts 分组。
      // Trigger: ST2-RQ-002 独立快捷键设置对话框。
      // Evidence: 滚动容器测试改用 game 分组。
      // Replacement: 下方 settings-dialog-group-game 分支。
      // Risk: Low
      // Human Review: Required
      //
      // Original code:
      // if (this.id === "settings-dialog-group-shortcuts") {
      // AI-CORRECTION 2026-09-09: 设置页已恢复 shortcuts 入口分组并移除 game 分组；滚动测试改用 auxiliary-display。
      if (this.id === "settings-dialog-group-auxiliary-display") {
        return DOMRect.fromRect({ x: 0, y: 460, width: 340, height: 120 });
      }

      return DOMRect.fromRect({ x: 0, y: 0, width: 0, height: 0 });
    });

    act(() => {
      root.render(
        <SettingsDialog
          appHost={appHost}
          controller={controller}
          pwaController={new PwaController()}
        />,
      );
    });

    await act(async () => {
      appHost.internalActions.openDialog("settings");
    });

    const contentElement = container.querySelector(".settings-dialog-content");
    const auxiliaryDisplayButton = container.querySelector(
      '[aria-controls="settings-dialog-group-auxiliary-display"]',
    );

    expect(contentElement).not.toBeNull();
    expect(auxiliaryDisplayButton).not.toBeNull();

    if (!(contentElement instanceof HTMLDivElement)) {
      throw new Error("Expected settings dialog content element to be rendered.");
    }

    if (!(auxiliaryDisplayButton instanceof HTMLButtonElement)) {
      throw new Error("Expected auxiliary display group button to be rendered.");
    }

    contentElement.scrollTop = 25;
    scrollToMock.mockClear();
    scrollIntoViewMock.mockClear();

    act(() => {
      auxiliaryDisplayButton.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(scrollIntoViewMock).not.toHaveBeenCalled();
    expect(scrollToMock).toHaveBeenCalledTimes(1);
    expect(scrollToMock).toHaveBeenCalledWith({ top: 375 });
  });

  it("已开启的存储保护可以重新检查，检查中按钮仍可用", async () => {
    vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());
    const storageDescriptor = Object.getOwnPropertyDescriptor(navigator, "storage");
    const persisted = vi.fn<StorageManager["persisted"]>().mockResolvedValue(true);
    const persist = vi.fn<StorageManager["persist"]>().mockResolvedValue(true);
    Object.defineProperty(navigator, "storage", { configurable: true, value: { persisted, persist } });
    let finishCheck!: (granted: boolean) => void;
    const pendingCheck = new Promise<boolean>((resolve) => { finishCheck = resolve; });
    const appHost = createAppTestHost(createWorkspace());

    try {
      await act(async () => {
        root.render(
          <SettingsDialog
            appHost={appHost}
            controller={new WorkbenchSettingsDialogController()}
            pwaController={new PwaController()}
          />,
        );
        appHost.internalActions.openDialog("settings");
      });
      const button = container.querySelector<HTMLButtonElement>('[data-ui-button-id="settings-storage-persistence-recheck"]');
      expect(button?.disabled).toBe(false);

      persisted.mockClear();
      persisted.mockReturnValueOnce(pendingCheck);
      await act(async () => { button?.click(); });
      expect(persisted).toHaveBeenCalledOnce();
      expect(button?.getAttribute("aria-busy")).toBe("true");
      expect(button?.disabled).toBe(false);

      await act(async () => {
        finishCheck(true);
        await pendingCheck;
      });
      expect(button?.getAttribute("aria-busy")).toBe("false");
      expect(button?.disabled).toBe(false);
      expect(persist).not.toHaveBeenCalled();
    } finally {
      await act(async () => {
        finishCheck(true);
        await queryBrowserStoragePersistence();
        appHost.dispose();
        if (storageDescriptor) Object.defineProperty(navigator, "storage", storageDescriptor);
        else Reflect.deleteProperty(navigator, "storage");
        await queryBrowserStoragePersistence();
      });
    }
  });

  it("opens the dedicated shortcut dialog from the shortcuts settings group", () => {
    const appHost = createAppTestHost(createWorkspace());
    const controller = new WorkbenchSettingsDialogController();

    act(() => {
      root.render(
        <SettingsDialog
          appHost={appHost}
          controller={controller}
          pwaController={new PwaController()}
        />,
      );
    });

    act(() => {
      appHost.internalActions.openDialog("settings");
    });

    expect(container.querySelector('[aria-controls="settings-dialog-group-shortcuts"]')).not.toBeNull();

    const openButton = [...container.querySelectorAll("button")].find((button) => (
      button.textContent === "打开快捷键设置"
    ));
    expect(openButton).toBeDefined();
    expect(openButton?.closest("article")?.querySelector("p")).toBeNull();

    act(() => {
      openButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const shortcutDialog = document.querySelector('[data-dialog-key="keyboard-shortcut-settings"]');
    expect(shortcutDialog).not.toBeNull();
    const shortcutGroups = shortcutDialog?.querySelectorAll<HTMLElement>("[data-shortcut-group]");
    expect(shortcutGroups).toHaveLength(5);
    expect(shortcutDialog?.querySelectorAll("[data-shortcut-group] > article")).toHaveLength(29);

    const expectedGroups = new Map([
      ["quick-access", { title: "快速访问与面板", actionCount: 6 }],
      ["placement", { title: "放置入口", actionCount: 7 }],
      ["operation", { title: "当前操作与选区", actionCount: 9 }],
      ["viewport", { title: "视口", actionCount: 5 }],
      ["history", { title: "历史", actionCount: 2 }],
    ]);
    for (const group of shortcutGroups ?? []) {
      const groupId = group.dataset.shortcutGroup ?? "";
      const expectation = expectedGroups.get(groupId);
      if (expectation === undefined) {
        throw new Error(`Unexpected shortcut group: ${groupId}`);
      }
      expect(group.querySelector("h2")?.textContent).toBe(expectation.title);
      expect(group.querySelectorAll(":scope > article")).toHaveLength(
        expectation.actionCount,
      );
      expectedGroups.delete(groupId);
    }
    expect(expectedGroups.size).toBe(0);

    expect(shortcutDialog
      ?.querySelector('[data-shortcut-id="shortcut-rotate"]')
      ?.closest<HTMLElement>("[data-shortcut-group]")
      ?.dataset.shortcutGroup).toBe("operation");
    expect(shortcutDialog
      ?.querySelector('[data-shortcut-id="shortcut-rotate-viewport"]')
      ?.closest<HTMLElement>("[data-shortcut-group]")
      ?.dataset.shortcutGroup).toBe("viewport");
    expect(shortcutDialog?.querySelectorAll('[data-shortcut-id="shortcut-pan-viewport-up"]')).toHaveLength(2);

    const panUpImages = shortcutDialog?.querySelectorAll(
      '[data-shortcut-id="shortcut-pan-viewport-up"] img',
    );
    expect(panUpImages).toHaveLength(2);
    expect([...panUpImages ?? []].map((image) => image.getAttribute("src"))).toEqual([
      "/input-prompts/keyboard_w_outline.svg",
      "/input-prompts/keyboard_arrow_up_outline.svg",
    ]);
    expect(panUpImages?.item(0).parentElement?.style.getPropertyValue(
      "--keyboard-shortcut-prompt-mask",
    )).toBe(`url("${window.location.origin}/input-prompts/keyboard_w_outline.svg")`);

    const saveBlueprintSlot = shortcutDialog?.querySelector<HTMLButtonElement>(
      '[data-shortcut-id="shortcut-save-blueprint"][data-slot-index="0"]',
    );
    expect(saveBlueprintSlot?.querySelectorAll("img")).toHaveLength(2);
    expect(saveBlueprintSlot?.textContent).toBe("+");
    const saveBlueprintImages = saveBlueprintSlot?.querySelectorAll("img");
    expect(Number(saveBlueprintImages?.item(0).parentElement?.style.getPropertyValue(
      "--keyboard-shortcut-prompt-scale",
    ))).toBeCloseTo(4 / 3);
    expect(Number(saveBlueprintImages?.item(1).parentElement?.style.getPropertyValue(
      "--keyboard-shortcut-prompt-scale",
    ))).toBe(1);

    const panUpSlots = shortcutDialog?.querySelectorAll<HTMLButtonElement>(
      '[data-shortcut-id="shortcut-pan-viewport-up"]',
    );
    const secondPanUpSlot = panUpSlots?.item(1);
    expect(secondPanUpSlot).toBeInstanceOf(HTMLButtonElement);

    act(() => {
      secondPanUpSlot?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", {
        bubbles: true,
        code: "KeyI",
        key: "i",
      }));
    });

    expect(appHost.internalActions.getKeyboardShortcutFor("shortcut-pan-viewport-up")).toBe("W;I");
    expect(secondPanUpSlot?.querySelector("img")?.getAttribute("src")).toBe(
      "/input-prompts/keyboard_i_outline.svg",
    );

    const secondRotateSlot = shortcutDialog?.querySelectorAll<HTMLButtonElement>(
      '[data-shortcut-id="shortcut-rotate"]',
    ).item(1);
    act(() => {
      secondRotateSlot?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", {
        bubbles: true,
        code: "KeyE",
        key: "e",
      }));
    });

    const conflictDialog = document.querySelector<HTMLElement>(
      '[data-dialog-key="keyboard-shortcut-conflict"]',
    );
    expect(conflictDialog).not.toBeNull();
    expect(conflictDialog?.style.height).toBe("auto");
    expect(parseFloat(conflictDialog?.style.minHeight ?? "")).toBe(0);
    expect(conflictDialog?.querySelector('img[data-key-token="E"]')).not.toBeNull();
    expect(conflictDialog?.textContent).toContain("布设传送带（E）");
    const replaceButton = [...conflictDialog?.querySelectorAll("button") ?? []].find((button) => (
      button.textContent === "更换"
    ));
    act(() => {
      replaceButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(appHost.internalActions.getKeyboardShortcutFor("shortcut-place-conveyor")).toBe("");
    expect(appHost.internalActions.getKeyboardShortcutFor("shortcut-rotate")).toBe("R;E");

    const resetAllButton = [...shortcutDialog?.querySelectorAll("button") ?? []].find((button) => (
      button.textContent === "重置全部快捷键"
    ));
    act(() => {
      resetAllButton?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    const resetDialog = document.querySelector<HTMLElement>(
      '[data-dialog-key="keyboard-shortcut-reset"]',
    );
    expect(resetDialog).not.toBeNull();
    expect(resetDialog?.style.height).toBe("auto");
    expect(parseFloat(resetDialog?.style.minHeight ?? "")).toBe(0);
  });
});
