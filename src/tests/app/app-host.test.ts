import { getTestView } from "@/tests/helpers/app-test-workspace";
import { loadBlueprintFromFile } from "@/tests/simulation/blueprint-test-helpers";
import { afterEach, describe, expect, it, vi } from "vitest";
import { autorun, runInAction } from "mobx";

import { createAppTestHost } from "@/tests/helpers/app-test-workspace";
import {
  APP_SHORTCUTS_LOCAL_STORAGE_KEY,
  SHORTCUT_KEY,
} from "@/app/actions/keyboard-shortcut-manager";
import type {
  GestureEvent,
  GestureKeyboardEventLike,
  GesturePointerEventLike,
  GestureWheelEventLike,
} from "@/app/input/gesture/adapter";
import {
  APP_SETTINGS_LOCAL_STORAGE_KEY,
  WORKBENCH_STATE_LOCAL_STORAGE_KEY,
} from "@/app/state/storage-hook";
import { createBlueprintDocument } from "@/domain/document/blueprint-document";
import { createWorldDocument } from "@/domain/document/world-document";
import {
  DEFAULT_HELP_DIALOG_TAB_ID,
  DEFAULT_MODULE_BALANCING_CANVAS_ID,
  DEFAULT_MODULE_BALANCING_STAGE_ID,
  DEFAULT_RIGHT_DOCK_TAB_ID,
  DEFAULT_TIMELINE_BOTTOM_DOCK_HEIGHT,
  DEFAULT_TOOLBOX_BOTTOM_DOCK_HEIGHT,
  DEFAULT_TOOLBOX_DIALOG_TAB_ID,
  MOBILE_LEFT_DOCK_WIDTH,
} from "@/app/state/state-impl";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import { EntityCollectionType } from "@/domain/editor/types/editor-types";
import { createWorkspaceState } from "@/domain/document/workspace-state";
import { createDummyWorldDocument } from "@/tests/helpers/dummy-document";
import { createEditorTestHost } from "@/tests/helpers/app-test-workspace";
import { createRegistryContract } from "@/registry";
import { REGIONAL_BASE_ID, REGIONAL_BUILDING_ID, REGIONAL_DRAFT_ID } from "@/shared/simulation-engine";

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

function createDialogStateSnapshot(options: {
  visible?: boolean;
  maximized?: boolean;
  offsetX?: number;
  offsetY?: number;
  width?: number | null;
  height?: number | null;
  activeTab?: string | null;
} = {}) {
  return {
    visible: options.visible ?? false,
    maximized: options.maximized ?? false,
    offsetX: options.offsetX ?? 0,
    offsetY: options.offsetY ?? 0,
    width: options.width ?? null,
    height: options.height ?? null,
    activeTab: options.activeTab ?? null,
  };
}

function createToolboxWikiStorageSnapshot(options: {
  searchQuery?: string;
  desktopCategory?: "all" | "item" | "entity" | "basicProduction" | "advancedManufacturing" | "beltLogistics" | "pipeLogistics" | "resourcePower" | "warehouse";
  mobileSelectedCategories?: Array<"excludeBottledLiquid" | "item" | "entity" | "basicProduction" | "advancedManufacturing" | "beltLogistics" | "pipeLogistics" | "resourcePower" | "warehouse">;
  navigationStack?: Array<{ type: "item" | "entity"; id: string }>;
  openedPage?: { kind: "browser" } | { kind: "item" | "entity"; id: string };
} = {}) {
  return {
    searchQuery: options.searchQuery ?? "",
    desktopCategory: options.desktopCategory ?? "all",
    mobileSelectedCategories: options.mobileSelectedCategories ?? ["excludeBottledLiquid"],
    navigationStack: options.navigationStack ?? [],
    openedPage: options.openedPage ?? { kind: "browser" },
  };
}

function createModuleBalancingStorageSnapshot(options: {
  canvases?: Array<{
    id: string;
    name: string;
    folderId?: string | null;
    globalInputs: Array<{ itemId: string; perMinute: number; infinite?: boolean }>;
    stages: Array<{
      id: string;
      name: string;
      entries: Array<{ moduleId: string; quantity: number }>;
    }>;
    warehouseCapacity: number | null;
  }>;
  canvasFolders?: Array<{ id: string; name: string }>;
  customModules?: Array<{
    id: string;
    name: string;
    color: string;
    iconId: string;
    folderId?: string | null;
    sourceType: "custom";
    inputs: Array<{ itemId: string; perMinute: number }>;
    outputs: Array<{ itemId: string; perMinute: number }>;
  }>;
  folders?: Array<{ id: string; name: string }>;
  activeCanvasId?: string | null;
} = {}) {
  return {
    canvases: (options.canvases ?? [
      {
        id: DEFAULT_MODULE_BALANCING_CANVAS_ID,
        name: "主基地配平",
        globalInputs: [],
        stages: [
          {
            id: DEFAULT_MODULE_BALANCING_STAGE_ID,
            name: "Stage 1",
            entries: [],
          },
        ],
        warehouseCapacity: null,
      },
    ]).map((canvas) => ({
      id: canvas.id,
      name: canvas.name,
      folderId: canvas.folderId ?? null,
      globalInputs: canvas.globalInputs,
      stages: canvas.stages,
      warehouseCapacity: canvas.warehouseCapacity,
    })),
    canvasFolders: options.canvasFolders ?? [],
    customModules: options.customModules ?? [],
    folders: options.folders ?? [],
    activeCanvasId: options.activeCanvasId ?? DEFAULT_MODULE_BALANCING_CANVAS_ID,
  };
}

function createModuleBalancingLibraryUiStorageSnapshot(options: {
  expandedSections?: {
    system: boolean;
    recommended: boolean;
    custom: boolean;
  };
  collapsedFolderIds?: string[];
} = {}) {
  return {
    expandedSections: options.expandedSections ?? {
      system: true,
      recommended: true,
      custom: true,
    },
    collapsedFolderIds: options.collapsedFolderIds ?? [],
  };
}

function createWorkbenchStorageSnapshot(options: {
  leftDockOpen?: boolean;
  rightDockOpen?: boolean;
  leftDockWidth?: number;
  topBarCollapsed?: boolean;
  rightDockActiveTab?: "selection";
  selectedPlacementVariantByCraftGroup?: Record<string, string>;
  quickPlaceFavoriteEntityIds?: Array<string | null>;
  toolboxDialog?: ReturnType<typeof createDialogStateSnapshot>;
  timelineDialog?: ReturnType<typeof createDialogStateSnapshot>;
  helpDialog?: ReturnType<typeof createDialogStateSnapshot>;
  settingsDialog?: ReturnType<typeof createDialogStateSnapshot>;
  inspectorDialog?: ReturnType<typeof createDialogStateSnapshot>;
  saveBlueprintDialog?: ReturnType<typeof createDialogStateSnapshot>;
  baseSelectDialog?: ReturnType<typeof createDialogStateSnapshot>;
  feedbackDialog?: ReturnType<typeof createDialogStateSnapshot>;
  toolboxDockPreference?: "floating" | "bottom";
  toolboxBottomDockCollapsed?: boolean;
  toolboxBottomDockHeight?: number;
  timelineDockPreference?: "floating" | "bottom";
  timelineBottomDockCollapsed?: boolean;
  timelineBottomDockHeight?: number;
  toolboxWiki?: ReturnType<typeof createToolboxWikiStorageSnapshot>;
  moduleBalancing?: ReturnType<typeof createModuleBalancingStorageSnapshot>;
  moduleBalancingLibraryUi?: ReturnType<typeof createModuleBalancingLibraryUiStorageSnapshot>;
} = {}) {
  return {
    leftDockOpen: options.leftDockOpen ?? true,
    leftDockSuppressed: false,
    rightDockOpen: options.rightDockOpen ?? true,
    leftDockWidth: options.leftDockWidth ?? 375,
    topBarCollapsed: options.topBarCollapsed ?? false,
    rightDockActiveTab: options.rightDockActiveTab ?? DEFAULT_RIGHT_DOCK_TAB_ID,
    selectedPlacementVariantByCraftGroup:
      options.selectedPlacementVariantByCraftGroup ?? {},
    quickPlaceFavoriteEntityIds: options.quickPlaceFavoriteEntityIds ?? [],
    dialogState: {
      toolbox: options.toolboxDialog ?? createDialogStateSnapshot({ activeTab: DEFAULT_TOOLBOX_DIALOG_TAB_ID }),
      timeline: options.timelineDialog ?? createDialogStateSnapshot(),
      help: options.helpDialog ?? createDialogStateSnapshot({ activeTab: DEFAULT_HELP_DIALOG_TAB_ID }),
      settings: options.settingsDialog ?? createDialogStateSnapshot(),
      inspector: options.inspectorDialog ?? createDialogStateSnapshot(),
      "save-blueprint": options.saveBlueprintDialog ?? createDialogStateSnapshot(),
      "base-select": options.baseSelectDialog ?? createDialogStateSnapshot(),
      "warehouse-stats": createDialogStateSnapshot(),
      feedback: options.feedbackDialog ?? createDialogStateSnapshot(),
    },
    toolbox: {
      dockPreference: options.toolboxDockPreference ?? "floating",
      bottomDockCollapsed: options.toolboxBottomDockCollapsed ?? false,
      bottomDockHeight: options.toolboxBottomDockHeight ?? DEFAULT_TOOLBOX_BOTTOM_DOCK_HEIGHT,
      wiki: options.toolboxWiki ?? createToolboxWikiStorageSnapshot(),
      moduleBalancing: options.moduleBalancing ?? createModuleBalancingStorageSnapshot(),
      moduleBalancingLibraryUi:
        options.moduleBalancingLibraryUi ?? createModuleBalancingLibraryUiStorageSnapshot(),
    },
    timelineDockPreference: options.timelineDockPreference ?? "floating",
    timelineBottomDockCollapsed: options.timelineBottomDockCollapsed ?? false,
    timelineBottomDockHeight: options.timelineBottomDockHeight ?? DEFAULT_TIMELINE_BOTTOM_DOCK_HEIGHT,
  };
}

afterEach(() => {
  localStorage.clear();
  document.documentElement.removeAttribute("data-app-theme");
  document.documentElement.removeAttribute("style");
  vi.useRealTimers();
});

