import { BLUEPRINT_STYLE_SETTINGS } from "@/shared/blueprint-style-settings";
// AI-REMOVED 2026-10-09:
// Reason: 迁移只在页面启动执行，运行期通过刷新重建工作台。
// Trigger: 用户要求迁移仅做 JSON 转换，移除仿真验收与运行态恢复。
// Evidence: REQ-041 启动、输入采纳与任务恢复调用链。
// Replacement: None
// Risk: 运行中接收旧数据将刷新页面，仿真保持停止。
// Human Review: Required
// Original code:
// import { pausePlannerStorageForMigration, refreshPlannerStorageAfterMigration } from "../shell";
import { reaction, runInAction } from "mobx";
import { waitForOrangeLocalCopy } from "@/shared/storage/orange-cloud-business-access";
import { readOrangeCloudAccount, reportOrangeCloudError, subscribeToOrangeCloudAccount } from "@/shared/storage/orange-cloud-account";
import { isDataMigrationFrozen } from "@/shared/data-migration";
import { reportStorageFailure, runStorageEffect } from "@/shared/storage/storage-failure";
import { getBrowserStoragePersistenceStatus, requestBrowserStoragePersistence } from "@/shared/storage/browser-storage-persistence";
import { subscribeToStorageChanges } from "@/shared/storage/storage-change-event";

import { isLegacyModuleBalancingId, createModuleBalancingId } from "../shell/module-balancing/module-balancing-model";
import {
  migrateModuleBalancingCustomModuleIconItemIds,
  MODULE_BALANCING_CUSTOM_MODULE_SCHEMA_VERSION,
} from "@/app/module-balancing-schema";
import { migrateBlueprintDeviceReference } from "@/shared/blueprint-device-id-migration";
import {
  FORCE_FLATTEN_BLUEPRINT_VERSION_DEBUG_OPTION_ENABLED,
  publishForceFlattenBlueprintVersionEnabled,
} from "@/shared/logging/debug-mode-runtime";
import { normalizeSelectedActivityIds } from "@/shared/registry/activity-availability";
import { readFromLocalStorage, saveToLocalStorage } from "@/shared/storage";
import {
  loadModuleBalancingState,
  saveModuleBalancingState,
} from "@/app/storage/module-balancing-storage";

import type { AppHost } from "../host/app-host";
import type {
  AppSettingsReadWrite,
  DialogStateMapReadWrite,
  DialogStateReadWrite,
  ModuleBalancingCanvasReadWrite,
  ModuleBalancingCustomModuleReadWrite,
  ModuleBalancingFolderReadWrite,
  ModuleBalancingIOPortReadWrite,
  ModuleBalancingLibraryUiStateReadWrite,
  ModuleBalancingStageModuleEntryReadWrite,
  ModuleBalancingStageReadWrite,
  ModuleBalancingStateReadWrite,
  ToolboxStateReadWrite,
  ToolboxWikiStateReadWrite,
  WorkbenchStateReadWrite,
} from "./state-impl";
import {
  clampLeftDockWidth,
  clampTimelineBottomDockHeight,
  clampToolboxBottomDockHeight,
  createDefaultDialogStateForKey,
  createDefaultModuleBalancingLibraryUiState,
  createDefaultModuleBalancingState,
  createDefaultToolboxWikiOpenedPage,
  DIALOG_KEYS,
  isRightDockTabId,
  isTimelineDockPreference,
  isToolboxDockPreference,
  isToolboxWikiDesktopCategory,
  isToolboxWikiMobileFilterOption,
  TOOLBOX_WIKI_MOBILE_FILTER_OPTION_IDS,
} from "./state-impl";

export const APP_SETTINGS_LOCAL_STORAGE_KEY = "v3-app-settings";
export const WORKBENCH_STATE_LOCAL_STORAGE_KEY = "v3-workbench-state";

// AI-REMOVED 2026-10-09:
// Reason: 迁移只在页面启动执行，运行期通过刷新重建工作台。
// Trigger: 用户要求迁移仅做 JSON 转换，移除仿真验收与运行态恢复。
// Evidence: REQ-041 启动、输入采纳与任务恢复调用链。
// Replacement: 页面刷新重新装配持久化
// Risk: 运行中接收旧数据将刷新页面，仿真保持停止。
// Human Review: Required
// Original code:
// const migrationLifecycles = new WeakMap<AppHost, { pause: () => Promise<void>; refresh: () => Promise<void> }>();
// export async function pauseAppStorageForMigration(host: AppHost): Promise<void> { await migrationLifecycles.get(host)?.pause(); }
// export async function refreshAppStorageAfterMigration(host: AppHost): Promise<void> { await migrationLifecycles.get(host)?.refresh(); }
const moduleWrites = new WeakMap<AppHost, Promise<void>>();
const applyingModuleCopies = new WeakSet<AppHost>();

export function waitForModuleBalancingSave(host: AppHost): Promise<void> {
  return moduleWrites.get(host) ?? Promise.resolve();
}

export function applyStoredModuleBalancingState(host: AppHost, next: ModuleBalancingStateReadWrite): void {
  applyingModuleCopies.add(host);
  try { runInAction(() => { host.internalState.workbench.toolbox.moduleBalancing = next; }); }
  finally { applyingModuleCopies.delete(host); }
}

