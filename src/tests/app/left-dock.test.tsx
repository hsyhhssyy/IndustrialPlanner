import { loadBlueprintFromFile } from "@/tests/simulation/blueprint-test-helpers";
// @vitest-environment jsdom

import { runInAction } from "mobx";
import { act } from "react";
import { createRoot, Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createAppTestHost } from "@/tests/helpers/app-test-workspace";
import type { GestureEvent } from "@/app/input/gesture/adapter";
import { BlueprintFolderDialog } from "@/app/shell/dialogs/blueprint-folder-dialog";
import { BlueprintPreviewDialog } from "@/app/shell/dialogs/blueprint-preview-dialog";
import { SaveBlueprintDialog } from "@/app/shell/dialogs/save-blueprint-dialog";
import { LeftDock } from "@/app/shell/layout/left-dock";
import { LeftToolbar } from "@/app/shell/layout/left-toolbar";
import { WorkbenchApp } from "@/app/shell/workbench-app";
import { createBlueprintDocument } from "@/domain/document/blueprint-document";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import { createWorkspaceState } from "@/domain/document/workspace-state";
import { createDummyWorldDocument } from "@/tests/helpers/dummy-document";
import { createEditorTestHost } from "@/tests/helpers/app-test-workspace";
import { createRegistryContract } from "@/registry";
import {
  createBlueprintFolder,
  deleteBlueprintFolder,
  listBlueprintDirectory,
  readBlueprintFolder,
  readBlueprintRecord,
  saveBlueprintDocument,
} from "@/shared/storage/blueprint-storage";
import { bindOrangeCloudData, orangeCloudAssetKey, type OrangeCloudAsset, type OrangeCloudView } from "@/shared/storage/orange-cloud-data";
import { registerOrangeBusinessAccess } from "@/shared/storage/orange-cloud-business-access";
import { readLastBlueprintFolder, rememberBlueprintFolder } from "@/shared/storage/orange-cloud-blueprints";
import { EXPERIMENT_SETTINGS_KEY, ORANGE_CLOUD_MODE_KEY } from "@/shared/storage/orange-cloud-settings";
import { createFakeIndexedDbFactory } from "../shared/fake-indexed-db";
import { createWorldDocument } from "@/domain/document/world-document";
import { REGIONAL_BASE_ID, REGIONAL_DRAFT_ID } from "@/shared/simulation-engine";

const placementEditors = new Set<ReturnType<typeof createEditorTestHost>>();

async function createPlacementWorkspace(): Promise<WorkspaceContract> {
  const workspace = createWorkspace();
  const editor = createEditorTestHost(workspace);
  placementEditors.add(editor);
  await editor.internalDocuments.ready();
  editor.internalDocument.setSnapshot(createWorldDocument({ baseId: "wuling_protocol_core" }));
  return workspace;
}

function createValleyBaseWithOneDevice() {
  const baseDocument = createDummyWorldDocument();
  return {
    ...baseDocument,
    baseId: "valley4_protocol_core",
    entities: { "dummy-entity-2": baseDocument.entities["dummy-entity-2"]! },
    entityOrder: ["dummy-entity-2"],
  };
}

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

// AI-REMOVED 2026-11-12:
// Reason: 旧预览渲染及滚轮测试替身不再对应有效接口
// Trigger: REQ-048 静态预览及 Canvas 所有权迁移。
// Evidence: useReadonlyCanvas 固定采样，预览 Renderer 专用接口已退出。
// Replacement: renderer/blueprint-preview-manager.test.ts 与真实浏览器预览验证
// Risk: DOM 用例不证明 Canvas 像素；真实浏览器另行验证。
// Human Review: Required
// Original code:
// function createBlueprintPreviewRenderStub() {
//   const previewCanvas = document.createElement("canvas");
//   const mountBlueprintPreview = vi.fn(async () => "preview-handle");
//   const updateBlueprintPreviewViewport = vi.fn();
//   const resizeBlueprintPreview = vi.fn();
//   const disposeBlueprintPreview = vi.fn();
//
//   return {
//     previewCanvas,
//     mountBlueprintPreview,
//     updateBlueprintPreviewViewport,
//     resizeBlueprintPreview,
//     disposeBlueprintPreview,
//     render: {
//       container: document.createElement("div"),
//       queries: {
//         getBlueprintPreviewCanvas: vi.fn(() => previewCanvas),
//         blueprintPreviewScreenToGrid: () => null,
//       },
//       actions: {
//         mountBlueprintPreview,
//         updateBlueprintPreviewScene: () => {},
//         updateBlueprintPreviewViewport,
//         resizeBlueprintPreview,
//         disposeBlueprintPreview,
//       },
//       destroy: vi.fn(),
//     } satisfies NonNullable<WorkspaceContract["render"]>,
//   };
// }


function queryVisibleLeftDockPanel(container: HTMLDivElement): HTMLDivElement | null {
  return container.querySelector(".left-dock-panel:not([hidden])") as HTMLDivElement | null;
}

function queryBlueprintFolderButtonByText(
  container: ParentNode | null,
  text: string,
): HTMLButtonElement | null {
  const buttons = Array.from(container?.querySelectorAll("[data-blueprint-folder-id]") ?? []);

  return buttons.find((button) => button.textContent?.includes(text)) as HTMLButtonElement | null;
}

function dispatchPointerEvent(
  target: Element,
  type: string,
  init: {
    pointerId: number;
    pointerType: string;
    clientX: number;
    clientY: number;
    button?: number;
    buttons?: number;
  },
): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    pointerId: { value: init.pointerId },
    pointerType: { value: init.pointerType },
    clientX: { value: init.clientX },
    clientY: { value: init.clientY },
    button: { value: init.button ?? 0 },
    buttons: { value: init.buttons ?? 0 },
    altKey: { value: false },
    ctrlKey: { value: false },
    metaKey: { value: false },
    shiftKey: { value: false },
  });
  target.dispatchEvent(event);
  return event;
}

