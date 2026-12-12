// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";

import {
  USER_SETTINGS_DIALOG_LOCAL_STORAGE_KEY,
  WORKBENCH_SETTINGS_GROUPS,
  WorkbenchSettingsDialogController,
} from "@/app/shell/state/settings-dialog-state";
import { FORCE_FLATTEN_BLUEPRINT_VERSION_DEBUG_OPTION_ENABLED } from "@/shared/logging/debug-mode-runtime";

describe("WorkbenchSettingsDialogController", () => {
  it("白垩洲测试默认关闭，单独保存选择并随实验总开关重置", () => {
    const key = "experimental-regional-mode";
    const controller = new WorkbenchSettingsDialogController();
    expect(resolveGroupSettingIds("experimental")).toContain(key);
    expect(controller.getValue(key)).toBe(false);
    expect(controller.isSettingEditable(key)).toBe(false);
    controller.updateSwitchValue("other-experimental-features", true);
    expect(controller.regionalModeEnabled).toBe(false);
    controller.updateSwitchValue(key, true);
    const restored = new WorkbenchSettingsDialogController();
    expect(restored.regionalModeEnabled).toBe(true);
    restored.updateSwitchValue("other-experimental-features", false);
    expect(restored.regionalModeEnabled).toBe(false);
    restored.updateSwitchValue("other-experimental-features", true);
    expect(restored.getValue(key)).toBe(false);
  });

  it("基于蓝图的产线自动规划默认关闭，持久化独立选择并随实验总开关重置", () => {
    const key = "experimental-blueprint-production-planning";
    const controller = new WorkbenchSettingsDialogController();
    expect(resolveGroupSettingIds("experimental")).toContain(key);
    expect(controller.getValue(key)).toBe(false);
    expect(controller.isSettingEditable(key)).toBe(false);
    controller.updateSwitchValue(key, true);
    expect(controller.getValue(key)).toBe(false);
    controller.updateSwitchValue("other-experimental-features", true);
    expect(controller.isSettingEditable(key)).toBe(true);
    expect(controller.getValue(key)).toBe(false);
    controller.updateSwitchValue(key, true);
    const restored = new WorkbenchSettingsDialogController();
    expect(restored.getValue(key)).toBe(true);
    restored.updateSwitchValue("other-experimental-features", false);
    expect(restored.getValue(key)).toBe(false);
    expect(new WorkbenchSettingsDialogController().getValue(key)).toBe(false);
    restored.updateSwitchValue("other-experimental-features", true);
    expect(restored.getValue(key)).toBe(false);
  });

  it.each([false, true])("移除 EDA 实验性设置，恢复旧开关值 %s 后不再持久化", (legacyEnabled) => {
    localStorage.setItem(USER_SETTINGS_DIALOG_LOCAL_STORAGE_KEY, JSON.stringify({
      selectedGroupId: "experimental",
      values: {
        "other-experimental-features": true,
        "experimental-blueprint-planner": legacyEnabled,
      },
    }));
    const controller = new WorkbenchSettingsDialogController();
    expect(controller.getValue("experimental-blueprint-production-planning")).toBe(false);
    expect(WORKBENCH_SETTINGS_GROUPS.flatMap(group => group.items).map(setting => setting.id))
      .not.toContain("experimental-blueprint-planner");
    expect(controller.isSettingEditable("experimental-blueprint-planner")).toBe(false);
    controller.updateSwitchValue("other-experimental-features", false);
    const saved = JSON.parse(localStorage.getItem(USER_SETTINGS_DIALOG_LOCAL_STORAGE_KEY)!);
    expect(saved.values).not.toHaveProperty("experimental-blueprint-planner");
    expect(new WorkbenchSettingsDialogController().isSettingEditable("experimental-blueprint-planner")).toBe(false);
  });

  it("defaults wheel zoom inversion to off and persists the user's choice", () => {
    const controller = new WorkbenchSettingsDialogController();
    expect(controller.getValue("game-invert-wheel-zoom")).toBe(false);
    expect(controller.isSettingEditable("game-invert-wheel-zoom")).toBe(true);
    controller.updateSwitchValue("game-invert-wheel-zoom", true);
    expect(new WorkbenchSettingsDialogController().getValue("game-invert-wheel-zoom")).toBe(true);
    controller.updateSwitchValue("game-invert-wheel-zoom", false);
    expect(new WorkbenchSettingsDialogController().getValue("game-invert-wheel-zoom")).toBe(false);
  });

  it("keeps device audio independent of animation, image style and experiments, and persists it", () => {
    const controller = new WorkbenchSettingsDialogController();
    expect(controller.getValue("game-play-device-audio")).toBe(false);
    expect(controller.isSettingEditable("game-play-device-audio")).toBe(true);
    controller.updateSwitchValue("other-experimental-features", false);
    controller.updateSwitchValue("game-play-device-audio", true);
    controller.updateSwitchValue("game-use-blueprint-style-device-images", true);
    expect(controller.isSettingEditable("game-play-device-audio")).toBe(true);
    expect(controller.getValue("game-play-device-audio")).toBe(true);
    const restored = new WorkbenchSettingsDialogController();
    expect(restored.getValue("game-play-device-audio")).toBe(true);
    restored.updateSwitchValue("other-experimental-features", true);
    restored.updateSwitchValue("other-experimental-features", false);
    expect(restored.getValue("game-play-device-audio")).toBe(true);
    expect(restored.isSettingEditable("game-play-device-audio")).toBe(true);
    expect(new WorkbenchSettingsDialogController().getValue("game-play-device-audio")).toBe(true);
    expect(resolveGroupSettingIds("experimental")).not.toContain("game-play-device-audio");
  });
  it("蓝图默认连续开启，关闭后持久化", () => {
    const controller = new WorkbenchSettingsDialogController();
    const key = "game-blueprint-placement-default-continuous";
    expect(controller.getValue(key)).toBe(true);
    controller.updateSwitchValue(key, false);
    expect(new WorkbenchSettingsDialogController().getValue(key)).toBe(false);
    controller.resetArknightsOperation();
    expect(controller.getValue(key)).toBe(true);
    expect(new WorkbenchSettingsDialogController().getValue(key)).toBe(true);
  });
  afterEach(() => {
    localStorage.clear();
  });

  it("defines settings groups by user intent and keeps every setting in its requested group", () => {
    expect(WORKBENCH_SETTINGS_GROUPS.map((group) => group.id)).toEqual([
      "system",
      "display",
      "interaction-mode",
      "auxiliary-display",
      "convenience-operation",
      "activity",
      "shortcuts",
      "other",
      "experimental",
      "debug",
    ]);

    expect(resolveGroupSettingIds("system")).toEqual([
      "system-language",
      "system-theme",
    ]);
    expect(resolveGroupSettingIds("display")).toEqual([
      "game-play-device-animations",
      "game-play-device-audio",
      "game-pipe-wall-reflection",
      "game-use-blueprint-style-device-images",
      "game-show-grass-background",
      "game-show-device-names",
      // AI-REMOVED 2026-09-09:
      // Reason: 区域标注移至实验性分组。
      // Trigger: 用户要求恢复实验性功能。
      // Evidence: WORKBENCH_SETTINGS_GROUPS 分组变更。
      // Replacement: 下方实验性分组断言。
      // Risk: Low
      // Human Review: Required
      // Original code:
      // "game-show-region-annotations",
      "game-show-device-icons",
    ]);
    expect(resolveGroupSettingIds("experimental")).toContain("game-show-region-annotations");
    expect(resolveGroupSettingIds("interaction-mode")).toEqual([
      "game-invert-wheel-zoom",
      "game-use-inspector-panel",
      "game-arknights-selection-right-dock-sync",
      "game-arknights-inspector-open-on-second-click",
      "game-collapse-device-modes",
    ]);
    expect(resolveGroupSettingIds("auxiliary-display")).toEqual([
      "game-always-show-grid-lines",
      "game-show-diagonal-guide",
      "game-always-show-power-range",
      // AI-REMOVED 2026-09-23:
      // Reason: 随设置迁入 display 更新分组约束。
      // Trigger: 用户明确要求；Evidence: display 分组定义。
      // Replacement: 上方 display 断言；Risk: Low; Human Review: Required
      // Original code:
      // "game-pipe-wall-reflection",
      "game-show-pipe-exact-fluid-position",
    ]);
    expect(resolveGroupSettingIds("activity")).toEqual([
      "other-toolbox-show-all-activity-content",
    ]);
    expect(resolveGroupSettingIds("shortcuts")).toEqual([
      "game-show-hotkeys",
    ]);
    expect(resolveGroupSettingIds("debug").includes(
      "debug-force-flatten-blueprint-version",
    )).toBe(FORCE_FLATTEN_BLUEPRINT_VERSION_DEBUG_OPTION_ENABLED);
    expect(FORCE_FLATTEN_BLUEPRINT_VERSION_DEBUG_OPTION_ENABLED).toBe(false);
  });

  it("persists schema-driven values and hydrates them on the next controller", () => {
    const controller = new WorkbenchSettingsDialogController();

    // AI-REMOVED 2026-08-03:
    // Reason: 通用设置控制器不再包含 shortcuts 分组。
    // Trigger: ST2-RQ-002 独立快捷键设置对话框。
    // Evidence: WORKBENCH_SETTINGS_GROUPS 已取消 shortcuts。
    // Replacement: 下方 game 分组选择。
    // Risk: Low
    // Human Review: Required
    //
    // Original code:
    // controller.selectGroup("shortcuts");
    // AI-CORRECTION 2026-09-09: 设置页已恢复 shortcuts 入口分组并拆分原 game 分组；本持久化用例选择 display 分组。
    controller.selectGroup("display");
    controller.updateSelectValue("system-language", "en-US");
    controller.updateSelectValue("system-theme", "ayu-dark");
    controller.updateSwitchValue("game-use-blueprint-style-device-images", true);
    controller.updateSwitchValue("other-debug-mode", true);
    controller.updateSwitchValue("debug-simulation-worker-detailed-report", true);
    controller.updateTextValue("debug-backend-api-address-override", "https://debug.example.test/api");
    controller.updateSwitchValue("debug-show-fps", true);
    controller.updateSwitchValue("debug-show-gesture-diagnostics-window", true);

    expect(JSON.parse(localStorage.getItem(USER_SETTINGS_DIALOG_LOCAL_STORAGE_KEY) ?? "null")).toEqual({
      selectedGroupId: "display",
      values: {
        "system-language": "en-US",
        "system-theme": "ayu-dark",
        "game-arknights-immediate-move": true,
        "game-arknights-copy-while-moving": false,
        "game-arknights-immediate-marquee": false,
        "game-blueprint-placement-default-continuous": true,
        "game-arknights-allow-empty-logistics-endpoints": false,
        "game-arknights-auto-create-splitters-and-convergers": true,
        "game-quick-place": true,
        "game-invert-wheel-zoom": false,
        "game-arknights-selection-right-dock-sync": true,
        "game-arknights-inspector-open-on-second-click": false,
        // AI-REMOVED 2026-08-03:
        // Reason: 通用设置 localStorage 不再保存快捷键默认值。
        // Trigger: ST2-RQ-002 快捷键设置独立化。
        // Evidence: 快捷键由 v3-app-shortcuts 独立持久化。
        // Replacement: KeyboardShortcutManager tests。
        // Risk: Low
        // Human Review: Required
        //
        // Original code:
        // "shortcut-quick-place": "Z",
        // "shortcut-place-conveyor": "E",
        // "shortcut-place-pipe": "Q",
        // "shortcut-resources-power": "G",
        // "shortcut-warehouse": "C",
        // "shortcut-basic-production": "V",
        // "shortcut-synthesis": "B",
        // "shortcut-save-blueprint": "Ctrl+S",
        // "shortcut-return-select": "Esc",
        // "shortcut-rotate": "R",
        // "shortcut-switch-device-mode": "Tab",
        // "shortcut-rotate-viewport": "Ctrl+R",
        // "shortcut-delete-device": "F",
        // "shortcut-move-selection": "M",
        // "shortcut-pan-viewport-up": "W",
        // "shortcut-pan-viewport-down": "S",
        // "shortcut-pan-viewport-left": "A",
        // "shortcut-pan-viewport-right": "D",
        // "shortcut-copy-selection": "Ctrl+C",
        // "shortcut-paste-selection": "Ctrl+V",
        // "shortcut-toggle-base-panel": "K",
        // "shortcut-toggle-blueprint-panel": "L",
        // "shortcut-toggle-history-panel": "H",
        // "shortcut-toggle-placement-panel": "P",
        // "shortcut-undo": "Ctrl+Z",
        // "shortcut-redo": "Ctrl+Y",
        "game-show-device-names": true,
        "game-show-region-annotations": false,
        "game-show-device-icons": true,
        "game-show-hotkeys": true,
        "game-pipe-wall-reflection": false,
        "game-show-pipe-exact-fluid-position": false,
        "game-collapse-device-modes": true,
        "game-always-show-grid-lines": true,
        "game-show-diagonal-guide": false,
        "game-always-show-power-range": false,
        "game-show-grass-background": false,
        "game-use-inspector-panel": false,
        "game-use-blueprint-style-device-images": true,
        "game-play-device-animations": false,
        "game-play-device-audio": false,
        "other-toolbox-show-all-activity-content": true,
        "other-debug-mode": true,
        "other-experimental-features": false,
        "experimental-blueprint-production-planning": false,
        "experimental-regional-mode": false,
        "debug-simulation-worker-detailed-report": true,
        ...(FORCE_FLATTEN_BLUEPRINT_VERSION_DEBUG_OPTION_ENABLED
          ? { "debug-force-flatten-blueprint-version": false }
          : {}),
        "debug-backend-api-address-override": "https://debug.example.test/api",
        "debug-disable-cargo-entry-animation": false,
        "debug-show-fps": true,
        "debug-show-gesture-diagnostics-window": true,
        // AI-REMOVED 2026-10-14:
        // Reason: 自动规划产线（EDA）转为正式功能，不再保留实验性启用开关。
        // Trigger: 用户要求 EDA 默认可用且不再需要开启。
        // Evidence: 设置注册、控制器持久化和三处入口均依赖同一实验性开关。
        // Replacement: 设置快照不再包含已移除的 EDA 开关。
        // Risk: Low；规划任务与业务可用性校验保持原行为。
        // Human Review: Required
        //
        // Original code:
        //         "experimental-blueprint-planner": false,
        "experimental-network-registry": false,
        "experimental-virtual-mouse-pointer": false,
        "sync-provider": "none",
      },
    });

    const hydratedController = new WorkbenchSettingsDialogController();

    expect(hydratedController.selectedGroupId).toBe("display");
    expect(hydratedController.values["system-language"]).toBe("en-US");
    expect(hydratedController.values["system-theme"]).toBe("ayu-dark");
    expect(hydratedController.values["game-arknights-immediate-move"]).toBe(true);
    expect(hydratedController.values["game-arknights-copy-while-moving"]).toBe(false);
    expect(hydratedController.values["game-arknights-immediate-marquee"]).toBe(false);
    expect(hydratedController.values["game-arknights-allow-empty-logistics-endpoints"]).toBe(false);
    expect(
      hydratedController.values["game-arknights-auto-create-splitters-and-convergers"],
    ).toBe(true);
    expect(hydratedController.values["game-quick-place"]).toBe(true);
    expect(hydratedController.values["game-arknights-selection-right-dock-sync"]).toBe(true);
    expect(hydratedController.values["game-arknights-inspector-open-on-second-click"]).toBe(false);
    // AI-REMOVED 2026-08-03:
    // Reason: 通用设置控制器不再 hydrate 快捷键值。
    // Trigger: ST2-RQ-002 快捷键设置独立化。
    // Evidence: values 中不应出现 shortcut-* 键。
    // Replacement: 下方 shortcut-* 缺失断言。
    // Risk: Low
    // Human Review: Required
    //
    // Original code:
    // expect(hydratedController.values["shortcut-quick-place"]).toBe("Z");
    // expect(hydratedController.values["shortcut-place-conveyor"]).toBe("E");
    // expect(hydratedController.values["shortcut-place-pipe"]).toBe("Q");
    // expect(hydratedController.values["shortcut-resources-power"]).toBe("G");
    // expect(hydratedController.values["shortcut-warehouse"]).toBe("C");
    // expect(hydratedController.values["shortcut-basic-production"]).toBe("V");
    // expect(hydratedController.values["shortcut-synthesis"]).toBe("B");
    // expect(hydratedController.values["shortcut-save-blueprint"]).toBe("Ctrl+S");
    // expect(hydratedController.values["shortcut-return-select"]).toBe("Esc");
    // expect(hydratedController.values["shortcut-rotate"]).toBe("R");
    // expect(hydratedController.values["shortcut-switch-device-mode"]).toBe("Tab");
    // expect(hydratedController.values["shortcut-rotate-viewport"]).toBe("Ctrl+R");
    // expect(hydratedController.values["shortcut-delete-device"]).toBe("F");
    expect(Object.keys(hydratedController.values).some((key) => key.startsWith("shortcut-"))).toBe(false);
    expect(hydratedController.values["game-show-device-names"]).toBe(true);
    expect(hydratedController.values["game-show-region-annotations"]).toBe(false);
    expect(hydratedController.values["game-show-device-icons"]).toBe(true);
    expect(hydratedController.values["game-collapse-device-modes"]).toBe(true);
    expect(hydratedController.values["game-always-show-grid-lines"]).toBe(true);
    expect(hydratedController.values["game-always-show-power-range"]).toBe(false);
    expect(hydratedController.values["game-show-grass-background"]).toBe(false);
    expect(hydratedController.values["game-use-blueprint-style-device-images"]).toBe(true);
    expect(hydratedController.values["other-toolbox-show-all-activity-content"]).toBe(true);
    expect(hydratedController.values["other-debug-mode"]).toBe(true);
    expect(hydratedController.values["debug-simulation-worker-detailed-report"]).toBe(true);
    expect(hydratedController.values["debug-backend-api-address-override"]).toBe(
      "https://debug.example.test/api",
    );
    expect(hydratedController.values["debug-show-fps"]).toBe(true);
    expect(hydratedController.values["debug-show-gesture-diagnostics-window"]).toBe(true);
  });

  // AI-REMOVED 2026-05-26:
  // Reason: game-arknights-operation-mode 开关已从设置面板移除，
  //         所有快捷建设置的 editableWhen 均已解耦，此测试不再适用。
  // Trigger: 用户需求 — 取消该设置的图像化入口，解耦关联。
  // Evidence: settings-dialog-state.ts 中所有引用 game-arknights-operation-mode 的 editableWhen 已移除。
  // Replacement: None（editableWhen 机制仍存在，但不再与此设置关联；其他 editableWhen 测试仍覆盖该机制）。
  // Risk: Low
  // Human Review: Not Required
  //
  // Original code:
  // it("only updates conditional keybinding settings while their prerequisite matches", () => {
  //   let hypergryphOperationMode = false;
  //   const controller = new WorkbenchSettingsDialogController({
  //     externalBindings: {
  //       "game-arknights-operation-mode": {
  //         readValue: () => hypergryphOperationMode,
  //         writeValue: (value) => {
  //           if (typeof value === "boolean") {
  //             hypergryphOperationMode = value;
  //           }
  //         },
  //       },
  //     },
  //   });
  //   expect(controller.isSettingEditable("shortcut-place-conveyor")).toBe(true);
  //   controller.updateKeybindingValue("shortcut-place-conveyor", "P");
  //   expect(controller.values["shortcut-place-conveyor"]).toBe("P");
  //   hypergryphOperationMode = true;
  //   expect(controller.isSettingEditable("shortcut-place-conveyor")).toBe(false);
  //   controller.updateKeybindingValue("shortcut-place-conveyor", "Z");
  //   expect(controller.values["shortcut-place-conveyor"]).toBe("P");
  // });

  // AI-REMOVED 2026-05-26:
  // Reason: game-arknights-operation-mode 设置项已从设置面板移除，此测试不再适用。
  // Trigger: 用户需求 — 取消该设置的图像化入口。
  // Evidence: settings-dialog-state.ts 中 game-arknights-operation-mode 项已删除。
  // Replacement: None（disabled 设置项机制仍可通过其他测试覆盖）。
  // Risk: Low
  // Human Review: Not Required
  //
  // Original code:
  // it("treats permanently disabled settings as read-only", () => {
  //   const controller = new WorkbenchSettingsDialogController();
  //   expect(controller.isSettingEditable("game-arknights-operation-mode")).toBe(false);
  //   expect(controller.getValue("game-arknights-operation-mode")).toBe(true);
  //   controller.updateSwitchValue("game-arknights-operation-mode", false);
  //   expect(controller.getValue("game-arknights-operation-mode")).toBe(true);
  // });

  it("disables grass and grid toggles when simplified device icons are enabled", () => {
    const controller = new WorkbenchSettingsDialogController();

    expect(controller.isSettingEditable("game-always-show-grid-lines")).toBe(true);
    expect(controller.isSettingEditable("game-show-grass-background")).toBe(true);

    controller.updateSwitchValue("game-use-blueprint-style-device-images", true);

    expect(controller.isSettingEditable("game-always-show-grid-lines")).toBe(false);
    expect(controller.isSettingEditable("game-show-grass-background")).toBe(false);

    controller.updateSwitchValue("game-always-show-grid-lines", false);
    controller.updateSwitchValue("game-show-grass-background", true);

    expect(controller.values["game-always-show-grid-lines"]).toBe(true);
    expect(controller.values["game-show-grass-background"]).toBe(false);
  });

  it("gates region annotations and clears persisted and external values when experiments are disabled", () => {
    let visible = true;
    const controller = new WorkbenchSettingsDialogController({
      externalBindings: {
        "game-show-region-annotations": {
          readValue: () => visible,
          writeValue: (value) => { visible = value === true; },
        },
      },
    });
    expect(visible).toBe(false);
    expect(controller.isSettingEditable("game-show-region-annotations")).toBe(false);
    controller.updateSwitchValue("game-show-region-annotations", true);
    expect(visible).toBe(false);
    controller.updateSwitchValue("other-experimental-features", true);
    controller.updateSwitchValue("game-show-region-annotations", true);
    expect(visible).toBe(true);
    controller.updateSwitchValue("other-experimental-features", false);
    expect(visible).toBe(false);

    localStorage.setItem(USER_SETTINGS_DIALOG_LOCAL_STORAGE_KEY, JSON.stringify({
      values: {
        "other-experimental-features": false,
        "game-show-region-annotations": true,
      },
    }));
    const hydratedController = new WorkbenchSettingsDialogController();
    expect(hydratedController.getValue("game-show-region-annotations")).toBe(false);
  });

  it("places device animation under display and preserves it across blueprint mode and experiment changes", () => {
    const controller = new WorkbenchSettingsDialogController();
    const displayGroup = WORKBENCH_SETTINGS_GROUPS.find((group) => group.id === "display");
    const experimentalGroup = WORKBENCH_SETTINGS_GROUPS.find((group) => group.id === "experimental");

    expect(displayGroup?.items.some((setting) => setting.id === "game-play-device-animations")).toBe(true);
    expect(experimentalGroup?.items.some((setting) => setting.id === "game-play-device-animations")).toBe(false);
    expect(controller.getValue("game-play-device-animations")).toBe(false);
    expect(controller.isSettingEditable("game-play-device-animations")).toBe(true);

    controller.updateSwitchValue("game-play-device-animations", true);
    expect(controller.getValue("game-play-device-animations")).toBe(true);

    controller.updateSwitchValue("other-experimental-features", true);
    expect(controller.isSettingEditable("game-play-device-animations")).toBe(true);
    controller.updateSwitchValue("game-play-device-animations", true);
    controller.updateSwitchValue("game-use-blueprint-style-device-images", true);

    expect(controller.isSettingEditable("game-play-device-animations")).toBe(false);
    expect(controller.getValue("game-play-device-animations")).toBe(true);

    controller.updateSwitchValue("game-play-device-animations", false);
    expect(controller.getValue("game-play-device-animations")).toBe(true);

    const hydratedController = new WorkbenchSettingsDialogController();
    expect(hydratedController.isSettingEditable("game-play-device-animations")).toBe(false);
    expect(hydratedController.getValue("game-play-device-animations")).toBe(true);

    hydratedController.updateSwitchValue("game-use-blueprint-style-device-images", false);
    expect(hydratedController.isSettingEditable("game-play-device-animations")).toBe(true);
    expect(hydratedController.getValue("game-play-device-animations")).toBe(true);

    hydratedController.updateSwitchValue("other-experimental-features", false);
    expect(hydratedController.isSettingEditable("game-play-device-animations")).toBe(true);
    expect(hydratedController.getValue("game-play-device-animations")).toBe(true);
    expect(new WorkbenchSettingsDialogController().getValue("game-play-device-animations")).toBe(true);

    hydratedController.updateSwitchValue("other-experimental-features", true);
    expect(hydratedController.isSettingEditable("game-play-device-animations")).toBe(true);
    expect(hydratedController.getValue("game-play-device-animations")).toBe(true);
  });

  it("preserves the externally bound animation runtime value when experimental features are disabled", () => {
    let gameUseBlueprintStyleDeviceImages = false;
    let gamePlayDeviceAnimations = true;
    const controller = new WorkbenchSettingsDialogController({
      externalBindings: {
        "game-use-blueprint-style-device-images": {
          readValue: () => gameUseBlueprintStyleDeviceImages,
          writeValue: (value) => {
            if (typeof value === "boolean") {
              gameUseBlueprintStyleDeviceImages = value;
            }
          },
        },
        "game-play-device-animations": {
          readValue: () => gamePlayDeviceAnimations,
          writeValue: (value) => {
            if (typeof value === "boolean") {
              gamePlayDeviceAnimations = value;
            }
          },
        },
      },
    });

    expect(gamePlayDeviceAnimations).toBe(true);
    expect(controller.isSettingEditable("game-play-device-animations")).toBe(true);

    controller.updateSwitchValue("other-experimental-features", true);
    controller.updateSwitchValue("game-play-device-animations", true);
    controller.updateSwitchValue("game-use-blueprint-style-device-images", true);
    controller.updateSwitchValue("game-play-device-animations", false);

    expect(gamePlayDeviceAnimations).toBe(true);
    expect(controller.getValue("game-play-device-animations")).toBe(true);
    expect(controller.isSettingEditable("game-play-device-animations")).toBe(false);
    expect(controller.values["game-play-device-animations"]).toBeUndefined();

    controller.updateSwitchValue("game-use-blueprint-style-device-images", false);
    expect(controller.isSettingEditable("game-play-device-animations")).toBe(true);
    expect(controller.getValue("game-play-device-animations")).toBe(true);

    controller.updateSwitchValue("other-experimental-features", false);
    expect(gamePlayDeviceAnimations).toBe(true);
    expect(controller.isSettingEditable("game-play-device-animations")).toBe(true);
  });

  it("resets every experimental setting to its default when the master switch is disabled", () => {
    let gamePlayDeviceAnimations = true;
    let virtualMousePointer = true;
    let syncProvider = "webdav";
    localStorage.setItem(USER_SETTINGS_DIALOG_LOCAL_STORAGE_KEY, JSON.stringify({
      selectedGroupId: "experimental",
      values: {
        "other-experimental-features": false,
        "other-debug-mode": true,
      },
    }));

    const controller = new WorkbenchSettingsDialogController({
      externalBindings: {
        "game-play-device-animations": {
          readValue: () => gamePlayDeviceAnimations,
          writeValue: (value) => {
            if (typeof value === "boolean") {
              gamePlayDeviceAnimations = value;
            }
          },
        },
        "experimental-virtual-mouse-pointer": {
          readValue: () => virtualMousePointer,
          writeValue: (value) => {
            if (typeof value === "boolean") {
              virtualMousePointer = value;
            }
          },
        },
        "sync-provider": {
          readValue: () => syncProvider,
          writeValue: (value) => {
            if (typeof value === "string") {
              syncProvider = value;
            }
          },
        },
      },
    });
    const experimentalGroup = WORKBENCH_SETTINGS_GROUPS.find((group) => group.id === "experimental");

    expect(experimentalGroup).toBeDefined();
    expect(WORKBENCH_SETTINGS_GROUPS.flatMap(group => group.items.map(setting => setting.id)))
      .not.toContain("experimental-regional-multi-base");
    for (const setting of experimentalGroup?.items ?? []) {
      expect(controller.getValue(setting.id)).toBe(setting.defaultValue);
      expect(controller.isSettingEditable(setting.id)).toBe(false);
    }

    controller.updateSelectValue("sync-provider", "cloudflare");
    expect(syncProvider).toBe("none");

    controller.updateSwitchValue("other-experimental-features", true);
    controller.updateSwitchValue("game-play-device-animations", true);
    controller.updateSelectValue("sync-provider", "cloudflare");
    controller.updateSwitchValue("experimental-virtual-mouse-pointer", true);

    expect(gamePlayDeviceAnimations).toBe(true);
    expect(syncProvider).toBe("cloudflare");
    expect(virtualMousePointer).toBe(true);

    controller.updateSwitchValue("other-experimental-features", false);

    for (const setting of experimentalGroup?.items ?? []) {
      expect(controller.getValue(setting.id)).toBe(setting.defaultValue);
      expect(controller.isSettingEditable(setting.id)).toBe(false);
    }
    expect(gamePlayDeviceAnimations).toBe(true);
    expect(syncProvider).toBe("none");
    expect(virtualMousePointer).toBe(false);
  });


  it.each([false, true])("忽略旧求解器布尔设置 %s，同时恢复调试模式", (legacyValue) => {
    localStorage.setItem(USER_SETTINGS_DIALOG_LOCAL_STORAGE_KEY, JSON.stringify({
      selectedGroupId: "debug",
      values: { "other-debug-mode": true, "debug-legacy-simulation-engine": legacyValue },
    }));
    const controller = new WorkbenchSettingsDialogController();
    expect(controller.getValue("other-debug-mode")).toBe(true);
    expect(controller.getValue("debug-legacy-simulation-engine")).toBeUndefined();
    expect(WORKBENCH_SETTINGS_GROUPS.flatMap(group => group.items).map(item => item.id))
      .not.toContain("debug-legacy-simulation-engine");
  });

  it.each([false, true])("忽略旧多基地实验选项 %s", (legacyValue) => {
    localStorage.setItem(USER_SETTINGS_DIALOG_LOCAL_STORAGE_KEY, JSON.stringify({
      selectedGroupId: "experimental",
      values: { "experimental-regional-multi-base": legacyValue },
    }));
    const controller = new WorkbenchSettingsDialogController();
    expect(controller.getValue("experimental-regional-multi-base")).toBeUndefined();
    expect(WORKBENCH_SETTINGS_GROUPS.flatMap(group => group.items.map(item => item.id)))
      .not.toContain("experimental-regional-multi-base");
  });

  it("locks device icons on when simplified device icons are enabled", () => {
    const controller = new WorkbenchSettingsDialogController();

    expect(controller.getValue("game-show-device-names")).toBe(true);
    expect(controller.getValue("game-show-device-icons")).toBe(false);
    expect(controller.isSettingEditable("game-show-device-icons")).toBe(true);

    controller.updateSwitchValue("game-use-blueprint-style-device-images", true);

    expect(controller.getValue("game-show-device-icons")).toBe(true);
    expect(controller.isSettingEditable("game-show-device-icons")).toBe(false);

    controller.updateSwitchValue("game-show-device-icons", false);

    expect(controller.getValue("game-show-device-icons")).toBe(true);
  });

  it("uses external bindings as the source of truth for text settings", () => {
    let backendApiAddressOverride = "";
    const controller = new WorkbenchSettingsDialogController({
      externalBindings: {
        "debug-backend-api-address-override": {
          readValue: () => backendApiAddressOverride,
          writeValue: (value) => {
            if (typeof value === "string") {
              backendApiAddressOverride = value;
            }
          },
        },
      },
    });

    controller.updateSwitchValue("other-debug-mode", true);
    controller.updateTextValue(
      "debug-backend-api-address-override",
      " http://localhost:8787 ",
    );
    controller.updateSwitchValue("debug-show-fps", true);

    expect(backendApiAddressOverride).toBe(" http://localhost:8787 ");
    expect(controller.getValue("debug-backend-api-address-override")).toBe(
      " http://localhost:8787 ",
    );
    expect(controller.values["debug-backend-api-address-override"]).toBe(
      " http://localhost:8787 ",
    );
    expect(
      JSON.parse(localStorage.getItem(USER_SETTINGS_DIALOG_LOCAL_STORAGE_KEY) ?? "null")
        .values["debug-backend-api-address-override"],
    ).toBeUndefined();
  });

  it("disables grass and grid toggles when simplified device icons are enabled", () => {
    let locale = "zh-CN";
    let themeId = "ayu-light";
    const controller = new WorkbenchSettingsDialogController({
      externalBindings: {
        "system-language": {
          readValue: () => locale,
          writeValue: (value) => {
            if (value === "zh-CN" || value === "en-US") {
              locale = value;
            }
          },
        },
        "system-theme": {
          readValue: () => themeId,
          writeValue: (value) => {
            if (value === "ayu-light" || value === "ayu-dark") {
              themeId = value;
            }
          },
        },
      },
    });

    controller.selectGroup("system");
    controller.updateSelectValue("system-language", "en-US");
    controller.updateSelectValue("system-theme", "ayu-dark");
    controller.updateSwitchValue("other-debug-mode", true);

    expect(locale).toBe("en-US");
    expect(themeId).toBe("ayu-dark");
    expect(controller.getValue("system-language")).toBe("en-US");
    expect(controller.getValue("system-theme")).toBe("ayu-dark");
    expect(JSON.parse(localStorage.getItem(USER_SETTINGS_DIALOG_LOCAL_STORAGE_KEY) ?? "null")).toEqual({
      selectedGroupId: "system",
      values: {
        "game-arknights-immediate-move": true,
        "game-arknights-copy-while-moving": false,
        "game-arknights-immediate-marquee": false,
        "game-blueprint-placement-default-continuous": true,
        "game-arknights-allow-empty-logistics-endpoints": false,
        "game-arknights-auto-create-splitters-and-convergers": true,
        "game-quick-place": true,
        "game-invert-wheel-zoom": false,
        "game-arknights-selection-right-dock-sync": true,
        "game-arknights-inspector-open-on-second-click": false,
        // AI-REMOVED 2026-08-03:
        // Reason: 通用设置 localStorage 不再保存快捷键默认值。
        // Trigger: ST2-RQ-002 快捷键设置独立化。
        // Evidence: 快捷键由 v3-app-shortcuts 独立持久化。
        // Replacement: KeyboardShortcutManager tests。
        // Risk: Low
        // Human Review: Required
        //
        // Original code:
        // "shortcut-quick-place": "Z",
        // "shortcut-place-conveyor": "E",
        // "shortcut-place-pipe": "Q",
        // "shortcut-resources-power": "G",
        // "shortcut-warehouse": "C",
        // "shortcut-basic-production": "V",
        // "shortcut-synthesis": "B",
        // "shortcut-save-blueprint": "Ctrl+S",
        // "shortcut-return-select": "Esc",
        // "shortcut-rotate": "R",
        // "shortcut-switch-device-mode": "Tab",
        // "shortcut-rotate-viewport": "Ctrl+R",
        // "shortcut-delete-device": "F",
        // "shortcut-move-selection": "M",
        // "shortcut-pan-viewport-up": "W",
        // "shortcut-pan-viewport-down": "S",
        // "shortcut-pan-viewport-left": "A",
        // "shortcut-pan-viewport-right": "D",
        // "shortcut-copy-selection": "Ctrl+C",
        // "shortcut-paste-selection": "Ctrl+V",
        // "shortcut-toggle-base-panel": "K",
        // "shortcut-toggle-blueprint-panel": "L",
        // "shortcut-toggle-history-panel": "H",
        // "shortcut-toggle-placement-panel": "P",
        // "shortcut-undo": "Ctrl+Z",
        // "shortcut-redo": "Ctrl+Y",
        "game-show-device-names": true,
        "game-show-region-annotations": false,
        "game-show-device-icons": false,
        "game-show-hotkeys": true,
        "game-pipe-wall-reflection": false,
        "game-show-pipe-exact-fluid-position": false,
        "game-collapse-device-modes": true,
        "game-always-show-grid-lines": true,
        "game-show-diagonal-guide": false,
        "game-always-show-power-range": false,
        "game-show-grass-background": false,
        "game-use-inspector-panel": false,
        "game-use-blueprint-style-device-images": false,
        "game-play-device-animations": false,
        "game-play-device-audio": false,
        "other-toolbox-show-all-activity-content": true,
        "other-debug-mode": true,
        "other-experimental-features": false,
        "experimental-blueprint-production-planning": false,
        "experimental-regional-mode": false,
        "debug-simulation-worker-detailed-report": false,
        ...(FORCE_FLATTEN_BLUEPRINT_VERSION_DEBUG_OPTION_ENABLED
          ? { "debug-force-flatten-blueprint-version": false }
          : {}),
        "debug-backend-api-address-override": "",
        "debug-disable-cargo-entry-animation": false,
        "debug-show-fps": false,
        "debug-show-gesture-diagnostics-window": false,
        // AI-REMOVED 2026-10-14:
        // Reason: 自动规划产线（EDA）转为正式功能，不再保留实验性启用开关。
        // Trigger: 用户要求 EDA 默认可用且不再需要开启。
        // Evidence: 设置注册、控制器持久化和三处入口均依赖同一实验性开关。
        // Replacement: 设置快照不再包含已移除的 EDA 开关。
        // Risk: Low；规划任务与业务可用性校验保持原行为。
        // Human Review: Required
        //
        // Original code:
        //         "experimental-blueprint-planner": false,
        "experimental-network-registry": false,
        "experimental-virtual-mouse-pointer": false,
        "sync-provider": "none",
      },
    });
  });
});

function resolveGroupSettingIds(groupId: string): string[] {
  return WORKBENCH_SETTINGS_GROUPS
    .find((group) => group.id === groupId)
    ?.items.map((setting) => setting.id) ?? [];
}