export function hookLocalstorage(appHost: AppHost): () => void {
  let disposed = false;
  let showedBlueprintBackupReminder = false;
  let moduleBalancingHydrated = false;
  let moduleBalancingWriteQueue = Promise.resolve();
// AI-REMOVED 2026-10-09:
// Reason: 迁移只在页面启动执行，运行期通过刷新重建工作台。
// Trigger: 用户要求迁移仅做 JSON 转换，移除仿真验收与运行态恢复。
// Evidence: REQ-041 启动、输入采纳与任务恢复调用链。
// Replacement: reportStorageFailure
// Risk: 运行中接收旧数据将刷新页面，仿真保持停止。
// Human Review: Required
// Original code:
//   let writeError: unknown = null;
  const persistModuleBalancing = (previous?: ModuleBalancingStateReadWrite, restoring = false): void => {
    if (disposed || !moduleBalancingHydrated || applyingModuleCopies.has(appHost) || isDataMigrationFrozen()) return;
    // 排队前冻结数据，避免异步读取期间收到后续编辑，旧任务写入新的可变对象。
    const snapshot = JSON.parse(JSON.stringify(appHost.internalState.workbench.toolbox.moduleBalancing)) as ModuleBalancingStateReadWrite;
    const account = readOrangeCloudAccount();
    const task = moduleBalancingWriteQueue.then(async () => {
      const now = readOrangeCloudAccount();
      if (account.sessionId !== now.sessionId || account.canSync !== now.canSync) throw new Error("酸橙云同步状态已变更。");
      await saveModuleBalancingState(snapshot, restoring ? { origin: "remote-sync" } : {}, previous);
    });
    moduleWrites.set(appHost, task);
    moduleBalancingWriteQueue = task.catch(error => {
      if (account.canSync) reportOrangeCloudError(error instanceof Error ? error.message : String(error));
      else reportStorageFailure("module-balancing", error);
    });
  };
  const persistedAppSettings = readFromLocalStorage<AppSettingsReadWrite>(
    APP_SETTINGS_LOCAL_STORAGE_KEY,
  );
  const persistedWorkbenchState = readFromLocalStorage<unknown>(
    WORKBENCH_STATE_LOCAL_STORAGE_KEY,
  );

  if (persistedAppSettings !== null) {
    const normalizedAppSettings = normalizePersistedAppSettings(
      persistedAppSettings,
      appHost.internalState.settings,
    );
    runInAction(() => {
      Object.assign(
        appHost.internalState.settings,
        normalizedAppSettings,
      );
    });
    if (!FORCE_FLATTEN_BLUEPRINT_VERSION_DEBUG_OPTION_ENABLED
      && persistedAppSettings.debugForceFlattenBlueprintVersion === true) {
      saveToLocalStorage<AppSettingsReadWrite>(
        APP_SETTINGS_LOCAL_STORAGE_KEY,
        normalizedAppSettings,
      );
    }
  }

  if (persistedWorkbenchState !== null) {
    runInAction(() => {
      const restored = normalizePersistedWorkbenchState(
        persistedWorkbenchState,
        appHost.internalState.workbench,
      );
      console.debug(
        `[DialogOffset] restore workbench ← localStorage → toolbox: visible=${restored.dialogState.toolbox.visible} maximized=${restored.dialogState.toolbox.maximized} offset=(${restored.dialogState.toolbox.offsetX}, ${restored.dialogState.toolbox.offsetY}) size=(${restored.dialogState.toolbox.width}, ${restored.dialogState.toolbox.height})`,
      );
      Object.assign(
        appHost.internalState.workbench,
        restored,
      );
    });
  }

  let accountAtLoad = readOrangeCloudAccount();
  let cloudSessionUsed = accountAtLoad.canSync;
  let moduleReadVersion = 0;
  const stopAccount = subscribeToOrangeCloudAccount(() => {
    const next = readOrangeCloudAccount();
    cloudSessionUsed ||= next.canSync;
    if (next.sessionId === accountAtLoad.sessionId && next.canSync === accountAtLoad.canSync) return;
    accountAtLoad = next;
    const generation = ++moduleReadVersion;
    const atStart = JSON.stringify(appHost.internalState.workbench.toolbox.moduleBalancing);
    void Promise.resolve().then(async () => {
      // 账号变化广播完成后，SyncHost 已登记这次停用对应的本机副本恢复。
      if (!next.canSync) await waitForOrangeLocalCopy();
      return loadModuleBalancingState();
    }).then(stored => {
      if (!disposed && generation === moduleReadVersion &&
          atStart === JSON.stringify(appHost.internalState.workbench.toolbox.moduleBalancing)) {
        const fallback = createDefaultModuleBalancingState();
        applyStoredModuleBalancingState(appHost, stored ?? (next.canSync ? { ...fallback, canvases: [], activeCanvasId: null } : fallback));
      }
    }).catch(error => { if (!disposed && generation === moduleReadVersion) reportStorageFailure("module-balancing load", error); });
  });
  const moduleBalancingHydrationBaseline = JSON.stringify(appHost.internalState.workbench.toolbox.moduleBalancing);
  void Promise.resolve().then(async () => {
    if (!readOrangeCloudAccount().canSync) await waitForOrangeLocalCopy();
    return loadModuleBalancingState();
  }).then((persistedModuleBalancingState) => {
    if (disposed) return;
    moduleBalancingHydrated = true;
    const currentModuleBalancingState = appHost.internalState.workbench.toolbox.moduleBalancing;
    if (JSON.stringify(currentModuleBalancingState) !== moduleBalancingHydrationBaseline) {
      persistModuleBalancing();
      return;
    }

    if (persistedModuleBalancingState !== null) {
      applyStoredModuleBalancingState(appHost, persistedModuleBalancingState);
      return;
    }

    const legacyModules = isRecord(persistedWorkbenchState) && isRecord(persistedWorkbenchState.toolbox)
      && isRecord(persistedWorkbenchState.toolbox.moduleBalancing);
    if (readOrangeCloudAccount().canSync && !legacyModules) {
      applyStoredModuleBalancingState(appHost, { ...createDefaultModuleBalancingState(), canvases: [], activeCanvasId: null });
    } else persistModuleBalancing(undefined, true);
  }).catch(error => {
// AI-REMOVED 2026-10-09:
// Reason: 迁移只在页面启动执行，运行期通过刷新重建工作台。
// Trigger: 用户要求迁移仅做 JSON 转换，移除仿真验收与运行态恢复。
// Evidence: REQ-041 启动、输入采纳与任务恢复调用链。
// Replacement: reportStorageFailure
// Risk: 运行中接收旧数据将刷新页面，仿真保持停止。
// Human Review: Required
// Original code:
//     writeError = error;
    moduleBalancingHydrated = false;
    if (!disposed) reportStorageFailure("module-balancing load", error);
  });

  const disposeWorkbenchReaction = reaction(
    () => {
      const workbench = appHost.internalState.workbench;
      if (!cloudSessionUsed) return JSON.stringify(workbench);
      // 工作台偏好不是账号隔离的草稿存储，已确认模块保存在业务 IndexedDB 中。
      const { moduleBalancing: _modules, ...toolbox } = workbench.toolbox;
      return JSON.stringify({ ...workbench, toolbox });
    },
    serialized => {
      if (isDataMigrationFrozen()) return;
      const toolboxState = appHost.internalState.workbench.dialogState.toolbox;
      console.debug(
        `[DialogOffset] persist workbench → toolbox: visible=${toolboxState.visible} maximized=${toolboxState.maximized} offset=(${toolboxState.offsetX}, ${toolboxState.offsetY}) size=(${toolboxState.width}, ${toolboxState.height})`,
      );
      runStorageEffect("workbench", () => saveToLocalStorage<WorkbenchStateReadWrite>(
        WORKBENCH_STATE_LOCAL_STORAGE_KEY,
        appHost.internalState.workbench,
        { serialize: () => serialized },
      ));
    },
  );
  const disposeAppSettingsReaction = reaction(
    () => JSON.stringify(appHost.internalState.settings),
    () => {
      if (isDataMigrationFrozen()) return;
      runStorageEffect("app-settings", () => saveToLocalStorage<AppSettingsReadWrite>(
        APP_SETTINGS_LOCAL_STORAGE_KEY,
        appHost.internalState.settings,
      ));
    },
  );
  const disposeForceFlattenBlueprintVersionReaction = reaction(
    () => [
      appHost.internalState.settings.debugMode,
      appHost.internalState.settings.debugForceFlattenBlueprintVersion,
    ] as const,
    ([debugMode, forceFlattenBlueprintVersion]) => {
      if (!FORCE_FLATTEN_BLUEPRINT_VERSION_DEBUG_OPTION_ENABLED
        && forceFlattenBlueprintVersion) {
        runInAction(() => {
          appHost.internalState.settings.debugForceFlattenBlueprintVersion = false;
        });
      }
      publishForceFlattenBlueprintVersionEnabled(
        FORCE_FLATTEN_BLUEPRINT_VERSION_DEBUG_OPTION_ENABLED
          && debugMode
          && forceFlattenBlueprintVersion,
      );
    },
    { fireImmediately: true },
  );
  const disposeModuleBalancingReaction = reaction(
    () => JSON.stringify(appHost.internalState.workbench.toolbox.moduleBalancing),
    (_next, previous) => {
      persistModuleBalancing(JSON.parse(previous) as ModuleBalancingStateReadWrite);
    },
  );
  const storageProtectionReady = requestBrowserStoragePersistence("automatic");
  const stopBlueprintStorage = subscribeToStorageChanges((event) => {
    // 移入酸橙云后移除本地原件也会广播变更，只在仍有本地记录时申请。
    // 订正（2026-12-16）：根据提交后广播的 put 确认本地写入，无需回读蓝图。
    // 订正（2026-12-16）：正式工作台启动时统一申请；本地写入通知仅触发备份提醒。
    if (event.assetType !== "blueprint" || event.origin !== "local" || event.operation !== "put"
      || showedBlueprintBackupReminder || getBrowserStoragePersistenceStatus() === "protected") return;

    void storageProtectionReady.then(() => {
      if (getBrowserStoragePersistenceStatus() === "protected" || disposed || showedBlueprintBackupReminder
        || appHost.internalState.runtime.activePanel === "blueprint") return;

      showedBlueprintBackupReminder = true;
      appHost.internalActions.showCanvasToast("canvas.blueprintStorageBackup");
    });
  });

// AI-REMOVED 2026-10-09:
// Reason: 迁移只在页面启动执行，运行期通过刷新重建工作台。
// Trigger: 用户要求迁移仅做 JSON 转换，移除仿真验收与运行态恢复。
// Evidence: REQ-041 启动、输入采纳与任务恢复调用链。
// Replacement: 页面刷新
// Risk: 运行中接收旧数据将刷新页面，仿真保持停止。
// Human Review: Required
// Original code:
//   migrationLifecycles.set(appHost, {
//     pause: async () => {
//       await hydration; await moduleBalancingWriteQueue;
//       await appHost.regionalSettings.flushForMigration();
//       await pausePlannerStorageForMigration();
//       if (writeError !== null) throw writeError;
//     },
//     refresh: async () => {
//       const settings = readFromLocalStorage<AppSettingsReadWrite>(APP_SETTINGS_LOCAL_STORAGE_KEY);
//       const workbench = readFromLocalStorage<unknown>(WORKBENCH_STATE_LOCAL_STORAGE_KEY);
//       const modules = await loadModuleBalancingState();
//       runInAction(() => {
//         if (settings !== null) Object.assign(appHost.internalState.settings, normalizePersistedAppSettings(settings, appHost.internalState.settings));
//         if (workbench !== null) Object.assign(appHost.internalState.workbench, normalizePersistedWorkbenchState(workbench, appHost.internalState.workbench));
//         if (modules !== null) appHost.internalState.workbench.toolbox.moduleBalancing = modules;
//       });
//       await appHost.regionalSettings.hydrate();
//       await refreshPlannerStorageAfterMigration();
//     },
//   });
  return () => {
// AI-REMOVED 2026-10-09:
// Reason: 迁移只在页面启动执行，运行期通过刷新重建工作台。
// Trigger: 用户要求迁移仅做 JSON 转换，移除仿真验收与运行态恢复。
// Evidence: REQ-041 启动、输入采纳与任务恢复调用链。
// Replacement: None
// Risk: 运行中接收旧数据将刷新页面，仿真保持停止。
// Human Review: Required
// Original code:
//     migrationLifecycles.delete(appHost);
    disposed = true;
    stopBlueprintStorage();
    stopAccount();
    disposeWorkbenchReaction();
    disposeAppSettingsReaction();
    disposeForceFlattenBlueprintVersionReaction();
    disposeModuleBalancingReaction();
    publishForceFlattenBlueprintVersionEnabled(false);
  };
}

