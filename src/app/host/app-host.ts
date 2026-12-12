import { reaction } from "mobx";
import { CanvasInteractionController } from "../canvas";
import { supportsShortcut } from "../industrial-workbench";
import type { EditorViewContract } from "@/domain/editor/editor-view-contract";
import type { SceneSessionFactories } from "@/domain/document/scene-session";
import { BlueprintPlannerDialogController, createProductionPlanningDiagnostics } from "../shell";
import { WorkspaceContract } from "@/domain/document/workspace-contract";
import { AppContract } from "@/domain/app/app-contract";
import { isRegionalBaseId } from "@/shared/simulation-engine";
// AI-REMOVED 2026-12-06:
// Reason: 撤回本次改动中超出用户确认范围的机制。
// Trigger: 用户确认局部回滚。
// Evidence: AppSettings 恢复只投影基地开关的保留值。
// Replacement: 地图检查仍在基地面板。
// Risk: Low
// Human Review: Required
// Original code:
// import { resolveSimulationEngineForBase } from "@/shared/simulation-engine";
import { AppActionImpl, AppInternalAction } from "../actions/action-impl";
import { createGestureAdapter, GestureAdapter } from "../input/gesture/adapter";
import {
  AppGestureModuleRegistrar,
  createGestureActionRouter,
  GestureActionRouter,
  type ShortcutInputLayer,
} from "../input/gesture/actions";
import {
  createGestureDiagnosticsStore,
  GestureDiagnosticsStore,
} from "../input/gesture/diagnostics";
import { KeyboardShortcutManager } from "../actions/keyboard-shortcut-manager";
import { hookLocalstorage } from "../state/storage-hook";
import {
  createUiStateReadWrite,
  isTimelineBottomDockActive,
  isToolboxBottomDockActive,
  UiStateReadWrite,
} from "../state/state-impl";
import { hookThemeApplicator } from "../theme/theme-applicator";
import { WorkbenchBlueprintFolderDialogController } from "../shell/state/blueprint-folder-dialog-state";
import { WorkbenchBlueprintPreviewController } from "../shell/state/blueprint-preview-dialog-state";
import { WorkbenchEncyclopediaPickerController } from "../shell/state/encyclopedia-picker-state";
import { WorkbenchRecipePickerController } from "../shell/state/recipe-picker-state";
import { WorkbenchSaveBlueprintDialogController } from "../shell/state/save-blueprint-dialog-state";
import { cleanupDiscardableV2LocalStorageBeforeV3Boot } from "../migration";
// AI-REMOVED 2026-11-12:
// Reason: 统一场景迁移后旧对象没有有效调用。
// Trigger: REQ-048 P6 与 ESLint unused 审计。
// Evidence: 当前调用由 Canvas 或 SceneViewInput 提供，原引用仅存于审计注释。
// Replacement: CanvasActionImpl / SceneViewInput / 通用只读场景
// Risk: Low
// Human Review: Required
// Original code:
// import { WorkbenchOverlapEntityMenuController } from "../shell/state/overlap-entity-menu-state";
import { RegionalSettingsController } from "../regional-settings";
import { DefaultPortPriorityController } from "../port-priority";
import { isBigHandEnabledForPage } from "./big-hand";
// AI-REMOVED 2026-09-26:
// Reason: 音效运行时提取为独立 Audio 模块，App 仅保留 UI 与真实手势入口。
// Trigger: 用户授权模块重构并逐项确认 AudioAction、AudioContract 和 WorkspaceContract.audio。
// Evidence: 原 AppHost 持有控制器，WorkbenchApp effect 管理播放订阅生命周期。
// Replacement: src/main.tsx 与 src/audio/audio-host.ts
// Risk: 需验证手势解锁、单实例生命周期及销毁后的迟到任务。
// Human Review: Required
// Original code:
// import { DeviceAudioController } from "../audio";
// AI-REMOVED 2026-12-05:
// Reason: 区域多基地仿真提升为正式能力。
// Trigger: 用户要求在支持的地图恒开启并取消选项。
// AI-CORRECTION 2026-12-06: 恒定解锁基地面板开关；实际仿真模式继续由该开关选择。
// Evidence: 实验状态和持久化读取已停用。
// Replacement: None
// Risk: Low
// Human Review: Required
// Original code:
// import { regionalSimulationUiState } from "../state/regional-simulation-ui-state";
// AI-REMOVED 2026-09-23:
// Reason: AppHost 构造时正式入口尚未创建 Editor，无法在此注册文档订阅。
// Trigger: 跨基地暗管停用后的配置编辑必须覆盖已保存关系。
// Evidence: main.tsx 先 createAppHost，后 createEditorHost。
// Replacement: RegionalSettingsController.bindInactiveDarkPipeLinkEdits，由 WorkbenchApp 挂载。
// Risk: Low
// Human Review: Required
// Original code:
// import { findDarkPipeSlotLinkForEntity } from "@/shared/dark-pipe-link";
// AI-REMOVED 2026-07-29:
// Reason: WebDAV 生命周期和状态已由独立顶层 sync 模块拥有。
// Trigger: 用户要求 app 不再实例化或驱动同步客户端。
// Evidence: AppHost 原先直接构造 controller 并 hook WebDAV service。
// Replacement: main.tsx 组合 createSyncHost；UI 通过 workspace.sync 访问公开契约。
// Risk: Low；AppHost 不再承担网络职责。
// Human Review: Required
//
// Original code:
// import { hookWebDavSyncAppService } from "../sync/webdav-sync-app-service";
// import { WebDavSyncAppController } from "../sync/webdav-sync-app-controller";

