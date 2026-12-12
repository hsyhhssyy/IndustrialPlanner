import { readOrangeCloudAccount, reportOrangeCloudError, setOrangeCloudSyncEnabled } from "@/shared/storage/orange-cloud-account";
import { BLUEPRINT_STYLE_SETTINGS } from "@/shared/blueprint-style-settings";
import { completeYituliuCallback } from "@/shared/storage/yituliu-session";
import { CanvasNotices } from "./canvas/canvas-notices";
import { BlueprintPlannerDialog } from "./blueprint-planner-dialog";
import { action, reaction, runInAction } from "mobx";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { observer } from "mobx-react-lite";
import { BottomStatusBar } from "@/app/shell/layout/bottom-status-bar";
import { CanvasBaseMenu } from "./canvas";
import { CanvasBottomLeftToolbar } from "@/app/shell/canvas/canvas-bottom-left-toolbar";
import { CanvasBottomLeftSecondaryToolbar } from "@/app/shell/canvas/canvas-bottom-left-secondary-toolbar";
import { CanvasPanel } from "@/app/shell/canvas/canvas-panel";
import { CanvasFloatingToolbar } from "@/app/shell/canvas/canvas-floating-toolbar";
import { CanvasTopLeftCornerToolbar } from "@/app/shell/canvas/canvas-top-left-corner-toolbar";
import { CanvasRightDockToolbar } from "@/app/shell/canvas/canvas-right-dock-toolbar";
import { OverlapEntityMenu } from "@/app/shell/canvas/overlap-entity-menu";
import { QuickPlacePopup } from "@/app/shell/quick-place/quick-place-popup";
import { supportsDialog, supportsPanel } from "@/app/industrial-workbench";
import { isRegionalMember, resolveIndustrialModeForBase } from "@/shared/simulation-engine";
import { selectDocumentBaseId } from "@/shared/snapshot/world-document-selection";
import { useBaseSwitch, useEditorDocumentSnapshot } from "./hooks";
import { canPlaceEntityDefinitionInCurrentBase } from "@/app/placement-zone-availability";
import { FullscreenToggleButton } from "@/app/shell/layout/fullscreen-toggle-button";
// AI-REMOVED 2026-08-23:
// Reason: 手机旋转不再自动请求全屏，Workbench 只负责把用户点击失败转交给 PWA 引导。
// Trigger: 用户确认全屏/PWA 提示只能由全屏按钮点击触发，不能主动打扰。
// Evidence: Fullscreen API 要求瞬时用户激活；orientationchange 后的 effect 不具备该条件。
// Replacement: FullscreenToggleButton.onFullscreenActionFailure。
// Risk: Low；用户仍可从顶栏、悬浮入口或竖屏 Gate 主动请求全屏。
// Human Review: Required
//
// Original code:
// import {
//   FullscreenToggleButton,
//   requestDocumentFullscreen,
//   resolveFullscreenState,
// } from "@/app/shell/layout/fullscreen-toggle-button";
import { DebugLogDialog } from "@/app/shell/dialogs/debug-log-dialog";
import { FeedbackDialog } from "@/app/shell/dialogs/feedback-dialog";
import { BaseSelectDialog } from "@/app/shell/dialogs/base-select-dialog";
import { BlueprintFolderDialog } from "@/app/shell/dialogs/blueprint-folder-dialog";
import { BlueprintPreviewDialog } from "@/app/shell/dialogs/blueprint-preview-dialog";
import { HelpDialog } from "@/app/shell/dialogs/help-dialog";
import { InspectorDialog } from "@/app/shell/dialogs/inspector-dialog";
import { MobilePortraitGate } from "@/app/shell/layout/mobile-portrait-gate";
import { RecipePickerDialog } from "@/app/shell/dialogs/recipe-picker-dialog";
import { SaveBlueprintDialog } from "@/app/shell/dialogs/save-blueprint-dialog";
import { SettingsDialog } from "@/app/shell/dialogs/settings-dialog";
import { V2MigrationDialog } from "@/app/shell/dialogs/v2-migration-dialog";
import { WarehouseStatsDialog } from "@/app/shell/dialogs/warehouse-stats-dialog";
import { SyncConflictDialog } from "@/app/shell/dialogs/sync-conflict-dialog";
import { EncyclopediaPickerDialog } from "@/app/shell/encyclopedia/encyclopedia-picker-dialog";
import {
  ToolboxBottomDock,
  ToolboxDialog,
  resolveToolboxBottomDockGridHeight,
} from "@/app/shell/dialogs/toolbox-dialog";
import {
  TimelineBottomDock,
  TimelineDialog,
  resolveTimelineBottomDockGridHeight,
} from "@/app/shell/dialogs/timeline-dialog";
import { WorkbenchIcon } from "@/app/shell/shared/workbench-icons";
import { PwaController } from "@/app/pwa/pwa-controller";
import { PwaGateway } from "@/app/pwa/pwa-gateway";
import {
  createAppStandaloneLaunchReceiver,
  createExternalBlueprintImporter,
  registerExternalUrlHandler,
  type ExternalBlueprintImporter,
  type ExternalBlueprintImportStatus,
} from "../launch";
import { createAppTelemetryController } from "@/app/telemetry";
import LeftDock from "@/app/shell/layout/left-dock";
import { LeftToolbar } from "@/app/shell/layout/left-toolbar";
import { V2MigrationController } from "@/app/migration";
import { WorkbenchSettingsDialogController } from "@/app/shell/state/settings-dialog-state";
// AI-REMOVED 2026-12-05:
// Reason: 区域多基地仿真提升为正式能力。
// Trigger: 用户要求在支持的地图恒开启并取消选项。
// AI-CORRECTION 2026-12-06: 恒定解锁基地面板开关；实际仿真模式继续由该开关选择。
// Evidence: 实验状态和持久化读写无活动调用者。
// Replacement: None
// Risk: Low
// Human Review: Required
// Original code:
// import { regionalSimulationUiState } from "@/app/state/regional-simulation-ui-state";
// import { writeRegionalMultiBaseExperimentalEnabled } from "@/shared/storage/regional-simulation-settings";
import { RightDock } from "@/app/shell/layout/right-dock";
import { SimulationControlButton, TimelineButton, TopBar } from "@/app/shell/layout/top-bar";
import {
  readSelectedSyncProvider,
  requestSyncProvider,
} from "@/shared/storage/sync-provider-activation";
// AI-REMOVED 2026-08-24:
// Reason: app 模块不应跨模块调用 sync 内部 provider 存储入口。
// Trigger: provider 选择现由 shared 两阶段激活状态统一持久化。
// Evidence: 项目模块隔离规范只允许 app 引用 shared 与 domain。
// Replacement: readSelectedSyncProvider / requestSyncProvider。
// Risk: Low。
// Human Review: Required
//
// Original code:
// import { readSyncProvider, writeSyncProvider } from "@/sync/sync-providers";
import {
  SyncInitialSyncFeatureGate,
  SyncInitialSyncGate,
} from "@/app/shell/layout/sync-initial-sync-gate";
// AI-REMOVED 2026-07-29:
// Reason: 保存提示不再作为折叠顶栏第一排按钮组成员。
// Trigger: 用户要求隐藏顶栏时位于右上角第二排最右侧。
// Evidence: 第一排内提示会被 FPS 布局推动或挤压。
// Replacement: CanvasPanel 内独立定位的 WebDavSaveIndicator。
// Risk: Low。
// Human Review: Required
//
// Original code:
// import { WebDavSaveIndicator } from "@/app/shell/layout/webdav-save-indicator";
import { OverlayStackLayer, OverlayStackProvider } from "@/app/shell/shared/overlay-stack";
import {
  preventMiddleMousePointerDownBrowserBehavior,
  preventNativeBrowserEvent,
} from "@/app/shell/shared/ui-shell-null-handlers";
import type { AppHost } from "@/app/host/app-host";
import {
  findDarkPipeSlotLinkForEntity,
  findRegionalDarkPipeLinkForEndpoint,
  listDarkPipeLinkCandidateEntityIds,
  resolveDarkPipeRole,
} from "@/shared/dark-pipe-link";
import { DEFAULT_RIGHT_DOCK_WIDTH } from "@/app/state/state-impl";
import { resolveLeftDockWidthForScreenProfile } from "@/app/state/state-impl";
import type { AppThemeId } from "@/domain/app/types/theme";
import {
  FORCE_FLATTEN_BLUEPRINT_VERSION_DEBUG_OPTION_ENABLED,
  publishDebugModeEnabled,
} from "@/shared/logging/debug-mode-runtime";
import {
  DEFAULT_WORKBENCH_LOG_LEVEL,
  setLogLevel,
} from "@/shared/logging/logger";
import {
  readBackendApiAddressOverride,
  writeBackendApiAddressOverride,
} from "@/shared/storage/backend-api-address";
// AI-REMOVED 2026-07-29:
// Reason: 设置界面不再直接读写 WebDAV localStorage。
// Trigger: 同步模块必须通过公开 state/action 自治。
// Evidence: 直接调用 read/writeWebDavSync* 会绕过 MobX 状态，导致开关需刷新才更新。
// Replacement: WorkspaceContract.sync.state.settings 与 SyncAction.updateSettings。
// Risk: Low；持久化仍由 sync 模块使用相同 key 完成。
// Human Review: Required
//
// Original code:
// import { readWebDavSyncEnabled, readWebDavSyncPassword, readWebDavSyncUrl,
//   readWebDavSyncUsername, writeWebDavSyncEnabled, writeWebDavSyncPassword,
//   writeWebDavSyncUrl, writeWebDavSyncUsername } from "@/shared/storage/webdav-sync-settings";
import {
  isMobileOrTabletScreenProfile,
  isMobilePortraitScreenProfile,
  isTouchLandscapeScreenProfile,
  resetScreenProfileConsoleDiagnosticsForTest,
  resolveScreenProfileFromWindow,
} from "@/shared/browser/screen-profile";
// AI-REMOVED 2026-08-23:
// Reason: Workbench 不再识别“竖屏转横屏”以自动请求全屏。
// Trigger: 用户要求只在点击全屏按钮时执行全屏或展示引导。
// Evidence: screenProfile 仍用于布局；isMobileLandscapeScreenProfile 仅服务于已移除的自动全屏 effect。
// Replacement: None。
// Risk: Low。
// Human Review: Required
//
// Original code:
// import { isMobileLandscapeScreenProfile } from "@/shared/browser/screen-profile";
import {
  resolveEffectiveCanvasTheme,
  resolveInCanvasThemeCssVariables,
} from "@/shared/theme/canvas-theme";
import styles from "@/app/shell/app-shell.module.scss";
import { cm } from "@/app/shell/shared/css-module-class";
import {
  loadChangelogIndexEntries,
  normalizeChangelogVersionText,
  resolveCurrentVersionChangelogKey,
} from "@/app/shell/dialogs/changelog-data";