export function normalizePersistedAppSettings(
  persistedAppSettings: AppSettingsReadWrite,
  fallback: AppSettingsReadWrite,
): AppSettingsReadWrite {
  const gameUseBlueprintStyleDeviceImages =
    typeof persistedAppSettings.gameUseBlueprintStyleDeviceImages === "boolean"
      ? persistedAppSettings.gameUseBlueprintStyleDeviceImages
      : fallback.gameUseBlueprintStyleDeviceImages;
  const gameShowDeviceNames = typeof persistedAppSettings.gameShowDeviceNames === "boolean"
    ? persistedAppSettings.gameShowDeviceNames
    : fallback.gameShowDeviceNames;
  const gameShowDeviceIcons = gameUseBlueprintStyleDeviceImages
    ? BLUEPRINT_STYLE_SETTINGS.gameShowDeviceIcons
    : typeof persistedAppSettings.gameShowDeviceIcons === "boolean"
      ? persistedAppSettings.gameShowDeviceIcons
      : fallback.gameShowDeviceIcons;

  return {
    locale: persistedAppSettings.locale === "zh-CN" || persistedAppSettings.locale === "en-US"
      ? persistedAppSettings.locale
      : fallback.locale,
    themeId: persistedAppSettings.themeId === "ayu-light" || persistedAppSettings.themeId === "ayu-dark"
      ? persistedAppSettings.themeId
      : fallback.themeId,
    // AI-REMOVED 2026-09-10:
    // Reason: 操作模式总开关已废弃，不再保留关闭分支
    // Trigger: 用户要求彻底移除 hypergryphOperationMode。
    // Evidence: 总开关入口已隐藏；手势路由器无 when 时默认启用。
    // Replacement: normalizePersistedAppSettings 的剩余字段白名单
    // Risk: 历史 false 设置统一使用当前操作行为。
    // Human Review: Required
    //
    // Original code:
    // hypergryphOperationMode: typeof persistedAppSettings.hypergryphOperationMode === "boolean"
    //   ? persistedAppSettings.hypergryphOperationMode
    //   : fallback.hypergryphOperationMode,
    hypergryphImmediateMove: typeof persistedAppSettings.hypergryphImmediateMove === "boolean"
      ? persistedAppSettings.hypergryphImmediateMove
      : fallback.hypergryphImmediateMove,
    hypergryphCopyWhileMoving:
      typeof persistedAppSettings.hypergryphCopyWhileMoving === "boolean"
        ? persistedAppSettings.hypergryphCopyWhileMoving
        : fallback.hypergryphCopyWhileMoving,
    hypergryphImmediateMarquee: typeof persistedAppSettings.hypergryphImmediateMarquee === "boolean"
      ? persistedAppSettings.hypergryphImmediateMarquee
      : fallback.hypergryphImmediateMarquee,
    blueprintPlacementDefaultContinuous:
      typeof persistedAppSettings.blueprintPlacementDefaultContinuous === "boolean"
        ? persistedAppSettings.blueprintPlacementDefaultContinuous
        : fallback.blueprintPlacementDefaultContinuous,
    hypergryphAllowEmptyLogisticsEndpoints:
      typeof persistedAppSettings.hypergryphAllowEmptyLogisticsEndpoints === "boolean"
        ? persistedAppSettings.hypergryphAllowEmptyLogisticsEndpoints
        : fallback.hypergryphAllowEmptyLogisticsEndpoints,
    hypergryphAutoCreateSplittersAndConvergers:
      typeof persistedAppSettings.hypergryphAutoCreateSplittersAndConvergers === "boolean"
        ? persistedAppSettings.hypergryphAutoCreateSplittersAndConvergers
        : fallback.hypergryphAutoCreateSplittersAndConvergers,
    quickPlaceEnabled: typeof persistedAppSettings.quickPlaceEnabled === "boolean"
      ? persistedAppSettings.quickPlaceEnabled
      : fallback.quickPlaceEnabled,
    invertWheelZoom: typeof persistedAppSettings.invertWheelZoom === "boolean"
      ? persistedAppSettings.invertWheelZoom
      : fallback.invertWheelZoom,
    hypergryphSelectionRightDockSync:
      typeof persistedAppSettings.hypergryphSelectionRightDockSync === "boolean"
        ? persistedAppSettings.hypergryphSelectionRightDockSync
        : fallback.hypergryphSelectionRightDockSync,
    hypergryphInspectorOpenOnSecondClick:
      typeof persistedAppSettings.hypergryphInspectorOpenOnSecondClick === "boolean"
        ? persistedAppSettings.hypergryphInspectorOpenOnSecondClick
        : fallback.hypergryphInspectorOpenOnSecondClick,
    gameUseBlueprintStyleDeviceImages,
    gamePlayDeviceAnimations: typeof persistedAppSettings.gamePlayDeviceAnimations === "boolean"
      ? persistedAppSettings.gamePlayDeviceAnimations
      : fallback.gamePlayDeviceAnimations,
    gamePlayDeviceAudio: typeof persistedAppSettings.gamePlayDeviceAudio === "boolean"
      ? persistedAppSettings.gamePlayDeviceAudio
      : fallback.gamePlayDeviceAudio,
    gameShowDeviceNames,
    gameShowDeviceIcons,
    gameShowDeviceStatusIcons: typeof persistedAppSettings.gameShowDeviceStatusIcons === "boolean"
      ? persistedAppSettings.gameShowDeviceStatusIcons
      : fallback.gameShowDeviceStatusIcons,
    gameUseInspectorPanel: typeof persistedAppSettings.gameUseInspectorPanel === "boolean"
      ? persistedAppSettings.gameUseInspectorPanel
      : fallback.gameUseInspectorPanel,
    gameShowHotkeys: typeof persistedAppSettings.gameShowHotkeys === "boolean"
      ? persistedAppSettings.gameShowHotkeys
      : fallback.gameShowHotkeys,
    collapseDeviceModes: typeof persistedAppSettings.collapseDeviceModes === "boolean"
      ? persistedAppSettings.collapseDeviceModes
      : fallback.collapseDeviceModes,
    gamePipeWallReflection: typeof persistedAppSettings.gamePipeWallReflection === "boolean"
      ? persistedAppSettings.gamePipeWallReflection
      : fallback.gamePipeWallReflection,
    gameShowPipeExactFluidPosition:
      typeof persistedAppSettings.gameShowPipeExactFluidPosition === "boolean"
        ? persistedAppSettings.gameShowPipeExactFluidPosition
        : fallback.gameShowPipeExactFluidPosition,
    gameAlwaysShowGridLines: gameUseBlueprintStyleDeviceImages
      ? BLUEPRINT_STYLE_SETTINGS.gameAlwaysShowGridLines
      : typeof persistedAppSettings.gameAlwaysShowGridLines === "boolean"
        ? persistedAppSettings.gameAlwaysShowGridLines
        : fallback.gameAlwaysShowGridLines,
    gameShowDiagonalGuide: typeof persistedAppSettings.gameShowDiagonalGuide === "boolean"
      ? persistedAppSettings.gameShowDiagonalGuide
      : fallback.gameShowDiagonalGuide,
    gameAlwaysShowPowerRange:
      typeof persistedAppSettings.gameAlwaysShowPowerRange === "boolean"
        ? persistedAppSettings.gameAlwaysShowPowerRange
        : fallback.gameAlwaysShowPowerRange,
    selectedActivityIds: normalizeSelectedActivityIds(persistedAppSettings.selectedActivityIds),
    toolboxShowAllActivityContent:
      typeof persistedAppSettings.toolboxShowAllActivityContent === "boolean"
        ? persistedAppSettings.toolboxShowAllActivityContent
        : fallback.toolboxShowAllActivityContent,
    showGrassBackground: gameUseBlueprintStyleDeviceImages
      ? BLUEPRINT_STYLE_SETTINGS.showGrassBackground
      : typeof persistedAppSettings.showGrassBackground === "boolean"
        ? persistedAppSettings.showGrassBackground
        : fallback.showGrassBackground,
    showRegionAnnotations: typeof persistedAppSettings.showRegionAnnotations === "boolean"
      ? persistedAppSettings.showRegionAnnotations
      : fallback.showRegionAnnotations,
    debugDisableCargoEntryAnimation: persistedAppSettings.debugMode === true
      && persistedAppSettings.debugDisableCargoEntryAnimation === true,
    debugShowFps: typeof persistedAppSettings.debugShowFps === "boolean"
      ? persistedAppSettings.debugShowFps
      : fallback.debugShowFps,
    debugShowGestureDiagnosticsWindow:
      typeof persistedAppSettings.debugShowGestureDiagnosticsWindow === "boolean"
        ? persistedAppSettings.debugShowGestureDiagnosticsWindow
        : fallback.debugShowGestureDiagnosticsWindow,
    debugSimulationWorkerDetailedReport:
      typeof persistedAppSettings.debugSimulationWorkerDetailedReport === "boolean"
        ? persistedAppSettings.debugSimulationWorkerDetailedReport
        : fallback.debugSimulationWorkerDetailedReport,
    debugForceFlattenBlueprintVersion:
      FORCE_FLATTEN_BLUEPRINT_VERSION_DEBUG_OPTION_ENABLED
      && persistedAppSettings.debugForceFlattenBlueprintVersion === true,
    debugMode: typeof persistedAppSettings.debugMode === "boolean"
      ? persistedAppSettings.debugMode
      : fallback.debugMode,
    virtualMousePointer: typeof persistedAppSettings.virtualMousePointer === "boolean"
      ? persistedAppSettings.virtualMousePointer
      : fallback.virtualMousePointer,
  };
}