function dispatchInputEvent(
  target: HTMLInputElement | HTMLTextAreaElement,
  value: string,
): Event {
  const prototype = Object.getPrototypeOf(target) as HTMLInputElement | HTMLTextAreaElement;
  const descriptor = Object.getOwnPropertyDescriptor(prototype, "value");

  descriptor?.set?.call(target, value);
  const event = new Event("input", { bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
}

// AI-REMOVED 2026-11-12:
// Reason: 旧预览渲染及滚轮测试替身不再对应有效接口
// Trigger: REQ-048 静态预览及 Canvas 所有权迁移。
// Evidence: useReadonlyCanvas 固定采样，预览 Renderer 专用接口已退出。
// Replacement: renderer/blueprint-preview-manager.test.ts 与真实浏览器预览验证
// Risk: DOM 用例不证明 Canvas 像素；真实浏览器另行验证。
// Human Review: Required
// Original code:
// function dispatchWheelEvent(
//   target: Element,
//   deltaY: number,
// ): Event {
//   const event = new Event("wheel", { bubbles: true, cancelable: true });
//
//   Object.defineProperties(event, {
//     deltaY: { value: deltaY },
//   });
//
//   target.dispatchEvent(event);
//   return event;
// }


function stubNavigatorClipboard(options: {
  readText?: () => Promise<string>;
  writeText?: (value: string) => Promise<void>;
} = {}) {
  const clipboard = {
    readText: vi.fn(options.readText ?? (async () => "")),
    writeText: vi.fn(options.writeText ?? (async () => undefined)),
  };

  Object.defineProperty(window.navigator, "clipboard", {
    configurable: true,
    value: clipboard,
  });

  return clipboard;
}

describe("Left dock panel switching", () => {
  let container: HTMLDivElement;
  let root: Root;
  let coarsePointer: boolean;
  let hoverNone: boolean;

  const setViewport = (options: {
    width: number;
    height: number;
    userAgent: string;
    maxTouchPoints: number;
  }) => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: options.width,
    });

    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: options.height,
    });

    Object.defineProperty(window.navigator, "userAgent", {
      configurable: true,
      value: options.userAgent,
    });

    Object.defineProperty(window.navigator, "maxTouchPoints", {
      configurable: true,
      value: options.maxTouchPoints,
    });
  };

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    coarsePointer = false;
    hoverNone = false;

    Object.defineProperty(window, "devicePixelRatio", {
      configurable: true,
      writable: true,
      value: 1,
    });

    setViewport({
      width: 1280,
      height: 800,
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 15_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36",
      maxTouchPoints: 0,
    });

    Object.defineProperty(window.navigator, "userAgentData", {
      configurable: true,
      value: undefined,
    });

    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: vi.fn((query: string) => ({
        matches:
          (query === "(pointer: coarse)" && coarsePointer) ||
          (query === "(hover: none)" && hoverNone),
        media: query,
        onchange: null,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
  });

  afterEach(async () => {
    act(() => {
      root.unmount();
    });

    vi.useRealTimers();
    try {
      for (const editor of placementEditors) {
        await editor.internalHistory.flush();
        await editor.internalDocuments.flush();
        await editor.internalDocuments.settleMaintenance();
      }
    } finally {
      for (const editor of placementEditors) editor.dispose();
      placementEditors.clear();
    }
    container.remove();
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  it("renders four primary tabs with regions hidden by default when debug mode is off and defaults to the placement panel", async () => {
    const workspace = await createPlacementWorkspace();
    const appHost = createAppTestHost(workspace);

    runInAction(() => {
      appHost.internalState.settings.gameShowHotkeys = true;
    });

    act(() => {
      root.render(
        <>
          <LeftToolbar appHost={appHost} />
          <LeftDock appHost={appHost} />
        </>,
      );
    });

    const toolbarGroups = container.querySelectorAll(".toolbar-rail-group");
    const primaryButtons = toolbarGroups[0]?.querySelectorAll(".rail-button");
    const utilityButtons = toolbarGroups[1]?.querySelectorAll(".rail-button");
    const visiblePanel = queryVisibleLeftDockPanel(container);

    expect(primaryButtons).toHaveLength(4);
    // 2026-10-14：EDA 转为正式功能，默认增加一个规划入口。
    expect(utilityButtons).toHaveLength(5);
    expect(container.textContent).toContain("放置模式");
    expect(toolbarGroups[0]?.textContent).not.toContain("区域");
    expect(visiblePanel).not.toBeNull();

    if (!visiblePanel) {
      throw new Error("Expected the placement panel to be visible by default.");
    }

    expect(visiblePanel?.getAttribute("data-panel-id")).toBe("placement");
    expect(visiblePanel?.textContent).toContain("批量选择");
    expect(visiblePanel.textContent).toContain("暗管出口");
    expect(visiblePanel.textContent).toContain("传送带物流设备");
    expect(visiblePanel.textContent).toContain("管道物流设备");
    expect(visiblePanel.querySelectorAll(".placement-panel-group")).toHaveLength(8);
    expect(visiblePanel.querySelectorAll(".placement-panel-divider")).toHaveLength(7);
    expect(visiblePanel.querySelectorAll(".placement-action-button .button-icon-image")).toHaveLength(
      visiblePanel.querySelectorAll(".placement-action-button").length,
    );
    expect(visiblePanel.querySelectorAll(".placement-device-button .button-icon-image")).toHaveLength(
      visiblePanel.querySelectorAll(".placement-device-button").length,
    );
    const compactDeviceLabel = visiblePanel.querySelector(
      '[data-ui-button-id="placement-transmuter_2_gastrans"] .placement-button-label',
    );
    const regularDeviceLabel = visiblePanel.querySelector(
      '[data-ui-button-id="placement-storager_1"] .placement-button-label',
    );
    expect(compactDeviceLabel?.textContent).toBe("固气转化机");
    expect(compactDeviceLabel?.classList.contains("is-compact")).toBe(false);
    expect(regularDeviceLabel?.classList.contains("is-compact")).toBe(false);
    const gasVariantTrigger = visiblePanel.querySelector(
      '[data-ui-button-id="placement-transmuter_2_gastrans"] + .placement-entity-variant-trigger',
    ) as HTMLButtonElement | null;
    const gasVariantIcon = gasVariantTrigger?.querySelector(
      ".placement-entity-variant-mode-icon",
    ) as HTMLElement | null;
    const normalVariantTrigger = visiblePanel.querySelector(
      '[data-ui-button-id="placement-filling_pd_mc_1"] + .placement-entity-variant-trigger',
    ) as HTMLButtonElement | null;
    const normalVariantIcon = normalVariantTrigger?.querySelector(
      ".placement-entity-variant-mode-icon",
    ) as HTMLElement | null;
    expect(visiblePanel.querySelectorAll(".placement-entity-variant-cap")).toHaveLength(0);
    expect(visiblePanel.querySelectorAll(".placement-entity-variant-trigger")).toHaveLength(7);
    expect(visiblePanel.querySelectorAll(".placement-entity-variant-mode-icon")).toHaveLength(7);
    expect(gasVariantTrigger?.title).toBe("气体模式");
    expect(gasVariantIcon?.style.maskImage).toContain(
      "/assets/machine-mode-icons/icon_port_gastrans.webp",
    );
    expect(normalVariantIcon?.style.maskImage).toContain(
      "/assets/machine-mode-icons/icon_port_normal.webp",
    );
    expect(
      visiblePanel.querySelector('[data-ui-button-id="placement-transmuter_2_solidtrans"]'),
    ).toBeNull();
    expect(
      visiblePanel.querySelector(
        '[data-ui-button-id="placement-storager_1"] + .placement-entity-variant-trigger',
      ),
    ).toBeNull();
    expect(visiblePanel.querySelectorAll(".placement-action-button .placement-button-hotkey")).toHaveLength(
      visiblePanel.querySelectorAll(".placement-action-button").length,
    );
    expect(visiblePanel.querySelectorAll(".placement-device-button .placement-button-hotkey")).toHaveLength(0);
    expect(visiblePanel.querySelectorAll(".placement-panel-group-shortcut")).toHaveLength(7);
    expect(visiblePanel.querySelector('[data-ui-button-id="placement-tool-select"]')?.classList.contains("is-active")).toBe(true);
    expect(visiblePanel.querySelector('[data-ui-button-id="placement-tool-marquee"]')?.classList.contains("is-active")).toBe(false);
    // AI-REMOVED 2026-08-03:
    // Reason: 快捷键提示已从文字改为 public/input-prompts 图片。
    // Trigger: ST2-RQ-002 图片化快捷键展示。
    // Evidence: KeyboardShortcutPrompt 在 img[data-key-token] 上保留语义 token。
    // Replacement: 下方图片 token 断言。
    // Risk: Low
    // Human Review: Required
    //
    // Original code:
    // expect(visiblePanel.textContent).toContain("Esc");
    // expect(visiblePanel.textContent).toContain("X");
    // expect(visiblePanel.textContent).toContain("G");
    expect(visiblePanel.querySelector('img[data-key-token="Esc"]')).not.toBeNull();
    expect(visiblePanel.querySelector('img[data-key-token="X"]')).not.toBeNull();
    expect(visiblePanel.querySelector('img[data-key-token="G"]')).not.toBeNull();
    expect(visiblePanel.querySelector('img[data-key-token="U"]')).not.toBeNull();
    expect(appHost.internalState.runtime.activePanel).toBeNull();
    expect(appHost.mainCanvas.state.activeTool).toBe("select");
  });

  it("opens the variant menu from the trailing trigger and left-aligns it", async () => {
    const workspace = await createPlacementWorkspace();
    const appHost = createAppTestHost(workspace);
    const placementTap = vi.spyOn(appHost.gestureAdapter, "handleUiButtonMouseTap")
      .mockImplementation(() => undefined);

    act(() => {
      root.render(<LeftDock appHost={appHost} />);
    });

    const fillingButton = container.querySelector(
      '[data-ui-button-id="placement-filling_pd_mc_1"]',
    );
    expect(fillingButton).not.toBeNull();
    const fillingTrigger = fillingButton?.parentElement?.querySelector(
      ".placement-entity-variant-trigger",
    ) as HTMLButtonElement | null;
    expect(fillingTrigger).not.toBeNull();
    vi.spyOn(fillingTrigger as HTMLElement, "getBoundingClientRect").mockReturnValue({
      bottom: 140,
      height: 40,
      left: 178,
      right: 224,
      top: 100,
      width: 46,
      x: 178,
      y: 100,
      toJSON: () => ({}),
    });
    act(() => {
      dispatchPointerEvent(fillingButton as HTMLElement, "pointerover", {
        pointerId: 1,
        pointerType: "mouse",
        clientX: 80,
        clientY: 120,
      });
    });
    expect(container.querySelector(".placement-variant-menu")).toBeNull();

    act(() => {
      dispatchPointerEvent(fillingTrigger as HTMLElement, "pointerdown", {
        pointerId: 1,
        pointerType: "mouse",
        clientX: 200,
        clientY: 120,
        buttons: 1,
      });
      dispatchPointerEvent(fillingTrigger as HTMLElement, "pointerup", {
        pointerId: 1,
        pointerType: "mouse",
        clientX: 200,
        clientY: 120,
      });
    });

    expect(placementTap).not.toHaveBeenCalled();
    expect((container.querySelector(".placement-variant-menu") as HTMLElement | null)?.style.left)
      .toBe("178px");
    const menuItems = Array.from(container.querySelectorAll(".placement-variant-menu-item"));
    expect(menuItems.map((item) => item.textContent)).toEqual([
      "灌装机 · 基础模式",
      "灌装机 · 液体模式",
    ]);
    const menuIconMasks = Array.from(
      container.querySelectorAll<HTMLElement>(".placement-variant-menu-icon .placement-entity-variant-mode-icon"),
    ).map((icon) => icon.style.maskImage);
    expect(menuIconMasks).toEqual([
      expect.stringContaining("/assets/machine-mode-icons/icon_port_normal.webp"),
      expect.stringContaining("/assets/machine-mode-icons/icon_port_liquid.webp"),
    ]);

    const liquidItem = container.querySelector(
      '[data-entity-variant-name="liquid"]',
    );
    act(() => {
      if (liquidItem !== null) {
        dispatchPointerEvent(liquidItem, "pointerdown", {
          pointerId: 1,
          pointerType: "mouse",
          clientX: 0,
          clientY: 0,
          buttons: 1,
        });
        dispatchPointerEvent(liquidItem, "pointerup", {
          pointerId: 1,
          pointerType: "mouse",
          clientX: 0,
          clientY: 0,
        });
      }
    });

    expect(appHost.state.workbench.selectedPlacementVariantByCraftGroup).toEqual({
      filling_pd_mc_1: "liquid",
    });
    expect(container.querySelector(".placement-variant-menu")).toBeNull();
    expect(
      container.querySelector('[data-ui-button-id="placement-filling_pd_mc_1_liquid"]'),
    ).not.toBeNull();
    expect(placementTap).toHaveBeenCalledWith(expect.objectContaining({
      uiButtonId:
        "ui-left-dock-placement-mode-filling_pd_mc_1_liquid-mouse-tap",
    }));

    placementTap.mockClear();
    const selectedDeviceButton = container.querySelector(
      '[data-ui-button-id="placement-filling_pd_mc_1_liquid"]',
    );
    act(() => {
      if (selectedDeviceButton !== null) {
        dispatchPointerEvent(selectedDeviceButton, "pointerdown", {
          pointerId: 2,
          pointerType: "mouse",
          clientX: 0,
          clientY: 0,
          buttons: 1,
        });
        dispatchPointerEvent(selectedDeviceButton, "pointerup", {
          pointerId: 2,
          pointerType: "mouse",
          clientX: 0,
          clientY: 0,
        });
      }
    });
    expect(placementTap).toHaveBeenCalledWith(expect.objectContaining({
      uiButtonId:
        "ui-left-dock-placement-mode-filling_pd_mc_1_liquid-mouse-tap",
    }));
  });

  it("opens the variant menu from the touch trigger while preserving main-button placement", async () => {
    const workspace = await createPlacementWorkspace();
    const appHost = createAppTestHost(workspace);
    const placementTap = vi.spyOn(appHost.gestureAdapter, "handleUiButtonTouchTap")
      .mockImplementation(() => undefined);

    act(() => {
      root.render(<LeftDock appHost={appHost} />);
    });

    const fillingButton = container.querySelector(
      '[data-ui-button-id="placement-filling_pd_mc_1"]',
    ) as HTMLButtonElement | null;
    expect(fillingButton).not.toBeNull();
    const fillingTrigger = fillingButton?.parentElement?.querySelector(
      ".placement-entity-variant-trigger",
    ) as HTMLButtonElement | null;
    expect(fillingTrigger).not.toBeNull();

    act(() => {
      dispatchPointerEvent(fillingTrigger as HTMLButtonElement, "pointerdown", {
        pointerId: 8,
        pointerType: "touch",
        clientX: 40,
        clientY: 60,
        buttons: 1,
      });
      dispatchPointerEvent(fillingTrigger as HTMLButtonElement, "pointerup", {
        pointerId: 8,
        pointerType: "touch",
        clientX: 40,
        clientY: 60,
      });
    });
    expect(container.querySelector(".placement-variant-menu")).not.toBeNull();
    expect(placementTap).not.toHaveBeenCalled();

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    });
    expect(container.querySelector(".placement-variant-menu")).toBeNull();

    act(() => {
      dispatchPointerEvent(fillingButton as HTMLButtonElement, "pointerdown", {
        pointerId: 9,
        pointerType: "touch",
        clientX: 40,
        clientY: 60,
        buttons: 1,
      });
      dispatchPointerEvent(fillingButton as HTMLButtonElement, "pointerup", {
        pointerId: 9,
        pointerType: "touch",
        clientX: 40,
        clientY: 60,
      });
    });
    expect(placementTap).toHaveBeenCalledWith(expect.objectContaining({
      uiButtonId: "ui-left-dock-placement-mode-filling_pd_mc_1-touch-tap",
    }));
  });

  it("renders every variant as an independent button when device mode collapsing is disabled", async () => {
    const workspace = await createPlacementWorkspace();
    const appHost = createAppTestHost(workspace);

    runInAction(() => {
      appHost.internalState.settings.collapseDeviceModes = false;
    });

    act(() => {
      root.render(<LeftDock appHost={appHost} />);
    });

    const visiblePanel = queryVisibleLeftDockPanel(container);
    expect(visiblePanel?.querySelectorAll(".placement-entity-variant-cap")).toHaveLength(0);
    expect(visiblePanel?.querySelectorAll(".placement-entity-variant-indicator")).toHaveLength(14);
    expect(visiblePanel?.querySelectorAll(".placement-entity-variant-mode-icon")).toHaveLength(14);
    expect(
      visiblePanel?.querySelector('[data-ui-button-id="placement-filling_pd_mc_1"]'),
    ).not.toBeNull();
    expect(
      visiblePanel?.querySelector('[data-ui-button-id="placement-filling_pd_mc_1_liquid"]'),
    ).not.toBeNull();
    expect(visiblePanel?.querySelector(".placement-entity-variant-trigger")).toBeNull();
    expect(
      visiblePanel?.querySelector(
        '[data-ui-button-id="placement-storager_1"] + .placement-entity-variant-indicator',
      ),
    ).toBeNull();
  });

  it("shows the debug log button above toolbox only when debug mode is enabled", () => {
    const workspace = createWorkspace();
    const appHost = createAppTestHost(workspace);

    act(() => {
      root.render(<LeftToolbar appHost={appHost} />);
    });

    const utilityGroup = container.querySelectorAll(".toolbar-rail-group")[1] as HTMLElement | undefined;
    const utilityTitlesBefore = Array.from(
      utilityGroup?.querySelectorAll(".rail-button") ?? [],
    ).map((button) => button.getAttribute("title"));

    expect(utilityTitlesBefore).toEqual(["蓝图规划任务", "工具箱", "帮助", "问题反馈", "设置"]);

    act(() => {
      runInAction(() => {
        appHost.internalState.settings.debugMode = true;
      });
    });

    const utilityTitlesAfter = Array.from(
      utilityGroup?.querySelectorAll(".rail-button") ?? [],
    ).map((button) => button.getAttribute("title"));

    expect(utilityTitlesAfter).toEqual(["蓝图规划任务", "调试日志", "工具箱", "帮助", "问题反馈", "设置"]);
  });

  it("frames the selected placement group and shows number shortcuts only inside it", async () => {
    const workspace = await createPlacementWorkspace();
    const appHost = createAppTestHost(workspace);

    runInAction(() => {
      appHost.internalState.settings.gameShowHotkeys = false;
      appHost.mainCanvas.state.runtime.selectingPlacementGroup = "warehouse";
    });

    act(() => {
      root.render(
        <>
          <LeftToolbar appHost={appHost} />
          <LeftDock appHost={appHost} />
        </>,
      );
    });

    const visiblePanel = queryVisibleLeftDockPanel(container);
    const groups = Array.from(
      visiblePanel?.querySelectorAll(".placement-panel-group") ?? [],
    );
    const warehouseGroup = groups.find((group) => group.textContent?.includes("仓库存取"));
    const productionGroup = groups.find((group) => group.textContent?.includes("基础生产"));
    const warehouseDeviceButtons = warehouseGroup?.querySelectorAll(".placement-device-button") ?? [];

    expect(warehouseGroup).not.toBeUndefined();
    expect(productionGroup).not.toBeUndefined();
    expect(warehouseGroup?.classList.contains("is-placement-group-active")).toBe(true);
    expect(productionGroup?.classList.contains("is-placement-group-active")).toBe(false);
    expect(warehouseDeviceButtons.length).toBeGreaterThan(0);
    expect(warehouseGroup?.querySelectorAll(".placement-device-button .placement-button-hotkey")).toHaveLength(
      Math.min(warehouseDeviceButtons.length, 10),
    );
    expect(productionGroup?.querySelectorAll(".placement-device-button .placement-button-hotkey")).toHaveLength(0);
    expect(visiblePanel?.querySelectorAll(".placement-panel-group-shortcut")).toHaveLength(0);
  });

  it("always shows the batch select button", () => {
    const workspace = createWorkspace();
    const appHost = createAppTestHost(workspace);

    runInAction(() => {
      appHost.internalState.settings.gameShowHotkeys = true;
    });

    // AI-REMOVED 2026-09-10:
    // Reason: 操作模式总开关已废弃，不再保留关闭分支
    // Trigger: 用户要求彻底移除 hypergryphOperationMode。
    // Evidence: 总开关入口已隐藏；手势路由器无 when 时默认启用。
    // Replacement: 测试直接使用唯一操作行为
    // Risk: 历史 false 设置统一使用当前操作行为。
    // Human Review: Required
    //
    // Original code:
    // runInAction(() => {
    //   appHost.internalState.settings.hypergryphOperationMode = false;
    // });

    act(() => {
      root.render(
        <>
          <LeftToolbar appHost={appHost} />
          <LeftDock appHost={appHost} />
        </>,
      );
    });

    const visiblePanel = queryVisibleLeftDockPanel(container);

    expect(visiblePanel?.querySelector('[data-ui-button-id="placement-tool-select"]')).not.toBeNull();
    expect(visiblePanel?.querySelector('[data-ui-button-id="placement-tool-marquee"]')).not.toBeNull();
  });

  it("marks the active single-placement device button", async () => {
    const workspace = await createPlacementWorkspace();
    const appHost = createAppTestHost(workspace);

    runInAction(() => {
      appHost.mainCanvas.state.activeTool = "single-placement";
      appHost.mainCanvas.state.runtime.singlePlacementDeviceId = "storager_1";
    });

    act(() => {
      root.render(
        <>
          <LeftToolbar appHost={appHost} />
          <LeftDock appHost={appHost} />
        </>,
      );
    });

    const visiblePanel = queryVisibleLeftDockPanel(container);
    const activeDeviceButton = visiblePanel?.querySelector(
      '[data-ui-button-id="placement-storager_1"]',
    ) as HTMLButtonElement | null;
    const inactiveDeviceButton = visiblePanel?.querySelector(
      '[data-ui-button-id="placement-grinder_1"]',
    ) as HTMLButtonElement | null;

    expect(activeDeviceButton).not.toBeNull();
    expect(inactiveDeviceButton).not.toBeNull();
    expect(activeDeviceButton?.classList.contains("is-active")).toBe(true);
    expect(activeDeviceButton?.getAttribute("aria-pressed")).toBe("true");
    expect(inactiveDeviceButton?.classList.contains("is-active")).toBe(false);
    expect(inactiveDeviceButton?.hasAttribute("aria-pressed")).toBe(false);
    expect(visiblePanel?.querySelector('[data-ui-button-id="placement-tool-select"]')?.classList.contains("is-active")).toBe(false);
  });

  it("emits semantic ui-button events and toggles the active placement tool", () => {
    const workspace = createWorkspace();
    const appHost = createAppTestHost(workspace);
    const events: GestureEvent[] = [];
    appHost.gestureAdapter.subscribe((event) => events.push(event));

    act(() => {
      root.render(
        <>
          <LeftToolbar appHost={appHost} />
          <LeftDock appHost={appHost} />
        </>,
      );
    });

    const visiblePanel = queryVisibleLeftDockPanel(container);
    const selectButton = visiblePanel?.querySelector(
      '[data-ui-button-id="placement-tool-select"]',
    ) as HTMLButtonElement | null;
    const marqueeButton = visiblePanel?.querySelector(
      '[data-ui-button-id="placement-tool-marquee"]',
    ) as HTMLButtonElement | null;

    expect(selectButton).not.toBeNull();
    expect(marqueeButton).not.toBeNull();
    expect(selectButton?.classList.contains("is-active")).toBe(true);
    expect(marqueeButton?.classList.contains("is-active")).toBe(false);

    act(() => {
      if (!marqueeButton) {
        throw new Error("Expected the marquee button to be rendered.");
      }

      dispatchPointerEvent(marqueeButton, "pointerup", {
        pointerId: 1,
        pointerType: "mouse",
        clientX: 16,
        clientY: 16,
        button: 0,
        buttons: 0,
      });
    });

    expect(appHost.mainCanvas.state.activeTool).toBe("marquee");
    expect(selectButton?.classList.contains("is-active")).toBe(false);
    expect(marqueeButton?.classList.contains("is-active")).toBe(true);
    expect(events.at(-1)).toMatchObject({
      type: "ui-button-mouse-tap",
      uiButtonId: "placement-tool-marquee",
      button: 0,
    });

    act(() => {
      if (!marqueeButton) {
        throw new Error("Expected the marquee button to be rendered.");
      }

      dispatchPointerEvent(marqueeButton, "pointerup", {
        pointerId: 9,
        pointerType: "mouse",
        clientX: 16,
        clientY: 16,
        button: 0,
        buttons: 0,
      });
    });

    expect(appHost.mainCanvas.state.activeTool).toBe("marquee");
    expect(selectButton?.classList.contains("is-active")).toBe(false);
    expect(marqueeButton?.classList.contains("is-active")).toBe(true);

    act(() => {
      if (!selectButton) {
        throw new Error("Expected the select button to be rendered.");
      }

      dispatchPointerEvent(selectButton, "pointerup", {
        pointerId: 2,
        pointerType: "touch",
        clientX: 20,
        clientY: 20,
        buttons: 0,
      });
    });

    expect(appHost.mainCanvas.state.activeTool).toBe("select");
    expect(selectButton?.classList.contains("is-active")).toBe(true);
    expect(marqueeButton?.classList.contains("is-active")).toBe(false);
    expect(events.at(-1)).toMatchObject({
      type: "ui-button-touch-tap",
      uiButtonId: "placement-tool-select",
    });
  });

  it("switches runtime activePanel and left dock content without remounting panel containers", () => {
    const workspace = createWorkspace();
    const appHost = createAppTestHost(workspace);

    act(() => {
      root.render(
        <>
          <LeftToolbar appHost={appHost} />
          <LeftDock appHost={appHost} />
        </>,
      );
    });

    const placementPanelBeforeSwitch = container.querySelector(
      '.left-dock-panel[data-panel-id="placement"]',
    ) as HTMLDivElement | null;

    expect(placementPanelBeforeSwitch).not.toBeNull();
    expect(placementPanelBeforeSwitch?.hidden).toBe(false);

    const clickTab = (label: string) => {
      const button = container.querySelector(
        `button[title="${label}"]`,
      ) as HTMLButtonElement | null;

      expect(button).not.toBeNull();

      if (!button) {
        throw new Error(`Left toolbar tab ${label} was not rendered.`);
      }

      act(() => {
        button.click();
      });

      return button;
    };

    const historyButton = clickTab("操作历史");
    const historyPanel = queryVisibleLeftDockPanel(container);

    expect(appHost.internalState.runtime.activePanel).toBe("history");
    expect(historyButton.getAttribute("aria-pressed")).toBe("true");
    expect(placementPanelBeforeSwitch?.hidden).toBe(true);
    expect(historyPanel?.getAttribute("data-panel-id")).toBe("history");
    // AI-REMOVED 2026-05-10:
    // Reason: 历史面板已不再提供“清空历史”按钮，旧断言与当前实现不符。
    // Trigger: 针对左侧 dock 的窄测试暴露出陈旧断言。
    // Evidence: HistoryPanel 当前只渲染撤销与重做两个操作按钮。
    // Replacement: 当前的撤销/重做文案断言。
    // Risk: Low
    // Human Review: Required
    //
    // Original code:
    // expect(historyPanel?.textContent).toContain("清空历史");
    expect(historyPanel?.textContent).toContain("撤销");
    expect(historyPanel?.textContent).toContain("重做");
    expect(historyPanel?.textContent).toContain("历史记录");
    expect(historyPanel?.textContent).toContain("暂无历史记录");

    const blueprintButton = clickTab("蓝图模式");
    const blueprintPanel = queryVisibleLeftDockPanel(container);

    expect(appHost.internalState.runtime.activePanel).toBe("blueprint");
    expect(blueprintButton.getAttribute("aria-pressed")).toBe("true");
    expect(blueprintPanel?.getAttribute("data-panel-id")).toBe("blueprint");
    expect(blueprintPanel?.querySelector('[data-ui-button-id="blueprint-action-import-file"]')).not.toBeNull();
    expect(blueprintPanel?.querySelector('[data-ui-button-id="blueprint-tab-user"]')).not.toBeNull();
    expect(blueprintPanel?.querySelector('[data-ui-button-id="blueprint-tab-user"]')?.classList.contains("dialog-shell-tab")).toBe(true);
    expect(blueprintPanel?.querySelector('[data-ui-button-id="blueprint-folder-create-toggle"]')).not.toBeNull();
    expect(blueprintPanel?.querySelector('[data-ui-button-id="blueprint-folder-create-toggle"]')?.textContent?.trim()).toBe("新建");

    // AI-REMOVED 2026-05-10:
    // Reason: 左侧删除模式和删除面板已废弃，测试不再验证其可见性和切换行为。
    // Trigger: 产品要求移除左侧“删除模式”和整个删除面板。
    // Evidence: LeftToolbar 与 LeftDock 的 delete 注册已移除，ActivePanel 也不再接受 delete。
    // Replacement: 当前的不存在断言。
    // Risk: Low
    // Human Review: Required
    //
    // Original code:
    // const deleteButton = clickTab("删除模式");
    // const deletePanel = queryVisibleLeftDockPanel(container);
    //
    // expect(appHost.internalState.runtime.activePanel).toBe("delete");
    // expect(deleteButton.getAttribute("aria-pressed")).toBe("true");
    // expect(deletePanel?.getAttribute("data-panel-id")).toBe("delete");
    // expect(deletePanel?.textContent).toContain("单点删除");
    // expect(deletePanel?.textContent).toContain("恢复最近");
    const deleteButton = container.querySelector('button[title="删除模式"]');
    const deletePanel = container.querySelector('.left-dock-panel[data-panel-id="delete"]');

    expect(deleteButton).toBeNull();
    expect(deletePanel).toBeNull();
    expect(appHost.internalState.runtime.activePanel).toBe("blueprint");

    const baseButton = clickTab("基地");
    const basePanel = queryVisibleLeftDockPanel(container);

    expect(appHost.internalState.runtime.activePanel).toBe("base");
    expect(baseButton.getAttribute("aria-pressed")).toBe("true");
    expect(basePanel?.getAttribute("data-panel-id")).toBe("base");
    expect(basePanel?.querySelector('[data-ui-button-id="base-current-select"]')).not.toBeNull();
    expect(basePanel?.querySelector(".inspector-option-grid")).toBeNull();
    expect(basePanel?.textContent).toContain("协议核心区");
    expect(basePanel?.textContent).toContain("无限电力");

    // 仿真面板仅在调试模式下可见，先开启 debugMode
    act(() => {
      runInAction(() => {
        appHost.internalState.settings.debugMode = true;
      });
    });

    const simulationButton = clickTab("仿真");
    const simulationPanel = queryVisibleLeftDockPanel(container);
    const simulationTextarea = simulationPanel?.querySelector(
      "[data-simulation-runtime-json]",
    ) as HTMLTextAreaElement | null;

    expect(appHost.internalState.runtime.activePanel).toBe("simulation");
    expect(simulationButton.getAttribute("aria-pressed")).toBe("true");
    expect(simulationPanel?.getAttribute("data-panel-id")).toBe("simulation");
    expect(simulationTextarea).not.toBeNull();
    expect(simulationTextarea?.value).toBe("null");

    act(() => {
      clickTab("放置模式");
    });

    const placementPanelAfterSwitch = container.querySelector(
      '.left-dock-panel[data-panel-id="placement"]',
    ) as HTMLDivElement | null;

    expect(placementPanelAfterSwitch).toBe(placementPanelBeforeSwitch);
    expect(placementPanelAfterSwitch?.hidden).toBe(false);
  });

  it("从当前地区的二级页打开选基地，仅返回后浏览其他地区", async () => {
    vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const appHost = createAppTestHost(workspace);

    await flushAsyncEffects();

    editorHost.internalDocument.setSnapshot(createValleyBaseWithOneDevice());

    act(() => {
      root.render(<WorkbenchApp appHost={appHost} />);
    });

    const baseToolbarButton = container.querySelector(
      'button[title="基地"]',
    ) as HTMLButtonElement | null;

    expect(baseToolbarButton).not.toBeNull();

    act(() => {
      baseToolbarButton?.click();
    });

    const basePanel = queryVisibleLeftDockPanel(container);
    const currentBaseButton = basePanel?.querySelector(
      '[data-ui-button-id="base-current-select"]',
    ) as HTMLButtonElement | null;

    expect(currentBaseButton).not.toBeNull();
    expect(currentBaseButton?.textContent).toContain("协议核心区");
    expect(currentBaseButton?.querySelector('[data-workbench-icon="edit"]')).not.toBeNull();

    await act(async () => {
      currentBaseButton?.click();
      await flushAsyncEffects();
    });

    const dialog = container.querySelector(".base-select-dialog") as HTMLElement | null;

    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain("四号谷地");
    expect(dialog?.textContent).toContain("1 台设备");
    expect(dialog?.querySelector('[data-base-id="valley4_protocol_core"]')?.getAttribute("aria-pressed")).toBe("true");
    expect(dialog?.querySelector('[data-base-id="valley4_draft_box"]')).not.toBeNull();
    expect(dialog?.querySelector('[data-base-id="wuling_protocol_core"]')).toBeNull();

    const findButton = (label: string) => Array.from(dialog?.querySelectorAll("button") ?? [])
      .find((button) => button.textContent?.trim().startsWith(label));
    const expectBaseGroups = (tag: string, draftId: string) => {
      const entries = [...dialog!.querySelectorAll("button[data-base-id], hr")];
      const formalIds = workspace.registry.baseDefinitions
        .filter((base) => base.tag === tag && base.isDraft !== true)
        .map((base) => base.id);
      expect(entries.filter((entry) => entry.matches("hr"))).toHaveLength(1);
      expect(entries.at(-2)?.matches("hr")).toBe(true);
      expect(entries.at(-1)?.getAttribute("data-base-id")).toBe(draftId);
      expect(entries.slice(0, -2).map((entry) => entry.getAttribute("data-base-id"))).toEqual(formalIds);
      expect(findButton("确定")).toBeUndefined();
    };

    expectBaseGroups("四号谷地", "valley4_draft_box");
    act(() => findButton("返回地区")!.click());
    expect(dialog?.textContent).toContain("武陵");
    expect(dialog?.textContent).toContain("流水线模式");
    expect(dialog?.textContent).not.toContain("白垩洲");
    act(() => findButton("武陵")!.click());
    expect(dialog?.querySelector('[data-base-id="wuling_protocol_core"]')).not.toBeNull();
    expect(dialog?.querySelector('[data-base-id="draft_box"]')).not.toBeNull();
    expectBaseGroups("武陵", "draft_box");
    expect(editorHost.document.getSnapshot().baseId).toBe("valley4_protocol_core");
    act(() => findButton("取消")!.click());
    expect(appHost.internalState.workbench.dialogState["base-select"].visible).toBe(false);
    expect(editorHost.document.getSnapshot().baseId).toBe("valley4_protocol_core");
  });

  it.each(["wuling_tianwangping_aid", "draft_box"])("点击 %s 即切换并拦截工作台输入，装配失败后可重试", async (targetId) => {
    const workspace = createWorkspace();
    let failAssembly = true;
    const beforeBaseActivation = vi.fn(() => {
      if (failAssembly) throw new Error("Scene unavailable");
    });
    const editor = createEditorTestHost(workspace, { beforeBaseActivation });
    placementEditors.add(editor);
    const appHost = createAppTestHost(workspace);
    await editor.internalDocuments.ready();
    const source = editor.document.getSnapshot();
    act(() => {
      appHost.internalActions.setActivePanel("base");
      appHost.internalActions.openDialog("base-select");
      root.render(<WorkbenchApp appHost={appHost} />);
    });
    const selectTarget = () => container.querySelector<HTMLButtonElement>(`[data-base-id="${targetId}"]`)!.click();
    const settings = container.querySelector<HTMLButtonElement>('button[title="设置"]')!;
    act(selectTarget);
    const key = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => {
      settings.click();
      window.dispatchEvent(key);
      selectTarget();
    });
    expect(key.defaultPrevented).toBe(true);
    expect(appHost.internalState.workbench.dialogState.settings.visible).toBe(false);
    await act(async () => {
      await flushAsyncEffects();
    });
    await vi.waitFor(() => expect(container.querySelector('.base-select-dialog [role="alert"]')).not.toBeNull());
    expect(editor.document.getSnapshot().documentKey).toBe(source.documentKey);
    expect(beforeBaseActivation).toHaveBeenCalledTimes(1);
    failAssembly = false;
    await act(async () => {
      selectTarget();
      await vi.waitFor(() => expect(editor.document.getSnapshot().baseId).toBe(targetId));
    });
    expect(beforeBaseActivation).toHaveBeenCalledTimes(2);
    expect(appHost.internalState.workbench.dialogState.settings.visible).toBe(false);
    expect(appHost.internalState.workbench.dialogState["base-select"].visible).toBe(false);
    act(() => settings.click());
    expect(appHost.internalState.workbench.dialogState.settings.visible).toBe(true);
  });

  it("PC 同地区基地菜单按组显示，并立即切换草稿箱与正式基地", async () => {
    const workspace = createWorkspace();
    const editor = createEditorTestHost(workspace);
    placementEditors.add(editor);
    const appHost = createAppTestHost(workspace);
    await editor.internalDocuments.ready();
    act(() => root.render(<WorkbenchApp appHost={appHost} />));

    const trigger = () => container.querySelector<HTMLButtonElement>('[data-ui-button-id="canvas-base-switch"]')!;
    const menu = () => container.querySelector<HTMLElement>('[role="menu"]');
    const item = (baseId: string) => menu()?.querySelector<HTMLButtonElement>(`[role="menuitemradio"][data-base-id="${baseId}"]`);
    const openMenu = () => act(() => trigger().click());
    const switchTo = async (baseId: string) => {
      await act(async () => {
        item(baseId)!.click();
        await vi.waitFor(() => expect(editor.document.getSnapshot().baseId).toBe(baseId));
      });
      expect(menu()).toBeNull();
    };

    expect(trigger().textContent?.trim()).toBe("武陵协议核心区");
    expect(menu()).toBeNull();
    act(() => {
      trigger().focus();
      trigger().dispatchEvent(new KeyboardEvent("keydown", { key: "w", code: "KeyW", bubbles: true, cancelable: true }));
    });
    expect(appHost.gestureAdapter.getKeyboardSnapshot().pressedKeys.has("KeyW")).toBe(true);
    act(() => {
      trigger().dispatchEvent(new KeyboardEvent("keydown", {
        key: "ArrowDown", code: "ArrowDown", bubbles: true, cancelable: true,
      }));
    });
    expect(appHost.gestureAdapter.getKeyboardSnapshot().pressedKeys.has("KeyW")).toBe(false);
    const currentItem = item("wuling_protocol_core")!;
    expect(document.activeElement).toBe(currentItem);
    act(() => {
      currentItem.dispatchEvent(new KeyboardEvent("keyup", { key: "w", code: "KeyW", bubbles: true, cancelable: true }));
    });
    const formalIds = workspace.registry.baseDefinitions
      .filter((base) => base.tag === "武陵" && base.isDraft !== true)
      .map((base) => base.id);
    const entries = [...menu()!.querySelectorAll('[role="menuitemradio"], hr')];
    expect(entries.map((entry) => entry.matches("hr") ? "separator" : entry.getAttribute("data-base-id")))
      .toEqual([...formalIds, "separator", "draft_box"]);
    expect(item("wuling_protocol_core")?.getAttribute("aria-checked")).toBe("true");
    expect(item("draft_box")?.getAttribute("aria-checked")).toBe("false");

    await switchTo("draft_box");
    expect(document.activeElement).toBe(trigger());
    expect(trigger().textContent?.trim()).toBe("草稿箱");
    openMenu();
    expect(item("draft_box")?.getAttribute("aria-checked")).toBe("true");
    expect(item("wuling_protocol_core")?.getAttribute("aria-checked")).toBe("false");

    await switchTo("wuling_tianwangping_aid");
    expect(trigger().textContent?.trim()).toBe("天王坪援建点");
    openMenu();
    expect(item("wuling_tianwangping_aid")?.getAttribute("aria-checked")).toBe("true");
    expect(item("draft_box")?.getAttribute("aria-checked")).toBe("false");
  });

  it("同地区基地菜单切换时锁定工作台，失败后保留当前基地并可重试", async () => {
    const workspace = createWorkspace();
    const beforeBaseActivation = vi.fn<(baseId: string) => void>().mockImplementationOnce(() => {
      throw new Error("Scene unavailable");
    });
    const editor = createEditorTestHost(workspace, { beforeBaseActivation });
    placementEditors.add(editor);
    const appHost = createAppTestHost(workspace);
    await editor.internalDocuments.ready();
    const source = editor.document.getSnapshot();
    const targetId = "wuling_tianwangping_aid";
    act(() => root.render(<WorkbenchApp appHost={appHost} />));

    const trigger = container.querySelector<HTMLButtonElement>('[data-ui-button-id="canvas-base-switch"]')!;
    const menu = () => container.querySelector<HTMLElement>('[role="menu"]');
    const item = (baseId: string) => menu()?.querySelector<HTMLButtonElement>(`[role="menuitemradio"][data-base-id="${baseId}"]`);
    const settings = container.querySelector<HTMLButtonElement>('button[title="设置"]')!;
    act(() => trigger.click());
    const draft = item("draft_box")!;
    act(() => item(targetId)!.click());

    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => {
      settings.click();
      window.dispatchEvent(escape);
      draft.click();
    });
    expect(escape.defaultPrevented).toBe(true);
    expect(appHost.internalState.workbench.dialogState.settings.visible).toBe(false);
    await act(flushAsyncEffects);
    await vi.waitFor(() => expect(container.querySelector('[role="alert"]')?.textContent).toContain("读取基地失败。"));
    expect(beforeBaseActivation.mock.calls).toEqual([[targetId]]);
    expect(editor.document.getSnapshot().documentKey).toBe(source.documentKey);
    expect(trigger.textContent?.trim()).toBe("武陵协议核心区");
    expect(item(source.baseId)?.getAttribute("aria-checked")).toBe("true");
    expect(item(targetId)?.getAttribute("aria-checked")).toBe("false");

    await act(async () => {
      item(targetId)!.click();
      await vi.waitFor(() => expect(editor.document.getSnapshot().baseId).toBe(targetId));
    });
    expect(beforeBaseActivation.mock.calls).toEqual([[targetId], [targetId]]);
    expect(menu()).toBeNull();
    act(() => settings.click());
    expect(appHost.internalState.workbench.dialogState.settings.visible).toBe(true);
  });

  it("白垩洲正式基地与草稿箱使用同一个 PC 同地区基地菜单", async () => {
    localStorage.setItem(EXPERIMENT_SETTINGS_KEY, JSON.stringify({
      selectedGroupId: "experimental",
      values: { "other-experimental-features": true, "experimental-regional-mode": true },
    }));
    const workspace = createWorkspace();
    const editor = createEditorTestHost(workspace, {
      initialDocument: createWorldDocument({ baseId: REGIONAL_BASE_ID }),
    });
    placementEditors.add(editor);
    const appHost = createAppTestHost(workspace);
    await editor.internalDocuments.ready();
    act(() => root.render(<WorkbenchApp appHost={appHost} />));

    const trigger = () => container.querySelector<HTMLButtonElement>('[data-ui-button-id="canvas-base-switch"]');
    const menu = () => container.querySelector('[role="menu"]');
    expect(trigger()).not.toBeNull();
    act(() => trigger()?.click());
    expect([...menu()!.querySelectorAll('[role="menuitemradio"], hr')]
      .map((entry) => entry.matches("hr") ? "separator" : entry.getAttribute("data-base-id")))
      .toEqual([REGIONAL_BASE_ID, "separator", REGIONAL_DRAFT_ID]);
    expect(menu()?.querySelector('[aria-checked="true"]')?.getAttribute("data-base-id")).toBe(REGIONAL_BASE_ID);

    const draft = menu()?.querySelector<HTMLButtonElement>(`[data-base-id="${REGIONAL_DRAFT_ID}"]`);
    expect(draft).toBeDefined();
    await act(async () => {
      draft?.click();
      await vi.waitFor(() => expect(editor.document.getSnapshot().baseId).toBe(REGIONAL_DRAFT_ID));
    });
    expect(menu()).toBeNull();
    act(() => trigger()?.click());
    expect(menu()?.querySelector('[aria-checked="true"]')?.getAttribute("data-base-id")).toBe(REGIONAL_DRAFT_ID);
  });

  it("waits for fresh cloud base summaries on each opening and recovers after a failed read", async () => {
    const workspace = createWorkspace();
    const editor = createEditorTestHost(workspace);
    placementEditors.add(editor);
    const appHost = createAppTestHost(workspace);
    await editor.internalDocuments.ready();
    await flushAsyncEffects();
    editor.internalDocument.setSnapshot(createValleyBaseWithOneDevice());

    vi.stubGlobal("location", new URL("https://endfield.hsyhhssyy.net/"));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({
      code: 200, data: { uid: "fixture", nickname: "测试账号", avatar: null },
    }))));
    localStorage.setItem(EXPERIMENT_SETTINGS_KEY, JSON.stringify({ values: { "other-experimental-features": true } }));
    localStorage.setItem(ORANGE_CLOUD_MODE_KEY, "true");
    localStorage.setItem("v3-yituliu-session", JSON.stringify({
      id: "fixture-session", uid: "fixture", name: "测试账号", avatar: null, accessToken: "fixture",
      refreshToken: null, expiresAt: Date.now() + 600_000,
    }));

    const reads: Array<{ resolve: (view: OrangeCloudView) => void; reject: (error: Error) => void }> = [];
    const read = vi.fn((_selection?: unknown) => new Promise<OrangeCloudView>((resolve, reject) => reads.push({ resolve, reject })));
    const refresh = vi.fn(async () => {});
    const unbind = bindOrangeCloudData({
      read, write: vi.fn(), replaceConflict: vi.fn(), retry: vi.fn(), queueCanvas: vi.fn(), discard: vi.fn(),
      pending: vi.fn(async () => []), status: vi.fn(), saveLocally: vi.fn(),
    });
    const unregister = registerOrangeBusinessAccess({ refresh, refreshSelected: async () => remote(0), save: () => Promise.resolve() });
    const remote = (count: number): OrangeCloudView => {
      const first: OrangeCloudAsset = {collection: "world-documents", assetId: "valley4_protocol_core", revision: 1,
        contentHash: "fixture-a", deletedAt: null, value: undefined,
        baseSummary: {documentKey: "cloud-a", entityCount: count, updatedAt: "2026-12-01T00:00:00Z"}};
      const second: OrangeCloudAsset = {...first, assetId: "wuling_protocol_core", contentHash: "fixture-b",
        baseSummary: {documentKey: "cloud-b", entityCount: 13, updatedAt: "2026-12-01T00:00:00Z"}};
      return {accountKey: "fixture", sessionId: "fixture-session", recordId: 1,
        assets: Object.fromEntries([first, second].map(asset => [orangeCloudAssetKey(asset.collection, asset.assetId), asset]))};
    };
    try {
      await act(async () => {
        root.render(<WorkbenchApp appHost={appHost} />);
        await flushAsyncEffects();
      });
      act(() => container.querySelector<HTMLButtonElement>('button[title="基地"]')!.click());
      const open = () => act(async () => {
        container.querySelector<HTMLButtonElement>('[data-ui-button-id="base-current-select"]')!.click();
        await flushAsyncEffects();
      });
      const close = () => act(() => appHost.internalActions.closeDialog("base-select"));
      const dialog = () => container.querySelector(".base-select-dialog");
      const summary = () => dialog()?.querySelector('[data-base-id="valley4_protocol_core"]')?.textContent ?? "";

      await open();
      expect(reads).toHaveLength(1);
      expect(dialog()?.textContent).toContain("正在读取");
      expect(summary()).not.toMatch(/0 台设备|未编辑/);
      await act(async () => reads[0]!.resolve(remote(7)));
      expect(summary()).toContain("7 台设备");

      close();
      await open();
      expect(reads).toHaveLength(2);
      expect(dialog()?.textContent).toContain("正在读取");
      expect(summary()).not.toMatch(/7 台设备|0 台设备|未编辑/);
      await act(async () => reads[1]!.reject(new Error("酸橙云暂时不可达")));
      expect(dialog()?.querySelector('[role="alert"]')?.textContent).toContain("酸橙云暂时不可达");
      expect(summary()).not.toMatch(/7 台设备|0 台设备|未编辑/);

      close();
      await open();
      expect(reads).toHaveLength(3);
      await act(async () => reads[2]!.resolve(remote(9)));
      expect(dialog()?.querySelector('[role="alert"]')).toBeNull();
      expect(summary()).toContain("9 台设备");
      const findButton = (label: string) => Array.from(dialog()?.querySelectorAll("button") ?? [])
        .find((button) => button.textContent?.trim().startsWith(label));
      act(() => findButton("返回地区")!.click());
      act(() => findButton("武陵")!.click());
      const wulingCore = dialog()?.querySelector<HTMLButtonElement>('[data-base-id="wuling_protocol_core"]');
      expect(wulingCore?.textContent).toContain("13 台设备");
      expect(read.mock.calls).toHaveLength(3);
      expect(read.mock.calls.every(args => args[0] === undefined)).toBe(true);
      expect(refresh).not.toHaveBeenCalled();
      await act(async () => {
        wulingCore!.click();
        await vi.waitFor(() => {
          expect(editor.document.getSnapshot().baseId).toBe("wuling_protocol_core");
          expect(appHost.internalState.workbench.dialogState["base-select"].visible).toBe(false);
        });
      });
      expect(refresh).toHaveBeenCalledExactlyOnceWith(["world-documents"], "wuling_protocol_core");
    } finally {
      unregister();
      unbind();
    }
  });

  it("displays the 酸橙云 profile avatar and nickname in the account controls", async () => {
    const nickname = "云端昵称";
    const avatar = "https://example.com/avatar.png";
    vi.stubGlobal("location", new URL("https://endfield.hsyhhssyy.net/"));
    vi.stubGlobal("fetch", vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith("/oauth2/userinfo")) {
        return Response.json({
          code: 200, msg: "操作成功", data: { uid: 10001, userName: "orange-user", nickname, avatar },
        });
      }
      if (String(input).endsWith("/oauth2/config/quota")) {
        return Response.json({ code: 200, data: { usedBytes: 0, limitBytes: 1000, remainingBytes: 1000 } });
      }
      return new Response(null, { status: 404 });
    }));
    localStorage.setItem(EXPERIMENT_SETTINGS_KEY, JSON.stringify({ values: { "other-experimental-features": true } }));
    localStorage.setItem(ORANGE_CLOUD_MODE_KEY, "true");
    localStorage.setItem("v3-yituliu-session", JSON.stringify({
      id: "fixture-session", uid: "10001", name: "10001", avatar: null, accessToken: "fixture",
      refreshToken: null, expiresAt: Date.now() + 600_000,
    }));

    const appHost = createAppTestHost(createWorkspace());
    await act(async () => {
      root.render(<LeftToolbar appHost={appHost} />);
    });

    const accountButton = container.querySelector<HTMLButtonElement>("[data-orange-cloud-account]");
    const accountAvatar = accountButton?.querySelector("img");
    expect(accountAvatar?.getAttribute("src")).toBe(avatar);
    expect(accountButton?.getAttribute("aria-label")).toBe(nickname);

    await act(async () => {
      accountButton!.click();
    });
    const accountCard = document.body.querySelector('[data-orange-cloud-bubble][role="dialog"]');
    expect(accountCard?.textContent).toContain(nickname);

    act(() => {
      accountAvatar!.dispatchEvent(new Event("error"));
    });
    expect(accountButton?.querySelector("img")).toBeNull();
    expect(accountButton?.querySelector("svg")).not.toBeNull();
    expect(accountCard?.textContent).toContain(nickname);
  });

  it("reopens the left dock and switches to the clicked panel when the dock is closed", () => {
    const workspace = createWorkspace();
    const appHost = createAppTestHost(workspace);

    act(() => {
      root.render(<LeftToolbar appHost={appHost} />);
    });

    act(() => {
      appHost.internalActions.toggleLeftDock();
    });

    expect(appHost.state.workbench.leftDockOpen).toBe(false);
    expect(appHost.internalState.runtime.activePanel).toBeNull();

    const historyButton = container.querySelector(
      'button[title="操作历史"]',
    ) as HTMLButtonElement | null;

    expect(historyButton).not.toBeNull();
    expect(historyButton?.classList.contains("is-active")).toBe(false);
    expect(historyButton?.getAttribute("aria-pressed")).toBe("false");

    act(() => {
      historyButton?.click();
    });

    expect(appHost.state.workbench.leftDockOpen).toBe(true);
    expect(appHost.internalState.runtime.activePanel).toBe("history");
    expect(historyButton?.classList.contains("is-active")).toBe(true);
    expect(historyButton?.getAttribute("aria-pressed")).toBe("true");

    act(() => {
      root.render(
        <>
          <LeftToolbar appHost={appHost} />
          <LeftDock appHost={appHost} />
        </>,
      );
    });

    const historyPanel = queryVisibleLeftDockPanel(container);

    expect(historyPanel?.getAttribute("data-panel-id")).toBe("history");
    // AI-REMOVED 2026-05-10:
    // Reason: 历史面板已不再提供“清空历史”按钮，旧断言与当前实现不符。
    // Trigger: 针对左侧 dock 的窄测试暴露出陈旧断言。
    // Evidence: HistoryPanel 当前只渲染撤销与重做两个操作按钮。
    // Replacement: 当前的撤销/重做文案断言。
    // Risk: Low
    // Human Review: Required
    //
    // Original code:
    // expect(historyPanel?.textContent).toContain("清空历史");
    expect(historyPanel?.textContent).toContain("撤销");
    expect(historyPanel?.textContent).toContain("重做");
  });

  it("collapses the left dock when clicking the currently visible panel button", () => {
    const workspace = createWorkspace();
    const appHost = createAppTestHost(workspace);

    act(() => {
      root.render(<WorkbenchApp appHost={appHost} />);
    });

    const placementButton = container.querySelector(
      'button[title="放置模式"]',
    ) as HTMLButtonElement | null;

    expect(placementButton).not.toBeNull();
    expect(appHost.state.workbench.leftDockOpen).toBe(true);
    const dockBeforeCollapse = container.querySelector(".dock-left") as HTMLElement | null;
    const dockShell = container.querySelector(".dock-shell-left") as HTMLElement | null;

    expect(dockBeforeCollapse).not.toBeNull();
    expect(dockShell?.hidden).toBe(false);
    if (dockBeforeCollapse !== null) {
      dockBeforeCollapse.scrollTop = 320;
    }

    act(() => {
      placementButton?.click();
    });

    expect(appHost.state.workbench.leftDockOpen).toBe(false);
    expect(dockShell?.hidden).toBe(true);
    expect(container.querySelector(".dock-left")).toBe(dockBeforeCollapse);
    expect(dockBeforeCollapse?.scrollTop).toBe(320);

    act(() => {
      placementButton?.click();
    });

    expect(appHost.state.workbench.leftDockOpen).toBe(true);
    expect(dockShell?.hidden).toBe(false);
    expect(container.querySelector(".dock-left")).toBe(dockBeforeCollapse);
    expect(dockBeforeCollapse?.scrollTop).toBe(320);
    expect(queryVisibleLeftDockPanel(container)?.getAttribute("data-panel-id")).toBe("placement");
  });

  it("preserves placement panel scroll position while tablet placement suppresses the left dock", async () => {
    coarsePointer = true;
    hoverNone = true;
    setViewport({
      width: 711,
      height: 665,
      userAgent:
        "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1",
      maxTouchPoints: 5,
    });

    const workspace = await createPlacementWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    const appHost = createAppTestHost(workspace);

    act(() => {
      root.render(<WorkbenchApp appHost={appHost} />);
    });

    // 2026-11-12：jsdom 没有布局，显式装配 View 测量后验证侧栏状态。
    appHost.mainCanvas.view.actions.setViewportClientRect({ left: 0, top: 0, width: 711, height: 500 });
    const dockBeforeSuppression = container.querySelector(".dock-left") as HTMLElement | null;
    const dockShell = container.querySelector(".dock-shell-left") as HTMLElement | null;

    expect(appHost.state.screenProfile.deviceClass).toBe("tablet");
    expect(container.querySelector('[data-ui-button-id="canvas-base-switch"]')).toBeNull();
    expect(dockBeforeSuppression).not.toBeNull();
    if (dockBeforeSuppression !== null) {
      dockBeforeSuppression.scrollTop = 480;
    }

    const waterPumpButton = container.querySelector(
      '[data-ui-button-id="placement-water_pump_1"]',
    ) as HTMLButtonElement | null;

    expect(waterPumpButton).not.toBeNull();

    act(() => {
      if (waterPumpButton === null) {
        throw new Error("Expected the water pump placement button to be rendered.");
      }

      dispatchPointerEvent(waterPumpButton, "pointerdown", {
        pointerId: 1,
        pointerType: "touch",
        clientX: 100,
        clientY: 100,
        buttons: 1,
      });
      dispatchPointerEvent(waterPumpButton, "pointerup", {
        pointerId: 1,
        pointerType: "touch",
        clientX: 100,
        clientY: 100,
        buttons: 0,
      });
    });

    expect(appHost.mainCanvas.state.activeTool).toBe("single-placement");
    expect(appHost.internalState.workbench.leftDockSuppressed).toBe(true);
    expect(dockShell?.hidden).toBe(true);
    expect(container.querySelector(".dock-left")).toBe(dockBeforeSuppression);
    expect(dockBeforeSuppression?.scrollTop).toBe(480);

    act(() => {
      appHost.internalActions.setActiveTool("select");
    });

    expect(appHost.internalState.workbench.leftDockSuppressed).toBe(false);
    expect(dockShell?.hidden).toBe(false);
    expect(container.querySelector(".dock-left")).toBe(dockBeforeSuppression);
    expect(dockBeforeSuppression?.scrollTop).toBe(480);
  });

  it("hides placement shortcut hints in mobile mode", async () => {
    coarsePointer = true;
    hoverNone = true;
    setViewport({
      width: 390,
      height: 844,
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
      maxTouchPoints: 5,
    });

    const workspace = await createPlacementWorkspace();
    const appHost = createAppTestHost(workspace);

    act(() => {
      root.render(
        <>
          <LeftToolbar appHost={appHost} />
          <LeftDock appHost={appHost} />
        </>,
      );
    });

    const visiblePanel = queryVisibleLeftDockPanel(container);
    const operationGroup = visiblePanel?.querySelector(".placement-panel-group-operation") as HTMLElement | null;
    const operationButtonList = operationGroup?.querySelector(".placement-operation-button-list") as HTMLElement | null;

    expect(visiblePanel?.getAttribute("data-panel-id")).toBe("placement");
    expect(operationGroup).not.toBeNull();
    expect(operationGroup?.querySelector(".placement-panel-group-header")).toBeNull();
    expect(operationButtonList?.classList.contains("is-mobile-icon-grid")).toBe(true);
    expect(operationGroup?.querySelectorAll(".placement-action-button")).toHaveLength(4);
    expect(operationGroup?.querySelectorAll(".placement-button-label")).toHaveLength(0);
    expect(operationGroup?.querySelectorAll(".placement-button-hotkey")).toHaveLength(0);
    expect(operationGroup?.querySelectorAll(".placement-action-button .button-icon-image")).toHaveLength(4);
    expect(operationGroup?.querySelector('[data-ui-button-id="placement-tool-select"]')?.getAttribute("aria-label")).toBe("选择");
    expect(visiblePanel?.querySelector(".placement-button-list")?.classList.contains("is-single-column")).toBe(true);
    expect(visiblePanel?.querySelectorAll(".placement-button-hotkey")).toHaveLength(0);
    expect(visiblePanel?.querySelectorAll(".placement-panel-group-shortcut")).toHaveLength(0);
  });

  it("uses the same touch placement layout on tablets", async () => {
    coarsePointer = true;
    hoverNone = true;
    setViewport({
      width: 1024,
      height: 768,
      userAgent:
        "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1",
      maxTouchPoints: 5,
    });

    const workspace = await createPlacementWorkspace();
    const appHost = createAppTestHost(workspace);

    act(() => {
      root.render(
        <>
          <LeftToolbar appHost={appHost} />
          <LeftDock appHost={appHost} />
        </>,
      );
    });

    const visiblePanel = queryVisibleLeftDockPanel(container);
    const operationGroup = visiblePanel?.querySelector(".placement-panel-group-operation") as HTMLElement | null;
    const operationButtonList = operationGroup?.querySelector(".placement-operation-button-list") as HTMLElement | null;

    expect(appHost.state.screenProfile.deviceClass).toBe("tablet");
    expect(appHost.state.screenProfile.hasTouch).toBe(true);
    expect(visiblePanel?.querySelector(".section-header")).toBeNull();
    expect(operationGroup?.querySelector(".placement-panel-group-header")).toBeNull();
    expect(operationButtonList?.classList.contains("is-mobile-icon-grid")).toBe(true);
    expect(operationGroup?.querySelectorAll(".placement-action-button")).toHaveLength(4);
    expect(visiblePanel?.querySelector(".placement-button-list")?.classList.contains("is-single-column")).toBe(true);
    expect(visiblePanel?.querySelectorAll(".placement-button-hotkey")).toHaveLength(0);
    expect(visiblePanel?.querySelectorAll(".placement-panel-group-shortcut")).toHaveLength(0);
  });

  it("shows only compact import actions in narrow touch layout", async () => {
    coarsePointer = true;
    hoverNone = true;
    setViewport({
      width: 390,
      height: 844,
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
      maxTouchPoints: 5,
    });
    vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());

    const workspace = await createPlacementWorkspace();
    const appHost = createAppTestHost(workspace);

    runInAction(() => {
      appHost.internalState.runtime.activePanel = "blueprint";
    });

    await act(async () => {
      root.render(<LeftDock appHost={appHost} />);
      await flushAsyncEffects();
    });

    const visiblePanel = queryVisibleLeftDockPanel(container);
    const operationGroup = visiblePanel?.querySelector(".placement-panel-group-operation") as HTMLElement | null;
    const operationButtonList = operationGroup?.querySelector(".placement-operation-button-list") as HTMLElement | null;
    const tabShell = visiblePanel?.querySelector(".blueprint-tab-shell") as HTMLDivElement | null;

    expect(visiblePanel?.getAttribute("data-panel-id")).toBe("blueprint");
    expect(operationGroup?.querySelector(".placement-panel-group-header")).toBeNull();
    expect(operationButtonList).not.toBeNull();
    expect(operationButtonList?.classList.contains("is-compact-import-actions")).toBe(true);
    expect(tabShell?.classList.contains("is-touch-compact")).toBe(true);
    expect(operationGroup?.querySelectorAll(".blueprint-action-button")).toHaveLength(2);
    expect(operationGroup?.querySelectorAll(".placement-button-label")).toHaveLength(2);
    expect(operationGroup?.querySelector('[data-ui-button-id="blueprint-action-import-file"]')).not.toBeNull();
    expect(operationGroup?.querySelector('[data-ui-button-id="blueprint-action-import-clipboard"]')).not.toBeNull();
    expect(operationGroup?.textContent).toContain("文件导入");
    expect(operationGroup?.textContent).toContain("剪贴板导入");
    expect(visiblePanel?.querySelector('[data-ui-button-id="blueprint-folder-create-toggle"]')?.getAttribute("aria-label")).toBe("新建文件夹");
    expect(visiblePanel?.querySelector('[data-ui-button-id="blueprint-folder-create-toggle"]')?.textContent?.trim()).toBe("");
  });

  it("keeps the blueprint breadcrumb visible in touch layout while browsing folders", async () => {
    coarsePointer = true;
    hoverNone = true;
    setViewport({
      width: 390,
      height: 844,
      userAgent:
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
      maxTouchPoints: 5,
    });
    vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());

    const rootFolder = await createBlueprintFolder({
      name: "总线蓝图",
    });

    const nestedFolder = await createBlueprintFolder({
      name: "炼油分支",
      parentFolderId: rootFolder?.folderId,
    });

    await saveBlueprintDocument(createTestBlueprint({
      name: "炼油总线样例",
    }), {
      parentFolderId: nestedFolder?.folderId,
    });

    const workspace = createWorkspace();
    const appHost = createAppTestHost(workspace);

    runInAction(() => {
      appHost.internalState.runtime.activePanel = "blueprint";
    });

    await act(async () => {
      root.render(<LeftDock appHost={appHost} />);
      await flushAsyncEffects();
    });

    const visiblePanel = queryVisibleLeftDockPanel(container);
    const toolbar = visiblePanel?.querySelector(".blueprint-browser-toolbar") as HTMLDivElement | null;
    const breadcrumb = visiblePanel?.querySelector(".blueprint-breadcrumb") as HTMLDivElement | null;
    const breadcrumbLabel = visiblePanel?.querySelector(".blueprint-path-label") as HTMLSpanElement | null;
    const createFolderToggle = visiblePanel?.querySelector(
      '[data-ui-button-id="blueprint-folder-create-toggle"]',
    ) as HTMLButtonElement | null;
    const rootFolderButton = visiblePanel?.querySelector(
      `[data-blueprint-folder-id="${rootFolder?.folderId ?? ""}"]`,
    ) as HTMLButtonElement | null;

    expect(toolbar?.style.display).toBe("flex");
    expect(toolbar?.style.flexWrap).toBe("nowrap");
    expect(breadcrumb?.style.width).toBe("auto");
    expect(createFolderToggle?.textContent?.trim()).toBe("");
    expect(rootFolderButton).not.toBeNull();
    expect(rootFolderButton?.querySelector(".blueprint-entry-title")?.textContent).toBe("总线蓝图");
    expect(rootFolderButton?.querySelector(".blueprint-entry-meta")).toBeNull();
    expect(rootFolderButton?.querySelector(".pill")).toBeNull();

    await act(async () => {
      rootFolderButton?.click();
      await flushAsyncEffects();
    });

    expect(breadcrumbLabel?.textContent?.trim()).toBe("../总线蓝图");
    expect(breadcrumbLabel?.getAttribute("title")).toBe("根目录 / 总线蓝图");
    expect(breadcrumbLabel?.style.overflowX).toBe("auto");

    const nestedFolderButton = visiblePanel?.querySelector(
      `[data-blueprint-folder-id="${nestedFolder?.folderId ?? ""}"]`,
    ) as HTMLButtonElement | null;

    expect(nestedFolderButton).not.toBeNull();

    await act(async () => {
      nestedFolderButton?.click();
      await flushAsyncEffects();
    });

    expect(breadcrumbLabel?.textContent?.trim()).toBe("../炼油分支");
    expect(breadcrumbLabel?.getAttribute("title")).toBe("根目录 / 总线蓝图 / 炼油分支");
  });

  it("browses user blueprints and creates nested folders inside the blueprint panel", async () => {
    vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());

    const rootFolder = await createBlueprintFolder({
      name: "总线蓝图",
    });

    await saveBlueprintDocument(createTestBlueprint({
      name: "根目录蓝图",
    }));

    await saveBlueprintDocument(createTestBlueprint({
      name: "仓储总线样例",
      description: "四路汇流",
    }), {
      parentFolderId: rootFolder?.folderId,
    });

    const nestedFolder = await createBlueprintFolder({
      name: "炼油分支",
      parentFolderId: rootFolder?.folderId,
    });

    await saveBlueprintDocument(createTestBlueprint({
      name: "炼油总线样例",
      description: "双线回流",
    }), {
      parentFolderId: nestedFolder?.folderId,
    });

    const workspace = createWorkspace();
    const appHost = createAppTestHost(workspace);

    runInAction(() => {
      appHost.internalState.runtime.activePanel = "blueprint";
    });

    await act(async () => {
      root.render(
        <>
          <LeftDock appHost={appHost} />
          <BlueprintFolderDialog appHost={appHost} controller={appHost.blueprintFolderDialog} />
        </>,
      );
      await flushAsyncEffects();
    });

    const visiblePanel = queryVisibleLeftDockPanel(container);
    const rootFolderButton = visiblePanel?.querySelector(
      `[data-blueprint-folder-id="${rootFolder?.folderId ?? ""}"]`,
    ) as HTMLButtonElement | null;
    const rootBlueprintButton = visiblePanel?.querySelector("[data-blueprint-id]") as HTMLButtonElement | null;
    const breadcrumbLabel = visiblePanel?.querySelector(".blueprint-path-label") as HTMLSpanElement | null;
    const toolbar = visiblePanel?.querySelector(".blueprint-browser-toolbar") as HTMLDivElement | null;

    expect(visiblePanel?.getAttribute("data-panel-id")).toBe("blueprint");
    expect(visiblePanel?.querySelector('[data-ui-button-id="blueprint-tab-user"]')?.getAttribute("aria-selected")).toBe("true");
    expect(visiblePanel?.querySelector(".blueprint-library-status")).toBeNull();
    expect(visiblePanel?.textContent).toContain("根目录");
    expect(visiblePanel?.textContent).toContain("总线蓝图");
    expect(visiblePanel?.textContent).toContain("根目录蓝图");
    expect(rootFolderButton).not.toBeNull();
    expect(rootBlueprintButton?.querySelector(".blueprint-entry-description")).toBeNull();
    expect(rootBlueprintButton?.querySelector(".blueprint-entry-meta")).toBeNull();
    expect(rootBlueprintButton?.querySelector(".pill")).toBeNull();
    expect(toolbar?.style.flexWrap).toBe("nowrap");

    await act(async () => {
      rootFolderButton?.click();
      await flushAsyncEffects();
    });

    expect(breadcrumbLabel?.textContent?.trim()).toBe("根目录 / 总线蓝图");
    expect(breadcrumbLabel?.getAttribute("title")).toBe("根目录 / 总线蓝图");
    const backButton = visiblePanel?.querySelector(
      '[data-ui-button-id="blueprint-folder-back"]',
    ) as HTMLButtonElement | null;

    expect(backButton).not.toBeNull();
    expect(backButton?.style.borderWidth).toBe("0px");
    expect(visiblePanel?.textContent).toContain("炼油分支");
    expect(visiblePanel?.textContent).toContain("仓储总线样例");

    const describedBlueprintButton = visiblePanel?.querySelector("[data-blueprint-id]") as HTMLButtonElement | null;

    expect(describedBlueprintButton?.querySelector(".blueprint-entry-description")?.textContent).toBe("四路汇流");
    expect(describedBlueprintButton?.querySelector(".blueprint-entry-meta")).toBeNull();
    expect(describedBlueprintButton?.querySelector(".pill")).toBeNull();

    const nestedFolderButton = visiblePanel?.querySelector(
      `[data-blueprint-folder-id="${nestedFolder?.folderId ?? ""}"]`,
    ) as HTMLButtonElement | null;

    await act(async () => {
      nestedFolderButton?.click();
      await flushAsyncEffects();
    });

    expect(breadcrumbLabel?.textContent?.trim()).toBe("根目录 / … / 炼油分支");
    expect(breadcrumbLabel?.getAttribute("title")).toBe("根目录 / 总线蓝图 / 炼油分支");

    const createFolderToggle = visiblePanel?.querySelector(
      '[data-ui-button-id="blueprint-folder-create-toggle"]',
    ) as HTMLButtonElement | null;

    expect(createFolderToggle?.textContent?.trim()).toBe("新建");
    expect(createFolderToggle?.style.borderWidth).toBe("0px");

    await act(async () => {
      createFolderToggle?.click();
      await flushAsyncEffects();
    });

    const createFolderDialog = container.querySelector(
      '[data-dialog-key="blueprint-folder-create"]',
    ) as HTMLDivElement | null;
    const createFolderInput = createFolderDialog?.querySelector(
      "[data-blueprint-folder-input]",
    ) as HTMLInputElement | null;

    expect(createFolderDialog).not.toBeNull();
    expect(createFolderInput).not.toBeNull();

    await act(async () => {
      if (!createFolderInput) {
        throw new Error("Expected the create folder input to render.");
      }

      const valueSetter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set;

      valueSetter?.call(createFolderInput, "新建目录");
      createFolderInput.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const createFolderSubmit = createFolderDialog?.querySelector(
      '[data-ui-button-id="blueprint-folder-create-submit"]',
    ) as HTMLButtonElement | null;

    expect(createFolderSubmit).not.toBeNull();

    await act(async () => {
      createFolderSubmit?.click();
      await flushAsyncEffects();
    });

    expect(visiblePanel?.textContent).toContain("新建目录");
  });

  it("renames a folder from the folder edit dialog", async () => {
    vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());

    const folder = await createBlueprintFolder({
      name: "旧目录",
    });

    const workspace = createWorkspace();
    const appHost = createAppTestHost(workspace);

    runInAction(() => {
      appHost.internalState.runtime.activePanel = "blueprint";
    });

    await act(async () => {
      root.render(
        <>
          <LeftDock appHost={appHost} />
          <BlueprintFolderDialog appHost={appHost} controller={appHost.blueprintFolderDialog} />
        </>,
      );
      await flushAsyncEffects();
    });

    const visiblePanel = queryVisibleLeftDockPanel(container);
    const editButton = visiblePanel?.querySelector(
      `[data-blueprint-folder-edit-id="${folder?.folderId ?? ""}"]`,
    ) as HTMLButtonElement | null;

    expect(editButton).not.toBeNull();

    await act(async () => {
      editButton?.click();
      await flushAsyncEffects();
    });

    const editDialog = container.querySelector(
      '[data-dialog-key="blueprint-folder-edit"]',
    ) as HTMLDivElement | null;
    const folderInput = editDialog?.querySelector(
      "[data-blueprint-folder-input]",
    ) as HTMLInputElement | null;

    expect(editDialog).not.toBeNull();
    expect(folderInput?.value).toBe("旧目录");

    await act(async () => {
      if (!folderInput) {
        throw new Error("Expected the edit folder input to render.");
      }

      const valueSetter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set;

      valueSetter?.call(folderInput, "新目录");
      folderInput.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const renameButton = editDialog?.querySelector(
      '[data-ui-button-id="blueprint-folder-edit-submit"]',
    ) as HTMLButtonElement | null;

    await act(async () => {
      renameButton?.click();
      await flushAsyncEffects();
      await flushAsyncEffects();
    });

    expect(container.querySelector('[data-dialog-key="blueprint-folder-edit"]')).toBeNull();
    await expect(readBlueprintFolder(folder?.folderId ?? "")).resolves.toMatchObject({
      folderId: folder?.folderId,
      name: "新目录",
    });
    expect(visiblePanel?.textContent).toContain("新目录");
    expect(visiblePanel?.textContent).not.toContain("旧目录");
  });

  it("blocks deleting a non-empty folder from the folder edit dialog before confirmation", async () => {
    vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());

    const folder = await createBlueprintFolder({
      name: "待删除目录",
    });
    const nestedFolder = await createBlueprintFolder({
      name: "待删除子目录",
      parentFolderId: folder?.folderId,
    });
    const blueprint = createTestBlueprint({
      blueprintId: "folder-delete-blueprint",
      name: "目录删除蓝图",
    });

    await saveBlueprintDocument(blueprint, {
      parentFolderId: nestedFolder?.folderId,
    });

    const workspace = createWorkspace();
    const appHost = createAppTestHost(workspace);

    runInAction(() => {
      appHost.internalState.runtime.activePanel = "blueprint";
    });

    await act(async () => {
      root.render(
        <>
          <LeftDock appHost={appHost} />
          <BlueprintFolderDialog appHost={appHost} controller={appHost.blueprintFolderDialog} />
        </>,
      );
      await flushAsyncEffects();
    });

    const visiblePanel = queryVisibleLeftDockPanel(container);
    const editButton = visiblePanel?.querySelector(
      `[data-blueprint-folder-edit-id="${folder?.folderId ?? ""}"]`,
    ) as HTMLButtonElement | null;

    expect(editButton).not.toBeNull();

    await act(async () => {
      editButton?.click();
      await flushAsyncEffects();
    });

    const editDialog = container.querySelector(
      '[data-dialog-key="blueprint-folder-edit"]',
    ) as HTMLDivElement | null;
    const deleteTrigger = editDialog?.querySelector(
      '[data-ui-button-id="blueprint-folder-delete-trigger"]',
    ) as HTMLButtonElement | null;

    expect(deleteTrigger).not.toBeNull();

    await act(async () => {
      deleteTrigger?.click();
      await flushAsyncEffects();
      await flushAsyncEffects();
    });

    const confirmDeleteButton = editDialog?.querySelector(
      '[data-ui-button-id="blueprint-folder-delete-confirm"]',
    ) as HTMLButtonElement | null;

    expect(confirmDeleteButton).toBeNull();
    expect(editDialog?.textContent).toContain("文件夹内仍有子文件夹或蓝图，请先清空后再删除。");
    await expect(readBlueprintFolder(folder?.folderId ?? "")).resolves.toMatchObject({
      folderId: folder?.folderId,
    });
    await expect(readBlueprintFolder(nestedFolder?.folderId ?? "")).resolves.toMatchObject({
      folderId: nestedFolder?.folderId,
    });
    await expect(readBlueprintRecord(blueprint.blueprintId)).resolves.toMatchObject({
      blueprintId: blueprint.blueprintId,
    });
    expect(visiblePanel?.querySelector(`[data-blueprint-folder-id="${folder?.folderId ?? ""}"]`)).not.toBeNull();
  });

  it("deletes an empty folder from the folder edit dialog after confirmation", async () => {
    vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());

    const folder = await createBlueprintFolder({
      name: "待删除空目录",
    });

    const workspace = createWorkspace();
    const appHost = createAppTestHost(workspace);

    runInAction(() => {
      appHost.internalState.runtime.activePanel = "blueprint";
    });

    await act(async () => {
      root.render(
        <>
          <LeftDock appHost={appHost} />
          <BlueprintFolderDialog appHost={appHost} controller={appHost.blueprintFolderDialog} />
        </>,
      );
      await flushAsyncEffects();
    });

    const visiblePanel = queryVisibleLeftDockPanel(container);
    const editButton = visiblePanel?.querySelector(
      `[data-blueprint-folder-edit-id="${folder?.folderId ?? ""}"]`,
    ) as HTMLButtonElement | null;

    expect(editButton).not.toBeNull();

    await act(async () => {
      editButton?.click();
      await flushAsyncEffects();
    });

    const editDialog = container.querySelector(
      '[data-dialog-key="blueprint-folder-edit"]',
    ) as HTMLDivElement | null;
    const deleteTrigger = editDialog?.querySelector(
      '[data-ui-button-id="blueprint-folder-delete-trigger"]',
    ) as HTMLButtonElement | null;

    expect(deleteTrigger).not.toBeNull();

    await act(async () => {
      deleteTrigger?.click();
      await flushAsyncEffects();
      await flushAsyncEffects();
    });

    const confirmDeleteButton = editDialog?.querySelector(
      '[data-ui-button-id="blueprint-folder-delete-confirm"]',
    ) as HTMLButtonElement | null;

    expect(confirmDeleteButton).not.toBeNull();

    await act(async () => {
      confirmDeleteButton?.click();
      await flushAsyncEffects();
      await flushAsyncEffects();
    });

    expect(container.querySelector('[data-dialog-key="blueprint-folder-edit"]')).toBeNull();
    await expect(readBlueprintFolder(folder?.folderId ?? "")).resolves.toBeNull();
    expect(visiblePanel?.querySelector(`[data-blueprint-folder-id="${folder?.folderId ?? ""}"]`)).toBeNull();
  });

  it("shows an empty read-only system blueprint library", async () => {
    vi.stubGlobal("fetch", createFetchStub({
      "/blueprints/index.json": {
        version: "v1.3.0",
        folders: [],
      },
    }));

    const workspace = createWorkspace();
    const appHost = createAppTestHost(workspace);

    runInAction(() => {
      appHost.internalState.runtime.activePanel = "blueprint";
    });

    await act(async () => {
      root.render(<LeftDock appHost={appHost} />);
      await flushAsyncEffects();
    });

    const visiblePanel = queryVisibleLeftDockPanel(container);
    const systemTabButton = visiblePanel?.querySelector(
      '[data-ui-button-id="blueprint-tab-system"]',
    ) as HTMLButtonElement | null;

    expect(systemTabButton).not.toBeNull();

    await act(async () => {
      systemTabButton?.click();
      await flushAsyncEffects();
    });

    expect(systemTabButton?.getAttribute("aria-selected")).toBe("true");
    expect(visiblePanel?.textContent).toContain("系统蓝图库为空");
    expect(visiblePanel?.textContent).toContain("当前还没有可用的系统蓝图");
    expect(visiblePanel?.querySelector('[data-ui-button-id="blueprint-folder-create-toggle"]')).toBeNull();
  });

  it("remembers separate system and user folder paths and falls back to root when the remembered path is gone", async () => {
    vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());
    vi.stubGlobal("fetch", createFetchStub({
      "/blueprints/index.json": {
        version: "v1.3.0",
        folders: [
          {
            name: "系统总线",
            blueprints: [],
            subfolders: [
              {
                name: "系统炼油",
                blueprints: ["system-oil"],
              },
            ],
          },
        ],
      },
      "/blueprints/system-oil.json": createTestBlueprint({
        name: "系统炼油蓝图",
      }),
    }));

    const userRootFolder = await createBlueprintFolder({
      name: "用户总线",
    });
    const userNestedFolder = await createBlueprintFolder({
      name: "用户炼油",
      parentFolderId: userRootFolder?.folderId,
    });

    const workspace = createWorkspace();
    const appHost = createAppTestHost(workspace);

    runInAction(() => {
      appHost.internalState.runtime.activePanel = "blueprint";
    });

    await act(async () => {
      root.render(<LeftDock appHost={appHost} />);
      await flushAsyncEffects();
      await flushAsyncEffects();
    });

    const visiblePanel = queryVisibleLeftDockPanel(container);
    const breadcrumbLabel = visiblePanel?.querySelector(".blueprint-path-label") as HTMLSpanElement | null;
    const systemTabButton = visiblePanel?.querySelector(
      '[data-ui-button-id="blueprint-tab-system"]',
    ) as HTMLButtonElement | null;
    const userTabButton = visiblePanel?.querySelector(
      '[data-ui-button-id="blueprint-tab-user"]',
    ) as HTMLButtonElement | null;

    expect(userTabButton?.getAttribute("aria-selected")).toBe("true");

    const userRootFolderButton = queryBlueprintFolderButtonByText(visiblePanel, "用户总线");

    expect(userRootFolderButton).not.toBeNull();

    await act(async () => {
      userRootFolderButton?.click();
      await flushAsyncEffects();
    });

    const userNestedFolderButton = queryBlueprintFolderButtonByText(visiblePanel, "用户炼油");

    expect(userNestedFolderButton).not.toBeNull();

    await act(async () => {
      userNestedFolderButton?.click();
      await flushAsyncEffects();
    });

    expect(breadcrumbLabel?.textContent?.trim()).toBe("根目录 / … / 用户炼油");
    expect(breadcrumbLabel?.getAttribute("title")).toBe("根目录 / 用户总线 / 用户炼油");

    await act(async () => {
      systemTabButton?.click();
      await flushAsyncEffects();
      await flushAsyncEffects();
    });

    expect(systemTabButton?.getAttribute("aria-selected")).toBe("true");

    const systemRootFolderButton = queryBlueprintFolderButtonByText(visiblePanel, "系统总线");

    expect(systemRootFolderButton).not.toBeNull();

    await act(async () => {
      systemRootFolderButton?.click();
      await flushAsyncEffects();
    });

    const systemNestedFolderButton = queryBlueprintFolderButtonByText(visiblePanel, "系统炼油");

    expect(systemNestedFolderButton).not.toBeNull();

    await act(async () => {
      systemNestedFolderButton?.click();
      await flushAsyncEffects();
    });

    expect(breadcrumbLabel?.textContent?.trim()).toBe("根目录 / … / 系统炼油");
    expect(breadcrumbLabel?.getAttribute("title")).toBe("根目录 / 系统总线 / 系统炼油");

    await act(async () => {
      userTabButton?.click();
      await flushAsyncEffects();
      await flushAsyncEffects();
    });

    expect(userTabButton?.getAttribute("aria-selected")).toBe("true");
    expect(breadcrumbLabel?.textContent?.trim()).toBe("根目录 / … / 用户炼油");
    expect(breadcrumbLabel?.getAttribute("title")).toBe("根目录 / 用户总线 / 用户炼油");

    await expect(deleteBlueprintFolder(userNestedFolder?.folderId ?? "")).resolves.not.toBeNull();
    await expect(deleteBlueprintFolder(userRootFolder?.folderId ?? "")).resolves.not.toBeNull();

    await act(async () => {
      systemTabButton?.click();
      await flushAsyncEffects();
      await flushAsyncEffects();
    });

    expect(breadcrumbLabel?.textContent?.trim()).toBe("根目录 / … / 系统炼油");

    await act(async () => {
      userTabButton?.click();
      await flushAsyncEffects();
      await flushAsyncEffects();
    });

    expect(breadcrumbLabel?.textContent?.trim()).toBe("根目录");
    expect(breadcrumbLabel?.getAttribute("title")).toBe("根目录");
    expect(visiblePanel?.querySelector('[data-ui-button-id="blueprint-folder-back"]')).toBeNull();
    expect(visiblePanel?.querySelector(`[data-blueprint-folder-id="${userRootFolder?.folderId ?? ""}"]`)).toBeNull();
    expect(visiblePanel?.querySelector(`[data-blueprint-folder-id="${userNestedFolder?.folderId ?? ""}"]`)).toBeNull();
  });

  it("opens the blueprint preview dialog when clicking a blueprint entry", async () => {
    vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());

    await saveBlueprintDocument(createTestBlueprint({
      name: "根目录蓝图",
      description: "四路汇流测试",
    }));

    const workspace = createWorkspace();
    // AI-REMOVED 2026-11-12:
// Reason: 普通 DOM 测试不构造假 Renderer
// Trigger: REQ-048 静态预览迁移。
// Evidence: useReadonlyCanvas 固定采样；专用 Renderer 预览接口已退出。
// Replacement: renderer/blueprint-preview-manager.test.ts；真实浏览器预览验证。
// Risk: 不以 DOM 检查代替 Canvas 像素验证。
// Human Review: Required
// Original code:
// const renderStub = createBlueprintPreviewRenderStub();

    // AI-REMOVED 2026-11-12:
// Reason: 退出旧渲染接口断言；保留本用例业务结果
// Trigger: REQ-048 静态预览迁移。
// Evidence: useReadonlyCanvas 固定采样；专用 Renderer 预览接口已退出。
// Replacement: renderer/blueprint-preview-manager.test.ts；真实浏览器预览验证。
// Risk: 不以 DOM 检查代替 Canvas 像素验证。
// Human Review: Required
// Original code:
// workspace.render = renderStub.render;

    const appHost = createAppTestHost(workspace);

    runInAction(() => {
      appHost.internalState.runtime.activePanel = "blueprint";
    });

    await act(async () => {
      root.render(
        <>
          <LeftDock appHost={appHost} />
          <BlueprintPreviewDialog appHost={appHost} controller={appHost.blueprintPreview} />
          <SaveBlueprintDialog appHost={appHost} />
        </>,
      );
      await flushAsyncEffects();
    });

    const visiblePanel = queryVisibleLeftDockPanel(container);
    const blueprintButton = visiblePanel?.querySelector("[data-blueprint-id]") as HTMLButtonElement | null;

    expect(blueprintButton).not.toBeNull();

    await act(async () => {
      blueprintButton?.click();
    });

    const previewDialog = container.querySelector('[data-dialog-key="blueprint-preview"]');

    expect(appHost.blueprintPreview.dialogState.visible).toBe(true);
    expect(previewDialog).not.toBeNull();
    expect(previewDialog?.textContent).toContain("根目录蓝图");
    expect(previewDialog?.textContent).toContain("蓝图预览");
    expect(previewDialog?.querySelector('[data-ui-button-id="blueprint-preview-place-button"]')).not.toBeNull();
    expect(previewDialog?.querySelector('[data-ui-button-id="blueprint-preview-export-file-button"]')).not.toBeNull();
    expect(previewDialog?.querySelector('[data-ui-button-id="blueprint-preview-copy-clipboard-button"]')).not.toBeNull();
    // AI-REMOVED 2026-11-12:
// Reason: 退出旧渲染接口断言；保留本用例业务结果
// Trigger: REQ-048 静态预览迁移。
// Evidence: useReadonlyCanvas 固定采样；专用 Renderer 预览接口已退出。
// Replacement: renderer/blueprint-preview-manager.test.ts；真实浏览器预览验证。
// Risk: 不以 DOM 检查代替 Canvas 像素验证。
// Human Review: Required
// Original code:
// expect(renderStub.mountBlueprintPreview).toHaveBeenCalledTimes(1);

    // AI-REMOVED 2026-11-12:
// Reason: 退出旧渲染接口断言；保留本用例业务结果
// Trigger: REQ-048 静态预览迁移。
// Evidence: useReadonlyCanvas 固定采样；专用 Renderer 预览接口已退出。
// Replacement: renderer/blueprint-preview-manager.test.ts；真实浏览器预览验证。
// Risk: 不以 DOM 检查代替 Canvas 像素验证。
// Human Review: Required
// Original code:
// expect(renderStub.updateBlueprintPreviewViewport).toHaveBeenCalled();

    // AI-REMOVED 2026-11-12:
// Reason: 退出旧渲染接口断言；保留本用例业务结果
// Trigger: REQ-048 静态预览迁移。
// Evidence: useReadonlyCanvas 固定采样；专用 Renderer 预览接口已退出。
// Replacement: renderer/blueprint-preview-manager.test.ts；真实浏览器预览验证。
// Risk: 不以 DOM 检查代替 Canvas 像素验证。
// Human Review: Required
// Original code:
// expect(previewDialog?.querySelector('[data-blueprint-preview-canvas="true"]')).toBe(renderStub.previewCanvas);

  });

  it("imports a legacy blueprint from the clipboard into the user library", async () => {
    vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());

    const clipboard = stubNavigatorClipboard({
      readText: async () => JSON.stringify({
        schema: "industrial-planner-blueprint",
        name: "剪贴板旧版蓝图",
        createdAt: "2026-05-11T00:00:00.000Z",
        baseId: "wuling_protocol_core",
        devices: [{
          typeId: "belt_straight_1x1",
          rotation: 0,
          origin: { x: 5, y: 7 },
        }],
      }),
    });
    const workspace = createWorkspace();
    // AI-REMOVED 2026-11-12:
// Reason: 普通 DOM 测试不构造假 Renderer
// Trigger: REQ-048 静态预览迁移。
// Evidence: useReadonlyCanvas 固定采样；专用 Renderer 预览接口已退出。
// Replacement: renderer/blueprint-preview-manager.test.ts；真实浏览器预览验证。
// Risk: 不以 DOM 检查代替 Canvas 像素验证。
// Human Review: Required
// Original code:
// const renderStub = createBlueprintPreviewRenderStub();

    // AI-REMOVED 2026-11-12:
// Reason: 退出旧渲染接口断言；保留本用例业务结果
// Trigger: REQ-048 静态预览迁移。
// Evidence: useReadonlyCanvas 固定采样；专用 Renderer 预览接口已退出。
// Replacement: renderer/blueprint-preview-manager.test.ts；真实浏览器预览验证。
// Risk: 不以 DOM 检查代替 Canvas 像素验证。
// Human Review: Required
// Original code:
// workspace.render = renderStub.render;

    const appHost = createAppTestHost(workspace);

    runInAction(() => {
      appHost.internalState.runtime.activePanel = "blueprint";
    });

    await act(async () => {
      root.render(
        <>
          <LeftDock appHost={appHost} />
          <BlueprintPreviewDialog appHost={appHost} controller={appHost.blueprintPreview} />
          <SaveBlueprintDialog appHost={appHost} />
        </>,
      );
      await flushAsyncEffects();
    });

    const importButton = container.querySelector(
      '[data-ui-button-id="blueprint-action-import-clipboard"]',
    ) as HTMLButtonElement | null;

    expect(importButton).not.toBeNull();

    await act(async () => {
      importButton?.click();
      await flushAsyncEffects();
      await flushAsyncEffects();
    });

    const importedDirectoryBeforeSave = await listBlueprintDirectory();
    const saveDialog = container.querySelector('[data-dialog-key="save-blueprint"]');
    const nameInput = saveDialog?.querySelector(".save-blueprint-input") as HTMLInputElement | null;
    const submitButton = saveDialog?.querySelector(".save-blueprint-primary-button") as HTMLButtonElement | null;

    expect(clipboard.readText).toHaveBeenCalledTimes(1);
    expect(importedDirectoryBeforeSave.blueprints).toHaveLength(0);
    expect(saveDialog).not.toBeNull();
    expect(nameInput?.value).toBe("剪贴板旧版蓝图");
    expect(submitButton).not.toBeNull();

    await act(async () => {
      submitButton?.click();
      await flushAsyncEffects();
      await flushAsyncEffects();
    });

    const importedDirectory = await listBlueprintDirectory();

    expect(importedDirectory.blueprints).toHaveLength(1);
    expect(importedDirectory.blueprints[0]).toMatchObject({
      name: "剪贴板旧版蓝图",
      parentFolderId: null,
    });
    expect(appHost.blueprintPreview.dialogState.visible).toBe(false);
  });

  it("imports a blueprint file into the current user folder", async () => {
    vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());

    const parentFolder = await createBlueprintFolder({
      name: "导入目录",
    });

    const workspace = createWorkspace();
    // AI-REMOVED 2026-11-12:
// Reason: 普通 DOM 测试不构造假 Renderer
// Trigger: REQ-048 静态预览迁移。
// Evidence: useReadonlyCanvas 固定采样；专用 Renderer 预览接口已退出。
// Replacement: renderer/blueprint-preview-manager.test.ts；真实浏览器预览验证。
// Risk: 不以 DOM 检查代替 Canvas 像素验证。
// Human Review: Required
// Original code:
// const renderStub = createBlueprintPreviewRenderStub();

    // AI-REMOVED 2026-11-12:
// Reason: 退出旧渲染接口断言；保留本用例业务结果
// Trigger: REQ-048 静态预览迁移。
// Evidence: useReadonlyCanvas 固定采样；专用 Renderer 预览接口已退出。
// Replacement: renderer/blueprint-preview-manager.test.ts；真实浏览器预览验证。
// Risk: 不以 DOM 检查代替 Canvas 像素验证。
// Human Review: Required
// Original code:
// workspace.render = renderStub.render;

    const appHost = createAppTestHost(workspace);

    runInAction(() => {
      appHost.internalState.runtime.activePanel = "blueprint";
    });

    await act(async () => {
      root.render(
        <>
          <LeftDock appHost={appHost} />
          <BlueprintPreviewDialog appHost={appHost} controller={appHost.blueprintPreview} />
          <SaveBlueprintDialog appHost={appHost} />
        </>,
      );
      await flushAsyncEffects();
      await flushAsyncEffects();
    });

    const targetFolderButton = container.querySelector(
      `[data-blueprint-folder-id="${parentFolder?.folderId ?? ""}"]`,
    ) as HTMLButtonElement | null;

    expect(targetFolderButton).not.toBeNull();

    await act(async () => {
      targetFolderButton?.click();
      await flushAsyncEffects();
      await flushAsyncEffects();
    });

    const fileImportInput = container.querySelector(
      '[data-blueprint-import-file-input]',
    ) as HTMLInputElement | null;
    const blueprintFile = new File([
      JSON.stringify(createTestBlueprint({
        name: "文件导入蓝图",
        description: "导入文件内容",
      })),
    ], "import-blueprint.json", {
      type: "application/json",
    });

    expect(fileImportInput).not.toBeNull();

    Object.defineProperty(fileImportInput, "files", {
      configurable: true,
      value: [blueprintFile],
    });

    await act(async () => {
      fileImportInput?.dispatchEvent(new Event("change", { bubbles: true }));
      await flushAsyncEffects();
      await flushAsyncEffects();
    });

    const importedDirectoryBeforeSave = await listBlueprintDirectory(parentFolder?.folderId ?? null);
    const saveDialog = container.querySelector('[data-dialog-key="save-blueprint"]');
    const nameInput = saveDialog?.querySelector(".save-blueprint-input") as HTMLInputElement | null;
    const breadcrumb = saveDialog?.querySelector("[data-save-blueprint-folder-breadcrumb]") as HTMLSpanElement | null;
    const submitButton = saveDialog?.querySelector(".save-blueprint-primary-button") as HTMLButtonElement | null;

    expect(importedDirectoryBeforeSave.blueprints).toHaveLength(0);
    expect(saveDialog).not.toBeNull();
    expect(nameInput?.value).toBe("文件导入蓝图");
    expect(breadcrumb?.textContent?.trim()).toBe("根目录 / 导入目录");
    expect(submitButton).not.toBeNull();

    await act(async () => {
      submitButton?.click();
      await flushAsyncEffects();
      await flushAsyncEffects();
    });

    const importedDirectory = await listBlueprintDirectory(parentFolder?.folderId ?? null);

    expect(importedDirectory.blueprints).toHaveLength(1);
    expect(importedDirectory.blueprints[0]).toMatchObject({
      name: "文件导入蓝图",
      parentFolderId: parentFolder?.folderId ?? null,
    });
    expect(readLastBlueprintFolder(null)).toBe(parentFolder?.folderId);
    expect(container.querySelector('[data-dialog-key="save-blueprint"]')).toBeNull();
  });

  it("records the chosen location after saving a canvas region as a new blueprint", async () => {
    const folder = await createBlueprintFolder({ name: "画布另存目录" });
    const blueprint = createTestBlueprint({ name: "画布另存蓝图" });
    const appHost = createAppTestHost(createWorkspace());

    await act(async () => {
      root.render(<SaveBlueprintDialog appHost={appHost} />);
      appHost.saveBlueprintDialog.openRegion(blueprint);
      await flushAsyncEffects();
    });
    const dialog = container.querySelector('[data-dialog-key="save-blueprint"]');
    const folderEntry = dialog?.querySelector<HTMLButtonElement>(`[data-save-blueprint-folder-id="${folder?.folderId}"]`);
    expect(folderEntry).not.toBeNull();
    await act(async () => { folderEntry!.click(); await flushAsyncEffects(); });
    expect(readLastBlueprintFolder("没有保存历史")).toBe("没有保存历史");

    const save = dialog?.querySelector<HTMLButtonElement>(".save-blueprint-primary-button");
    expect(save?.disabled).toBe(false);
    await act(async () => { save!.click(); await flushAsyncEffects(); });
    expect(container.querySelector('[data-dialog-key="save-blueprint"]')).toBeNull();
    expect(readLastBlueprintFolder(null)).toBe(folder?.folderId);
    expect((await listBlueprintDirectory(folder?.folderId)).blueprints).toHaveLength(1);
  });

  it("copies the previewed blueprint to the clipboard as a portable document", async () => {
    const clipboard = stubNavigatorClipboard();
    const workspace = createWorkspace();
    // AI-REMOVED 2026-11-12:
// Reason: 普通 DOM 测试不构造假 Renderer
// Trigger: REQ-048 静态预览迁移。
// Evidence: useReadonlyCanvas 固定采样；专用 Renderer 预览接口已退出。
// Replacement: renderer/blueprint-preview-manager.test.ts；真实浏览器预览验证。
// Risk: 不以 DOM 检查代替 Canvas 像素验证。
// Human Review: Required
// Original code:
// const renderStub = createBlueprintPreviewRenderStub();

    // AI-REMOVED 2026-11-12:
// Reason: 退出旧渲染接口断言；保留本用例业务结果
// Trigger: REQ-048 静态预览迁移。
// Evidence: useReadonlyCanvas 固定采样；专用 Renderer 预览接口已退出。
// Replacement: renderer/blueprint-preview-manager.test.ts；真实浏览器预览验证。
// Risk: 不以 DOM 检查代替 Canvas 像素验证。
// Human Review: Required
// Original code:
// workspace.render = renderStub.render;

    const appHost = createAppTestHost(workspace);

    appHost.blueprintPreview.open({
      ...createTestBlueprint({
        name: "导出剪贴板蓝图",
      }),
      parentFolderId: "folder-1",
    });

    await act(async () => {
      root.render(<BlueprintPreviewDialog appHost={appHost} controller={appHost.blueprintPreview} />);
      await flushAsyncEffects();
    });

    const copyButton = container.querySelector(
      '[data-ui-button-id="blueprint-preview-copy-clipboard-button"]',
    ) as HTMLButtonElement | null;

    expect(copyButton).not.toBeNull();

    await act(async () => {
      copyButton?.click();
      await flushAsyncEffects();
    });

    expect(clipboard.writeText).toHaveBeenCalledTimes(1);

    const exportedBlueprint = JSON.parse(clipboard.writeText.mock.calls[0]?.[0] ?? "null") as Record<string, unknown>;

    expect(exportedBlueprint.name).toBe("导出剪贴板蓝图");
    expect(exportedBlueprint.parentFolderId).toBeUndefined();
    expect(exportedBlueprint.kind).toBeUndefined();
  });

  it("exports the previewed blueprint to a downloadable file", async () => {
    const createObjectURL = vi.fn<(blob: Blob) => string>(() => "blob:blueprint");
    const revokeObjectURL = vi.fn();
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});

    vi.stubGlobal("URL", {
      createObjectURL,
      revokeObjectURL,
    });

    const workspace = createWorkspace();
    // AI-REMOVED 2026-11-12:
// Reason: 普通 DOM 测试不构造假 Renderer
// Trigger: REQ-048 静态预览迁移。
// Evidence: useReadonlyCanvas 固定采样；专用 Renderer 预览接口已退出。
// Replacement: renderer/blueprint-preview-manager.test.ts；真实浏览器预览验证。
// Risk: 不以 DOM 检查代替 Canvas 像素验证。
// Human Review: Required
// Original code:
// const renderStub = createBlueprintPreviewRenderStub();

    // AI-REMOVED 2026-11-12:
// Reason: 退出旧渲染接口断言；保留本用例业务结果
// Trigger: REQ-048 静态预览迁移。
// Evidence: useReadonlyCanvas 固定采样；专用 Renderer 预览接口已退出。
// Replacement: renderer/blueprint-preview-manager.test.ts；真实浏览器预览验证。
// Risk: 不以 DOM 检查代替 Canvas 像素验证。
// Human Review: Required
// Original code:
// workspace.render = renderStub.render;

    const appHost = createAppTestHost(workspace);

    appHost.blueprintPreview.open({
      ...createTestBlueprint({
        name: "导出文件蓝图",
      }),
      parentFolderId: null,
    });

    await act(async () => {
      root.render(<BlueprintPreviewDialog appHost={appHost} controller={appHost.blueprintPreview} />);
      await flushAsyncEffects();
    });

    const exportButton = container.querySelector(
      '[data-ui-button-id="blueprint-preview-export-file-button"]',
    ) as HTMLButtonElement | null;

    expect(exportButton).not.toBeNull();

    await act(async () => {
      exportButton?.click();
      await flushAsyncEffects();
    });

    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:blueprint");
    expect(clickSpy).toHaveBeenCalledTimes(1);

    const exportedBlob = createObjectURL.mock.calls[0]?.[0] as Blob | undefined;

    expect(exportedBlob).toBeInstanceOf(Blob);
    await expect(exportedBlob?.text() ?? Promise.resolve("")).resolves.toContain("导出文件蓝图");

    clickSpy.mockRestore();
  });

  // AI-REMOVED 2026-11-12:
// Reason: 明确取消预览相机手势，原用例已不对应产品行为
// Trigger: REQ-048 静态预览迁移。
// Evidence: useReadonlyCanvas 固定采样；专用 Renderer 预览接口已退出。
// Replacement: renderer/blueprint-preview-manager.test.ts；真实浏览器预览验证。
// Risk: 不以 DOM 检查代替 Canvas 像素验证。
// Human Review: Required
// Original code:
// it("forwards preview zoom gestures to render actions", async () => {
//     const workspace = createWorkspace();
//     const renderStub = createBlueprintPreviewRenderStub();
//     workspace.render = renderStub.render;
//     const appHost = createAppTestHost(workspace);
//
//     appHost.blueprintPreview.open({
//       ...createTestBlueprint({
//         name: "缩放预览蓝图",
//       }),
//       parentFolderId: null,
//     });
//
//     await act(async () => {
//       root.render(<BlueprintPreviewDialog appHost={appHost} controller={appHost.blueprintPreview} />);
//       await flushAsyncEffects();
//     });
//
//     renderStub.updateBlueprintPreviewViewport.mockClear();
//     const previewSurface = container.querySelector(".blueprint-preview-canvas") as HTMLDivElement | null;
//
//     expect(previewSurface).not.toBeNull();
//
//     await act(async () => {
//       if (previewSurface !== null) {
//         dispatchWheelEvent(previewSurface, -120);
//       }
//       await flushAsyncEffects();
//     });
//
//     expect(renderStub.updateBlueprintPreviewViewport).toHaveBeenLastCalledWith(
//       "preview-handle",
//       expect.objectContaining({
//         zoom: 1.12,
//         offsetX: 0,
//         offsetY: 0,
//       }),
//     );
//   });


  // AI-REMOVED 2026-11-12:
// Reason: 明确取消预览相机手势，原用例已不对应产品行为
// Trigger: REQ-048 静态预览迁移。
// Evidence: useReadonlyCanvas 固定采样；专用 Renderer 预览接口已退出。
// Replacement: renderer/blueprint-preview-manager.test.ts；真实浏览器预览验证。
// Risk: 不以 DOM 检查代替 Canvas 像素验证。
// Human Review: Required
// Original code:
// it("forwards preview pinch zoom gestures to render actions on touch", async () => {
//     const workspace = createWorkspace();
//     const renderStub = createBlueprintPreviewRenderStub();
//     workspace.render = renderStub.render;
//     const appHost = createAppTestHost(workspace);
//
//     appHost.blueprintPreview.open({
//       ...createTestBlueprint({
//         name: "触控缩放预览蓝图",
//       }),
//       parentFolderId: null,
//     });
//
//     await act(async () => {
//       root.render(<BlueprintPreviewDialog appHost={appHost} controller={appHost.blueprintPreview} />);
//       await flushAsyncEffects();
//     });
//
//     renderStub.updateBlueprintPreviewViewport.mockClear();
//     const previewSurface = container.querySelector(".blueprint-preview-canvas") as HTMLDivElement | null;
//
//     expect(previewSurface).not.toBeNull();
//
//     await act(async () => {
//       if (previewSurface !== null) {
//         dispatchPointerEvent(previewSurface, "pointerdown", {
//           pointerId: 1,
//           pointerType: "touch",
//           clientX: 100,
//           clientY: 120,
//           button: 0,
//           buttons: 1,
//         });
//         dispatchPointerEvent(previewSurface, "pointerdown", {
//           pointerId: 2,
//           pointerType: "touch",
//           clientX: 160,
//           clientY: 120,
//           button: 0,
//           buttons: 1,
//         });
//         dispatchPointerEvent(previewSurface, "pointermove", {
//           pointerId: 2,
//           pointerType: "touch",
//           clientX: 220,
//           clientY: 120,
//           button: 0,
//           buttons: 1,
//         });
//         dispatchPointerEvent(previewSurface, "pointerup", {
//           pointerId: 1,
//           pointerType: "touch",
//           clientX: 100,
//           clientY: 120,
//           button: 0,
//           buttons: 0,
//         });
//         dispatchPointerEvent(previewSurface, "pointerup", {
//           pointerId: 2,
//           pointerType: "touch",
//           clientX: 220,
//           clientY: 120,
//           button: 0,
//           buttons: 0,
//         });
//       }
//       await flushAsyncEffects();
//     });
//
//     const lastCall = renderStub.updateBlueprintPreviewViewport.mock.calls.at(-1);
//
//     expect(lastCall).toBeDefined();
//     expect(lastCall?.[0]).toBe("preview-handle");
//     expect(lastCall?.[1].offsetX).toBe(0);
//     expect(lastCall?.[1].offsetY).toBe(0);
//     expect(lastCall?.[1].zoom).toBeCloseTo(2, 5);
//   });


  // AI-REMOVED 2026-11-12:
// Reason: 明确取消预览相机手势，原用例已不对应产品行为
// Trigger: REQ-048 静态预览迁移。
// Evidence: useReadonlyCanvas 固定采样；专用 Renderer 预览接口已退出。
// Replacement: renderer/blueprint-preview-manager.test.ts；真实浏览器预览验证。
// Risk: 不以 DOM 检查代替 Canvas 像素验证。
// Human Review: Required
// Original code:
// it("forwards preview pan gestures to render actions", async () => {
//     const workspace = createWorkspace();
//     const renderStub = createBlueprintPreviewRenderStub();
//     workspace.render = renderStub.render;
//     const appHost = createAppTestHost(workspace);
//
//     appHost.blueprintPreview.open({
//       ...createTestBlueprint({
//         name: "平移预览蓝图",
//       }),
//       parentFolderId: null,
//     });
//
//     await act(async () => {
//       root.render(<BlueprintPreviewDialog appHost={appHost} controller={appHost.blueprintPreview} />);
//       await flushAsyncEffects();
//     });
//
//     renderStub.updateBlueprintPreviewViewport.mockClear();
//     const previewSurface = container.querySelector(".blueprint-preview-canvas") as HTMLDivElement | null;
//
//     expect(previewSurface).not.toBeNull();
//
//     await act(async () => {
//       if (previewSurface !== null) {
//         dispatchPointerEvent(previewSurface, "pointerdown", {
//           pointerId: 1,
//           pointerType: "mouse",
//           clientX: 100,
//           clientY: 100,
//           button: 0,
//           buttons: 1,
//         });
//         dispatchPointerEvent(previewSurface, "pointermove", {
//           pointerId: 1,
//           pointerType: "mouse",
//           clientX: 132,
//           clientY: 118,
//           button: 0,
//           buttons: 1,
//         });
//         dispatchPointerEvent(previewSurface, "pointerup", {
//           pointerId: 1,
//           pointerType: "mouse",
//           clientX: 132,
//           clientY: 118,
//           button: 0,
//           buttons: 0,
//         });
//       }
//       await flushAsyncEffects();
//     });
//
//     expect(renderStub.updateBlueprintPreviewViewport).toHaveBeenCalledWith(
//       "preview-handle",
//       expect.objectContaining({
//         zoom: 1,
//         offsetX: 32,
//         offsetY: 18,
//       }),
//     );
//   });


  it("uses the preview dialog place action instead of rendering a dock detail inspector", async () => {
    vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());

    await saveBlueprintDocument(createPlacementBlueprint({
      name: "详情卡放置蓝图",
      description: "从预览窗口进入放置",
    }));

    const workspace = createWorkspace();
    // AI-REMOVED 2026-11-12:
// Reason: 普通 DOM 测试不构造假 Renderer
// Trigger: REQ-048 静态预览迁移。
// Evidence: useReadonlyCanvas 固定采样；专用 Renderer 预览接口已退出。
// Replacement: renderer/blueprint-preview-manager.test.ts；真实浏览器预览验证。
// Risk: 不以 DOM 检查代替 Canvas 像素验证。
// Human Review: Required
// Original code:
// const renderStub = createBlueprintPreviewRenderStub();

    // AI-REMOVED 2026-11-12:
// Reason: 退出旧渲染接口断言；保留本用例业务结果
// Trigger: REQ-048 静态预览迁移。
// Evidence: useReadonlyCanvas 固定采样；专用 Renderer 预览接口已退出。
// Replacement: renderer/blueprint-preview-manager.test.ts；真实浏览器预览验证。
// Risk: 不以 DOM 检查代替 Canvas 像素验证。
// Human Review: Required
// Original code:
// workspace.render = renderStub.render;

    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    const appHost = createAppTestHost(workspace);

    runInAction(() => {
      appHost.internalState.runtime.activePanel = "blueprint";
    });

    await act(async () => {
      root.render(
        <>
          <LeftDock appHost={appHost} />
          <BlueprintPreviewDialog appHost={appHost} controller={appHost.blueprintPreview} />
        </>,
      );
      await flushAsyncEffects();
    });

    const visiblePanel = queryVisibleLeftDockPanel(container);
    const blueprintButton = visiblePanel?.querySelector("[data-blueprint-id]") as HTMLButtonElement | null;

    expect(blueprintButton).not.toBeNull();

    await act(async () => {
      blueprintButton?.click();
      await flushAsyncEffects();
    });

    appHost.mainCanvas.view.actions.setViewportClientRect({ left: 0, top: 0, width: 800, height: 600 });
    const previewDialog = container.querySelector('[data-dialog-key="blueprint-preview"]');
    const placeButton = previewDialog?.querySelector(
      '[data-ui-button-id="blueprint-preview-place-button"]',
    ) as HTMLButtonElement | null;

    expect(visiblePanel?.querySelector(".blueprint-detail-card")).toBeNull();
    expect(previewDialog).not.toBeNull();
    expect(placeButton).not.toBeNull();
    // AI-REMOVED 2026-11-12:
// Reason: 退出旧渲染接口断言；保留本用例业务结果
// Trigger: REQ-048 静态预览迁移。
// Evidence: useReadonlyCanvas 固定采样；专用 Renderer 预览接口已退出。
// Replacement: renderer/blueprint-preview-manager.test.ts；真实浏览器预览验证。
// Risk: 不以 DOM 检查代替 Canvas 像素验证。
// Human Review: Required
// Original code:
// expect(renderStub.mountBlueprintPreview).toHaveBeenCalledTimes(1);


    await act(async () => {
      placeButton?.click();
      await flushAsyncEffects();
    });

    expect(appHost.mainCanvas.state.activeTool).toBe("blueprint-placement");
    expect(appHost.internalState.runtime.activePanel).toBe("blueprint");
    expect(appHost.blueprintPreview.dialogState.visible).toBe(false);
  });

  it("deletes a user blueprint from the preview dialog and refreshes the list", async () => {
    vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());

    const blueprint = createPlacementBlueprint({
      name: "待删除蓝图",
      description: "从预览窗口删除",
    });

    await saveBlueprintDocument(blueprint);

    const workspace = createWorkspace();
    // AI-REMOVED 2026-11-12:
// Reason: 普通 DOM 测试不构造假 Renderer
// Trigger: REQ-048 静态预览迁移。
// Evidence: useReadonlyCanvas 固定采样；专用 Renderer 预览接口已退出。
// Replacement: renderer/blueprint-preview-manager.test.ts；真实浏览器预览验证。
// Risk: 不以 DOM 检查代替 Canvas 像素验证。
// Human Review: Required
// Original code:
// const renderStub = createBlueprintPreviewRenderStub();

    // AI-REMOVED 2026-11-12:
// Reason: 退出旧渲染接口断言；保留本用例业务结果
// Trigger: REQ-048 静态预览迁移。
// Evidence: useReadonlyCanvas 固定采样；专用 Renderer 预览接口已退出。
// Replacement: renderer/blueprint-preview-manager.test.ts；真实浏览器预览验证。
// Risk: 不以 DOM 检查代替 Canvas 像素验证。
// Human Review: Required
// Original code:
// workspace.render = renderStub.render;

    const appHost = createAppTestHost(workspace);

    runInAction(() => {
      appHost.internalState.runtime.activePanel = "blueprint";
    });

    await act(async () => {
      root.render(
        <>
          <LeftDock appHost={appHost} />
          <BlueprintPreviewDialog appHost={appHost} controller={appHost.blueprintPreview} />
        </>,
      );
      await flushAsyncEffects();
    });

    const visiblePanel = queryVisibleLeftDockPanel(container);
    const blueprintButton = visiblePanel?.querySelector(
      `[data-blueprint-id="${blueprint.blueprintId}"]`,
    ) as HTMLButtonElement | null;

    expect(blueprintButton).not.toBeNull();

    await act(async () => {
      blueprintButton?.click();
      await flushAsyncEffects();
    });

    const previewDialog = container.querySelector('[data-dialog-key="blueprint-preview"]');
    const deleteButton = previewDialog?.querySelector(
      '[data-ui-button-id="blueprint-preview-delete-button"]',
    ) as HTMLButtonElement | null;

    expect(deleteButton).not.toBeNull();

    await act(async () => {
      deleteButton?.click();
      await flushAsyncEffects();
    });

    const confirmButton = previewDialog?.querySelector(
      '[data-ui-button-id="blueprint-preview-delete-confirm-button"]',
    ) as HTMLButtonElement | null;

    expect(confirmButton).not.toBeNull();

    await act(async () => {
      confirmButton?.click();
      await flushAsyncEffects();
      await flushAsyncEffects();
    });

    expect(appHost.blueprintPreview.dialogState.visible).toBe(false);
    await expect(readBlueprintRecord(blueprint.blueprintId)).resolves.toBeNull();
    expect(visiblePanel?.querySelector(`[data-blueprint-id="${blueprint.blueprintId}"]`)).toBeNull();
  });

  it("edits a user blueprint from the preview dialog and saves it into a nested folder", async () => {
    vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());

    const targetRootFolder = await createBlueprintFolder({
      name: "生产线目录",
    });

    const targetNestedFolder = await createBlueprintFolder({
      name: "炼油支线",
      parentFolderId: targetRootFolder?.folderId,
    });

    const blueprint = createPlacementBlueprint({
      name: "待移动蓝图",
      description: "从预览窗口移动",
    });

    await saveBlueprintDocument(blueprint);
    rememberBlueprintFolder(null);

    const workspace = createWorkspace();
    // AI-REMOVED 2026-11-12:
// Reason: 普通 DOM 测试不构造假 Renderer
// Trigger: REQ-048 静态预览迁移。
// Evidence: useReadonlyCanvas 固定采样；专用 Renderer 预览接口已退出。
// Replacement: renderer/blueprint-preview-manager.test.ts；真实浏览器预览验证。
// Risk: 不以 DOM 检查代替 Canvas 像素验证。
// Human Review: Required
// Original code:
// const renderStub = createBlueprintPreviewRenderStub();

    // AI-REMOVED 2026-11-12:
// Reason: 退出旧渲染接口断言；保留本用例业务结果
// Trigger: REQ-048 静态预览迁移。
// Evidence: useReadonlyCanvas 固定采样；专用 Renderer 预览接口已退出。
// Replacement: renderer/blueprint-preview-manager.test.ts；真实浏览器预览验证。
// Risk: 不以 DOM 检查代替 Canvas 像素验证。
// Human Review: Required
// Original code:
// workspace.render = renderStub.render;

    const appHost = createAppTestHost(workspace);

    runInAction(() => {
      appHost.internalState.runtime.activePanel = "blueprint";
    });

    await act(async () => {
      root.render(
        <>
          <LeftDock appHost={appHost} />
          <BlueprintPreviewDialog appHost={appHost} controller={appHost.blueprintPreview} />
          <SaveBlueprintDialog appHost={appHost} />
        </>,
      );
      await flushAsyncEffects();
    });

    const visiblePanel = queryVisibleLeftDockPanel(container);
    const blueprintButton = visiblePanel?.querySelector(
      `[data-blueprint-id="${blueprint.blueprintId}"]`,
    ) as HTMLButtonElement | null;

    expect(blueprintButton).not.toBeNull();

    await act(async () => {
      blueprintButton?.click();
      await flushAsyncEffects();
    });

    const previewDialog = container.querySelector('[data-dialog-key="blueprint-preview"]');
    const editButton = previewDialog?.querySelector(
      '[data-ui-button-id="blueprint-preview-move-button"]',
    ) as HTMLButtonElement | null;

    expect(editButton).not.toBeNull();
    expect(editButton?.textContent?.trim()).toBe("编辑详细信息");

    await act(async () => {
      editButton?.click();
      await flushAsyncEffects();
      await flushAsyncEffects();
      await new Promise((resolve) => window.setTimeout(resolve, 0));
      await flushAsyncEffects();
    });

    const saveDialog = container.querySelector('[data-dialog-key="save-blueprint"]');
    const nameInput = saveDialog?.querySelector(".save-blueprint-input") as HTMLInputElement | null;
    const descriptionInput = saveDialog?.querySelector(".save-blueprint-textarea") as HTMLTextAreaElement | null;
    const folderBreadcrumb = saveDialog?.querySelector(
      "[data-save-blueprint-folder-breadcrumb]",
    ) as HTMLSpanElement | null;

    expect(appHost.blueprintPreview.dialogState.visible).toBe(false);
    expect(saveDialog).not.toBeNull();
    expect(nameInput?.value).toBe("待移动蓝图");
    expect(descriptionInput?.value).toBe("从预览窗口移动");
    expect(folderBreadcrumb?.textContent?.trim()).toBe("根目录");

    if (!nameInput || !descriptionInput) {
      throw new Error("Save blueprint edit dialog did not render expected controls.");
    }

    await act(async () => {
      dispatchInputEvent(nameInput, "已修改蓝图");
      dispatchInputEvent(descriptionInput, "从修改窗口保存");
    });

    const rootFolderEntry = saveDialog?.querySelector(
      `[data-save-blueprint-folder-id="${targetRootFolder?.folderId ?? ""}"]`,
    ) as HTMLButtonElement | null;

    expect(rootFolderEntry).not.toBeNull();
    expect(rootFolderEntry?.querySelector(".button-icon-image")).not.toBeNull();

    await act(async () => {
      rootFolderEntry?.click();
      await flushAsyncEffects();
      await flushAsyncEffects();
    });

    const backButton = saveDialog?.querySelector(
      '[data-ui-button-id="save-blueprint-folder-back-button"]',
    ) as HTMLButtonElement | null;

    expect(backButton).not.toBeNull();
    expect(backButton?.textContent?.trim()).toBe("");
    expect(folderBreadcrumb?.textContent?.trim()).toBe("根目录 / 生产线目录");

    const nestedFolderEntry = saveDialog?.querySelector(
      `[data-save-blueprint-folder-id="${targetNestedFolder?.folderId ?? ""}"]`,
    ) as HTMLButtonElement | null;

    expect(nestedFolderEntry).not.toBeNull();

    await act(async () => {
      nestedFolderEntry?.click();
      await flushAsyncEffects();
      await flushAsyncEffects();
    });

    expect(folderBreadcrumb?.textContent?.trim()).toBe("根目录 / … / 炼油支线");

    const saveButton = saveDialog?.querySelector(
      ".save-blueprint-primary-button",
    ) as HTMLButtonElement | null;

    expect(saveButton).not.toBeNull();
    expect(saveButton?.disabled).toBe(false);
    expect(saveButton?.textContent?.trim()).toBe("保存");

    await act(async () => {
      saveButton?.click();
      await flushAsyncEffects();
      await flushAsyncEffects();
    });

    expect(appHost.blueprintPreview.dialogState.visible).toBe(false);
    await expect(readBlueprintRecord(blueprint.blueprintId)).resolves.toMatchObject({
      name: "已修改蓝图",
      description: "从修改窗口保存",
      parentFolderId: targetNestedFolder?.folderId ?? null,
    });
    expect(readLastBlueprintFolder("没有保存历史")).toBeNull();
    expect(visiblePanel?.querySelector(`[data-blueprint-id="${blueprint.blueprintId}"]`)).toBeNull();

    const targetRootFolderButton = visiblePanel?.querySelector(
      `[data-blueprint-folder-id="${targetRootFolder?.folderId ?? ""}"]`,
    ) as HTMLButtonElement | null;

    expect(targetRootFolderButton).not.toBeNull();

    await act(async () => {
      targetRootFolderButton?.click();
      await flushAsyncEffects();
    });

    const targetNestedFolderButton = visiblePanel?.querySelector(
      `[data-blueprint-folder-id="${targetNestedFolder?.folderId ?? ""}"]`,
    ) as HTMLButtonElement | null;

    expect(targetNestedFolderButton).not.toBeNull();

    await act(async () => {
      targetNestedFolderButton?.click();
      await flushAsyncEffects();
    });

    expect(visiblePanel?.querySelector(`[data-blueprint-id="${blueprint.blueprintId}"]`)).not.toBeNull();
  });
});


