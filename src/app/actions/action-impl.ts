import type { CanvasInteractionController } from "../canvas";
import { isRegionalWorkbench, supportsDialog, supportsPanel, supportsShortcut } from "../industrial-workbench";
// AI-REMOVED 2026-11-12:
// Reason: 统一场景迁移后旧对象没有有效调用。
// Trigger: REQ-048 P6 与 ESLint unused 审计。
// Evidence: 当前调用由 Canvas 或 SceneViewInput 提供，原引用仅存于审计注释。
// Replacement: CanvasActionImpl / SceneViewInput / 通用只读场景
// Risk: Low
// Human Review: Required
// Original code:
// import { CANVAS_OPERATION_IDS, type CanvasOperationId } from "@/domain/shared/canvas-operation";
import type { UiKey } from "@/shared/i18n";
import { action } from "mobx";

import type { AppAction } from "@/domain/app/app-action";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import type { SceneAttachmentReference } from "@/domain/document/scene-view-input";
import type { ScreenProfile } from "@/domain/app/types/screen-profile";
import { EntityCollectionType } from "@/domain/editor/types/editor-types";
import type { RightDockTabId } from "@/domain/app/types/app-types";
// AI-REMOVED 2026-12-06:
// Reason: 撤回本次改动中超出用户确认范围的机制。
// Trigger: 用户确认局部回滚。
// Evidence: 直接对话框动作恢复原逻辑。
// Replacement: None
// Risk: Low
// Human Review: Required
// Original code:
// import { SIMULATION_MODE } from "@/domain/shared/simulation-mode";
import type {
  ClientPixelPoint,
  ClientPixelRect,
} from "@/domain/shared/client-pixel";
import type { AppLocale } from "@/domain/app";
import { lookupText } from "@/shared/i18n";
// AI-REMOVED 2026-11-12:
// Reason: 统一场景迁移后旧对象没有有效调用。
// Trigger: REQ-048 P6 与 ESLint unused 审计。
// Evidence: 当前调用由 Canvas 或 SceneViewInput 提供，原引用仅存于审计注释。
// Replacement: CanvasActionImpl / SceneViewInput / 通用只读场景
// Risk: Low
// Human Review: Required
// Original code:
// import { resolveViewportRectFromWorldGridRect } from "@/shared/geometry/viewport-transform";
import { SHORTCUT_KEY, type KeyboardShortcutManager, type ShortcutEventModifiers } from "./keyboard-shortcut-manager";

import type { ActiveTool } from "@/domain/app/types/app-types";
import {
// AI-REMOVED 2026-11-12:
// Reason: 统一场景迁移后旧对象没有有效调用。
// Trigger: REQ-048 P6 与 ESLint unused 审计。
// Evidence: 当前调用由 Canvas 或 SceneViewInput 提供，原引用仅存于审计注释。
// Replacement: CanvasActionImpl / SceneViewInput / 通用只读场景
// Risk: Low
// Human Review: Required
// Original code:
//   CANVAS_FLOATING_TOOLBAR_BUTTON_IDS,
  // AI-REMOVED 2026-08-22:
  // Reason: 右侧工具列状态按功能请求归一化，不再直接保存按钮 ID。
  // Trigger: 用户要求呼起方仅声明功能及 button/shortcut/both 展示意图。
  // Evidence: CANVAS_RIGHT_DOCK_TOOLBAR_OPERATION_IDS 是新的有效功能集合。
  // Replacement: CANVAS_RIGHT_DOCK_TOOLBAR_OPERATION_IDS。
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // CANVAS_RIGHT_DOCK_TOOLBAR_BUTTON_IDS,
  // AI-REMOVED 2026-11-12:
  // Reason: 场景共享契约迁入 Domain Shared，避免 Editor/App 各有一份语义。
  // Trigger: REQ-048 已确认 D2 契约。
  // Evidence: 会话、只读源与交互画布均需要相同标识和只读快照。
  // Replacement: Domain Shared CANVAS_OPERATION_IDS
  // Risk: 所有引用需同步迁移。
  // Human Review: Required
  // Original code:
  // CANVAS_RIGHT_DOCK_TOOLBAR_OPERATION_IDS,
// AI-REMOVED 2026-11-12:
// Reason: 统一场景迁移后旧对象没有有效调用。
// Trigger: REQ-048 P6 与 ESLint unused 审计。
// Evidence: 当前调用由 Canvas 或 SceneViewInput 提供，原引用仅存于审计注释。
// Replacement: CanvasActionImpl / SceneViewInput / 通用只读场景
// Risk: Low
// Human Review: Required
// Original code:
//   CANVAS_TOP_LEFT_CORNER_TOOLBAR_BUTTON_IDS,
  type CanvasFloatingToolbarButtonId,
  type CanvasFloatingToolbarSize,
  // AI-REMOVED 2026-08-22:
  // Reason: 呼起接口不再接收按钮 ID 数组。
  // Trigger: 右侧工具列改为逐项功能展示请求。
  // Evidence: showCanvasRightDockToolbar 接收 CanvasRightDockToolbarItemRequest。
  // Replacement: CanvasRightDockToolbarItemRequest。
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // type CanvasRightDockToolbarButtonId,
  type CanvasRightDockToolbarItemRequest,
  // AI-REMOVED 2026-11-12:
  // Reason: 场景共享契约迁入 Domain Shared，避免 Editor/App 各有一份语义。
  // Trigger: REQ-048 已确认 D2 契约。
  // Evidence: 会话、只读源与交互画布均需要相同标识和只读快照。
  // Replacement: Domain Shared CanvasOperationId
  // Risk: 所有引用需同步迁移。
  // Human Review: Required
  // Original code:
  // type CanvasRightDockToolbarOperationId,
// AI-REMOVED 2026-11-12:
// Reason: 统一场景迁移后旧对象没有有效调用。
// Trigger: REQ-048 P6 与 ESLint unused 审计。
// Evidence: 当前调用由 Canvas 或 SceneViewInput 提供，原引用仅存于审计注释。
// Replacement: CanvasActionImpl / SceneViewInput / 通用只读场景
// Risk: Low
// Human Review: Required
// Original code:
//   type CanvasRightDockToolbarPresentation,
// AI-REMOVED 2026-11-12:
// Reason: 统一场景迁移后旧对象没有有效调用。
// Trigger: REQ-048 P6 与 ESLint unused 审计。
// Evidence: 当前调用由 Canvas 或 SceneViewInput 提供，原引用仅存于审计注释。
// Replacement: CanvasActionImpl / SceneViewInput / 通用只读场景
// Risk: Low
// Human Review: Required
// Original code:
//   type CanvasTopLeftCornerToolbarButtonId,
  type CanvasTopLeftCornerToolbarShowButtonId,
  clampLeftDockWidth,
  clampTimelineBottomDockHeight,
  clampToolboxBottomDockHeight,
  createDefaultDialogStateForKey,
  DEFAULT_RIGHT_DOCK_WIDTH,
  DIALOG_KEYS,
  type DialogKey,
  HELP_DIALOG_TAB_IDS,
  resolveDefaultDialogTabId,
  resolveLeftDockWidthForScreenProfile,
  TOOLBOX_DIALOG_TAB_IDS,
  type ActivePanel,
  type TimelineDockPreference,
  type ToolboxDockPreference,
  type UiStateReadWrite,
} from "../state/state-impl";

// AI-REMOVED 2026-11-12:
// Reason: 统一场景迁移后旧对象没有有效调用。
// Trigger: REQ-048 P6 与 ESLint unused 审计。
// Evidence: 当前调用由 Canvas 或 SceneViewInput 提供，原引用仅存于审计注释。
// Replacement: CanvasActionImpl / SceneViewInput / 通用只读场景
// Risk: Low
// Human Review: Required
// Original code:
// const DEFAULT_CANVAS_FLOATING_TOOLBAR_HEIGHT = 44;
// AI-REMOVED 2026-11-12:
// Reason: 统一场景迁移后旧对象没有有效调用。
// Trigger: REQ-048 P6 与 ESLint unused 审计。
// Evidence: 当前调用由 Canvas 或 SceneViewInput 提供，原引用仅存于审计注释。
// Replacement: CanvasActionImpl / SceneViewInput / 通用只读场景
// Risk: Low
// Human Review: Required
// Original code:
// const FLOATING_TOOLBAR_DEVICE_GAP_PX = 6;

