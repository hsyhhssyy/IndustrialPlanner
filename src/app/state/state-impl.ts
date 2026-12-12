import type { CanvasOperationId } from "@/domain/shared/canvas-operation";
import type { UiKey } from "@/shared/i18n";
import { makeAutoObservable } from "mobx";

import type { ScreenProfile } from "@/domain/app/types/screen-profile";
import type { AppTheme, AppThemeId } from "@/domain/app/types/theme";
import {
  EntityCollectionType,
} from "@/domain/editor/types/editor-types";
import type {
  MarqueeCollectionType,
} from "@/domain/editor/types/editor-types";
import type {
  ActiveTool,
  AppSettings,
  DarkPipeLinkToolState,
  RightDockTabId,
  ToolInfo,
  UiState,
  WorkbenchState,
} from "@/domain/app/types/app-types";
import type {
  ModuleBalancingCanvas,
  ModuleBalancingCustomModule,
  ModuleBalancingFolder,
  ModuleBalancingIOPort,
  ModuleBalancingStage,
  ModuleBalancingStageModuleEntry,
  ModuleBalancingState,
  ToolboxState,
  ToolboxWikiDesktopCategory,
  ToolboxWikiEntityGroupCategory,
  ToolboxWikiMobileCategory,
  ToolboxWikiMobileFilterOption,
  ToolboxWikiNavigationEntry,
  ToolboxWikiOpenedPage,
  ToolboxWikiState,
} from "@/app/toolbox-types";
import type { ClientPixelPoint } from "@/domain/shared/client-pixel";
import type { SceneAttachmentReference } from "@/domain/document/scene-view-input";
import type { GridPoint } from "@/domain/shared/grid";
import type { LogisticsKind, LogisticsRouteOrder } from "@/domain/shared/logistics";
import type { UiGroup } from "@/domain/registry/types/entity-definition";
import type { AppLocale } from "@/domain/app";
import type { BlueprintLibraryRecord } from "@/shared/blueprints/blueprint-library";
import {
  isMobileOrTabletScreenProfile,
  resolveScreenProfileFromWindow,
} from "@/shared/browser/screen-profile";
import { DEFAULT_APP_THEME_ID, resolveAppTheme } from "../theme";

export const MIN_LEFT_DOCK_WIDTH = 375;
export const MAX_LEFT_DOCK_WIDTH = 600;
export const DEFAULT_LEFT_DOCK_WIDTH = 375;
export const DEFAULT_RIGHT_DOCK_WIDTH = 380;
export const MOBILE_LEFT_DOCK_WIDTH = 180;

export function clampLeftDockWidth(width: number): number {
  return Math.min(MAX_LEFT_DOCK_WIDTH, Math.max(MIN_LEFT_DOCK_WIDTH, Math.round(width)));
}

// 2026-05-09: 当前版本要求 mobile 和 tablet 始终共用窄左栏；只有 PC 使用宽左栏与双列布局。
export function resolveLeftDockWidthForScreenProfile(
  width: number,
  screenProfile: Pick<ScreenProfile, "deviceClass">,
): number {
  if (isMobileOrTabletScreenProfile(screenProfile)) {
    return MOBILE_LEFT_DOCK_WIDTH;
  }

  return clampLeftDockWidth(width);
}

export interface AppSettingsReadWrite extends Omit<AppSettings, "regionalMultiBaseEnabled" | "warehouseCapacityEnabledByRegion"> {
  locale: AppLocale;
  themeId: AppThemeId;
  // 2026-05-26: 该字段当前无特殊作用，始终为 true；未来会修改其语义或移除。
  // AI-REMOVED 2026-09-10:
  // Reason: 操作模式总开关已废弃，不再保留关闭分支
  // Trigger: 用户要求彻底移除 hypergryphOperationMode。
  // Evidence: 总开关入口已隐藏；手势路由器无 when 时默认启用。
  // Replacement: None（状态不再包含总开关）
  // Risk: 历史 false 设置统一使用当前操作行为。
  // Human Review: Required
  //
  // Original code:
  // hypergryphOperationMode: boolean;
  hypergryphImmediateMove: boolean;
  hypergryphCopyWhileMoving: boolean;
  hypergryphImmediateMarquee: boolean;
  blueprintPlacementDefaultContinuous: boolean;
  hypergryphAllowEmptyLogisticsEndpoints: boolean;
  hypergryphAutoCreateSplittersAndConvergers: boolean;
  quickPlaceEnabled: boolean;
  invertWheelZoom: boolean;
  hypergryphSelectionRightDockSync: boolean;
  hypergryphInspectorOpenOnSecondClick: boolean;
  gameUseBlueprintStyleDeviceImages: boolean;
  gamePlayDeviceAnimations: boolean;
  gamePlayDeviceAudio: boolean;
  gameShowDeviceNames: boolean;
  gameShowDeviceIcons: boolean;
  gameShowDeviceStatusIcons: boolean;
  gameUseInspectorPanel: boolean;
  gameShowHotkeys: boolean;
  collapseDeviceModes: boolean;
  gamePipeWallReflection: boolean;
  gameShowPipeExactFluidPosition: boolean;
  gameAlwaysShowGridLines: boolean;
  gameShowDiagonalGuide: boolean;
  gameAlwaysShowPowerRange: boolean;
  selectedActivityIds: string[];
  toolboxShowAllActivityContent: boolean;
  showGrassBackground: boolean;
  showRegionAnnotations: boolean;
  debugDisableCargoEntryAnimation: boolean;
  debugShowFps: boolean;
  debugShowGestureDiagnosticsWindow: boolean;
  debugSimulationWorkerDetailedReport: boolean;
  debugForceFlattenBlueprintVersion: boolean;
  debugMode: boolean;
  virtualMousePointer: boolean;
}

export interface WorkbenchStateReadWrite extends WorkbenchState {
  leftDockOpen: boolean;
  leftDockSuppressed: boolean;
  rightDockOpen: boolean;
  leftDockWidth: number;
  topBarCollapsed: boolean;
  rightDockActiveTab: RightDockTabId;
  selectedPlacementVariantByCraftGroup: Record<string, string>;
  quickPlaceFavoriteEntityIds: Array<string | null>;
  dialogState: DialogStateMapReadWrite;
  toolbox: ToolboxStateReadWrite;
  timelineDockPreference: TimelineDockPreference;
  timelineBottomDockCollapsed: boolean;
  timelineBottomDockHeight: number;
}