export function normalizePersistedWorkbenchState(
  persistedWorkbenchState: unknown,
  fallback: WorkbenchStateReadWrite,
): WorkbenchStateReadWrite {
  if (!isRecord(persistedWorkbenchState)) {
    return fallback;
  }

  return {
    leftDockOpen: typeof persistedWorkbenchState.leftDockOpen === "boolean"
      ? persistedWorkbenchState.leftDockOpen
      : fallback.leftDockOpen,
    leftDockSuppressed: false,
    rightDockOpen: typeof persistedWorkbenchState.rightDockOpen === "boolean"
      ? persistedWorkbenchState.rightDockOpen
      : fallback.rightDockOpen,
    leftDockWidth:
      typeof persistedWorkbenchState.leftDockWidth === "number"
      && Number.isFinite(persistedWorkbenchState.leftDockWidth)
        ? clampLeftDockWidth(persistedWorkbenchState.leftDockWidth)
        : fallback.leftDockWidth,
    topBarCollapsed: typeof persistedWorkbenchState.topBarCollapsed === "boolean"
      ? persistedWorkbenchState.topBarCollapsed
      : fallback.topBarCollapsed,
    rightDockActiveTab: normalizePersistedRightDockActiveTab(
      persistedWorkbenchState,
      fallback.rightDockActiveTab,
    ),
    selectedPlacementVariantByCraftGroup: normalizeDeviceIdKeyedStringRecord(
      persistedWorkbenchState.selectedPlacementVariantByCraftGroup,
      fallback.selectedPlacementVariantByCraftGroup,
    ),
    quickPlaceFavoriteEntityIds: normalizeQuickPlaceFavoriteEntityIds(
      persistedWorkbenchState.quickPlaceFavoriteEntityIds,
      fallback.quickPlaceFavoriteEntityIds,
    ),
    dialogState: normalizePersistedDialogStateMap(persistedWorkbenchState, fallback.dialogState),
    toolbox: normalizePersistedToolboxState(persistedWorkbenchState, fallback.toolbox),
    timelineDockPreference: isTimelineDockPreference(persistedWorkbenchState.timelineDockPreference)
      ? persistedWorkbenchState.timelineDockPreference
      : fallback.timelineDockPreference,
    timelineBottomDockCollapsed: typeof persistedWorkbenchState.timelineBottomDockCollapsed === "boolean"
      ? persistedWorkbenchState.timelineBottomDockCollapsed
      : fallback.timelineBottomDockCollapsed,
    timelineBottomDockHeight:
      typeof persistedWorkbenchState.timelineBottomDockHeight === "number"
      && Number.isFinite(persistedWorkbenchState.timelineBottomDockHeight)
        ? clampTimelineBottomDockHeight(persistedWorkbenchState.timelineBottomDockHeight)
        : fallback.timelineBottomDockHeight,
  };
}