describe("Base panel power bar", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);

    Object.defineProperty(window, "devicePixelRatio", {
      configurable: true,
      writable: true,
      value: 1,
    });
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
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    localStorage.clear();
    vi.unstubAllGlobals();
  });

  function switchToBasePanel() {
    const baseButton = container.querySelector(
      'button[title="基地"]',
    ) as HTMLButtonElement | null;

    expect(baseButton).not.toBeNull();
    act(() => {
      baseButton?.click();
    });
    return queryVisibleLeftDockPanel(container);
  }

  function setupWithSimulation(simulationStatus: {
    totalPowerDemand: number | null;
    currentPowerGeneration: number | null;
    isPowerOutage?: boolean;
    batteryJoules?: number;
    batteryCapacity?: number;
  } | null,
  powerMode: "real" | "infinite" = "infinite",
  ) {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const appHost = createAppTestHost(workspace);

    // 写入文档设置
    editorHost.internalDocument.setSnapshot({
      ...createDummyWorldDocument(),
      documentSettings: {
        viewport: { center: { x: 0, y: 0 }, gridSize: 1, displayRotation: 0 },
        gridSize: 1,
        showDiagnostics: false,
        powerMode,
      },
    });

    // 注入 mock simulation
    if (simulationStatus !== null) {
      const getDocumentRuntimeStatus = vi.fn(() => ({
        tickNumber: 0,
        standardTickRate: 20,
        tickRate: 20,
        totalPowerDemand: simulationStatus.totalPowerDemand,
        currentPowerGeneration: simulationStatus.currentPowerGeneration,
        isPowerOutage: simulationStatus.isPowerOutage ?? false,
        baseBatteryJoules: simulationStatus.batteryJoules ?? 0,
        baseBatteryCapacity: simulationStatus.batteryCapacity ?? 0,
      }));

      workspace.simulation = {
        state: {
          // AI-REMOVED 2026-09-12:
          // Reason: 电池测试数据改由文档运行时 Query 提供，不再放入 SimulationState.statistics。
          // Trigger: 用户确认移除 SimulationState.statistics。
          // Evidence: 上方 getDocumentRuntimeStatus 已包含 battery fields。
          // Replacement: getDocumentRuntimeStatus 测试桩。
          // Risk: Low。
          // Human Review: Required
          //
          // Original code:
          // statistics: {
          //   baseBatteryJoules: simulationStatus.batteryJoules ?? 0,
          //   baseBatteryCapacity: simulationStatus.batteryCapacity ?? 0,
          // },
        },
        queries: {
          getStatusRuntimeJson: vi.fn(() => "{}"),
          getDocumentRuntimeStatus,
          getDeviceRuntimeStatus: vi.fn(() => null),
          getPipeFluidItemId: vi.fn(() => null),
          isPipeDeviceSlotOccupied: vi.fn(() => false),
          getWarehouseStats: vi.fn(() => null),
        },
      } as unknown as NonNullable<WorkspaceContract["simulation"]>;
    }

    act(() => {
      root.render(
        <>
          <LeftToolbar appHost={appHost} />
          <LeftDock appHost={appHost} />
        </>,
      );
    });

    return { workspace, editorHost, appHost };
  }

  it("shows dash values and battery percentage in infinite power mode without simulation", () => {
    setupWithSimulation(null, "infinite");
    const basePanel = switchToBasePanel();

    expect(basePanel?.getAttribute("data-panel-id")).toBe("base");
    // 无限电力 + 无仿真 → 耗电 -- kW，发电 ∞
    expect(basePanel?.textContent).toContain("-- kW");
    expect(basePanel?.textContent).toContain("∞");
    // 无仿真数据 → 电池百分比 --%
    expect(basePanel?.querySelector(".power-bar-percent")?.textContent).toBe("--%");
    // switch 应为开启状态
    const switchButton = basePanel?.querySelector('.power-infinite-switch [role="switch"]');
    expect(switchButton?.getAttribute("aria-checked")).toBe("true");
  });

  it("shows demand / generation and battery percentage in real power mode with simulation data", () => {
    setupWithSimulation(
      { totalPowerDemand: 100, currentPowerGeneration: 200, batteryJoules: 750, batteryCapacity: 1000 },
      "real",
    );
    const basePanel = switchToBasePanel();

    // 真实电力 + 仿真数据 → 100 kW / 200 kW  75.00%
    expect(basePanel?.textContent).toContain("100 kW");
    expect(basePanel?.textContent).toContain("200 kW");
    expect(basePanel?.querySelector(".power-bar-percent")?.textContent).toBe("75.00%");
    // switch 应为关闭状态
    const switchButton = basePanel?.querySelector('.power-infinite-switch [role="switch"]');
    expect(switchButton?.getAttribute("aria-checked")).toBe("false");
  });

  it("shows --% when battery capacity is zero", () => {
    setupWithSimulation(
      { totalPowerDemand: 50, currentPowerGeneration: 100, batteryJoules: 0, batteryCapacity: 0 },
      "real",
    );
    const basePanel = switchToBasePanel();

    expect(basePanel?.querySelector(".power-bar-percent")?.textContent).toBe("--%");
  });

  it("shows -- kW for both when simulation returns null status", () => {
    // simulation 有查询但返回 null
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const appHost = createAppTestHost(workspace);

    editorHost.internalDocument.setSnapshot({
      ...createDummyWorldDocument(),
      documentSettings: {
        viewport: { center: { x: 0, y: 0 }, gridSize: 1, displayRotation: 0 },
        gridSize: 1,
        showDiagnostics: false,
        powerMode: "real",
      },
    });

    workspace.simulation = {
      state: {
        // AI-REMOVED 2026-09-12:
        // Reason: null 文档运行时状态已足以表达无电池读数，不再构造已退役 statistics。
        // Trigger: 用户确认移除 SimulationState.statistics。
        // Evidence: getDocumentRuntimeStatus 测试桩明确返回 null。
        // Replacement: queries.getDocumentRuntimeStatus。
        // Risk: Low。
        // Human Review: Required
        //
        // Original code:
        // statistics: {
        //   baseBatteryJoules: 0,
        //   baseBatteryCapacity: 0,
        // },
      },
      queries: {
        getStatusRuntimeJson: vi.fn(() => "{}"),
        getDocumentRuntimeStatus: vi.fn(() => null),
        getDeviceRuntimeStatus: vi.fn(() => null),
        getPipeFluidItemId: vi.fn(() => null),
        isPipeDeviceSlotOccupied: vi.fn(() => false),
        getWarehouseStats: vi.fn(() => null),
      },
    } as unknown as NonNullable<WorkspaceContract["simulation"]>;

    act(() => {
      root.render(
        <>
          <LeftToolbar appHost={appHost} />
          <LeftDock appHost={appHost} />
        </>,
      );
    });

    const basePanel = switchToBasePanel();

    // 真实电力但仿真返回 null → 两边都是 -- kW
    expect(basePanel?.textContent).toContain("-- kW");
    // 百分比也应该是 --
    expect(basePanel?.querySelector(".power-bar-percent")?.textContent).toBe("--%");
  });

  it("applies outage style when isPowerOutage is true in real mode", () => {
    setupWithSimulation(
      { totalPowerDemand: 150, currentPowerGeneration: 100, isPowerOutage: true },
      "real",
    );
    const basePanel = switchToBasePanel();

    // 停电状态下 .power-bar-label 应有 outage 类
    const powerLabel = basePanel?.querySelector(".power-bar-label");
    expect(powerLabel?.classList.contains("power-bar-outage")).toBe(true);
  });

  it("does not apply outage style in infinite power mode even if outage is true", () => {
    setupWithSimulation(
      { totalPowerDemand: 150, currentPowerGeneration: null, isPowerOutage: true },
      "infinite",
    );
    const basePanel = switchToBasePanel();

    const powerLabel = basePanel?.querySelector(".power-bar-label");
    expect(powerLabel?.classList.contains("power-bar-outage")).toBe(false);
  });

  it("toggles power mode from infinite to real when switch is clicked", () => {
    const { editorHost } = setupWithSimulation(
      { totalPowerDemand: 80, currentPowerGeneration: 120 },
      "infinite",
    );
    const basePanel = switchToBasePanel();

    const switchButton = basePanel?.querySelector('.power-infinite-switch [role="switch"]') as HTMLButtonElement | null;

    expect(switchButton).not.toBeNull();
    expect(switchButton?.getAttribute("aria-checked")).toBe("true");

    // 点击切换
    act(() => {
      switchButton?.click();
    });

    // 现在应变为真实电力
    expect(switchButton?.getAttribute("aria-checked")).toBe("false");
    // 确认文档设置已变更
    const doc = editorHost.document.getSnapshot();
    expect(doc.documentSettings.powerMode).toBe("real");
  });
});