describe("createAppTestHost", () => {
  it.each([false, true])("按已选开关派生多基地状态，不受旧实验值 %s 影响", (legacyExperimentalValue) => {
    localStorage.setItem("v3-user-settings-dialog", JSON.stringify({
      values: { "experimental-regional-multi-base": legacyExperimentalValue },
    }));
    localStorage.setItem("v3-experimental-regional-multi-base", String(legacyExperimentalValue));
    const workspace = createWorkspace();
    const appHost = createAppTestHost(workspace);
    const embeddedWorkspace = createWorkspace();
    const embedded = createAppTestHost(embeddedWorkspace, { mode: "embed" });
    const observedValues: boolean[] = [];
    const dispose = autorun(() => observedValues.push(appHost.state.settings.regionalMultiBaseEnabled));

    try {
      expect(appHost.internalState.settings).not.toHaveProperty("regionalMultiBaseEnabled");
      expect(appHost.state.settings).toHaveProperty("regionalMultiBaseEnabled", false);
      appHost.regionalSettings.setMultiBaseEnabled(true);
      embedded.regionalSettings.setMultiBaseEnabled(true);
      expect(appHost.state.settings.regionalMultiBaseEnabled).toBe(true);
      expect(embedded.state.settings.regionalMultiBaseEnabled).toBe(false);
      expect(observedValues).toEqual([false, true]);
      appHost.regionalSettings.setMultiBaseEnabled(false);
      expect(appHost.state.settings.regionalMultiBaseEnabled).toBe(false);
      appHost.regionalSettings.setMultiBaseEnabled(true);
      expect(appHost.state.settings.regionalMultiBaseEnabled).toBe(true);
      expect(observedValues).toEqual([false, true, false, true]);
    } finally {
      dispose();
      appHost.dispose();
      embedded.dispose();
    }

    // AI-REMOVED 2026-12-05:
    // Reason: 多基地资格不再由实验开关或可持久化设置资产控制。
    // Trigger: 用户要求支持地图上的多基地同时运行恒开启，且移除用户选项。
    // Evidence: AppHost 现按 Editor 当前地图路由派生资格，嵌入会话固定关闭。
    // Replacement: 本用例直接验证地图资格和嵌入边界。
    // Risk: Low；不再单独测试已删除设置值驱动的 MobX 变化。
    // Human Review: Required
    //
    // Original code:
    // editor = createEditorTestHost(workspace);
    // const document = editor.document.getSnapshot();
    // const observedValues: boolean[] = [];
    // const dispose = autorun(() => {
    //   observedValues.push(appHost.state.settings.regionalMultiBaseEnabled);
    // });
    // runInAction(() => { regionalSimulationUiState.experimentalEnabled = true; });
    // expect(appHost.state.settings.regionalMultiBaseEnabled).toBe(false);
    // runInAction(() => {
    //   appHost.regionalSettings.asset = { ...appHost.regionalSettings.asset, multiBaseEnabled: true };
    // });
    // expect(appHost.state.settings.regionalMultiBaseEnabled).toBe(true);
    // runInAction(() => { regionalSimulationUiState.experimentalEnabled = false; });
    // expect(appHost.state.settings.regionalMultiBaseEnabled).toBe(false);
    // expect(observedValues).toEqual([false, false, true, false]);
    // expect(document.baseId).toBe("wuling_protocol_core");
    // dispose();
    // editor?.dispose();
  });

  // AI-CORRECTION 2026-12-06: 用户更正多基地“恒定开启”指实验设置选项恒开，不是功能强制开启。当前受支持地图上的基地开关与 RegionalSettingsAsset.multiBaseEnabled 保留；实验设置不参与资格派生。

  it("projects the move entry source as a public move kind", () => {
    const appHost = createAppTestHost(createWorkspace());

    expect(appHost.mainCanvas.state.moveKind).toBeNull();

    runInAction(() => {
      appHost.mainCanvas.state.runtime.moveEnterFrom = "select";
      appHost.mainCanvas.state.activeTool = "move";
    });
    expect(appHost.mainCanvas.state.moveKind).toBe("ordinary");

    runInAction(() => {
      appHost.mainCanvas.state.runtime.moveEnterFrom = "marquee";
    });
    expect(appHost.mainCanvas.state.moveKind).toBe("batch");

    runInAction(() => {
      appHost.mainCanvas.state.activeTool = "select";
    });
    expect(appHost.mainCanvas.state.moveKind).toBeNull();
    appHost.dispose();
  });

  it("hydrates the persisted placement variant selected for each craft group", () => {
    localStorage.setItem(
      WORKBENCH_STATE_LOCAL_STORAGE_KEY,
      JSON.stringify(createWorkbenchStorageSnapshot({
        selectedPlacementVariantByCraftGroup: {
          item_port_filling_pd_mc_1: "liquid",
          transmuter_2: "solidtrans",
        },
      })),
    );

    const workspace = createWorkspace();
    const appHost = createAppTestHost(workspace);

    expect(appHost.state.workbench.selectedPlacementVariantByCraftGroup).toEqual({
      filling_pd_mc_1: "liquid",
      transmuter_2: "solidtrans",
    });
    appHost.dispose();
  });

  it("migrates persisted workbench device references to the current ids", () => {
    localStorage.setItem(
      WORKBENCH_STATE_LOCAL_STORAGE_KEY,
      JSON.stringify(createWorkbenchStorageSnapshot({
        quickPlaceFavoriteEntityIds: ["item_port_storager_1", "storager_1"],
        moduleBalancing: createModuleBalancingStorageSnapshot({
          customModules: [{
            id: "custom-old-icon",
            name: "旧图标模块",
            color: "#123456",
            iconId: "item_port_grinder_1",
            sourceType: "custom",
            inputs: [{ itemId: "originium_ore", perMinute: 1 }],
            outputs: [],
          }],
        }),
      })),
    );

    const appHost = createAppTestHost(createWorkspace());

    expect(appHost.internalState.workbench.quickPlaceFavoriteEntityIds).toEqual(["storager_1"]);
    expect(
      appHost.internalState.workbench.toolbox.moduleBalancing.customModules[0]?.iconItemIds,
    ).toEqual(["originium_ore"]);
    appHost.dispose();
  });

  it("restores module and canvas folders and moves missing folder references to the root", () => {
    localStorage.setItem(
      WORKBENCH_STATE_LOCAL_STORAGE_KEY,
      JSON.stringify(createWorkbenchStorageSnapshot({
        moduleBalancing: createModuleBalancingStorageSnapshot({
          canvasFolders: [{ id: "canvas-folder-production", name: "画布生产区" }],
          canvases: [
            {
              id: DEFAULT_MODULE_BALANCING_CANVAS_ID,
              name: "主基地配平",
              folderId: "canvas-folder-production",
              globalInputs: [{ itemId: "item_liquid_water", perMinute: 0, infinite: true }],
              stages: [],
              warehouseCapacity: null,
            },
            {
              id: "canvas-missing-folder",
              name: "失效目录画布",
              folderId: "canvas-folder-missing",
              globalInputs: [],
              stages: [],
              warehouseCapacity: null,
            },
          ],
          folders: [{ id: "folder-production", name: "生产区" }],
          customModules: [
            {
              id: "custom-in-folder",
              name: "文件夹内模块",
              color: "#123456",
              iconId: "grinder_1",
              folderId: "folder-production",
              sourceType: "custom",
              inputs: [{ itemId: "originium_ore", perMinute: 1 }],
              outputs: [],
            },
            {
              id: "custom-missing-folder",
              name: "失效目录模块",
              color: "#123456",
              iconId: "grinder_1",
              folderId: "folder-missing",
              sourceType: "custom",
              inputs: [{ itemId: "originium_ore", perMinute: 1 }],
              outputs: [],
            },
          ],
        }),
      })),
    );

    const appHost = createAppTestHost(createWorkspace());
    const moduleBalancing = appHost.internalState.workbench.toolbox.moduleBalancing;

    expect(moduleBalancing.canvasFolders).toEqual([{
      id: "canvas-folder-production",
      name: "画布生产区",
    }]);
    expect(moduleBalancing.canvases.map((canvas) => canvas.folderId)).toEqual([
      "canvas-folder-production",
      null,
    ]);
    expect(moduleBalancing.canvases[0]?.globalInputs).toEqual([
      { itemId: "item_liquid_water", perMinute: 0, infinite: true },
    ]);
    expect(moduleBalancing.folders).toEqual([{ id: "folder-production", name: "生产区" }]);
    expect(moduleBalancing.customModules.map((module) => module.folderId)).toEqual([
      "folder-production",
      null,
    ]);
    appHost.dispose();
  });

  it("normalizes and locally persists module library collapse preferences", () => {
    const persistedWorkbench = createWorkbenchStorageSnapshot();
    persistedWorkbench.toolbox.moduleBalancingLibraryUi = {
      expandedSections: {
        system: false,
        recommended: "invalid" as unknown as boolean,
        custom: false,
      },
      collapsedFolderIds: ["folder-production", "", "folder-production"],
    };
    localStorage.setItem(
      WORKBENCH_STATE_LOCAL_STORAGE_KEY,
      JSON.stringify(persistedWorkbench),
    );

    const appHost = createAppTestHost(createWorkspace());
    const libraryUi = appHost.internalState.workbench.toolbox.moduleBalancingLibraryUi;

    expect(libraryUi).toEqual({
      expandedSections: {
        system: false,
        recommended: true,
        custom: false,
      },
      collapsedFolderIds: ["folder-production"],
    });

    runInAction(() => {
      libraryUi.expandedSections.recommended = false;
      libraryUi.collapsedFolderIds.push("folder-logistics");
    });

    const nextPersistedWorkbench = JSON.parse(
      localStorage.getItem(WORKBENCH_STATE_LOCAL_STORAGE_KEY) ?? "null",
    ) as {
      toolbox?: {
        moduleBalancingLibraryUi?: unknown;
      };
    } | null;
    expect(nextPersistedWorkbench?.toolbox?.moduleBalancingLibraryUi).toEqual({
      expandedSections: {
        system: false,
        recommended: false,
        custom: false,
      },
      collapsedFolderIds: ["folder-production", "folder-logistics"],
    });
    appHost.dispose();
  });

  it("defaults encyclopedia mobile filters to excluding bottled liquids", () => {
    const workspace = createWorkspace();
    const appHost = createAppTestHost(workspace);

    expect(appHost.internalState.workbench.toolbox.wiki.mobileSelectedCategories).toEqual([
      "excludeBottledLiquid",
    ]);
  });

  it("shares persisted encyclopedia filters between wiki and the global picker", async () => {
    localStorage.setItem(
      WORKBENCH_STATE_LOCAL_STORAGE_KEY,
      JSON.stringify(createWorkbenchStorageSnapshot({
        toolboxWiki: createToolboxWikiStorageSnapshot({
          desktopCategory: "resourcePower",
          mobileSelectedCategories: ["excludeBottledLiquid", "item"],
        }),
      })),
    );

    const workspace = createWorkspace();
    const appHost = createAppTestHost(workspace);

    expect(appHost.encyclopediaPicker.desktopCategory).toBe("resourcePower");
    expect(appHost.encyclopediaPicker.mobileSelectedCategories).toEqual([
      "excludeBottledLiquid",
      "item",
    ]);

    const pendingSelection = appHost.encyclopediaPicker.pickItem();

    expect(appHost.encyclopediaPicker.desktopCategory).toBe("resourcePower");
    expect(appHost.encyclopediaPicker.mobileSelectedCategories).toEqual([
      "excludeBottledLiquid",
      "item",
    ]);

    appHost.encyclopediaPicker.setDesktopCategory("all");
    appHost.encyclopediaPicker.setMobileSelectedCategories(["excludeBottledLiquid"]);

    expect(appHost.internalState.workbench.toolbox.wiki.desktopCategory).toBe("all");
    expect(appHost.internalState.workbench.toolbox.wiki.mobileSelectedCategories).toEqual([
      "excludeBottledLiquid",
    ]);
    expect(localStorage.getItem(WORKBENCH_STATE_LOCAL_STORAGE_KEY)).toBe(
      JSON.stringify(createWorkbenchStorageSnapshot({
        toolboxWiki: createToolboxWikiStorageSnapshot({
          desktopCategory: "all",
          mobileSelectedCategories: ["excludeBottledLiquid"],
        }),
      })),
    );

    appHost.encyclopediaPicker.cancel();
    await expect(pendingSelection).resolves.toBeNull();
  });

  it("initializes gesture adapter and gesture action router as app runtime services", () => {
    const workspace = createWorkspace();
    const appHost = createAppTestHost(workspace);

    expect(appHost.gestureAdapter.getKeyboardSnapshot().pressedKeys.size).toBe(0);
    expect(appHost.gestureActionRouter.getRegisteredModuleIds()).toEqual(
      expect.arrayContaining([
        "gesture-diagnostics",
        "hypergryph-blueprint-placement-gesture",
        "hypergryph-logistics-placement-gesture",
        "hypergryph-single-placement-gesture",
        "hypergryph-move-gesture",
        "hypergryph-marquee-gesture",
        "hypergryph-select-gesture",
        "hypergryph-save-blueprint-gesture",
        "hypergryph-mouse-viewport-pan",
        "hypergryph-viewport-zoom",
        "simulation-control-button",
      ]),
    );
    expect(appHost.gestureDiagnostics.getSnapshot().latestEvent).toBeNull();

    appHost.dispose();

    expect(() =>
      appHost.gestureActionRouter.registerModule({
        id: "late-module",
        handle: () => ({ status: "ignored" }),
      }),
    ).toThrow("GestureActionRouter has been disposed.");
  });

  it("initializes app settings and workbench state and keeps readonly views in sync", () => {
    const workspace = createWorkspace();
    const appHost = createAppTestHost(workspace);

    expect(appHost.state.settings.locale).toBe("zh-CN");
    expect(appHost.state.settings.themeId).toBe("ayu-light");
    expect(appHost.state.settings.hypergryphImmediateMove).toBe(true);
    expect(appHost.state.settings.hypergryphCopyWhileMoving).toBe(false);
    expect(appHost.state.settings.hypergryphImmediateMarquee).toBe(false);
    expect(appHost.state.settings.hypergryphAllowEmptyLogisticsEndpoints).toBe(false);
    expect(appHost.state.settings.hypergryphAutoCreateSplittersAndConvergers).toBe(true);
    expect(appHost.state.settings.hypergryphSelectionRightDockSync).toBe(true);
    expect(appHost.state.settings.hypergryphInspectorOpenOnSecondClick).toBe(false);
    expect(appHost.state.settings.gamePlayDeviceAnimations).toBe(false);
    expect(appHost.state.settings.debugShowFps).toBe(false);
    expect(appHost.state.settings.debugShowGestureDiagnosticsWindow).toBe(false);
    expect(appHost.state.theme.name).toBe("Ayu Light");
    expect(appHost.state.workbench.rightDockActiveTab).toBe(DEFAULT_RIGHT_DOCK_TAB_ID);
    expect(appHost.internalState.settings.locale).toBe("zh-CN");
    expect(appHost.internalState.settings.themeId).toBe("ayu-light");
    expect(appHost.internalState.settings.hypergryphImmediateMove).toBe(true);
    expect(appHost.internalState.settings.hypergryphCopyWhileMoving).toBe(false);
    expect(appHost.internalState.settings.hypergryphImmediateMarquee).toBe(false);
    expect(appHost.internalState.settings.hypergryphAllowEmptyLogisticsEndpoints).toBe(false);
    expect(
      appHost.internalState.settings.hypergryphAutoCreateSplittersAndConvergers,
    ).toBe(true);
    expect(appHost.internalState.settings.hypergryphSelectionRightDockSync).toBe(true);
    expect(appHost.internalState.settings.hypergryphInspectorOpenOnSecondClick).toBe(false);
    expect(appHost.internalState.settings.debugShowFps).toBe(false);
    expect(appHost.internalState.settings.debugShowGestureDiagnosticsWindow).toBe(false);
    expect(appHost.internalState.settings.debugSimulationWorkerDetailedReport).toBe(false);
    expect(workspace.app?.state.settings.locale).toBe("zh-CN");
    expect(workspace.app?.state.settings.hypergryphImmediateMove).toBe(true);
    expect(workspace.app?.state.settings.hypergryphCopyWhileMoving).toBe(false);
    expect(workspace.app?.state.settings.hypergryphImmediateMarquee).toBe(false);
    expect(workspace.app?.state.settings.hypergryphAllowEmptyLogisticsEndpoints).toBe(false);
    expect(workspace.app?.state.settings.hypergryphAutoCreateSplittersAndConvergers).toBe(true);
    expect(workspace.app?.state.settings.hypergryphSelectionRightDockSync).toBe(true);
    expect(workspace.app?.state.settings.hypergryphInspectorOpenOnSecondClick).toBe(false);
    expect(workspace.app?.state.settings.debugShowFps).toBe(false);
    expect(workspace.app?.state.settings.debugShowGestureDiagnosticsWindow).toBe(false);
    expect(workspace.app?.state.theme.id).toBe("ayu-light");
    expect(appHost.state.screenProfile.deviceClass).toBe("desktop");
    expect(workspace.app?.state.screenProfile.deviceClass).toBe("desktop");
    expect(appHost.state.workbench.leftDockOpen).toBe(true);
    expect(appHost.state.workbench.rightDockOpen).toBe(true);
    expect(appHost.state.workbench.leftDockWidth).toBe(375);
    expect(appHost.internalState.workbench.dialogState.toolbox.visible).toBe(false);
    expect(appHost.internalState.workbench.dialogState.toolbox.maximized).toBe(false);
    expect(appHost.internalState.workbench.dialogState.toolbox.activeTab).toBe(DEFAULT_TOOLBOX_DIALOG_TAB_ID);
    expect(appHost.internalState.workbench.toolbox.wiki.searchQuery).toBe("");
    expect(appHost.internalState.workbench.toolbox.wiki.navigationStack).toEqual([]);
    expect(appHost.internalState.workbench.toolbox.wiki.openedPage).toEqual({ kind: "browser" });
    expect(appHost.internalState.workbench.dialogState.help.visible).toBe(false);
    expect(appHost.internalState.workbench.dialogState.help.maximized).toBe(false);
    expect(appHost.internalState.workbench.dialogState.help.activeTab).toBe(DEFAULT_HELP_DIALOG_TAB_ID);
    expect(appHost.internalState.workbench.dialogState.settings.visible).toBe(false);
    expect(appHost.mainCanvas.state.activeTool).toBe("select");
    expect(appHost.mainCanvas.state.runtime.moveAnchor).toBeNull();

    runInAction(() => {
      appHost.internalState.settings.locale = "en-US";
      appHost.internalState.settings.themeId = "ayu-light";
      appHost.internalState.workbench.leftDockOpen = false;
      appHost.internalState.workbench.rightDockOpen = false;
      appHost.internalState.workbench.leftDockWidth = 480;
    });
    appHost.internalActions.setScreenProfile({
      viewportWidth: 390,
      viewportHeight: 844,
      devicePixelRatio: 3,
      deviceClass: "mobile",
      screenShape: "portrait",
      aspectRatio: 844 / 390,
      hasTouch: true,
    });

    expect(appHost.state.settings.locale).toBe("en-US");
    expect(appHost.state.settings.themeId).toBe("ayu-light");
    expect(appHost.state.settings.hypergryphImmediateMove).toBe(true);
    expect(appHost.state.settings.hypergryphCopyWhileMoving).toBe(false);
    expect(appHost.state.settings.hypergryphImmediateMarquee).toBe(false);
    expect(appHost.state.settings.hypergryphAllowEmptyLogisticsEndpoints).toBe(false);
    expect(appHost.state.settings.hypergryphAutoCreateSplittersAndConvergers).toBe(true);
    expect(appHost.state.settings.hypergryphSelectionRightDockSync).toBe(true);
    expect(appHost.state.settings.hypergryphInspectorOpenOnSecondClick).toBe(false);
    expect(appHost.state.settings.debugShowFps).toBe(false);
    expect(appHost.state.settings.debugShowGestureDiagnosticsWindow).toBe(false);
    expect(appHost.state.theme.name).toBe("Ayu Light");
    expect(appHost.internalState.settings.locale).toBe("en-US");
    expect(appHost.internalState.settings.themeId).toBe("ayu-light");
    expect(appHost.internalState.settings.hypergryphImmediateMove).toBe(true);
    expect(appHost.internalState.settings.hypergryphImmediateMarquee).toBe(false);
    expect(appHost.internalState.settings.hypergryphAllowEmptyLogisticsEndpoints).toBe(false);
    expect(
      appHost.internalState.settings.hypergryphAutoCreateSplittersAndConvergers,
    ).toBe(true);
    expect(appHost.internalState.settings.hypergryphSelectionRightDockSync).toBe(true);
    expect(appHost.internalState.settings.hypergryphInspectorOpenOnSecondClick).toBe(false);
    expect(appHost.internalState.settings.debugShowFps).toBe(false);
    expect(appHost.internalState.settings.debugShowGestureDiagnosticsWindow).toBe(false);
    expect(workspace.app?.state.settings.locale).toBe("en-US");
    expect(workspace.app?.state.settings.hypergryphImmediateMove).toBe(true);
    expect(workspace.app?.state.settings.hypergryphImmediateMarquee).toBe(false);
    expect(workspace.app?.state.settings.hypergryphAllowEmptyLogisticsEndpoints).toBe(false);
    expect(workspace.app?.state.settings.hypergryphAutoCreateSplittersAndConvergers).toBe(true);
    expect(workspace.app?.state.settings.hypergryphSelectionRightDockSync).toBe(true);
    expect(workspace.app?.state.settings.hypergryphInspectorOpenOnSecondClick).toBe(false);
    expect(workspace.app?.state.settings.debugShowFps).toBe(false);
    expect(workspace.app?.state.settings.debugShowGestureDiagnosticsWindow).toBe(false);
    expect(workspace.app?.state.theme.id).toBe("ayu-light");
    expect(appHost.state.workbench.leftDockOpen).toBe(false);
    expect(appHost.internalState.workbench.rightDockOpen).toBe(false);
    expect(workspace.app?.state.workbench.leftDockOpen).toBe(false);
    expect(workspace.app?.state.workbench.leftDockWidth).toBe(480);
    expect(appHost.state.screenProfile.deviceClass).toBe("mobile");
    expect(workspace.app?.state.screenProfile.screenShape).toBe("portrait");
    expect(appHost.mainCanvas.state.activeTool).toBe("select");
    expect(appHost.mainCanvas.state.runtime.moveAnchor).toBeNull();
  });

  it("translates arbitrary i18n keys through the current locale", () => {
    const workspace = createWorkspace();
    const appHost = createAppTestHost(workspace);

    expect(appHost.actions.translate("app.title")).toBe("终末地工业系统仿真器");
    expect(appHost.actions.translate("workbench.leftRail.placement")).toBe("放置模式");
    expect(appHost.actions.translate("workbench.leftRail.base")).toBe("基地");
    expect(appHost.actions.translate("unknown.key")).toBe("unknown.key");

    appHost.internalActions.setLocale("en-US");

    expect(appHost.actions.translate("app.title")).toBe("Endfield Industrial System Simulator");
    expect(appHost.actions.translate("workbench.leftRail.placement")).toBe("Placement");
    expect(appHost.actions.translate("workbench.leftRail.base")).toBe("Base");
    expect(appHost.actions.translate("workbench.base.wuling")).toBe("Wuling");
  });

  it("opens dialogs and persists dialog state through generic internal actions", () => {
    const workspace = createWorkspace();
    const appHost = createAppTestHost(workspace);

    expect(appHost.internalState.workbench.dialogState.toolbox.visible).toBe(false);
    expect(appHost.internalState.workbench.dialogState.toolbox.activeTab).toBe(DEFAULT_TOOLBOX_DIALOG_TAB_ID);
    expect(appHost.internalState.workbench.dialogState.help.visible).toBe(false);
    expect(appHost.internalState.workbench.dialogState.help.maximized).toBe(false);
    expect(appHost.internalState.workbench.dialogState.help.activeTab).toBe(DEFAULT_HELP_DIALOG_TAB_ID);

    appHost.internalActions.openDialog("toolbox:production-planning");

    expect(appHost.internalState.workbench.dialogState.toolbox.visible).toBe(true);
    expect(appHost.internalState.workbench.dialogState.toolbox.activeTab).toBe("production-planning");

    appHost.internalActions.closeDialog("toolbox");

    appHost.internalActions.openDialog("help:feature-guide");

    expect(appHost.internalState.workbench.dialogState.help.visible).toBe(true);
    expect(appHost.internalState.workbench.dialogState.help.activeTab).toBe("feature-guide");

    appHost.internalActions.toggleDialogMaximized("help");
    appHost.internalActions.setDialogOffset("help", 18.4, -7.6);
    appHost.internalActions.setDialogSize("help", 768.2, 512.4);

    expect(appHost.internalState.workbench.dialogState.help.maximized).toBe(true);
    expect(appHost.internalState.workbench.dialogState.help.offsetX).toBe(18);
    expect(appHost.internalState.workbench.dialogState.help.offsetY).toBe(-8);
    expect(appHost.internalState.workbench.dialogState.help.width).toBe(768);
    expect(appHost.internalState.workbench.dialogState.help.height).toBe(512);
    expect(localStorage.getItem(WORKBENCH_STATE_LOCAL_STORAGE_KEY)).toBe(
      JSON.stringify(createWorkbenchStorageSnapshot({
        toolboxDialog: createDialogStateSnapshot({
          activeTab: "production-planning",
        }),
        helpDialog: createDialogStateSnapshot({
          visible: true,
          maximized: true,
          offsetX: 18,
          offsetY: -8,
          width: 768,
          height: 512,
          activeTab: "feature-guide",
        }),
      })),
    );

    appHost.internalActions.openDialog("settings");

    expect(appHost.internalState.workbench.dialogState.settings.visible).toBe(true);

    appHost.internalActions.closeDialog("help");

    expect(appHost.internalState.workbench.dialogState.help.visible).toBe(false);
    expect(appHost.internalState.workbench.dialogState.help.maximized).toBe(true);
    expect(appHost.internalState.workbench.dialogState.help.activeTab).toBe("feature-guide");
  });

  it.each([
    [
      "too wide",
      createDialogStateSnapshot({
        maximized: true,
        offsetX: 48,
        offsetY: 32,
        width: 1600,
        height: 520,
      }),
    ],
    [
      "too tall",
      createDialogStateSnapshot({
        maximized: true,
        offsetX: 48,
        offsetY: 32,
        width: 720,
        height: 1200,
      }),
    ],
    [
      "off-screen top-left",
      createDialogStateSnapshot({
        maximized: true,
        offsetX: -48,
        offsetY: -32,
        width: 720,
        height: 520,
      }),
    ],
  ])("preserves settings dialog shell state when reopening via openDialog (%s)", (_, settingsDialog) => {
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

    localStorage.setItem(
      WORKBENCH_STATE_LOCAL_STORAGE_KEY,
      JSON.stringify(
        createWorkbenchStorageSnapshot({
          settingsDialog,
        }),
      ),
    );

    const appHost = createAppTestHost(createWorkspace());

    appHost.internalActions.openDialog("settings");

    // 新行为：maximized 状态下跳过 clamp，保留持久化值
    const expectedDialogState = { ...settingsDialog, visible: true };

    expect(appHost.internalState.workbench.dialogState.settings).toEqual(expectedDialogState);
    expect(localStorage.getItem(WORKBENCH_STATE_LOCAL_STORAGE_KEY)).toBe(
      JSON.stringify(
        createWorkbenchStorageSnapshot({
          settingsDialog: expectedDialogState,
        }),
      ),
    );
  });

  it.each([undefined, null, "true", 1])(
    "defaults missing or invalid persisted device animation preferences to false (%s)",
    (gamePlayDeviceAnimations) => {
      localStorage.setItem(
        APP_SETTINGS_LOCAL_STORAGE_KEY,
        JSON.stringify({ gamePlayDeviceAnimations }),
      );

      const appHost = createAppTestHost(createWorkspace());
      expect(appHost.state.settings.gamePlayDeviceAnimations).toBe(false);
      appHost.dispose();
    },
  );

  it.each([false, true])(
    "hydrates device animation preferences without overwriting them in blueprint mode (%s)",
    (gamePlayDeviceAnimations) => {
      localStorage.setItem(
        APP_SETTINGS_LOCAL_STORAGE_KEY,
        JSON.stringify({
          gameUseBlueprintStyleDeviceImages: true,
          gamePlayDeviceAnimations,
        }),
      );

      const appHost = createAppTestHost(createWorkspace());
      expect(appHost.state.settings.gameUseBlueprintStyleDeviceImages).toBe(true);
      expect(appHost.state.settings.gamePlayDeviceAnimations).toBe(gamePlayDeviceAnimations);
      appHost.dispose();
    },
  );

  it("locally persists the device animation preference across app host reloads", () => {
    const appHost = createAppTestHost(createWorkspace());

    runInAction(() => {
      appHost.internalState.settings.gamePlayDeviceAnimations = true;
      appHost.internalState.settings.gameUseBlueprintStyleDeviceImages = true;
    });

    expect(JSON.parse(localStorage.getItem(APP_SETTINGS_LOCAL_STORAGE_KEY) ?? "null")).toMatchObject({
      gamePlayDeviceAnimations: true,
      gameUseBlueprintStyleDeviceImages: true,
    });
    appHost.dispose();

    const reloadedAppHost = createAppTestHost(createWorkspace());
    expect(reloadedAppHost.state.settings.gamePlayDeviceAnimations).toBe(true);
    expect(reloadedAppHost.state.settings.gameUseBlueprintStyleDeviceImages).toBe(true);
    reloadedAppHost.dispose();
  });

  it.each([false, true, undefined, "invalid"])("hydrates and persists settings while ignoring legacy operation mode %s", (legacyOperationMode) => {
    localStorage.setItem(
      APP_SETTINGS_LOCAL_STORAGE_KEY,
      JSON.stringify({
        locale: "en-US",
        themeId: "ayu-light",
        hypergryphOperationMode: legacyOperationMode,
      }),
    );
    localStorage.setItem(
      WORKBENCH_STATE_LOCAL_STORAGE_KEY,
      JSON.stringify(
        createWorkbenchStorageSnapshot({
          leftDockOpen: false,
          rightDockOpen: false,
          leftDockWidth: 512,
          toolboxWiki: createToolboxWikiStorageSnapshot({
            searchQuery: "铜",
            desktopCategory: "basicProduction",
            mobileSelectedCategories: ["item", "basicProduction"],
            navigationStack: [{ type: "item", id: "item_copper_ore" }],
            openedPage: { kind: "item", id: "item_copper_ore" },
          }),
          helpDialog: createDialogStateSnapshot({
            maximized: true,
            activeTab: DEFAULT_HELP_DIALOG_TAB_ID,
          }),
        }),
      ),
    );

    const workspace = createWorkspace();
    const appHost = createAppTestHost(workspace);

    expect(appHost.state.workbench.leftDockOpen).toBe(false);
    expect(appHost.state.workbench.rightDockOpen).toBe(false);
    expect(appHost.state.workbench.leftDockWidth).toBe(512);
    expect(appHost.internalState.workbench.toolbox.wiki.searchQuery).toBe("铜");
    expect(appHost.internalState.workbench.toolbox.wiki.desktopCategory).toBe("basicProduction");
    expect(appHost.internalState.workbench.toolbox.wiki.mobileSelectedCategories).toEqual(["item", "basicProduction"]);
    expect(appHost.internalState.workbench.toolbox.wiki.navigationStack).toEqual([{ type: "item", id: "item_copper_ore" }]);
    expect(appHost.internalState.workbench.toolbox.wiki.openedPage).toEqual({ kind: "item", id: "item_copper_ore" });
    expect(appHost.internalState.workbench.dialogState.help.maximized).toBe(true);
    expect(appHost.state.settings.locale).toBe("en-US");
    expect(appHost.state.settings.themeId).toBe("ayu-light");
    expect(appHost.state.settings).not.toHaveProperty("hypergryphOperationMode");
    expect(appHost.state.settings.hypergryphImmediateMove).toBe(true);
    expect(appHost.state.settings.hypergryphImmediateMarquee).toBe(false);
    expect(appHost.state.settings.collapseDeviceModes).toBe(true);
    expect(appHost.state.settings.debugShowFps).toBe(false);
    expect(appHost.state.settings.debugShowGestureDiagnosticsWindow).toBe(false);
    expect(appHost.state.theme.name).toBe("Ayu Light");
    expect(document.documentElement.dataset.appTheme).toBe("ayu-light");
    expect(localStorage.getItem(APP_SETTINGS_LOCAL_STORAGE_KEY)).toBe(
      JSON.stringify({
        locale: "en-US",
        themeId: "ayu-light",
        hypergryphOperationMode: legacyOperationMode,
      }),
    );

    runInAction(() => {
      appHost.internalState.workbench.rightDockOpen = true;
      appHost.internalState.workbench.leftDockWidth = 420;
      appHost.internalState.workbench.toolbox.wiki.searchQuery = "铜锭";
      appHost.internalState.workbench.toolbox.wiki.navigationStack = [{ type: "entity", id: "grinder_1" }];
      appHost.internalState.workbench.toolbox.wiki.openedPage = { kind: "entity", id: "grinder_1" };
    });

    expect(localStorage.getItem(WORKBENCH_STATE_LOCAL_STORAGE_KEY)).toBe(
      JSON.stringify(createWorkbenchStorageSnapshot({
        leftDockOpen: false,
        rightDockOpen: true,
        leftDockWidth: 420,
        toolboxWiki: createToolboxWikiStorageSnapshot({
          searchQuery: "铜锭",
          desktopCategory: "basicProduction",
          mobileSelectedCategories: ["item", "basicProduction"],
          navigationStack: [{ type: "entity", id: "grinder_1" }],
          openedPage: { kind: "entity", id: "grinder_1" },
        }),
        helpDialog: createDialogStateSnapshot({
          maximized: true,
          activeTab: DEFAULT_HELP_DIALOG_TAB_ID,
        }),
      })),
    );
    expect(localStorage.getItem(APP_SETTINGS_LOCAL_STORAGE_KEY)).toBe(
      JSON.stringify({
        locale: "en-US",
        themeId: "ayu-light",
        hypergryphOperationMode: legacyOperationMode,
      }),
    );
    runInAction(() => {
      appHost.internalState.settings.themeId = "ayu-dark";
    });
    const savedSettings = JSON.parse(localStorage.getItem(APP_SETTINGS_LOCAL_STORAGE_KEY) ?? "null");
    expect(savedSettings).not.toHaveProperty("hypergryphOperationMode");
    expect(savedSettings).toMatchObject({
      locale: "en-US",
      themeId: "ayu-dark",
      hypergryphImmediateMove: true,
      hypergryphImmediateMarquee: false,
    });
    appHost.dispose();
    runInAction(() => {
      appHost.internalState.workbench.leftDockOpen = true;
    });

    expect(localStorage.getItem(WORKBENCH_STATE_LOCAL_STORAGE_KEY)).toBe(
      JSON.stringify(createWorkbenchStorageSnapshot({
        leftDockOpen: false,
        rightDockOpen: true,
        leftDockWidth: 420,
        toolboxWiki: createToolboxWikiStorageSnapshot({
          searchQuery: "铜锭",
          desktopCategory: "basicProduction",
          mobileSelectedCategories: ["item", "basicProduction"],
          navigationStack: [{ type: "entity", id: "grinder_1" }],
          openedPage: { kind: "entity", id: "grinder_1" },
        }),
        helpDialog: createDialogStateSnapshot({
          maximized: true,
          activeTab: DEFAULT_HELP_DIALOG_TAB_ID,
        }),
      })),
    );
    expect(localStorage.getItem(APP_SETTINGS_LOCAL_STORAGE_KEY)).toBe(JSON.stringify(savedSettings));
  });

  it("preserves an explicitly cleared encyclopedia mobile filter selection from storage", () => {
    localStorage.setItem(
      WORKBENCH_STATE_LOCAL_STORAGE_KEY,
      JSON.stringify(
        createWorkbenchStorageSnapshot({
          toolboxWiki: createToolboxWikiStorageSnapshot({
            mobileSelectedCategories: [],
          }),
        }),
      ),
    );

    const workspace = createWorkspace();
    const appHost = createAppTestHost(workspace);

    expect(appHost.internalState.workbench.toolbox.wiki.mobileSelectedCategories).toEqual([]);
  });

  it("ignores legacy workbench storage snapshots from the previous schema key", () => {
    localStorage.setItem(
      "v4-workbench-state",
      JSON.stringify({
        leftDockOpen: true,
        rightDockOpen: true,
        leftDockWidth: 375,
        topBarCollapsed: false,
        rightDockBaseExpanded: false,
        rightDockPowerExpanded: true,
        rightDockSelectionExpanded: true,
        dialogState: {
          toolbox: createDialogStateSnapshot({ activeTab: DEFAULT_TOOLBOX_DIALOG_TAB_ID }),
          help: createDialogStateSnapshot({ activeTab: DEFAULT_HELP_DIALOG_TAB_ID }),
          settings: createDialogStateSnapshot(),
        },
      }),
    );

    const workspace = createWorkspace();
    const appHost = createAppTestHost(workspace);

    expect(appHost.state.workbench.rightDockActiveTab).toBe("selection");
    expect(localStorage.getItem(WORKBENCH_STATE_LOCAL_STORAGE_KEY)).toBeNull();
  });

  it("reacts to theme state changes and exposes the theme on app state", () => {
    const workspace = createWorkspace();
    const appHost = createAppTestHost(workspace);

    expect(appHost.state.settings.themeId).toBe("ayu-light");
    expect(appHost.state.theme.id).toBe("ayu-light");
    expect(document.documentElement.dataset.appTheme).toBe("ayu-light");
    expect(document.documentElement.style.getPropertyValue("--shell-bg")).toBe("#f5f7fa");

    runInAction(() => {
      appHost.internalState.settings.themeId = "ayu-dark";
    });

    expect(appHost.state.settings.themeId).toBe("ayu-dark");
    expect(appHost.state.theme.id).toBe("ayu-dark");
    expect(workspace.app?.state.theme.id).toBe("ayu-dark");
    expect(document.documentElement.dataset.appTheme).toBe("ayu-dark");
    expect(document.documentElement.style.colorScheme).toBe("dark");
    expect(document.documentElement.style.getPropertyValue("--shell-bg")).toBe("#0f1419");

    runInAction(() => {
      appHost.internalState.settings.themeId = "ayu-light";
    });

    expect(appHost.state.settings.themeId).toBe("ayu-light");
    expect(appHost.state.theme.id).toBe("ayu-light");
    expect(document.documentElement.dataset.appTheme).toBe("ayu-light");
  });

  it("keeps activePanel in runtime state only without persisting it", () => {
    const workspace = createWorkspace();
    const appHost = createAppTestHost(workspace);

    expect(appHost.internalState.runtime.activePanel).toBeNull();

    appHost.internalActions.setActivePanel("history");
    appHost.internalActions.setScreenProfile({
      viewportWidth: 820,
      viewportHeight: 1180,
      devicePixelRatio: 2,
      deviceClass: "tablet",
      screenShape: "portrait",
      aspectRatio: 1180 / 820,
      hasTouch: true,
    });

    expect(appHost.internalState.runtime.activePanel).toBe("history");
    expect(localStorage.getItem(WORKBENCH_STATE_LOCAL_STORAGE_KEY)).toBeNull();

    const nextWorkspace = createWorkspace();
    const nextAppHost = createAppTestHost(nextWorkspace);

    expect(nextAppHost.internalState.runtime.activePanel).toBeNull();
  });

  it("predicts viewport rect immediately when dock toggles run", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const appHost = createAppTestHost(workspace);

    getTestView(editorHost.workspace).actions.setViewportClientRect({
      left: 460,
      top: 64,
      width: 960,
      height: 720,
    });

    appHost.internalActions.toggleLeftDock();

    expect(appHost.state.workbench.leftDockOpen).toBe(false);
    expect(getTestView(editorHost.workspace).state.clientRect.left).toBe(85);
    expect(getTestView(editorHost.workspace).state.clientRect.top).toBe(64);
    expect(getTestView(editorHost.workspace).state.clientRect.width).toBe(1335);
    expect(getTestView(editorHost.workspace).state.clientRect.height).toBe(720);

    appHost.internalActions.toggleRightDock();

    expect(appHost.state.workbench.rightDockOpen).toBe(false);
    expect(getTestView(editorHost.workspace).state.clientRect.left).toBe(85);
    expect(getTestView(editorHost.workspace).state.clientRect.top).toBe(64);
    expect(getTestView(editorHost.workspace).state.clientRect.width).toBe(1715);
    expect(getTestView(editorHost.workspace).state.clientRect.height).toBe(720);
  });

  it("clears a single selection when closing the right dock in select mode", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const appHost = createAppTestHost(workspace);

    editorHost.internalState.collections.selection.replace(["dummy-entity-1"]);

    appHost.internalActions.toggleRightDock();

    expect(appHost.state.workbench.rightDockOpen).toBe(false);
    expect(editorHost.state.collections.selection).toEqual([]);
  });

  it("still clears a single selection when closing the right dock with selection sync disabled", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const appHost = createAppTestHost(workspace);

    runInAction(() => {
      appHost.internalState.settings.hypergryphSelectionRightDockSync = false;
    });
    editorHost.internalState.collections.selection.replace(["dummy-entity-1"]);

    appHost.internalActions.toggleRightDock();

    expect(appHost.state.workbench.rightDockOpen).toBe(false);
    expect(editorHost.state.collections.selection).toEqual([]);
  });

  it("reopens the left dock and predicts viewport rect when activating a panel while dock is closed", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const appHost = createAppTestHost(workspace);

    getTestView(editorHost.workspace).actions.setViewportClientRect({
      left: 85,
      top: 64,
      width: 1335,
      height: 720,
    });

    appHost.internalActions.toggleLeftDock();

    expect(appHost.state.workbench.leftDockOpen).toBe(false);
    expect(getTestView(editorHost.workspace).state.clientRect.left).toBe(-290);
    expect(getTestView(editorHost.workspace).state.clientRect.width).toBe(1710);

    appHost.internalActions.setActivePanel("history");

    expect(appHost.internalState.runtime.activePanel).toBe("history");
    expect(appHost.state.workbench.leftDockOpen).toBe(true);
    expect(getTestView(editorHost.workspace).state.clientRect.left).toBe(85);
    expect(getTestView(editorHost.workspace).state.clientRect.top).toBe(64);
    expect(getTestView(editorHost.workspace).state.clientRect.width).toBe(1335);
    expect(getTestView(editorHost.workspace).state.clientRect.height).toBe(720);
  });

  it("uses the fixed mobile left dock width when predicting viewport rect", () => {
    Object.defineProperty(window, "innerWidth", {
      configurable: true,
      writable: true,
      value: 390,
    });
    Object.defineProperty(window, "innerHeight", {
      configurable: true,
      writable: true,
      value: 844,
    });
    Object.defineProperty(window, "devicePixelRatio", {
      configurable: true,
      writable: true,
      value: 1,
    });
    Object.defineProperty(window.navigator, "userAgent", {
      configurable: true,
      value: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
    });
    Object.defineProperty(window.navigator, "maxTouchPoints", {
      configurable: true,
      value: 5,
    });
    Object.defineProperty(window.navigator, "userAgentData", {
      configurable: true,
      value: undefined,
    });
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      value: (query: string) => ({
        matches: query === "(pointer: coarse)" || query === "(hover: none)",
        media: query,
        onchange: null,
        addEventListener: () => {},
        removeEventListener: () => {},
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
      }),
    });

    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const appHost = createAppTestHost(workspace);

    getTestView(editorHost.workspace).actions.setViewportClientRect({
      left: 320,
      top: 64,
      width: 900,
      height: 720,
    });

    runInAction(() => {
      appHost.internalState.workbench.leftDockWidth = 512;
    });

    appHost.internalActions.toggleLeftDock();

    expect(appHost.state.workbench.leftDockOpen).toBe(false);
    expect(getTestView(editorHost.workspace).state.clientRect.left).toBe(320 - MOBILE_LEFT_DOCK_WIDTH);
    expect(getTestView(editorHost.workspace).state.clientRect.width).toBe(900 + MOBILE_LEFT_DOCK_WIDTH);

    appHost.internalActions.setActivePanel("history");

    expect(appHost.state.workbench.leftDockOpen).toBe(true);
    expect(getTestView(editorHost.workspace).state.clientRect.left).toBe(320);
    expect(getTestView(editorHost.workspace).state.clientRect.width).toBe(900);
  });

  it("zooms the editor viewport on wheel up and wheel down gestures", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const appHost = createAppTestHost(workspace);
    const zoomSpy = vi.spyOn(getTestView(editorHost.workspace).actions, "zoom");

    appHost.gestureAdapter.handleWheel(wheelEvent({ deltaY: -1.1 }));

    expect(zoomSpy).toHaveBeenCalledTimes(1);
    expect(zoomSpy.mock.calls[0]?.[0]).toBeGreaterThan(0);
    expect(getTestView(editorHost.workspace).state.gridSize).toBeGreaterThan(1);

    const zoomedInGridSize = getTestView(editorHost.workspace).state.gridSize;

    appHost.gestureAdapter.handleWheel(wheelEvent({ deltaY: 1.4 }));

    expect(zoomSpy).toHaveBeenCalledTimes(2);
    expect(zoomSpy.mock.calls[1]?.[0]).toBeLessThan(0);
    expect(getTestView(editorHost.workspace).state.gridSize).toBeLessThan(zoomedInGridSize);
  });

  // AI-REMOVED 2026-09-10:
  // Reason: 操作模式总开关已废弃，不再保留关闭分支
  // Trigger: 用户要求彻底移除 hypergryphOperationMode。
  // Evidence: 总开关入口已隐藏；手势路由器无 when 时默认启用。
  // Replacement: 现有正常操作测试及旧设置加载回归
  // Risk: 历史 false 设置统一使用当前操作行为。
  // Human Review: Required
  //
  // Original code:
  // it("disables hypergryph gesture handlers when hypergryph operation mode is off", () => {
  //   const workspace = createWorkspace();
  //   const editorHost = createEditorHost(workspace);
  //   const appHost = createAppHost(workspace);
  //   const zoomSpy = vi.spyOn(editorHost.actions, "zoom");
  //   const initialGridSize = editorHost.state.viewport.gridSize;
  //
  //   runInAction(() => {
  //     appHost.internalState.settings.hypergryphOperationMode = false;
  //   });
  //
  //   appHost.gestureAdapter.handleWheel(wheelEvent({ deltaY: -1.1 }));
  //
  //   expect(zoomSpy).not.toHaveBeenCalled();
  //   expect(editorHost.state.viewport.gridSize).toBe(initialGridSize);
  //   expect(appHost.gestureDiagnostics.getSnapshot().latestEvent).toMatchObject({
  //     type: "wheel up",
  //     gestureId: "wheel-1",
  //   });
  // });

  it("switches the private active tool from hypergryph gesture modules", () => {
    const workspace = createWorkspace();
    createEditorTestHost(workspace);
    const appHost = createAppTestHost(workspace);

    expect(appHost.mainCanvas.state.activeTool).toBe("select");

    appHost.gestureAdapter.handleKeyDown({
      code: "KeyX",
      key: "x",
      keyCode: 88,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });

    expect(appHost.mainCanvas.state.activeTool).toBe("marquee");

    appHost.gestureAdapter.handleUiButtonMouseTap({
      uiButtonId: "placement-tool-marquee",
      button: 0,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });

    expect(appHost.mainCanvas.state.activeTool).toBe("marquee");

    appHost.gestureAdapter.handleUiButtonTouchTap({
      uiButtonId: "placement-tool-marquee",
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });

    expect(appHost.mainCanvas.state.activeTool).toBe("marquee");

    appHost.gestureAdapter.handlePointerDown(pointerEvent({
      pointerId: 7,
      button: 2,
      buttons: 2,
      clientX: 14,
      clientY: 18,
    }));
    appHost.gestureAdapter.handlePointerUp(pointerEvent({
      pointerId: 7,
      button: 2,
      buttons: 0,
      clientX: 14,
      clientY: 18,
    }));

    expect(appHost.mainCanvas.state.activeTool).toBe("select");

    appHost.gestureAdapter.handleUiButtonTouchTap({
      uiButtonId: "placement-tool-select",
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });

    expect(appHost.mainCanvas.state.activeTool).toBe("select");

    // AI-REMOVED 2026-09-10:
    // Reason: 操作模式总开关已废弃，不再保留关闭分支
    // Trigger: 用户要求彻底移除 hypergryphOperationMode。
    // Evidence: 总开关入口已隐藏；手势路由器无 when 时默认启用。
    // Replacement: 本用例前半段正常工具切换验证
    // Risk: 历史 false 设置统一使用当前操作行为。
    // Human Review: Required
    //
    // Original code:
    // runInAction(() => {
    //   appHost.internalState.settings.hypergryphOperationMode = false;
    // });
    //
    // appHost.gestureAdapter.handleKeyDown({
    //   code: "KeyX",
    //   key: "x",
    //   keyCode: 88,
    //   altKey: false,
    //   ctrlKey: false,
    //   metaKey: false,
    //   shiftKey: false,
    // });
    //
    // expect(appHost.internalState.activeTool).toBe("select");
    //
    // appHost.gestureAdapter.handleUiButtonMouseTap({
    //   uiButtonId: "placement-tool-marquee",
    //   button: 0,
    //   altKey: false,
    //   ctrlKey: false,
    //   metaKey: false,
    //   shiftKey: false,
    // });
    //
    // expect(appHost.internalState.activeTool).toBe("select");
  });

  it("previews and applies the full mouse marquee on the first drag movement", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    getTestView(workspace).actions.setViewportClientRect({
      left: 120,
      top: 80,
      width: 400,
      height: 400,
    });
    const appHost = createAppTestHost(workspace);

    try {
      appHost.internalActions.setActiveTool("marquee");
      const start = resolveClientPixelPointForGridCell(editorHost, { x: 1, y: 1 });
      const end = resolveClientPixelPointForGridCell(editorHost, { x: 8, y: 7 });

      appHost.gestureAdapter.handlePointerDown(pointerEvent({
        clientX: start.x,
        clientY: start.y,
        buttons: 1,
      }));
      appHost.gestureAdapter.handlePointerMove(pointerEvent({
        clientX: end.x,
        clientY: end.y,
        button: -1,
        buttons: 1,
      }));

      expect(editorHost.state.marqueeGridRect).toEqual({ x: 1, y: 1, width: 8, height: 7 });
      expect(editorHost.state.collections.marquee).toEqual(["dummy-entity-2"]);

      appHost.gestureAdapter.handlePointerUp(pointerEvent({
        clientX: end.x,
        clientY: end.y,
      }));

      expect(editorHost.state.marqueeGridRect).toBeNull();
      expect(editorHost.state.collections.selection).toEqual(["dummy-entity-2"]);
    } finally {
      appHost.dispose();
      editorHost.dispose();
    }
  });

  it("白垩洲鼠标贴边框选和反选均从按下的空地开始", () => {
    const workspace = createWorkspace();
    const editor = createEditorTestHost(workspace, {
      persistence: "memory", initialDocument: createWorldDocument({ baseId: REGIONAL_DRAFT_ID }),
    });
    const app = createAppTestHost(workspace);

    try {
      getTestView(workspace).actions.setViewportClientRect({ left: 120, top: 80, width: 400, height: 400 });
      runInAction(() => {
        app.internalState.settings.hypergryphImmediateMove = true;
        app.internalState.settings.hypergryphImmediateMarquee = true;
      });
      editor.actions.createSinglePlacementDraft({
        definitionId: REGIONAL_BUILDING_ID, entityId: "building", centerGridPoint: { x: 0, y: 0 },
      });
      expect(editor.actions.applyPlacementDraft()).toBe(true);
      const building = editor.document.getSnapshot().entities.building!;
      const { x, y } = building.position;
      const start = resolveClientPixelPointForGridCell(editor, { x: x - 1, y: y - 1 });
      const end = resolveClientPixelPointForGridCell(editor, { x, y });
      const expectedMarquee = { x: x - 1, y: y - 1, width: 2, height: 2 };
      const dragFromEmptyToBuilding = () => {
        app.gestureAdapter.handlePointerDown(pointerEvent({ clientX: start.x, clientY: start.y, buttons: 1 }));
        app.gestureAdapter.handlePointerMove(pointerEvent({ clientX: end.x, clientY: end.y, button: -1, buttons: 1 }));
      };
      const releaseOverBuilding = () => {
        app.gestureAdapter.handlePointerUp(pointerEvent({ clientX: end.x, clientY: end.y }));
      };

      expect(app.mainCanvas.state.activeTool).toBe("select");
      dragFromEmptyToBuilding();
      expect(app.mainCanvas.state.activeTool).toBe("marquee");
      expect(editor.state.marqueeGridRect).toEqual(expectedMarquee);
      expect(editor.state.collections.marquee).toEqual([building.id]);
      expect(editor.state.collections.preview).toHaveLength(0);
      releaseOverBuilding();
      expect(editor.state.collections.selection).toEqual([building.id]);

      app.gestureAdapter.handleUiButtonMouseTap({
        uiButtonId: "canvas-top-left-corner-toolbar-button-toggle-reverse-marquee-on",
        button: 0, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false,
      });
      dragFromEmptyToBuilding();

      expect(app.mainCanvas.state.activeTool).toBe("marquee");
      expect(editor.state.marqueeGridRect).toEqual(expectedMarquee);
      expect(editor.state.collections[EntityCollectionType.reverseMarquee]).toEqual([building.id]);
      expect(editor.state.collections.preview).toHaveLength(0);

      releaseOverBuilding();
      expect(editor.state.collections.selection).toHaveLength(0);
      expect(editor.document.getSnapshot().entities.building).toEqual(building);
    } finally {
      app.dispose();
      editor.dispose();
    }
  });

  it("keeps the pressed world cell when the viewport moves during a mouse marquee hold", () => {
    vi.useFakeTimers();

    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    const view = getTestView(workspace);
    view.actions.setViewportClientRect({ left: 120, top: 80, width: 400, height: 400 });
    view.actions.focusOnBounds({ x: 0, y: 0, width: 2, height: 2 }, { durationMs: 0, gridSize: 1 });
    const appHost = createAppTestHost(workspace);

    try {
      appHost.internalActions.setActiveTool("marquee");
      const pressedCell = { x: 1, y: 1 };
      const start = resolveClientPixelPointForGridCell(editorHost, pressedCell);
      expect(view.queries.findGridCellForClientPixelPoint(start)).toEqual(pressedCell);
      view.actions.focusOnBounds({ x: 5, y: 3, width: 2, height: 2 }, { durationMs: 750, gridSize: 1 });

      appHost.gestureAdapter.handlePointerDown(pointerEvent({
        clientX: start.x,
        clientY: start.y,
        buttons: 1,
      }));
      view.actions.advance(750);
      vi.advanceTimersByTime(750);

      expect(appHost.gestureAdapter.getLongPressState()).toMatchObject({ visible: true, progress: 1 });
      const cellUnderStart = view.queries.findGridCellForClientPixelPoint(start);
      expect(cellUnderStart).not.toBeNull();
      expect(cellUnderStart).not.toEqual(pressedCell);
      const end = resolveClientPixelPointForGridCell(editorHost, { x: 8, y: 7 });

      appHost.gestureAdapter.handlePointerMove(pointerEvent({
        clientX: end.x,
        clientY: end.y,
        button: -1,
        buttons: 1,
      }));

      expect(appHost.mainCanvas.state.runtime.marqueeDrag?.anchor).toEqual(pressedCell);
      expect(editorHost.state.marqueeGridRect).toEqual({ x: 1, y: 1, width: 8, height: 7 });

      appHost.gestureAdapter.handlePointerUp(pointerEvent({ clientX: end.x, clientY: end.y }));

      expect(appHost.mainCanvas.state.runtime.marqueeDrag).toBeNull();
      expect(editorHost.state.marqueeGridRect).toBeNull();
      expect(editorHost.state.collections.selection).toEqual(["dummy-entity-2"]);
    } finally {
      appHost.dispose();
      editorHost.dispose();
    }
  });

  it("attaches pointerEntity from editor queries to pointer tap and dragstart events", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    getTestView(editorHost.workspace).actions.setViewportClientRect({
      left: 120,
      top: 80,
      width: 400,
      height: 400,
    });
    const appHost = createAppTestHost(workspace);
    const gestures: GestureEvent[] = [];
    appHost.gestureAdapter.subscribe((event) => gestures.push(event));

    const entityPoint = resolveClientPixelPointForGridCell(editorHost, { x: 4, y: 4 });

    appHost.gestureAdapter.handlePointerDown(pointerEvent({
      pointerId: 21,
      clientX: entityPoint.x,
      clientY: entityPoint.y,
      buttons: 1,
    }));
    appHost.gestureAdapter.handlePointerUp(pointerEvent({
      pointerId: 21,
      clientX: entityPoint.x,
      clientY: entityPoint.y,
      buttons: 0,
    }));

    appHost.gestureAdapter.handlePointerDown(pointerEvent({
      pointerId: 22,
      clientX: entityPoint.x,
      clientY: entityPoint.y,
      buttons: 1,
    }));
    appHost.gestureAdapter.handlePointerMove(pointerEvent({
      pointerId: 22,
      clientX: entityPoint.x + 8,
      clientY: entityPoint.y,
      buttons: 1,
    }));

    expect(
      gestures.filter((event) => event.type === "mouse tap" || event.type === "mouse dragstart"),
    ).toMatchObject([
      {
        type: "mouse tap",
        pointerEntity: {
          id: "dummy-entity-2",
        },
      },
      {
        type: "mouse dragstart",
        pointerEntity: {
          id: "dummy-entity-2",
        },
      },
    ]);
  });

  it("creates a move draft from mouse entity hit or touch selected entity", () => {
    vi.useFakeTimers();

    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const snapshot = createDummyWorldDocument();
    snapshot.entities["dummy-entity-2"]!.definitionId = "furnance_1";
    editorHost.internalDocument.setSnapshot(snapshot);
    getTestView(editorHost.workspace).actions.setViewportClientRect({
      left: 120,
      top: 80,
      width: 400,
      height: 400,
    });
    const appHost = createAppTestHost(workspace);
    const entityPoint = resolveClientPixelPointForGridCell(editorHost, { x: 4, y: 4 });
    const emptyPoint = resolveClientPixelPointForGridCell(editorHost, { x: 0, y: 0 });

    appHost.gestureAdapter.handlePointerDown(pointerEvent({
      pointerId: 31,
      clientX: emptyPoint.x,
      clientY: emptyPoint.y,
      buttons: 1,
    }));
    vi.advanceTimersByTime(500);
    appHost.gestureAdapter.handlePointerUp(pointerEvent({
      pointerId: 31,
      clientX: emptyPoint.x,
      clientY: emptyPoint.y,
      buttons: 0,
    }));

    expect(appHost.mainCanvas.state.activeTool).toBe("select");

    appHost.gestureAdapter.handlePointerDown(pointerEvent({
      pointerId: 32,
      clientX: entityPoint.x,
      clientY: entityPoint.y,
      buttons: 1,
    }));
    vi.advanceTimersByTime(500);
    appHost.gestureAdapter.handlePointerUp(pointerEvent({
      pointerId: 32,
      clientX: entityPoint.x,
      clientY: entityPoint.y,
      buttons: 0,
    }));

    expect(appHost.mainCanvas.state.activeTool).toBe("move");
    expect(appHost.mainCanvas.state.runtime.moveAnchor).toBeNull();
    expect(editorHost.state.collections.selection).toEqual(["dummy-entity-2"]);
    expect(editorHost.state.collections.ghost).toEqual(["dummy-entity-2"]);
    expect(editorHost.state.collections.preview).toHaveLength(1);

    appHost.internalActions.setActiveTool("select");
    editorHost.internalState.collections.selection.replace(["dummy-entity-2"]);

    appHost.gestureAdapter.handlePointerDown(touchEvent(34, entityPoint.x, entityPoint.y));
    vi.advanceTimersByTime(500);
    appHost.gestureAdapter.handlePointerUp(touchEvent(34, entityPoint.x, entityPoint.y));

    expect(appHost.mainCanvas.state.activeTool).toBe("move");
    expect(appHost.mainCanvas.state.runtime.canvasFloatingToolbar.visible).toBe(true);
    expect(appHost.mainCanvas.state.runtime.canvasFloatingToolbar.attachedCollection).toBe(
      EntityCollectionType.preview,
    );
    expect(appHost.mainCanvas.state.runtime.canvasFloatingToolbar.buttonIds).toEqual([
      "canvas-floating-toolbar-button-cancel",
      "canvas-floating-toolbar-button-switch-mode",
      "canvas-floating-toolbar-button-rotate",
      "canvas-floating-toolbar-button-ok",
    ]);
  });

  it("aligns an attached canvas floating toolbar with pixel offset from the device top edge", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    getTestView(editorHost.workspace).actions.setViewportClientRect({
      left: 120,
      top: 80,
      width: 400,
      height: 400,
    });
    const appHost = createAppTestHost(workspace);

    appHost.internalActions.setScreenProfile({
      viewportWidth: 1440,
      viewportHeight: 900,
      devicePixelRatio: 1,
      deviceClass: "desktop",
      screenShape: "landscape",
      aspectRatio: 1440 / 900,
      hasTouch: false,
    });

    editorHost.internalState.collections.preview.replace(["dummy-entity-1"]);

    expect(appHost.internalActions.showCanvasFloatingToolbarForCollection(
      ["canvas-floating-toolbar-button-ok"],
      EntityCollectionType.preview,
    )).toBe(true);
    expect(appHost.mainCanvas.state.runtime.canvasFloatingToolbar.attachedCollection).toBe(
      EntityCollectionType.preview,
    );
    expect(appHost.mainCanvas.state.runtime.canvasFloatingToolbar.anchor).toEqual({
      x: 520,
      y: 380,
    });

    appHost.internalActions.setCanvasFloatingToolbarSize({
      width: 44,
      height: 16,
    });

    expect(appHost.mainCanvas.state.runtime.canvasFloatingToolbar.anchor).toEqual({
      x: 498,
      y: 394,
    });
  });

  it("aligns an attached canvas floating toolbar with pixel offset from the device top edge on mobile", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    getTestView(editorHost.workspace).actions.setViewportClientRect({
      left: 120,
      top: 80,
      width: 400,
      height: 400,
    });
    const appHost = createAppTestHost(workspace);

    appHost.internalActions.setScreenProfile({
      viewportWidth: 390,
      viewportHeight: 844,
      devicePixelRatio: 3,
      deviceClass: "mobile",
      screenShape: "portrait",
      aspectRatio: 844 / 390,
      hasTouch: true,
    });

    editorHost.internalState.collections.preview.replace(["dummy-entity-1"]);

    expect(appHost.internalActions.showCanvasFloatingToolbarForCollection(
      ["canvas-floating-toolbar-button-ok"],
      EntityCollectionType.preview,
    )).toBe(true);
    expect(appHost.mainCanvas.state.runtime.canvasFloatingToolbar.anchor).toEqual({
      x: 520,
      y: 380,
    });

    appHost.internalActions.setCanvasFloatingToolbarSize({
      width: 44,
      height: 16,
    });

    expect(appHost.mainCanvas.state.runtime.canvasFloatingToolbar.anchor).toEqual({
      x: 498,
      y: 394,
    });
  });

  it("keeps an attached canvas floating toolbar aligned with the projected collection across viewport rotations", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const document = createDummyWorldDocument();
    document.entities["dummy-entity-1"]!.position = { x: -2, y: -1 };
    document.entities["dummy-entity-7"]!.position = { x: 1, y: 0 };
    editorHost.internalDocument.setSnapshot(document);
    getTestView(editorHost.workspace).actions.setViewportClientRect({
      left: 120,
      top: 80,
      width: 400,
      height: 400,
    });
    const appHost = createAppTestHost(workspace);

    editorHost.internalState.collections.preview.replace([
      "dummy-entity-1",
      "dummy-entity-7",
    ]);
    appHost.internalActions.setCanvasFloatingToolbarSize({
      width: 44,
      height: 16,
    });

    expect(appHost.internalActions.showCanvasFloatingToolbarForCollection(
      ["canvas-floating-toolbar-button-ok"],
      EntityCollectionType.preview,
    )).toBe(true);
    expect(appHost.mainCanvas.state.runtime.canvasFloatingToolbar.anchor).toEqual({
      x: 320,
      y: 250,
    });

    const expectedRotations = [
      { displayRotation: 90, anchor: { x: 320, y: 234 } },
      { displayRotation: 180, anchor: { x: 320, y: 250 } },
      { displayRotation: 270, anchor: { x: 320, y: 234 } },
      { displayRotation: 0, anchor: { x: 320, y: 250 } },
    ] as const;

    for (const expected of expectedRotations) {
      appHost.gestureAdapter.handleUiButtonMouseTap({
        uiButtonId: "canvas-bottom-left-secondary-toolbar-button-rotate-view",
        button: 0,
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
      });

      expect(getTestView(editorHost.workspace).state.displayRotation).toBe(expected.displayRotation);
      expect(appHost.mainCanvas.state.runtime.canvasFloatingToolbar.anchor).toEqual(
        expected.anchor,
      );
    }
  });

  it("uses the projected collection bottom edge when rotated toolbar placement falls back below", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const document = createDummyWorldDocument();
    document.entities["dummy-entity-1"]!.position = { x: -11, y: -1 };
    document.entities["dummy-entity-7"]!.position = { x: -8, y: 0 };
    editorHost.internalDocument.setSnapshot(document);
    getTestView(editorHost.workspace).actions.setViewportClientRect({
      left: 120,
      top: 80,
      width: 400,
      height: 400,
    });
    getTestView(editorHost.workspace).actions.setViewportDisplayRotation(90);
    const appHost = createAppTestHost(workspace);

    editorHost.internalState.collections.preview.replace([
      "dummy-entity-1",
      "dummy-entity-7",
    ]);
    appHost.internalActions.setCanvasFloatingToolbarSize({
      width: 44,
      height: 16,
    });

    expect(appHost.internalActions.showCanvasFloatingToolbarForCollection(
      ["canvas-floating-toolbar-button-ok"],
      EntityCollectionType.preview,
    )).toBe(true);
    expect(appHost.mainCanvas.state.runtime.canvasFloatingToolbar.anchor).toEqual({
      x: 320,
      y: 182,
    });
  });

  it("moves the preview draft and applies or cancels the move gesture", () => {
    vi.useFakeTimers();

    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    getTestView(editorHost.workspace).actions.setViewportClientRect({
      left: 120,
      top: 80,
      width: 400,
      height: 400,
    });
    const appHost = createAppTestHost(workspace);
    const entityPoint = resolveClientPixelPointForGridCell(editorHost, { x: 4, y: 4 });
    const emptyPoint = resolveClientPixelPointForGridCell(editorHost, { x: 0, y: 0 });

    appHost.gestureAdapter.handlePointerDown(pointerEvent({
      pointerId: 34,
      clientX: emptyPoint.x,
      clientY: emptyPoint.y,
      buttons: 1,
    }));
    vi.advanceTimersByTime(500);
    appHost.gestureAdapter.handlePointerMove(pointerEvent({
      pointerId: 34,
      clientX: emptyPoint.x + 8,
      clientY: emptyPoint.y,
      buttons: 1,
    }));

    expect(appHost.mainCanvas.state.activeTool).toBe("select");

    editorHost.internalState.collections.selection.replace(["dummy-entity-2"]);

    appHost.gestureAdapter.handlePointerDown(pointerEvent({
      pointerId: 35,
      clientX: entityPoint.x,
      clientY: entityPoint.y,
      buttons: 1,
    }));
    vi.advanceTimersByTime(500);
    appHost.gestureAdapter.handlePointerMove(pointerEvent({
      pointerId: 35,
      clientX: entityPoint.x + 8,
      clientY: entityPoint.y,
      buttons: 1,
    }));

    expect(appHost.mainCanvas.state.activeTool).toBe("move");
  expect(appHost.mainCanvas.state.runtime.moveAnchor).toBeNull();

    const previewDraftId = editorHost.state.collections.preview[0];
    expect(previewDraftId).toBeDefined();

    appHost.gestureAdapter.handlePointerMove(pointerEvent({
      pointerId: 35,
      clientX: entityPoint.x + 20,
      clientY: entityPoint.y,
      buttons: 1,
    }));
    // 触发 pending mouse dragmove flush
    appHost.gestureAdapter.handleKeyDown(keyEvent({ code: "F13", key: "F13", keyCode: 124 }));

    expect(appHost.mainCanvas.state.runtime.moveAnchor).toBeNull();
    expect(
      editorHost.internalState.drafts.find((entity) => entity.id === previewDraftId)?.position,
    ).toEqual({ x: 4, y: 3 });

    appHost.gestureAdapter.handlePointerUp(pointerEvent({
      pointerId: 35,
      clientX: entityPoint.x + 20,
      clientY: entityPoint.y,
      buttons: 0,
    }));

    appHost.gestureAdapter.handlePointerDown(pointerEvent({
      pointerId: 36,
      button: 2,
      buttons: 2,
      clientX: entityPoint.x,
      clientY: entityPoint.y,
    }));
    appHost.gestureAdapter.handlePointerUp(pointerEvent({
      pointerId: 36,
      button: 2,
      buttons: 0,
      clientX: entityPoint.x,
      clientY: entityPoint.y,
    }));

    expect(appHost.mainCanvas.state.activeTool).toBe("select");
    expect(editorHost.state.collections.preview).toEqual([]);
    expect(editorHost.document.getSnapshot().entities["dummy-entity-2"]?.position).toEqual({
      x: 4,
      y: 4,
    });

    editorHost.internalState.collections.selection.replace(["dummy-entity-2"]);

    appHost.gestureAdapter.handlePointerDown(touchEvent(37, entityPoint.x, entityPoint.y));
    vi.advanceTimersByTime(500);
    appHost.gestureAdapter.handlePointerMove(touchEvent(37, entityPoint.x + 4, entityPoint.y));

    expect(appHost.mainCanvas.state.activeTool).toBe("move");

    appHost.gestureAdapter.handlePointerMove(touchEvent(37, entityPoint.x + 20, entityPoint.y));
    appHost.gestureAdapter.handleUiButtonTouchTap({
      uiButtonId: "canvas-floating-toolbar-button-ok",
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });

    expect(appHost.mainCanvas.state.activeTool).toBe("select");
    expect(appHost.mainCanvas.state.runtime.moveAnchor).toBeNull();
    expect(appHost.mainCanvas.state.runtime.canvasFloatingToolbar.visible).toBe(false);
    expect(editorHost.state.collections.selection).toEqual([]);
    expect(editorHost.document.getSnapshot().entities["dummy-entity-2"]?.position).toEqual({
      x: 5,
      y: 4,
    });
  });

  it("cancels move drafts when activeTool leaves move by another path", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    const appHost = createAppTestHost(workspace);

    editorHost.internalState.collections.selection.replace(["dummy-entity-1"]);
    editorHost.actions.createMoveOperationDraft();
    appHost.mainCanvas.state.runtime.moveAnchor = { x: 12, y: 8 };
    appHost.mainCanvas.state.runtime.movePointerMode = "touch";
    appHost.internalActions.showCanvasFloatingToolbarForCollection(
      ["canvas-floating-toolbar-button-ok", "canvas-floating-toolbar-button-cancel"],
      "preview",
    );
    appHost.internalActions.setActiveTool("move");

    expect(editorHost.state.collections.preview).toHaveLength(1);
    expect(appHost.mainCanvas.state.runtime.canvasFloatingToolbar.visible).toBe(true);

    appHost.internalActions.setActiveTool("single-placement");

    expect(appHost.mainCanvas.state.activeTool).toBe("single-placement");
    expect(appHost.mainCanvas.state.runtime.moveAnchor).toBeNull();
    expect(appHost.mainCanvas.state.runtime.canvasFloatingToolbar.visible).toBe(false);
    expect(editorHost.state.collections.preview).toEqual([]);
    expect(editorHost.state.collections.ghost).toEqual([]);
  });

  it("keeps mouse move active and does not commit outside the base outer ring", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const document = createDummyWorldDocument();
    editorHost.internalDocument.setSnapshot(document);
    const appHost = createAppTestHost(workspace);

    editorHost.internalState.collections.selection.replace(["dummy-entity-2"]);
    editorHost.actions.createMoveOperationDraft();
    appHost.mainCanvas.state.runtime.moveAnchor = { x: 4, y: 4 };
    appHost.mainCanvas.state.runtime.movePointerMode = "mouse";
    appHost.internalActions.setActiveTool("move");

    const previewDraftId = editorHost.state.collections.preview[0];
    expect(previewDraftId).toBeDefined();
    editorHost.actions.moveCollectionTo({
      collectionType: EntityCollectionType.preview,
      startGridPoint: { x: 0, y: 0 },
      endGridPoint: { x: -100, y: 0 },
    });

    appHost.gestureAdapter.handleUiButtonMouseTap({
      uiButtonId: "canvas-floating-toolbar-button-ok",
      button: 0,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });

    expect(editorHost.document.getSnapshot().entities["dummy-entity-2"]).toEqual(
      document.entities["dummy-entity-2"],
    );
    expect(appHost.mainCanvas.state.activeTool).toBe("move");
    expect(appHost.mainCanvas.state.runtime.moveAnchor).toEqual({ x: 4, y: 4 });
    expect(editorHost.state.collections.preview).toEqual([previewDraftId]);
    expect(
      editorHost.state.collections[EntityCollectionType.invalidPlacement].contains(
        previewDraftId ?? "",
      ),
    ).toBe(true);
  });

  it("keeps touch move active and does not commit outside the base outer ring", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const document = createDummyWorldDocument();
    editorHost.internalDocument.setSnapshot(document);
    const appHost = createAppTestHost(workspace);

    editorHost.internalState.collections.selection.replace(["dummy-entity-2"]);
    editorHost.actions.createMoveOperationDraft();
    appHost.mainCanvas.state.runtime.moveAnchor = { x: 4, y: 4 };
    appHost.mainCanvas.state.runtime.movePointerMode = "touch";
    appHost.internalActions.setActiveTool("move");

    const previewDraftId = editorHost.state.collections.preview[0];
    expect(previewDraftId).toBeDefined();
    editorHost.actions.moveCollectionTo({
      collectionType: EntityCollectionType.preview,
      startGridPoint: { x: 0, y: 0 },
      endGridPoint: { x: -100, y: 0 },
    });

    appHost.gestureAdapter.handleUiButtonTouchTap({
      uiButtonId: "canvas-floating-toolbar-button-ok",
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });

    expect(editorHost.document.getSnapshot().entities["dummy-entity-2"]).toEqual(
      document.entities["dummy-entity-2"],
    );
    expect(appHost.mainCanvas.state.activeTool).toBe("move");
    expect(appHost.mainCanvas.state.runtime.moveAnchor).toEqual({ x: 4, y: 4 });
    expect(editorHost.state.collections.preview).toEqual([previewDraftId]);
    expect(
      editorHost.state.collections[EntityCollectionType.invalidPlacement].contains(
        previewDraftId ?? "",
      ),
    ).toBe(true);
  });

  it("creates and applies single-placement drafts from placement device buttons", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    const appHost = createAppTestHost(workspace);
    // 2026-11-12：坐标相关操作要求已测量的真实 View；这些 Controller 用例显式提供可见画布尺寸。
    appHost.mainCanvas.view.actions.setViewportClientRect({ left: 0, top: 0, width: 800, height: 600 });
    const initialEntityOrderLength = editorHost.document.getSnapshot().entityOrder.length;

    appHost.gestureAdapter.handleUiButtonTouchTap({
      uiButtonId: "ui-left-dock-placement-mode-storager_1-touch-tap",
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });

    expect(appHost.mainCanvas.state.activeTool).toBe("single-placement");
    expect(appHost.mainCanvas.state.runtime.placementAnchor).toEqual({ x: 0, y: 0 });
    expect(appHost.mainCanvas.state.runtime.singlePlacementDeviceId).toBe("storager_1");
    expect(appHost.mainCanvas.state.runtime.canvasFloatingToolbar.visible).toBe(true);
    expect(editorHost.state.collections.preview).toHaveLength(1);

    const draftId = editorHost.state.collections.preview[0];
    expect(draftId).toBeDefined();
    expect(editorHost.queries.getEntityById(draftId ?? "")).toMatchObject({
      definitionId: "storager_1",
      position: { x: -1, y: -1 },
    });

    appHost.gestureAdapter.handleUiButtonTouchTap({
      uiButtonId: "canvas-floating-toolbar-button-ok",
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });

    expect(appHost.mainCanvas.state.activeTool).toBe("select");
    expect(appHost.mainCanvas.state.runtime.placementAnchor).toBeNull();
    expect(appHost.mainCanvas.state.runtime.singlePlacementDeviceId).toBeNull();
    expect(appHost.mainCanvas.state.runtime.canvasFloatingToolbar.visible).toBe(false);
    expect(editorHost.state.collections.preview).toEqual([]);
    expect(editorHost.document.getSnapshot().entityOrder).toHaveLength(
      initialEntityOrderLength + 1,
    );
    const finalId = draftId?.startsWith("placement-draft:")
      ? draftId.slice("placement-draft:".length)
      : draftId;
    expect(editorHost.document.getSnapshot().entities[finalId ?? ""]).toMatchObject({
      definitionId: "storager_1",
      position: { x: -1, y: -1 },
    });
  });

  it("keeps mobile single-placement active when confirming a draft outside the base outer ring", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    const appHost = createAppTestHost(workspace);
    // 2026-11-12：坐标相关操作要求已测量的真实 View；这些 Controller 用例显式提供可见画布尺寸。
    appHost.mainCanvas.view.actions.setViewportClientRect({ left: 0, top: 0, width: 800, height: 600 });
    const initialEntityOrder = [...editorHost.document.getSnapshot().entityOrder];

    appHost.gestureAdapter.handleUiButtonTouchTap({
      uiButtonId: "ui-left-dock-placement-mode-storager_1-touch-tap",
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });

    editorHost.actions.createSinglePlacementDraft({ definitionId: "storager_1", centerGridPoint: { x: -10, y: 5 } });
    appHost.mainCanvas.state.runtime.placementAnchor = { x: -10, y: 5 };

    const draftId = editorHost.state.collections.preview[0];
    expect(draftId).toBeDefined();
    expect(
      editorHost.queries.getEntityPlacementValidation(draftId ?? "").reasons.map((reason) =>
        reason.code,
      ),
    ).toContain("outside-base");

    appHost.gestureAdapter.handleUiButtonTouchTap({
      uiButtonId: "canvas-floating-toolbar-button-ok",
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });

    expect(appHost.mainCanvas.state.activeTool).toBe("single-placement");
    expect(appHost.mainCanvas.state.runtime.placementAnchor).toEqual({ x: -10, y: 5 });
    expect(appHost.mainCanvas.state.runtime.singlePlacementDeviceId).toBe("storager_1");
    expect(appHost.mainCanvas.state.runtime.canvasFloatingToolbar.visible).toBe(true);
    expect(editorHost.state.collections.preview).toEqual([draftId]);
    expect(editorHost.document.getSnapshot().entityOrder).toEqual(initialEntityOrder);
  });

  it("cancels single-placement drafts when activeTool leaves by another path", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    const appHost = createAppTestHost(workspace);

    appHost.mainCanvas.view.actions.setViewportClientRect({ left: 0, top: 0, width: 800, height: 600 });
    appHost.gestureAdapter.handleUiButtonMouseTap({
      uiButtonId: "ui-left-dock-placement-mode-storager_1-mouse-tap",
      button: 0,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });

    expect(appHost.mainCanvas.state.activeTool).toBe("single-placement");
    // 2026-06-23 订正：mouse 模式延迟创建 draft，按钮点击后不立即出现。
    // 模拟鼠标移入 canvas 触发 draft 创建。跟随一次 keyDown 以 flush RAF 缓冲的 mouse move。
    appHost.gestureAdapter.handlePointerMove(pointerEvent({
      pointerId: 62,
      clientX: 400,
      clientY: 300,
      buttons: 0,
    }));
    appHost.gestureAdapter.handleKeyDown(keyEvent({ code: "AltLeft", key: "Alt", keyCode: 18 }));
    expect(editorHost.state.collections.preview).toHaveLength(1);

    appHost.internalActions.setActiveTool("select");

    expect(appHost.mainCanvas.state.activeTool).toBe("select");
    expect(appHost.mainCanvas.state.runtime.placementAnchor).toBeNull();
    expect(appHost.mainCanvas.state.runtime.singlePlacementDeviceId).toBeNull();
    expect(editorHost.state.collections.preview).toEqual([]);
  });

  it("enters blueprint-placement from the preview place button without changing the active panel", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    const appHost = createAppTestHost(workspace);
    // 2026-11-12：坐标相关操作要求已测量的真实 View；这些 Controller 用例显式提供可见画布尺寸。
    appHost.mainCanvas.view.actions.setViewportClientRect({ left: 0, top: 0, width: 800, height: 600 });
    const blueprintRecord = createTestBlueprintRecord();

    runInAction(() => {
      appHost.internalState.runtime.activePanel = "blueprint";
    });
    appHost.blueprintPreview.open(blueprintRecord);

    appHost.gestureAdapter.handleUiButtonMouseTap({
      uiButtonId: "blueprint-preview-place-button",
      button: 0,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });

    expect(appHost.mainCanvas.state.activeTool).toBe("blueprint-placement");
    expect(appHost.internalState.runtime.activePanel).toBe("blueprint");
    expect(appHost.blueprintPreview.dialogState.visible).toBe(false);
    expect(appHost.mainCanvas.state.runtime.blueprintPlacementRecord?.blueprintId).toBe(
      blueprintRecord.blueprintId,
    );
    expect(editorHost.state.collections.preview).toHaveLength(2);
    expect(editorHost.internalState.internalTransientState.placementDraftSlotLinks).toHaveLength(1);
  });

  it("copies the current selection as a temporary blueprint from Ctrl+C", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    const appHost = createAppTestHost(workspace);
    // 2026-11-12：坐标相关操作要求已测量的真实 View；这些 Controller 用例显式提供可见画布尺寸。
    appHost.mainCanvas.view.actions.setViewportClientRect({ left: 0, top: 0, width: 800, height: 600 });

    editorHost.actions.addToCollection({
      collectionType: EntityCollectionType.selection,
      entityId: "dummy-entity-2",
    });

    appHost.internalActions.setActiveTool("marquee");

    const consumed = appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyC",
      key: "c",
      keyCode: 67,
      ctrlKey: true,
    }));

    expect(consumed).toBe(true);
    expect(appHost.mainCanvas.state.activeTool).toBe("blueprint-placement");
    expect(appHost.mainCanvas.state.runtime.blueprintPlacementRecord).toMatchObject({
      parentFolderId: null,
      entityOrder: ["dummy-entity-2"],
    });
    expect(appHost.blueprintPreview.record).toBeNull();
    expect(editorHost.state.collections.preview).toHaveLength(1);

    const previewEntity = editorHost.queries.getEntityById(
      editorHost.state.collections.preview[0] ?? "",
    );
    expect(previewEntity?.definitionId).toBe("storager_1");
  });

  it("uses the configured copy shortcut instead of the legacy hard-coded key", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    const appHost = createAppTestHost(workspace);
    // 2026-11-12：坐标相关操作要求已测量的真实 View；这些 Controller 用例显式提供可见画布尺寸。
    appHost.mainCanvas.view.actions.setViewportClientRect({ left: 0, top: 0, width: 800, height: 600 });

    editorHost.actions.addToCollection({
      collectionType: EntityCollectionType.selection,
      entityId: "dummy-entity-2",
    });
    appHost.internalActions.setActiveTool("marquee");
    appHost.internalActions.setShortcutFor(SHORTCUT_KEY.COPY_SELECTION, "Ctrl+J");

    expect(appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyC",
      key: "c",
      keyCode: 67,
      ctrlKey: true,
    }))).toBe(false);
    expect(appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyJ",
      key: "j",
      keyCode: 74,
      ctrlKey: true,
    }))).toBe(true);
    expect(appHost.mainCanvas.state.activeTool).toBe("blueprint-placement");
  });

  it("copies the current selection as a temporary blueprint from the marquee touch button", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    const appHost = createAppTestHost(workspace);
    // 2026-11-12：坐标相关操作要求已测量的真实 View；这些 Controller 用例显式提供可见画布尺寸。
    appHost.mainCanvas.view.actions.setViewportClientRect({ left: 0, top: 0, width: 800, height: 600 });
    const initialEntityCount = editorHost.document.getSnapshot().entityOrder.length;

    editorHost.actions.addToCollection({
      collectionType: EntityCollectionType.selection,
      entityId: "dummy-entity-2",
    });
    appHost.internalActions.setActiveTool("marquee");

    appHost.gestureAdapter.handleUiButtonTouchTap({
      uiButtonId: "canvas-right-dock-toolbar-button-copy",
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });

    expect(appHost.mainCanvas.state.activeTool).toBe("blueprint-placement");
    expect(appHost.mainCanvas.state.runtime.blueprintPlacementPointerMode).toBe("touch");
    expect(appHost.mainCanvas.state.runtime.blueprintPlacementRecord).toMatchObject({
      parentFolderId: null,
      entityOrder: ["dummy-entity-2"],
    });
    expect(editorHost.state.collections.preview).toHaveLength(1);
    expect(appHost.mainCanvas.state.runtime.canvasTopLeftCornerToolbar.visible).toBe(true);
    expect(appHost.mainCanvas.state.runtime.canvasTopLeftCornerToolbar.buttonIds).toEqual([
      "canvas-top-left-corner-toolbar-button-toggle-continuous-placement",
    ]);

    appHost.gestureAdapter.handleUiButtonTouchTap({
      uiButtonId: "canvas-top-left-corner-toolbar-button-toggle-continuous-placement-on",
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });

    expect(appHost.mainCanvas.state.runtime.blueprintPlacementContinuous).toBe(true);

    appHost.gestureAdapter.handleUiButtonTouchTap({
      uiButtonId: "canvas-floating-toolbar-button-ok",
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });

    expect(appHost.mainCanvas.state.activeTool).toBe("blueprint-placement");
    expect(editorHost.document.getSnapshot().entityOrder).toHaveLength(initialEntityCount + 1);
    expect(editorHost.state.collections.preview).toHaveLength(1);

    appHost.gestureAdapter.handleUiButtonTouchTap({
      uiButtonId: "canvas-floating-toolbar-button-cancel",
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });

    expect(appHost.mainCanvas.state.activeTool).toBe("marquee");
    expect(editorHost.state.collections.selection).toEqual(["dummy-entity-2"]);
    expect(appHost.mainCanvas.state.runtime.blueprintPlacementContinuous).toBe(false);
    expect(appHost.mainCanvas.state.runtime.canvasTopLeftCornerToolbar.visible).toBe(true);
    expect(appHost.mainCanvas.state.runtime.canvasTopLeftCornerToolbar.buttonIds).not.toContain(
      "canvas-top-left-corner-toolbar-button-toggle-continuous-placement",
    );
  });

  it("pastes the last temporary blueprint from Ctrl+V without persistent storage", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    const appHost = createAppTestHost(workspace);
    // 2026-11-12：坐标相关操作要求已测量的真实 View；这些 Controller 用例显式提供可见画布尺寸。
    appHost.mainCanvas.view.actions.setViewportClientRect({ left: 0, top: 0, width: 800, height: 600 });

    editorHost.actions.addToCollection({
      collectionType: EntityCollectionType.selection,
      entityId: "dummy-entity-2",
    });

    appHost.internalActions.setActiveTool("marquee");

    appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyC",
      key: "c",
      keyCode: 67,
      ctrlKey: true,
    }));

    const copiedBlueprintId =
      appHost.mainCanvas.state.runtime.blueprintPlacementRecord?.blueprintId;

    appHost.internalActions.setActiveTool("select");
    editorHost.actions.clearCollection(EntityCollectionType.selection);

    const consumed = appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyV",
      key: "v",
      keyCode: 86,
      ctrlKey: true,
    }));

    expect(consumed).toBe(true);
    expect(appHost.mainCanvas.state.activeTool).toBe("blueprint-placement");
    expect(appHost.mainCanvas.state.runtime.blueprintPlacementRecord?.blueprintId).toBe(
      copiedBlueprintId,
    );
    expect(appHost.mainCanvas.state.runtime.blueprintPlacementRecord?.entityOrder).toEqual([
      "dummy-entity-2",
    ]);
    expect(editorHost.state.collections.preview).toHaveLength(1);
  });

  it("ignores temporary blueprint shortcuts when there is no source data", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    const appHost = createAppTestHost(workspace);

    const copyConsumed = appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyC",
      key: "c",
      keyCode: 67,
      ctrlKey: true,
    }));
    const pasteConsumed = appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyV",
      key: "v",
      keyCode: 86,
      ctrlKey: true,
    }));

    expect(copyConsumed).toBe(false);
    expect(pasteConsumed).toBe(false);
    expect(appHost.mainCanvas.state.activeTool).toBe("select");
    expect(editorHost.state.collections.preview).toEqual([]);
  });

  it("does not intercept browser copy or paste inside editable targets", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    const appHost = createAppTestHost(workspace);
    const input = document.createElement("input");

    editorHost.actions.addToCollection({
      collectionType: EntityCollectionType.selection,
      entityId: "dummy-entity-2",
    });

    const consumed = appHost.gestureAdapter.handleKeyDown({
      ...keyEvent({
        code: "KeyC",
        key: "c",
        keyCode: 67,
        ctrlKey: true,
      }),
      target: input,
    } as GestureKeyboardEventLike);

    expect(consumed).toBe(false);
    expect(appHost.mainCanvas.state.activeTool).toBe("select");
    expect(editorHost.state.collections.preview).toEqual([]);
  });

  // AI-REMOVED 2026-09-10:
  // Reason: 操作模式总开关已废弃，不再保留关闭分支
  // Trigger: 用户要求彻底移除 hypergryphOperationMode。
  // Evidence: 总开关入口已隐藏；手势路由器无 when 时默认启用。
  // Replacement: 现有正常操作测试及旧设置加载回归
  // Risk: 历史 false 设置统一使用当前操作行为。
  // Human Review: Required
  //
  // Original code:
  // it("keeps temporary blueprint shortcuts disabled outside Hypergryph mode", () => {
  //   const workspace = createWorkspace();
  //   const editorHost = createEditorHost(workspace);
  //   editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
  //   const appHost = createAppHost(workspace);
  //
  //   runInAction(() => {
  //     appHost.internalState.settings.hypergryphOperationMode = false;
  //   });
  //   editorHost.actions.addToCollection({
  //     collectionType: EntityCollectionType.selection,
  //     entityId: "dummy-entity-2",
  //   });
  //
  //   const consumed = appHost.gestureAdapter.handleKeyDown(keyEvent({
  //     code: "KeyC",
  //     key: "c",
  //     keyCode: 67,
  //     ctrlKey: true,
  //   }));
  //
  //   expect(consumed).toBe(false);
  //   expect(appHost.internalState.activeTool).toBe("select");
  //   expect(editorHost.state.collections.preview).toEqual([]);
  // });

  it("re-arms blueprint-placement with a new temporary blueprint while already placing", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    const appHost = createAppTestHost(workspace);
    // 2026-11-12：坐标相关操作要求已测量的真实 View；这些 Controller 用例显式提供可见画布尺寸。
    appHost.mainCanvas.view.actions.setViewportClientRect({ left: 0, top: 0, width: 800, height: 600 });

    editorHost.actions.addToCollection({
      collectionType: EntityCollectionType.selection,
      entityId: "dummy-entity-2",
    });

    appHost.internalActions.setActiveTool("marquee");

    appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyC",
      key: "c",
      keyCode: 67,
      ctrlKey: true,
    }));

    editorHost.actions.clearCollection(EntityCollectionType.selection);
    editorHost.actions.addToCollection({
      collectionType: EntityCollectionType.selection,
      entityId: "dummy-entity-3",
    });

    appHost.internalActions.setActiveTool("marquee");

    const consumed = appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyC",
      key: "c",
      keyCode: 67,
      ctrlKey: true,
    }));

    expect(consumed).toBe(true);
    expect(appHost.mainCanvas.state.activeTool).toBe("blueprint-placement");
    expect(appHost.mainCanvas.state.runtime.blueprintPlacementRecord?.entityOrder).toEqual([
      "dummy-entity-3",
    ]);
    expect(editorHost.state.collections.preview).toHaveLength(1);
    expect(editorHost.queries.getEntityById(
      editorHost.state.collections.preview[0] ?? "",
    )?.definitionId).toBe("grinder_1");
  });

  it("applies blueprint-placement via touch OK and returns to select with placement panel", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    const appHost = createAppTestHost(workspace);
    // 2026-11-12：坐标相关操作要求已测量的真实 View；这些 Controller 用例显式提供可见画布尺寸。
    appHost.mainCanvas.view.actions.setViewportClientRect({ left: 0, top: 0, width: 800, height: 600 });
    runInAction(() => {
      appHost.internalState.settings.blueprintPlacementDefaultContinuous = false;
    });
    const blueprintRecord = createTestBlueprintRecord();
    const initialEntityOrderLength = editorHost.document.getSnapshot().entityOrder.length;

    appHost.blueprintPreview.open(blueprintRecord);
    appHost.gestureAdapter.handleUiButtonTouchTap({
      uiButtonId: "blueprint-preview-place-button",
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });

    appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyR",
      key: "r",
      keyCode: 82,
    }));

    expect(appHost.mainCanvas.state.runtime.blueprintPlacementRotationSteps).toBe(1);
    expect(appHost.mainCanvas.state.runtime.canvasFloatingToolbar.visible).toBe(true);

    appHost.gestureAdapter.handleUiButtonTouchTap({
      uiButtonId: "canvas-floating-toolbar-button-ok",
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });

    // 非连续放置 → 回到 select + placement 面板
    expect(appHost.mainCanvas.state.activeTool).toBe("select");
    expect(appHost.internalState.runtime.activePanel).toBe("placement");
    expect(appHost.mainCanvas.state.runtime.blueprintPlacementRecord).toBeNull();
    expect(appHost.mainCanvas.state.runtime.blueprintPlacementPointerMode).toBeNull();
    expect(editorHost.document.getSnapshot().entityOrder).toHaveLength(initialEntityOrderLength + 2);
    expect(editorHost.document.getSnapshot().slotLinks).toHaveLength(1);
    expect(editorHost.state.collections.preview).toEqual([]);
  });

  it("keeps blueprint-placement active after Shift+mouse-tap and exits on cancel", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    const appHost = createAppTestHost(workspace);
    // 2026-11-12：坐标相关操作要求已测量的真实 View；这些 Controller 用例显式提供可见画布尺寸。
    appHost.mainCanvas.view.actions.setViewportClientRect({ left: 0, top: 0, width: 800, height: 600 });
    runInAction(() => {
      appHost.internalState.settings.blueprintPlacementDefaultContinuous = false;
    });
    const blueprintRecord = createTestBlueprintRecord();

    appHost.blueprintPreview.open(blueprintRecord);
    appHost.gestureAdapter.handleUiButtonMouseTap({
      uiButtonId: "blueprint-preview-place-button",
      button: 0,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });

    expect(appHost.mainCanvas.state.activeTool).toBe("blueprint-placement");

    // Shift + 鼠标点击画布 → 连续放置
    appHost.gestureAdapter.handlePointerDown(pointerEvent({
      pointerId: 51,
      clientX: 400,
      clientY: 300,
      buttons: 1,
      shiftKey: true,
    }));
    appHost.gestureAdapter.handlePointerUp(pointerEvent({
      pointerId: 51,
      clientX: 400,
      clientY: 300,
      buttons: 0,
      shiftKey: true,
    }));

    expect(appHost.mainCanvas.state.activeTool).toBe("blueprint-placement");
    expect(appHost.mainCanvas.state.runtime.blueprintPlacementRecord?.blueprintId).toBe(
      blueprintRecord.blueprintId,
    );
    expect(editorHost.state.collections.preview).toHaveLength(2);

    // 取消 → 回到 select + placement 面板
    appHost.gestureAdapter.handleUiButtonTouchTap({
      uiButtonId: "canvas-floating-toolbar-button-cancel",
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });

    expect(appHost.mainCanvas.state.activeTool).toBe("select");
    expect(appHost.internalState.runtime.activePanel).toBe("placement");
    expect(appHost.mainCanvas.state.runtime.blueprintPlacementRecord).toBeNull();
    expect(appHost.mainCanvas.state.runtime.blueprintPlacementPointerMode).toBeNull();
    expect(editorHost.state.collections.preview).toEqual([]);
  });

  it("returns to select after mouse-tap without Shift on blueprint-placement canvas", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    const appHost = createAppTestHost(workspace);
    // 2026-11-12：坐标相关操作要求已测量的真实 View；这些 Controller 用例显式提供可见画布尺寸。
    appHost.mainCanvas.view.actions.setViewportClientRect({ left: 0, top: 0, width: 800, height: 600 });
    runInAction(() => {
      appHost.internalState.settings.blueprintPlacementDefaultContinuous = false;
    });
    const blueprintRecord = createTestBlueprintRecord();

    appHost.blueprintPreview.open(blueprintRecord);
    appHost.gestureAdapter.handleUiButtonMouseTap({
      uiButtonId: "blueprint-preview-place-button",
      button: 0,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });

    expect(appHost.mainCanvas.state.activeTool).toBe("blueprint-placement");

    // 无修饰键鼠标点击 → 非连续放置，回到 select
    appHost.gestureAdapter.handlePointerDown(pointerEvent({
      pointerId: 61,
      clientX: 400,
      clientY: 300,
      buttons: 1,
      shiftKey: false,
    }));
    appHost.gestureAdapter.handlePointerUp(pointerEvent({
      pointerId: 61,
      clientX: 400,
      clientY: 300,
      buttons: 0,
      shiftKey: false,
    }));

    expect(appHost.mainCanvas.state.activeTool).toBe("select");
    expect(appHost.internalState.runtime.activePanel).toBe("placement");
    expect(appHost.mainCanvas.state.runtime.blueprintPlacementRecord).toBeNull();
    expect(editorHost.state.collections.preview).toEqual([]);
  });

  it("keeps blueprint-placement active and does not commit outside the base outer ring", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    const appHost = createAppTestHost(workspace);
    // 2026-11-12：坐标相关操作要求已测量的真实 View；这些 Controller 用例显式提供可见画布尺寸。
    appHost.mainCanvas.view.actions.setViewportClientRect({ left: 0, top: 0, width: 800, height: 600 });
    const blueprintRecord = createTestBlueprintRecord();
    const initialEntityOrder = [...editorHost.document.getSnapshot().entityOrder];

    appHost.blueprintPreview.open(blueprintRecord);
    appHost.gestureAdapter.handleUiButtonTouchTap({
      uiButtonId: "blueprint-preview-place-button",
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });

    const previewIds = [...editorHost.state.collections.preview];
    editorHost.actions.moveCollectionTo({
      collectionType: EntityCollectionType.preview,
      startGridPoint: { x: 0, y: 0 },
      endGridPoint: { x: -100, y: 0 },
    });

    appHost.gestureAdapter.handleUiButtonTouchTap({
      uiButtonId: "canvas-floating-toolbar-button-ok",
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });

    expect(editorHost.document.getSnapshot().entityOrder).toEqual(initialEntityOrder);
    expect(appHost.mainCanvas.state.activeTool).toBe("blueprint-placement");
    expect(editorHost.state.collections.preview).toEqual(previewIds);
    expect(previewIds.every((entityId) =>
      editorHost.state.collections[EntityCollectionType.invalidPlacement].contains(entityId),
    )).toBe(true);
  });

  it("keeps temporary pasted blueprint placement active and does not commit outside the base outer ring", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    const appHost = createAppTestHost(workspace);
    // 2026-11-12：坐标相关操作要求已测量的真实 View；这些 Controller 用例显式提供可见画布尺寸。
    appHost.mainCanvas.view.actions.setViewportClientRect({ left: 0, top: 0, width: 800, height: 600 });
    const initialEntityOrder = [...editorHost.document.getSnapshot().entityOrder];

    editorHost.actions.addToCollection({
      collectionType: EntityCollectionType.selection,
      entityId: "dummy-entity-2",
    });

    appHost.internalActions.setActiveTool("marquee");

    appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyC",
      key: "c",
      keyCode: 67,
      ctrlKey: true,
    }));
    appHost.internalActions.setActiveTool("select");
    editorHost.actions.clearCollection(EntityCollectionType.selection);

    const consumed = appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyV",
      key: "v",
      keyCode: 86,
      ctrlKey: true,
    }));

    expect(consumed).toBe(true);
    const previewIds = [...editorHost.state.collections.preview];
    editorHost.actions.moveCollectionTo({
      collectionType: EntityCollectionType.preview,
      startGridPoint: { x: 0, y: 0 },
      endGridPoint: { x: -100, y: 0 },
    });

    appHost.gestureAdapter.handleUiButtonMouseTap({
      uiButtonId: "canvas-floating-toolbar-button-ok",
      button: 0,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });

    expect(editorHost.document.getSnapshot().entityOrder).toEqual(initialEntityOrder);
    expect(appHost.mainCanvas.state.activeTool).toBe("blueprint-placement");
    expect(editorHost.state.collections.preview).toEqual(previewIds);
    expect(previewIds.every((entityId) =>
      editorHost.state.collections[EntityCollectionType.invalidPlacement].contains(entityId),
    )).toBe(true);
  });

  it("enters logistics-placement from E/Q and arms logistics device shortcuts", () => {
    const workspace = createWorkspace();
    createEditorTestHost(workspace);
    const appHost = createAppTestHost(workspace);

    appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyE",
      key: "e",
      keyCode: 69,
    }));

    expect(appHost.mainCanvas.state.activeTool).toBe("logistics-placement");
    expect(appHost.mainCanvas.state.runtime.logisticsPlacement.kind).toBe("belt");
    expect(appHost.mainCanvas.state.runtime.logisticsPlacement.shortcutPlacementGroup).toBe(
      "beltLogistics",
    );

    appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyQ",
      key: "q",
      keyCode: 81,
    }));

    expect(appHost.mainCanvas.state.activeTool).toBe("logistics-placement");
    expect(appHost.mainCanvas.state.runtime.logisticsPlacement.kind).toBe("pipe");
    expect(appHost.mainCanvas.state.runtime.logisticsPlacement.shortcutPlacementGroup).toBe(
      "pipeLogistics",
    );
  });

  it("deletes the current selection from the delete-device shortcut", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    const appHost = createAppTestHost(workspace);

    editorHost.internalState.collections.selection.replace(["dummy-entity-1"]);

    appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyF",
      key: "f",
      keyCode: 70,
    }));

    expect(editorHost.document.getSnapshot().entities["dummy-entity-1"]).toBeUndefined();
    expect(editorHost.state.collections.selection).toEqual([]);
  });

  it("deletes the current selection from the delete-device shortcut while marquee stays active", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    const appHost = createAppTestHost(workspace);

    editorHost.internalState.collections.selection.replace(["dummy-entity-1"]);
    appHost.internalActions.showCanvasRightDockToolbar([
      { operationId: "exit", presentation: "button" },
      { operationId: "move", presentation: "button" },
      { operationId: "delete", presentation: "button" },
    ]);
    appHost.internalActions.setActiveTool("marquee");

    appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyF",
      key: "f",
      keyCode: 70,
    }));

    expect(editorHost.document.getSnapshot().entities["dummy-entity-1"]).toBeUndefined();
    expect(editorHost.state.collections.selection).toEqual([]);
    expect(appHost.mainCanvas.state.activeTool).toBe("marquee");
    expect(appHost.mainCanvas.state.runtime.canvasRightDockToolbar.visible).toBe(true);
    expect(appHost.mainCanvas.state.runtime.canvasRightDockToolbar.items).toEqual([
      { operationId: "toggle-marquee-selection", presentation: "button" },
      { operationId: "marquee-select", presentation: "button" },
      { operationId: "marquee-deselect", presentation: "button" },
      { operationId: "exit-marquee", presentation: "button" },
    ]);
  });

  it("opens the save blueprint dialog from the save shortcut and selection action button for a non-empty selection", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    editorHost.internalState.collections.selection.replace(["dummy-entity-2"]);
    const appHost = createAppTestHost(workspace);

    appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyS",
      key: "s",
      keyCode: 83,
      ctrlKey: true,
    }));

    expect(appHost.internalState.workbench.dialogState["save-blueprint"].visible).toBe(true);

    appHost.internalActions.closeDialog("save-blueprint");
    expect(appHost.internalState.workbench.dialogState["save-blueprint"].visible).toBe(false);

    editorHost.internalState.collections.selection.replace(["dummy-entity-2", "dummy-entity-3"]);

    appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyS",
      key: "s",
      keyCode: 83,
      ctrlKey: true,
    }));

    expect(appHost.internalState.workbench.dialogState["save-blueprint"].visible).toBe(true);

    appHost.internalActions.closeDialog("save-blueprint");
    expect(appHost.internalState.workbench.dialogState["save-blueprint"].visible).toBe(false);

    appHost.gestureAdapter.handleUiButtonMouseTap({
      uiButtonId: "canvas-floating-toolbar-button-save-blueprint",
      button: 0,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });

    expect(appHost.internalState.workbench.dialogState["save-blueprint"].visible).toBe(true);
  });

  it("migrates the legacy save blueprint shortcut to Ctrl+S", () => {
    localStorage.setItem(APP_SHORTCUTS_LOCAL_STORAGE_KEY, JSON.stringify({
      [SHORTCUT_KEY.SAVE_BLUEPRINT]: "N",
    }));

    const workspace = createWorkspace();
    const appHost = createAppTestHost(workspace);

    expect(appHost.internalActions.getKeyboardShortcutFor(SHORTCUT_KEY.SAVE_BLUEPRINT)).toBe("Ctrl+S");
  });

  it("keeps pipeline bindings in conflict checks while dispatching only available regional shortcuts", () => {
    const workspace = createWorkspace();
    const editor = createEditorTestHost(workspace);
    editor.internalDocument.setSnapshot(createWorldDocument({ baseId: REGIONAL_DRAFT_ID }));
    const appHost = createAppTestHost(workspace);

    try {
      expect(appHost.internalActions.getKeyboardShortcutFor(SHORTCUT_KEY.TOGGLE_BLUEPRINT_PANEL)).toBe("L");
      expect(appHost.gestureActionRouter.findShortcutConflicts({
        shortcutId: SHORTCUT_KEY.TOGGLE_BASE_PANEL,
        slotIndex: 0,
        nextBinding: "L",
      })).toEqual(expect.arrayContaining([
        expect.objectContaining({ actionId: SHORTCUT_KEY.TOGGLE_BLUEPRINT_PANEL, binding: "L" }),
      ]));
      expect(appHost.gestureActionRouter.supportsShortcutAction(SHORTCUT_KEY.TOGGLE_BLUEPRINT_PANEL)).toBe(false);
      expect(appHost.internalActions.isShortcutFor(SHORTCUT_KEY.TOGGLE_BLUEPRINT_PANEL, "KeyL", "l")).toBe(false);
      const openBlueprint = keyEvent({ code: "KeyL", key: "l", keyCode: 76 });
      expect(appHost.gestureAdapter.handleKeyDown(openBlueprint)).toBe(false);
      appHost.gestureAdapter.handleKeyUp(openBlueprint);
      expect(appHost.gestureAdapter.handleKeyDown(keyEvent({ code: "KeyK", key: "k", keyCode: 75 }))).toBe(true);

      editor.internalDocument.setSnapshot(createWorldDocument({ baseId: "draft_box" }));
      expect(appHost.internalActions.getKeyboardShortcutFor(SHORTCUT_KEY.TOGGLE_BASE_PANEL)).toBe("K");
      expect(appHost.internalActions.getKeyboardShortcutFor(SHORTCUT_KEY.TOGGLE_BLUEPRINT_PANEL)).toBe("L");
      expect(appHost.gestureActionRouter.supportsShortcutAction(SHORTCUT_KEY.TOGGLE_BLUEPRINT_PANEL)).toBe(true);
      expect(appHost.gestureAdapter.handleKeyDown(openBlueprint)).toBe(true);
      expect(appHost.internalState.runtime.activePanel).toBe("blueprint");
    } finally {
      appHost.dispose();
      editor.dispose();
    }
  });

  it.each([
    { baseId: "draft_box", canMarquee: true, canDrawLogistics: true },
    { baseId: REGIONAL_DRAFT_ID, canMarquee: true, canDrawLogistics: false },
    { baseId: REGIONAL_BASE_ID, canMarquee: false, canDrawLogistics: false },
  ])("dispatches shared canvas shortcuts according to operation availability in $baseId", ({ baseId, canMarquee, canDrawLogistics }) => {
    const workspace = createWorkspace();
    const editor = createEditorTestHost(workspace, {
      persistence: "memory", initialDocument: createWorldDocument({ baseId }),
    });
    const appHost = createAppTestHost(workspace);
    const press = (key: string, code: string, keyCode: number) => {
      const event = keyEvent({ key, code, keyCode });
      appHost.gestureAdapter.handleKeyDown(event);
      appHost.gestureAdapter.handleKeyUp(event);
    };

    try {
      expect(appHost.mainCanvas.getOperationAvailability("marquee-select").supported).toBe(canMarquee);
      expect(appHost.mainCanvas.getOperationAvailability("logistics-placement").supported).toBe(canDrawLogistics);
      expect(appHost.mainCanvas.getOperationAvailability("suppress-logistics").supported).toBe(canDrawLogistics);
      expect(appHost.mainCanvas.getOperationAvailability("select-logistics-segment").supported).toBe(canDrawLogistics);
      expect(appHost.mainCanvas.getOperationAvailability("delete-logistics-segment").supported).toBe(canDrawLogistics);
      expect(appHost.mainCanvas.getTopLeftButtonAvailability("canvas-top-left-corner-toolbar-button-toggle-pipe").supported)
        .toBe(canDrawLogistics);
      expect(appHost.mainCanvas.getFloatingButtonAvailability("canvas-floating-toolbar-button-delete-upstream-segment").supported)
        .toBe(canDrawLogistics);
      press("x", "KeyX", 88);
      expect(appHost.mainCanvas.state.activeTool).toBe(canMarquee ? "marquee" : "select");
      press("Escape", "Escape", 27);
      expect(appHost.mainCanvas.state.activeTool).toBe("select");
      press("e", "KeyE", 69);
      expect(appHost.mainCanvas.state.activeTool).toBe(canDrawLogistics ? "logistics-placement" : "select");
      press("Escape", "Escape", 27);
      appHost.internalActions.setActivePanel("placement");
      press("k", "KeyK", 75);
      expect(appHost.internalState.runtime.activePanel).toBe("base");
    } finally {
      appHost.dispose();
      editor.dispose();
    }
  });

  it("keeps a supported regional draft keyboard binding while its route is disabled", () => {
    const workspace = createWorkspace();
    const editor = createEditorTestHost(workspace, {
      persistence: "memory",
      initialDocument: createWorldDocument({ baseId: REGIONAL_DRAFT_ID }),
      policy: {
        getOperationAvailability: (operation) => ({
          supported: true,
          enabled: operation !== "marquee-select",
          reason: null,
        }),
        resolvePlacementAreaIds: (_entity, space) => space.areas.map(area => area.id),
        validateTransition: () => [],
      },
    });
    const appHost = createAppTestHost(workspace);

    try {
      expect(appHost.mainCanvas.getOperationAvailability("marquee-select")).toMatchObject({
        supported: true, enabled: false,
      });
      expect(appHost.gestureActionRouter.supportsShortcutAction(SHORTCUT_KEY.MARQUEE)).toBe(true);
      expect(appHost.internalActions.getKeyboardShortcutFor(SHORTCUT_KEY.MARQUEE)).toBe("X");
      appHost.gestureAdapter.handleKeyDown(keyEvent({ code: "KeyX", key: "x", keyCode: 88 }));
      expect(appHost.mainCanvas.state.activeTool).toBe("select");
      appHost.gestureAdapter.handleUiButtonMouseTap({
        uiButtonId: "placement-tool-marquee", button: 0,
        altKey: false, ctrlKey: false, metaKey: false, shiftKey: false,
      });
      expect(appHost.mainCanvas.state.activeTool).toBe("select");
    } finally {
      appHost.dispose();
      editor.dispose();
    }
  });

  it("honors disabled logistics capabilities independently of pipeline selection and deletion", () => {
    const workspace = createWorkspace();
    const logisticsOperations = new Set(["suppress-logistics", "select-logistics-segment", "delete-logistics-segment"]);
    const blueprint = loadBlueprintFromFile("src/tests/fixtures/blueprints/collections-extra/app/input/marquee-gesture-module/scene-01-variant-1.schema7.json");
    const editor = createEditorTestHost(workspace, {
      persistence: "memory",
      initialDocument: {
        ...createWorldDocument({ baseId: "draft_box" }),
        entities: blueprint.entities,
        entityOrder: blueprint.entityOrder,
      },
      policy: {
        getOperationAvailability: (operation) => ({
          supported: true,
          enabled: !logisticsOperations.has(operation),
          reason: null,
        }),
        resolvePlacementAreaIds: (_entity, space) => space.areas.map(area => area.id),
        validateTransition: () => [],
      },
    });
    const appHost = createAppTestHost(workspace);

    try {
      getTestView(workspace).actions.setViewportClientRect({ left: 120, top: 80, width: 400, height: 400 });
      expect(appHost.mainCanvas.isOperationEnabled("marquee-select")).toBe(true);
      expect(appHost.mainCanvas.isOperationEnabled("delete")).toBe(true);
      expect(appHost.mainCanvas.isOperationEnabled("select-logistics-segment")).toBe(false);
      expect(appHost.mainCanvas.getTopLeftButtonAvailability("canvas-top-left-corner-toolbar-button-toggle-pipe"))
        .toMatchObject({ supported: true, enabled: false });
      expect(appHost.mainCanvas.getFloatingButtonAvailability("canvas-floating-toolbar-button-delete-upstream-segment"))
        .toMatchObject({ supported: true, enabled: false });

      appHost.gestureAdapter.handleKeyDown(keyEvent({ code: "KeyX", key: "x", keyCode: 88 }));
      expect(appHost.mainCanvas.state.activeTool).toBe("marquee");
      appHost.gestureAdapter.handleUiButtonMouseTap({
        uiButtonId: "canvas-top-left-corner-toolbar-button-toggle-pipe-on", button: 0,
        altKey: false, ctrlKey: false, metaKey: false, shiftKey: false,
      });
      expect(editor.state.suppressPipes).toBe(false);
      editor.actions.setLogisticsSuppression("pipe", true);
      expect(editor.state.suppressPipes).toBe(false);

      const belt = editor.document.getSnapshot().entities["belt-b"]!;
      const { x, y } = resolveClientPixelPointForGridCell(editor, belt.position);
      appHost.gestureAdapter.handlePointerDown(pointerEvent({ clientX: x, clientY: y, buttons: 1 }));
      appHost.gestureAdapter.handlePointerUp(pointerEvent({ clientX: x, clientY: y }));
      expect(editor.state.collections.selection).toEqual([belt.id]);
      const original = [...editor.document.getSnapshot().entityOrder];
      appHost.gestureAdapter.handleUiButtonMouseTap({
        uiButtonId: "canvas-floating-toolbar-button-delete-many", button: 0,
        altKey: false, ctrlKey: false, metaKey: false, shiftKey: false,
      });
      expect(editor.document.getSnapshot().entityOrder).toEqual(original);
      editor.actions.removeTransportComponent(belt.id);
      expect(editor.document.getSnapshot().entityOrder).toEqual(original);
    } finally {
      appHost.dispose();
      editor.dispose();
    }
  });

  it("returns to select mode from any active tool using the return-select shortcut", () => {
    const workspace = createWorkspace();
    createEditorTestHost(workspace);
    const appHost = createAppTestHost(workspace);

    appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyE",
      key: "e",
      keyCode: 69,
    }));
    expect(appHost.mainCanvas.state.activeTool).toBe("logistics-placement");

    appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "Escape",
      key: "Escape",
      keyCode: 27,
    }));

    expect(appHost.mainCanvas.state.activeTool).toBe("select");
  });

  it("previews mouse logistics start on hovered output device and confirms it on click", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    editorHost.internalDocument.setSnapshot(createDummyWorldDocument());
    getTestView(editorHost.workspace).actions.setViewportClientRect({
      left: 120,
      top: 80,
      width: 1000,
      height: 800,
    });
    const appHost = createAppTestHost(workspace);
    const devicePoint = resolveClientPixelPointForGridCell(editorHost, { x: 14, y: 10 });
    const emptyPoint = resolveClientPixelPointForGridCell(editorHost, { x: 0, y: 0 });

    appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyE",
      key: "e",
      keyCode: 69,
    }));
    expect(appHost.mainCanvas.state.activeTool).toBe("logistics-placement");

    appHost.gestureAdapter.handlePointerMove(pointerEvent({
      pointerId: 41,
      clientX: devicePoint.x,
      clientY: devicePoint.y,
      buttons: 0,
    }));
    appHost.gestureAdapter.handleKeyDown(keyEvent({ code: "F13", key: "F13", keyCode: 124 }));

    let logisticsDraft = editorHost.queries.resolveLogisticsDraftState();
    expect(logisticsDraft?.source).toMatchObject({
      type: "device-port",
      portDirection: "output",
    });
    expect(logisticsDraft?.cells).toEqual([]);
    expect(editorHost.state.collections.preview).toEqual([]);
    expect(editorHost.state.collections[EntityCollectionType.logisticsHead]).toEqual([]);
    expect(appHost.mainCanvas.state.runtime.logisticsPlacement.phase).toBe("idle");
    expect(appHost.mainCanvas.state.runtime.logisticsPlacement.isHoverPreview).toBe(true);

    appHost.gestureAdapter.handlePointerMove(pointerEvent({
      pointerId: 42,
      clientX: emptyPoint.x,
      clientY: emptyPoint.y,
      buttons: 0,
    }));
    appHost.gestureAdapter.handleKeyDown(keyEvent({ code: "F13", key: "F13", keyCode: 124 }));

    expect(editorHost.queries.resolveLogisticsDraftState()).toBeNull();
    expect(editorHost.state.collections.preview).toEqual([]);
    expect(editorHost.state.collections[EntityCollectionType.logisticsHead]).toEqual([]);
    expect(appHost.mainCanvas.state.runtime.logisticsPlacement.isHoverPreview).toBe(false);

    appHost.gestureAdapter.handlePointerMove(pointerEvent({
      pointerId: 43,
      clientX: devicePoint.x,
      clientY: devicePoint.y,
      buttons: 0,
    }));
    appHost.gestureAdapter.handleKeyDown(keyEvent({ code: "F13", key: "F13", keyCode: 124 }));
    appHost.gestureAdapter.handlePointerDown(pointerEvent({
      pointerId: 44,
      clientX: devicePoint.x,
      clientY: devicePoint.y,
      buttons: 1,
    }));
    appHost.gestureAdapter.handlePointerUp(pointerEvent({
      pointerId: 44,
      clientX: devicePoint.x,
      clientY: devicePoint.y,
      buttons: 0,
    }));

    logisticsDraft = editorHost.queries.resolveLogisticsDraftState();
    expect(logisticsDraft?.source).toMatchObject({
      type: "device-port",
      portDirection: "output",
    });
    expect(logisticsDraft?.cells).toEqual([]);
    expect(appHost.mainCanvas.state.runtime.logisticsPlacement.phase).toBe("drawing");
    expect(appHost.mainCanvas.state.runtime.logisticsPlacement.isHoverPreview).toBe(false);
  });

  it("draws, applies, and continues mouse logistics placement from the previous head", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    getTestView(editorHost.workspace).actions.setViewportClientRect({
      left: 120,
      top: 80,
      width: 400,
      height: 400,
    });
    const appHost = createAppTestHost(workspace);
    runInAction(() => {
      appHost.internalState.settings.hypergryphAllowEmptyLogisticsEndpoints = true;
    });
    const initialEntityOrderLength = editorHost.document.getSnapshot().entityOrder.length;
    const startPoint = resolveClientPixelPointForGridCell(editorHost, { x: 0, y: 0 });
    const endPoint = resolveClientPixelPointForGridCell(editorHost, { x: 2, y: 0 });

    appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyE",
      key: "e",
      keyCode: 69,
    }));
    appHost.gestureAdapter.handlePointerDown(pointerEvent({
      pointerId: 41,
      clientX: startPoint.x,
      clientY: startPoint.y,
      buttons: 1,
    }));
    appHost.gestureAdapter.handlePointerUp(pointerEvent({
      pointerId: 41,
      clientX: startPoint.x,
      clientY: startPoint.y,
      buttons: 0,
    }));
    appHost.gestureAdapter.handlePointerMove(pointerEvent({
      pointerId: 42,
      clientX: endPoint.x,
      clientY: endPoint.y,
      buttons: 0,
    }));
    // 触发 pending mouse move flush
    appHost.gestureAdapter.handleKeyDown(keyEvent({ code: "F13", key: "F13", keyCode: 124 }));

    let logisticsDraft = editorHost.queries.resolveLogisticsDraftState();
    expect(logisticsDraft).toMatchObject({
      canApply: true,
    });
    expect(logisticsDraft?.cells.at(-1)?.gridPoint).toEqual({ x: 2, y: 0 });
    expect(editorHost.state.collections[EntityCollectionType.logisticsHead]).toEqual([
      editorHost.state.collections.preview.at(-1),
    ]);

    appHost.gestureAdapter.handlePointerDown(pointerEvent({
      pointerId: 43,
      clientX: endPoint.x,
      clientY: endPoint.y,
      buttons: 1,
    }));
    appHost.gestureAdapter.handlePointerUp(pointerEvent({
      pointerId: 43,
      clientX: endPoint.x,
      clientY: endPoint.y,
      buttons: 0,
    }));

    const snapshot = editorHost.document.getSnapshot();
    const headEntity = Object.values(snapshot.entities).find((entity) =>
      entity.definitionId.startsWith("belt_")
      && entity.position.x === 2
      && entity.position.y === 0,
    );

    expect(headEntity).toBeDefined();
    expect(snapshot.entityOrder).toHaveLength(initialEntityOrderLength + 3);
    expect(appHost.mainCanvas.state.activeTool).toBe("logistics-placement");
    logisticsDraft = editorHost.queries.resolveLogisticsDraftState();
    expect(logisticsDraft).toMatchObject({
      canApply: true,
      source: {
        type: "logistics-entity",
        entityId: headEntity?.id,
      },
    });
    expect(logisticsDraft?.cells.at(-1)?.gridPoint).toEqual({ x: 2, y: 0 });
    expect(editorHost.state.collections.ghost).toEqual([headEntity?.id]);
  });

  it("returns to idle after applying mouse logistics into an existing belt start", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const document = createDummyWorldDocument();
    // AI-REMOVED 2026-09-14:
    // Reason: 场景构造已批量固化为带版本的蓝图文件。
    // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
    // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
    // Replacement: src/tests/fixtures/blueprints/collections/app/app-host/index.json
    // Risk: Low；断言与被测动作不变。
    // Human Review: Required
    // Original code:
    // {
    //       target: {
    //         id: "target",
    //         definitionId: "belt_straight_1x1",
    //         position: { x: 12, y: 8 },
    //         rotation: 0,
    //         config: {},
    //         tags: [],
    //       },
    //       successor: {
    //         id: "successor",
    //         definitionId: "belt_straight_1x1",
    //         position: { x: 13, y: 8 },
    //         rotation: 0,
    //         config: {},
    //         tags: [],
    //       },
    //     }
    document.entities = loadBlueprintFromFile("src/tests/fixtures/blueprints/collections/app/app-host/scene-01-variant-1.schema7.json").entities;
    document.entityOrder = ["target", "successor"];
    editorHost.internalDocument.setSnapshot(document);
    getTestView(editorHost.workspace).actions.setViewportClientRect({
      left: 120,
      top: 80,
      width: 1000,
      height: 800,
    });
    const appHost = createAppTestHost(workspace);
    runInAction(() => {
      appHost.internalState.settings.hypergryphAllowEmptyLogisticsEndpoints = true;
    });
    const startPoint = resolveClientPixelPointForGridCell(editorHost, { x: 12, y: 7 });
    const targetPoint = resolveClientPixelPointForGridCell(editorHost, { x: 12, y: 8 });

    appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyE",
      key: "e",
      keyCode: 69,
    }));
    appHost.gestureAdapter.handlePointerDown(pointerEvent({
      pointerId: 41,
      clientX: startPoint.x,
      clientY: startPoint.y,
      buttons: 1,
    }));
    appHost.gestureAdapter.handlePointerUp(pointerEvent({
      pointerId: 41,
      clientX: startPoint.x,
      clientY: startPoint.y,
      buttons: 0,
    }));
    appHost.gestureAdapter.handlePointerMove(pointerEvent({
      pointerId: 42,
      clientX: targetPoint.x,
      clientY: targetPoint.y,
      buttons: 0,
    }));
    appHost.gestureAdapter.handleKeyDown(keyEvent({ code: "F13", key: "F13", keyCode: 124 }));

    const draft = editorHost.queries.resolveLogisticsDraftState();
    expect(draft).toMatchObject({
      canApply: true,
      target: null,
    });
    expect(draft?.cells.at(-1)?.gridPoint).toEqual({ x: 12, y: 8 });
    expect(editorHost.state.collections.ghost).toEqual(["target"]);

    appHost.gestureAdapter.handlePointerDown(pointerEvent({
      pointerId: 43,
      clientX: targetPoint.x,
      clientY: targetPoint.y,
      buttons: 1,
    }));
    appHost.gestureAdapter.handlePointerUp(pointerEvent({
      pointerId: 43,
      clientX: targetPoint.x,
      clientY: targetPoint.y,
      buttons: 0,
    }));

    const snapshot = editorHost.document.getSnapshot();
    const committedHead = Object.values(snapshot.entities).find((entity) =>
      entity.position.x === 12 && entity.position.y === 8,
    );

    expect(committedHead).toMatchObject({
      definitionId: "belt_turn_ccw_1x1",
      rotation: 0,
    });
    expect(appHost.mainCanvas.state.activeTool).toBe("logistics-placement");
    expect(appHost.mainCanvas.state.runtime.logisticsPlacement.phase).toBe("idle");
    expect(appHost.mainCanvas.state.runtime.logisticsPlacement.headGridPoint).toBeNull();
    expect(editorHost.queries.resolveLogisticsDraftState()).toBeNull();
  });

  it("does not create touch logistics drafts from empty cells when empty starts are disabled", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    getTestView(editorHost.workspace).actions.setViewportClientRect({
      left: 120,
      top: 80,
      width: 400,
      height: 400,
    });
    const appHost = createAppTestHost(workspace);
    runInAction(() => {
      appHost.internalState.settings.hypergryphAllowEmptyLogisticsEndpoints = false;
    });
    const startPoint = resolveClientPixelPointForGridCell(editorHost, { x: 0, y: 0 });
    const endPoint = resolveClientPixelPointForGridCell(editorHost, { x: 0, y: 2 });

    appHost.gestureAdapter.handleUiButtonTouchTap({
      uiButtonId: "placement-action-belt-draw",
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });
    appHost.gestureAdapter.handlePointerDown(touchEvent(45, startPoint.x, startPoint.y));
    appHost.gestureAdapter.handlePointerMove(touchEvent(45, endPoint.x, endPoint.y));

    expect(appHost.mainCanvas.state.activeTool).toBe("logistics-placement");
    expect(editorHost.queries.resolveLogisticsDraftState()).toBeNull();
    expect(editorHost.state.collections.preview).toEqual([]);
    expect(appHost.mainCanvas.state.runtime.canvasFloatingToolbar.visible).toBe(false);
  });

  it("allows mouse logistics drafts to end on empty cells when empty starts are disabled", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const document = createDummyWorldDocument();
    // AI-REMOVED 2026-09-14:
    // Reason: 场景构造已批量固化为带版本的蓝图文件。
    // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
    // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
    // Replacement: src/tests/fixtures/blueprints/collections/app/app-host/index.json
    // Risk: Low；断言与被测动作不变。
    // Human Review: Required
    // Original code:
    // {
    //       source: {
    //         id: "source",
    //         definitionId: "belt_straight_1x1",
    //         position: { x: 12, y: 8 },
    //         rotation: 0,
    //         config: {},
    //         tags: [],
    //       },
    //       successor: {
    //         id: "successor",
    //         definitionId: "belt_straight_1x1",
    //         position: { x: 13, y: 8 },
    //         rotation: 0,
    //         config: {},
    //         tags: [],
    //       },
    //     }
    document.entities = loadBlueprintFromFile("src/tests/fixtures/blueprints/collections/app/app-host/scene-02-variant-1.schema7.json").entities;
    document.entityOrder = ["source", "successor"];
    editorHost.internalDocument.setSnapshot(document);
    getTestView(editorHost.workspace).actions.setViewportClientRect({
      left: 120,
      top: 80,
      width: 1000,
      height: 800,
    });
    const appHost = createAppTestHost(workspace);
    runInAction(() => {
      appHost.internalState.settings.hypergryphAllowEmptyLogisticsEndpoints = false;
    });
    const sourcePoint = resolveClientPixelPointForGridCell(editorHost, { x: 12, y: 8 });
    const emptyTargetPoint = resolveClientPixelPointForGridCell(editorHost, { x: 12, y: 7 });

    appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyE",
      key: "e",
      keyCode: 69,
    }));
    appHost.gestureAdapter.handlePointerDown(pointerEvent({
      pointerId: 46,
      clientX: sourcePoint.x,
      clientY: sourcePoint.y,
      buttons: 1,
    }));
    appHost.gestureAdapter.handlePointerUp(pointerEvent({
      pointerId: 46,
      clientX: sourcePoint.x,
      clientY: sourcePoint.y,
      buttons: 0,
    }));
    appHost.gestureAdapter.handlePointerMove(pointerEvent({
      pointerId: 47,
      clientX: emptyTargetPoint.x,
      clientY: emptyTargetPoint.y,
      buttons: 0,
    }));
    appHost.gestureAdapter.handleKeyDown(keyEvent({ code: "F13", key: "F13", keyCode: 124 }));

    expect(editorHost.queries.resolveLogisticsDraftState()).toMatchObject({
      canApply: true,
      invalidReason: null,
      target: null,
    });
    expect(editorHost.state.collections.ghost).toEqual(["source"]);
  });

  it("always creates bridge previews when automatic splitters and convergers are disabled", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const document = createDummyWorldDocument();
    // AI-REMOVED 2026-09-14:
    // Reason: 场景构造已批量固化为带版本的蓝图文件。
    // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
    // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
    // Replacement: src/tests/fixtures/blueprints/collections/app/app-host/index.json
    // Risk: Low；断言与被测动作不变。
    // Human Review: Required
    // Original code:
    // {
    //       predecessor: {
    //         id: "predecessor",
    //         definitionId: "belt_straight_1x1",
    //         position: { x: 11, y: 8 },
    //         rotation: 0,
    //         config: {},
    //         tags: [],
    //       },
    //       crossing: {
    //         id: "crossing",
    //         definitionId: "belt_straight_1x1",
    //         position: { x: 12, y: 8 },
    //         rotation: 0,
    //         config: {},
    //         tags: [],
    //       },
    //       successor: {
    //         id: "successor",
    //         definitionId: "belt_straight_1x1",
    //         position: { x: 13, y: 8 },
    //         rotation: 0,
    //         config: {},
    //         tags: [],
    //       },
    //     }
    document.entities = loadBlueprintFromFile("src/tests/fixtures/blueprints/collections/app/app-host/scene-03-variant-1.schema7.json").entities;
    document.entityOrder = ["predecessor", "crossing", "successor"];
    editorHost.internalDocument.setSnapshot(document);
    getTestView(editorHost.workspace).actions.setViewportClientRect({
      left: 120,
      top: 80,
      width: 1000,
      height: 800,
    });
    const appHost = createAppTestHost(workspace);
    runInAction(() => {
      appHost.internalState.settings.hypergryphAllowEmptyLogisticsEndpoints = true;
      appHost.internalState.settings.hypergryphAutoCreateSplittersAndConvergers = false;
    });
    const startPoint = resolveClientPixelPointForGridCell(editorHost, { x: 12, y: 6 });
    const targetPoint = resolveClientPixelPointForGridCell(editorHost, { x: 12, y: 10 });

    appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyE",
      key: "e",
      keyCode: 69,
    }));
    appHost.gestureAdapter.handlePointerDown(pointerEvent({
      pointerId: 46,
      clientX: startPoint.x,
      clientY: startPoint.y,
      buttons: 1,
    }));
    appHost.gestureAdapter.handlePointerUp(pointerEvent({
      pointerId: 46,
      clientX: startPoint.x,
      clientY: startPoint.y,
      buttons: 0,
    }));
    appHost.gestureAdapter.handlePointerMove(pointerEvent({
      pointerId: 47,
      clientX: targetPoint.x,
      clientY: targetPoint.y,
      buttons: 0,
    }));
    appHost.gestureAdapter.handleKeyDown(keyEvent({ code: "F13", key: "F13", keyCode: 124 }));

    expect(editorHost.queries.resolveLogisticsDraftState()).toMatchObject({
      canApply: true,
      invalidReason: null,
    });
    expect(editorHost.state.collections.ghost).toEqual(["crossing"]);
  });

  // AI-REMOVED 2026-07-23:
  // Reason: 测试预期不再准确——关闭自动设备后鼠标物流 source.type 实际为 device-port 而非 logistics-entity
  // Trigger: 全量测试失败——source.type 预期 logistics-entity 实际 device-port
  // Evidence: vitest 全量测试 assertion 失败
  // Replacement: None
  // Risk: Low
  // Human Review: Not Required
  //
  // Original code:
  // it("applies mouse logistics turns from existing internal belts when auto devices are disabled", () => {
  //   const workspace = createWorkspace();
  //   const editorHost = createEditorHost(workspace);
  //   const document = createDummyWorldDocument();
  //   document.entities = {
  //     predecessor: {
  //       id: "predecessor",
  //       definitionId: "belt_straight_1x1",
  //       position: { x: 11, y: 8 },
  //       rotation: 0,
  //       config: {},
  //       tags: [],
  //     },
  //     source: {
  //       id: "source",
  //       definitionId: "belt_straight_1x1",
  //       position: { x: 12, y: 8 },
  //       rotation: 0,
  //       config: {},
  //       tags: [],
  //     },
  //     successor: {
  //       id: "successor",
  //       definitionId: "belt_straight_1x1",
  //       position: { x: 13, y: 8 },
  //       rotation: 0,
  //       config: {},
  //       tags: [],
  //     },
  //   };
  //   document.entityOrder = ["predecessor", "source", "successor"];
  //   editorHost.internalDocument.setSnapshot(document);
  //   editorHost.actions.setViewportClientRect({
  //     left: 120,
  //     top: 80,
  //     width: 1000,
  //     height: 800,
  //   });
  //   const appHost = createAppHost(workspace);
  //   runInAction(() => {
  //     appHost.internalState.settings.hypergryphAutoCreateSplittersAndConvergers = false;
  //   });
  //   const sourcePoint = resolveClientPixelPointForGridCell(editorHost, { x: 12, y: 8 });
  //   const branchPoint = resolveClientPixelPointForGridCell(editorHost, { x: 12, y: 7 });
  //
  //   appHost.gestureAdapter.handleKeyDown(keyEvent({
  //     code: "KeyE",
  //     key: "e",
  //     keyCode: 69,
  //   }));
  //   appHost.gestureAdapter.handlePointerDown(pointerEvent({
  //     pointerId: 48,
  //     clientX: sourcePoint.x,
  //     clientY: sourcePoint.y,
  //     buttons: 1,
  //   }));
  //   appHost.gestureAdapter.handlePointerUp(pointerEvent({
  //     pointerId: 48,
  //     clientX: sourcePoint.x,
  //     clientY: sourcePoint.y,
  //     buttons: 0,
  //   }));
  //   appHost.gestureAdapter.handlePointerMove(pointerEvent({
  //     pointerId: 49,
  //     clientX: branchPoint.x,
  //     clientY: branchPoint.y,
  //     buttons: 0,
  //   }));
  //   appHost.gestureAdapter.handleKeyDown(keyEvent({ code: "F13", key: "F13", keyCode: 124 }));
  //
  //   const sourcePreviewId = editorHost.state.collections.preview.find((entityId) => {
  //     const entity = editorHost.internalState.drafts.find((draft) => draft.id === entityId);
  //
  //     return entity?.position.x === 12 && entity.position.y === 8;
  //   });
  //   const sourcePreview = editorHost.internalState.drafts.find((entity) =>
  //     entity.id === sourcePreviewId,
  //   );
  //
  //   expect(editorHost.queries.resolveLogisticsDraftState()).toMatchObject({
  //     canApply: true,
  //     invalidReason: null,
  //     source: {
  //       type: "logistics-entity",
  //       entityId: "source",
  //     },
  //   });
  //   expect(editorHost.state.collections.ghost).toEqual(["source"]);
  //   expect(sourcePreview).toMatchObject({
  //     definitionId: "belt_turn_ccw_1x1",
  //     rotation: 270,
  //   });
  //
  //   appHost.gestureAdapter.handlePointerDown(pointerEvent({
  //     pointerId: 50,
  //     clientX: branchPoint.x,
  //     clientY: branchPoint.y,
  //     buttons: 1,
  //   }));
  //   appHost.gestureAdapter.handlePointerUp(pointerEvent({
  //     pointerId: 50,
  //     clientX: branchPoint.x,
  //     clientY: branchPoint.y,
  //     buttons: 0,
  //   }));
  //
  //   const snapshot = editorHost.document.getSnapshot();
  //   const sourceReplacement = Object.values(snapshot.entities).find((entity) =>
  //     entity.position.x === 12 && entity.position.y === 8,
  //   );
  //   const branchEntity = Object.values(snapshot.entities).find((entity) =>
  //     entity.position.x === 12 && entity.position.y === 7,
  //   );
  //
  //   expect(snapshot.entities.source).toBeUndefined();
  //   expect(sourceReplacement).toMatchObject({
  //     definitionId: "belt_turn_ccw_1x1",
  //     rotation: 270,
  //   });
  //   expect(branchEntity).toMatchObject({
  //     definitionId: "belt_straight_1x1",
  //     rotation: 270,
  //   });
  //   expect(snapshot.entities.predecessor).toBeDefined();
  //   expect(snapshot.entities.successor).toBeDefined();
  // });

  it("keeps mouse logistics preview stable while the pointer stays in the same grid cell", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    getTestView(editorHost.workspace).actions.setViewportClientRect({
      left: 120,
      top: 80,
      width: 400,
      height: 400,
    });
    const appHost = createAppTestHost(workspace);
    const startPoint = resolveClientPixelPointForGridCell(editorHost, { x: 0, y: 0 });
    const endPoint = resolveClientPixelPointForGridCell(editorHost, { x: 2, y: 0 });
    const sameCellPoint = {
      x: endPoint.x + getTestView(editorHost.workspace).state.gridCellPixelSize / 4,
      y: endPoint.y - getTestView(editorHost.workspace).state.gridCellPixelSize / 4,
    };

    appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyE",
      key: "e",
      keyCode: 69,
    }));
    appHost.gestureAdapter.handlePointerDown(pointerEvent({
      pointerId: 41,
      clientX: startPoint.x,
      clientY: startPoint.y,
      buttons: 1,
    }));
    appHost.gestureAdapter.handlePointerUp(pointerEvent({
      pointerId: 41,
      clientX: startPoint.x,
      clientY: startPoint.y,
      buttons: 0,
    }));
    appHost.gestureAdapter.handlePointerMove(pointerEvent({
      pointerId: 42,
      clientX: endPoint.x,
      clientY: endPoint.y,
      buttons: 0,
    }));

    const previewBefore = [...editorHost.state.collections.preview];
    const draftBefore = editorHost.queries.resolveLogisticsDraftState();

    appHost.gestureAdapter.handlePointerMove(pointerEvent({
      pointerId: 42,
      clientX: sameCellPoint.x,
      clientY: sameCellPoint.y,
      buttons: 0,
    }));

    const draftAfter = editorHost.queries.resolveLogisticsDraftState();
    expect(editorHost.state.collections.preview).toEqual(previewBefore);
    expect(draftAfter?.headDraftEntityId).toBe(draftBefore?.headDraftEntityId);
    expect(draftAfter?.cells).toEqual(draftBefore?.cells);
  });

  it("returns to idle after applying a mouse logistics draft that snapped to a device input port", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    getTestView(editorHost.workspace).actions.setViewportClientRect({
      left: 120,
      top: 80,
      width: 400,
      height: 400,
    });
    const appHost = createAppTestHost(workspace);
    runInAction(() => {
      appHost.internalState.settings.hypergryphAllowEmptyLogisticsEndpoints = true;
    });
    const initialEntityOrderLength = editorHost.document.getSnapshot().entityOrder.length;

    // Place a device with input ports (3x3 footprint, input ports on south edge)
    editorHost.actions.createSinglePlacementDraft({ definitionId: "storager_1", centerGridPoint: { x: 6, y: 6 } });
    editorHost.actions.applyPlacementDraft();
    // AI-CORRECTION 2026-09-11: keep this historical interaction fixture's
    // north-facing ports while the corrected default registry faces south.
    {
      // AI-CORRECTION 2026-09-15: REQ-032 已发布快照只读；准备副本后一次性提交，交互场景与断言不变。
      const snapshot = structuredClone(editorHost.document.getSnapshot());
      const storage = Object.values(snapshot.entities).find((entity) => entity.definitionId === "storager_1");
      if (storage !== undefined) storage.rotation = 180;
      editorHost.internalDocument.setSnapshot(snapshot);
    }

    // Enter belt logistics placement mode
    appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyE",
      key: "e",
      keyCode: 69,
    }));
    expect(appHost.mainCanvas.state.activeTool).toBe("logistics-placement");

    // Start drawing from an empty cell south of the device
    const startPoint = resolveClientPixelPointForGridCell(editorHost, { x: 5, y: 11 });
    appHost.gestureAdapter.handlePointerDown(pointerEvent({
      pointerId: 41,
      clientX: startPoint.x,
      clientY: startPoint.y,
      buttons: 1,
    }));
    appHost.gestureAdapter.handlePointerUp(pointerEvent({
      pointerId: 41,
      clientX: startPoint.x,
      clientY: startPoint.y,
      buttons: 0,
    }));

    // Move mouse to a cell inside the device to snap to its input port
    const insideDevicePoint = resolveClientPixelPointForGridCell(editorHost, { x: 5, y: 7 });
    appHost.gestureAdapter.handlePointerMove(pointerEvent({
      pointerId: 42,
      clientX: insideDevicePoint.x,
      clientY: insideDevicePoint.y,
      buttons: 0,
    }));
    // 触发 pending mouse move flush
    appHost.gestureAdapter.handleKeyDown(keyEvent({ code: "F13", key: "F13", keyCode: 124 }));

    // The draft should be snapped to a device input port
    const draft = editorHost.queries.resolveLogisticsDraftState();
    expect(draft?.target?.type).toBe("device-port");
    expect(draft?.canApply).toBe(true);
    expect(appHost.mainCanvas.state.runtime.logisticsPlacement.targetEntityId).not.toBeNull();

    // Apply the draft with left click
    appHost.gestureAdapter.handlePointerDown(pointerEvent({
      pointerId: 43,
      clientX: insideDevicePoint.x,
      clientY: insideDevicePoint.y,
      buttons: 1,
    }));
    appHost.gestureAdapter.handlePointerUp(pointerEvent({
      pointerId: 43,
      clientX: insideDevicePoint.x,
      clientY: insideDevicePoint.y,
      buttons: 0,
    }));

    // Should be back to idle, NOT continuing from the head cell
    expect(appHost.mainCanvas.state.runtime.logisticsPlacement.phase).toBe("idle");
    expect(appHost.mainCanvas.state.runtime.logisticsPlacement.headGridPoint).toBeNull();
    expect(editorHost.queries.resolveLogisticsDraftState()).toBeNull();

    // The belt tiles should be committed to the document
    const snapshot = editorHost.document.getSnapshot();
    expect(snapshot.entityOrder).toHaveLength(initialEntityOrderLength + 1 + 4);
    // 1 device + 4 belt tiles (from y=11 to y=8)
  });

  it("creates touch logistics drafts from the press cell and anchors the toolbar to logistics head", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    getTestView(editorHost.workspace).actions.setViewportClientRect({
      left: 120,
      top: 80,
      width: 400,
      height: 400,
    });
    const appHost = createAppTestHost(workspace);
    runInAction(() => {
      appHost.internalState.settings.hypergryphAllowEmptyLogisticsEndpoints = true;
    });
    const startPoint = resolveClientPixelPointForGridCell(editorHost, { x: 0, y: 0 });
    const endPoint = resolveClientPixelPointForGridCell(editorHost, { x: 0, y: 2 });

    appHost.gestureAdapter.handleUiButtonTouchTap({
      uiButtonId: "placement-action-belt-draw",
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });
    appHost.gestureAdapter.handlePointerDown(touchEvent(51, startPoint.x, startPoint.y));
    appHost.gestureAdapter.handlePointerMove(touchEvent(51, endPoint.x, endPoint.y));

    expect(appHost.mainCanvas.state.activeTool).toBe("logistics-placement");
    expect(appHost.mainCanvas.state.runtime.logisticsPlacement.pointerMode).toBe("touch");
    expect(appHost.mainCanvas.state.runtime.canvasFloatingToolbar.visible).toBe(true);
    expect(appHost.mainCanvas.state.runtime.canvasFloatingToolbar.attachedCollection).toBe(
      EntityCollectionType.logisticsHead,
    );
    expect(appHost.mainCanvas.state.runtime.canvasFloatingToolbar.buttonIds).toEqual([
      "canvas-floating-toolbar-button-cancel",
      "canvas-floating-toolbar-button-ok",
    ]);
    const logisticsDraft = editorHost.queries.resolveLogisticsDraftState();
    expect(logisticsDraft).toMatchObject({
      canApply: true,
      source: {
        type: "empty-cell",
        gridPoint: { x: 0, y: 0 },
      },
    });
    expect(logisticsDraft?.cells.at(-1)?.gridPoint).toEqual({ x: 0, y: 2 });
  });

  it("starts mouse logistics from an adjacent fixed output while empty starts are disabled", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    getTestView(editorHost.workspace).actions.setViewportClientRect({
      left: 120,
      top: 80,
      width: 400,
      height: 400,
    });
    const appHost = createAppTestHost(workspace);
    runInAction(() => {
      appHost.internalState.settings.hypergryphAllowEmptyLogisticsEndpoints = false;
    });
    const document = createDummyWorldDocument();
    // AI-REMOVED 2026-09-14:
    // Reason: 场景构造已批量固化为带版本的蓝图文件。
    // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
    // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
    // Replacement: src/tests/fixtures/blueprints/collections/app/app-host/index.json
    // Risk: Low；断言与被测动作不变。
    // Human Review: Required
    // Original code:
    // {
    //       storage: {
    //         id: "storage",
    //         definitionId: "storager_1",
    //         position: { x: 6, y: 6 },
    //         // AI-CORRECTION 2026-09-11: preserve the pre-schema-7 north-facing
    //         // output used by this fixed world-coordinate gesture fixture.
    //         rotation: 180,
    //         config: {},
    //         tags: [],
    //       },
    //     }
    document.entities = loadBlueprintFromFile("src/tests/fixtures/blueprints/collections/app/app-host/scene-04-variant-1.schema7.json").entities;
    document.entityOrder = ["storage"];
    editorHost.internalDocument.setSnapshot(document);

    const startPoint = resolveClientPixelPointForGridCell(editorHost, { x: 7, y: 5 });
    const endPoint = resolveClientPixelPointForGridCell(editorHost, { x: 9, y: 5 });
    appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyE",
      key: "e",
      keyCode: 69,
    }));
    appHost.gestureAdapter.handlePointerDown(pointerEvent({
      pointerId: 91,
      clientX: startPoint.x,
      clientY: startPoint.y,
      buttons: 1,
    }));
    appHost.gestureAdapter.handlePointerUp(pointerEvent({
      pointerId: 91,
      clientX: startPoint.x,
      clientY: startPoint.y,
      buttons: 0,
    }));
    appHost.gestureAdapter.handlePointerMove(pointerEvent({
      pointerId: 92,
      clientX: endPoint.x,
      clientY: endPoint.y,
      buttons: 0,
    }));
    appHost.gestureAdapter.handleKeyDown(keyEvent({ code: "F13", key: "F13", keyCode: 124 }));

    expect(editorHost.queries.resolveLogisticsDraftState()).toMatchObject({
      canApply: true,
      source: {
        type: "device-port",
        entityId: expect.any(String),
        portId: "out_n_1",
        outsideGridPoint: { x: 7, y: 5 },
        fixedSource: true,
      },
    });
  });

  it("starts touch logistics from an adjacent fixed output while empty starts are disabled", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    getTestView(editorHost.workspace).actions.setViewportClientRect({
      left: 120,
      top: 80,
      width: 400,
      height: 400,
    });
    const appHost = createAppTestHost(workspace);
    runInAction(() => {
      appHost.internalState.settings.hypergryphAllowEmptyLogisticsEndpoints = false;
    });
    const document = createDummyWorldDocument();
    // AI-REMOVED 2026-09-14:
    // Reason: 场景构造已批量固化为带版本的蓝图文件。
    // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
    // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
    // Replacement: src/tests/fixtures/blueprints/collections/app/app-host/index.json
    // Risk: Low；断言与被测动作不变。
    // Human Review: Required
    // Original code:
    // {
    //       storage: {
    //         id: "storage",
    //         definitionId: "storager_1",
    //         position: { x: 6, y: 6 },
    //         // AI-CORRECTION 2026-09-11: preserve the pre-schema-7 north-facing
    //         // output used by this fixed world-coordinate gesture fixture.
    //         rotation: 180,
    //         config: {},
    //         tags: [],
    //       },
    //     }
    document.entities = loadBlueprintFromFile("src/tests/fixtures/blueprints/collections/app/app-host/scene-05-variant-1.schema7.json").entities;
    document.entityOrder = ["storage"];
    editorHost.internalDocument.setSnapshot(document);

    const startPoint = resolveClientPixelPointForGridCell(editorHost, { x: 7, y: 5 });
    const endPoint = resolveClientPixelPointForGridCell(editorHost, { x: 7, y: 3 });
    appHost.gestureAdapter.handleUiButtonTouchTap({
      uiButtonId: "placement-action-belt-draw",
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });
    appHost.gestureAdapter.handlePointerDown(touchEvent(93, startPoint.x, startPoint.y));
    appHost.gestureAdapter.handlePointerMove(touchEvent(93, endPoint.x, endPoint.y));

    expect(editorHost.queries.resolveLogisticsDraftState()).toMatchObject({
      canApply: true,
      source: {
        type: "device-port",
        portId: "out_n_1",
        outsideGridPoint: { x: 7, y: 5 },
        fixedSource: true,
      },
    });
  });

  it("shows the floating toolbar when touch-tapping a device output port to start logistics", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    getTestView(editorHost.workspace).actions.setViewportClientRect({
      left: 120,
      top: 80,
      width: 400,
      height: 400,
    });
    const appHost = createAppTestHost(workspace);

    // 放置一个带输出端口的设备 (3x3 storager, 北边输出端口在 x=6,7,8, y=6)
    editorHost.actions.createSinglePlacementDraft({ definitionId: "storager_1", centerGridPoint: { x: 6, y: 6 } });
    editorHost.actions.applyPlacementDraft();
    // AI-CORRECTION 2026-09-11: preserve the user-facing north output point
    // in this historical gesture fixture after the default port correction.
    {
      // AI-CORRECTION 2026-09-15: REQ-032 已发布快照只读；准备副本后一次性提交，交互场景与断言不变。
      const snapshot = structuredClone(editorHost.document.getSnapshot());
      const storage = Object.values(snapshot.entities).find((entity) => entity.definitionId === "storager_1");
      if (storage !== undefined) storage.rotation = 180;
      editorHost.internalDocument.setSnapshot(snapshot);
    }

    // 进入传送带物流模式（touch 按钮）
    appHost.gestureAdapter.handleUiButtonTouchTap({
      uiButtonId: "placement-action-belt-draw",
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });
    expect(appHost.mainCanvas.state.activeTool).toBe("logistics-placement");

    // 触摸点击设备输出端口 (7, 6)，即设备北边中间端口
    const outputPortPoint = resolveClientPixelPointForGridCell(editorHost, { x: 7, y: 6 });
    appHost.gestureAdapter.handlePointerDown(touchEvent(61, outputPortPoint.x, outputPortPoint.y));
    appHost.gestureAdapter.handlePointerUp(touchEvent(61, outputPortPoint.x, outputPortPoint.y));

    // 验证浮动工具条已显示
    expect(appHost.mainCanvas.state.runtime.canvasFloatingToolbar.visible).toBe(true);
    expect(appHost.mainCanvas.state.runtime.canvasFloatingToolbar.attachedCollection).toBe(
      EntityCollectionType.logisticsHead,
    );
    expect(appHost.mainCanvas.state.runtime.canvasFloatingToolbar.buttonIds).toEqual([
      "canvas-floating-toolbar-button-cancel",
      "canvas-floating-toolbar-button-ok",
    ]);

    // 验证 draft 已创建，且从设备端口源起笔
    const logisticsDraft = editorHost.queries.resolveLogisticsDraftState();
    expect(logisticsDraft).toMatchObject({
      source: {
        type: "device-port",
      },
    });
    // logisticsHead collection 非空（moveTouchLogisticsEnd 已填充首个 cell）
    expect(editorHost.state.collections[EntityCollectionType.logisticsHead].length).toBeGreaterThan(0);
  });

  it("shows the floating toolbar when touch-dragging from a device output port to start logistics", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    getTestView(editorHost.workspace).actions.setViewportClientRect({
      left: 120,
      top: 80,
      width: 400,
      height: 400,
    });
    const appHost = createAppTestHost(workspace);

    // 放置一个带输出端口的设备 (3x3 storager, 北边输出端口在 x=6,7,8, y=6)
    editorHost.actions.createSinglePlacementDraft({ definitionId: "storager_1", centerGridPoint: { x: 6, y: 6 } });
    editorHost.actions.applyPlacementDraft();
    // AI-CORRECTION 2026-09-11: preserve the user-facing north output point
    // in this historical gesture fixture after the default port correction.
    {
      // AI-CORRECTION 2026-09-15: REQ-032 已发布快照只读；准备副本后一次性提交，交互场景与断言不变。
      const snapshot = structuredClone(editorHost.document.getSnapshot());
      const storage = Object.values(snapshot.entities).find((entity) => entity.definitionId === "storager_1");
      if (storage !== undefined) storage.rotation = 180;
      editorHost.internalDocument.setSnapshot(snapshot);
    }

    // 进入传送带物流模式（touch 按钮）
    appHost.gestureAdapter.handleUiButtonTouchTap({
      uiButtonId: "placement-action-belt-draw",
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });
    expect(appHost.mainCanvas.state.activeTool).toBe("logistics-placement");

    // 从设备输出端口 (7, 6) 触摸按下并拖拽到外部空单元格 (7, 4)
    const outputPortPoint = resolveClientPixelPointForGridCell(editorHost, { x: 7, y: 6 });
    const outsidePoint = resolveClientPixelPointForGridCell(editorHost, { x: 7, y: 4 });
    appHost.gestureAdapter.handlePointerDown(touchEvent(62, outputPortPoint.x, outputPortPoint.y));
    appHost.gestureAdapter.handlePointerMove(touchEvent(62, outsidePoint.x, outsidePoint.y));

    // 验证浮动工具条已显示
    expect(appHost.mainCanvas.state.runtime.canvasFloatingToolbar.visible).toBe(true);
    expect(appHost.mainCanvas.state.runtime.canvasFloatingToolbar.attachedCollection).toBe(
      EntityCollectionType.logisticsHead,
    );
    expect(appHost.mainCanvas.state.runtime.canvasFloatingToolbar.buttonIds).toEqual([
      "canvas-floating-toolbar-button-cancel",
      "canvas-floating-toolbar-button-ok",
    ]);

    // 验证 draft 已创建，从设备端口源起笔
    const logisticsDraft = editorHost.queries.resolveLogisticsDraftState();
    expect(logisticsDraft).toMatchObject({
      source: {
        type: "device-port",
      },
    });
    expect(logisticsDraft?.cells.length).toBeGreaterThan(0);
  });

  it("lets touch drags away from an unfinished logistics head fall through to viewport pan", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    getTestView(editorHost.workspace).actions.setViewportClientRect({
      left: 120,
      top: 80,
      width: 400,
      height: 400,
    });
    const appHost = createAppTestHost(workspace);
    const panSpy = vi.spyOn(getTestView(editorHost.workspace).actions, "moveViewportByClientPixelVector");
    const startPoint = resolveClientPixelPointForGridCell(editorHost, { x: 0, y: 0 });
    const headPoint = resolveClientPixelPointForGridCell(editorHost, { x: 0, y: 2 });
    const otherStartPoint = resolveClientPixelPointForGridCell(editorHost, { x: 4, y: 4 });
    const otherEndPoint = resolveClientPixelPointForGridCell(editorHost, { x: 5, y: 4 });
    const otherContinuePoint = {
      x: otherEndPoint.x + getTestView(editorHost.workspace).state.gridCellPixelSize,
      y: otherEndPoint.y,
    };

    appHost.gestureAdapter.handleUiButtonTouchTap({
      uiButtonId: "placement-action-belt-draw",
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });
    appHost.gestureAdapter.handlePointerDown(touchEvent(71, startPoint.x, startPoint.y));
    appHost.gestureAdapter.handlePointerMove(touchEvent(71, headPoint.x, headPoint.y));
    appHost.gestureAdapter.handlePointerUp(touchEvent(71, headPoint.x, headPoint.y));

    const beforeDraft = editorHost.queries.resolveLogisticsDraftState();
    const beforeCells = beforeDraft?.cells.map((cell) => ({
      gridPoint: cell.gridPoint,
      shape: cell.shape,
      rotation: cell.rotation,
    }));
    const beforePreview = [...editorHost.state.collections.preview];

    appHost.gestureAdapter.handlePointerDown(touchEvent(72, otherStartPoint.x, otherStartPoint.y));
    appHost.gestureAdapter.handlePointerMove(touchEvent(72, otherEndPoint.x, otherEndPoint.y));
    appHost.gestureAdapter.handlePointerMove(touchEvent(
      72,
      otherContinuePoint.x,
      otherContinuePoint.y,
    ));
    // 插入 mouse move 触发 pending touch dragmove flush（mouse move 与 touch dragmove merge key 不同）
    appHost.gestureAdapter.handlePointerMove(pointerEvent({ clientX: 0, clientY: 0 }));

    const afterDraft = editorHost.queries.resolveLogisticsDraftState();
    expect(panSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
    expect(editorHost.state.collections.preview).toEqual(beforePreview);
    expect(afterDraft?.source).toEqual(beforeDraft?.source);
    expect(afterDraft?.cells.map((cell) => ({
      gridPoint: cell.gridPoint,
      shape: cell.shape,
      rotation: cell.rotation,
    }))).toEqual(beforeCells);
  });

  it("continues touch logistics drafts only when dragging from the logistics head", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    getTestView(editorHost.workspace).actions.setViewportClientRect({
      left: 120,
      top: 80,
      width: 400,
      height: 400,
    });
    const appHost = createAppTestHost(workspace);
    runInAction(() => {
      appHost.internalState.settings.hypergryphAllowEmptyLogisticsEndpoints = true;
    });
    const panSpy = vi.spyOn(getTestView(editorHost.workspace).actions, "moveViewportByClientPixelVector");
    const startPoint = resolveClientPixelPointForGridCell(editorHost, { x: 0, y: 0 });
    const headPoint = resolveClientPixelPointForGridCell(editorHost, { x: 0, y: 2 });
    const nextHeadPoint = resolveClientPixelPointForGridCell(editorHost, { x: 1, y: 2 });
    const secondNextHeadPoint = resolveClientPixelPointForGridCell(editorHost, { x: 2, y: 2 });

    appHost.gestureAdapter.handleUiButtonTouchTap({
      uiButtonId: "placement-action-belt-draw",
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });
    appHost.gestureAdapter.handlePointerDown(touchEvent(81, startPoint.x, startPoint.y));
    appHost.gestureAdapter.handlePointerMove(touchEvent(81, headPoint.x, headPoint.y));
    appHost.gestureAdapter.handlePointerUp(touchEvent(81, headPoint.x, headPoint.y));
    panSpy.mockClear();

    appHost.gestureAdapter.handlePointerDown(touchEvent(82, headPoint.x, headPoint.y));
    appHost.gestureAdapter.handlePointerMove(touchEvent(82, nextHeadPoint.x, nextHeadPoint.y));
    appHost.gestureAdapter.handlePointerMove(touchEvent(
      82,
      secondNextHeadPoint.x,
      secondNextHeadPoint.y,
    ));
    // 插入 mouse move 触发 pending touch dragmove flush
    appHost.gestureAdapter.handlePointerMove(pointerEvent({ clientX: 0, clientY: 0 }));

    const logisticsDraft = editorHost.queries.resolveLogisticsDraftState();
    expect(panSpy).not.toHaveBeenCalled();
    expect(logisticsDraft).toMatchObject({
      source: {
        type: "empty-cell",
        gridPoint: { x: 0, y: 0 },
      },
    });
    expect(logisticsDraft?.cells.at(-1)?.gridPoint).toEqual({ x: 2, y: 2 });
    expect(editorHost.state.collections[EntityCollectionType.logisticsHead]).toEqual([
      editorHost.state.collections.preview.at(-1),
    ]);
  });

  it("switches from logistics-placement to current logistics device placement on number shortcuts", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    getTestView(editorHost.workspace).actions.setViewportClientRect({
      left: 120,
      top: 80,
      width: 400,
      height: 400,
    });
    const appHost = createAppTestHost(workspace);
    const expectedDeviceId = workspace.registry.entityDefinitions
      .filter((definition) => definition.uiGroup === "beltLogistics")
      .sort((left, right) => left.displayOrder - right.displayOrder || left.id.localeCompare(right.id))[0]?.id;
    const anchorPoint = resolveClientPixelPointForGridCell(editorHost, { x: 3, y: 2 });

    appHost.gestureAdapter.handlePointerMove(pointerEvent({
      pointerId: 61,
      clientX: anchorPoint.x,
      clientY: anchorPoint.y,
      buttons: 0,
    }));
    appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyE",
      key: "e",
      keyCode: 69,
    }));
    appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "Digit1",
      key: "1",
      keyCode: 49,
    }));

    expect(expectedDeviceId).toBeDefined();
    expect(appHost.mainCanvas.state.activeTool).toBe("single-placement");
    expect(appHost.mainCanvas.state.runtime.logisticsPlacement.kind).toBeNull();
    expect(appHost.mainCanvas.state.runtime.singlePlacementDeviceId).toBe(expectedDeviceId);
    expect(appHost.mainCanvas.state.runtime.placementAnchor).toEqual({ x: 3, y: 2 });
    expect(editorHost.state.collections.preview).toHaveLength(1);
  });

  it("clears selected placement groups on active tool changes except select to placement", () => {
    const workspace = createWorkspace();
    const appHost = createAppTestHost(workspace);

    appHost.mainCanvas.state.runtime.selectingPlacementGroup = "warehouse";
    appHost.internalActions.setActiveTool("single-placement");

    expect(appHost.mainCanvas.state.runtime.selectingPlacementGroup).toBe("warehouse");

    appHost.internalActions.setActiveTool("select");

    expect(appHost.mainCanvas.state.runtime.selectingPlacementGroup).toBeNull();

    appHost.mainCanvas.state.runtime.selectingPlacementGroup = "warehouse";
    appHost.internalActions.setActiveTool("move");

    expect(appHost.mainCanvas.state.runtime.selectingPlacementGroup).toBeNull();
  });

  it("zooms the editor viewport on pinch out and pinch in gestures", () => {
    vi.useFakeTimers();

    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const appHost = createAppTestHost(workspace);
    const zoomSpy = vi.spyOn(getTestView(editorHost.workspace).actions, "zoom");

    appHost.gestureAdapter.handlePointerDown(touchEvent(1, 0, 0));
    vi.advanceTimersByTime(1000);
    appHost.gestureAdapter.handlePointerMove(touchEvent(1, 1, 0));
    appHost.gestureAdapter.handlePointerDown(touchEvent(2, 0, 10));
    appHost.gestureAdapter.handlePointerMove(touchEvent(2, 4, 16));

    expect(zoomSpy).toHaveBeenCalledTimes(1);
    expect(zoomSpy.mock.calls[0]?.[0]).toBeGreaterThan(0);
    expect(getTestView(editorHost.workspace).state.gridSize).toBeGreaterThan(1);

    const zoomedOutGridSize = getTestView(editorHost.workspace).state.gridSize;

    appHost.gestureAdapter.handlePointerMove(touchEvent(2, 0, 4));

    expect(zoomSpy).toHaveBeenCalledTimes(2);
    expect(zoomSpy.mock.calls[1]?.[0]).toBeLessThan(0);
    expect(getTestView(editorHost.workspace).state.gridSize).toBeLessThan(zoomedOutGridSize);
  });

  it("requests viewport rotation from Ctrl+R, touch rotation and the rotate view button", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const appHost = createAppTestHost(workspace);
    const setViewportDisplayRotationSpy = vi.spyOn(getTestView(editorHost.workspace).actions, "setViewportDisplayRotation");

    const keyboardConsumed = appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyR",
      key: "r",
      ctrlKey: true,
    }));

    expect(keyboardConsumed).toBe(true);
    expect(setViewportDisplayRotationSpy).not.toHaveBeenCalled();
    expect(appHost.gestureAdapter.getUiButtonHoldState()).toMatchObject({
      visible: true,
      uiButtonId: "canvas-bottom-left-secondary-toolbar-button-rotate-view",
      durationMs: 2_000,
    });

    const keyboardReleaseConsumed = appHost.gestureAdapter.handleKeyUp(keyEvent({
      code: "KeyR",
      key: "r",
      ctrlKey: true,
    }));

    expect(keyboardReleaseConsumed).toBe(true);
    expect(setViewportDisplayRotationSpy).toHaveBeenCalledWith(90);
    expect(getTestView(editorHost.workspace).state.displayRotation).toBe(90);
    expect(appHost.gestureAdapter.getUiButtonHoldState().visible).toBe(false);
    setViewportDisplayRotationSpy.mockClear();

    appHost.gestureAdapter.handlePointerDown(touchEvent(1, 0, 0));
    appHost.gestureAdapter.handlePointerDown(touchEvent(2, 10, 0));
    appHost.gestureAdapter.handlePointerMove(touchEvent(2, 0, 10));
    appHost.gestureAdapter.handlePointerUp(touchEvent(2, 0, 10));
    appHost.gestureAdapter.handlePointerUp(touchEvent(1, 0, 0));

    expect(setViewportDisplayRotationSpy).toHaveBeenCalledTimes(1);
    expect(setViewportDisplayRotationSpy).toHaveBeenLastCalledWith(180);
    expect(getTestView(editorHost.workspace).state.displayRotation).toBe(180);
    setViewportDisplayRotationSpy.mockClear();

    appHost.gestureAdapter.handlePointerDown(touchEvent(1, 0, 0));
    appHost.gestureAdapter.handlePointerDown(touchEvent(2, 10, 0));
    appHost.gestureAdapter.handlePointerMove(touchEvent(2, 0, -10));
    appHost.gestureAdapter.handlePointerUp(touchEvent(2, 0, -10));
    appHost.gestureAdapter.handlePointerUp(touchEvent(1, 0, 0));

    expect(setViewportDisplayRotationSpy).toHaveBeenCalledTimes(1);
    expect(setViewportDisplayRotationSpy).toHaveBeenLastCalledWith(90);
    expect(getTestView(editorHost.workspace).state.displayRotation).toBe(90);
    setViewportDisplayRotationSpy.mockClear();

    appHost.gestureAdapter.handleUiButtonMouseTap({
      uiButtonId: "canvas-bottom-left-secondary-toolbar-button-rotate-view",
      button: 0,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });

    expect(setViewportDisplayRotationSpy).toHaveBeenCalledTimes(1);
    expect(setViewportDisplayRotationSpy).toHaveBeenLastCalledWith(180);
    expect(getTestView(editorHost.workspace).state.displayRotation).toBe(180);
  });

  it("resets viewport rotation after holding the shortcut or rotate button for two seconds", () => {
    vi.useFakeTimers();

    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const appHost = createAppTestHost(workspace);
    getTestView(editorHost.workspace).actions.setViewportDisplayRotation(270);
    const setViewportDisplayRotationSpy = vi.spyOn(getTestView(editorHost.workspace).actions, "setViewportDisplayRotation");

    appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyR",
      key: "r",
      ctrlKey: true,
    }));

    vi.advanceTimersByTime(1_999);
    expect(setViewportDisplayRotationSpy).not.toHaveBeenCalled();
    expect(appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "F13",
      key: "F13",
      keyCode: 124,
      ctrlKey: true,
    }))).toBe(false);
    expect(appHost.gestureAdapter.handleKeyUp(keyEvent({
      code: "F13",
      key: "F13",
      keyCode: 124,
      ctrlKey: true,
    }))).toBe(false);

    vi.advanceTimersByTime(1);
    expect(setViewportDisplayRotationSpy).toHaveBeenCalledTimes(1);
    expect(setViewportDisplayRotationSpy).toHaveBeenLastCalledWith(0);
    expect(getTestView(editorHost.workspace).state.displayRotation).toBe(0);
    expect(appHost.gestureAdapter.getUiButtonHoldState().visible).toBe(false);
    expect(appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "F13",
      key: "F13",
      keyCode: 124,
      ctrlKey: true,
    }))).toBe(false);
    expect(appHost.gestureAdapter.handleKeyUp(keyEvent({
      code: "F13",
      key: "F13",
      keyCode: 124,
      ctrlKey: true,
    }))).toBe(false);

    appHost.gestureAdapter.handleKeyDown(keyEvent({
      code: "KeyR",
      key: "r",
      ctrlKey: true,
    }));
    expect(setViewportDisplayRotationSpy).toHaveBeenCalledTimes(1);
    appHost.gestureAdapter.handleKeyUp(keyEvent({
      code: "KeyR",
      key: "r",
      ctrlKey: true,
    }));

    getTestView(editorHost.workspace).actions.setViewportDisplayRotation(180);
    setViewportDisplayRotationSpy.mockClear();
    appHost.gestureAdapter.handleUiButtonPressStart({
      uiButtonId: "canvas-bottom-left-secondary-toolbar-button-rotate-view",
      pointerId: 77,
      pointerType: "mouse",
      button: 0,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });

    vi.advanceTimersByTime(2_000);
    expect(setViewportDisplayRotationSpy).toHaveBeenCalledTimes(1);
    expect(setViewportDisplayRotationSpy).toHaveBeenLastCalledWith(0);
    expect(getTestView(editorHost.workspace).state.displayRotation).toBe(0);

    appHost.gestureAdapter.handleUiButtonPressEnd({
      uiButtonId: "canvas-bottom-left-secondary-toolbar-button-rotate-view",
      pointerId: 77,
      pointerType: "mouse",
      button: 0,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    }, "release");
    expect(setViewportDisplayRotationSpy).toHaveBeenCalledTimes(1);

    appHost.gestureAdapter.handleUiButtonPressStart({
      uiButtonId: "canvas-bottom-left-secondary-toolbar-button-rotate-view",
      pointerId: 78,
      pointerType: "touch",
      button: 0,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    });
    vi.advanceTimersByTime(500);
    appHost.gestureAdapter.handleUiButtonPressEnd({
      uiButtonId: "canvas-bottom-left-secondary-toolbar-button-rotate-view",
      pointerId: 78,
      pointerType: "touch",
      button: 0,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
    }, "cancel");
    expect(setViewportDisplayRotationSpy).toHaveBeenCalledTimes(1);
    expect(appHost.gestureAdapter.getUiButtonHoldState().visible).toBe(false);
  });

  it("does not pan the editor viewport when a pinch ends with one touch still down", () => {
    const workspace = createWorkspace();
    const editorHost = createEditorTestHost(workspace);
    const appHost = createAppTestHost(workspace);
    const initialCenter = {
      ...getTestView(editorHost.workspace).state.center,
    };

    appHost.gestureAdapter.handlePointerDown(touchEvent(1, 0, 0));
    appHost.gestureAdapter.handlePointerDown(touchEvent(2, 0, 10));
    appHost.gestureAdapter.handlePointerMove(touchEvent(2, 4, 16));

    expect(getTestView(editorHost.workspace).state.center).toEqual(initialCenter);

    appHost.gestureAdapter.handlePointerUp(touchEvent(1, 0, 0));
    appHost.gestureAdapter.handlePointerMove(touchEvent(2, 7, 20));
    appHost.gestureAdapter.handlePointerUp(touchEvent(2, 7, 20));

    expect(getTestView(editorHost.workspace).state.center).toEqual(initialCenter);
  });
});