function normalizeStringRecord(
  value: unknown,
  fallback: Readonly<Record<string, string>>,
): Record<string, string> {
  if (!isRecord(value)) {
    return { ...fallback };
  }

  const normalized: Record<string, string> = {};
  for (const [rawKey, rawValue] of Object.entries(value)) {
    const key = rawKey.trim();
    if (key === "" || typeof rawValue !== "string") {
      continue;
    }

    const normalizedValue = rawValue.trim();
    if (normalizedValue !== "") {
      normalized[key] = normalizedValue;
    }
  }

  return normalized;
}

function normalizeDeviceIdKeyedStringRecord(
  value: unknown,
  fallback: Readonly<Record<string, string>>,
): Record<string, string> {
  const normalized = normalizeStringRecord(value, fallback);

  return Object.fromEntries(
    Object.entries(normalized).map(([historicalDeviceId, selectedVariant]) => {
      const deviceId = migrateBlueprintDeviceReference(historicalDeviceId)?.deviceId
        ?? historicalDeviceId;
      return [deviceId, selectedVariant];
    }),
  );
}

function normalizeQuickPlaceFavoriteEntityIds(
  value: unknown,
  fallback: readonly (string | null)[],
): Array<string | null> {
  if (!Array.isArray(value)) {
    return [...fallback];
  }

  const result: Array<string | null> = [];
  const seen = new Set<string>();
  for (const rawId of value.slice(0, 10)) {
    if (rawId === null) {
      result.push(null);
      continue;
    }

    if (typeof rawId !== "string") {
      result.push(null);
      continue;
    }

    const historicalId = rawId.trim();
    const id = migrateBlueprintDeviceReference(historicalId)?.deviceId ?? historicalId;
    if (id === "" || seen.has(id)) {
      result.push(null);
      continue;
    }

    seen.add(id);
    result.push(id);
  }

  while (result.at(-1) === null) {
    result.pop();
  }

  return result;
}

function normalizePersistedToolboxState(
  persistedWorkbenchState: Record<string, unknown>,
  fallback: ToolboxStateReadWrite,
): ToolboxStateReadWrite {
  const persistedToolboxState = isRecord(persistedWorkbenchState.toolbox)
    ? persistedWorkbenchState.toolbox
    : {};

  return {
    // AI-REMOVED 2026-10-29: 新建意图不属于持久态；Trigger: 工作台存储协议应保持不变。
    // Reason: 工作台只恢复已持久化的界面偏好。
    // Evidence: run-vAcklj 的 14 项工作台存储断言要求旧协议保持不变。
    // Replacement: RuntimeStateReadWriteImpl；Risk: Low；Human Review: Required
    // Original code: productionPlanningNewSessionRequested: fallback.productionPlanningNewSessionRequested,
    dockPreference: isToolboxDockPreference(persistedToolboxState.dockPreference)
      ? persistedToolboxState.dockPreference
      : fallback.dockPreference,
    bottomDockCollapsed: typeof persistedToolboxState.bottomDockCollapsed === "boolean"
      ? persistedToolboxState.bottomDockCollapsed
      : fallback.bottomDockCollapsed,
    bottomDockHeight:
      typeof persistedToolboxState.bottomDockHeight === "number"
      && Number.isFinite(persistedToolboxState.bottomDockHeight)
        ? clampToolboxBottomDockHeight(persistedToolboxState.bottomDockHeight)
        : fallback.bottomDockHeight,
    wiki: normalizePersistedToolboxWikiState(persistedToolboxState.wiki, fallback.wiki),
    moduleBalancing: normalizePersistedModuleBalancingState(
      persistedToolboxState.moduleBalancing,
      fallback.moduleBalancing,
    ),
    moduleBalancingLibraryUi: normalizePersistedModuleBalancingLibraryUiState(
      persistedToolboxState.moduleBalancingLibraryUi,
      fallback.moduleBalancingLibraryUi,
    ),
  };
}

function normalizePersistedModuleBalancingLibraryUiState(
  persistedState: unknown,
  fallback: ModuleBalancingLibraryUiStateReadWrite,
): ModuleBalancingLibraryUiStateReadWrite {
  const defaultState = createDefaultModuleBalancingLibraryUiState();
  if (!isRecord(persistedState)) {
    return {
      expandedSections: { ...fallback.expandedSections },
      collapsedFolderIds: [...fallback.collapsedFolderIds],
    };
  }

  const persistedExpandedSections = isRecord(persistedState.expandedSections)
    ? persistedState.expandedSections
    : {};
  const collapsedFolderIds = Array.isArray(persistedState.collapsedFolderIds)
    ? Array.from(new Set(persistedState.collapsedFolderIds.flatMap((value) => {
        const folderId = normalizeNonEmptyString(value);
        return folderId === null ? [] : [folderId];
      })))
    : [...fallback.collapsedFolderIds];

  return {
    expandedSections: {
      system: typeof persistedExpandedSections.system === "boolean"
        ? persistedExpandedSections.system
        : defaultState.expandedSections.system,
      recommended: typeof persistedExpandedSections.recommended === "boolean"
        ? persistedExpandedSections.recommended
        : defaultState.expandedSections.recommended,
      custom: typeof persistedExpandedSections.custom === "boolean"
        ? persistedExpandedSections.custom
        : defaultState.expandedSections.custom,
    },
    collapsedFolderIds,
  };
}