// DialogShell 默认最大尺寸（对应 dialog-shell.module.scss 中 .dialog-shell 的 width/height）
const DIALOG_DEFAULT_MAX_WIDTH = 980;
const DIALOG_DEFAULT_MAX_HEIGHT = 620;
// dialog-shell-header padding: 12px top + ~20px content + 12px bottom + 1px border ≈ 44px
const DIALOG_HEADER_HEIGHT = 44;
// 标题栏水平至少露出 1/3
const DIALOG_TITLE_BAR_MIN_VISIBLE_RATIO = 1 / 3;

/**
 * 根据对话框在视口中的实际屏幕坐标 clamp offset。
 * backdrop 使用 flex 居中，dialog 在此基础上叠加 transform: translate(offsetX, offsetY)。
 * 限制：
 * 1. 标题栏上下始终在屏幕内
 * 2. 标题栏宽度至少 1/3 可见
 */
function clampDialogOffset(
  offsetX: number,
  offsetY: number,
  effectiveWidth: number,
  effectiveHeight: number,
  viewportWidth: number,
  viewportHeight: number,
): { x: number; y: number } {
  const centerLeft = (viewportWidth - effectiveWidth) / 2;
  const centerTop = (viewportHeight - effectiveHeight) / 2;

  let actualLeft = centerLeft + offsetX;
  let actualTop = centerTop + offsetY;

  // 约束 1：标题栏高度始终在屏幕内
  actualTop = Math.max(0, Math.min(actualTop, viewportHeight - DIALOG_HEADER_HEIGHT));

  // 约束 2：标题栏至少 1/3 宽度可见
  const minLeft = (-1 + DIALOG_TITLE_BAR_MIN_VISIBLE_RATIO) * effectiveWidth;
  const maxLeft = viewportWidth - DIALOG_TITLE_BAR_MIN_VISIBLE_RATIO * effectiveWidth;
  actualLeft = Math.max(minLeft, Math.min(actualLeft, maxLeft));

  return { x: Math.round(actualLeft - centerLeft), y: Math.round(actualTop - centerTop) };
}

export interface AppInternalAction {
  showCanvasToast: (messageKey: UiKey) => void;
  setCanvasAlert: (messageKey: UiKey | null) => void;
  toggleLeftDock: () => void;
  setLeftDockSuppressed: (suppressed: boolean) => void;
  toggleRightDock: () => void;
  setRightDockOpen: (open: boolean, options?: { preserveSingleSelection?: boolean }) => void;
  toggleTopBarCollapsed: () => void;
  setRightDockActiveTab: (tabId: RightDockTabId) => void;
  openDialog: (request: string) => void;
  closeDialog: (dialogKey: string) => void;
  toggleDialogMaximized: (dialogKey: string) => void;
  setDialogTab: (dialogKey: string, tabId: string) => void;
  setDialogOffset: (dialogKey: string, offsetX: number, offsetY: number) => void;
  setDialogSize: (dialogKey: string, width: number | null, height: number | null) => void;
  setToolboxDockPreference: (preference: ToolboxDockPreference) => void;
  startNewProductionPlanning: () => void;
  setToolboxBottomDockCollapsed: (collapsed: boolean) => void;
  setToolboxBottomDockHeight: (height: number) => void;
  setTimelineDockPreference: (preference: TimelineDockPreference) => void;
  setTimelineBottomDockCollapsed: (collapsed: boolean) => void;
  setTimelineBottomDockHeight: (height: number) => void;
  setActivePanel: (panel: ActivePanel) => void;
  setAttachmentFocus: (reference: SceneAttachmentReference | null) => void;
  setActiveTool: (activeTool: ActiveTool) => void;
  showCanvasFloatingToolbar: (
    buttonIds: readonly CanvasFloatingToolbarButtonId[],
    clientPixelPoint: ClientPixelPoint,
  ) => void;
  showCanvasFloatingToolbarForCollection: (
    buttonIds: readonly CanvasFloatingToolbarButtonId[],
    collectionType: EntityCollectionType,
  ) => boolean;
  moveCanvasFloatingToolbar: (clientPixelPoint: ClientPixelPoint) => void;
  alignCanvasFloatingToolbar: () => boolean;
  setCanvasFloatingToolbarSize: (size: CanvasFloatingToolbarSize | null) => void;
  hideCanvasFloatingToolbar: () => void;
  showCanvasRightDockToolbar: (
    items: readonly CanvasRightDockToolbarItemRequest[],
  ) => void;
  // AI-REMOVED 2026-08-22:
  // Reason: 呼起方现在逐项指定 presentation，工具列级 mode 无法表达混排。
  // Trigger: 用户要求纯快捷键、按钮加快捷键和纯按钮可同时存在。
  // Evidence: showCanvasRightDockToolbar 的 items 参数携带逐项 presentation。
  // Replacement: showCanvasRightDockToolbar(items)。
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // showCanvasRightDockToolbar: (
  //   buttonIds: readonly CanvasRightDockToolbarButtonId[],
  //   mode?: "icon" | "shortcut",
  // ) => void;
  hideCanvasRightDockToolbar: () => void;
  showCanvasTopLeftCornerToolbar: (
    buttonIds: readonly CanvasTopLeftCornerToolbarShowButtonId[],
  ) => void;
  hideCanvasTopLeftCornerToolbar: () => void;
  setLeftDockWidth: (width: number) => void;
  setScreenProfile: (screenProfile: ScreenProfile) => void;
  setLocale: (locale: AppLocale) => void;
  getKeyboardShortcutFor: (key: string) => string;
  isShortcutFor: (
    key: string,
    code: string | null,
    eventKey?: string | null,
    modifiers?: ShortcutEventModifiers,
  ) => boolean;
  matchesAnyShortcut: (
    code: string | null,
    eventKey?: string | null,
    modifiers?: ShortcutEventModifiers,
  ) => boolean;
  setShortcutFor: (key: string, value: string) => void;
  resetAllShortcutsToDefaults: () => void;
}

export class AppActionImpl implements AppAction, AppInternalAction {
  // AI-REMOVED 2026-11-12:
  // Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
  // Trigger: REQ-048 D7 已确认的画布状态拆分。
  // Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
  // Replacement: CanvasActionImpl.canvasToastTimer
  // Risk: 所有调用入口必须传入所属画布。
  // Human Review: Required
  // Original code:
  // private canvasToastTimer: ReturnType<typeof setTimeout> | null = null;

  // AI-REMOVED 2026-11-12:
  // Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
  // Trigger: REQ-048 D7 已确认的画布状态拆分。
  // Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
  // Replacement: CanvasActionImpl.canvasToastRevision
  // Risk: 所有调用入口必须传入所属画布。
  // Human Review: Required
  // Original code:
  // private canvasToastRevision = 0;

  // AI-REMOVED 2026-11-12:
  // Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
  // Trigger: REQ-048 D7 已确认的画布状态拆分。
  // Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
  // Replacement: CanvasActionImpl.disposed
  // Risk: 所有调用入口必须传入所属画布。
  // Human Review: Required
  // Original code:
  // private disposed = false;

  // AI-REMOVED 2026-11-12:
  // Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
  // Trigger: REQ-048 D7 已确认的画布状态拆分。
  // Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
  // Replacement: CanvasActionImpl.showCanvasToast
  // Risk: 所有调用入口必须传入所属画布。
  // Human Review: Required
  // Original code:
  // public readonly showCanvasToast: AppInternalAction["showCanvasToast"] = action((messageKey) => {
  //     if (this.disposed) return;
  //     if (this.canvasToastTimer !== null) clearTimeout(this.canvasToastTimer);
  //     const revision = ++this.canvasToastRevision;
  //     this.internalState.runtime.canvasToastKey = messageKey;
  //     this.canvasToastTimer = setTimeout(action(() => {
  //       if (this.disposed || revision !== this.canvasToastRevision) return;
  //       this.internalState.runtime.canvasToastKey = null;
  //       this.canvasToastTimer = null;
  //     }), 3000);
  //   });
  public readonly showCanvasToast: AppInternalAction["showCanvasToast"] = (...args: Parameters<AppInternalAction["showCanvasToast"]>) => this.canvas.actions.showCanvasToast(...args);

  // AI-REMOVED 2026-11-12:
  // Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
  // Trigger: REQ-048 D7 已确认的画布状态拆分。
  // Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
  // Replacement: CanvasActionImpl.setCanvasAlert
  // Risk: 所有调用入口必须传入所属画布。
  // Human Review: Required
  // Original code:
  // public readonly setCanvasAlert: AppInternalAction["setCanvasAlert"] = action((messageKey) => {
  //     if (!this.disposed) this.internalState.runtime.canvasAlertKey = messageKey;
  //   });
  public readonly setCanvasAlert: AppInternalAction["setCanvasAlert"] = (...args: Parameters<AppInternalAction["setCanvasAlert"]>) => this.canvas.actions.setCanvasAlert(...args);