export interface ToolboxStateReadWrite extends ToolboxState {
  // AI-REMOVED 2026-10-29: 一次性新建意图不能进入工作台持久化；Trigger: 14 项存储断言揭示协议污染。
  // Reason: 瞬时操作意图应归运行态。
  // Evidence: WorkbenchStateReadWrite 由 hookLocalstorage 完整序列化。
  // Replacement: RuntimeStateReadWrite；Risk: Low；Human Review: Required
  // Original code: productionPlanningNewSessionRequested: boolean;
  dockPreference: ToolboxDockPreference;
  bottomDockCollapsed: boolean;
  bottomDockHeight: number;
  wiki: ToolboxWikiStateReadWrite;
  moduleBalancing: ModuleBalancingStateReadWrite;
  moduleBalancingLibraryUi: ModuleBalancingLibraryUiStateReadWrite;
}

export interface ModuleBalancingLibraryUiStateReadWrite {
  expandedSections: {
    system: boolean;
    recommended: boolean;
    custom: boolean;
  };
  collapsedFolderIds: string[];
}

export interface ToolboxWikiStateReadWrite extends ToolboxWikiState {
  searchQuery: string;
  desktopCategory: ToolboxWikiDesktopCategory;
  mobileSelectedCategories: ToolboxWikiMobileFilterOption[];
  navigationStack: ToolboxWikiNavigationEntry[];
  openedPage: ToolboxWikiOpenedPage;
}

export interface ModuleBalancingStateReadWrite extends ModuleBalancingState {
  canvases: ModuleBalancingCanvasReadWrite[];
  canvasFolders: ModuleBalancingFolderReadWrite[];
  customModules: ModuleBalancingCustomModuleReadWrite[];
  folders: ModuleBalancingFolderReadWrite[];
  activeCanvasId: string | null;
}

export interface ModuleBalancingFolderReadWrite extends ModuleBalancingFolder {
  id: string;
  name: string;
}

export interface ModuleBalancingCanvasReadWrite extends ModuleBalancingCanvas {
  id: string;
  name: string;
  folderId: string | null;
  globalInputs: ModuleBalancingIOPortReadWrite[];
  stages: ModuleBalancingStageReadWrite[];
  warehouseCapacity: number | null;
}

export interface ModuleBalancingStageReadWrite extends ModuleBalancingStage {
  id: string;
  name: string;
  entries: ModuleBalancingStageModuleEntryReadWrite[];
}

export interface ModuleBalancingCustomModuleReadWrite extends ModuleBalancingCustomModule {
  id: string;
  name: string;
  color: string;
  iconItemIds: string[];
  notes: string;
  folderId: string | null;
  inputs: ModuleBalancingIOPortReadWrite[];
  outputs: ModuleBalancingIOPortReadWrite[];
  sourceType: "custom";
}

export interface ModuleBalancingIOPortReadWrite extends ModuleBalancingIOPort {
  itemId: string;
  perMinute: number;
  infinite?: boolean;
}

export interface ModuleBalancingStageModuleEntryReadWrite extends ModuleBalancingStageModuleEntry {
  moduleId: string;
  quantity: number;
}

export const CANVAS_FLOATING_TOOLBAR_BUTTON_IDS = [
  "canvas-floating-toolbar-button-ok",
  "canvas-floating-toolbar-button-cancel",
  "canvas-floating-toolbar-button-rotate",
  "canvas-floating-toolbar-button-switch-mode",
  "canvas-floating-toolbar-button-move",
  "canvas-floating-toolbar-button-copy",
  "canvas-floating-toolbar-button-save-blueprint",
  "canvas-floating-toolbar-button-delete",
  "canvas-floating-toolbar-button-delete-many",
  "canvas-floating-toolbar-button-delete-upstream-segment",
  "canvas-floating-toolbar-button-delete-downstream-segment",
] as const;

export type CanvasFloatingToolbarButtonId = typeof CANVAS_FLOATING_TOOLBAR_BUTTON_IDS[number];

export const CANVAS_RIGHT_DOCK_TOOLBAR_BUTTON_IDS = [
  "canvas-right-dock-toolbar-button-exit",
  "canvas-right-dock-toolbar-button-move",
  "canvas-right-dock-toolbar-button-save-blueprint",
  "canvas-right-dock-toolbar-button-copy",
  "canvas-right-dock-toolbar-button-delete",
] as const;

export type CanvasRightDockToolbarButtonId = typeof CANVAS_RIGHT_DOCK_TOOLBAR_BUTTON_IDS[number];

// AI-REMOVED 2026-11-12:
// Reason: 场景共享契约迁入 Domain Shared，避免 Editor/App 各有一份语义。
// Trigger: REQ-048 已确认 D2 契约。
// Evidence: 会话、只读源与交互画布均需要相同标识和只读快照。
// Replacement: domain/shared/canvas-operation.ts
// Risk: 所有引用需同步迁移。
// Human Review: Required
// Original code:
// export const CANVAS_RIGHT_DOCK_TOOLBAR_OPERATION_IDS = [
//   "exit",
//   "move",
//   "save-blueprint",
//   "copy",
//   "delete",
//   "pan-viewport",
//   "zoom-viewport",
//   "switch-device-variant",
//   "rotate-placement",
//   "confirm-placement",
//   "continuous-placement",
//   "delete-device",
//   "cancel-placement",
//   "confirm-logistics-start",
//   "confirm-logistics-end",
//   "change-belt-route-priority",
//   "change-pipe-route-priority",
//   "toggle-marquee-selection",
//   "marquee-select",
//   "marquee-deselect",
//   "exit-marquee",
// ] as const;
//
// export type CanvasRightDockToolbarOperationId =
//   typeof CANVAS_RIGHT_DOCK_TOOLBAR_OPERATION_IDS[number];

export type CanvasRightDockToolbarPresentation = "button" | "shortcut" | "both";

export interface CanvasRightDockToolbarItemRequest {
  readonly operationId: CanvasOperationId;
  readonly presentation: CanvasRightDockToolbarPresentation;
}