const CHANGELOG_READ_STATE_KEY = "industrial-planner-changelog-read-state";
const LEGACY_LAST_READ_VERSION_KEY = "industrial-planner-changelog-last-read-version";

interface ChangelogReadState {
  version: string;
  changelogKey: string;
}

function isAppThemeId(value: unknown): value is AppThemeId {
  return value === "ayu-light" || value === "ayu-dark";
}

function normalizeStoredChangelogVersion(version: string): string {
  return normalizeChangelogVersionText(version) ?? version;
}

function isChangelogReadState(value: unknown): value is ChangelogReadState {
  return typeof value === "object"
    && value !== null
    && typeof (value as ChangelogReadState).version === "string"
    && typeof (value as ChangelogReadState).changelogKey === "string";
}

function readChangelogReadState(): ChangelogReadState | null {
  const rawState = localStorage.getItem(CHANGELOG_READ_STATE_KEY);

  if (rawState !== null) {
    try {
      const parsed: unknown = JSON.parse(rawState);

      if (isChangelogReadState(parsed)) {
        return {
          version: normalizeStoredChangelogVersion(parsed.version),
          changelogKey: parsed.changelogKey,
        };
      }
    } catch {
      // 损坏的结构化状态会回退到旧版已读版本。
    }
  }

  const legacyVersion = localStorage.getItem(LEGACY_LAST_READ_VERSION_KEY);

  if (legacyVersion === null || legacyVersion.length === 0) {
    return null;
  }

  return {
    version: normalizeStoredChangelogVersion(legacyVersion),
    changelogKey: "",
  };
}

function writeChangelogReadState(state: ChangelogReadState): void {
  localStorage.setItem(CHANGELOG_READ_STATE_KEY, JSON.stringify(state));
  localStorage.setItem(LEGACY_LAST_READ_VERSION_KEY, state.version);
}