  // AI-REMOVED 2026-11-12:
  // Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
  // Trigger: REQ-048 D7 已确认的画布状态拆分。
  // Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
  // Replacement: CanvasActionImpl.dispose
  // Risk: 所有调用入口必须传入所属画布。
  // Human Review: Required
  // Original code:
  // public readonly dispose = action(() => {
  //     this.disposed = true;
  //     ++this.canvasToastRevision;
  //     if (this.canvasToastTimer !== null) clearTimeout(this.canvasToastTimer);
  //     this.canvasToastTimer = null;
  //     this.internalState.runtime.canvasToastKey = null;
  //     this.internalState.runtime.canvasAlertKey = null;
  //   });
  public readonly dispose = (...args: []) => this.canvas.actions.dispose(...args);


  public constructor(
    private readonly internalState: UiStateReadWrite,
    private readonly workspace: WorkspaceContract,
    private readonly shortcutManager: KeyboardShortcutManager,
    private readonly canvas: CanvasInteractionController,
  ) {}

  public readonly translate: AppAction["translate"] = (key) => {
    const locale = this.internalState.settings.locale;

    const customName = this.workspace.registry.customContent?.names[key];
    return typeof customName === "string" ? customName : lookupText(locale, key) ?? key;
  };

  public readonly toggleLeftDock: AppInternalAction["toggleLeftDock"] = action(() => {
    this.setLeftDockOpen(!this.internalState.workbench.leftDockOpen);
  });

  public readonly setLeftDockSuppressed: AppInternalAction["setLeftDockSuppressed"] = action((suppressed) => {
    if (this.internalState.workbench.leftDockSuppressed === suppressed) {
      return;
    }

    const wasEffectiveOpen = this.internalState.workbench.leftDockOpen
      && !this.internalState.workbench.leftDockSuppressed;

    this.internalState.workbench.leftDockSuppressed = suppressed;

    const isEffectiveOpen = this.internalState.workbench.leftDockOpen
      && !this.internalState.workbench.leftDockSuppressed;

    if (wasEffectiveOpen !== isEffectiveOpen) {
      this.applyPredictedViewportRectForDockToggle({
        dock: "left",
        willOpen: isEffectiveOpen,
      });
    }
  });

  public readonly toggleRightDock: AppInternalAction["toggleRightDock"] = action(() => {
    this.setRightDockOpen(!this.internalState.workbench.rightDockOpen);
  });

  public readonly setRightDockOpen: AppInternalAction["setRightDockOpen"] = action((open, options = {}) => {
    if (this.internalState.workbench.rightDockOpen === open) {
      return;
    }

    this.applyPredictedViewportRectForDockToggle({
      dock: "right",
      willOpen: open,
    });

    if (!open && !options.preserveSingleSelection) {
      this.clearSingleSelectionForRightDockClose();
    }

    this.internalState.workbench.rightDockOpen = open;
  });

  public readonly toggleTopBarCollapsed: AppInternalAction["toggleTopBarCollapsed"] = action(() => {
    this.internalState.workbench.topBarCollapsed = !this.internalState.workbench.topBarCollapsed;
  });

  public readonly setRightDockActiveTab: AppInternalAction["setRightDockActiveTab"] = action((tabId) => {
    if (this.internalState.workbench.rightDockActiveTab === tabId) {
      return;
    }

    this.internalState.workbench.rightDockActiveTab = tabId;
  });

  private clearSingleSelectionForRightDockClose(): void {
    if (
      this.canvas.state.activeTool !== "select"
    ) {
      return;
    }

    const editor = this.workspace.editor;
    if (editor === null || editor.state.collections.selection.length !== 1) {
      return;
    }

    editor.actions.clearCollection(EntityCollectionType.selection);
    this.hideCanvasFloatingToolbar();
  }

  public readonly openDialog: AppInternalAction["openDialog"] = action((request) => {
    const target = normalizeDialogRequest(request);

    if (target === null) {
      return;
    }

    const regional = isRegionalWorkbench(this.workspace);
    if (!supportsDialog(regional, target.dialogKey, target.tabId)) return;
    if (target.dialogKey === "debug-log" && !this.internalState.settings.debugMode) {
      return;
    }

    // AI-REMOVED 2026-12-06:
    // Reason: 撤回本次改动中超出用户确认范围的机制。
    // Trigger: 用户确认局部回滚。
    // Evidence: 不改变统一的 openDialog 入口行为。
    // Replacement: 时间轴使用既有的顶栏及对话框门禁。
    // Risk: Low
    // Human Review: Required
    // Original code:
    // if (target.dialogKey === "timeline") {
    //   const simulation = this.workspace.simulation;
    //   if (simulation?.engineKind === "factorio-dense" && (simulation.state.runningState === "stop"
    //     ? this.workspace.app?.state.settings.regionalMultiBaseEnabled === true
    //     : simulation.state.simulationMode === SIMULATION_MODE.regionalMultiBase)) {
    //     return;
    //   }
    // }

    const dialogState = this.ensureDialogState(target.dialogKey);

    // 兜底：窗口尺寸变化后 clamp
    if (!dialogState.maximized) {
      const effectiveWidth = Math.min(
        dialogState.width ?? Math.min(DIALOG_DEFAULT_MAX_WIDTH, window.innerWidth),
        window.innerWidth,
      );
      const effectiveHeight = Math.min(
        dialogState.height ?? Math.min(DIALOG_DEFAULT_MAX_HEIGHT, window.innerHeight),
        window.innerHeight,
      );
      const clamped = clampDialogOffset(
        dialogState.offsetX,
        dialogState.offsetY,
        effectiveWidth,
        effectiveHeight,
        window.innerWidth,
        window.innerHeight,
      );
      if (clamped.x !== dialogState.offsetX || clamped.y !== dialogState.offsetY) {
        console.debug(
          `[DialogOffset] open clamp ${target.dialogKey}: (${dialogState.offsetX}, ${dialogState.offsetY}) → (${clamped.x}, ${clamped.y})`,
        );
        dialogState.offsetX = clamped.x;
        dialogState.offsetY = clamped.y;
      }
    }

    dialogState.visible = true;

    if (target.dialogKey === "toolbox") {
      if (regional) dialogState.activeTab = "item-encyclopedia";
      this.internalState.workbench.toolbox.bottomDockCollapsed = false;
      if (this.internalState.workbench.toolbox.dockPreference === "bottom") {
        this.internalState.workbench.dialogState.timeline.visible = false;
        this.workspace.simulation?.actions.disableTimeline();
      }
    }

    if (target.dialogKey === "timeline") {
      this.internalState.workbench.timelineBottomDockCollapsed = false;
      void this.workspace.simulation?.actions.enableTimeline();
      if (
        this.internalState.workbench.timelineDockPreference === "bottom"
        || this.internalState.screenProfile.deviceClass === "mobile"
      ) {
        this.internalState.workbench.dialogState.toolbox.visible = false;
      }
    }

    if (target.tabId !== null) {
      const nextTab = normalizeDialogTab(target.dialogKey, target.tabId);

      if (nextTab !== null) {
        dialogState.activeTab = nextTab;
      }
    } else if (dialogState.activeTab === null) {
      dialogState.activeTab = resolveDefaultDialogTabId(target.dialogKey);
    }
  });

  public readonly closeDialog: AppInternalAction["closeDialog"] = action((dialogKey) => {
    const normalizedDialogKey = normalizeDialogKey(dialogKey);

    if (normalizedDialogKey === null) {
      return;
    }

    this.ensureDialogState(normalizedDialogKey).visible = false;
    if (normalizedDialogKey === "timeline") {
      this.workspace.simulation?.actions.disableTimeline();
    }
  });

  public readonly toggleDialogMaximized: AppInternalAction["toggleDialogMaximized"] = action((dialogKey) => {
    const normalizedDialogKey = normalizeDialogKey(dialogKey);

    if (normalizedDialogKey === null) {
      return;
    }

    const dialogState = this.ensureDialogState(normalizedDialogKey);

    if (!dialogState.visible) {
      return;
    }

    dialogState.maximized = !dialogState.maximized;
  });