async function flushAsyncEffects() {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

// AI-REMOVED 2026-11-12:
// Reason: 旧 assembler 不在生产 Registry，统一 SceneSource 必须接收真实设备
// Trigger: REQ-048 静态预览及 Canvas 所有权迁移。
// Evidence: useReadonlyCanvas 固定采样，预览 Renderer 专用接口已退出。
// Replacement: 版本化 left-dock-preview.schema7.json
// Risk: DOM 用例不证明 Canvas 像素；真实浏览器另行验证。
// Human Review: Required
// Original code:
// function createTestBlueprint(
//   overrides: Partial<ReturnType<typeof createBlueprintDocument>> = {},
// ) {
//   return createBlueprintDocument({
//     name: "蓝图样例",
//     description: "",
//     baseId: "wuling_protocol_core",
//     initialGridPoint: { x: 10, y: 12 },
//     entities: {
//       assembler_1: {
//         id: "assembler_1",
//         definitionId: "assembler",
//         position: { x: 10, y: 12 },
//         rotation: 0,
//         config: {},
//         tags: [],
//       },
//     },
//     entityOrder: ["assembler_1"],
//     slotLinks: [],
//     ...overrides,
//   });
// }
function createTestBlueprint(overrides: Partial<ReturnType<typeof createBlueprintDocument>> = {}) {
  return createBlueprintDocument({ ...loadBlueprintFromFile("src/tests/fixtures/blueprints/collections/req048/left-dock-preview.schema7.json"), blueprintId: undefined, ...overrides });
}

function createPlacementBlueprint(
  overrides: Partial<ReturnType<typeof createBlueprintDocument>> = {},
) {
  return createBlueprintDocument({
    name: "蓝图放置样例",
    description: "",
    baseId: "wuling_protocol_core",
    initialGridPoint: { x: 10, y: 10 },
    entities: {
      source: {
        id: "source",
        definitionId: "storager_1",
        position: { x: 9, y: 9 },
        rotation: 0,
        config: {},
        tags: [],
      },
      target: {
        id: "target",
        definitionId: "storager_1",
        position: { x: 12, y: 9 },
        rotation: 90,
        config: {},
        tags: [],
      },
    },
    entityOrder: ["source", "target"],
    slotLinks: [{
      id: "source-target-link",
      linkType: "share-all",
      source: {
        entityId: "source",
        storageSlotGroupId: "output",
        slotId: "output-slot",
      },
      target: {
        entityId: "target",
        storageSlotGroupId: "input",
        slotId: "input-slot",
      },
    }],
    ...overrides,
  });
}

function createFetchStub(payloads: Record<string, unknown>) {
  return vi.fn(async (input: string | URL | Request) => {
    const path = normalizeFetchPath(input);
    const payload = payloads[path];

    if (payload === undefined) {
      return {
        ok: false,
        status: 404,
        json: async () => null,
      } as Response;
    }

    return {
      ok: true,
      status: 200,
      json: async () => payload,
    } as Response;
  });
}

function normalizeFetchPath(input: string | URL | Request): string {
  if (typeof input === "string") {
    return new URL(input, "https://placeholder.local").pathname;
  }

  if (input instanceof URL) {
    return input.pathname;
  }

  return new URL(input.url, "https://placeholder.local").pathname;
}
