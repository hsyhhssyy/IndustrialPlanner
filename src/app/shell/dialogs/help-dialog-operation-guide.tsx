import { type ReactNode, useMemo } from "react";
import { observer } from "mobx-react-lite";

import { SHORTCUT_KEY } from "@/app/actions";
import type { AppHost } from "@/app/host";
import type { CanvasOperationId } from "@/domain/shared/canvas-operation";
import styles from "@/app/shell/app-shell.module.scss";
import { cm } from "@/app/shell/shared/css-module-class";
import { KeyboardShortcutPrompt } from "@/app/shell/shared";

type ShortcutResolver = (key: string) => string;

interface GuideRow {
  operation?: CanvasOperationId;
  isSupported?: (appHost: AppHost) => boolean;
  /** 操作名称 */
  label: string;
  /** PC 键鼠操作说明（null 表示不可用） */
  pc: ReactNode | null;
  /** 移动端触控操作说明（null 表示不可用） */
  touch: string | null;
  /** 若为快捷键操作，提供 SHORTCUT_KEY 常量来获取当前绑定值 */
  shortcutKey?: string;
}

interface GuideGroup {
  isSupported?: (appHost: AppHost) => boolean;
  title: string;
  rows: GuideRow[];
}

interface SettingsSnapshot {
  /** 鹰角操作模式总开关 */
  // AI-CORRECTION 2026-09-10: 总开关已移除；操作说明仅取决于独立行为设置。
  // AI-REMOVED 2026-09-10:
  // Reason: 操作模式总开关已废弃，不再保留关闭分支
  // Trigger: 用户要求彻底移除 hypergryphOperationMode。
  // Evidence: 总开关入口已隐藏；手势路由器无 when 时默认启用。
  // Replacement: SettingsSnapshot 中保留的独立行为设置
  // Risk: 历史 false 设置统一使用当前操作行为。
  // Human Review: Required
  //
  // Original code:
  // hg: boolean;
  /** 立即拖动（左键拖拽选中设备直接移动） */
  immediateMove: boolean;
  /** 立即框选（左键拖拽空白区域直接框选） */
  immediateMarquee: boolean;
}