export interface AppHost extends AppContract {
  readonly mainCanvas: CanvasInteractionController;
  readonly sceneFactories: SceneSessionFactories;
  readonly bigHandEnabled: boolean;
  // AI-REMOVED 2026-09-26:
  // Reason: 音效运行时提取为独立 Audio 模块，App 仅保留 UI 与真实手势入口。
  // Trigger: 用户授权模块重构并逐项确认 AudioAction、AudioContract 和 WorkspaceContract.audio。
  // Evidence: 原 AppHost 持有控制器，WorkbenchApp effect 管理播放订阅生命周期。
  // Replacement: WorkspaceContract.audio
  // Risk: 需验证手势解锁、单实例生命周期及销毁后的迟到任务。
  // Human Review: Required
  // Original code:
  // deviceAudio: DeviceAudioController;
  workspace: WorkspaceContract;
  gestureAdapter: GestureAdapter;
  gestureActionRouter: GestureActionRouter<AppHost>;
  gestureDiagnostics: GestureDiagnosticsStore;
  internalState: UiStateReadWrite;
  internalActions: AppInternalAction;
  blueprintFolderDialog: WorkbenchBlueprintFolderDialogController;
  blueprintPlannerDialog: BlueprintPlannerDialogController;
  productionPlanningDiagnostics: ReturnType<typeof createProductionPlanningDiagnostics>;
  blueprintPreview: WorkbenchBlueprintPreviewController;
  saveBlueprintDialog: WorkbenchSaveBlueprintDialogController;
  encyclopediaPicker: WorkbenchEncyclopediaPickerController;
  recipePicker: WorkbenchRecipePickerController;

  // AI-REMOVED 2026-11-12:
  // Reason: 输入及选择菜单归所属画布持有。
  // Trigger: REQ-048 D7。
  // Evidence: EDA 与主工作台需要独立工具和选择状态。
  // Replacement: mainCanvas.overlapEntityMenu
  // Risk: Low
  // Human Review: Required
  // Original code:
  // overlapEntityMenu: WorkbenchOverlapEntityMenuController;

  regionalSettings: RegionalSettingsController;
  portPriorityDefaults: DefaultPortPriorityController;
  // AI-REMOVED 2026-07-29:
  // Reason: 同步状态不再是 AppHost 的内部对象。
  // Trigger: 独立顶层 sync 模块通过 WorkspaceContract.sync 发布状态。
  // Evidence: webDavSync 属性迫使设置页依赖 app 的同步实现。
  // Replacement: workspace.sync。
  // Risk: Low；所有消费者迁移到领域契约。
  // Human Review: Required
  //
  // Original code:
  // webDavSync: WebDavSyncAppController;
  dispose: () => void;
}