  public readonly setDialogTab: AppInternalAction["setDialogTab"] = action((dialogKey, tabId) => {
    const normalizedDialogKey = normalizeDialogKey(dialogKey);

    if (normalizedDialogKey === null) {
      return;
    }

    if (!supportsDialog(isRegionalWorkbench(this.workspace), normalizedDialogKey, tabId)) return;
    const nextTab = normalizeDialogTab(normalizedDialogKey, tabId);

    if (nextTab === null) {
      return;
    }

    const dialogState = this.ensureDialogState(normalizedDialogKey);

    if (dialogState.activeTab === nextTab) {
      return;
    }

    dialogState.activeTab = nextTab;
  });

  public readonly setDialogOffset: AppInternalAction["setDialogOffset"] = action((dialogKey, offsetX, offsetY) => {
    const normalizedDialogKey = normalizeDialogKey(dialogKey);

    if (
      normalizedDialogKey === null
      || !Number.isFinite(offsetX)
      || !Number.isFinite(offsetY)
    ) {
      return;
    }

    const dialogState = this.ensureDialogState(normalizedDialogKey);

    const effectiveWidth = Math.min(
      dialogState.width ?? Math.min(DIALOG_DEFAULT_MAX_WIDTH, window.innerWidth),
      window.innerWidth,
    );
    const effectiveHeight = Math.min(
      dialogState.height ?? Math.min(DIALOG_DEFAULT_MAX_HEIGHT, window.innerHeight),
      window.innerHeight,
    );
    const clamped = clampDialogOffset(
      Math.round(offsetX),
      Math.round(offsetY),
      effectiveWidth,
      effectiveHeight,
      window.innerWidth,
      window.innerHeight,
    );
    const prevOffsetX = dialogState.offsetX;
    const prevOffsetY = dialogState.offsetY;
    dialogState.offsetX = clamped.x;
    dialogState.offsetY = clamped.y;
    if (prevOffsetX !== clamped.x || prevOffsetY !== clamped.y) {
      console.debug(
        `[DialogOffset] set ${normalizedDialogKey} offset: (${prevOffsetX}, ${prevOffsetY}) → (${clamped.x}, ${clamped.y})`,
      );
    }
  });

  public readonly setDialogSize: AppInternalAction["setDialogSize"] = action((dialogKey, width, height) => {
    const normalizedDialogKey = normalizeDialogKey(dialogKey);

    if (normalizedDialogKey === null) {
      return;
    }

    const dialogState = this.ensureDialogState(normalizedDialogKey);

    if (width !== null && (!Number.isFinite(width) || width <= 0)) {
      return;
    }

    if (height !== null && (!Number.isFinite(height) || height <= 0)) {
      return;
    }

    dialogState.width = width === null ? null : Math.round(width);
    dialogState.height = height === null ? null : Math.round(height);
  });

  public readonly setToolboxDockPreference: AppInternalAction["setToolboxDockPreference"] = action((preference) => {
    if (this.internalState.workbench.toolbox.dockPreference === preference) {
      return;
    }

    this.internalState.workbench.toolbox.dockPreference = preference;
    this.internalState.workbench.toolbox.bottomDockCollapsed = false;

    if (preference === "bottom") {
      this.internalState.workbench.dialogState.toolbox.maximized = false;
      this.internalState.workbench.dialogState.timeline.visible = false;
      this.workspace.simulation?.actions.disableTimeline();
    }
  });

  public readonly startNewProductionPlanning: AppInternalAction["startNewProductionPlanning"] = action(() => {
    if (isRegionalWorkbench(this.workspace)) return;
    this.internalState.runtime.productionPlanningNewSessionRequested = true;
    this.setDialogTab("toolbox", "production-planning");
    this.setToolboxBottomDockCollapsed(false);
    this.openDialog("toolbox");
  });

  public readonly setToolboxBottomDockCollapsed: AppInternalAction["setToolboxBottomDockCollapsed"] = action((collapsed) => {
    if (this.internalState.workbench.toolbox.bottomDockCollapsed === collapsed) {
      return;
    }

    this.internalState.workbench.toolbox.bottomDockCollapsed = collapsed;
  });

  public readonly setToolboxBottomDockHeight: AppInternalAction["setToolboxBottomDockHeight"] = action((height) => {
    if (!Number.isFinite(height)) {
      return;
    }

    this.internalState.workbench.toolbox.bottomDockHeight = clampToolboxBottomDockHeight(height);
  });

  public readonly setTimelineDockPreference: AppInternalAction["setTimelineDockPreference"] = action((preference) => {
    if (this.internalState.workbench.timelineDockPreference === preference) {
      return;
    }

    this.internalState.workbench.timelineDockPreference = preference;
    this.internalState.workbench.timelineBottomDockCollapsed = false;

    if (preference === "bottom") {
      this.internalState.workbench.dialogState.timeline.maximized = false;
      this.internalState.workbench.dialogState.toolbox.visible = false;
    }
  });

  public readonly setTimelineBottomDockCollapsed: AppInternalAction["setTimelineBottomDockCollapsed"] = action((collapsed) => {
    if (this.internalState.workbench.timelineBottomDockCollapsed === collapsed) {
      return;
    }

    this.internalState.workbench.timelineBottomDockCollapsed = collapsed;
  });

  public readonly setTimelineBottomDockHeight: AppInternalAction["setTimelineBottomDockHeight"] = action((height) => {
    if (!Number.isFinite(height)) {
      return;
    }

    this.internalState.workbench.timelineBottomDockHeight = clampTimelineBottomDockHeight(height);
  });

  public readonly setActivePanel: AppInternalAction["setActivePanel"] = action((panel) => {
    if (panel !== null && !supportsPanel(isRegionalWorkbench(this.workspace), panel)) return;
    this.internalState.runtime.activePanel = panel;

    if (panel !== null) {
      this.setLeftDockSuppressed(false);
      this.setLeftDockOpen(true);
    }
  });

  public readonly setAttachmentFocus: AppInternalAction["setAttachmentFocus"] = action((reference) => {
    const current = this.internalState.runtime.attachmentFocus;
    if (current === reference || (current !== null && reference !== null
      && current.kind === reference.kind && current.documentKey === reference.documentKey
      && current.regionId === reference.regionId)) {
      return;
    }
    this.internalState.runtime.attachmentFocus = reference;
  });
  // AI-REMOVED 2026-11-12:
  // Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
  // Trigger: REQ-048 D7 已确认的画布状态拆分。
  // Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
  // Replacement: CanvasActionImpl.setActiveTool
  // Risk: 所有调用入口必须传入所属画布。
  // Human Review: Required
  // Original code:
  // public readonly setActiveTool: AppInternalAction["setActiveTool"] = action((activeTool) => {
  //     const previousActiveTool = this.internalState.activeTool;
  //     if (previousActiveTool === activeTool) {
  //       return;
  //     }
  //
  //     if (!(previousActiveTool === "select" && activeTool === "single-placement")) {
  //       this.internalState.runtime.selectingPlacementGroup = null;
  //     }
  //
  //     if (activeTool !== "dark-pipe-link") {
  //       this.internalState.toolInfo.darkPipeLink = null;
  //     }
  //
  //     this.internalState.activeTool = activeTool;
  //   });
  public readonly setActiveTool: AppInternalAction["setActiveTool"] = (...args: Parameters<AppInternalAction["setActiveTool"]>) => this.canvas.actions.setActiveTool(...args);

  // AI-REMOVED 2026-11-12:
  // Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
  // Trigger: REQ-048 D7 已确认的画布状态拆分。
  // Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
  // Replacement: CanvasActionImpl.showCanvasFloatingToolbar
  // Risk: 所有调用入口必须传入所属画布。
  // Human Review: Required
  // Original code:
  // public readonly showCanvasFloatingToolbar: AppInternalAction["showCanvasFloatingToolbar"] = action((
  //     buttonIds,
  //     clientPixelPoint,
  //   ) => {
  //     const nextButtonIds = normalizeCanvasFloatingToolbarButtonIds(buttonIds);
  //     const nextAnchor = normalizeClientPixelPoint(clientPixelPoint);
  //
  //     if (nextButtonIds.length === 0 || nextAnchor === null) {
  //       this.hideCanvasFloatingToolbar();
  //       return;
  //     }
  //
  //     this.internalState.runtime.canvasFloatingToolbar.visible = true;
  //     this.internalState.runtime.canvasFloatingToolbar.buttonIds = nextButtonIds;
  //     this.internalState.runtime.canvasFloatingToolbar.anchor = nextAnchor;
  //     this.internalState.runtime.canvasFloatingToolbar.attachedCollection = null;
  //   });
  public readonly showCanvasFloatingToolbar: AppInternalAction["showCanvasFloatingToolbar"] = (...args: Parameters<AppInternalAction["showCanvasFloatingToolbar"]>) => this.canvas.actions.showCanvasFloatingToolbar(...args);