export const WorkbenchApp = observer(function WorkbenchApp({
  appHost,
}: {
  appHost: AppHost;
}) {
  const t = appHost.actions.translate;
  const [pwaController] = useState(() => new PwaController({
    readEnabled: () => appHost.state.settings.gamePlayDeviceAnimations,
    writeEnabled: action((value) => {
      if (appHost.internalState.settings.gamePlayDeviceAnimations === value) {
        return;
      }

      appHost.internalState.settings.gamePlayDeviceAnimations = value;
    }),
  }));
  const [migrationController] = useState(() => new V2MigrationController());
  const [settingsDialog] = useState(() => new WorkbenchSettingsDialogController({
    externalBindings: {
      "system-language": {
        readValue: () => appHost.state.settings.locale,
        writeValue: (value) => {
          if (value === "zh-CN" || value === "en-US") {
            appHost.internalActions.setLocale(value);
          }
        },
      },
      "system-theme": {
        readValue: () => appHost.state.settings.themeId,
        writeValue: action((value) => {
          if (!isAppThemeId(value)) {
            return;
          }

          if (appHost.internalState.settings.themeId === value) {
            return;
          }

          appHost.internalState.settings.themeId = value;
        }),
      },
      // AI-REMOVED 2026-05-26:
      // Reason: 鹰角网络操作模式开关已从设置面板移除，对应的 readValue/writeValue 绑定不再需要。
      // Trigger: 用户需求 — 取消该设置的图像化入口。
      // Evidence: 设置项 game-arknights-operation-mode 已从 settings-dialog-state.ts 移除。
      // Replacement: None（字段 hypergryphOperationMode 仍保留于 state，但不再通过设置面板读写）。
      // AI-CORRECTION 2026-09-10: 字段现已从运行时状态与公开接口移除。
      // Risk: Low
      // Human Review: Not Required
      //
      // Original code:
      // "game-arknights-operation-mode": {
      //   readValue: () => appHost.state.settings.hypergryphOperationMode,
      //   writeValue: action((value) => {
      //     if (typeof value !== "boolean") {
      //       return;
      //     }
      //     if (appHost.internalState.settings.hypergryphOperationMode === value) {
      //       return;
      //     }
      //     appHost.internalState.settings.hypergryphOperationMode = value;
      //   }),
      // },
      "game-arknights-immediate-move": {
        readValue: () => appHost.state.settings.hypergryphImmediateMove,
        writeValue: action((value) => {
          if (typeof value !== "boolean") {
            return;
          }

          if (appHost.internalState.settings.hypergryphImmediateMove === value) {
            return;
          }

          appHost.internalState.settings.hypergryphImmediateMove = value;
        }),
      },
      "game-invert-wheel-zoom": {
        readValue: () => appHost.internalState.settings.invertWheelZoom,
        writeValue: action((value) => {
          if (typeof value === "boolean") {
            appHost.internalState.settings.invertWheelZoom = value;
          }
        }),
      },
      "game-quick-place": {
        readValue: () => appHost.internalState.settings.quickPlaceEnabled,
        writeValue: action((value) => {
          if (typeof value !== "boolean") {
            return;
          }

          if (appHost.internalState.settings.quickPlaceEnabled === value) {
            return;
          }

          appHost.internalState.settings.quickPlaceEnabled = value;
          if (!value) {
            appHost.mainCanvas.state.runtime.quickPlace.visible = false;
            appHost.mainCanvas.state.runtime.quickPlace.anchor = null;
            appHost.mainCanvas.state.runtime.quickPlace.searchQuery = "";
            appHost.mainCanvas.state.runtime.quickPlace.openSource = null;
          }
        }),
      },
      "game-arknights-copy-while-moving": {
        readValue: () => appHost.state.settings.hypergryphCopyWhileMoving,
        writeValue: action((value) => {
          if (typeof value !== "boolean") {
            return;
          }

          if (appHost.internalState.settings.hypergryphCopyWhileMoving === value) {
            return;
          }

          appHost.internalState.settings.hypergryphCopyWhileMoving = value;
        }),
      },
      "game-blueprint-placement-default-continuous": {
        readValue: () => appHost.state.settings.blueprintPlacementDefaultContinuous,
        writeValue: action((value) => {
          if (typeof value === "boolean") {
            appHost.internalState.settings.blueprintPlacementDefaultContinuous = value;
          }
        }),
      },
      "game-arknights-immediate-marquee": {
        readValue: () => appHost.state.settings.hypergryphImmediateMarquee,
        writeValue: action((value) => {
          if (typeof value !== "boolean") {
            return;
          }

          if (appHost.internalState.settings.hypergryphImmediateMarquee === value) {
            return;
          }

          appHost.internalState.settings.hypergryphImmediateMarquee = value;
        }),
      },
      "game-arknights-allow-empty-logistics-endpoints": {
        readValue: () => appHost.state.settings.hypergryphAllowEmptyLogisticsEndpoints,
        writeValue: action((value) => {
          if (typeof value !== "boolean") {
            return;
          }

          if (appHost.internalState.settings.hypergryphAllowEmptyLogisticsEndpoints === value) {
            return;
          }

          appHost.internalState.settings.hypergryphAllowEmptyLogisticsEndpoints = value;
        }),
      },
      "game-arknights-auto-create-splitters-and-convergers": {
        readValue: () => appHost.state.settings.hypergryphAutoCreateSplittersAndConvergers,
        writeValue: action((value) => {
          if (typeof value !== "boolean") {
            return;
          }

          if (
            appHost.internalState.settings.hypergryphAutoCreateSplittersAndConvergers === value
          ) {
            return;
          }

          appHost.internalState.settings.hypergryphAutoCreateSplittersAndConvergers = value;
        }),
      },
      "game-arknights-selection-right-dock-sync": {
        readValue: () => appHost.state.settings.hypergryphSelectionRightDockSync,
        writeValue: action((value) => {
          if (typeof value !== "boolean") {
            return;
          }

          if (appHost.internalState.settings.hypergryphSelectionRightDockSync === value) {
            return;
          }

          appHost.internalState.settings.hypergryphSelectionRightDockSync = value;
        }),
      },
      "game-arknights-inspector-open-on-second-click": {
        readValue: () => appHost.state.settings.hypergryphInspectorOpenOnSecondClick,
        writeValue: action((value) => {
          if (typeof value !== "boolean") {
            return;
          }

          if (appHost.internalState.settings.hypergryphInspectorOpenOnSecondClick === value) {
            return;
          }

          appHost.internalState.settings.hypergryphInspectorOpenOnSecondClick = value;
        }),
      },
      "game-show-hotkeys": {
        readValue: () => appHost.state.settings.gameShowHotkeys,
        writeValue: action((value) => {
          if (typeof value !== "boolean") {
            return;
          }

          if (appHost.internalState.settings.gameShowHotkeys === value) {
            return;
          }

          appHost.internalState.settings.gameShowHotkeys = value;
        }),
      },
      "game-collapse-device-modes": {
        readValue: () => appHost.state.settings.collapseDeviceModes,
        writeValue: action((value) => {
          if (typeof value !== "boolean") {
            return;
          }

          if (appHost.internalState.settings.collapseDeviceModes === value) {
            return;
          }

          appHost.internalState.settings.collapseDeviceModes = value;
        }),
      },
      "game-pipe-wall-reflection": {
        readValue: () => appHost.state.settings.gamePipeWallReflection,
        writeValue: action((value) => {
          if (typeof value === "boolean") appHost.internalState.settings.gamePipeWallReflection = value;
        }),
      },
      "game-show-pipe-exact-fluid-position": {
        readValue: () => appHost.state.settings.gameShowPipeExactFluidPosition,
        writeValue: action((value) => {
          if (typeof value !== "boolean") {
            return;
          }

          if (appHost.internalState.settings.gameShowPipeExactFluidPosition === value) {
            return;
          }

          appHost.internalState.settings.gameShowPipeExactFluidPosition = value;
        }),
      },
      "game-show-device-names": {
        readValue: () => appHost.state.settings.gameShowDeviceNames,
        writeValue: action((value) => {
          if (typeof value !== "boolean") {
            return;
          }

          if (appHost.internalState.settings.gameShowDeviceNames === value) {
            return;
          }

          appHost.internalState.settings.gameShowDeviceNames = value;
        }),
      },
      "game-show-device-icons": {
        readValue: () => appHost.state.settings.gameShowDeviceIcons,
        writeValue: action((value) => {
          if (typeof value !== "boolean") {
            return;
          }

          if (appHost.internalState.settings.gameUseBlueprintStyleDeviceImages) {
            if (appHost.internalState.settings.gameShowDeviceIcons !== BLUEPRINT_STYLE_SETTINGS.gameShowDeviceIcons) {
              appHost.internalState.settings.gameShowDeviceIcons = BLUEPRINT_STYLE_SETTINGS.gameShowDeviceIcons;
            }

            return;
          }

          if (appHost.internalState.settings.gameShowDeviceIcons === value) {
            return;
          }

          appHost.internalState.settings.gameShowDeviceIcons = value;
        }),
      },
      "game-use-blueprint-style-device-images": {
        readValue: () => appHost.state.settings.gameUseBlueprintStyleDeviceImages,
        writeValue: action((value) => {
          if (typeof value !== "boolean") {
            return;
          }

          const shouldEnforceLinkedSettings = value
            && (
              appHost.internalState.settings.gameAlwaysShowGridLines !== BLUEPRINT_STYLE_SETTINGS.gameAlwaysShowGridLines
              || appHost.internalState.settings.showGrassBackground !== BLUEPRINT_STYLE_SETTINGS.showGrassBackground
              || appHost.internalState.settings.gameShowDeviceIcons !== BLUEPRINT_STYLE_SETTINGS.gameShowDeviceIcons
            );

          if (appHost.internalState.settings.gameUseBlueprintStyleDeviceImages === value
            && !shouldEnforceLinkedSettings) {
            return;
          }

          appHost.internalState.settings.gameUseBlueprintStyleDeviceImages = value;

          if (value) {
            // AI-REMOVED 2026-11-21:
            // Reason: 三项蓝图设置集中维护。
            // Trigger: EDA 与工作台共用蓝图样式。
            // Evidence: 人工画布此前漏开网格。
            // Replacement: BLUEPRINT_STYLE_SETTINGS
            // Risk: Low
            // Human Review: Required
            // Original code:
            // appHost.internalState.settings.gameAlwaysShowGridLines = true;
            // appHost.internalState.settings.showGrassBackground = false;
            // appHost.internalState.settings.gameShowDeviceIcons = true;
            Object.assign(appHost.internalState.settings, BLUEPRINT_STYLE_SETTINGS);
          }
        }),
      },
      "game-play-device-animations": {
        readValue: () => pwaController.deviceAnimationsSettingValue,
        writeValue: action((value) => {
          if (typeof value !== "boolean") {
            return;
          }

          pwaController.setDeviceAnimationsEnabled(value);
        }),
      },
      "game-play-device-audio": {
        readValue: () => appHost.internalState.settings.gamePlayDeviceAudio,
        writeValue: action((value) => {
          if (typeof value === "boolean") appHost.internalState.settings.gamePlayDeviceAudio = value;
        }),
      },
      "game-use-inspector-panel": {
        readValue: () => appHost.state.settings.gameUseInspectorPanel,
        writeValue: action((value) => {
          if (typeof value !== "boolean") {
            return;
          }

          if (appHost.internalState.settings.gameUseInspectorPanel === value) {
            return;
          }

          appHost.internalState.settings.gameUseInspectorPanel = value;
        }),
      },
      "game-always-show-grid-lines": {
        readValue: () => appHost.state.settings.gameAlwaysShowGridLines,
        writeValue: action((value) => {
          if (typeof value !== "boolean") {
            return;
          }

          if (appHost.internalState.settings.gameUseBlueprintStyleDeviceImages) {
            if (appHost.internalState.settings.gameAlwaysShowGridLines !== BLUEPRINT_STYLE_SETTINGS.gameAlwaysShowGridLines) {
              appHost.internalState.settings.gameAlwaysShowGridLines = BLUEPRINT_STYLE_SETTINGS.gameAlwaysShowGridLines;
            }

            return;
          }

          if (appHost.internalState.settings.gameAlwaysShowGridLines === value) {
            return;
          }

          appHost.internalState.settings.gameAlwaysShowGridLines = value;
        }),
      },
      "game-show-diagonal-guide": {
        readValue: () => appHost.state.settings.gameShowDiagonalGuide,
        writeValue: action((value) => {
          if (typeof value === "boolean") {
            appHost.internalState.settings.gameShowDiagonalGuide = value;
          }
        }),
      },
      "game-always-show-power-range": {
        readValue: () => appHost.state.settings.gameAlwaysShowPowerRange,
        writeValue: action((value) => {
          if (typeof value !== "boolean") {
            return;
          }

          if (appHost.internalState.settings.gameAlwaysShowPowerRange === value) {
            return;
          }

          appHost.internalState.settings.gameAlwaysShowPowerRange = value;
        }),
      },
      "game-show-grass-background": {
        readValue: () => appHost.state.settings.showGrassBackground,
        writeValue: action((value) => {
          if (typeof value !== "boolean") {
            return;
          }

          if (appHost.internalState.settings.gameUseBlueprintStyleDeviceImages) {
            if (appHost.internalState.settings.showGrassBackground !== BLUEPRINT_STYLE_SETTINGS.showGrassBackground) {
              appHost.internalState.settings.showGrassBackground = BLUEPRINT_STYLE_SETTINGS.showGrassBackground;
            }

            return;
          }

          if (appHost.internalState.settings.showGrassBackground === value) {
            return;
          }

          appHost.internalState.settings.showGrassBackground = value;
        }),
      },
      "game-show-region-annotations": {
        readValue: () => appHost.state.settings.showRegionAnnotations,
        writeValue: action((value) => {
          if (typeof value !== "boolean"
            || appHost.internalState.settings.showRegionAnnotations === value) {
            return;
          }

          appHost.internalState.settings.showRegionAnnotations = value;
          if (!value) {
            appHost.workspace.editor?.actions.resetRegionInteraction();
            if (appHost.mainCanvas.state.activeTool === "region-edit") {
              appHost.internalActions.setActiveTool("select");
            }
            if (appHost.internalState.runtime.activePanel === "region") {
              appHost.internalActions.setActivePanel("placement");
            }
          }
        }),
      },
      "debug-disable-cargo-entry-animation": {
        readValue: () => appHost.state.settings.debugDisableCargoEntryAnimation,
        writeValue: action((value) => {
          if (typeof value === "boolean") {
            appHost.internalState.settings.debugDisableCargoEntryAnimation = value;
          }
        }),
      },
      "debug-show-fps": {
        readValue: () => appHost.state.settings.debugShowFps,
        writeValue: action((value) => {
          if (typeof value !== "boolean") {
            return;
          }

          if (appHost.internalState.settings.debugShowFps === value) {
            return;
          }

          appHost.internalState.settings.debugShowFps = value;
        }),
      },
      "debug-show-gesture-diagnostics-window": {
        readValue: () => appHost.state.settings.debugShowGestureDiagnosticsWindow,
        writeValue: action((value) => {
          if (typeof value !== "boolean") {
            return;
          }

          if (appHost.internalState.settings.debugShowGestureDiagnosticsWindow === value) {
            return;
          }

          appHost.internalState.settings.debugShowGestureDiagnosticsWindow = value;
        }),
      },
      "debug-simulation-worker-detailed-report": {
        readValue: () => appHost.internalState.settings.debugSimulationWorkerDetailedReport,
        writeValue: action((value) => {
          if (typeof value !== "boolean") {
            return;
          }

          if (appHost.internalState.settings.debugSimulationWorkerDetailedReport === value) {
            return;
          }

          appHost.internalState.settings.debugSimulationWorkerDetailedReport = value;
        }),
      },
      "debug-force-flatten-blueprint-version": {
        readValue: () => FORCE_FLATTEN_BLUEPRINT_VERSION_DEBUG_OPTION_ENABLED
          && appHost.internalState.settings.debugForceFlattenBlueprintVersion,
        writeValue: action((value) => {
          if (typeof value !== "boolean") {
            return;
          }

          appHost.internalState.settings.debugForceFlattenBlueprintVersion =
            FORCE_FLATTEN_BLUEPRINT_VERSION_DEBUG_OPTION_ENABLED && value;
        }),
      },
      "debug-backend-api-address-override": {
        readValue: () => readBackendApiAddressOverride(),
        writeValue: (value) => {
          if (typeof value === "string") {
            writeBackendApiAddressOverride(value);
          }
        },
      },
      "other-debug-mode": {
        readValue: () => appHost.state.settings.debugMode,
        writeValue: action((value) => {
          if (typeof value !== "boolean") {
            return;
          }

          if (appHost.internalState.settings.debugMode === value) {
            return;
          }

          appHost.internalState.settings.debugMode = value;

          // 关闭调试模式时，同步关闭级联子选项
          if (!value) {
            appHost.internalState.settings.debugDisableCargoEntryAnimation = false;
            appHost.internalState.settings.debugShowFps = false;
            appHost.internalState.settings.debugShowGestureDiagnosticsWindow = false;
            appHost.internalState.settings.debugSimulationWorkerDetailedReport = false;
            appHost.internalState.settings.debugForceFlattenBlueprintVersion = false;
            appHost.internalState.settings.virtualMousePointer = false;
          }
        }),
      },
      // AI-REMOVED 2026-10-14:
      // Reason: 自动规划产线（EDA）转为正式功能，不再保留实验性启用开关。
      // Trigger: 用户要求 EDA 默认可用且不再需要开启。
      // Evidence: 设置注册、控制器持久化和三处入口均依赖同一实验性开关。
      // Replacement: EDA 入口直接显示，BlueprintPlannerDialogController 不再持有启用状态。
      // Risk: Low；规划任务与业务可用性校验保持原行为。
      // Human Review: Required
      //
      // Original code:
      //       "experimental-blueprint-planner": {
      //         readValue: () => appHost.blueprintPlannerDialog.enabled,
      //         writeValue: (value) => { if (typeof value === "boolean") appHost.blueprintPlannerDialog.setEnabled(value); },
      //       },

      // AI-REMOVED 2026-12-05:
      // Reason: 区域多基地仿真提升为正式能力。
      // Trigger: 用户要求在支持的地图恒开启并取消选项。
      // AI-CORRECTION 2026-12-06: 恒定解锁基地面板开关；实际仿真模式继续由该开关选择。
      // Evidence: AppSettings 按当前地图仿真引擎派生区域模式。
      // Replacement: None
      // Risk: Low
      // Human Review: Required
      // Original code:
      // "experimental-regional-multi-base": {
      //   readValue: () => regionalSimulationUiState.experimentalEnabled,
      //   writeValue: action((value) => {
      //     if (typeof value === "boolean") {
      //       regionalSimulationUiState.experimentalEnabled = value;
      //       writeRegionalMultiBaseExperimentalEnabled(value);
      //       if (!value) {
      //         // AI-REMOVED 2026-08-19:
      //         // Reason: App UI state 不再保存多基地模式副本。
      //         // Trigger: SimulationMode 单一事实源改造。
      //         // Evidence: 下方 Simulation Action 已负责切回 single-base。
      //         // Replacement: appHost.workspace.simulation.state.simulationMode。
      //         // Risk: Low
      //         // Human Review: Required
      //         //
      //         // Original code:
      //         // regionalSimulationUiState.allBasesEnabled = false;
      //         // AI-REMOVED 2026-08-19:
      //         // Reason: 关闭开发期实验开关只能停用当前有效模式，不能清除已经同步的用户选择。
      //         // Trigger: 用户要求多基地选择具备记忆，且实验性开关保持设备本地。
      //         // Evidence: main.tsx 根据实验开关与 RegionalSettingsController.multiBaseEnabled 派生 SimulationMode。
      //         // Replacement: src/main.tsx 的多基地有效模式 reaction。
      //         // Risk: Low
      //         // Human Review: Required
      //         //
      //         // Original code:
      //         // appHost.workspace.simulation?.actions.setRegionalMultiBaseEnabled(false);
      //         // AI-CORRECTION 2026-08-19: 上方旧注释所述“Action 已负责切回”不再有效；有效模式由组合根 reaction 负责。
      //         // AI-CORRECTION 2026-09-20: 组合根 reaction 已移除；关闭实验门控会直接使 AppSettings 投影为 false，运行中的会话模式保持不变。
      //       }
      //     }
      //   }),
      // },
      "experimental-virtual-mouse-pointer": {
        readValue: () => appHost.state.settings.virtualMousePointer,
        writeValue: action((value) => {
          if (typeof value !== "boolean") {
            return;
          }

          if (appHost.internalState.settings.virtualMousePointer === value) {
            return;
          }

          appHost.internalState.settings.virtualMousePointer = value;
        }),
      },
      "experimental-network-registry": {
        readValue: () => appHost.workspace.customRegistry?.getState().enabled ?? false,
        writeValue: (value) => {
          if (typeof value === "boolean") void appHost.workspace.customRegistry?.setEnabled(value);
        },
      },
      // AI-REMOVED 2026-12-02:
      // Reason: 独立打开设置控制器与工作台必须使用同一份酸橙云登录偏好。
      // Trigger: ST3-RQ-006 的设置持久化验证发现重复存储。
      // Evidence: 先前只有工作台绑定该项，独立控制器会误写入通用设置快照。
      // Replacement: WorkbenchSettingsDialogController 的默认 externalBindings。
      // Risk: Low
      // Human Review: Required
      // Original code:
      // import { readOrangeCloudSettings } from "@/shared/storage/orange-cloud-settings";
      // "experimental-orange-cloud-login": {
      //   readValue: () => readOrangeCloudSettings().loginEnabled,
      //   writeValue: (value) => { if (typeof value === "boolean") setOrangeCloudModeEnabled(value); },
      // },
      "sync-provider": {
        readValue: () => readSelectedSyncProvider(),
        writeValue: action((value) => {
          requestSyncProvider(
            value === "webdav" || value === "cloudflare" ? value : "none",
          );
          // AI-CORRECTION 2026-08-24: provider 订阅会主动更新宿主；此调用仅兼容初始化期间尚未注册订阅的场景。
          appHost.workspace.sync?.actions.updateSettings({});
        }),
      },
      "other-toolbox-show-all-activity-content": {
        readValue: () => appHost.internalState.settings.toolboxShowAllActivityContent,
        writeValue: action((value) => {
          if (typeof value !== "boolean") {
            return;
          }

          if (appHost.internalState.settings.toolboxShowAllActivityContent === value) {
            return;
          }

          appHost.internalState.settings.toolboxShowAllActivityContent = value;
        }),
      },
    },
    // AI-REMOVED 2026-08-03:
    // Reason: 通用设置控制器不再代理快捷键读写与重置。
    // Trigger: ST2-RQ-002 新建独立快捷键设置对话框。
    // Evidence: KeyboardShortcutSettingsDialog 直接调用 appHost internalActions。
    // Replacement: keyboard-shortcut-settings-dialog.tsx。
    // Risk: Low
    // Human Review: Required
    //
    // Original code:
    // // 所有 keybinding 类型设置统一走 shortcutReader/shortcutWriter
    // shortcutReader: (key) => appHost.internalActions.getKeyboardShortcutFor(key),
    // shortcutWriter: (key, value) => {
    //   appHost.internalActions.setShortcutFor(key, value);
    // },
    // shortcutResetAll: () => {
    //   appHost.internalActions.resetAllShortcutsToDefaults();
    // },
  }));
  useEffect(() => reaction(
    () => settingsDialog.getValue("experimental-blueprint-production-planning") === true,
    enabled => appHost.blueprintPlannerDialog.setBlueprintPlanningEnabled(enabled),
    { fireImmediately: true },
  ), [appHost, settingsDialog]);
  const leftDockOpen = appHost.state.workbench.leftDockOpen;
  const leftDockSuppressed = appHost.internalState.workbench.leftDockSuppressed;
  const effectiveLeftDockOpen = leftDockOpen && !leftDockSuppressed;
  const rightDockOpen = appHost.state.workbench.rightDockOpen;
  const useInspectorPanel = appHost.state.settings.gameUseInspectorPanel;
  const leftDockWidth = appHost.state.workbench.leftDockWidth;
  const topBarCollapsed = appHost.state.workbench.topBarCollapsed;
  const screenProfile = appHost.state.screenProfile;
  const activeTool = appHost.mainCanvas.state.activeTool;
  const canvasFloatingToolbar = appHost.mainCanvas.state.runtime.canvasFloatingToolbar;
  const canvasRightDockToolbar = appHost.mainCanvas.state.runtime.canvasRightDockToolbar;
  const canvasTopLeftCornerToolbar = appHost.mainCanvas.state.runtime.canvasTopLeftCornerToolbar;
  const canvasTopLeftCornerToolbarKey = `${canvasTopLeftCornerToolbar.buttonIds.join("|")}::${canvasTopLeftCornerToolbar.initialOffButtonIds.join("|")}`;
  const inspectorDialogState = appHost.internalState.workbench.dialogState.inspector;
  const baseId = useEditorDocumentSnapshot(appHost.workspace.editor, selectDocumentBaseId);
  const workbenchContent = baseId === null ? undefined
    : resolveIndustrialModeForBase(appHost.workspace.registry.baseDefinitions, baseId) ?? undefined;
  const baseSwitch = useBaseSwitch(appHost, settingsDialog.regionalModeEnabled);
  const supportsTimeline = supportsDialog(appHost.workspace, "timeline");
  const timelineBottomDockGridHeight = supportsTimeline ? resolveTimelineBottomDockGridHeight(appHost) : 0;
  const showTimelineBottomDock = timelineBottomDockGridHeight > 0;
  const toolboxBottomDockGridHeight = showTimelineBottomDock
    ? 0
    : resolveToolboxBottomDockGridHeight(appHost);
  const showToolboxBottomDock = toolboxBottomDockGridHeight > 0;
  const bottomDockGridHeight = showTimelineBottomDock
    ? timelineBottomDockGridHeight
    : toolboxBottomDockGridHeight;
  const selectionCount = appHost.workspace.editor?.state.collections.selection.length ?? 0;
  const openInspectorOnSecondClick = appHost.state.settings.hypergryphInspectorOpenOnSecondClick;
  const isTouchLandscape = isTouchLandscapeScreenProfile(screenProfile);
  const isTouchLayout = isMobileOrTabletScreenProfile(screenProfile);
  const isCompactLeftToolbar = isTouchLayout;
  const effectiveLeftDockWidth = resolveLeftDockWidthForScreenProfile(leftDockWidth, screenProfile);
  const showFloatingTopBarControls = isTouchLandscape && topBarCollapsed;
  const showBottomStatusBar = !showFloatingTopBarControls;
  const showCanvasBottomLeftToolbar = !effectiveLeftDockOpen;
  const showMobilePortraitGate = isMobilePortraitScreenProfile(screenProfile);
  const showRightDock = useInspectorPanel && rightDockOpen;
  const attachmentFocus = appHost.internalState.runtime.attachmentFocus;
  // 附属实体不进入设备选区；查看焦点同样需要保留 Inspector 弹窗。
  const canKeepInspectorDialogOpen = !useInspectorPanel
    && (activeTool === "select" || activeTool === "dark-pipe-link")
    && (selectionCount === 1 || (activeTool === "select" && attachmentFocus !== null))
    && appHost.mainCanvas.state.toolInfo.darkPipeLink === null;
  const shouldAutoOpenInspectorDialog = canKeepInspectorDialogOpen && !openInspectorOnSecondClick;
  const floatingOpenRightDockLabel = `${t("action.open")} ${t("topBar.rightPanel")}`;
  // AI-REMOVED 2026-08-23:
  // Reason: 不再比较前后屏幕方向以自动进入全屏。
  // Trigger: 用户要求全屏动作和 PWA 引导都只由全屏按钮点击触发。
  // Evidence: previousScreenProfileRef 仅被自动全屏 effect 使用。
  // Replacement: None。
  // Risk: Low。
  // Human Review: Required
  //
  // Original code:
  // const previousScreenProfileRef = useRef(screenProfile);
  const prevUseInspectorPanelRef = useRef(useInspectorPanel);
  const [topLayerId, setTopLayerId] = useState<string | null>(null);
  const [externalImportStatus, setExternalImportStatus] = useState<ExternalBlueprintImportStatus>({
    state: "idle",
  });
  const externalImporterRef = useRef<ExternalBlueprintImporter | null>(null);
  const hasVisibleDialogShell =
    isAnyDialogShellVisible(appHost, { showTimelineBottomDock, showToolboxBottomDock })
    || migrationController.dialogState.visible;
  const effectiveCanvasTheme = resolveEffectiveCanvasTheme(
    appHost.state.theme,
    appHost.state.settings.gameUseBlueprintStyleDeviceImages,
    appHost.state.settings.showGrassBackground,
  );

  // AI-REMOVED 2026-09-26:
  // Reason: 音效运行时提取为独立 Audio 模块，App 仅保留 UI 与真实手势入口。
  // Trigger: 用户授权模块重构并逐项确认 AudioAction、AudioContract 和 WorkspaceContract.audio。
  // Evidence: 原 AppHost 持有控制器，WorkbenchApp effect 管理播放订阅生命周期。
  // Replacement: src/main.tsx 装配 Audio；本 effect 只转发真实手势。
  // Risk: 需验证手势解锁、单实例生命周期及销毁后的迟到任务。
  // Human Review: Required
  // Original code:
  // useEffect(() => appHost.deviceAudio.mount(), [appHost]);
  useEffect(() => {
    const unlock = (event: Event) => {
      if (event.isTrusted) appHost.workspace.audio?.actions.unlock();
    };
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    window.addEventListener("click", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
      window.removeEventListener("click", unlock);
    };
  }, [appHost]);
  useEffect(() => {
    void completeYituliuCallback().catch(() => {
      // 回调窗口关闭后，由发起窗口展示登录失败，避免记录授权码或令牌。
    });
  }, []);

  useEffect(() => {
    // AI-REMOVED 2026-12-07:
    // Reason: Standalone 需装配外部蓝图 URL 导入器并管理业务处理与状态反馈生命周期。
    // Trigger: 集成外部蓝图 URL 导入功能。
    // Evidence: 合并外部 URL 导入处理器注册与接收器生命周期，确保 StrictMode 与卸载清理一致。
    // Replacement: 下方 externalImporter + registerExternalUrlHandler + createAppStandaloneLaunchReceiver
    // Risk: Low
    // Human Review: Required
    //
    // Original code:
    // const launchReceiver = createAppStandaloneLaunchReceiver();
    // return () => {
    //   launchReceiver.dispose();
    // };
    const importer = createExternalBlueprintImporter({
      appHost,
      registry: appHost.workspace.registry,
      onStatusChange: setExternalImportStatus,
      getBaseTitle: () => appHost.actions.translate("app.title"),
      getPendingTitlePrefix: () => appHost.actions.translate("app.pendingBlueprintTitlePrefix"),
    });
    externalImporterRef.current = importer;
    const disposeLocaleTitleReaction = reaction(
      () => appHost.state.settings.locale,
      () => {
        importer.syncDocumentTitle();
      },
    );
    const unregisterExternalUrlHandler = registerExternalUrlHandler(importer.handleUrl);
    const launchReceiver = createAppStandaloneLaunchReceiver();
    return () => {
      disposeLocaleTitleReaction();
      launchReceiver.dispose();
      unregisterExternalUrlHandler();
      importer.dispose();
      if (externalImporterRef.current === importer) {
        externalImporterRef.current = null;
      }
      setExternalImportStatus({ state: "idle" });
    };
  }, [appHost]);

  useEffect(() => pwaController.bindDeviceAudio(() => appHost.internalState.settings.gamePlayDeviceAudio), [appHost, pwaController]);

  useEffect(() => {
    migrationController.initialize();
  }, [migrationController]);

  useEffect(() => {
    const editor = appHost.workspace.editor;
    if (editor === null) return;
    return appHost.portPriorityDefaults.bind(editor);
  }, [appHost]);

// AI-REMOVED 2026-09-25:
// Reason: 停用期间配置覆盖由文档管理边界维护，不再修改 App 关系表。
// Trigger: REQ-038 文档权威与 Editor 统一生命周期。
// Evidence: 建链、入口断开与后台出口历史已接入 Editor。
// Replacement: src/editor/dark-pipe-link-lifecycle.ts。
// Risk: 旧资产迁移与关闭模式编辑需要回归。
// Human Review: Required
// Original code:
//   useEffect(() => {
//     const editor = appHost.workspace.editor;
//     if (editor === null) return;
//     return appHost.regionalSettings.bindInactiveDarkPipeLinkEdits(
//       editor,
//       () => appHost.state.settings.regionalMultiBaseEnabled,
//     );
//   }, [appHost]);


  useEffect(() => {
    const editor = appHost.workspace.editor;
    if (editor === null) return;
    let currentBaseId = editor.document.getSnapshot().baseId;
    const { runtime, workbench } = appHost.internalState;
    const syncWorkbenchSurface = action(() => {
      const { workspace } = appHost;
      if (runtime.activePanel !== null && !supportsPanel(workspace, runtime.activePanel)) runtime.activePanel = "base";
      if (!supportsDialog(workspace, "toolbox", "production-planning")) runtime.productionPlanningNewSessionRequested = false;
      if (!supportsDialog(workspace, "toolbox", workbench.dialogState.toolbox.activeTab)) {
        workbench.dialogState.toolbox.activeTab = "item-encyclopedia";
      }
      if (!supportsDialog(workspace, "help", workbench.dialogState.help.activeTab)) {
        workbench.dialogState.help.activeTab = "shortcuts";
      }
      for (const dialogKey of ["timeline", "warehouse-stats", "save-blueprint"] as const) {
        if (workbench.dialogState[dialogKey].visible && !supportsDialog(workspace, dialogKey)) {
          appHost.internalActions.closeDialog(dialogKey);
        }
      }
    });
    syncWorkbenchSurface();
    return editor.document.subscribe((document) => {
      if (document.baseId === currentBaseId) return;
      const bases = appHost.workspace.registry.baseDefinitions;
      const previous = bases.find((base) => base.id === currentBaseId);
      const next = bases.find((base) => base.id === document.baseId);
      if (!previous || !next || !isRegionalMember(next, previous)) {
        runInAction(() => { workbench.dialogState.timeline.visible = false; });
      }
      if (resolveIndustrialModeForBase(bases, currentBaseId) !== resolveIndustrialModeForBase(bases, document.baseId)) {
        appHost.encyclopediaPicker.cancel();
        appHost.recipePicker.cancel();
      }
      const canvas = appHost.mainCanvas;
      const { singlePlacementDeviceId, singlePlacementPointerMode } = canvas.state.runtime;
      const placementDefinition = singlePlacementDeviceId === null ? null
        : canvas.registry.queries.findEntityDefinition(singlePlacementDeviceId);
      const keepMousePlacement = canvas.state.activeTool === "single-placement" && singlePlacementPointerMode === "mouse"
        && canvas.getOperationAvailability("confirm-placement").supported && placementDefinition != null
        && canPlaceEntityDefinitionInCurrentBase(canvas, placementDefinition);
      canvas.resetDocumentInteraction(keepMousePlacement);
      currentBaseId = document.baseId;
      syncWorkbenchSurface();
      const selection = canvas.state.toolInfo.darkPipeLink;
      if (selection === null) return;

      const sourceBase = appHost.workspace.registry.baseDefinitions.find(
        (base) => base.id === selection.sourceBaseId,
      );
      const targetBase = appHost.workspace.registry.baseDefinitions.find(
        (base) => base.id === document.baseId,
      );
      if (
        !canvas.getOperationAvailability("configure-device").supported
        || sourceBase === undefined
        || targetBase === undefined
        || (sourceBase.id !== targetBase.id && (
          !appHost.state.settings.regionalMultiBaseEnabled
          || appHost.workspace.simulation?.engineKind !== "factorio-dense"
          || !isRegionalMember(targetBase, sourceBase)
        ))
      ) {
        appHost.internalActions.setActiveTool("select");
        return;
      }

      const sourceEntity = document.entities[selection.sourceEntityId];
      if (document.baseId === selection.sourceBaseId && sourceEntity === undefined) {
        appHost.internalActions.setActiveTool("select");
        return;
      }
      const candidateEntityIds = sourceEntity !== undefined && document.baseId === selection.sourceBaseId
        ? listDarkPipeLinkCandidateEntityIds({ document, sourceEntity })
        : document.entityOrder.filter((entityId) => {
            const entity = document.entities[entityId];
            return entity !== undefined
              && resolveDarkPipeRole(entity.definitionId) === (selection.sourceRole === "inlet" ? "outlet" : "inlet")
              && findDarkPipeSlotLinkForEntity(document, entityId) === null
              && findRegionalDarkPipeLinkForEndpoint(editor.queries.getRegionalDarkPipeLinks(), { baseId: document.baseId, entityId }) === null;
          });
      runInAction(() => {
        appHost.mainCanvas.state.toolInfo.darkPipeLink = { ...selection, candidateEntityIds };
      });
    });
  }, [appHost]);

  useEffect(() => {
    const telemetryController = createAppTelemetryController({
      readScreenProfile: () => appHost.state.screenProfile,
    });

    return () => {
      telemetryController.dispose();
    };
  }, [appHost]);

  // 版本检测：新版本自动弹出帮助对话框并切换到"版本更新"tab
  // AI-CORRECTION 2026-07-06: 现在必须同时满足版本变更与当前版本存在新的 changelog 条目，才自动弹出。
  useEffect(() => {
    const currentVersionText = (window as { __APP_VERSION__?: string }).__APP_VERSION__;

    if (currentVersionText === undefined || currentVersionText === "0.0.0-dev") {
      return;
    }

    const currentVersion = normalizeChangelogVersionText(currentVersionText);

    if (currentVersion === null) {
      return;
    }

    const currentVersionKey = currentVersion;
    let lastReadState: ChangelogReadState | null;

    try {
      lastReadState = readChangelogReadState();
    } catch {
      return;
    }

    let cancelled = false;

    async function checkChangelogAnnouncement() {
      try {
        const entries = await loadChangelogIndexEntries();

        if (cancelled) {
          return;
        }

        const currentChangelogKey = resolveCurrentVersionChangelogKey(entries, currentVersionText);

        if (currentChangelogKey === null) {
          return;
        }

        const versionChanged = lastReadState?.version !== currentVersionKey;
        const changelogChanged = lastReadState?.changelogKey !== currentChangelogKey;

        if (!versionChanged || !changelogChanged) {
          return;
        }

        // 记录已读版本
        try {
          writeChangelogReadState({
            version: currentVersionKey,
            changelogKey: currentChangelogKey,
          });
        } catch {
          // 静默忽略
        }

        if (screenProfile.deviceClass !== "mobile") {
          // 计算 80% 屏幕宽高
          const width = Math.floor(window.innerWidth * 0.8);
          const height = Math.floor(window.innerHeight * 0.8);

          appHost.internalActions.setDialogSize("help", width, height);
        }

        appHost.internalActions.setDialogTab("help", "version");
        appHost.internalActions.openDialog("help");
      } catch {
        // 更新日志索引不可用时不自动弹出，避免误判为已读。
      }
    }

    void checkChangelogAnnouncement();

    return () => {
      cancelled = true;
    };
  }, [appHost, screenProfile.deviceClass]);

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const handleViewportChange = () => {
      appHost.internalActions.setScreenProfile(resolveScreenProfileFromWindow());
    };

    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("orientationchange", handleViewportChange);
    handleViewportChange();

    return () => {
      window.removeEventListener("resize", handleViewportChange);
      window.removeEventListener("orientationchange", handleViewportChange);
    };
  }, [appHost]);

  // AI-REMOVED 2026-08-08:
  // Reason: Workbench 不再安装或清空主线程内存日志捕获器，日志运行时在 main.tsx 按应用生命周期初始化。
  // Trigger: ST2-RQ-009 要求刷新后保留日志，并删除 captureEnabled 冗余状态。
  // Evidence: debug-log-store.ts 已完整归档；DebugLogDialog 改为查询 SharedWorker。
  // Replacement: initializeDebugLogging() 与 publishDebugModeEnabled()。
  // Risk: Low；Workbench 单独挂载时不创建 Collector，只同步设置镜像和 logger 级别。
  // Human Review: Required
  //
  // Original code:
  // useEffect(() => {
  //   const disposeDebugLogCapture = installDebugLogCapture();
  //   clearDebugLogEntries();
  //   return () => {
  //     setDebugLogCaptureEnabled(false);
  //     setLogLevel(DEFAULT_WORKBENCH_LOG_LEVEL);
  //     disposeDebugLogCapture();
  //   };
  // }, []);

  useEffect(() => {
    publishDebugModeEnabled(appHost.state.settings.debugMode);
    if (!appHost.state.settings.debugMode) {
      setLogLevel(DEFAULT_WORKBENCH_LOG_LEVEL);
      if (appHost.internalState.workbench.dialogState["debug-log"]?.visible) {
        appHost.internalActions.closeDialog("debug-log");
      }
      return;
    }

    setLogLevel("debug", { announce: true });

    // 调试模式刚启用时重放一次初始 profile，确保它进入持久化日志。
    resetScreenProfileConsoleDiagnosticsForTest();
    resolveScreenProfileFromWindow();
  }, [appHost, appHost.state.settings.debugMode]);

  // AI-REMOVED 2026-08-23:
  // Reason: 旋转手机后的 effect 没有瞬时用户激活，自动请求全屏会被浏览器拒绝且违背按需提示原则。
  // Trigger: 用户要求仅在点击全屏按钮时提示，不主动打扰用户。
  // Evidence: Fullscreen API 要求请求由用户交互直接触发；现有 orientationchange 链路由 screenProfile effect 间接调用。
  // Replacement: 顶栏、悬浮入口和 MobilePortraitGate 中的 FullscreenToggleButton。
  // Risk: Low；手机转横屏后需要用户主动点击一次全屏按钮。
  // Human Review: Required
  //
  // Original code:
  // useEffect(() => {
  //   const previousScreenProfile = previousScreenProfileRef.current;
  //   previousScreenProfileRef.current = screenProfile;
  //
  //   if (!isMobilePortraitScreenProfile(previousScreenProfile)) {
  //     return;
  //   }
  //
  //   if (!isMobileLandscapeScreenProfile(screenProfile)) {
  //     return;
  //   }
  //
  //   if (resolveFullscreenState()) {
  //     return;
  //   }
  //
  //   requestDocumentFullscreen();
  // }, [screenProfile]);

  useEffect(() => {
    if (!hasVisibleDialogShell) {
      return;
    }

    appHost.gestureAdapter.handleBlur();
  }, [appHost, hasVisibleDialogShell]);

  useEffect(() => {

    const handleWindowKeyDown = (event: KeyboardEvent) => {

      const inspectorDialogState = appHost.internalState.workbench.dialogState.inspector;
      const isInspectorDialogVisible = inspectorDialogState?.visible === true;
      if (topLayerId !== null ? topLayerId !== "inspector" : hasVisibleDialogShell && !isInspectorDialogVisible) {
        return;
      }

      // AI-REMOVED 2026-08-30:
      // Reason: Inspector 不再在 DOM 入口按字符串特判 M/F；由 Route 的 inspector-dialog 作用域决定穿透。
      // Trigger: ST2-RQ-020 输入层与冲突系统统一。
      // Evidence: move.enter-selection、delete-selection.selection、move.delete-operation 显式声明该输入层。
      // Replacement: GestureActionRouter Shortcut Route scope
      // Risk: Low
      // Human Review: Required
      //
      // Original code:
      // const isMoveKey = appHost.internalActions.isShortcutFor("shortcut-move-selection", event.code, event.key);
      // const isDeleteKey = appHost.internalActions.isShortcutFor("shortcut-delete-device", event.code, event.key);
      // if (hasVisibleDialogShell && !(isInspectorDialogVisible && (isMoveKey || isDeleteKey))) return;

      if (isEditableKeyboardTarget(event)) {
        return;
      }

      if (appHost.gestureAdapter.handleKeyDown(event) && event.cancelable) {
        event.preventDefault();
        return;
      }

      // 即使 gesture module 未消费，只要匹配任意已配置快捷键就拦截浏览器默认行为
      // （例如 Ctrl+S 在非多选状态下仍应阻止浏览器保存网页对话框）
      // 订正（2026-08-30）：匹配范围收敛为当前输入层和 activeTool 中声明按键所有权的 Route。
      if (event.cancelable && appHost.gestureActionRouter.claimsBrowserDefaultForKeyboardEvent({
        type: "key down",
        code: event.code,
        key: event.key,
        keyCode: event.keyCode,
        modifiers: {
          ctrl: event.ctrlKey,
          shift: event.shiftKey,
          alt: event.altKey,
          meta: event.metaKey,
        },
        sourceEvent: event,
      })) {
        event.preventDefault();
      }
    };

    const handleWindowKeyUp = (event: KeyboardEvent) => {
      const inspectorDialogState = appHost.internalState.workbench.dialogState.inspector;
      if (topLayerId !== null ? topLayerId !== "inspector" : hasVisibleDialogShell && inspectorDialogState?.visible !== true) {
        return;
      }

      if (isEditableKeyboardTarget(event)) {
        return;
      }

      if (appHost.gestureAdapter.handleKeyUp(event) && event.cancelable) {
        event.preventDefault();
      }
    };

    window.addEventListener("keydown", handleWindowKeyDown);
    window.addEventListener("keyup", handleWindowKeyUp);

    return () => {
      window.removeEventListener("keydown", handleWindowKeyDown);
      window.removeEventListener("keyup", handleWindowKeyUp);
    };
  }, [appHost, hasVisibleDialogShell, topLayerId]);

  useEffect(() => {
    const prev = prevUseInspectorPanelRef.current;
    prevUseInspectorPanelRef.current = useInspectorPanel;

    if (useInspectorPanel) {
      if (inspectorDialogState.visible) {
        appHost.internalActions.closeDialog("inspector");
      }

      return;
    }

    if (rightDockOpen) {
      // 初始渲染时 rightDockOpen 默认 true，此时应保留选中以允许 auto-open inspector。
      // 用户主动关掉"使用面板"时，清除选中，避免"有选中但无 inspector"的中间态。
      appHost.internalActions.setRightDockOpen(false, { preserveSingleSelection: !prev });
    }
  }, [appHost, inspectorDialogState.visible, rightDockOpen, useInspectorPanel]);

  useEffect(() => {
    if (useInspectorPanel) {
      return;
    }

    if (shouldAutoOpenInspectorDialog) {
      if (!inspectorDialogState.visible) {
        appHost.internalActions.openDialog("inspector");
      }

      return;
    }

    if (!canKeepInspectorDialogOpen && inspectorDialogState.visible) {
      appHost.internalActions.closeDialog("inspector");
    }
  }, [
    appHost,
    canKeepInspectorDialogOpen,
    inspectorDialogState.visible,
    shouldAutoOpenInspectorDialog,
    useInspectorPanel,
  ]);


  const workbenchStyle = {
    ...resolveInCanvasThemeCssVariables(effectiveCanvasTheme),
    "--left-toolbar-width": isCompactLeftToolbar ? "51px" : "68px",
    "--left-toolbar-button-scale": isCompactLeftToolbar ? "0.75" : "1",
    "--left-dock-width": effectiveLeftDockOpen ? `${effectiveLeftDockWidth}px` : "0px",
    "--right-dock-width": showRightDock ? `${DEFAULT_RIGHT_DOCK_WIDTH}px` : "0px",
    "--top-bar-height": showFloatingTopBarControls ? "0px" : "48px",
    "--bottom-bar-height": showBottomStatusBar ? "28px" : "0px",
    "--toolbox-bottom-dock-height": `${bottomDockGridHeight}px`,
    "--canvas-bottom-obstruction-height": "calc(var(--bottom-bar-height, 28px) + var(--toolbox-bottom-dock-height, 0px))",
  } as CSSProperties;

  return (
    <div
      className={cm(styles, "workbench")}
      onAuxClick={preventNativeBrowserEvent}
      onContextMenu={preventNativeBrowserEvent}
      onDragStart={preventNativeBrowserEvent}
      onPointerDownCapture={preventMiddleMousePointerDownBrowserBehavior}
      style={workbenchStyle}
    >
      <OverlayStackProvider onTopLayerChange={setTopLayerId}>
        <TopBar
          appHost={appHost}
          isStandalone={pwaController.standalone}
          onFullscreenActionFailure={pwaController.openFullscreenNotice}
        />
        <LeftToolbar appHost={appHost} />
        <LeftDock appHost={appHost} hidden={!effectiveLeftDockOpen} />
        {effectiveLeftDockOpen
          && (appHost.internalState.runtime.activePanel ?? "placement") === "blueprint"
          && appHost.workspace.sync !== null ? (
            <SyncInitialSyncFeatureGate
              className="sync-initial-sync-feature-gate-left-dock"
              feature="blueprints"
              state={appHost.workspace.sync.state}
              translate={appHost.actions.translate}
            />
          ) : null}
        <CanvasPanel appHost={appHost} />
        <CanvasNotices
          state={appHost.mainCanvas.state.runtime}
          translate={appHost.actions.translate}
          screenProfile={appHost.state.screenProfile}
        />
        {externalImportStatus.state === "idle" ? null : (
          <div className={cm(styles, "external-blueprint-import-notice-layer")}>
            {externalImportStatus.state === "loading" ? (
              <section
                aria-live="polite"
                className={cm(styles, "external-blueprint-import-notice")}
                role="status"
              >
                <span className={cm(styles, "external-blueprint-import-message")}>
                  {appHost.state.settings.locale === "zh-CN"
                    ? "正在导入外部蓝图…"
                    : "Importing external blueprint..."}
                </span>
                <button
                  className={cm(styles, "external-blueprint-import-action")}
                  onClick={() => externalImporterRef.current?.cancelCurrent()}
                  type="button"
                >
                  {appHost.state.settings.locale === "zh-CN" ? "取消" : "Cancel"}
                </button>
              </section>
            ) : (
              <section
                className={cm(
                  styles,
                  "external-blueprint-import-notice external-blueprint-import-notice-error",
                )}
                role="alert"
              >
                <div className={cm(styles, "external-blueprint-import-copy")}>
                  <strong>
                    {appHost.state.settings.locale === "zh-CN"
                      ? "外部蓝图导入失败"
                      : "External blueprint import failed"}
                  </strong>
                  <span>{externalImportStatus.message}</span>
                </div>
                <button
                  className={cm(styles, "external-blueprint-import-action")}
                  onClick={() => externalImporterRef.current?.dismissError()}
                  type="button"
                >
                  {appHost.state.settings.locale === "zh-CN" ? "关闭" : "Dismiss"}
                </button>
              </section>
            )}
          </div>
        )}
        {/* AI-CORRECTION 2026-08-05: 折叠顶栏控件改为 CanvasPanel 的 sibling overlay，保持画布定位但隔离画布手势。 */}
        {showFloatingTopBarControls ? (
          <div className={cm(styles, "workbench-floating-top-bar-controls")}>
            <SimulationControlButton
              appHost={appHost}
              className={cm(styles, "workbench-floating-top-bar-button")}
            />
            <TimelineButton
              appHost={appHost}
              className={cm(styles, "workbench-floating-top-bar-button")}
            />
            <FullscreenToggleButton
              appHost={appHost}
              className={cm(
                styles,
                "workbench-floating-top-bar-button workbench-floating-fullscreen-button",
              )}
              isStandalone={pwaController.standalone}
              onFullscreenActionFailure={pwaController.openFullscreenNotice}
            />
            {useInspectorPanel && !rightDockOpen ? (
              <button
                aria-label={floatingOpenRightDockLabel}
                className={cm(
                  styles,
                  "workbench-floating-top-bar-button workbench-floating-right-dock-button",
                )}
                onClick={appHost.internalActions.toggleRightDock}
                title={floatingOpenRightDockLabel}
                type="button"
              >
                <span className={cm(styles, "top-bar-toggle-icon")}>
                  <WorkbenchIcon kind="panel-right-open" />
                </span>
                <span className={cm(styles, "sr-only")}>
                  {floatingOpenRightDockLabel}
                </span>
              </button>
            ) : null}
            <button
              aria-label={`${t("action.expand")} ${t("topBar.controls")}`}
              className={cm(
                styles,
                "workbench-floating-top-bar-button workbench-floating-top-bar-toggle",
              )}
              onClick={appHost.internalActions.toggleTopBarCollapsed}
              title={`${t("action.expand")} ${t("topBar.controls")}`}
              type="button"
            >
              <span className={cm(styles, "top-bar-toggle-icon")}>
                <WorkbenchIcon kind="panel-top-open" />
              </span>
              <span className={cm(styles, "sr-only")}>
                {`${t("action.expand")} ${t("topBar.controls")}`}
              </span>
            </button>
            {/* AI-REMOVED 2026-07-29:
                Reason: 保存提示迁移到折叠顶栏第二排的独立画布 overlay。
                Trigger: 用户要求第二排最右侧且不受 FPS 布局影响。
                Evidence: 原实现将提示放在第一排 floating controls 内。
                Replacement: CanvasPanel 内的 canvas-webdav-save-indicator-collapsed。
                Risk: Low。
                Human Review: Required

                Original code:
                {appHost.workspace.sync !== null ? (
                  <WebDavSaveIndicator
                    syncState={appHost.workspace.sync.state}
                    translate={appHost.actions.translate}
                  />
                ) : null} */}
          </div>
        ) : null}
        <OverlapEntityMenu appHost={appHost} />
        <QuickPlacePopup appHost={appHost} />
        <CanvasBottomLeftSecondaryToolbar
          appHost={appHost}
          offsetForFloatingTools={showCanvasBottomLeftToolbar}
        >
          {screenProfile.deviceClass === "desktop" && (
            <CanvasBaseMenu appHost={appHost} baseSwitch={baseSwitch} />
          )}
        </CanvasBottomLeftSecondaryToolbar>
        {showCanvasBottomLeftToolbar ? <CanvasBottomLeftToolbar appHost={appHost} /> : null}
        {canvasTopLeftCornerToolbar.visible && canvasTopLeftCornerToolbar.buttonIds.length > 0 ? (
          <CanvasTopLeftCornerToolbar
            canvas={appHost.mainCanvas}
            buttonIds={canvasTopLeftCornerToolbar.buttonIds}
            initialOffButtonIds={canvasTopLeftCornerToolbar.initialOffButtonIds}
            key={canvasTopLeftCornerToolbarKey}
          />
        ) : null}
        {canvasFloatingToolbar.visible && canvasFloatingToolbar.anchor !== null && canvasFloatingToolbar.buttonIds.length > 0 ? (
          <CanvasFloatingToolbar
            anchor={canvasFloatingToolbar.anchor}
            canvas={appHost.mainCanvas}
            buttonIds={canvasFloatingToolbar.buttonIds}
          />
        ) : null}
        {canvasRightDockToolbar.visible && canvasRightDockToolbar.items.length > 0 ? (
          <CanvasRightDockToolbar
            canvas={appHost.mainCanvas}
            items={canvasRightDockToolbar.items}
          />
        ) : null}
        {/* AI-REMOVED 2026-08-22:
            Reason: Workbench 改为传递逐项功能展示请求，不再传按钮数组和全局 mode。
            Trigger: 用户要求右侧工具列按项混排 button、shortcut 与 both。
            Evidence: CanvasRightDockToolbarProps 只接收 items。
            Replacement: 上方基于 canvasRightDockToolbar.items 的渲染分支。
            Risk: Low
            Human Review: Required

            Original code:
            {canvasRightDockToolbar.visible && canvasRightDockToolbar.buttonIds.length > 0 ? (
              <CanvasRightDockToolbar
                appHost={appHost}
                buttonIds={canvasRightDockToolbar.buttonIds}
                mode={canvasRightDockToolbar.mode}
              />
            ) : null}
        */}
        {showRightDock ? <RightDock appHost={appHost} /> : null}
        {showToolboxBottomDock ? <ToolboxBottomDock key={`toolbox-dock-${workbenchContent}`} appHost={appHost} /> : null}
        {showTimelineBottomDock ? <TimelineBottomDock appHost={appHost} /> : null}
        {showBottomStatusBar ? <BottomStatusBar appHost={appHost} /> : null}
        {appHost.state.settings.debugMode ? <DebugLogDialog appHost={appHost} /> : null}
        <BaseSelectDialog appHost={appHost} baseSwitch={baseSwitch} />
        <OverlayStackLayer kind="system" layerId="base-switch" visible={baseSwitch.isSubmitting}>
          {({ zIndex }) => (
            <div className={cm(styles, "base-switch-overlay")} style={{ zIndex }}>
              <div className={cm(styles, "base-switch-notice")} role="status">{t("workbench.base.switching")}</div>
            </div>
          )}
        </OverlayStackLayer>
        <BlueprintFolderDialog appHost={appHost} controller={appHost.blueprintFolderDialog} />
        <BlueprintPreviewDialog appHost={appHost} controller={appHost.blueprintPreview} />
        <InspectorDialog appHost={appHost} />
        <SaveBlueprintDialog appHost={appHost} />
        <ToolboxDialog key={`toolbox-dialog-${workbenchContent}`} appHost={appHost} />
        <BlueprintPlannerDialog appHost={appHost} />
        {supportsTimeline && <TimelineDialog appHost={appHost} />}
        <WarehouseStatsDialog appHost={appHost} />
        <EncyclopediaPickerDialog appHost={appHost} />
        <RecipePickerDialog appHost={appHost} />
        <HelpDialog appHost={appHost} />
        <FeedbackDialog appHost={appHost} />
        <SettingsDialog
          appHost={appHost}
          controller={settingsDialog}
          migrationController={migrationController}
          pwaController={pwaController}
        />
        <V2MigrationDialog appHost={appHost} controller={migrationController} />
        <PwaGateway appHost={appHost} pwaController={pwaController} />
        {appHost.workspace.sync === null ? null : (
          <SyncInitialSyncGate
            sync={appHost.workspace.sync}
            translate={appHost.actions.translate}
          />
        )}
        {appHost.workspace.sync === null ? null : (
          <SyncConflictDialog
            appHost={appHost}
            compactMobileLayout={appHost.state.screenProfile.deviceClass !== "desktop"}
            onStopSync={() => {
              if (readOrangeCloudAccount().modeEnabled) {
                setOrangeCloudSyncEnabled(false);
                reportOrangeCloudError("已在处理冲突时停用酸橙云同步。");
              } else {
                requestSyncProvider("none");
                appHost.workspace.sync?.actions.updateSettings({});
              }
            }}
            sync={appHost.workspace.sync}
            t={appHost.actions.translate}
          />
        )}
        {showMobilePortraitGate ? (
          <MobilePortraitGate
            appHost={appHost}
            isStandalone={pwaController.standalone}
            onFullscreenActionFailure={pwaController.openFullscreenNotice}
          />
        ) : null}
      </OverlayStackProvider>
    </div>
  );
});