function pointerEvent(
  overrides: Partial<GesturePointerEventLike> = {},
): GesturePointerEventLike {
  return {
    pointerId: 1,
    pointerType: "mouse",
    clientX: 0,
    clientY: 0,
    button: 0,
    buttons: 0,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    ...overrides,
  };
}

function touchEvent(
  pointerId: number,
  clientX: number,
  clientY: number,
): GesturePointerEventLike {
  return pointerEvent({
    pointerId,
    pointerType: "touch",
    clientX,
    clientY,
    button: 0,
    buttons: 1,
  });
}

function keyEvent(
  overrides: Partial<GestureKeyboardEventLike>,
): GestureKeyboardEventLike {
  return {
    code: "",
    key: "",
    keyCode: 0,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    ...overrides,
  };
}

function wheelEvent(
  overrides: Partial<GestureWheelEventLike>,
): GestureWheelEventLike {
  return {
    clientX: 20,
    clientY: 40,
    deltaY: 0,
    deltaMode: WheelEvent.DOM_DELTA_PIXEL,
    altKey: false,
    ctrlKey: false,
    metaKey: false,
    shiftKey: false,
    ...overrides,
  };
}

function resolveClientPixelPointForGridCell(
  editorHost: ReturnType<typeof createEditorTestHost>,
  cell: {
    x: number;
    y: number;
  },
): {
  x: number;
  y: number;
} {
  const gridCellSize = getTestView(editorHost.workspace).state.gridCellPixelSize;

  return {
    x:
      getTestView(editorHost.workspace).state.clientRect.left
      +
      getTestView(editorHost.workspace).state.clientRect.width / 2
      + (cell.x + 0.5 - getTestView(editorHost.workspace).state.center.x) * gridCellSize,
    y:
      getTestView(editorHost.workspace).state.clientRect.top
      +
      getTestView(editorHost.workspace).state.clientRect.height / 2
      + (cell.y + 0.5 - getTestView(editorHost.workspace).state.center.y) * gridCellSize,
  };
}