export const CANVAS_TOP_LEFT_CORNER_TOOLBAR_BUTTON_IDS = [
  "canvas-top-left-corner-toolbar-button-toggle-pipe",
  "canvas-top-left-corner-toolbar-button-toggle-belt",
  "canvas-top-left-corner-toolbar-button-toggle-reverse-marquee",
  "canvas-top-left-corner-toolbar-button-toggle-continuous-placement",
] as const;

export type CanvasTopLeftCornerToolbarButtonId =
  typeof CANVAS_TOP_LEFT_CORNER_TOOLBAR_BUTTON_IDS[number];

export type CanvasTopLeftCornerToolbarShowButtonId =
  | CanvasTopLeftCornerToolbarButtonId
  | `${CanvasTopLeftCornerToolbarButtonId}-off`;

export const TOOLBOX_DIALOG_TAB_IDS = [
  "item-encyclopedia",
  "production-planning",
  "module-balancing",
] as const;

export type ToolboxDialogTabId = typeof TOOLBOX_DIALOG_TAB_IDS[number];
export const DEFAULT_TOOLBOX_DIALOG_TAB_ID: ToolboxDialogTabId = TOOLBOX_DIALOG_TAB_IDS[0];
export const TOOLBOX_DOCK_PREFERENCES = ["floating", "bottom"] as const;
export type ToolboxDockPreference = typeof TOOLBOX_DOCK_PREFERENCES[number];
export const DEFAULT_TOOLBOX_DOCK_PREFERENCE: ToolboxDockPreference = "floating";
export const MIN_TOOLBOX_BOTTOM_DOCK_HEIGHT = 220;
export const DEFAULT_TOOLBOX_BOTTOM_DOCK_HEIGHT = 320;
export const MAX_TOOLBOX_BOTTOM_DOCK_HEIGHT = 720;
export const COLLAPSED_TOOLBOX_BOTTOM_DOCK_HEIGHT = 44;
export const TIMELINE_DOCK_PREFERENCES = ["floating", "bottom"] as const;
export type TimelineDockPreference = typeof TIMELINE_DOCK_PREFERENCES[number];
export const DEFAULT_TIMELINE_DOCK_PREFERENCE: TimelineDockPreference = "floating";
export const MIN_TIMELINE_BOTTOM_DOCK_HEIGHT = 112;
export const DEFAULT_TIMELINE_BOTTOM_DOCK_HEIGHT = 160;
export const MAX_TIMELINE_BOTTOM_DOCK_HEIGHT = 360;
export const COLLAPSED_TIMELINE_BOTTOM_DOCK_HEIGHT = 44;

export function isToolboxDockPreference(value: unknown): value is ToolboxDockPreference {
  return typeof value === "string"
    && TOOLBOX_DOCK_PREFERENCES.includes(value as ToolboxDockPreference);
}

export function clampToolboxBottomDockHeight(height: number): number {
  return Math.min(
    MAX_TOOLBOX_BOTTOM_DOCK_HEIGHT,
    Math.max(MIN_TOOLBOX_BOTTOM_DOCK_HEIGHT, Math.round(height)),
  );
}

export function isTimelineDockPreference(value: unknown): value is TimelineDockPreference {
  return typeof value === "string"
    && TIMELINE_DOCK_PREFERENCES.includes(value as TimelineDockPreference);
}

export function clampTimelineBottomDockHeight(height: number): number {
  return Math.min(
    MAX_TIMELINE_BOTTOM_DOCK_HEIGHT,
    Math.max(MIN_TIMELINE_BOTTOM_DOCK_HEIGHT, Math.round(height)),
  );
}

export const TOOLBOX_WIKI_ENTITY_GROUP_CATEGORY_IDS = [
  "basicProduction",
  "advancedManufacturing",
  "agriculture",
  "beltLogistics",
  "pipeLogistics",
  "resourcePower",
  "warehouse",
  "custom",
] as const satisfies readonly ToolboxWikiEntityGroupCategory[];

export const TOOLBOX_WIKI_MOBILE_CATEGORY_IDS = [
  "item",
  "entity",
  ...TOOLBOX_WIKI_ENTITY_GROUP_CATEGORY_IDS,
] as const satisfies readonly ToolboxWikiMobileCategory[];

export const TOOLBOX_WIKI_MOBILE_FILTER_OPTION_IDS = [
  "excludeBottledLiquid",
  ...TOOLBOX_WIKI_MOBILE_CATEGORY_IDS,
] as const satisfies readonly ToolboxWikiMobileFilterOption[];

export const TOOLBOX_WIKI_DESKTOP_CATEGORY_IDS = [
  "all",
  ...TOOLBOX_WIKI_MOBILE_CATEGORY_IDS,
] as const satisfies readonly ToolboxWikiDesktopCategory[];

export function isToolboxWikiDesktopCategory(value: unknown): value is ToolboxWikiDesktopCategory {
  return typeof value === "string"
    && TOOLBOX_WIKI_DESKTOP_CATEGORY_IDS.includes(value as ToolboxWikiDesktopCategory);
}

export function isToolboxWikiMobileCategory(value: unknown): value is ToolboxWikiMobileCategory {
  return typeof value === "string"
    && TOOLBOX_WIKI_MOBILE_CATEGORY_IDS.includes(value as ToolboxWikiMobileCategory);
}

export function isToolboxWikiMobileFilterOption(value: unknown): value is ToolboxWikiMobileFilterOption {
  return typeof value === "string"
    && TOOLBOX_WIKI_MOBILE_FILTER_OPTION_IDS.includes(value as ToolboxWikiMobileFilterOption);
}

export function createDefaultToolboxWikiOpenedPage(): ToolboxWikiOpenedPage {
  return { kind: "browser" };
}

export const DEFAULT_MODULE_BALANCING_CANVAS_ID = "module-balancing-canvas-main";
export const DEFAULT_MODULE_BALANCING_STAGE_ID = "module-balancing-stage-1";

export function createDefaultModuleBalancingStage(): ModuleBalancingStageReadWrite {
  return {
    id: DEFAULT_MODULE_BALANCING_STAGE_ID,
    name: "Stage 1",
    entries: [],
  };
}