function normalizePersistedModuleBalancingState(
  persistedModuleBalancingState: unknown,
  fallback: ModuleBalancingStateReadWrite,
): ModuleBalancingStateReadWrite {
  const fallbackClone = cloneModuleBalancingState(fallback);

  if (!isRecord(persistedModuleBalancingState)) {
    return fallbackClone;
  }

  const folders = normalizePersistedModuleBalancingFolders(
    persistedModuleBalancingState.folders,
  );
  const canvasFolders = normalizePersistedModuleBalancingFolders(
    persistedModuleBalancingState.canvasFolders,
  );
  const customModules = normalizePersistedCustomModules(
    persistedModuleBalancingState.customModules,
    new Set(folders.map((folder) => folder.id)),
  );
  const canvases = normalizePersistedModuleBalancingCanvases(
    persistedModuleBalancingState.canvases,
    new Set(canvasFolders.map((folder) => folder.id)),
  );
  const explicitlyEmpty = Array.isArray(persistedModuleBalancingState.canvases) && persistedModuleBalancingState.canvases.length === 0;
  const safeCanvases = canvases.length > 0 || explicitlyEmpty ? canvases : fallbackClone.canvases;
  const activeCanvasId = typeof persistedModuleBalancingState.activeCanvasId === "string"
    && safeCanvases.some((canvas) => canvas.id === persistedModuleBalancingState.activeCanvasId)
    ? persistedModuleBalancingState.activeCanvasId
    : safeCanvases[0]?.id ?? null;

  // ── ID 迁移：旧格式 → UUID ──
  const migrationMap = new Map<string, string>();
  const collectMigrationId = (id: string) => {
    if (isLegacyModuleBalancingId(id) && !migrationMap.has(id)) {
      migrationMap.set(id, createModuleBalancingId());
    }
  };

  for (const folder of folders) {
    collectMigrationId(folder.id);
  }
  for (const folder of canvasFolders) {
    collectMigrationId(folder.id);
  }
  for (const module of customModules) {
    collectMigrationId(module.id);
  }
  for (const canvas of safeCanvases) {
    collectMigrationId(canvas.id);
    for (const stage of canvas.stages) {
      collectMigrationId(stage.id);
    }
  }
  if (activeCanvasId !== null) {
    collectMigrationId(activeCanvasId);
  }

  if (migrationMap.size > 0) {
    for (const folder of folders) {
      const newId = migrationMap.get(folder.id);
      if (newId !== undefined) {
        folder.id = newId;
      }
    }
    for (const folder of canvasFolders) {
      const newId = migrationMap.get(folder.id);
      if (newId !== undefined) {
        folder.id = newId;
      }
    }
    for (const module of customModules) {
      const newId = migrationMap.get(module.id);
      if (newId !== undefined) {
        module.id = newId;
      }
      // 迁移 module.folderId 引用
      if (module.folderId !== null) {
        const newFolderId = migrationMap.get(module.folderId);
        if (newFolderId !== undefined) {
          module.folderId = newFolderId;
        }
      }
    }
    for (const canvas of safeCanvases) {
      const newCanvasId = migrationMap.get(canvas.id);
      if (newCanvasId !== undefined) {
        canvas.id = newCanvasId;
      }
      // 迁移 canvas.folderId 引用
      if (canvas.folderId !== null) {
        const newFolderId = migrationMap.get(canvas.folderId);
        if (newFolderId !== undefined) {
          canvas.folderId = newFolderId;
        }
      }
      for (const stage of canvas.stages) {
        const newStageId = migrationMap.get(stage.id);
        if (newStageId !== undefined) {
          stage.id = newStageId;
        }
        for (const entry of stage.entries) {
          const newModuleId = migrationMap.get(entry.moduleId);
          if (newModuleId !== undefined) {
            entry.moduleId = newModuleId;
          }
        }
      }
    }
  }

  const finalActiveCanvasId = activeCanvasId !== null && migrationMap.has(activeCanvasId)
    ? migrationMap.get(activeCanvasId) ?? activeCanvasId
    : activeCanvasId;

  return {
    canvases: safeCanvases,
    canvasFolders,
    customModules,
    folders,
    activeCanvasId: finalActiveCanvasId,
  };
}

function cloneModuleBalancingState(
  fallback: ModuleBalancingStateReadWrite,
): ModuleBalancingStateReadWrite {
  const defaultState = createDefaultModuleBalancingState();
  const canvases = fallback.canvases.length > 0
    ? fallback.canvases.map(cloneModuleBalancingCanvas)
    : defaultState.canvases.map(cloneModuleBalancingCanvas);
  const activeCanvasId = fallback.activeCanvasId !== null
    && canvases.some((canvas) => canvas.id === fallback.activeCanvasId)
    ? fallback.activeCanvasId
    : canvases[0]?.id ?? null;

  return {
    canvases,
    canvasFolders: fallback.canvasFolders.map((folder) => ({ ...folder })),
    customModules: fallback.customModules.map(cloneCustomModule),
    folders: fallback.folders.map((folder) => ({ ...folder })),
    activeCanvasId,
  };
}

function cloneModuleBalancingCanvas(
  canvas: ModuleBalancingCanvasReadWrite,
): ModuleBalancingCanvasReadWrite {
  return {
    id: canvas.id,
    name: canvas.name,
    folderId: canvas.folderId,
    globalInputs: canvas.globalInputs.map(cloneIOPort),
    stages: canvas.stages.map(cloneStage),
    warehouseCapacity: canvas.warehouseCapacity,
  };
}

function cloneStage(stage: ModuleBalancingStageReadWrite): ModuleBalancingStageReadWrite {
  return {
    id: stage.id,
    name: stage.name,
    entries: stage.entries.map((entry) => ({ ...entry })),
  };
}

function cloneCustomModule(
  customModule: ModuleBalancingCustomModuleReadWrite,
): ModuleBalancingCustomModuleReadWrite {
  return {
    schemaVersion: customModule.schemaVersion,
    id: customModule.id,
    name: customModule.name,
    color: customModule.color,
    iconItemIds: [...customModule.iconItemIds],
    notes: customModule.notes,
    folderId: customModule.folderId,
    inputs: customModule.inputs.map(cloneIOPort),
    outputs: customModule.outputs.map(cloneIOPort),
    sourceType: "custom",
  };
}

function cloneIOPort(port: ModuleBalancingIOPortReadWrite): ModuleBalancingIOPortReadWrite {
  return {
    itemId: port.itemId,
    perMinute: port.perMinute,
    ...(port.infinite === true ? { infinite: true } : {}),
  };
}