function isAnyDialogShellVisible(
  appHost: AppHost,
  options: { showTimelineBottomDock: boolean; showToolboxBottomDock: boolean },
): boolean {
  return Object.entries(appHost.internalState.workbench.dialogState).some(
    ([dialogKey, dialogState]) => {
      if (dialogKey === "debug-log" && !appHost.state.settings.debugMode) {
        return false;
      }

      if (dialogKey === "toolbox" && options.showToolboxBottomDock) {
        return false;
      }

      if (dialogKey === "timeline" && options.showTimelineBottomDock) {
        return false;
      }

      return dialogState?.visible === true;
    },
  )
    || appHost.encyclopediaPicker.dialogState.visible
    || appHost.recipePicker.dialogState.visible
    || appHost.blueprintFolderDialog.dialogState.visible
    || appHost.blueprintPreview.dialogState.visible
    || appHost.blueprintPlannerDialog.dialogState.visible;
}

function isEditableKeyboardTarget(event: KeyboardEvent): boolean {
  const target = event.target as HTMLElement | null;
  if (!target) {
    return false;
  }

  const tagName = target.tagName?.toLowerCase() ?? '';

  if (tagName === 'input' || tagName === 'textarea') {
    return true;
  }

  if ((target as HTMLElement).isContentEditable === true) {
    return true;
  }

  if (typeof (target as HTMLElement).closest === 'function') {
    return (target as HTMLElement).closest(
      "input, textarea, [contenteditable=''], [contenteditable='true'], [contenteditable='plaintext-only']",
    ) !== null;
  }

  return false;
}