  // AI-REMOVED 2026-11-12:
  // Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
  // Trigger: REQ-048 D7 已确认的画布状态拆分。
  // Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
  // Replacement: CanvasActionImpl.showCanvasFloatingToolbarForCollection
  // Risk: 所有调用入口必须传入所属画布。
  // Human Review: Required
  // Original code:
  // public readonly showCanvasFloatingToolbarForCollection: AppInternalAction["showCanvasFloatingToolbarForCollection"] = action((
  //     buttonIds,
  //     collectionType,
  //   ) => {
  //     const nextButtonIds = normalizeCanvasFloatingToolbarButtonIds(buttonIds);
  //
  //     if (nextButtonIds.length === 0) {
  //       this.hideCanvasFloatingToolbar();
  //       return false;
  //     }
  //
  //     this.internalState.runtime.canvasFloatingToolbar.visible = true;
  //     this.internalState.runtime.canvasFloatingToolbar.buttonIds = nextButtonIds;
  //     this.internalState.runtime.canvasFloatingToolbar.attachedCollection = collectionType;
  //
  //     if (!this.alignCanvasFloatingToolbar()) {
  //       this.hideCanvasFloatingToolbar();
  //       return false;
  //     }
  //
  //     return true;
  //   });
  public readonly showCanvasFloatingToolbarForCollection: AppInternalAction["showCanvasFloatingToolbarForCollection"] = (...args: Parameters<AppInternalAction["showCanvasFloatingToolbarForCollection"]>) => this.canvas.actions.showCanvasFloatingToolbarForCollection(...args);

  // AI-REMOVED 2026-11-12:
  // Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
  // Trigger: REQ-048 D7 已确认的画布状态拆分。
  // Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
  // Replacement: CanvasActionImpl.moveCanvasFloatingToolbar
  // Risk: 所有调用入口必须传入所属画布。
  // Human Review: Required
  // Original code:
  // public readonly moveCanvasFloatingToolbar: AppInternalAction["moveCanvasFloatingToolbar"] = action((
  //     clientPixelPoint,
  //   ) => {
  //     if (!this.internalState.runtime.canvasFloatingToolbar.visible) {
  //       return;
  //     }
  //
  //     const nextAnchor = normalizeClientPixelPoint(clientPixelPoint);
  //     if (nextAnchor === null) {
  //       return;
  //     }
  //
  //     this.internalState.runtime.canvasFloatingToolbar.anchor = nextAnchor;
  //   });
  public readonly moveCanvasFloatingToolbar: AppInternalAction["moveCanvasFloatingToolbar"] = (...args: Parameters<AppInternalAction["moveCanvasFloatingToolbar"]>) => this.canvas.actions.moveCanvasFloatingToolbar(...args);

  // AI-REMOVED 2026-11-12:
  // Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
  // Trigger: REQ-048 D7 已确认的画布状态拆分。
  // Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
  // Replacement: CanvasActionImpl.alignCanvasFloatingToolbar
  // Risk: 所有调用入口必须传入所属画布。
  // Human Review: Required
  // Original code:
  // public readonly alignCanvasFloatingToolbar: AppInternalAction["alignCanvasFloatingToolbar"] = action(() => {
  //     const toolbar = this.internalState.runtime.canvasFloatingToolbar;
  //     if (!toolbar.visible || toolbar.attachedCollection === null) {
  //       return false;
  //     }
  //
  //     const editor = this.workspace.editor;
  //     if (editor === null) {
  //       return false;
  //     }
  //
  //     const collectionRect = editor.queries.findEntityCollectionGridRect(
  //       toolbar.attachedCollection,
  //     );
  //     if (collectionRect === null) {
  //       return false;
  //     }
  //
  //     // AI-REMOVED 2026-08-25:
  //     // Reason: 单独投影世界左上单元格无法代表旋转视角下的集合屏幕包围盒。
  //     // Trigger: 基地视角旋转后，悬浮工具条锚点沿错误的屏幕方向计算。
  //     // Evidence: 90°/180°/270° 下世界左上单元格不再是屏幕左上角，且世界 width 不再恒定映射到屏幕 X 轴。
  //     // Replacement: 下方 collectionClientRect 使用完整 collectionRect 的四角投影结果。
  //     // Risk: Low
  //     // Human Review: Required
  //     //
  //     // Original code:
  //     // const topLeftCellRect = editor.queries.findClientRectForGridCell({
  //     //   x: collectionRect.x,
  //     //   y: collectionRect.y,
  //     // });
  //     // if (topLeftCellRect === null) {
  //     //   return false;
  //     // }
  //     const viewportState = this.canvas.view.state;
  //     const collectionClientRect = resolveViewportRectFromWorldGridRect({
  //       gridRect: collectionRect,
  //       viewportBounds: viewportState.clientRect,
  //       viewportCenter: viewportState.center,
  //       gridCellPixelSize: viewportState.gridCellPixelSize,
  //       displayRotation: viewportState.displayRotation,
  //     });
  //     if (collectionClientRect === null) {
  //       return false;
  //     }
  //
  //     const toolbarHeight = toolbar.measuredSize?.height ?? DEFAULT_CANVAS_FLOATING_TOOLBAR_HEIGHT;
  //     const toolbarWidth = toolbar.measuredSize?.width ?? 0;
  //     const viewport = viewportState.clientRect;
  //
  //     // AI-REMOVED 2026-08-25:
  //     // Reason: 完整集合屏幕包围盒已经包含旋转后的实际宽度，不应再用单格宽度乘世界 width 重建。
  //     // Trigger: 90°/270° 视角下集合的屏幕宽度对应世界 height。
  //     // Evidence: resolveViewportRectFromWorldGridRect 会基于四角投影计算旋转后的 width。
  //     // Replacement: aboveAnchor 直接使用 collectionClientRect.width。
  //     // Risk: Low
  //     // Human Review: Required
  //     //
  //     // Original code:
  //     // const cellWidth = topLeftCellRect.width;
  //
  //     const halfToolbarHeight = toolbarHeight / 2;
  //
  //     const aboveAnchor: ClientPixelPoint = {
  //       x:
  //         collectionClientRect.left
  //         + collectionClientRect.width / 2,
  //       y:
  //         collectionClientRect.top
  //         - halfToolbarHeight
  //         - FLOATING_TOOLBAR_DEVICE_GAP_PX,
  //     };
  //
  //     let anchor = aboveAnchor;
  //
  //     const viewportTopSixth = viewport.top + viewport.height / 6;
  //     if (aboveAnchor.y < viewportTopSixth) {
  //       const viewportBottomFiveSixths = viewport.top + (viewport.height * 5) / 6;
  //       const belowY =
  //         collectionClientRect.top
  //         + collectionClientRect.height
  //         + halfToolbarHeight
  //         + FLOATING_TOOLBAR_DEVICE_GAP_PX;
  //
  //       // AI-REMOVED 2026-08-25:
  //       // Reason: 世界底边单元格在旋转视角下不一定处于屏幕底边，不能用于计算工具条下方锚点。
  //       // Trigger: 集合靠近屏幕顶部时，90°/180°/270° 视角的下方回退位置仍会错乱。
  //       // Evidence: 完整集合投影的 bottom 恒为 collectionClientRect.top + collectionClientRect.height。
  //       // Replacement: 上方 belowY 基于 collectionClientRect 的屏幕底边计算。
  //       // Risk: Low
  //       // Human Review: Required
  //       //
  //       // Original code:
  //       // const bottomCellY = collectionRect.y + collectionRect.height - 1;
  //       // const bottomCellRect = editor.queries.findClientRectForGridCell({
  //       //   x: collectionRect.x,
  //       //   y: bottomCellY,
  //       // });
  //       //
  //       // if (bottomCellRect !== null) {
  //       //   const belowY =
  //       //     bottomCellRect.top
  //       //     + bottomCellRect.height
  //       //     + halfToolbarHeight
  //       //     + FLOATING_TOOLBAR_DEVICE_GAP_PX;
  //       //
  //       //   if (belowY <= viewportBottomFiveSixths) {
  //       //     anchor = {
  //       //       x: aboveAnchor.x,
  //       //       y: belowY,
  //       //     };
  //       //   } else {
  //       //     anchor = {
  //       //       x: aboveAnchor.x,
  //       //       y: viewport.top + toolbarHeight * 1.5,
  //       //     };
  //       //   }
  //       // } else {
  //       //   anchor = {
  //       //     x: aboveAnchor.x,
  //       //     y: viewport.top + toolbarHeight * 1.5,
  //       //   };
  //       // }
  //       if (belowY <= viewportBottomFiveSixths) {
  //         anchor = {
  //           x: aboveAnchor.x,
  //           y: belowY,
  //         };
  //       } else {
  //         anchor = {
  //           x: aboveAnchor.x,
  //           y: viewport.top + toolbarHeight * 1.5,
  //         };
  //       }
  //     }
  //
  //     if (toolbarWidth > 0) {
  //       const halfWidth = toolbarWidth / 2;
  //       const viewportLeft = viewport.left;
  //       const viewportRight = viewport.left + viewport.width;
  //
  //       if (anchor.x - halfWidth < viewportLeft) {
  //         anchor = {
  //           x: viewportLeft + halfWidth,
  //           y: anchor.y,
  //         };
  //       } else if (anchor.x + halfWidth > viewportRight) {
  //         anchor = {
  //           x: viewportRight - halfWidth,
  //           y: anchor.y,
  //         };
  //       }
  //     }
  //
  //     toolbar.anchor = anchor;
  //     return true;
  //   });
  public readonly alignCanvasFloatingToolbar: AppInternalAction["alignCanvasFloatingToolbar"] = (...args: Parameters<AppInternalAction["alignCanvasFloatingToolbar"]>) => this.canvas.actions.alignCanvasFloatingToolbar(...args);