export function createAppHost(
  workspace: WorkspaceContract,
  options: { mode?: "workbench" | "embed"; mainView: EditorViewContract; sceneFactories: SceneSessionFactories },
): AppHost {
  const embedded = options.mode === "embed";
  const bigHandEnabled = !embedded && isBigHandEnabledForPage();
  // AI-REMOVED 2026-12-05:
  // Reason: 区域多基地仿真提升为正式能力。
  // Trigger: 用户要求在支持的地图恒开启并取消选项。
  // AI-CORRECTION 2026-12-06: 恒定解锁基地面板开关；实际仿真模式继续由该开关选择。
  // Evidence: AppSettings 直接判断工作台当前地图的仿真引擎。
  // Replacement: None
  // Risk: Low
  // Human Review: Required
  // Original code:
  // if (!embedded) regionalSimulationUiState.loadPersisted();
  const disposers: Array<() => void> = [];
  const internalState = createUiStateReadWrite();
  const productionPlanningDiagnostics = createProductionPlanningDiagnostics(!embedded);
  disposers.push(productionPlanningDiagnostics.dispose);
  const portPriorityDefaults = new DefaultPortPriorityController(workspace.registry);
  // AI-REMOVED 2026-09-26:
  // Reason: 音效运行时提取为独立 Audio 模块，App 仅保留 UI 与真实手势入口。
  // Trigger: 用户授权模块重构并逐项确认 AudioAction、AudioContract 和 WorkspaceContract.audio。
  // Evidence: 原 AppHost 持有控制器，WorkbenchApp effect 管理播放订阅生命周期。
  // Replacement: src/main.tsx 的 createAudioHost
  // Risk: 需验证手势解锁、单实例生命周期及销毁后的迟到任务。
  // Human Review: Required
  // Original code:
  // const deviceAudio = new DeviceAudioController(workspace, () => internalState.settings.gamePlayDeviceAudio);
  const regionalSettings = new RegionalSettingsController(workspace.registry);
  const host = {
    workspace,
    internalState,
    get bigHandEnabled() {
      return bigHandEnabled;
    },
    mainCanvas: new CanvasInteractionController({ view: options.mainView, registry: workspace.registry, readEditor: () => workspace.editor, readWorkbench: () => host, workbenchActions: !embedded,
      canHandleSuspendedCommands: owner => owner === "inspector" && !embedded
        && document.visibilityState !== "hidden" && resolveShortcutInputLayer(host) === "inspector-dialog" }),
    sceneFactories: options.sceneFactories,
  } as AppHost;
  // AI-REMOVED 2026-12-06:
  // Reason: 撤回本次改动中超出用户确认范围的机制。
  // Trigger: 用户确认局部回滚。
  // Evidence: 地图资格不再是 AppSettings 投影范围。
  // Replacement: 基地面板校验地图和运行状态。
  // Risk: Low
  // Human Review: Required
  // Original code:
  // const canRunRegionalSimulation = () => {
  //   if (embedded) return false;
  //   // 观察仿真路由的跨区变化。Editor 首次载入及切图通知可能先于仿真路由更新，资格先按已发布的文档判断。
  //   const activeEngine = workspace.simulation?.engineKind;
  //   const document = workspace.editor?.document.getSnapshot();
  //   const engine = document === undefined
  //     ? activeEngine
  //     : resolveSimulationEngineForBase(workspace.registry.baseDefinitions, document.baseId);
  //   return engine === "factorio-dense";
  // };
  const publicSettings = new Proxy(internalState.settings, {
    get(target, property, receiver) {
      if (property === "regionalMultiBaseEnabled") {
        // Editor 装配地图与仿真前即可订阅可观察的地区设置。
        return !embedded && regionalSettings.multiBaseEnabled;
      }
      if (property === "warehouseCapacityEnabledByRegion") {
        return regionalSettings.asset.warehouseCapacityEnabledByRegion;
      }
      return Reflect.get(target, property, receiver);
    },
    has(target, property) {
      return property === "regionalMultiBaseEnabled"
        || property === "warehouseCapacityEnabledByRegion"
        || Reflect.has(target, property);
    },
    ownKeys(target) {
      return [...Reflect.ownKeys(target), "regionalMultiBaseEnabled", "warehouseCapacityEnabledByRegion"];
    },
    getOwnPropertyDescriptor(target, property) {
      if (property === "regionalMultiBaseEnabled") {
        return {
          configurable: true,
          enumerable: true,
          value: !embedded && regionalSettings.multiBaseEnabled,
          writable: false,
        };
      }
      if (property === "warehouseCapacityEnabledByRegion") {
        return {
          configurable: true,
          enumerable: true,
          value: regionalSettings.asset.warehouseCapacityEnabledByRegion,
          writable: false,
        };
      }
      return Reflect.getOwnPropertyDescriptor(target, property);
    },
  }) as unknown as AppContract["state"]["settings"];
  const publicState: AppContract["state"] = {
    get settings() {
      return publicSettings;
    },
    get workbench() {
      return internalState.workbench;
    },
    get screenProfile() {
      return internalState.screenProfile;
    },
    get theme() {
      return internalState.theme;
    },
    // AI-REMOVED 2026-11-12:
    // Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
    // Trigger: REQ-048 D7 已确认的画布状态拆分。
    // Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
    // Replacement: mainCanvas.state
    // Risk: 所有调用入口必须传入所属画布。
    // Human Review: Required
    // Original code:
    // get activeTool() {
    //       return internalState.activeTool;
    //     },

    // AI-REMOVED 2026-11-12:
    // Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
    // Trigger: REQ-048 D7 已确认的画布状态拆分。
    // Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
    // Replacement: mainCanvas.state
    // Risk: 所有调用入口必须传入所属画布。
    // Human Review: Required
    // Original code:
    // get moveKind() {
    //       return internalState.moveKind;
    //     },

    // AI-REMOVED 2026-11-12:
    // Reason: 工具与交互运行态归每张画布所有，避免临时会话写主工作台。
    // Trigger: REQ-048 D7 已确认的画布状态拆分。
    // Evidence: 手势、工具栏与工具参数原先共用 AppHost 唯一状态。
    // Replacement: mainCanvas.state
    // Risk: 所有调用入口必须传入所属画布。
    // Human Review: Required
    // Original code:
    // get toolInfo() {
    //       return internalState.toolInfo;
    //     },

  };
  const gestureAdapter = createGestureAdapter(host.mainCanvas, {
    onFrameDemand: () => host.mainCanvas.wakeInput(),
    onCancel: () => host.mainCanvas.cancelInput(),
    onAcquireInput: () => host.mainCanvas.acquireInput(),
  });
  host.mainCanvas.attachGestureAdapter(gestureAdapter);
  const gestureDiagnostics = createGestureDiagnosticsStore();
  const blueprintFolderDialog = new WorkbenchBlueprintFolderDialogController();
  const isRegionalWorkbench = () => isRegionalBaseId(workspace.editor?.document.getSnapshot()?.baseId ?? "");
  const blueprintPlannerDialog = new BlueprintPlannerDialogController(
    () => workspace.blueprintPlanner,
    workspace.registry,
    options.sceneFactories,
    () => !isRegionalWorkbench(),
  );
  const blueprintPreview = new WorkbenchBlueprintPreviewController();
  const saveBlueprintDialog = new WorkbenchSaveBlueprintDialogController(
    internalState.workbench.dialogState["save-blueprint"],
  );

  // AI-REMOVED 2026-11-12:
  // Reason: 输入及选择菜单归所属画布持有。
  // Trigger: REQ-048 D7。
  // Evidence: EDA 与主工作台需要独立工具和选择状态。
  // Replacement: mainCanvas.overlapEntityMenu
  // Risk: Low
  // Human Review: Required
  // Original code:
  // const overlapEntityMenu = new WorkbenchOverlapEntityMenuController();

  // AI-REMOVED 2026-09-20:
  // Reason: RegionalSettingsController 必须在 AppSettings 公共投影创建前存在，才能无副本公开多基地选择。
  // Trigger: ST2-RQ-035 要求 AppSettings 成为静态设置 Contract，Simulation 启动时直接读取该 Contract。
  // Evidence: publicSettings 的 regionalMultiBaseEnabled getter 组合实验门控与同步资产选择。
  // Replacement: createAppHost 顶部、internalState 创建后的 regionalSettings 实例。
  // Risk: Low；实例仍由同一个 AppHost 持有并沿用原 hydrate / sync 生命周期。
  // Human Review: Required
  //
  // Original code:
  // const regionalSettings = new RegionalSettingsController(workspace.registry);
  // AI-CORRECTION 2026-12-06: 区域模式由地图资格和地区设置资产保存的选择共同决定，实验设置门控已移除。
  // AI-CORRECTION 2026-12-06: 回滚地图资格投影；AppSettings 公开地区设置资产保存的选择，基地面板仍校验地图。
  const encyclopediaPicker = new WorkbenchEncyclopediaPickerController(
    () => internalState.workbench.toolbox.wiki,
    embedded ? "memory" : "browser",
    isRegionalWorkbench,
  );
  const recipePicker = new WorkbenchRecipePickerController(() => !isRegionalWorkbench());
  // AI-REMOVED 2026-07-29:
  // Reason: SyncStateImpl 的实例化由 createSyncHost 负责。
  // Trigger: 顶层模块生命周期解耦。
  // Evidence: const webDavSync = new WebDavSyncAppController();
  // Replacement: main.tsx 中的 createSyncHost。
  // Risk: Low。
  // Human Review: Required
  //
  // Original code:
  // const webDavSync = new WebDavSyncAppController();
  const gestureActionRouter = createGestureActionRouter<AppHost>({
    gestureAdapter,
    workspace,
    getAppHost: () => host,
    getCanvas: () => host.mainCanvas,
    getShortcutBinding: (shortcutId) => host.internalActions.getKeyboardShortcutFor(shortcutId),
    isShortcutAvailable: (shortcutId) => supportsShortcut(host.mainCanvas.editor?.document.getSnapshot().baseId ?? null, shortcutId),
    getShortcutInputLayer: (_event, context) => resolveShortcutInputLayer(context.appHost),
    getActiveTool: (context) => context.canvas.state.activeTool,
  });

  host.mainCanvas.attachGestureRouter(gestureActionRouter);

  // 将 router 的长按查询能力回注到 gestureAdapter，由 adapter 在显示长按圆圈前询问
  gestureAdapter["adapterOptions"].queryLongPressAcceptance = (
    gridHasEntity: boolean,
  ) => gestureActionRouter.queryLongPressAcceptance(gridHasEntity);

  // 先组装 host 的基础部分（state 必须就绪，shortcutManager 构造时需要读）
  Object.assign(host, {
    state: publicState,
    workspace,
    gestureAdapter,
    gestureActionRouter,
    gestureDiagnostics,
    internalState,
    blueprintFolderDialog,
    blueprintPlannerDialog,
    productionPlanningDiagnostics,
    blueprintPreview,
    saveBlueprintDialog,

    // AI-REMOVED 2026-11-12:
    // Reason: 输入及选择菜单归所属画布持有。
    // Trigger: REQ-048 D7。
    // Evidence: EDA 与主工作台需要独立工具和选择状态。
    // Replacement: mainCanvas.overlapEntityMenu
    // Risk: Low
    // Human Review: Required
    // Original code:
    // overlapEntityMenu,
    regionalSettings,
    portPriorityDefaults,
    // AI-REMOVED 2026-09-26:
    // Reason: 音效运行时提取为独立 Audio 模块，App 仅保留 UI 与真实手势入口。
    // Trigger: 用户授权模块重构并逐项确认 AudioAction、AudioContract 和 WorkspaceContract.audio。
    // Evidence: 原 AppHost 持有控制器，WorkbenchApp effect 管理播放订阅生命周期。
    // Replacement: WorkspaceContract.audio
    // Risk: 需验证手势解锁、单实例生命周期及销毁后的迟到任务。
    // Human Review: Required
    // Original code:
    // deviceAudio,
    encyclopediaPicker,
    recipePicker,
  });

  const shortcutManager = new KeyboardShortcutManager(host, { persistence: embedded ? "memory" : "browser" });
  if (!embedded) disposers.push(shortcutManager.hookPersistence());
  disposers.push(() => shortcutManager.dispose());

  const actionImpl = new AppActionImpl(internalState, workspace, shortcutManager, host.mainCanvas);
  const internalActions: AppInternalAction = {
    showCanvasToast: actionImpl.showCanvasToast,
    setCanvasAlert: actionImpl.setCanvasAlert,
    toggleLeftDock: actionImpl.toggleLeftDock,
    setLeftDockSuppressed: actionImpl.setLeftDockSuppressed,
    toggleRightDock: actionImpl.toggleRightDock,
    setRightDockOpen: actionImpl.setRightDockOpen,
    toggleTopBarCollapsed: actionImpl.toggleTopBarCollapsed,
    setRightDockActiveTab: actionImpl.setRightDockActiveTab,
    openDialog: actionImpl.openDialog,
    closeDialog: actionImpl.closeDialog,
    toggleDialogMaximized: actionImpl.toggleDialogMaximized,
    setDialogTab: actionImpl.setDialogTab,
    setDialogOffset: actionImpl.setDialogOffset,
    setDialogSize: actionImpl.setDialogSize,
    setToolboxDockPreference: actionImpl.setToolboxDockPreference,
    startNewProductionPlanning: actionImpl.startNewProductionPlanning,
    setToolboxBottomDockCollapsed: actionImpl.setToolboxBottomDockCollapsed,
    setToolboxBottomDockHeight: actionImpl.setToolboxBottomDockHeight,
    setTimelineDockPreference: actionImpl.setTimelineDockPreference,
    setTimelineBottomDockCollapsed: actionImpl.setTimelineBottomDockCollapsed,
    setTimelineBottomDockHeight: actionImpl.setTimelineBottomDockHeight,
    setActivePanel: actionImpl.setActivePanel,
    setAttachmentFocus: actionImpl.setAttachmentFocus,
    setActiveTool: actionImpl.setActiveTool,
    showCanvasFloatingToolbar: actionImpl.showCanvasFloatingToolbar,
    showCanvasFloatingToolbarForCollection: actionImpl.showCanvasFloatingToolbarForCollection,
    moveCanvasFloatingToolbar: actionImpl.moveCanvasFloatingToolbar,
    alignCanvasFloatingToolbar: actionImpl.alignCanvasFloatingToolbar,
    setCanvasFloatingToolbarSize: actionImpl.setCanvasFloatingToolbarSize,
    hideCanvasFloatingToolbar: actionImpl.hideCanvasFloatingToolbar,
    showCanvasRightDockToolbar: actionImpl.showCanvasRightDockToolbar,
    hideCanvasRightDockToolbar: actionImpl.hideCanvasRightDockToolbar,
    showCanvasTopLeftCornerToolbar: actionImpl.showCanvasTopLeftCornerToolbar,
    hideCanvasTopLeftCornerToolbar: actionImpl.hideCanvasTopLeftCornerToolbar,
    setLeftDockWidth: actionImpl.setLeftDockWidth,
    setScreenProfile: actionImpl.setScreenProfile,
    setLocale: actionImpl.setLocale,
    getKeyboardShortcutFor: actionImpl.getKeyboardShortcutFor,
    isShortcutFor: actionImpl.isShortcutFor,
    matchesAnyShortcut: actionImpl.matchesAnyShortcut,
    setShortcutFor: actionImpl.setShortcutFor,
    resetAllShortcutsToDefaults: actionImpl.resetAllShortcutsToDefaults,
  };
  const actions: AppContract["actions"] = {
    translate: actionImpl.translate,
  };

  // 关闭或切走 Inspector 宿主即结束附属实体查看；焦点不持久化。
  disposers.push(reaction(
    () => internalState.runtime.attachmentFocus !== null && (
      internalState.settings.gameUseInspectorPanel
        ? internalState.workbench.rightDockOpen
          && internalState.workbench.rightDockActiveTab === "selection"
        : internalState.workbench.dialogState.inspector.visible
    ),
    (visible) => {
      if (!visible) internalState.runtime.attachmentFocus = null;
    },
  ));

  Object.assign(host, {
    internalActions,
    dispose: () => {
      // AI-REMOVED 2026-09-26:
      // Reason: 音效运行时提取为独立 Audio 模块，App 仅保留 UI 与真实手势入口。
      // Trigger: 用户授权模块重构并逐项确认 AudioAction、AudioContract 和 WorkspaceContract.audio。
      // Evidence: 原 AppHost 持有控制器，WorkbenchApp effect 管理播放订阅生命周期。
      // Replacement: src/main.tsx 的 disposeAudio 与 AudioContract.destroy
      // Risk: 需验证手势解锁、单实例生命周期及销毁后的迟到任务。
      // Human Review: Required
      // Original code:
      // deviceAudio.dispose();
      blueprintFolderDialog.close();
      blueprintPlannerDialog.close();
      blueprintPlannerDialog.manual.dispose();
      blueprintPreview.close();
      saveBlueprintDialog.close();
      host.mainCanvas.dispose();
      portPriorityDefaults.dispose();
      encyclopediaPicker.dispose();
      recipePicker.dispose();
      actionImpl.dispose();
      gestureActionRouter.dispose();
      gestureAdapter.dispose();
      while (disposers.length > 0) {
        disposers.pop()?.();
      }
    },
    queries: {},
    actions,
  });

  workspace.app = host;
  const gestureModuleRegistrar = new AppGestureModuleRegistrar({
    canvas: host.mainCanvas,
    readOnly: embedded,
    router: gestureActionRouter,
    gestureDiagnostics,
  });
  disposers.push(() => {
    gestureModuleRegistrar.dispose();
  });
  disposers.push(gestureAdapter.subscribeKeyboardSnapshot((snapshot) => {
    gestureDiagnostics.setKeyboardSnapshot(snapshot);
  }));
  if (!embedded) {
    cleanupDiscardableV2LocalStorageBeforeV3Boot();
    disposers.push(hookLocalstorage(host));
  }
  // AI-REMOVED 2026-09-23:
  // Reason: 正式启动顺序中 Editor 尚未赋值，订阅在此不会创建。
  // Trigger: 停用的跨基地链接应在本地链接或端点配置编辑后被覆盖。
  // Evidence: main.tsx 的 createEditorHost 调用晚于 createAppHost。
  // Replacement: RegionalSettingsController.bindInactiveDarkPipeLinkEdits，由 WorkbenchApp 挂载。
  // Risk: 初始化后、工作台挂载前无用户编辑入口。
  // Human Review: Required
  // Original code:
  // const editorDocument = workspace.editor?.document;
  // if (editorDocument !== undefined) {
  //   let previousDocument = editorDocument.getSnapshot();
  //   disposers.push(editorDocument.subscribe((nextDocument) => {
  //     const priorDocument = previousDocument;
  //     previousDocument = nextDocument;
  //     if (
  //       priorDocument.documentKey !== nextDocument.documentKey
  //       || host.state.settings.regionalMultiBaseEnabled
  //     ) return;
  //
  //     for (const link of regionalSettings.darkPipeLinks) {
  //       const endpoint = link.inlet.baseId === nextDocument.baseId
  //         ? link.inlet
  //         : link.outlet.baseId === nextDocument.baseId
  //           ? link.outlet
  //           : null;
  //       if (endpoint === null) continue;
  //       const before = priorDocument.entities[endpoint.entityId];
  //       const after = nextDocument.entities[endpoint.entityId];
  //       if (
  //         before !== undefined
  //         && (
  //           after === undefined
  //           || JSON.stringify(before.config) !== JSON.stringify(after.config)
  //           || findDarkPipeSlotLinkForEntity(nextDocument, endpoint.entityId) !== null
  //         )
  //       ) {
  //         regionalSettings.removeDarkPipeLink(link.id);
  //       }
  //     }
  //   }));
  // }
  disposers.push(hookThemeApplicator(host));
  // AI-REMOVED 2026-07-29:
  // Reason: AppHost 不再主动挂载 WebDAV 服务。
  // Trigger: sync 模块自行订阅 editor snapshot 与业务资源端口。
  // Evidence: disposers.push(hookWebDavSyncAppService(host));
  // Replacement: createSyncHost 在自身构造时启动服务并持有 disposer。
  // Risk: Low。
  // Human Review: Required
  //
  // Original code:
  // disposers.push(hookWebDavSyncAppService(host));

  return host;
}

function resolveShortcutInputLayer(appHost: AppHost): ShortcutInputLayer {
  const toolboxBottomDockActive = isToolboxBottomDockActive(appHost.internalState);
  const timelineBottomDockActive = isTimelineBottomDockActive(appHost.internalState);
  const visibleDialogIds = Object.entries(appHost.internalState.workbench.dialogState)
    .filter(([dialogId, dialogState]) => (
      dialogState?.visible === true
      && !(dialogId === "toolbox" && toolboxBottomDockActive)
      && !(dialogId === "timeline" && timelineBottomDockActive)
    ))
    .map(([dialogId]) => dialogId);
  if (appHost.blueprintPlannerDialog.dialogState.visible || visibleDialogIds.some((dialogId) => dialogId !== "inspector")) {
    return "dialog";
  }
  if (visibleDialogIds.includes("inspector")) {
    return "inspector-dialog";
  }
  if (appHost.mainCanvas.overlapEntityMenu.visible) {
    return "overlap-entity-menu";
  }
  if (appHost.mainCanvas.state.runtime.quickPlace.visible) {
    return "quick-place";
  }

  return "canvas";
}