function buildGuideData(resolveShortcut: ShortcutResolver, ss: SettingsSnapshot): GuideGroup[] {
  const s = (key: string): string => resolveShortcut(key);
  const keyboard = (shortcut: string): ReactNode => (
    <KeyboardShortcutPrompt shortcut={shortcut} />
  );

  // ── 根据设置推导 PC 端操作说明 ──

  // 平移画布：鹰角模式下若"立即框选"未开，左键拖空白也会平移
  // AI-CORRECTION 2026-09-10: 总开关已移除；操作说明仅取决于独立行为设置。
  const panPC: string = !ss.immediateMarquee
    ? "左键拖拽空白区域 / 鼠标中键拖拽"
    : "鼠标中键拖拽";

  // 框选：鹰角模式下若"立即框选"未开，需要先进入批量选择模式
  // AI-CORRECTION 2026-09-10: 总开关已移除；操作说明仅取决于独立行为设置。
  const marqueePC: string = !ss.immediateMarquee
    ? "进入批量选择模式后按住左键拖拽"
    : "按住左键拖拽出矩形框";
  const marqueeTouch: string = !ss.immediateMarquee
    ? "进入批量选择模式后长按拖拽"
    : "长按后拖拽出矩形框";

  // 移动已选中设备
  const movePC: string = !ss.immediateMove
    ? "长按已选中设备后拖拽"
    : "左键拖拽已选中设备";

  return [
    {
      title: "画布浏览",
      rows: [
        { operation: "pan-viewport", label: "平移画布", pc: panPC, touch: "单指在空白区域滑动" },
        { operation: "pan-viewport", label: "WASD 平移", pc: <>按住 {keyboard(s(SHORTCUT_KEY.PAN_VIEWPORT_UP))} {keyboard(s(SHORTCUT_KEY.PAN_VIEWPORT_DOWN))} {keyboard(s(SHORTCUT_KEY.PAN_VIEWPORT_LEFT))} {keyboard(s(SHORTCUT_KEY.PAN_VIEWPORT_RIGHT))}</>, touch: null },
        { operation: "zoom-viewport", label: "缩放画布", pc: "滚动鼠标滚轮", touch: "双指捏合缩放" },
        { label: "旋转画布", pc: <>按 {keyboard(s(SHORTCUT_KEY.ROTATE_VIEWPORT))}</>, touch: "双指旋转 / 点击旋转视角按钮", shortcutKey: SHORTCUT_KEY.ROTATE_VIEWPORT },
        { label: "将基地居中", pc: <>按 {keyboard("H")}</>, touch: null },
      ],
    },
    {
      title: "选择操作",
      rows: [
        { operation: "select", label: "点选单个设备", pc: "左键点击设备", touch: "单指点击设备" },
        { operation: "marquee-select", label: "框选多个设备", pc: marqueePC, touch: marqueeTouch },
        { operation: "move", label: "移动已选中设备", pc: movePC, touch: "选择模式下长按设备后拖拽，批量选择后点击右侧的移动按钮" },
        { operation: "marquee-select", label: "增减多选", pc: "在批量选择模式下左键点击设备以选中或取消选中", touch: "在批量选择模式下点按设备以选中或取消选中" },
        { operation: "select", label: "取消选择", pc: <>右键点击空白处 / {keyboard("Esc")}</>, touch: "点击空白处或取消按钮" },
      ],
    },
    {
      title: "放置设备",
      rows: [
        { operation: "rotate-placement", label: "旋转预览", pc: <>按 {keyboard(s(SHORTCUT_KEY.ROTATE))}</>, touch: "点击旋转按钮", shortcutKey: SHORTCUT_KEY.ROTATE },
        { operation: "confirm-placement", label: "确认放置", pc: "左键点击画布", touch: "点击确认按钮" },
        { operation: "continuous-placement", label: "连续放置", pc: <>按住 {keyboard("Shift")} 点击</>, touch: "打开连续放置开关" },
        { operation: "cancel-placement", label: "取消放置", pc: <>右键 / {keyboard("Esc")}</>, touch: "点击取消按钮" },
        { label: "切换传送带", pc: <>按 {keyboard(s(SHORTCUT_KEY.PLACE_CONVEYOR))}</>, touch: "在面板中切换", shortcutKey: SHORTCUT_KEY.PLACE_CONVEYOR },
        { label: "切换管道", pc: <>按 {keyboard(s(SHORTCUT_KEY.PLACE_PIPE))}</>, touch: "在面板中切换", shortcutKey: SHORTCUT_KEY.PLACE_PIPE },
        { operation: "confirm-placement", label: "分类快速选取", pc: <>切换分类后按数字 {keyboard("1")}–{keyboard("0")}</>, touch: null },
        { operation: "continuous-placement", label: "放置后保持", pc: <>按住 {keyboard("Shift")} / {keyboard("Ctrl")} 再点击</>, touch: "开启连续放置" },
      ],
    },
    {
      title: "删除操作",
      rows: [
        { label: "删除单个设备", pc: <>选中设备后按 {keyboard(s(SHORTCUT_KEY.DELETE_DEVICE))}</>, touch: "选中设备后在属性中点击删除", shortcutKey: SHORTCUT_KEY.DELETE_DEVICE },
        { operation: "delete-logistics-segment", label: "删除整条物流线", pc: "选中物流设备后点击删除整段", touch: "选中物流设备后点击删除整段" },
        { operation: "marquee-select", label: "框选删除", pc: <>框选设备后按 {keyboard(s(SHORTCUT_KEY.DELETE_DEVICE))}</>, touch: "框选设备后点击右侧的删除按钮", shortcutKey: SHORTCUT_KEY.DELETE_DEVICE },
        { operation: "move", label: "移动时删除", pc: <>按 {keyboard(s(SHORTCUT_KEY.DELETE_DEVICE))}</>, touch: null, shortcutKey: SHORTCUT_KEY.DELETE_DEVICE },
      ],
    },
    {
      title: "蓝图操作",
      rows: [
        { label: "保存为蓝图", pc: <>按 {keyboard(s(SHORTCUT_KEY.SAVE_BLUEPRINT))}</>, touch: null, shortcutKey: SHORTCUT_KEY.SAVE_BLUEPRINT },
        { label: "复制为临时蓝图", pc: <>按 {keyboard(s(SHORTCUT_KEY.COPY_SELECTION))}</>, touch: null, shortcutKey: SHORTCUT_KEY.COPY_SELECTION },
        { label: "粘贴临时蓝图", pc: <>按 {keyboard(s(SHORTCUT_KEY.PASTE_SELECTION))}</>, touch: null, shortcutKey: SHORTCUT_KEY.PASTE_SELECTION },
        { operation: "blueprint-placement", label: "旋转蓝图预览", pc: <>按 {keyboard(s(SHORTCUT_KEY.ROTATE))}</>, touch: "点击旋转按钮", shortcutKey: SHORTCUT_KEY.ROTATE },
        { operation: "blueprint-placement", label: "放置蓝图", pc: "左键点击", touch: "点击确认按钮或目标位置" },
      ],
    },
    {
      isSupported: appHost => appHost.workspace.simulation?.engineKind != null,
      title: "仿真控制",
      rows: [
        { label: "启动 / 暂停", pc: "点击顶部播放按钮", touch: "点击顶部播放按钮" },
        { label: "调速", pc: "点击顶部速度选择器", touch: "点击顶部速度选择器" },
      ],
    },
    {
      title: "通用快捷键",
      rows: [
        { label: "撤销", pc: <>按 {keyboard(s(SHORTCUT_KEY.UNDO))}</>, touch: null, shortcutKey: SHORTCUT_KEY.UNDO },
        { label: "重做", pc: <>按 {keyboard(s(SHORTCUT_KEY.REDO))}</>, touch: null, shortcutKey: SHORTCUT_KEY.REDO },
        { operation: "exit", label: "返回选择", pc: <>按 {keyboard("Esc")}</>, touch: null },
      ],
    },
    {
      title: "分类快速切换",
      rows: [
        { label: "资源与电力", pc: <>按 {keyboard(s(SHORTCUT_KEY.RESOURCES_POWER))}</>, touch: null, shortcutKey: SHORTCUT_KEY.RESOURCES_POWER },
        { label: "仓库存取", pc: <>按 {keyboard(s(SHORTCUT_KEY.WAREHOUSE))}</>, touch: null, shortcutKey: SHORTCUT_KEY.WAREHOUSE },
        { label: "基础生产", pc: <>按 {keyboard(s(SHORTCUT_KEY.BASIC_PRODUCTION))}</>, touch: null, shortcutKey: SHORTCUT_KEY.BASIC_PRODUCTION },
        { label: "合成制造", pc: <>按 {keyboard(s(SHORTCUT_KEY.SYNTHESIS))}</>, touch: null, shortcutKey: SHORTCUT_KEY.SYNTHESIS },
        { label: "作弊", pc: <>按 {keyboard(s(SHORTCUT_KEY.CHEAT))}</>, touch: null, shortcutKey: SHORTCUT_KEY.CHEAT },
      ],
    },
  ];
}