  // AI-REMOVED 2026-11-12:
  // Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
  // Trigger: REQ-048 D7 已确认的画布状态拆分。
  // Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
  // Replacement: CanvasActionImpl.setCanvasFloatingToolbarSize
  // Risk: 所有调用入口必须传入所属画布。
  // Human Review: Required
  // Original code:
  // public readonly setCanvasFloatingToolbarSize: AppInternalAction["setCanvasFloatingToolbarSize"] = action((size) => {
  //     const nextSize = normalizeCanvasFloatingToolbarSize(size);
  //     const currentSize = this.internalState.runtime.canvasFloatingToolbar.measuredSize;
  //
  //     if (
  //       currentSize?.width === nextSize?.width
  //       && currentSize?.height === nextSize?.height
  //     ) {
  //       return;
  //     }
  //
  //     this.internalState.runtime.canvasFloatingToolbar.measuredSize = nextSize;
  //     this.alignCanvasFloatingToolbar();
  //   });
  public readonly setCanvasFloatingToolbarSize: AppInternalAction["setCanvasFloatingToolbarSize"] = (...args: Parameters<AppInternalAction["setCanvasFloatingToolbarSize"]>) => this.canvas.actions.setCanvasFloatingToolbarSize(...args);

  // AI-REMOVED 2026-11-12:
  // Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
  // Trigger: REQ-048 D7 已确认的画布状态拆分。
  // Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
  // Replacement: CanvasActionImpl.hideCanvasFloatingToolbar
  // Risk: 所有调用入口必须传入所属画布。
  // Human Review: Required
  // Original code:
  // public readonly hideCanvasFloatingToolbar: AppInternalAction["hideCanvasFloatingToolbar"] = action(() => {
  //     if (
  //       !this.internalState.runtime.canvasFloatingToolbar.visible
  //       && this.internalState.runtime.canvasFloatingToolbar.buttonIds.length === 0
  //       && this.internalState.runtime.canvasFloatingToolbar.anchor === null
  //       && this.internalState.runtime.canvasFloatingToolbar.attachedCollection === null
  //     ) {
  //       return;
  //     }
  //
  //     this.internalState.runtime.canvasFloatingToolbar.visible = false;
  //     this.internalState.runtime.canvasFloatingToolbar.buttonIds = [];
  //     this.internalState.runtime.canvasFloatingToolbar.anchor = null;
  //     this.internalState.runtime.canvasFloatingToolbar.attachedCollection = null;
  //   });
  public readonly hideCanvasFloatingToolbar: AppInternalAction["hideCanvasFloatingToolbar"] = (...args: Parameters<AppInternalAction["hideCanvasFloatingToolbar"]>) => this.canvas.actions.hideCanvasFloatingToolbar(...args);

  // AI-REMOVED 2026-11-12:
  // Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
  // Trigger: REQ-048 D7 已确认的画布状态拆分。
  // Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
  // Replacement: CanvasActionImpl.showCanvasRightDockToolbar
  // Risk: 所有调用入口必须传入所属画布。
  // Human Review: Required
  // Original code:
  // public readonly showCanvasRightDockToolbar: AppInternalAction["showCanvasRightDockToolbar"] = action((
  //     items,
  //   ) => {
  //     const nextItems = normalizeCanvasRightDockToolbarItems(items);
  //
  //     if (nextItems.length === 0) {
  //       this.hideCanvasRightDockToolbar();
  //       return;
  //     }
  //
  //     this.internalState.runtime.canvasRightDockToolbar.visible = true;
  //     this.internalState.runtime.canvasRightDockToolbar.items = nextItems;
  //     // AI-REMOVED 2026-08-22:
  //     // Reason: 右侧工具列不再保存按钮数组和全局 mode。
  //     // Trigger: 每个功能请求独立声明 button/shortcut/both。
  //     // Evidence: nextItems 已包含归一化后的 operationId 与 presentation。
  //     // Replacement: canvasRightDockToolbar.items = nextItems。
  //     // Risk: Low
  //     // Human Review: Required
  //     //
  //     // Original code:
  //     // this.internalState.runtime.canvasRightDockToolbar.buttonIds = nextButtonIds;
  //     // this.internalState.runtime.canvasRightDockToolbar.mode = mode;
  //   });
  public readonly showCanvasRightDockToolbar: AppInternalAction["showCanvasRightDockToolbar"] = (...args: Parameters<AppInternalAction["showCanvasRightDockToolbar"]>) => this.canvas.actions.showCanvasRightDockToolbar(...args);

  // AI-REMOVED 2026-11-12:
  // Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
  // Trigger: REQ-048 D7 已确认的画布状态拆分。
  // Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
  // Replacement: CanvasActionImpl.hideCanvasRightDockToolbar
  // Risk: 所有调用入口必须传入所属画布。
  // Human Review: Required
  // Original code:
  // public readonly hideCanvasRightDockToolbar: AppInternalAction["hideCanvasRightDockToolbar"] = action(() => {
  //     if (
  //       !this.internalState.runtime.canvasRightDockToolbar.visible
  //       && this.internalState.runtime.canvasRightDockToolbar.items.length === 0
  //     ) {
  //       return;
  //     }
  //
  //     this.internalState.runtime.canvasRightDockToolbar.visible = false;
  //     this.internalState.runtime.canvasRightDockToolbar.items = [];
  //     // AI-REMOVED 2026-08-22:
  //     // Reason: 隐藏动作清理新的逐项请求状态。
  //     // Trigger: canvasRightDockToolbar.buttonIds 已被 items 替代。
  //     // Evidence: WorkbenchApp 从 items 渲染右侧工具列。
  //     // Replacement: canvasRightDockToolbar.items = []。
  //     // Risk: Low
  //     // Human Review: Required
  //     //
  //     // Original code:
  //     // this.internalState.runtime.canvasRightDockToolbar.buttonIds = [];
  //   });
  public readonly hideCanvasRightDockToolbar: AppInternalAction["hideCanvasRightDockToolbar"] = (...args: Parameters<AppInternalAction["hideCanvasRightDockToolbar"]>) => this.canvas.actions.hideCanvasRightDockToolbar(...args);