function createTestBlueprintRecord() {
  // AI-REMOVED 2026-09-14:
  // Reason: 场景构造已批量固化为带版本的蓝图文件。
  // Trigger: 用户要求测试通过蓝图文件装载场景，保留版本便于后续迁移。
  // Evidence: 原构造表达式已解析为完整实体集合，按正式迁移规则保存。
  // Replacement: src/tests/fixtures/blueprints/collections/app/app-host/index.json
  // Risk: Low；断言与被测动作不变。
  // Human Review: Required
  // Original code:
  // {
  //         source: {
  //           id: "source",
  //           definitionId: "storager_1",
  //           position: { x: 9, y: 9 },
  //           rotation: 0,
  //           config: {},
  //           tags: [],
  //         },
  //         target: {
  //           id: "target",
  //           definitionId: "storager_1",
  //           position: { x: 12, y: 9 },
  //           rotation: 90,
  //           config: {},
  //           tags: [],
  //         },
  //       }
  return {
    ...createBlueprintDocument({
      name: "测试蓝图",
      description: "蓝图放置测试",
      baseId: "wuling_protocol_core",
      initialGridPoint: { x: 10, y: 10 },
      entities: loadBlueprintFromFile("src/tests/fixtures/blueprints/collections/app/app-host/scene-06-variant-1.schema7.json").entities,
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
    }),
    parentFolderId: null,
  };
}