function normalizePersistedModuleBalancingCanvases(
  persistedCanvases: unknown,
  folderIds: ReadonlySet<string>,
): ModuleBalancingCanvasReadWrite[] {
  if (!Array.isArray(persistedCanvases)) {
    return [];
  }

  const seenCanvasIds = new Set<string>();
  return persistedCanvases.flatMap((canvas) => {
    if (!isRecord(canvas)) {
      return [];
    }

    const id = normalizeNonEmptyString(canvas.id);
    if (id === null || seenCanvasIds.has(id)) {
      return [];
    }
    seenCanvasIds.add(id);

    return [{
      id,
      name: normalizeNonEmptyString(canvas.name) ?? "未命名画布",
      folderId: typeof canvas.folderId === "string" && folderIds.has(canvas.folderId)
        ? canvas.folderId
        : null,
      globalInputs: normalizePersistedIOPorts(canvas.globalInputs, true),
      stages: normalizePersistedStages(canvas.stages),
      warehouseCapacity: normalizePositiveNumberOrNull(canvas.warehouseCapacity, null),
    }];
  });
}

function normalizePersistedStages(persistedStages: unknown): ModuleBalancingStageReadWrite[] {
  if (!Array.isArray(persistedStages)) {
    return [];
  }

  const seenStageIds = new Set<string>();
  return persistedStages.flatMap((stage) => {
    if (!isRecord(stage)) {
      return [];
    }

    const id = normalizeNonEmptyString(stage.id);
    if (id === null || seenStageIds.has(id)) {
      return [];
    }
    seenStageIds.add(id);

    return [{
      id,
      name: normalizeNonEmptyString(stage.name) ?? "Stage",
      entries: normalizePersistedStageEntries(stage.entries),
    }];
  });
}

function normalizePersistedStageEntries(
  persistedEntries: unknown,
): ModuleBalancingStageModuleEntryReadWrite[] {
  if (!Array.isArray(persistedEntries)) {
    return [];
  }

  return persistedEntries.flatMap((entry) => {
    if (!isRecord(entry)) {
      return [];
    }

    const moduleId = normalizeNonEmptyString(entry.moduleId);
    const quantity = normalizePositiveNumber(entry.quantity);
    if (moduleId === null || quantity === null) {
      return [];
    }

    return [{
      moduleId,
      quantity: roundToTwoDecimals(quantity),
    }];
  });
}

function normalizePersistedCustomModules(
  persistedCustomModules: unknown,
  folderIds: ReadonlySet<string>,
): ModuleBalancingCustomModuleReadWrite[] {
  if (!Array.isArray(persistedCustomModules)) {
    return [];
  }

  const seenModuleIds = new Set<string>();
  return persistedCustomModules.flatMap((customModule) => {
    if (!isRecord(customModule) || customModule.sourceType !== "custom") {
      return [];
    }

    const id = normalizeNonEmptyString(customModule.id);
    const name = normalizeNonEmptyString(customModule.name);
    const inputs = normalizePersistedIOPorts(customModule.inputs);
    const outputs = normalizePersistedIOPorts(customModule.outputs);
    const iconItemIds = migrateModuleBalancingCustomModuleIconItemIds({
      schemaVersion: customModule.schemaVersion,
      iconItemIds: customModule.iconItemIds,
      legacyIconId: customModule.iconId,
      inputItemIds: inputs.map((port) => port.itemId),
      outputItemIds: outputs.map((port) => port.itemId),
    });
    if (id === null || name === null || iconItemIds === null || seenModuleIds.has(id)) {
      return [];
    }
    seenModuleIds.add(id);

    if (inputs.length === 0 && outputs.length === 0) {
      return [];
    }

    return [{
      schemaVersion: MODULE_BALANCING_CUSTOM_MODULE_SCHEMA_VERSION,
      id,
      name,
      color: normalizeCssColor(customModule.color),
      iconItemIds,
      notes: typeof customModule.notes === "string" ? customModule.notes : "",
      folderId: typeof customModule.folderId === "string" && folderIds.has(customModule.folderId)
        ? customModule.folderId
        : null,
      inputs,
      outputs,
      sourceType: "custom",
    }];
  });
}

function normalizePersistedModuleBalancingFolders(
  persistedFolders: unknown,
): ModuleBalancingFolderReadWrite[] {
  if (!Array.isArray(persistedFolders)) {
    return [];
  }

  const seenFolderIds = new Set<string>();
  return persistedFolders.flatMap((folder) => {
    if (!isRecord(folder)) {
      return [];
    }

    const id = normalizeNonEmptyString(folder.id);
    const name = normalizeNonEmptyString(folder.name);
    if (id === null || name === null || seenFolderIds.has(id)) {
      return [];
    }
    seenFolderIds.add(id);

    return [{ id, name }];
  });
}

function normalizePersistedIOPorts(
  persistedPorts: unknown,
  allowInfinite = false,
): ModuleBalancingIOPortReadWrite[] {
  if (!Array.isArray(persistedPorts)) {
    return [];
  }

  return persistedPorts.flatMap((port) => {
    if (!isRecord(port)) {
      return [];
    }

    const itemId = normalizeNonEmptyString(port.itemId);
    const infinite = allowInfinite && port.infinite === true;
    const perMinute = infinite
      ? normalizeNonNegativeNumber(port.perMinute)
      : normalizePositiveNumber(port.perMinute);
    if (itemId === null || perMinute === null) {
      return [];
    }

    return [{
      itemId,
      perMinute: roundToTwoDecimals(perMinute),
      ...(infinite ? { infinite: true } : {}),
    }];
  });
}

function normalizeNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalizePositiveNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? value
    : null;
}

function normalizeNonNegativeNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

function roundToTwoDecimals(value: number): number {
  return Math.round(value * 100) / 100;
}

function normalizeCssColor(value: unknown): string {
  if (typeof value !== "string") {
    return "#4f8cff";
  }

  return /^#[0-9a-f]{6}$/i.test(value) ? value : "#4f8cff";
}

function normalizePersistedToolboxWikiState(
  persistedWikiState: unknown,
  fallback: ToolboxWikiStateReadWrite,
): ToolboxWikiStateReadWrite {
  const fallbackClone = cloneToolboxWikiState(fallback);

  if (!isRecord(persistedWikiState)) {
    return fallbackClone;
  }

  const rawOpenedPage = normalizePersistedToolboxWikiOpenedPage(
    persistedWikiState.openedPage,
    fallbackClone.openedPage,
  );
  const rawNavigationStack = normalizePersistedToolboxWikiNavigationStack(
    persistedWikiState.navigationStack,
  );
  const navigationStack = rawOpenedPage.kind === "browser"
    ? []
    : rawNavigationStack.length > 0
      ? rawNavigationStack
      : [{ type: rawOpenedPage.kind, id: rawOpenedPage.id }];
  const lastNavigationEntry = navigationStack[navigationStack.length - 1] ?? null;

  return {
    searchQuery: typeof persistedWikiState.searchQuery === "string"
      ? persistedWikiState.searchQuery
      : fallbackClone.searchQuery,
    desktopCategory: isToolboxWikiDesktopCategory(persistedWikiState.desktopCategory)
      ? persistedWikiState.desktopCategory
      : fallbackClone.desktopCategory,
    mobileSelectedCategories: normalizePersistedToolboxWikiMobileSelectedCategories(
      persistedWikiState.mobileSelectedCategories,
      fallbackClone.mobileSelectedCategories,
    ),
    navigationStack,
    openedPage: lastNavigationEntry === null
      ? createDefaultToolboxWikiOpenedPage()
      : { kind: lastNavigationEntry.type, id: lastNavigationEntry.id },
  };
}