export function createDefaultModuleBalancingCanvas(): ModuleBalancingCanvasReadWrite {
  return {
    id: DEFAULT_MODULE_BALANCING_CANVAS_ID,
    name: "主基地配平",
    folderId: null,
    globalInputs: [],
    stages: [createDefaultModuleBalancingStage()],
    warehouseCapacity: null,
  };
}

export function createDefaultModuleBalancingState(): ModuleBalancingStateReadWrite {
  return {
    canvases: [createDefaultModuleBalancingCanvas()],
    canvasFolders: [],
    customModules: [],
    folders: [],
    activeCanvasId: DEFAULT_MODULE_BALANCING_CANVAS_ID,
  };
}

export function createDefaultModuleBalancingLibraryUiState(): ModuleBalancingLibraryUiStateReadWrite {
  return {
    expandedSections: {
      system: true,
      recommended: true,
      custom: true,
    },
    collapsedFolderIds: [],
  };
}

export const HELP_DIALOG_TAB_IDS = [
  "getting-started",
  "shortcuts",
  "feature-guide",
  "version",
] as const;

export type HelpDialogTabId = typeof HELP_DIALOG_TAB_IDS[number];
export const DEFAULT_HELP_DIALOG_TAB_ID: HelpDialogTabId = HELP_DIALOG_TAB_IDS[0];

export const RIGHT_DOCK_TAB_IDS = [
  "selection",
] as const satisfies readonly RightDockTabId[];

export const DEFAULT_RIGHT_DOCK_TAB_ID: RightDockTabId = RIGHT_DOCK_TAB_IDS[0];

export function isRightDockTabId(value: unknown): value is RightDockTabId {
  return typeof value === "string" && RIGHT_DOCK_TAB_IDS.includes(value as RightDockTabId);
}

export const DIALOG_KEYS = ["toolbox", "timeline", "help", "settings", "debug-log", "inspector", "save-blueprint", "base-select", "warehouse-stats", "feedback"] as const;
export type DialogKey = typeof DIALOG_KEYS[number];

export interface DialogStateReadWrite {
  visible: boolean;
  maximized: boolean;
  offsetX: number;
  offsetY: number;
  width: number | null;
  height: number | null;
  activeTab: string | null;
}

export interface DialogStateMapReadWrite extends Record<string, DialogStateReadWrite | undefined> {
  toolbox: DialogStateReadWrite;
  timeline: DialogStateReadWrite;
  help: DialogStateReadWrite;
  settings: DialogStateReadWrite;
  "debug-log": DialogStateReadWrite | undefined;
  inspector: DialogStateReadWrite;
  "save-blueprint": DialogStateReadWrite;
  "base-select": DialogStateReadWrite;
  "warehouse-stats": DialogStateReadWrite;
  feedback: DialogStateReadWrite;
}

export function resolveDefaultDialogTabId(dialogKey: string): string | null {
  if (dialogKey === "toolbox") {
    return DEFAULT_TOOLBOX_DIALOG_TAB_ID;
  }

  if (dialogKey === "help") {
    return DEFAULT_HELP_DIALOG_TAB_ID;
  }

  return null;
}

export function createDefaultDialogStateForKey(dialogKey: string): DialogStateReadWrite {
  return new DialogStateReadWriteImpl(resolveDefaultDialogTabId(dialogKey));
}

export interface CanvasFloatingToolbarSize {
  readonly width: number;
  readonly height: number;
}

export interface CanvasFloatingToolbarStateReadWrite {
  visible: boolean;
  buttonIds: CanvasFloatingToolbarButtonId[];
  anchor: ClientPixelPoint | null;
  attachedCollection: EntityCollectionType | null;
  measuredSize: CanvasFloatingToolbarSize | null;
}

export interface CanvasRightDockToolbarStateReadWrite {
  visible: boolean;
  items: CanvasRightDockToolbarItemRequest[];
  // AI-REMOVED 2026-08-22:
  // Reason: 右侧工具列不再以全局模式互斥展示按钮或快捷键，改为逐项声明 presentation。
  // Trigger: 用户要求按钮与快捷键能够混排，并允许同一功能按上下文仅展示其中一种能力。
  // Evidence: CanvasRightDockToolbarItemRequest 为每个 operationId 保存独立 presentation。
  // Replacement: items: CanvasRightDockToolbarItemRequest[]。
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // buttonIds: CanvasRightDockToolbarButtonId[];
  // mode: "icon" | "shortcut";
}

export interface CanvasTopLeftCornerToolbarStateReadWrite {
  visible: boolean;
  buttonIds: CanvasTopLeftCornerToolbarButtonId[];
  initialOffButtonIds: CanvasTopLeftCornerToolbarButtonId[];
}


// AI-REMOVED 2026-11-12:
// Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
// Trigger: REQ-048 D7 已确认的画布状态拆分。
// Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
// Replacement: CanvasRuntimeStateReadWrite
// Risk: 所有调用入口必须传入所属画布。
// Human Review: Required
// Original code:
// export interface RuntimeStateReadWrite {
//   productionPlanningNewSessionRequested: boolean;
//   canvasToastKey: UiKey | null;
//   canvasAlertKey: UiKey | null;
//   activePanel: ActivePanel;
//   quickPlace: QuickPlaceRuntimeStateReadWrite;
//   moveAnchor: GridPoint | null;
//   moveEnterFrom: ActiveTool | null;
//   movePointerMode: "mouse" | "touch" | null;
//   placementAnchor: GridPoint | null;
//   blueprintPlacementRecord: BlueprintLibraryRecord | null;
//   blueprintPlacementPointerMode: "mouse" | "touch" | null;
//   blueprintPlacementRotationSteps: number;
//   blueprintPlacementContinuous: boolean;
//   blueprintPlacementFromCopy: boolean;
//   singlePlacementDeviceId: string | null;
//   singlePlacementPointerMode: "mouse" | "touch" | null;
//   singlePlacementContinuous: boolean;
//   selectingPlacementGroup: PlacementGroup | null;
//   logisticsPlacement: LogisticsPlacementRuntimeStateReadWrite;
//   marqueeAnchor: GridPoint | null;
//   canvasFloatingToolbar: CanvasFloatingToolbarStateReadWrite;
//   canvasRightDockToolbar: CanvasRightDockToolbarStateReadWrite;
//   canvasTopLeftCornerToolbar: CanvasTopLeftCornerToolbarStateReadWrite;
// }
export interface CanvasRuntimeStateReadWrite {