export const OperationGuideContent = observer(function OperationGuideContent({ appHost }: { appHost: AppHost }) {
  const { settings, screenProfile: { deviceClass } } = appHost.state;
  const settingsSnapshot = useMemo<SettingsSnapshot>(
    () => ({
      // AI-REMOVED 2026-09-10:
      // Reason: 操作模式总开关已废弃，不再保留关闭分支
      // Trigger: 用户要求彻底移除 hypergryphOperationMode。
      // Evidence: 总开关入口已隐藏；手势路由器无 when 时默认启用。
      // Replacement: settingsSnapshot 中保留的独立行为设置
      // Risk: 历史 false 设置统一使用当前操作行为。
      // Human Review: Required
      //
      // Original code:
      // hg: settings.hypergryphOperationMode,
      immediateMove: settings.hypergryphImmediateMove,
      immediateMarquee: settings.hypergryphImmediateMarquee,
    }),
    [settings.hypergryphImmediateMove, settings.hypergryphImmediateMarquee],
  );

  const supportsOperation = (operation: CanvasOperationId | undefined) => operation === undefined
    || appHost.mainCanvas.editor === null || appHost.mainCanvas.getOperationAvailability(operation).supported;
  const groups = buildGuideData(appHost.internalActions.getKeyboardShortcutFor, settingsSnapshot)
    .filter(group => group.isSupported?.(appHost) ?? true)
    .map(group => ({
      ...group,
      rows: group.rows.filter(row => supportsOperation(row.operation) && (row.isSupported?.(appHost) ?? true)
        && (!row.shortcutKey || appHost.gestureActionRouter.supportsShortcutAction(row.shortcutKey))),
    })).filter(group => group.rows.length > 0);

  // 本项目移动端只允许横屏，因此 tablet / mobile 共用同一布局策略
  const isNarrow = deviceClass === "tablet" || deviceClass === "mobile";

  return (
    <div className={cm(styles, `operation-guide${isNarrow ? " is-narrow" : ""}`)}>
      {groups.map((group) => (
        <div key={group.title} className={cm(styles, "operation-guide-group")}>
          <div className={cm(styles, "operation-guide-group-title")}>{group.title}</div>
          <div className={cm(styles, "operation-guide-table")} role="table" aria-label={group.title}>
            <div className={cm(styles, "operation-guide-row operation-guide-header")} role="row">
              <span className={cm(styles, "operation-guide-label")} role="columnheader">操作</span>
              <span className={cm(styles, "operation-guide-pc")} role="columnheader">PC（键鼠）</span>
              <span className={cm(styles, "operation-guide-touch")} role="columnheader">移动端（触控）</span>
            </div>
            {group.rows.map((row, i) => (
              <div
                key={`${group.title}-${row.label}-${i}`}
                className={cm(styles, "operation-guide-row")}
                role="row"
              >
                <span className={cm(styles, "operation-guide-label")} role="cell">
                  {row.label}
                </span>
                <span className={cm(styles, "operation-guide-pc")} role="cell">
                  {row.pc !== null ? row.pc : "—"}
                </span>
                <span className={cm(styles, "operation-guide-touch")} role="cell">
                  {row.touch !== null ? row.touch : "—"}
                </span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
});