  // AI-REMOVED 2026-11-12:
  // Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
  // Trigger: REQ-048 D7 已确认的画布状态拆分。
  // Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
  // Replacement: CanvasActionImpl.showCanvasTopLeftCornerToolbar
  // Risk: 所有调用入口必须传入所属画布。
  // Human Review: Required
  // Original code:
  // public readonly showCanvasTopLeftCornerToolbar: AppInternalAction["showCanvasTopLeftCornerToolbar"] = action((
  //     buttonIds,
  //   ) => {
  //     const nextToolbarState = normalizeCanvasTopLeftCornerToolbarButtons(buttonIds);
  //
  //     if (nextToolbarState.buttonIds.length === 0) {
  //       this.hideCanvasTopLeftCornerToolbar();
  //       return;
  //     }
  //
  //     this.internalState.runtime.canvasTopLeftCornerToolbar.visible = true;
  //     this.internalState.runtime.canvasTopLeftCornerToolbar.buttonIds = nextToolbarState.buttonIds;
  //     this.internalState.runtime.canvasTopLeftCornerToolbar.initialOffButtonIds =
  //       nextToolbarState.initialOffButtonIds;
  //   });
  public readonly showCanvasTopLeftCornerToolbar: AppInternalAction["showCanvasTopLeftCornerToolbar"] = (...args: Parameters<AppInternalAction["showCanvasTopLeftCornerToolbar"]>) => this.canvas.actions.showCanvasTopLeftCornerToolbar(...args);

  // AI-REMOVED 2026-11-12:
  // Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
  // Trigger: REQ-048 D7 已确认的画布状态拆分。
  // Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
  // Replacement: CanvasActionImpl.hideCanvasTopLeftCornerToolbar
  // Risk: 所有调用入口必须传入所属画布。
  // Human Review: Required
  // Original code:
  // public readonly hideCanvasTopLeftCornerToolbar: AppInternalAction["hideCanvasTopLeftCornerToolbar"] = action(() => {
  //     if (
  //       !this.internalState.runtime.canvasTopLeftCornerToolbar.visible
  //       && this.internalState.runtime.canvasTopLeftCornerToolbar.buttonIds.length === 0
  //       && this.internalState.runtime.canvasTopLeftCornerToolbar.initialOffButtonIds.length === 0
  //     ) {
  //       return;
  //     }
  //
  //     this.internalState.runtime.canvasTopLeftCornerToolbar.visible = false;
  //     this.internalState.runtime.canvasTopLeftCornerToolbar.buttonIds = [];
  //     this.internalState.runtime.canvasTopLeftCornerToolbar.initialOffButtonIds = [];
  //   });
  public readonly hideCanvasTopLeftCornerToolbar: AppInternalAction["hideCanvasTopLeftCornerToolbar"] = (...args: Parameters<AppInternalAction["hideCanvasTopLeftCornerToolbar"]>) => this.canvas.actions.hideCanvasTopLeftCornerToolbar(...args);


  public readonly setLeftDockWidth: AppInternalAction["setLeftDockWidth"] = action((width) => {
    this.internalState.workbench.leftDockWidth = clampLeftDockWidth(width);
  });

  public readonly setScreenProfile: AppInternalAction["setScreenProfile"] = action((screenProfile) => {
    if (areScreenProfilesEqual(this.internalState.screenProfile, screenProfile)) {
      return;
    }

    this.internalState.screenProfile = screenProfile;
  });

  public readonly setLocale: AppInternalAction["setLocale"] = action((locale) => {
    if (this.internalState.settings.locale === locale) {
      return;
    }

    this.internalState.settings.locale = locale;
  });

  public readonly getKeyboardShortcutFor: AppInternalAction["getKeyboardShortcutFor"] = (key) => {
    return this.shortcutManager.getKeyboardShortcutFor(key);
  };

  public readonly isShortcutFor: AppInternalAction["isShortcutFor"] = (
    key,
    code,
    eventKey,
    modifiers,
  ) => {
    const baseId = this.workspace.editor?.document.getSnapshot().baseId ?? null;
    return supportsShortcut(baseId, key) && this.shortcutManager.isShortcutFor(key, code, eventKey, modifiers);
  };

  public readonly matchesAnyShortcut: AppInternalAction["matchesAnyShortcut"] = (
    code,
    eventKey,
    modifiers,
  ) => {
    return Object.values(SHORTCUT_KEY).some((key) => this.isShortcutFor(key, code, eventKey, modifiers));
  };

  public readonly setShortcutFor: AppInternalAction["setShortcutFor"] = (key, value) => {
    this.shortcutManager.setShortcutFor(key, value);
  };

  public readonly resetAllShortcutsToDefaults: AppInternalAction["resetAllShortcutsToDefaults"] = () => {
    this.shortcutManager.resetAllShortcutsToDefaults();
  };

  private setLeftDockOpen(nextOpen: boolean): void {
    if (this.internalState.workbench.leftDockOpen === nextOpen) {
      return;
    }

    this.applyPredictedViewportRectForDockToggle({
      dock: "left",
      willOpen: nextOpen,
    });
    this.internalState.workbench.leftDockOpen = nextOpen;
  }

  private applyPredictedViewportRectForDockToggle(options: {
    dock: "left" | "right";
    willOpen: boolean;
  }): void {
    const editor = this.workspace.editor;
    if (editor === null) {
      return;
    }

    const currentRect = this.canvas.view.state.clientRect;
    const predictedRect = resolvePredictedViewportRectForDockToggle({
      currentRect,
      leftDockWidth: resolveLeftDockWidthForScreenProfile(
        this.internalState.workbench.leftDockWidth,
        this.internalState.screenProfile,
      ),
      rightDockWidth: DEFAULT_RIGHT_DOCK_WIDTH,
      dock: options.dock,
      willOpen: options.willOpen,
    });

    if (
      predictedRect.left === currentRect.left
      && predictedRect.top === currentRect.top
      && predictedRect.width === currentRect.width
      && predictedRect.height === currentRect.height
    ) {
      return;
    }

    this.canvas.view.actions.setViewportClientRect(predictedRect);
  }

  private ensureDialogState(dialogKey: DialogKey) {
    this.internalState.workbench.dialogState[dialogKey] ??= createDefaultDialogStateForKey(dialogKey);

    return this.internalState.workbench.dialogState[dialogKey] as NonNullable<
      UiStateReadWrite["workbench"]["dialogState"][DialogKey]
    >;
  }
}

function normalizeDialogRequest(request: string): { dialogKey: DialogKey; tabId: string | null } | null {
  const [rawDialogKey = "", ...tabParts] = request.split(":");
  const dialogKey = normalizeDialogKey(rawDialogKey);

  if (dialogKey === null) {
    return null;
  }

  const rawTabId = tabParts.join(":").trim();

  return {
    dialogKey,
    tabId: rawTabId === "" ? null : rawTabId,
  };
}

function normalizeDialogKey(dialogKey: string): DialogKey | null {
  const trimmedDialogKey = dialogKey.trim();

  return DIALOG_KEYS.includes(trimmedDialogKey as DialogKey)
    ? trimmedDialogKey as DialogKey
    : null;
}

function normalizeDialogTab(dialogKey: DialogKey, tabId: string): string | null {
  if (dialogKey === "toolbox") {
    return normalizeToolboxDialogTab(tabId);
  }

  if (dialogKey === "help") {
    return normalizeHelpDialogTab(tabId);
  }

  return null;
}

function resolvePredictedViewportRectForDockToggle(options: {
  currentRect: ClientPixelRect;
  leftDockWidth: number;
  rightDockWidth: number;
  dock: "left" | "right";
  willOpen: boolean;
}): ClientPixelRect {
  const delta = options.dock === "left"
    ? options.leftDockWidth
    : options.rightDockWidth;

  if (options.dock === "left") {
    return {
      left: options.willOpen
        ? options.currentRect.left + delta
        : options.currentRect.left - delta,
      top: options.currentRect.top,
      width: options.willOpen
        ? Math.max(0, options.currentRect.width - delta)
        : options.currentRect.width + delta,
      height: options.currentRect.height,
    };
  }

  return {
    left: options.currentRect.left,
    top: options.currentRect.top,
    width: options.willOpen
      ? Math.max(0, options.currentRect.width - delta)
      : options.currentRect.width + delta,
    height: options.currentRect.height,
  };
}

function areScreenProfilesEqual(left: ScreenProfile, right: ScreenProfile): boolean {
  return (
    left.viewportWidth === right.viewportWidth
    && left.viewportHeight === right.viewportHeight
    && left.devicePixelRatio === right.devicePixelRatio
    && left.deviceClass === right.deviceClass
    && left.screenShape === right.screenShape
    && left.aspectRatio === right.aspectRatio
    && left.hasTouch === right.hasTouch
  );
}