  canvasToastKey: UiKey | null;
  canvasAlertKey: UiKey | null;

  quickPlace: QuickPlaceRuntimeStateReadWrite;
  moveAnchor: GridPoint | null;
  moveEnterFrom: ActiveTool | null;
  movePointerMode: "mouse" | "touch" | null;
  placementAnchor: GridPoint | null;
  blueprintPlacementRecord: BlueprintLibraryRecord | null;
  blueprintPlacementPointerMode: "mouse" | "touch" | null;
  blueprintPlacementRotationSteps: number;
  blueprintPlacementContinuous: boolean;
  blueprintPlacementFromCopy: boolean;
  singlePlacementDeviceId: string | null;
  singlePlacementPointerMode: "mouse" | "touch" | null;
  singlePlacementContinuous: boolean;
  selectingPlacementGroup: PlacementGroup | null;
  logisticsPlacement: LogisticsPlacementRuntimeStateReadWrite;
  // AI-REMOVED 2026-12-09:
  // Reason: 框选锚点与起手时确定的动作共同构成一次拖拽。
  // Trigger: ST3-RQ-024 要求工具栏模式在单次反向拖拽后继续生效。
  // Evidence: 鼠标拖拽原先用同一个 marqueeType 覆盖工具栏模式。
  // Replacement: 下方 marqueeDrag。
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // marqueeAnchor: GridPoint | null;
  marqueeMode: MarqueeCollectionType;
  marqueeDrag: { readonly anchor: GridPoint; readonly type: MarqueeCollectionType } | null;
  canvasFloatingToolbar: CanvasFloatingToolbarStateReadWrite;
  canvasRightDockToolbar: CanvasRightDockToolbarStateReadWrite;
  canvasTopLeftCornerToolbar: CanvasTopLeftCornerToolbarStateReadWrite;
}

export interface RuntimeStateReadWrite {
productionPlanningNewSessionRequested: boolean;
activePanel: ActivePanel;
/** 附属实体查看焦点；会话态，不持久化。 */
attachmentFocus: SceneAttachmentReference | null;
}

export interface QuickPlaceRuntimeStateReadWrite {
  visible: boolean;
  anchor: ClientPixelPoint | null;
  searchQuery: string;
  openSource: "keyboard-shortcut" | "pointer" | null;
  activeResultId: string | null;
}

export interface LogisticsPlacementRuntimeStateReadWrite {
  kind: LogisticsKind | null;
  shortcutPlacementGroup: "beltLogistics" | "pipeLogistics" | null;
  pointerMode: "mouse" | "touch" | null;
  phase: "idle" | "waiting-touch-device-exit" | "drawing" | "snapped-target";
  isHoverPreview: boolean;
  routeOrder: LogisticsRouteOrder;
  sourceEntityId: string | null;
  targetEntityId: string | null;
  anchorGridPoint: GridPoint | null;
  headGridPoint: GridPoint | null;
  lastPreviewGridPoint: GridPoint | null;
  lastMousePosition: ClientPixelPoint | null;
  statusMessageKey: string | null;
}

export interface ToolInfoReadWrite extends ToolInfo {
  readonly marqueeType: MarqueeCollectionType;
  darkPipeLink: (DarkPipeLinkToolState & { readonly sourceBaseId: string }) | null;
}

const DEFAULT_APP_LOCALE: AppLocale = "zh-CN";

export type ActivePanel =
  | "placement"
  | "region"
  // AI-REMOVED 2026-05-10:
  // Reason: 左侧删除模式与删除面板已废弃，activePanel 不再接受 delete。
  // Trigger: 产品要求移除左侧“删除模式”和整个删除面板。
  // Evidence: 左侧工具栏与左侧 dock 的 delete 注册已同步移除，runtime.activePanel 也明确标记为不持久化。
  // Replacement: src/app/shell/layout/left-toolbar.tsx, src/app/shell/layout/left-dock.tsx
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // | "delete"
  | "blueprint"
  | "history"
  | "base"
  | "simulation"
  | null;
export type PlacementGroup = Exclude<UiGroup, "hidden">;

// AI-REMOVED 2026-09-20:
// Reason: 内部可持久化设置不包含公开计算属性 regionalMultiBaseEnabled，不能再把 settings 直接声明为 UiState.settings 的可写子类型。
// Trigger: ST2-RQ-035 将有效多基地选择作为 AppSettings 的无副本投影公开。
// Evidence: AppSettingsReadWrite 明确 Omit 该计算字段，AppHost 单独构造公共 settings read model。
// Replacement: 下方 Omit<UiState, "settings"> 后重新声明 settings。
// Risk: Low；其余 UiState 字段仍保持原继承约束。
// Human Review: Required
//
// Original code:
// export interface UiStateReadWrite extends UiState {
export interface UiStateReadWrite extends Omit<UiState, "settings"> {
  /// settings存储用户显式在设置页面配置的设置，这里面所有的内容都要持久化
  settings: AppSettingsReadWrite;
  /// workbenchState存储用户没有显式配置，但是仍然需要存储的状态，比如dock的开合状态等等。
  workbench: WorkbenchStateReadWrite;
  /// screenProfile 是当前 browser viewport / device profile 的公共 UI 运行态，不进入持久化。
  screenProfile: ScreenProfile;
  // AI-REMOVED 2026-11-12:
  // Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
  // Trigger: REQ-048 D7 已确认的画布状态拆分。
  // Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
  // Replacement: CanvasInteractionStateReadWriteImpl
  // Risk: 所有调用入口必须传入所属画布。
  // Human Review: Required
  // Original code:
  // /// activeTool 是当前激活的工具，属于公共 contract 状态。
  //   activeTool: ActiveTool;

  // AI-REMOVED 2026-11-12:
  // Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
  // Trigger: REQ-048 D7 已确认的画布状态拆分。
  // Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
  // Replacement: CanvasInteractionStateReadWriteImpl
  // Risk: 所有调用入口必须传入所属画布。
  // Human Review: Required
  // Original code:
  // /// toolInfo 是当前工具的运行参数，属于公共 contract 状态。
  //   toolInfo: ToolInfoReadWrite;