function cloneToolboxWikiState(fallback: ToolboxWikiStateReadWrite): ToolboxWikiStateReadWrite {
  return {
    searchQuery: fallback.searchQuery,
    desktopCategory: fallback.desktopCategory,
    mobileSelectedCategories: [...fallback.mobileSelectedCategories],
    navigationStack: fallback.navigationStack.map((entry) => ({ ...entry })),
    openedPage: fallback.openedPage.kind === "browser"
      ? { kind: "browser" }
      : { ...fallback.openedPage },
  };
}

function normalizePersistedToolboxWikiOpenedPage(
  persistedOpenedPage: unknown,
  fallback: ToolboxWikiStateReadWrite["openedPage"],
): ToolboxWikiStateReadWrite["openedPage"] {
  if (!isRecord(persistedOpenedPage)) {
    return fallback.kind === "browser" ? { kind: "browser" } : { ...fallback };
  }

  if (persistedOpenedPage.kind === "browser") {
    return { kind: "browser" };
  }

  if (
    (persistedOpenedPage.kind === "item" || persistedOpenedPage.kind === "entity")
    && typeof persistedOpenedPage.id === "string"
    && persistedOpenedPage.id.length > 0
  ) {
    return { kind: persistedOpenedPage.kind, id: persistedOpenedPage.id };
  }

  return fallback.kind === "browser" ? { kind: "browser" } : { ...fallback };
}

function normalizePersistedToolboxWikiNavigationStack(
  persistedNavigationStack: unknown,
): ToolboxWikiStateReadWrite["navigationStack"] {
  if (!Array.isArray(persistedNavigationStack)) {
    return [];
  }

  return persistedNavigationStack.flatMap((entry) => {
    if (
      isRecord(entry)
      && (entry.type === "item" || entry.type === "entity")
      && typeof entry.id === "string"
      && entry.id.length > 0
    ) {
      return [{ type: entry.type, id: entry.id }];
    }

    return [];
  });
}

function normalizePersistedToolboxWikiMobileSelectedCategories(
  persistedSelectedCategories: unknown,
  fallback: ToolboxWikiStateReadWrite["mobileSelectedCategories"],
): ToolboxWikiStateReadWrite["mobileSelectedCategories"] {
  if (!Array.isArray(persistedSelectedCategories)) {
    return [...fallback];
  }

  const selectedOptions = new Set<ToolboxWikiStateReadWrite["mobileSelectedCategories"][number]>();
  for (const option of persistedSelectedCategories) {
    if (isToolboxWikiMobileFilterOption(option)) {
      selectedOptions.add(option);
    }
  }

  return TOOLBOX_WIKI_MOBILE_FILTER_OPTION_IDS.filter((option) => selectedOptions.has(option));
}

function normalizePersistedRightDockActiveTab(
  persistedWorkbenchState: Record<string, unknown>,
  fallback: WorkbenchStateReadWrite["rightDockActiveTab"],
): WorkbenchStateReadWrite["rightDockActiveTab"] {
  if (isRightDockTabId(persistedWorkbenchState.rightDockActiveTab)) {
    return persistedWorkbenchState.rightDockActiveTab;
  }

  return fallback;
}

function normalizePersistedDialogStateMap(
  persistedWorkbenchState: Record<string, unknown>,
  fallback: DialogStateMapReadWrite,
): DialogStateMapReadWrite {
  const persistedDialogStateMap = isRecord(persistedWorkbenchState.dialogState)
    ? persistedWorkbenchState.dialogState
    : {};
  const nextDialogState: DialogStateMapReadWrite = {
    toolbox: normalizePersistedDialogState(
      "toolbox",
      persistedDialogStateMap.toolbox,
      fallback.toolbox,
    ),
    timeline: normalizePersistedDialogState(
      "timeline",
      persistedDialogStateMap.timeline,
      fallback.timeline,
    ),
    help: normalizePersistedDialogState(
      "help",
      persistedDialogStateMap.help,
      fallback.help,
    ),
    settings: normalizePersistedDialogState(
      "settings",
      persistedDialogStateMap.settings,
      fallback.settings,
    ),
    "debug-log": persistedDialogStateMap["debug-log"] !== undefined || fallback["debug-log"] !== undefined
      ? normalizePersistedDialogState(
        "debug-log",
        persistedDialogStateMap["debug-log"],
        fallback["debug-log"] ?? createDefaultDialogStateForKey("debug-log"),
      )
      : undefined,
    inspector: normalizePersistedDialogState(
      "inspector",
      persistedDialogStateMap.inspector,
      fallback.inspector,
    ),
    "save-blueprint": normalizePersistedDialogState(
      "save-blueprint",
      persistedDialogStateMap["save-blueprint"],
      fallback["save-blueprint"],
    ),
    "base-select": normalizePersistedDialogState(
      "base-select",
      persistedDialogStateMap["base-select"],
      fallback["base-select"],
    ),
    "warehouse-stats": normalizePersistedDialogState(
      "warehouse-stats",
      persistedDialogStateMap["warehouse-stats"],
      fallback["warehouse-stats"],
    ),
    feedback: normalizePersistedDialogState(
      "feedback",
      persistedDialogStateMap.feedback,
      fallback.feedback,
    ),
  };

  for (const [dialogKey, persistedDialogState] of Object.entries(persistedDialogStateMap)) {
    if (DIALOG_KEYS.includes(dialogKey as typeof DIALOG_KEYS[number])) {
      continue;
    }

    nextDialogState[dialogKey] = normalizePersistedDialogState(
      dialogKey,
      persistedDialogState,
      fallback[dialogKey] ?? createDefaultDialogStateForKey(dialogKey),
    );
  }

  return nextDialogState;
}

function normalizePersistedDialogState(
  dialogKey: string,
  persistedDialogState: unknown,
  fallback: DialogStateReadWrite,
): DialogStateReadWrite {
  const defaultDialogState = createDefaultDialogStateForKey(dialogKey);
  const baseDialogState = {
    ...defaultDialogState,
    ...fallback,
  };

  if (!isRecord(persistedDialogState)) {
    return baseDialogState;
  }

  return {
    visible: typeof persistedDialogState.visible === "boolean"
      ? persistedDialogState.visible
      : baseDialogState.visible,
    maximized: typeof persistedDialogState.maximized === "boolean"
      ? persistedDialogState.maximized
      : baseDialogState.maximized,
    offsetX: normalizeFiniteNumber(persistedDialogState.offsetX, baseDialogState.offsetX),
    offsetY: normalizeFiniteNumber(persistedDialogState.offsetY, baseDialogState.offsetY),
    width: normalizePositiveNumberOrNull(persistedDialogState.width, baseDialogState.width),
    height: normalizePositiveNumberOrNull(persistedDialogState.height, baseDialogState.height),
    activeTab: typeof persistedDialogState.activeTab === "string"
      ? persistedDialogState.activeTab
      : baseDialogState.activeTab,
  };
}

function normalizeFiniteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? Math.round(value)
    : fallback;
}

function normalizePositiveNumberOrNull(value: unknown, fallback: number | null): number | null {
  if (value === null) {
    return null;
  }

  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.round(value)
    : fallback;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