// AI-REMOVED 2026-11-12:
// Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
// Trigger: REQ-048 D7 已确认的画布状态拆分。
// Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
// Replacement: canvas-action-impl.ts
// Risk: 所有调用入口必须传入所属画布。
// Human Review: Required
// Original code:
// function normalizeCanvasFloatingToolbarButtonIds(
//   buttonIds: readonly CanvasFloatingToolbarButtonId[],
// ): CanvasFloatingToolbarButtonId[] {
//   const knownButtonIds = new Set<CanvasFloatingToolbarButtonId>(CANVAS_FLOATING_TOOLBAR_BUTTON_IDS);
//   const deduped: CanvasFloatingToolbarButtonId[] = [];
//
//   for (const buttonId of buttonIds) {
//     if (!knownButtonIds.has(buttonId) || deduped.includes(buttonId)) {
//       continue;
//     }
//
//     deduped.push(buttonId);
//   }
//
//   return deduped;
// }



// AI-REMOVED 2026-11-12:
// Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
// Trigger: REQ-048 D7 已确认的画布状态拆分。
// Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
// Replacement: canvas-action-impl.ts
// Risk: 所有调用入口必须传入所属画布。
// Human Review: Required
// Original code:
// function normalizeCanvasRightDockToolbarItems(
//   items: readonly CanvasRightDockToolbarItemRequest[],
// ): CanvasRightDockToolbarItemRequest[] {
//   const knownOperationIds = new Set<CanvasOperationId>(
//     // AI-REMOVED 2026-11-12:
//     // Reason: 场景共享契约迁入 Domain Shared，避免 Editor/App 各有一份语义。
//     // Trigger: REQ-048 已确认 D2 契约。
//     // Evidence: 会话、只读源与交互画布均需要相同标识和只读快照。
//     // Replacement: Domain Shared CANVAS_OPERATION_IDS
//     // Risk: 所有引用需同步迁移。
//     // Human Review: Required
//     // Original code:
//     // CANVAS_RIGHT_DOCK_TOOLBAR_OPERATION_IDS,
//     CANVAS_OPERATION_IDS,
//   );
//   const knownPresentations = new Set<CanvasRightDockToolbarPresentation>([
//     "button",
//     "shortcut",
//     "both",
//   ]);
//   const seenOperationIds = new Set<CanvasOperationId>();
//   const deduped: CanvasRightDockToolbarItemRequest[] = [];
//
//   for (const item of items) {
//     if (
//       !knownOperationIds.has(item.operationId)
//       || !knownPresentations.has(item.presentation)
//       || seenOperationIds.has(item.operationId)
//     ) {
//       continue;
//     }
//
//     seenOperationIds.add(item.operationId);
//     deduped.push({
//       operationId: item.operationId,
//       presentation: item.presentation,
//     });
//   }
//
//   return deduped;
// }


// AI-REMOVED 2026-08-22:
// Reason: 右侧工具列不再归一化按钮 ID，而是归一化功能展示请求。
// Trigger: 用户要求呼起方仅指定功能和本次展示形态。
// Evidence: normalizeCanvasRightDockToolbarItems 同时校验 operationId、presentation 并按功能去重。
// Replacement: normalizeCanvasRightDockToolbarItems。
// Risk: Low
// Human Review: Required
//
// Original code:
// function normalizeCanvasRightDockToolbarButtonIds(
//   buttonIds: readonly CanvasRightDockToolbarButtonId[],
// ): CanvasRightDockToolbarButtonId[] {
//   const knownButtonIds = new Set<CanvasRightDockToolbarButtonId>(CANVAS_RIGHT_DOCK_TOOLBAR_BUTTON_IDS);
//   const deduped: CanvasRightDockToolbarButtonId[] = [];
//
//   for (const buttonId of buttonIds) {
//     if (!knownButtonIds.has(buttonId) || deduped.includes(buttonId)) {
//       continue;
//     }
//
//     deduped.push(buttonId);
//   }
//
//   return deduped;
// }


// AI-REMOVED 2026-11-12:
// Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
// Trigger: REQ-048 D7 已确认的画布状态拆分。
// Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
// Replacement: canvas-action-impl.ts
// Risk: 所有调用入口必须传入所属画布。
// Human Review: Required
// Original code:
// function normalizeCanvasTopLeftCornerToolbarButtons(
//   buttonIds: readonly CanvasTopLeftCornerToolbarShowButtonId[],
// ): {
//   buttonIds: CanvasTopLeftCornerToolbarButtonId[];
//   initialOffButtonIds: CanvasTopLeftCornerToolbarButtonId[];
// } {
//   const knownButtonIds = new Set<CanvasTopLeftCornerToolbarButtonId>(
//     CANVAS_TOP_LEFT_CORNER_TOOLBAR_BUTTON_IDS,
//   );
//   const deduped: CanvasTopLeftCornerToolbarButtonId[] = [];
//   const initialOffButtonIds: CanvasTopLeftCornerToolbarButtonId[] = [];
//
//   for (const requestedButtonId of buttonIds) {
//     const isInitialOffButton = requestedButtonId.endsWith("-off");
//     const buttonId = (isInitialOffButton
//       ? requestedButtonId.slice(0, -4)
//       : requestedButtonId) as CanvasTopLeftCornerToolbarButtonId;
//
//     if (!knownButtonIds.has(buttonId) || deduped.includes(buttonId)) {
//       continue;
//     }
//
//     deduped.push(buttonId);
//
//     if (isInitialOffButton) {
//       initialOffButtonIds.push(buttonId);
//     }
//   }
//
//   return {
//     buttonIds: deduped,
//     initialOffButtonIds,
//   };
// }


function normalizeHelpDialogTab(tabId: string): string | null {
  const knownTabs = new Set<string>(HELP_DIALOG_TAB_IDS);

  return knownTabs.has(tabId) ? tabId : null;
}

function normalizeToolboxDialogTab(tabId: string): string | null {
  const knownTabs = new Set<string>(TOOLBOX_DIALOG_TAB_IDS);

  return knownTabs.has(tabId) ? tabId : null;
}


// AI-REMOVED 2026-11-12:
// Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
// Trigger: REQ-048 D7 已确认的画布状态拆分。
// Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
// Replacement: canvas-action-impl.ts
// Risk: 所有调用入口必须传入所属画布。
// Human Review: Required
// Original code:
// function normalizeClientPixelPoint(
//   clientPixelPoint: ClientPixelPoint,
// ): ClientPixelPoint | null {
//   if (!Number.isFinite(clientPixelPoint.x) || !Number.isFinite(clientPixelPoint.y)) {
//     return null;
//   }
//
//   return {
//     x: clientPixelPoint.x,
//     y: clientPixelPoint.y,
//   };
// }



// AI-REMOVED 2026-11-12:
// Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
// Trigger: REQ-048 D7 已确认的画布状态拆分。
// Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
// Replacement: canvas-action-impl.ts
// Risk: 所有调用入口必须传入所属画布。
// Human Review: Required
// Original code:
// function normalizeCanvasFloatingToolbarSize(
//   size: CanvasFloatingToolbarSize | null,
// ): CanvasFloatingToolbarSize | null {
//   if (
//     size === null
//     || !Number.isFinite(size.width)
//     || !Number.isFinite(size.height)
//     || size.width <= 0
//     || size.height <= 0
//   ) {
//     return null;
//   }
//
//   return {
//     width: size.width,
//     height: size.height,
//   };
// }


// AI-REMOVED 2026-06-15:
// Reason: 重构为像素偏移锚点，不再需要基于格子和 deviceClass 的间距计算。
// Trigger: 用户需求 — toolbar 改为距离设备包围盒 0 格 + 半按钮高 + 6px，统一桌面/移动。
// Evidence: alignCanvasFloatingToolbar 内已直接计算 aboveAnchor，不再调用此函数。
// Replacement: alignCanvasFloatingToolbar 方法内直接计算。
// Risk: Low
// Human Review: Not required
//
// Original code:
// function resolveCanvasFloatingToolbarAnchor(options: {
//   collectionWidth: number;
//   deviceClass: ScreenProfile["deviceClass"];
//   topLeftAboveCellRect: ClientPixelRect;
//   toolbarHeight: number;
// }): ClientPixelPoint {
//   const cellHeight = options.topLeftAboveCellRect.height;
//   const verticalOverflow = Math.max(0, options.toolbarHeight - cellHeight);
//   const desktopOffset = options.deviceClass === "desktop" ? cellHeight : 0;
//
//   return {
//     x:
//       options.topLeftAboveCellRect.left
//       + options.topLeftAboveCellRect.width * options.collectionWidth / 2,
//     y:
//       options.topLeftAboveCellRect.top
//       - cellHeight / 2
//       - verticalOverflow / 2
//       + desktopOffset,
//   };
// }