  /// runtimeState存储一些不需要持久化的状态，比如当前打开的panel是什么等等，每次页面刷新时，这些状态都会被重置回默认值。
  /// runtimeState 不进Contract，这是纯私有的状态。
  runtime: RuntimeStateReadWrite;
}

export function canUseWorkbenchBottomDock(
  screenProfile: Pick<ScreenProfile, "deviceClass">,
): boolean {
  return screenProfile.deviceClass === "desktop" || screenProfile.deviceClass === "tablet";
}

export function isToolboxBottomDockActive(
  state: Pick<UiStateReadWrite, "screenProfile" | "workbench">,
): boolean {
  return state.workbench.dialogState.toolbox.visible
    && state.workbench.toolbox.dockPreference === "bottom"
    && canUseWorkbenchBottomDock(state.screenProfile);
}

export function isTimelineBottomDockActive(
  state: Pick<UiStateReadWrite, "screenProfile" | "workbench">,
): boolean {
  return state.workbench.dialogState.timeline.visible
    && (
      state.screenProfile.deviceClass === "mobile"
      || (
        state.workbench.timelineDockPreference === "bottom"
        && canUseWorkbenchBottomDock(state.screenProfile)
      )
    );
}

class WorkbenchStateReadWriteImpl implements WorkbenchStateReadWrite {
  leftDockOpen = true;
  leftDockSuppressed = false;
  rightDockOpen = true;
  leftDockWidth = DEFAULT_LEFT_DOCK_WIDTH;
  topBarCollapsed = false;
  rightDockActiveTab = DEFAULT_RIGHT_DOCK_TAB_ID;
  selectedPlacementVariantByCraftGroup: Record<string, string> = {};
  quickPlaceFavoriteEntityIds: Array<string | null> = [];
  dialogState: DialogStateMapReadWrite = {
    toolbox: createDefaultDialogStateForKey("toolbox"),
    timeline: createDefaultDialogStateForKey("timeline"),
    help: createDefaultDialogStateForKey("help"),
    settings: createDefaultDialogStateForKey("settings"),
    "debug-log": undefined,
    inspector: createDefaultDialogStateForKey("inspector"),
    "save-blueprint": createDefaultDialogStateForKey("save-blueprint"),
    "base-select": createDefaultDialogStateForKey("base-select"),
    "warehouse-stats": createDefaultDialogStateForKey("warehouse-stats"),
    feedback: createDefaultDialogStateForKey("feedback"),
  };
  toolbox: ToolboxStateReadWrite = new ToolboxStateReadWriteImpl();
  timelineDockPreference: TimelineDockPreference = DEFAULT_TIMELINE_DOCK_PREFERENCE;
  timelineBottomDockCollapsed = false;
  timelineBottomDockHeight = DEFAULT_TIMELINE_BOTTOM_DOCK_HEIGHT;

  public constructor() {
    makeAutoObservable(this, {}, { autoBind: true });
  }
}

class ToolboxStateReadWriteImpl implements ToolboxStateReadWrite {
  // AI-REMOVED 2026-10-29: 新建意图改归运行态；Trigger: 工作台完整序列化；Evidence: run-vAcklj 的 14 项失败。
  // Reason: 不能扩展工作台存储协议保存一次性操作。
  // Replacement: RuntimeStateReadWriteImpl；Risk: Low；Human Review: Required
  // Original code: productionPlanningNewSessionRequested = false;
  dockPreference: ToolboxDockPreference = DEFAULT_TOOLBOX_DOCK_PREFERENCE;
  bottomDockCollapsed = false;
  bottomDockHeight = DEFAULT_TOOLBOX_BOTTOM_DOCK_HEIGHT;
  wiki: ToolboxWikiStateReadWrite = new ToolboxWikiStateReadWriteImpl();
  moduleBalancing: ModuleBalancingStateReadWrite = createDefaultModuleBalancingState();
  moduleBalancingLibraryUi: ModuleBalancingLibraryUiStateReadWrite = createDefaultModuleBalancingLibraryUiState();

  public constructor() {
    makeAutoObservable(this, {}, { autoBind: true });
  }
}

class ToolboxWikiStateReadWriteImpl implements ToolboxWikiStateReadWrite {
  searchQuery = "";
  desktopCategory: ToolboxWikiDesktopCategory = "all";
  mobileSelectedCategories: ToolboxWikiMobileFilterOption[] = ["excludeBottledLiquid"];
  navigationStack: ToolboxWikiNavigationEntry[] = [];
  openedPage: ToolboxWikiOpenedPage = createDefaultToolboxWikiOpenedPage();

  public constructor() {
    makeAutoObservable(this, {}, { autoBind: true });
  }
}

class DialogStateReadWriteImpl implements DialogStateReadWrite {
  visible = false;
  maximized = false;
  offsetX = 0;
  offsetY = 0;
  width: number | null = null;
  height: number | null = null;
  activeTab: string | null;

  public constructor(activeTab: string | null) {
    this.activeTab = activeTab;
    makeAutoObservable(this, {}, { autoBind: true });
  }
}

class CanvasFloatingToolbarStateReadWriteImpl implements CanvasFloatingToolbarStateReadWrite {
  visible = false;
  buttonIds: CanvasFloatingToolbarButtonId[] = [];
  anchor: ClientPixelPoint | null = null;
  attachedCollection: EntityCollectionType | null = null;
  measuredSize: CanvasFloatingToolbarSize | null = null;

  public constructor() {
    makeAutoObservable(this, {}, { autoBind: true });
  }
}

class CanvasRightDockToolbarStateReadWriteImpl implements CanvasRightDockToolbarStateReadWrite {
  visible = false;
  items: CanvasRightDockToolbarItemRequest[] = [];
  // AI-REMOVED 2026-08-22:
  // Reason: 运行时状态改为保存逐项展示请求，不再保存按钮数组和工具列级展示模式。
  // Trigger: 用户要求同一工具列同时容纳纯快捷键、按钮加快捷键和纯按钮。
  // Evidence: items 中每一项独立携带 operationId 与 presentation。
  // Replacement: items: CanvasRightDockToolbarItemRequest[]。
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // buttonIds: CanvasRightDockToolbarButtonId[] = [];
  // mode: "icon" | "shortcut" = "icon";

  public constructor() {
    makeAutoObservable(this, {}, { autoBind: true });
  }
}

class CanvasTopLeftCornerToolbarStateReadWriteImpl implements CanvasTopLeftCornerToolbarStateReadWrite {
  visible = false;
  buttonIds: CanvasTopLeftCornerToolbarButtonId[] = [];
  initialOffButtonIds: CanvasTopLeftCornerToolbarButtonId[] = [];

  public constructor() {
    makeAutoObservable(this, {}, { autoBind: true });
  }
}

class QuickPlaceRuntimeStateReadWriteImpl implements QuickPlaceRuntimeStateReadWrite {
  visible = false;
  anchor: ClientPixelPoint | null = null;
  searchQuery = "";
  openSource: "keyboard-shortcut" | "pointer" | null = null;
  activeResultId: string | null = null;

  public constructor() {
    makeAutoObservable(this, {}, { autoBind: true });
  }
}

class LogisticsPlacementRuntimeStateReadWriteImpl implements LogisticsPlacementRuntimeStateReadWrite {
  kind: LogisticsKind | null = null;
  shortcutPlacementGroup: "beltLogistics" | "pipeLogistics" | null = null;
  pointerMode: "mouse" | "touch" | null = null;
  phase: "idle" | "waiting-touch-device-exit" | "drawing" | "snapped-target" = "idle";
  isHoverPreview = false;
  routeOrder: LogisticsRouteOrder = "vertical-first";
  sourceEntityId: string | null = null;
  targetEntityId: string | null = null;
  anchorGridPoint: GridPoint | null = null;
  headGridPoint: GridPoint | null = null;
  lastPreviewGridPoint: GridPoint | null = null;
  lastMousePosition: ClientPixelPoint | null = null;
  statusMessageKey: string | null = null;

  public constructor() {
    makeAutoObservable(this, {}, { autoBind: true });
  }
}


// AI-REMOVED 2026-11-12:
// Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
// Trigger: REQ-048 D7 已确认的画布状态拆分。
// Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
// Replacement: CanvasRuntimeStateReadWriteImpl
// Risk: 所有调用入口必须传入所属画布。
// Human Review: Required
// Original code:
// class RuntimeStateReadWriteImpl implements RuntimeStateReadWrite {
//   productionPlanningNewSessionRequested = false;
//   canvasToastKey: UiKey | null = null;
//   canvasAlertKey: UiKey | null = null;
//   activePanel: ActivePanel = null;
//   quickPlace: QuickPlaceRuntimeStateReadWrite = new QuickPlaceRuntimeStateReadWriteImpl();
//   moveAnchor: GridPoint | null = null;
//   moveEnterFrom: ActiveTool | null = null;
//   movePointerMode: "mouse" | "touch" | null = null;
//   placementAnchor: GridPoint | null = null;
//   blueprintPlacementRecord: BlueprintLibraryRecord | null = null;
//   blueprintPlacementPointerMode: "mouse" | "touch" | null = null;
//   blueprintPlacementRotationSteps = 0;
//   blueprintPlacementContinuous = false;
//   blueprintPlacementFromCopy = false;
//   singlePlacementDeviceId: string | null = null;
//   singlePlacementPointerMode: "mouse" | "touch" | null = null;
//   singlePlacementContinuous = false;
//   selectingPlacementGroup: PlacementGroup | null = null;
//   logisticsPlacement: LogisticsPlacementRuntimeStateReadWrite = new LogisticsPlacementRuntimeStateReadWriteImpl();
//   marqueeAnchor: GridPoint | null = null;
//   canvasFloatingToolbar: CanvasFloatingToolbarStateReadWrite = new CanvasFloatingToolbarStateReadWriteImpl();
//   canvasRightDockToolbar: CanvasRightDockToolbarStateReadWrite = new CanvasRightDockToolbarStateReadWriteImpl();
//   canvasTopLeftCornerToolbar: CanvasTopLeftCornerToolbarStateReadWrite = new CanvasTopLeftCornerToolbarStateReadWriteImpl();
//
//   public constructor() {
//     makeAutoObservable(this, {}, { autoBind: true });
//   }
// }
class CanvasRuntimeStateReadWriteImpl implements CanvasRuntimeStateReadWrite {

  canvasToastKey: UiKey | null = null;
  canvasAlertKey: UiKey | null = null;

  quickPlace: QuickPlaceRuntimeStateReadWrite = new QuickPlaceRuntimeStateReadWriteImpl();
  moveAnchor: GridPoint | null = null;
  moveEnterFrom: ActiveTool | null = null;
  movePointerMode: "mouse" | "touch" | null = null;
  placementAnchor: GridPoint | null = null;
  blueprintPlacementRecord: BlueprintLibraryRecord | null = null;
  blueprintPlacementPointerMode: "mouse" | "touch" | null = null;
  blueprintPlacementRotationSteps = 0;
  blueprintPlacementContinuous = false;
  blueprintPlacementFromCopy = false;
  singlePlacementDeviceId: string | null = null;
  singlePlacementPointerMode: "mouse" | "touch" | null = null;
  singlePlacementContinuous = false;
  selectingPlacementGroup: PlacementGroup | null = null;
  logisticsPlacement: LogisticsPlacementRuntimeStateReadWrite = new LogisticsPlacementRuntimeStateReadWriteImpl();
  // AI-REMOVED 2026-12-09:
  // Reason: 拖拽起始格与动作在同一状态中初始化和清理。
  // Trigger: ST3-RQ-024 要求同一次拖拽使用起手动作。
  // Evidence: 框选模块从拖拽开始到结束同时使用锚点与动作。
  // Replacement: 下方 marqueeDrag。
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // marqueeAnchor: GridPoint | null = null;
  marqueeMode: MarqueeCollectionType = EntityCollectionType.marquee;
  marqueeDrag: CanvasRuntimeStateReadWrite["marqueeDrag"] = null;
  canvasFloatingToolbar: CanvasFloatingToolbarStateReadWrite = new CanvasFloatingToolbarStateReadWriteImpl();
  canvasRightDockToolbar: CanvasRightDockToolbarStateReadWrite = new CanvasRightDockToolbarStateReadWriteImpl();
  canvasTopLeftCornerToolbar: CanvasTopLeftCornerToolbarStateReadWrite = new CanvasTopLeftCornerToolbarStateReadWriteImpl();

  public constructor() {
    makeAutoObservable(this, {}, { autoBind: true });
  }
}

class RuntimeStateReadWriteImpl implements RuntimeStateReadWrite {
productionPlanningNewSessionRequested = false;
activePanel: ActivePanel = null;
attachmentFocus: SceneAttachmentReference | null = null;
public constructor() {
    makeAutoObservable(this, {}, { autoBind: true });
  }
}

class ToolInfoReadWriteImpl implements ToolInfoReadWrite {
  darkPipeLink: ToolInfoReadWrite["darkPipeLink"] = null;

  public constructor(private readonly canvasRuntime: CanvasRuntimeStateReadWrite) {
    makeAutoObservable<this, "canvasRuntime">(this, { canvasRuntime: false }, { autoBind: true });
  }

  public get marqueeType(): MarqueeCollectionType {
    return this.canvasRuntime.marqueeDrag?.type ?? this.canvasRuntime.marqueeMode;
  }
}

export class UiStateReadWriteImpl implements UiStateReadWrite {
  settings: AppSettingsReadWrite = {
    locale: DEFAULT_APP_LOCALE,
    themeId: DEFAULT_APP_THEME_ID,
    // 2026-05-26: 该字段当前无特殊作用，始终为 true；未来会修改其语义或移除。
    // AI-REMOVED 2026-09-10:
    // Reason: 操作模式总开关已废弃，不再保留关闭分支
    // Trigger: 用户要求彻底移除 hypergryphOperationMode。
    // Evidence: 总开关入口已隐藏；手势路由器无 when 时默认启用。
    // Replacement: None（状态不再包含总开关）
    // Risk: 历史 false 设置统一使用当前操作行为。
    // Human Review: Required
    //
    // Original code:
    // hypergryphOperationMode: true,
    hypergryphImmediateMove: true,
    hypergryphCopyWhileMoving: false,
    hypergryphImmediateMarquee: false,
    blueprintPlacementDefaultContinuous: true,
    hypergryphAllowEmptyLogisticsEndpoints: false,
    hypergryphAutoCreateSplittersAndConvergers: true,
    quickPlaceEnabled: true,
    invertWheelZoom: false,
    hypergryphSelectionRightDockSync: true,
    hypergryphInspectorOpenOnSecondClick: false,
    gameUseBlueprintStyleDeviceImages: false,
    gamePlayDeviceAnimations: false,
    gamePlayDeviceAudio: false,
    gameShowDeviceNames: true,
    gameShowDeviceIcons: false,
    gameShowDeviceStatusIcons: false,
    gameUseInspectorPanel: false,
    gameShowHotkeys: false,
    collapseDeviceModes: true,
    gamePipeWallReflection: false,
    gameShowPipeExactFluidPosition: false,
    gameAlwaysShowGridLines: true,
    gameShowDiagonalGuide: false,
    gameAlwaysShowPowerRange: false,
    selectedActivityIds: [],
    toolboxShowAllActivityContent: true,
    showGrassBackground: false,
    showRegionAnnotations: false,
    debugDisableCargoEntryAnimation: false,
    debugShowFps: false,
    debugShowGestureDiagnosticsWindow: false,
    debugSimulationWorkerDetailedReport: false,
    debugForceFlattenBlueprintVersion: false,
    debugMode: false,
    virtualMousePointer: false,
  };

  workbench: WorkbenchStateReadWrite = new WorkbenchStateReadWriteImpl();
  screenProfile: ScreenProfile = resolveScreenProfileFromWindow();
  // AI-REMOVED 2026-11-12:
  // Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
  // Trigger: REQ-048 D7 已确认的画布状态拆分。
  // Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
  // Replacement: CanvasInteractionStateReadWriteImpl
  // Risk: 所有调用入口必须传入所属画布。
  // Human Review: Required
  // Original code:
  // activeTool: ActiveTool = "select";

  // AI-REMOVED 2026-11-12:
  // Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
  // Trigger: REQ-048 D7 已确认的画布状态拆分。
  // Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
  // Replacement: CanvasInteractionStateReadWriteImpl
  // Risk: 所有调用入口必须传入所属画布。
  // Human Review: Required
  // Original code:
  // toolInfo: ToolInfoReadWrite = new ToolInfoReadWriteImpl();

  runtime: RuntimeStateReadWrite = new RuntimeStateReadWriteImpl();

  public constructor() {
    makeAutoObservable(this, {}, { autoBind: true });
  }

  public get theme(): AppTheme {
    return resolveAppTheme(this.settings.themeId);
  }
  // AI-REMOVED 2026-11-12:
  // Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
  // Trigger: REQ-048 D7 已确认的画布状态拆分。
  // Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
  // Replacement: CanvasInteractionStateReadWriteImpl
  // Risk: 所有调用入口必须传入所属画布。
  // Human Review: Required
  // Original code:
  // public get moveKind(): UiState["moveKind"] {
  //     if (this.activeTool !== "move") {
  //       return null;
  //     }
  //
  //     return this.runtime.moveEnterFrom === "marquee" ? "batch" : "ordinary";
  //   }

}

export function createUiStateReadWrite(): UiStateReadWrite {
  return new UiStateReadWriteImpl();
}

/** 每个 CanvasInteractionController 创建自己的工具、拖动与提示状态。 */
export class CanvasInteractionStateReadWriteImpl {
  activeTool: ActiveTool = "select";
  placementPanelSuppressed = false;
  runtime: CanvasRuntimeStateReadWrite = new CanvasRuntimeStateReadWriteImpl();
  toolInfo: ToolInfoReadWrite = new ToolInfoReadWriteImpl(this.runtime);
  constructor() { makeAutoObservable(this, {}, { autoBind: true }); }
  setPlacementPanelSuppressed(suppressed: boolean): void { this.placementPanelSuppressed = suppressed; }
  public get moveKind(): "ordinary" | "batch" | null {
    if (this.activeTool !== "move") {
      return null;
    }

    return this.runtime.moveEnterFrom === "marquee" ? "batch" : "ordinary";
  }
}
