import { isPlannerExactBaseLengthFeasible } from "@/shared/planner-dimension-limits";
// AI-REMOVED 2026-12-02: 独立存取口步骤合并入画布。Trigger: ST3-RQ-015。
// Evidence: BlueprintPlannerManual 提供逐实例仓库口列表。Replacement: BlueprintPlannerBoundaryPorts。Risk: Low。Human Review: Required
// Original code:
// import { BlueprintPlannerBoundary } from "./blueprint-planner-boundary";
import { BlueprintPlannerManual, BlueprintPlannerManualOptions } from "./blueprint-planner-manual";
import { BlueprintPlannerAdvanced, PlannerStopControls } from "./blueprint-planner-advanced";
import { BlueprintPlannerSummary } from "./blueprint-planner-summary";
import { plannerDimensionMode, visiblePlannerSteps, type PlannerStep } from "./blueprint-planner-wizard-state";
import wizardStyles from "./blueprint-planner-wizard.module.scss";
import { readPlannerTaskFile } from "./planner-task-file";
import { DEFAULT_BLUEPRINT_OPTIMIZATIONS, hasPlannerStarted, isBlueprintRecognitionRequest } from "@/shared/planner-task";
// AI-REMOVED 2026-10-03: Reason: 全局选项字段收敛后无须 BlueprintPlannerOptions。Trigger: 逐物品配置。
// Evidence: OPTION_FIELDS 仅保留两项。Replacement: 字段字面量。Risk: Low。Human Review: Required
// Original code: import type { BlueprintPlannerOptions } from "@/domain/blueprint-planner";
import { collectPlannerItemBoundaries, PlannerItemRules, invalidBlueprintWarehouseSupplies } from "@/shared/planner-item-policy";
import { BlueprintPlannerItemPolicies } from "./blueprint-planner-item-policies";
import { BlueprintPlannerChoice } from "./blueprint-planner-choice";
import { RECOMMENDED_EVALUATIONS_PER_ROUND } from "./blueprint-planner-dialog-state";
import { useEffect, useMemo, useRef, useState } from "react";
import { reaction, toJS } from "mobx";
import { observer } from "mobx-react-lite";
// AI-REMOVED 2026-10-13: 文件类型移入 readPlannerTaskFile，主界面不再解析。
// Trigger: 一次性 Worker 导入；Replacement: planner-task-file.ts；Risk: Low；Human Review: Required
// Original code: import type { BlueprintPlannerAreaPoint, BlueprintPlannerTaskFile } from "@/domain/blueprint-planner";
import type { BlueprintPlannerAreaPoint } from "@/domain/blueprint-planner";
import type { UiKey } from "@/shared/i18n";
import type { AppHost } from "../host";
import { enterBlueprintPlacement } from "../input";
import { createDefaultDialogStateForKey } from "../state";
import { DialogShell } from "./shared/dialog-shell";
import { WorkbenchIcon } from "./shared/workbench-icons";
import { PlannerTaskFlow } from "./production-planning";
import { formatPlannerElapsed, plannerAreaCoordinate, plannerAreaCurvePoints, plannerAreaTicks, plannerLogCoordinate, plannerProposalRate, samplePlannerProposalRate } from "./blueprint-planner-statistics";
import styles from "./blueprint-planner-dialog.module.scss";
import { BlueprintPlannerEnvironment } from "./blueprint-planner-environment";
import { PlannerSupplyRules } from "@/shared/planner-supply";
import { BlueprintIdentification } from "./blueprint-identification";
import { describePlannerHistoryTask } from "./blueprint-planner-history";
import { EdaRegressionController, EdaRegressionPanel } from "./eda-regression";
import { BlueprintPlannerTaskTitle } from "./blueprint-planner-task-title";
import { BlueprintPlannerResultPreview } from "./blueprint-planner-result-preview";
import { useEditorDocumentSnapshot } from "./hooks";
import { supportsBlueprintPlanner, supportsDialog } from "@/app/industrial-workbench";
import { selectDocumentBaseId } from "@/shared/snapshot/world-document-selection";

const OPTION_FIELDS: readonly { key: "warehouseBus" | "plantStartup" | "warehousePortPlacement"; label: UiKey; choices: readonly [string, UiKey][] }[] = [
  // AI-REMOVED 2026-10-03:
  // Reason: 四类意图改为逐物品编辑。Trigger: 用户要求精确选择。
  // Evidence: BlueprintPlannerItemPolicies 展示任务边界。Replacement: BlueprintPlannerItemPolicies。
  // Risk: Low；旧字段保留任务缺省值。Human Review: Required
  // Original code:
  //   { key: "solidSupply", label: "eda.solidSupply", choices: [["external", "eda.externalBelt"], ["warehouse", "eda.warehouseSupply"]] },
  // AI-REMOVED 2026-10-03:
  // Reason: 四类意图改为逐物品编辑。Trigger: 用户要求精确选择。
  // Evidence: BlueprintPlannerItemPolicies 展示任务边界。Replacement: BlueprintPlannerItemPolicies。
  // Risk: Low；旧字段保留任务缺省值。Human Review: Required
  // Original code:
  //   { key: "fluidSupply", label: "eda.fluidSupply", choices: [["external", "eda.externalPipe"], ["conduit", "eda.conduitSupply"]] },
  { key: "warehousePortPlacement", label: "eda.warehousePortPlacement", choices: [["any", "eda.portsAny"], ["continuous", "eda.portsContinuous"], ["full-side", "eda.portsFullSide"]] },
  { key: "warehouseBus", label: "eda.warehouseBus", choices: [["straight", "eda.straight"], ["corner", "eda.corner"], ["u-shaped", "eda.uShaped"]] },
  // AI-REMOVED 2026-10-03:
  // Reason: 四类意图改为逐物品编辑。Trigger: 用户要求精确选择。
  // Evidence: BlueprintPlannerItemPolicies 展示任务边界。Replacement: BlueprintPlannerItemPolicies。
  // Risk: Low；旧字段保留任务缺省值。Human Review: Required
  // Original code:
  //   { key: "solidOutput", label: "eda.solidOutput", choices: [["auto", "eda.autoOutput"], ["warehouse", "eda.warehouseOutput"], ["stash", "eda.stashOutput"]] },
  // AI-REMOVED 2026-10-03:
  // Reason: 四类意图改为逐物品编辑。Trigger: 用户要求精确选择。
  // Evidence: BlueprintPlannerItemPolicies 展示任务边界。Replacement: BlueprintPlannerItemPolicies。
  // Risk: Low；旧字段保留任务缺省值。Human Review: Required
  // Original code:
  //   { key: "byproducts", label: "eda.byproducts", choices: [["output", "eda.output"], ["destroy", "eda.destroy"]] },
  { key: "plantStartup", label: "eda.plantStartup", choices: [["preload", "eda.preload"], ["warehouse", "eda.warehouseStartup"]] },
];

function AreaCurve({ points, initialArea, proposals, label, xLabel, yLabel, initialLabel, verifiedLabel }: {
  points: readonly BlueprintPlannerAreaPoint[]; initialArea?: number; proposals: number; label: string; xLabel: string; yLabel: string;
  initialLabel: string; verifiedLabel: string;
}) {
  const curve = plannerAreaCurvePoints(points, initialArea);
  const reference = curve.find(point => !point.verified);
  const last = curve.at(-1)!;
  const width = 600, left = 58, right = 588, top = 34, bottom = 160;
  const ticks = plannerAreaTicks(curve.map(point => ({ evaluatedProposals: point.evaluatedProposals, bestArea: point.area })), proposals, left, right);
  const height = bottom + 46;
  const minX = curve[0]!.evaluatedProposals;
  const maxX = Math.max(minX, proposals);
  // AI-REMOVED 2026-10-03:
  // Reason: Y 轴改为从零开始的 log(1+x)，不再用极值差拉伸。
  // Trigger: 用户要求面积图两轴从零开始的对数坐标。
  // Evidence: 旧 span 与 minArea 将最小面积映射到轴底部附近。
  // Replacement: plannerLogCoordinate 与下方 areaTicks。
  // Risk: 接近的面积值视觉差异缩小；圆点保留精确数值。Human Review: Required
  // Original code:
  // const minArea = Math.min(...points.map(point => point.bestArea));
  // const span = Math.max(1, maxArea - minArea);
  // AI-CORRECTION 2026-10-03: 用户取消 Y 轴对数与零起点，恢复实际极值范围；单点与留白统一由 plannerAreaCoordinate 处理。
  const minArea = Math.min(...curve.map(point => point.area));
  const maxArea = Math.max(...curve.map(point => point.area));
  const x = (value: number) => plannerLogCoordinate(value, minX, maxX, left, right);
  const y = (value: number) => plannerAreaCoordinate(value, minArea, maxArea, top, bottom);
  // AI-REMOVED 2026-10-03:
  // Reason: Y 轴改为实际面积范围内的线性刻度。
  // Trigger: 用户要求 X 对数、Y 线性，使等量面积下降与翻倍搜索量形成近似斜线。
  // Evidence: 对数 Y 轴压缩高位面积差，零起点掩盖小幅改善。
  // Replacement: 下方实际极值之间的等距面积刻度。
  // Risk: Low；不改变原始面积与下降点。Human Review: Required
  // Original code:
  // const areaTicks = [0];
  // for (let value = 1; value < maxArea; value *= 10) {
  //   if (y(value) - y(maxArea) >= 14 && y(areaTicks.at(-1)!) - y(value) >= 14) areaTicks.push(value);
  // }
  // if (maxArea > 0) areaTicks.push(maxArea);
  const areaTicks = [...new Set(Array.from({ length: 5 }, (_, index) => Math.round(minArea + (maxArea - minArea) * index / 4)))];
  const first = points[0];
  const path = first ? [`M ${x(first.evaluatedProposals)} ${y(first.bestArea)}`] : [];
  for (let index = 1; index < points.length; index++) {
    const point = points[index]!;
    path.push(`H ${x(point.evaluatedProposals)} V ${y(point.bestArea)}`);
  }
  if (first) path.push(`H ${x(maxX)}`);
  const referencePath = reference ? [`M ${x(reference.evaluatedProposals)} ${y(reference.area)} H ${x(first?.evaluatedProposals ?? maxX)}`] : [];
  if (reference && first) referencePath.push(`V ${y(first.bestArea)}`);
  return <figure className={styles.areaCurve}>
    <figcaption>{label}{reference ? <span className={styles.areaLegend}>○ {initialLabel}{first ? ` · ● ${verifiedLabel}` : ""}</span> : null}</figcaption>
    <div className={styles.areaPlot}><svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${label}: ${maxX.toLocaleString()}, ${last.area} · ${last.verified ? verifiedLabel : initialLabel}`}>
      <path className={styles.areaAxis} d={`M ${left} ${top} V ${bottom} H ${right}`} />
      {reference ? <path className={styles.areaReferenceLine} d={referencePath.join(" ")} /> : null}
      {first ? <path className={styles.areaLine} d={path.join(" ")} /> : null}
      {reference ? <circle className={styles.areaReferencePoint} cx={x(reference.evaluatedProposals)} cy={y(reference.area)} r="3.5">
        <title>{`0 · ${reference.area} · ${initialLabel}`}</title>
      </circle> : null}
      {points.map(point => <circle key={`${point.evaluatedProposals}-${point.bestArea}`}
        className={styles.areaPoint} cx={x(point.evaluatedProposals)} cy={y(point.bestArea)} r="3.5">
        <title>{`${point.evaluatedProposals.toLocaleString()} · ${point.bestArea} · ${verifiedLabel}`}</title>
      </circle>)}
      {/* AI-REMOVED 2026-10-03:
        Reason: 仅首尾刻度不能标注每次面积下降。Trigger: 用户要求 X 轴记录下降时的提案次数。
        Evidence: 原图仅绘制 0 与累计总数。Replacement: 下方 ticks，密集标签错行。
        Risk: 下降点密集时图表增高。Human Review: Required
        Original code:
        <text x={left} y={height - 4} textAnchor="start">0</text>
        <text x={right} y={height - 4} textAnchor="end">{maxX.toLocaleString()}</text>
      */}
      {ticks.map(tick => <g key={tick.value}>
        <path className={styles.areaTick} d={`M ${tick.x} ${bottom} V ${bottom + 5}`} />
        <text x={tick.labelX} y={bottom + 18} textAnchor="start">{tick.label}</text>
      </g>)}
      {/* AI-REMOVED 2026-10-03:
        Reason: 极值标签由零点和对数刻度替代。Trigger: 用户要求从零开始的对数轴。
        Evidence: 原 Y 轴仅显示最小/最大面积。Replacement: 下方 areaTicks 和两轴末端标签。
        Risk: Low。Human Review: Required
        Original code:
        <text x={left - 5} y={y(maxArea) + 4} textAnchor="end">{maxArea}</text>
        {minArea !== maxArea ? <text x={left - 5} y={y(minArea) + 4} textAnchor="end">{minArea}</text> : null}
      */}
      {areaTicks.map(value => <g key={value}>
        <path className={styles.areaTick} d={`M ${left - 4} ${y(value)} H ${left}`} />
        <text x={left - 7} y={y(value) + 4} textAnchor="end">{value.toLocaleString()}</text>
      </g>)}
      <text x={left} y={16}>{yLabel}</text>
      <text x={right} y={height - 6} textAnchor="end">{xLabel}</text>
    </svg></div>
  </figure>;
}

function PlannerTaskDeleteButton({ disabled, onConfirm, t }: {
  disabled: boolean; onConfirm: () => void; t: AppHost["actions"]["translate"];
}) {
  const [visible, setVisible] = useState(false);
  const dialogState = useMemo(() => createDefaultDialogStateForKey("eda-delete-task"), []);
  const close = () => setVisible(false);
  return <>
    <button type="button" disabled={disabled} onClick={() => setVisible(true)}>{t("eda.deleteTask")}</button>
    <DialogShell dialogKey="eda-delete-task" dialogState={{ ...dialogState, visible }}
      title={t("eda.deleteTask")} titleId="eda-delete-task-title" closeTitle={t("action.close")}
      maximizeTitle="" restoreTitle="" showMaximizeButton={false}
      shellStyle={{ width: "min(420px, 100%)", height: "auto", minHeight: 0 }}
      onClose={close} onToggleMaximized={() => {}}>
      <div className={styles.deleteConfirmation}>
        <p>{t("eda.confirmDelete")}</p>
        <div className={styles.deleteConfirmationActions}>
          <button type="button" onClick={close}>{t("action.cancel")}</button>
          <button type="button" disabled={disabled} onClick={() => {
            if (disabled) return;
            close(); onConfirm();
          }}>{t("eda.deleteTask")}</button>
        </div>
      </div>
    </DialogShell>
  </>;
}

export const BlueprintPlannerDialog = observer(function BlueprintPlannerDialog({ appHost }: { appHost: AppHost }) {
  const controller = appHost.blueprintPlannerDialog;
  useEditorDocumentSnapshot(appHost.workspace.editor, selectDocumentBaseId);
  const available = supportsBlueprintPlanner(appHost.workspace);
  // 移动端和平板使用铺满工作台的不透明规划窗口；桌面最大化仍留有可见底图。
  const immersivePlanner = appHost.state.screenProfile.deviceClass !== "desktop";
  useEffect(() => {
    if (!available) {
      controller.close();
    } else if (controller.dialogState.visible && immersivePlanner) {
      return appHost.mainCanvas.renderBinding?.suspend();
    }
  }, [appHost, available, controller, controller.dialogState.visible, immersivePlanner]);
  const blueprintPlanningEnabled = controller.blueprintPlanningEnabled;
  const planner = appHost.workspace.blueprintPlanner;
  const t = appHost.actions.translate;
  const debugMode = appHost.state.settings.debugMode;
  const regression = useMemo(() => new EdaRegressionController(() => appHost.workspace.blueprintPlanner), [appHost]);
  const regressionDialog = useMemo(() => createDefaultDialogStateForKey("eda-regression"), []);
  useEffect(() => {
    if (!debugMode) { regression.cancel(); regression.close(); }
  }, [debugMode, regression]);
  useEffect(() => { regression.activate(); return () => regression.dispose(); }, [regression]);
  const [, refresh] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [fileBusy, setFileBusy] = useState(false);
  const [copying, setCopying] = useState(false);
  const [copiedTaskId, setCopiedTaskId] = useState<string | null>(null);
  // 成功反馈属于当前打开的副本；切换任务、返回列表或关闭窗口后不再展示。
  useEffect(() => reaction(() => [controller.viewTaskId, controller.wizard.home, controller.dialogState.visible],
    () => setCopiedTaskId(null)), [controller]);
  const [pausingTaskId, setPausingTaskId] = useState<string | null>(null);
  // 暂停要等 Worker 结算及检查点保存完成；窗口隐藏期间也跟随任务解锁清除提示。
  useEffect(() => reaction(() => planner?.state.activeTaskId, () => setPausingTaskId(null)), [planner]);
  // AI-REMOVED 2026-10-13:
  // Reason: 四项优化作为页面内配置，取消首次开始时的额外弹窗状态。
  // Trigger: 用户确认 A 方案，要求与摆放规则组成一体。
  // Evidence: 这两个状态只用于 eda-blueprint-optimizations 弹窗。
  // Replacement: 下方 blueprintPlacementOptions 与底部直接开始规划入口。
  // Risk: Low；权限仍逐任务持久化并在首次规划后锁定。
  // Human Review: Required
  // Original code:
  // const [optimizationTaskId, setOptimizationTaskId] = useState<string | null>(null);
  // const optimizationDialogState = useMemo(() => createDefaultDialogStateForKey("eda-blueprint-optimizations"), []);
  const [recentRate, setRecentRate] = useState<ReturnType<typeof samplePlannerProposalRate>>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [stepsCollapsed, setStepsCollapsed] = useState(false);
  // AI-REMOVED 2026-11-11:
  // Reason: 原表单 details 自动展开由任务向导步骤替代。
  // Trigger: REQ-047 全屏向导；Evidence: 不再渲染 inputs details。
  // Replacement: controller.wizard；Risk: Low；Human Review: Required
  // Original code:
  //   const inputsRef = useRef<HTMLDetailsElement>(null);

  const selectedId = controller.viewTaskId;
  useEffect(() => {
    if (!controller.dialogState.visible) return;
    const interval = setInterval(() => {
      const current = selectedId === null ? null : planner?.queries.getTask(selectedId) ?? null;
      setRecentRate(previous => samplePlannerProposalRate(previous, current));
      refresh(value => value + 1);
    }, 500);
    return () => clearInterval(interval);
  }, [controller.dialogState.visible, planner, selectedId]);
  const revision = planner?.state.revision ?? 0;
  // AI-REMOVED 2026-10-03:
  // Reason: 采样定时器必须跟随选中任务重建。Trigger: 新增提案速度。
  // Evidence: effect 需要 selectedId 作为依赖。Replacement: 上方 effect 前的同名声明。
  // Risk: Low。Human Review: Required
  // Original code:
  // const selectedId = controller.viewTaskId;
  const progress = selectedId === null ? null : planner?.queries.getTask(selectedId) ?? null;
  const pausing = pausingTaskId !== null && pausingTaskId === selectedId && pausingTaskId === controller.activeTaskId;
  const randomSeed = selectedId === null ? null : planner?.queries.getRandomSeed(selectedId) ?? null;
  const result = useMemo(() => {
    void revision;
    return selectedId === null ? null : planner?.queries.getResult(selectedId) ?? null;
  }, [planner, revision, selectedId]);
  const recognition = useMemo(() => {
    void revision;
    const request = selectedId === null ? null : planner?.queries.getLastRequest(selectedId);
    return request && isBlueprintRecognitionRequest(request) ? request : null;
  }, [planner, revision, selectedId]);
  const timeFormatter = useMemo(() => new Intl.DateTimeFormat(appHost.state.settings.locale, {
    month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false,
  }), [appHost.state.settings.locale]);
  const history = useMemo(() => {
    void revision;
    return planner?.queries.listTasks().flatMap(task => {
      const request = planner.queries.getLastRequest(task.taskId);
      if (!blueprintPlanningEnabled && !controller.isTaskVisible(request)) return [];
      // AI-REMOVED 2026-10-09:
      // Reason: 空名称缺少兜底，蓝图优化被识别阶段二分法误标为产线计算。
      // Trigger: 用户要求统一左侧任务标题、类别和布局。
      // Evidence: 新建产线入口传入空名称；优化请求保留 blueprintSource。
      // Replacement: describePlannerHistoryTask。
      // Risk: Low；仅修改展示，不改写任务数据。Human Review: Required
      // Original code:
      // return { ...task, recognizing: !!request && isBlueprintRecognitionRequest(request),
      //   name: request ? isBlueprintRecognitionRequest(request) ? request.input.blueprint.name : request.plan.name : task.taskId };
      const description = describePlannerHistoryTask(request, appHost.workspace.registry, t);
      return [{ ...task, ...description, name: planner.queries.getTaskTitle(task.taskId) ?? description.name,
        timeLabel: timeFormatter.format(task.startedAt) }];
    }) ?? [];
  }, [planner, revision, timeFormatter, appHost.workspace.registry, t, controller, blueprintPlanningEnabled]);
  const supply = useMemo(() => {
    if (!controller.plan) return { view: null, error: null };
    try { return { view: new PlannerSupplyRules(appHost.workspace.registry, controller.plan, controller.options.converterStartup)
      .view(controller.manual.layout?.enabled ? controller.manual.layout.facilities.flatMap(facility => facility.recipeId ? [facility.recipeId] : []) : []), error: null }; }
    catch (failure) { return { view: null, error: failure instanceof Error ? failure.message : String(failure) }; }
  }, [appHost.workspace.registry, controller.plan, controller.options.converterStartup, controller.manual.layout?.enabled, controller.manual.layout?.facilities]);
  const planningStarted = progress !== null && hasPlannerStarted(progress);
  // AI-REMOVED 2026-11-11:
  // Reason: 原表单 details 自动展开由任务向导步骤替代。
  // Trigger: REQ-047 全屏向导；Evidence: 不再渲染 inputs details。
  // Replacement: controller.wizard；Risk: Low；Human Review: Required
  // Original code:
  //   // 切换任务只重置展开状态，保留输入子树，避免重建流程图与供料选择器。
  //   useEffect(() => {
  //     if (inputsRef.current) inputsRef.current.open = !planningStarted;
  //   }, [selectedId, controller.draftRevision, planningStarted, controller.dialogState.visible]);

  if (!available || !controller.dialogState.visible) return null;
  const busy = controller.taskLocked || controller.switchingTask || fileBusy || controller.creatingProductionTask;
  const placementLocked = planningStarted;
  const anyBusy = controller.taskLocked;
  const compact = appHost.state.screenProfile.deviceClass === "mobile";
  const plan = controller.plan;
  const taskDescription = describePlannerHistoryTask(recognition ?? controller.blueprintRequest
    ?? (plan ? { plan, options: controller.options } : null), appHost.workspace.registry, t);
  const taskTitle = controller.taskTitle ?? (controller.blueprintDraft?.name.trim() || taskDescription.name);
  const itemRules = new PlannerItemRules(appHost.workspace.registry, controller.options);
  const blueprintInput = recognition?.input ?? controller.blueprintRequest?.blueprintSource;
  const invalidBlueprintSupply = !!blueprintInput && invalidBlueprintWarehouseSupplies(appHost.workspace.registry, blueprintInput, controller.options).length > 0;
  const boundaryRows = plan && supply.view && !controller.blueprintRequest
    ? collectPlannerItemBoundaries(appHost.workspace.registry, plan, supply.view) : [];
  const invalidWarehouseSupply = invalidBlueprintSupply || boundaryRows.some(row => row.supply && itemRules.requiresWarehouseSupply(row.itemId));
  const validRoundSettings = Number.isSafeInteger(controller.options.evaluationsPerRound) && controller.options.evaluationsPerRound >= 10_000
    && controller.options.evaluationsPerRound % 10_000 === 0;
  const warnLowBudget = controller.options.evaluationsPerRound > 0
    && controller.options.evaluationsPerRound < RECOMMENDED_EVALUATIONS_PER_ROUND;
  // AI-REMOVED 2026-10-03:
  // Reason: 界面不再输入数字，校验与核心数告警由自动调度替代。
  // Trigger: 用户授权自动 CPU 并发。Evidence: Host 按吞吐和响应调节。
  // Replacement: 下方只读自动状态。Risk: Low。Human Review: Required
  // Original code:
  //   const validConcurrency = Number.isSafeInteger(controller.options.concurrency) && controller.options.concurrency! >= 1
  //     && controller.options.concurrency! <= 32;
  //   const hardwareConcurrency = typeof navigator === "undefined" ? undefined : navigator.hardwareConcurrency;
  //   const warnConcurrency = shouldWarnPlannerConcurrency(controller.options.concurrency ?? 1, hardwareConcurrency);
  const act = (action: () => void | Promise<void>) => {
    setError(null);
    try { void Promise.resolve(action()).catch(failure => setError(failure instanceof Error ? failure.message : String(failure))); }
    catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
  };
  const updatePlacementOption = (key: "warehouseBus" | "plantStartup" | "warehousePortPlacement", value: string) => act(async () => {
    if (busy || placementLocked) return;
    if ((!controller.blueprintRequest && !recognition) || selectedId === null) { controller.updateOptions({ [key]: value }); return; }
    if (!planner) return;
    setFileBusy(true);
    try {
      const options = { ...toJS(controller.options), [key]: value };
      if (options.warehousePortPlacement === "full-side") options.warehouseBus = "straight";
      await planner.actions.updateBlueprintOptions(selectedId, options);
      if (controller.viewTaskId === selectedId) controller.updateOptions(options);
    } finally { setFileBusy(false); }
  });
  // AI-REMOVED 2026-10-13:
  // Reason: 布局字段重复渲染；抽出两种任务共用的布局分组。
  // Trigger: 用户批准 EDA 选项分组与 CPU/GPU switch，并要求平板视觉验证。
  // Evidence: 原蓝图分组与下方通用网格分别渲染 OPTION_FIELDS。
  // Replacement: 本文件 layoutOptions / blueprintPlacementOptions。
  // Risk: Low；保持原有参数、任务锁定和下一轮执行语义。
  // Human Review: Required
  // Original code:
  //   const blueprintPlacementOptions = blueprintInput ? <div className={styles.blueprintPlacement}>
  //     <fieldset className={`${styles.options} ${styles.placementRules}`} disabled={busy}>
  //       {OPTION_FIELDS.filter(field => field.key !== "plantStartup").map(field => <label key={field.key}><span>{t(field.label)}</span>
  //         <select disabled={placementLocked || field.key === "warehouseBus" && controller.options.warehousePortPlacement === "full-side"}
  //           value={controller.options[field.key]} onChange={event => updatePlacementOption(field.key, event.target.value)}>
  //           {field.choices.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
  //         </select></label>)}
  //     </fieldset>
  //     <section aria-labelledby="eda-optimization-options-title">
  //       <div className={styles.optimizationHeading}><strong id="eda-optimization-options-title">{t("eda.optimizationOptions")}</strong></div>
  //       <div className={styles.optimizationChoices}>
  //         {(["reassignPorts", "reassignConnections", "rebuildLogistics", "mergeBoundaryFacilities"] as const).map(key => <label key={key} className={styles.optimizationChoice}>
  //           <span><strong>{t(`eda.optimization.${key}`)}</strong><small id={`eda-${key}-description`}>{t(`eda.optimization.${key}.description`)}</small></span>
  //           <input type="checkbox" role="switch" aria-label={t(`eda.optimization.${key}`)} aria-describedby={`eda-${key}-description`}
  //             checked={(controller.options.blueprintOptimizations ?? DEFAULT_BLUEPRINT_OPTIMIZATIONS)[key]} disabled={busy || placementLocked}
  //             onChange={event => {
  //               const checked = event.currentTarget.checked;
  //               act(async () => {
  //                 if (!planner || !selectedId || planningStarted || busy) return;
  //                 setFileBusy(true);
  //                 const previous = toJS(controller.options);
  //                 try {
  //                   const options = { ...previous, blueprintOptimizations: {
  //                     ...(previous.blueprintOptimizations ?? DEFAULT_BLUEPRINT_OPTIMIZATIONS), [key]: checked,
  //                   } };
  //                   controller.updateOptions(options);
  //                   await planner.actions.updateBlueprintOptions(selectedId, options);
  //                   if (controller.viewTaskId === selectedId) controller.updateOptions(options);
  //                 } catch (failure) {
  //                   if (controller.viewTaskId === selectedId) controller.updateOptions(previous);
  //                   throw failure;
  //                 } finally { setFileBusy(false); }
  //               });
  //             }} />
  //         </label>)}
  //       </div>
  //     </section>
  //   </div> : null;
  // AI-REMOVED 2026-10-13:
  // Reason: 混合网格按用途拆分，CPU/GPU 复选框改为现有 switch 视觉。
  // Trigger: 用户批准 EDA 选项分组与 CPU/GPU switch，并要求平板视觉验证。
  // Evidence: 布局、启动、预算、计算资源同处一个 fieldset。
  // Replacement: 本文件布局规则、启动方式、计算设置 fieldset。
  // Risk: Low；保持原有参数、任务锁定和下一轮执行语义。
  // Human Review: Required
  // Original code:
  //             <fieldset className={styles.options} disabled={busy}>
  //               {OPTION_FIELDS.filter(() => !controller.blueprintRequest).map(field => <label key={field.key}><span>{t(field.label)}</span>
  //                 <select disabled={placementLocked || field.key === "warehouseBus" && controller.options.warehousePortPlacement === "full-side"} value={controller.options[field.key]}
  //                   onChange={event => updatePlacementOption(field.key, event.target.value)}>
  //                   {field.choices.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
  //                 </select></label>)}
  //               {/* AI-REMOVED 2026-09-30: 用户批准删除时间预算；替代：下方提案预算。Risk: Low。Human Review: Required
  //               <label><span>{t("eda.budget")}</span><input type="number" min="10" step="10" value={controller.options.budgetMs / 1000}
  //                 onChange={event => controller.updateOptions({ budgetMs: Number(event.target.value) * 1000 })} /></label>
  //               */}
  //               <label><span>{t("eda.evaluationsPerRound")}</span><input type="number" min="1" step="1"
  //                 value={controller.options.evaluationsPerRound === 0 ? "" : controller.options.evaluationsPerRound / 10_000}
  //                 onChange={event => controller.updateOptions({ evaluationsPerRound: Number(event.target.value) * 10_000 })} /></label>
  //               {/* AI-REMOVED 2026-10-03:
  //                 Reason: 并发数不再由用户手填。Trigger: 用户确认自动并发。
  //                 Evidence: Planner 自动调度与 activeWorkerCount 契约。
  //                 Replacement: 下方自动状态输出。Risk: Low。Human Review: Required
  //                 Original code:
  //               <label><span>{t("eda.concurrency")}</span><input type="number" min="1" max="32" step="1"
  //                 value={controller.options.concurrency ?? 1}
  //                 aria-describedby={warnConcurrency ? "eda-concurrency-warning" : undefined}
  //                 onChange={event => controller.updateOptions({ concurrency: Number(event.target.value) })} />
  //                 {warnConcurrency ? <span id="eda-concurrency-warning" role="status" className={styles.error}>
  //                   {t("eda.concurrencyWarning").replace("{cores}", String(hardwareConcurrency))}
  //                 </span> : null}</label>
  //               */}
  //               {/* AI-REMOVED 2026-10-03:
  //                 Reason: 只读并发数不能切换单 Worker，而且搜索与验证交替会显示 0/1。
  //                 Trigger: 用户要求 CPU+GPU 复选框。Evidence: Windows 真机决策记录。
  //                 Replacement: 下方复选框。Risk: Low。Human Review: Required
  //                 Original code:
  //               <label><span>{t("eda.concurrency")}</span><output>
  //                 {progress?.status === "running" ? t("eda.activeConcurrency").replace("{count}", String(progress.activeWorkerCount ?? 0))
  //                   : t("eda.autoConcurrency")}
  //               </output></label>
  //               */}
  //               <div className={styles.acceleration}>
  //                 <label className={styles.parallel}><input type="checkbox" checked={controller.options.concurrency === "auto"}
  //                   onChange={event => controller.updateOptions({ concurrency: event.target.checked ? "auto" : 1 })} />
  //                   <span>{t("eda.concurrency")}</span></label>
  //                 <label className={styles.parallel}><input type="checkbox" checked={controller.options.gpu === true}
  //                   onChange={event => controller.updateOptions({ gpu: event.target.checked })} />
  //                   <span>{t("eda.gpu")}</span></label>
  //               </div>
  //               {!controller.blueprintRequest ? <label><span>{t("eda.converterStartup")}</span>
  //                 <select disabled={progress !== null} value={controller.options.converterStartup ?? "reject"}
  //                   onChange={event => controller.updateOptions({ converterStartup: event.target.value as "manual" | "tank" | "reject" })}>
  //                   <option value="manual">{t("eda.converterStartupManual")}</option>
  //                   <option value="tank">{t("eda.converterStartupTank")}</option>
  //                   <option value="reject">{t("eda.converterStartupReject")}</option>
  //                 </select></label> : null}
  //             </fieldset>
  const layoutOptions = <fieldset className={styles.optionGroup} disabled={busy}>
    <legend>{t("eda.layoutRules")}</legend>
    <div className={`${styles.options} ${styles.placementRules}`}>
      {OPTION_FIELDS.filter(field => field.key !== "plantStartup").map(field => <BlueprintPlannerChoice key={field.key}
        label={t(field.label)} value={controller.options[field.key]}
        disabled={busy || placementLocked || field.key === "warehouseBus" && controller.options.warehousePortPlacement === "full-side"}
        disabledReason={controller.taskLocked || placementLocked ? t("eda.manual.reasonTaskLocked")
          : busy ? t("eda.manual.reasonBusy") : t("eda.manual.reasonFullSideShape")}
        choices={field.choices.map(([value, label]) => ({ value, label: t(label) }))}
        onChange={value => updatePlacementOption(field.key, value)} />)}
    </div>
  </fieldset>;
  const blueprintPlacementOptions = blueprintInput ? <div className={styles.blueprintPlacement}>
    {layoutOptions}
    <section className={styles.optionGroup} aria-labelledby="eda-optimization-options-title">
      <div className={styles.optimizationHeading}><strong id="eda-optimization-options-title">{t("eda.optimizationOptions")}</strong></div>
      <div className={styles.optimizationChoices}>
        {(["reassignPorts", "reassignConnections", "rebuildLogistics", "mergeBoundaryFacilities"] as const).map(key => <label key={key} className={styles.optimizationChoice}>
          <span><strong>{t(`eda.optimization.${key}`)}</strong><small id={`eda-${key}-description`}>{t(`eda.optimization.${key}.description`)}</small></span>
          <input type="checkbox" role="switch" aria-label={t(`eda.optimization.${key}`)} aria-describedby={`eda-${key}-description`}
            checked={(controller.options.blueprintOptimizations ?? DEFAULT_BLUEPRINT_OPTIMIZATIONS)[key]} disabled={busy || placementLocked}
            onChange={event => {
              const checked = event.currentTarget.checked;
              act(async () => {
                if (!planner || !selectedId || planningStarted || busy) return;
                setFileBusy(true);
                const previous = toJS(controller.options);
                try {
                  const options = { ...previous, blueprintOptimizations: {
                    ...(previous.blueprintOptimizations ?? DEFAULT_BLUEPRINT_OPTIMIZATIONS), [key]: checked,
                  } };
                  controller.updateOptions(options);
                  await planner.actions.updateBlueprintOptions(selectedId, options);
                  if (controller.viewTaskId === selectedId) controller.updateOptions(options);
                } catch (failure) {
                  if (controller.viewTaskId === selectedId) controller.updateOptions(previous);
                  throw failure;
                } finally { setFileBusy(false); }
              });
            }} />
        </label>)}
      </div>
    </section>
  </div> : null;
  const select = (id: string) => {
    if (controller.taskLocked && id !== controller.activeTaskId) return;
    const request = planner?.queries.getLastRequest(id);
    act(() => controller.selectTask(id, request ?? undefined));
  };
  const openProductionPlanning = () => {
    if (controller.taskLocked || fileBusy || !supportsDialog(appHost.workspace, "toolbox", "production-planning")) return;
    controller.close();
    appHost.internalActions.setDialogTab("toolbox", "production-planning");
    appHost.internalActions.openDialog("toolbox");
  };
  const startNewProductionPlanning = () => {
    if (controller.taskLocked || fileBusy || !supportsDialog(appHost.workspace, "toolbox", "production-planning")) return;
    controller.close();
    appHost.internalActions.startNewProductionPlanning();
  };
  const place = (source: "mouse" | "touch") => act(() => {
    const editor = appHost.workspace.editor;
    if (result === null || editor === null) return;
    const entered = enterBlueprintPlacement({ canvas: appHost.mainCanvas, editor,
      record: { ...result.blueprint, parentFolderId: result.folderId }, source, initialMousePosition: null });
    if (entered.status === "handled") controller.close(); else setError(t("eda.placeFailed"));
  });
  // AI-REMOVED 2026-11-12:
// Reason: 准备、保存与开算必须读取同一份规范化输入，避免 UI 与控制器生成不同指纹。
// Trigger: REQ-048 准备依赖键与异步采纳闭环。
// Evidence: getConfiguredRequest 原先在组件单独裁剪供给和物料策略。
// Replacement: BlueprintPlannerDialogController.getRequest
// Risk: 需回归策略收敛和草稿保存。
// Human Review: Required
// Original code:
// const getConfiguredRequest = () => {
//     const request = controller.getRequest();
//     if (request.blueprintSource) return request;
//     // 保存当前可见路线的确定选择，隐藏上游不成为额外的供给授权。
//     const supplyPolicies = supply.view?.rows.flatMap(row => !row.inherited && row.policy ? [row.policy] : []) ?? request.plan.supplyPolicies;
//     const rules = new PlannerItemRules(appHost.workspace.registry, request.options);
//     const itemPolicies = supply.view ? collectPlannerItemBoundaries(appHost.workspace.registry, request.plan, supply.view).map(row => ({
//       itemId: row.itemId, ...(row.supply ? { supply: rules.supply(row.itemId) } : {}),
//       ...(row.output ? { output: rules.output(row.itemId) } : {}),
//       ...(row.byproducts ? { byproducts: rules.byproducts(row.itemId) } : {}),
//     })) : request.options.itemPolicies;
//     return { ...request, plan: { ...request.plan, supplyPolicies }, options: { ...request.options, itemPolicies } };
//   };
const getConfiguredRequest = () => controller.getRequest();
  const download = () => act(async () => {
    // AI-REMOVED 2026-10-04:
    // Reason: 下载入口需要支持尚未启动的配置草稿。
    // Trigger: 用户要求创建任务即可下载。
    // Evidence: 草稿有 plan，但 viewTaskId 为 null；原分支直接返回。
    // Replacement: 下方按任务 ID 导出检查点或调用 exportDraft。
    // Risk: Low。Human Review: Required
    // Original code:
    // if (!planner || selectedId === null) return;
    // const url = URL.createObjectURL(new Blob([JSON.stringify(planner.queries.exportTask(selectedId))], { type: "application/json" }));
    if (!planner || selectedId === null && plan === null) return;
    if (selectedId !== null && !controller.blueprintRequest && !planningStarted) await controller.saveProductionTask(getConfiguredRequest());
    const file = selectedId === null ? { ...planner.queries.exportDraft(getConfiguredRequest()), title: controller.taskTitle ?? undefined }
      : planner.queries.exportTask(selectedId);
    const url = URL.createObjectURL(new Blob([JSON.stringify(file)], { type: "application/json" }));
    const link = document.createElement("a");
    const timestamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
    link.href = url; link.download = `${(controller.taskTitle || plan?.name || controller.blueprintDraft?.name || "eda-task").replace(/[/\\:*?"<>|]/g, "-")}_${timestamp}.eda-task.json`;
    link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  const elapsed = formatPlannerElapsed(progress?.elapsedMs ?? 0, [t("eda.elapsedDay"), t("eda.elapsedHour"), t("eda.elapsedMinute"), t("eda.elapsedSecond")]);
  const rate = progress?.status !== "running" ? 0 : recentRate?.taskId === progress.taskId
    && recentRate.roundStart === progress.evaluatedProposals - progress.roundEvaluatedProposals ? recentRate.rate : null;
  const statusLabel = (status: string, taskId: string) => {
    const task = planner?.queries.getTask(taskId);
    return t(pausing && taskId === pausingTaskId ? "eda.pausing"
      : status === "running" ? "eda.running" : status === "saving" ? "eda.saving"
      : status === "failed" || status === "save-failed" ? "eda.failed" : status === "completed" ? "eda.saved"
      : task && task.phase !== "identification" && !hasPlannerStarted(task) ? "eda.notStarted" : "eda.paused");
  };
  const draft = controller.wizard.draft;
  const home = controller.wizard.home;
  const advancedEnabled = !controller.blueprintRequest && controller.manual.layout?.enabled === true;
  const visibleSteps = visiblePlannerSteps(advancedEnabled);
  const requestedStep: PlannerStep = planningStarted ? "result" : recognition ? "confirm"
    : draft.step === "manual" && !advancedEnabled ? "manual-options" : draft.step;
  const step: PlannerStep = !planningStarted && requestedStep === "manual" && controller.manual.absoluteOrientationIncomplete
    ? "manual-options" : requestedStep;
  const stepIndex = visibleSteps.indexOf(step);
  const hasWarehouseSupply = boundaryRows.some(row => row.supply && itemRules.supply(row.itemId) === "warehouse")
    || !!blueprintInput?.boundaries.some(boundary => boundary.direction === "input" && boundary.kind === "facility"
      && boundary.itemId !== null && itemRules.isSolid(boundary.itemId));
  const dimensionMode = plannerDimensionMode(hasWarehouseSupply, controller.options.warehouseBus);
  const exactLengthFeasible = !!blueprintInput || !plan || !controller.manual.hasCurrentLayoutFormat
    || isPlannerExactBaseLengthFeasible(appHost.workspace.registry, controller.getRequest());
  const position = advancedEnabled ? controller.manual.layout?.boundary?.position : null;
  const implicitBaseLength = controller.options.dimensionLimits?.exactBaseLength === undefined && position?.left != null && position.right != null
    ? position.right - position.left : undefined;
  const invalidBoundary = invalidWarehouseSupply || !exactLengthFeasible
    || !draft.isDimensionsValid(dimensionMode, implicitBaseLength !== undefined);
  const dimensionOptions = (compactCanvas: boolean) => <BlueprintPlannerAdvanced draft={draft} mode={dimensionMode}
    disabled={busy} t={t} conflict={!exactLengthFeasible} allowExact={!blueprintInput} shape={controller.options.warehouseBus}
    compactCanvas={compactCanvas} implicitBaseLength={implicitBaseLength} onReleaseFixedWidth={controller.manual.releaseFixedBaseSide}
    onAxisModeChange={(axis, mode) => {
      if (advancedEnabled && axis === "base" && mode !== "exact") controller.manual.releaseFixedBaseSide();
      draft.setAxisMode(axis, mode);
    }} />;
  const invalidInput = Boolean(supply.error) || Boolean(supply.view?.issues.length) || !!plan?.containsModules;
  const stepKeys = visibleSteps.map(id => ({ id, key: `eda.wizard.${id === "confirm" ? "plan" : id === "name" ? "naming" : id}` }));
  const returnHome = () => act(async () => {
    setFileBusy(true);
    try {
      if (!planningStarted && plan && !controller.blueprintRequest) await controller.saveProductionTask(getConfiguredRequest());
      controller.wizard.showHome();
    } finally { setFileBusy(false); }
  });
  // AI-REMOVED 2026-11-22:
  // Reason: 统一离页保存和确认。Trigger: 侧栏跳转遗留当前页待复核。
  // Evidence: visitStep 只保存，advance 另行确认。Replacement: 下方 visitStep 与 canConfirmStep。
  // Risk: 导航校验变化。Human Review: Required
  // Original code:
  //   const visitStep = (id: PlannerStep) => act(async () => {
  //     if (!draft.canVisit(id) || busy) return;
  //     if ((id === "manual" || id === "result") && !controller.manual.canEnterManualCanvas) {
  //       draft.setStep(controller.manual.absoluteOrientationIncomplete ? "manual-options" : "boundary");
  //       return;
  //     }
  //     setFileBusy(true);
  //     try {
  //       if (plan && !controller.blueprintRequest) {
  //         if (id === "result") await controller.manual.prepare(getConfiguredRequest());
  //         await controller.saveProductionTask(getConfiguredRequest());
  //       }
  //       draft.setStep(id);
  //     } finally { setFileBusy(false); }
  //   });
  //   const advance = () => act(async () => {
  //     setFileBusy(true);
  //     try {
  //       if (step === "manual-options" && controller.manual.absoluteOrientationIncomplete
  //         || step === "boundary" && !controller.manual.canEnterManualCanvas) return;
  //       if ((step === "manual-options" || step === "manual" || step === "boundary") && controller.manual.layout?.enabled) {
  //         await controller.manual.prepare(getConfiguredRequest());
  //         if (step === "manual" && controller.manual.blocked(appHost.workspace.registry)) return;
  //       }
  //       if (plan && !controller.blueprintRequest) await controller.saveProductionTask(getConfiguredRequest());
  //       draft.confirmStep(step);
  //       draft.setStep(visibleSteps[stepIndex + 1] ?? "result");
  //     } finally { setFileBusy(false); }
  //   });
  const canConfirmStep = () => !!plan && step !== "result"
    && !(step === "confirm" && plan.containsModules)
    && !((step === "production" || step === "layout") && invalidInput)
    && !(step === "layout" && invalidBoundary)
    && !(step === "manual-options" && controller.manual.absoluteOrientationIncomplete)
    && !(step === "manual" && (invalidBoundary || controller.manual.blocked(appHost.workspace.registry)));
  const visitStep = (id: PlannerStep, advancing = false) => act(async () => {
    if (busy || id === step || (!advancing && !draft.canVisit(id))) return;
    const destination = (id === "manual" || id === "result") && controller.manual.absoluteOrientationIncomplete
      ? "manual-options"
      : id === "result" && advancedEnabled && !controller.manual.canEnterManualCanvas ? "manual" : id;
    if (destination === step) return;
    setFileBusy(true);
    try {
      const manualStep = step === "manual-options" || step === "manual";
      if (plan && !controller.blueprintRequest && controller.manual.layout?.enabled
        && (destination === "result" ? controller.manual.needsPreparation : manualStep && canConfirmStep())) {
        await controller.manual.prepare(getConfiguredRequest());
      }
      const confirm = canConfirmStep();
      if (advancing && !confirm) return;
      if (plan && !controller.blueprintRequest) await controller.saveProductionTask(getConfiguredRequest());
      if (confirm) draft.confirmStep(step);
      draft.setStep(destination);
    } finally { setFileBusy(false); }
  });
  return <><DialogShell dialogKey="blueprint-planner" dialogState={{ ...controller.dialogState, maximized: true }}
    title={t("eda.title")} titleId="blueprint-planner-title" closeTitle={t("action.close")}
    maximizeTitle={t("dialog.maximize")} restoreTitle={t("dialog.restore")} showMaximizeButton={false}
    onClose={controller.close} onToggleMaximized={controller.toggleMaximized}
    immersiveMaximized={immersivePlanner}>
    <div data-profile={appHost.state.screenProfile.deviceClass} className={`${styles.content} ${wizardStyles.workspace} ${compact ? styles.compact : ""} ${appHost.state.screenProfile.deviceClass === "tablet" ? styles.tablet : ""}`}>
      <input ref={inputRef} type="file" accept=".json,application/json" hidden disabled={busy} onChange={event => {
        const file = event.target.files?.[0]; event.target.value = "";
        if (!file || !planner || busy) return;
        act(async () => {
          setFileBusy(true);
          try {
            if (file.size > 100 * 1024 * 1024) throw new Error(t("eda.fileTooLarge"));
            const id = await planner.actions.importTask(await readPlannerTaskFile(file, appHost.workspace.registry));
            await controller.selectTask(id, planner.queries.getLastRequest(id) ?? undefined);
          } finally { setFileBusy(false); }
        });
      }} />
      {home ? <main className={wizardStyles.home} aria-label={t("eda.history")}>
        <header className={wizardStyles.homeHeading}><div><h2>{t("eda.history")}</h2><span>{history.length}</span></div>
          <div className={wizardStyles.homeActions}>
            {debugMode ? <button type="button" data-testid="eda-regression-open" onClick={regression.open}>{t("eda.regression.title")}</button> : null}
            <button type="button" disabled={busy} onClick={() => inputRef.current?.click()}>{t("eda.importTask")}</button>
            <button type="button" className={wizardStyles.primary} disabled={busy} onClick={startNewProductionPlanning}>＋ {t("eda.newTask")}</button>
          </div>
        </header>
        <div className={wizardStyles.taskGrid}>
          {history.length === 0 ? <div className={wizardStyles.emptyHome}><p>{t("eda.noHistory")}</p>
            <button type="button" disabled={busy} onClick={openProductionPlanning}>{t("eda.openProductionPlanning")}</button></div> : history.map(task =>
            <button type="button" key={task.taskId} aria-label={task.name} className={wizardStyles.taskCard}
              disabled={fileBusy || controller.creatingProductionTask || anyBusy && task.taskId !== controller.activeTaskId}
              onClick={() => select(task.taskId)}>
              {/* AI-REMOVED 2026-11-19:
              Reason: 合并标题与状态，时间并入次行；移除独占空间的箭头。
              Trigger: 用户要求缩小卡片并增加有效信息。
              Evidence: 原布局三行之间各留 22px，平板首屏仅显示三张。
              Replacement: 下方紧凑标题、元数据与已有计算统计。
              Risk: 长标题最多显示两行，完整名称由 title 与 aria-label 保留。Human Review: Required
              Original code:
              <div className={wizardStyles.cardTop}><span>{t(task.categoryKey)}</span><span className={wizardStyles.status}
                data-running={task.taskId === controller.activeTaskId}>{statusLabel(task.status, task.taskId)}</span></div>
              <strong>{task.name}</strong>
              <div className={wizardStyles.cardBottom}><time dateTime={new Date(task.startedAt).toISOString()}>{task.timeLabel}</time>
                {task.bestArea !== null ? <span>{t("eda.bestArea")} {task.bestArea}</span> : null}<span aria-hidden="true">→</span></div>
              */}
              <div className={wizardStyles.cardTop}><strong title={task.name}>{task.name}</strong><span className={wizardStyles.status}
                data-running={task.taskId === controller.activeTaskId}>{statusLabel(task.status, task.taskId)}</span></div>
              <div className={wizardStyles.cardMeta}><span>{t(task.categoryKey)}</span>
                <time dateTime={new Date(task.startedAt).toISOString()}>{task.timeLabel}</time></div>
              {task.bestArea !== null || task.evaluatedProposals > 0 ? <div className={wizardStyles.cardBottom}>
                {task.bestArea !== null ? <span>{t("eda.bestArea")} <strong>{task.bestArea.toLocaleString(appHost.state.settings.locale)}</strong></span> : null}
                {task.evaluatedProposals > 0 ? <span title={`${t("eda.totalProposals")} ${task.evaluatedProposals.toLocaleString(appHost.state.settings.locale)}`}>
                  {t("eda.totalProposals")} <strong>{task.evaluatedProposals.toLocaleString(appHost.state.settings.locale, { notation: "compact", maximumFractionDigits: 1 })}</strong></span> : null}
              </div> : null}
            </button>)}
        </div>
        {error ? <p role="alert" className={styles.error}>{error}</p> : null}
      </main> : <div className={styles.main}>
        <div className={wizardStyles.body} data-recognition={!!recognition} data-steps-collapsed={!recognition && stepsCollapsed}>
        {!recognition ? <nav className={wizardStyles.steps} aria-label={t("eda.wizard.steps")}>
          <button type="button" className={wizardStyles.stepsToggle} aria-expanded={!stepsCollapsed}
            aria-label={t(stepsCollapsed ? "eda.wizard.expandSteps" : "eda.wizard.collapseSteps")}
            title={t(stepsCollapsed ? "eda.wizard.expandSteps" : "eda.wizard.collapseSteps")}
            onClick={() => setStepsCollapsed(value => !value)}>
            <WorkbenchIcon kind={stepsCollapsed ? "panel-left-open" : "panel-left-close"} />
          </button>
          {stepKeys.map(({ id, key }, index) => <button key={key} type="button" aria-label={t(key)} aria-current={step === id ? "step" : undefined}
            data-state={draft.reviewSteps.has(id) ? "review" : draft.completedSteps.has(id) ? "completed" : draft.canVisit(id) ? "visited" : "unvisited"}
            title={t(draft.reviewSteps.has(id) ? "eda.wizard.needsReview" : draft.canVisit(id) ? "eda.wizard.visited" : "eda.wizard.notVisited")}
            disabled={planningStarted || busy || !draft.canVisit(id)} onClick={() => visitStep(id)}>
            <span aria-hidden="true">{stepsCollapsed ? null : draft.reviewSteps.has(id) ? "!" : draft.completedSteps.has(id) ? "✓" : index}</span><strong hidden={stepsCollapsed}>{t(key)}</strong></button>)}
        </nav> : null}
        <div className={`${styles.scroll} ${wizardStyles.pageScroll}`} data-step={step}>
          {draft.resetFields.size > 0 ? <div role="status" className={wizardStyles.adjustments}>
            <span>{t("eda.wizard.resetNotice").replace("{fields}", [...draft.resetFields].map(t).join("、"))}</span>
            <button type="button" aria-label={t("action.close")} onClick={draft.dismissResets}>×</button>
          </div> : null}
          {recognition && controller.blueprintDraft ? <>{blueprintPlacementOptions}
            <BlueprintIdentification key={controller.blueprintDraft.blueprintId} appHost={appHost} blueprint={controller.blueprintDraft} taskId={selectedId} />
          </> : plan ? <>
            {!planningStarted && step !== "result" ? <>
              <section hidden={step !== "confirm"} className={wizardStyles.stepPanel} aria-label={t("eda.wizard.plan")}>
                {controller.blueprintRequest?.blueprintSource ? <BlueprintIdentification
                  key={controller.blueprintRequest.blueprintSource.blueprint.blueprintId} appHost={appHost}
                  blueprint={controller.blueprintRequest.blueprintSource.blueprint} taskId={selectedId} /> : null}
                <div className={wizardStyles.flow}>
                  <PlannerTaskFlow key={selectedId ?? "draft"} plan={plan} options={controller.options} registry={appHost.workspace.registry} t={t} />
                </div>
              </section>
              {step === "name" ? <section className={`${wizardStyles.stepPanel} ${wizardStyles.naming}`} aria-label={t("eda.wizard.naming")}>
                <h2>{t("eda.wizard.naming")}</h2>
                <BlueprintPlannerTaskTitle key={`title:${selectedId ?? controller.draftRevision}`} title={taskTitle} startEditing
            disabled={fileBusy || controller.creatingProductionTask || plan === null && controller.blueprintDraft === null}
            onSave={value => controller.renameTask(value)} t={t} />
              </section> : null}
              <section hidden={step !== "production"} className={wizardStyles.stepPanel} aria-label={t("eda.wizard.production")}>
                {!controller.blueprintRequest ? <>
                  {supply.view ? <><BlueprintPlannerEnvironment plan={plan} registry={appHost.workspace.registry} view={supply.view} disabled={busy}
                    isTouch={appHost.state.screenProfile.hasTouch} onChange={controller.updateSupplyPolicy}
                    onPickRecipe={(itemId, recipes) => act(async () => {
                      const item = appHost.workspace.registry.queries.findItemDefinition(itemId);
                      const recipeId = await appHost.recipePicker.pickRecipe({ includeInactiveActivityRecipes: false,
                        title: `${t("productionPlanning.chooseRecipe")} · ${item ? t(item.nameKey) : itemId}`, recipes });
                      if (recipeId && controller.plan === plan && controller.viewTaskId === selectedId && !planningStarted)
                        controller.updateSupplyPolicy({ itemId, source: "production", recipeId });
                    })} t={t} />
                  <BlueprintPlannerItemPolicies plan={plan} registry={appHost.workspace.registry} environment={supply.view}
                    options={controller.options} disabled={busy} onChange={controller.updateItemPolicy} t={t} /></> : null}
                  <fieldset className={styles.optionGroup} disabled={busy}><legend>{t("eda.startupOptions")}</legend>
                    <div className={styles.options}>
                      {OPTION_FIELDS.filter(field => field.key === "plantStartup").map(field => <BlueprintPlannerChoice key={field.key}
                        label={t(field.label)} value={controller.options[field.key]} choices={field.choices.map(([value, label]) => ({ value, label: t(label) }))}
                        onChange={value => updatePlacementOption(field.key, value)} />)}
                      <BlueprintPlannerChoice label={t("eda.converterStartup")} value={controller.options.converterStartup ?? "reject"}
                        onChange={converterStartup => controller.updateOptions({ converterStartup })} choices={[
                          { value: "manual", label: t("eda.converterStartupManual") }, { value: "tank", label: t("eda.converterStartupTank") },
                          { value: "reject", label: t("eda.converterStartupReject") },
                        ]} />
                    </div>
                  </fieldset>
                </> : <p>{t("eda.wizard.blueprintProduction")}</p>}
              </section>
              <section hidden={step !== "layout"} className={wizardStyles.stepPanel} aria-label={t("eda.wizard.layout")}>
                {step === "layout" ? <>{blueprintInput ? blueprintPlacementOptions : layoutOptions}
                  {dimensionOptions(false)}</> : null}
                {/* AI-REMOVED 2026-12-02:
                  Reason: 两轴配置在布局页和高级画布共用组件。Trigger: ST3-RQ-015。
                  Evidence: dimensionOptions 复用控制项。Replacement: 上方调用。
                  Risk: 定位轴模式需校验。Human Review: Required。Original code:
                <BlueprintPlannerAdvanced draft={draft} mode={dimensionMode} disabled={busy} t={t} conflict={!exactLengthFeasible} allowExact={!blueprintInput} shape={controller.options.warehouseBus}
                  implicitBaseLength={controller.manual.layout?.enabled && controller.options.dimensionLimits?.exactBaseLength === undefined
                    && controller.manual.layout.boundary?.position?.left !== null && controller.manual.layout.boundary?.position?.left !== undefined
                    && controller.manual.layout.boundary.position.right !== null
                    ? controller.manual.layout.boundary.position.right - controller.manual.layout.boundary.position.left : undefined}
                  onReleaseFixedWidth={controller.manual.releaseFixedBaseSide}
                  onAxisModeChange={(axis, mode) => {
                    if (axis === "base" && mode !== "exact") controller.manual.releaseFixedBaseSide();
                    draft.setAxisMode(axis, mode);
                  }} />
                */}
              </section>
              {/* AI-REMOVED 2026-11-11:
                Reason: 人工步骤从占位升级为真实设备约束编辑。
                Trigger: REQ-047 人工摆放功能授权。
                Evidence: 新的准备契约与可更新预览场景。
                Replacement: BlueprintPlannerManual。
                Risk: Low。Human Review: Required。
                Original code:
                {step === 4 ? <section className={wizardStyles.manual} aria-label={t("eda.wizard.manual")}>
                  <label className={wizardStyles.check}><input type="checkbox" checked={false} disabled />{t("eda.wizard.manualPreset")}</label>
                </section> : null}
              */}
              {step === "manual-options" && !controller.blueprintRequest ? <BlueprintPlannerManualOptions appHost={appHost} disabled={busy} /> : null}
              {step === "manual" && !controller.blueprintRequest ? <BlueprintPlannerManual appHost={appHost} request={getConfiguredRequest()} disabled={busy}
                boundaryOptions={<div className={`${wizardStyles.canvasBoundaryOptions} ${styles.canvasPlacementRules}`}>{layoutOptions}{dimensionOptions(true)}</div>} /> : null}
              {/* AI-REMOVED 2026-12-02:
                Reason: 独立存取口步骤合并至画布。Trigger: ST3-RQ-015。
                Evidence: 逐口选择和边界控制与 BlueprintPlannerManual 共享任务。Replacement: 上方画布。
                Risk: 导航与条件变更需验收。Human Review: Required。Original code:
                {step === "boundary" && !controller.blueprintRequest ? <BlueprintPlannerBoundary appHost={appHost} request={getConfiguredRequest()} disabled={busy} /> : null}
              */}
            </> : <BlueprintPlannerSummary appHost={appHost} supply={supply.view} mode={dimensionMode} />}

            {invalidWarehouseSupply ? <p role="alert" className={styles.error}>{t("eda.portsSupplyInvalid")}</p> : null}
            {supply.error && !controller.blueprintRequest ? <p role="alert" className={styles.error}>{supply.error}</p> : null}
            {plan.containsModules ? <p role="alert" className={styles.error}>{t("eda.modulesUnsupported")}</p> : null}
          </> : null}
          {plan !== null && step === "result" ? <div className={wizardStyles.runSettings}>
            <fieldset className={styles.optionGroup} disabled={busy}>
              <legend>{t("eda.computationOptions")}</legend>
              <div className={styles.options}>
              {/* AI-REMOVED 2026-09-30: 用户批准删除时间预算；替代：下方提案预算。Risk: Low。Human Review: Required
              <label><span>{t("eda.budget")}</span><input type="number" min="10" step="10" value={controller.options.budgetMs / 1000}
                onChange={event => controller.updateOptions({ budgetMs: Number(event.target.value) * 1000 })} /></label>
              */}
              <label><span>{t("eda.evaluationsPerRound")}</span><input type="number" min="1" step="1"
                aria-describedby={warnLowBudget ? "eda-low-budget-warning" : undefined}
                value={controller.options.evaluationsPerRound === 0 ? "" : controller.options.evaluationsPerRound / 10_000}
                onChange={event => controller.updateOptions({ evaluationsPerRound: Number(event.target.value) * 10_000 })} /></label>
              {warnLowBudget ? <p id="eda-low-budget-warning" role="status" className={styles.budgetWarning}>
                {t("eda.lowBudgetWarning")}
              </p> : null}
              {/* AI-REMOVED 2026-10-03:
                Reason: 并发数不再由用户手填。Trigger: 用户确认自动并发。
                Evidence: Planner 自动调度与 activeWorkerCount 契约。
                Replacement: 下方自动状态输出。Risk: Low。Human Review: Required
                Original code:
              <label><span>{t("eda.concurrency")}</span><input type="number" min="1" max="32" step="1"
                value={controller.options.concurrency ?? 1}
                aria-describedby={warnConcurrency ? "eda-concurrency-warning" : undefined}
                onChange={event => controller.updateOptions({ concurrency: Number(event.target.value) })} />
                {warnConcurrency ? <span id="eda-concurrency-warning" role="status" className={styles.error}>
                  {t("eda.concurrencyWarning").replace("{cores}", String(hardwareConcurrency))}
                </span> : null}</label>
              */}
              {/* AI-REMOVED 2026-10-03:
                Reason: 只读并发数不能切换单 Worker，而且搜索与验证交替会显示 0/1。
                Trigger: 用户要求 CPU+GPU 复选框。Evidence: Windows 真机决策记录。
                Replacement: 下方复选框。Risk: Low。Human Review: Required
                Original code:
              <label><span>{t("eda.concurrency")}</span><output>
                {progress?.status === "running" ? t("eda.activeConcurrency").replace("{count}", String(progress.activeWorkerCount ?? 0))
                  : t("eda.autoConcurrency")}
              </output></label>
              */}
              </div>
              <div className={styles.acceleration}>
                <label className={styles.parallel}><span>{t("eda.concurrency")}</span><input type="checkbox" role="switch" checked={controller.options.concurrency === "auto"}
                  onChange={event => controller.updateOptions({ concurrency: event.target.checked ? "auto" : 1 })} /></label>
                <label className={styles.parallel}><span>{t("eda.gpu")}</span><input type="checkbox" role="switch" checked={controller.options.gpu === true}
                  onChange={event => controller.updateOptions({ gpu: event.target.checked })} /></label>
              </div>
            </fieldset>
            <PlannerStopControls draft={draft} disabled={busy || planningStarted} t={t} />
          </div> : null}
          {step === "result" && !planningStarted && controller.manual.blocked(appHost.workspace.registry) ? <p role="alert" className={styles.error}>
            {t("eda.wizard.manualReview")}
          </p> : null}
          {/* AI-REMOVED 2026-11-21: Reason: 尺寸需与布局规则同一容器对齐。
              Trigger: 用户布局设置要求。Evidence: 上方 layout section。
              Replacement: layout section 中的尺寸 fieldset。Risk: Low。Human Review: Required
              Original code:
          {plan && step === "layout" ? <BlueprintPlannerAdvanced draft={draft} mode={dimensionMode} disabled={busy} t={t} /> : null}
          */}
          {progress !== null && (step === "result" || recognition !== null) ? <section className={styles.progress} aria-live="polite">
            <div className={styles.statistics}>
              <span>{statusLabel(progress.status, progress.taskId)}</span>
              {randomSeed !== null ? <span>{t("eda.randomSeed")} <strong>{randomSeed}</strong></span> : null}
              <span>{t("eda.elapsed")} <strong>{elapsed}</strong></span>
              {progress.phase !== "identification" ? <span>{t("eda.candidates")} <strong>{progress.candidateCount}</strong></span> : null}
              {progress.bestArea !== null ? <span>{t("eda.bestArea")} <strong>{progress.bestArea}</strong></span> : null}
              {progress.bestArea === null && progress.initialArea !== undefined ? <span>{t("eda.initialArea")} <strong>{progress.initialArea}</strong></span> : null}
            </div>
            {busy ? <progress aria-label={t("eda.progress")} max={1} value={progress.estimatedProgress ?? undefined} /> : null}
            {progress.phase !== "identification" ? <div className={styles.statistics}>
              <span>{t("eda.roundProposals")} <strong>{progress.roundEvaluatedProposals.toLocaleString()} / {planner?.queries.getLastRequest(progress.taskId)?.options.evaluationsPerRound.toLocaleString()}</strong>{" "}
                <span className={styles.proposalRate} title={t("eda.recentRate")}>({rate === null ? "—" : rate.toLocaleString()} {t("eda.proposalsPerSecond")})</span></span>
              <span>{t("eda.totalProposals")} <strong>{progress.evaluatedProposals.toLocaleString()}</strong>{" "}
                <span className={styles.proposalRate} title={t("eda.averageRate")}>({plannerProposalRate(progress.evaluatedProposals, progress.elapsedMs).toLocaleString()} {t("eda.proposalsPerSecond")})</span></span>
            </div> : null}
            <p>{pausing ? t("eda.notifyingWorkers") : progress.message}</p>
            {progress.initialArea !== undefined || progress.areaHistory?.length ? <AreaCurve points={progress.areaHistory ?? []} initialArea={progress.initialArea}
              proposals={progress.evaluatedProposals} label={t("eda.areaCurve")}
              xLabel={`${t("eda.totalProposals")}${t("eda.logScale")}`} yLabel={t("eda.area")}
              initialLabel={t("eda.initialArea")} verifiedLabel={t("eda.bestArea")} /> : null}
          </section> : null}
          {result !== null && step === "result" ? <BlueprintPlannerResultPreview key={`${result.taskId}:${result.blueprint.blueprintId}`} appHost={appHost} result={result} /> : null}

          {controller.blueprintCreationError ? <p role="alert" className={styles.error}>{controller.blueprintCreationError}</p> : null}
          {controller.configurationError ? <p role="alert" className={styles.error}>{controller.configurationError}</p> : null}
          {error !== null ? <p role="alert" className={styles.error}>{error}</p> : null}
        </div>
        </div>
        {copiedTaskId !== null && copiedTaskId === selectedId ? <div role="status" aria-live="polite" className={wizardStyles.copyNotice}>
          <span>{t("eda.taskCopied")}</span>
          <button type="button" aria-label={t("action.close")} onClick={() => setCopiedTaskId(null)}>×</button>
        </div> : null}
        <footer className={styles.footer}>
          <div className={wizardStyles.footerActions}>
            <button type="button" disabled={fileBusy || controller.creatingProductionTask} onClick={returnHome}>{t("eda.wizard.backToTasks")}</button>
            {/* AI-REMOVED 2026-11-19:
                Reason: 三项任务操作改为常驻按钮，移除折叠菜单容器。
                Trigger: 用户要求底部下拉菜单直接显示三个按钮。
                Evidence: 菜单仅包含下载任务、复制任务和删除任务。
                Replacement: 下方 footerActions 内的直接操作按钮。
                Risk: Low；操作逻辑与删除确认沿用原实现。Human Review: Required
                Original code:
                <details className={wizardStyles.taskMenu}><summary>{t("eda.wizard.taskActions")}</summary><div>
                </div></details>
            */}
            <div className={wizardStyles.taskActions} role="group" aria-label={t("eda.wizard.taskActions")}>
            <button type="button" disabled={!planner || fileBusy || controller.creatingProductionTask} onClick={download}>{t("eda.downloadTask")}</button>
            {/* AI-REMOVED 2026-11-19:
                Reason: 复制等待落盘或恢复时需要明确反馈，原按钮只变为禁用。
                Trigger: 用户报告点击复制没有反应。
                Evidence: 原异步操作等待期间始终显示复制任务。
                Replacement: 下方 copying 状态与进度文案；完成后由现有控制器选中副本首步。
                Risk: Low；副本数据和导航使用现有流程。Human Review: Required
                Original code:
                {progress !== null && (plan !== null || recognition !== null) ? <button type="button" disabled={busy}
                  onClick={() => act(async () => { setFileBusy(true); try { await controller.duplicateTask(); } finally { setFileBusy(false); } })}>{t("eda.replan")}</button> : null}
            */}
            {progress !== null && (plan !== null || recognition !== null) ? <button type="button" disabled={busy} aria-busy={copying}
              onClick={() => act(async () => {
                setCopying(true); setFileBusy(true); setCopiedTaskId(null);
                try {
                  await controller.duplicateTask();
                  if (controller.viewTaskId !== null && controller.viewTaskId !== selectedId) setCopiedTaskId(controller.viewTaskId);
                }
                finally { setCopying(false); setFileBusy(false); }
              })}>{t(copying ? "eda.copyingTask" : "eda.replan")}</button> : null}
            {selectedId !== null ? <PlannerTaskDeleteButton key={selectedId} disabled={busy} t={t} onConfirm={() => act(async () => {
              if (!planner || busy || controller.viewTaskId !== selectedId) return;
              setFileBusy(true);
              try { await controller.saveProductionTask(); await planner.actions.deleteTask(selectedId); controller.wizard.forgetTask(selectedId); await controller.selectTask(null); }
              finally { setFileBusy(false); }
            })} /> : null}
            </div>
          </div>
          <div className={styles.planningActions}>
            {!recognition && !planningStarted && step !== "confirm" ? <button type="button" disabled={busy} onClick={() => visitStep(visibleSteps[Math.max(0, stepIndex - 1)]!)}>{t("eda.wizard.previous")}</button> : null}
            {!recognition && plan && !planningStarted && step !== "result" ? <button type="button" className={styles.primary}
              disabled={busy || !canConfirmStep()}
              onClick={() => visitStep(visibleSteps[stepIndex + 1] ?? "result", true)}>{t("eda.wizard.next")}</button> : null}
            {recognition && selectedId !== null ? <button type="button" className={styles.primary}
              disabled={busy || invalidBlueprintSupply || !recognition.detectedBoundaries || !recognition.input.boundaries.length
                || recognition.input.boundaries.some(boundary => boundary.direction === "input" && !boundary.itemId)}
              onClick={() => act(async () => {
                await planner!.actions.identifyBlueprint(selectedId);
                await controller.selectTask(selectedId, planner!.queries.getLastRequest(selectedId) ?? undefined);
              })}>{t(progress?.status === "running" ? "eda.identifyingBlueprint" : "eda.identifyBlueprint")}</button> : null}
            {progress !== null && (progress.status === "running" || pausing) ? <button type="button" disabled={pausing} onClick={() => act(() => {
              if (!planner || pausing) return;
              setPausingTaskId(progress.taskId);
              try { planner.actions.cancel(progress.taskId); }
              catch (failure) { setPausingTaskId(null); throw failure; }
            })}>{t(pausing ? "eda.pausing" : "eda.pause")}</button> : null}
            {result !== null && step === "result" ? <>
              <button type="button" disabled={busy || result.folderId !== null} onClick={() => act(() => planner?.actions.save(result.taskId))}>
                {t(progress?.status === "save-failed" ? "eda.retrySave" : "eda.save")}</button>
              <button type="button" onPointerUp={event => place(event.pointerType === "mouse" ? "mouse" : "touch")}
                onClick={event => { if (event.detail === 0) place("mouse"); }}>{t("eda.place")}</button>
            </> : null}
            {progress !== null && plan !== null && step === "result" && !busy ? <button type="button" className={styles.primary} disabled={!validRoundSettings || invalidBoundary || !draft.isValid(dimensionMode) || !planningStarted && controller.manual.blocked(appHost.workspace.registry) || anyBusy || Boolean(supply.error) || Boolean(supply.view?.issues.length) || plan.containsModules}
              onClick={() => act(async () => {
                if (!planner || busy || anyBusy) return;
                const options = toJS(controller.options);
                if (controller.blueprintRequest && !planningStarted) {
                  setFileBusy(true);
                  try {
                    const configured = { ...options, blueprintOptimizations: {
                      ...(options.blueprintOptimizations ?? DEFAULT_BLUEPRINT_OPTIMIZATIONS),
                    } };
                    await planner.actions.updateBlueprintOptions(progress.taskId, configured);
                    controller.updateOptions(configured);
                    await planner.actions.continuePlanning(progress.taskId,
                      configured.evaluationsPerRound, configured.concurrency, configured.gpu);
                  } finally { setFileBusy(false); }
                } else if (!controller.blueprintRequest && !planningStarted) {
                  setFileBusy(true);
                  try {
                    if (controller.manual.needsPreparation) await controller.manual.prepare(getConfiguredRequest());
                    if (controller.manual.blocked(appHost.workspace.registry)) { draft.setStep("manual"); return; }
                    const request = getConfiguredRequest();
                    if (options.warehousePortPlacement === "full-side") {
                      // 从实际网表确认仓库口。自动输出按可选存货口准备，启动和辅助供料也计入。
                      const preparation = await planner.actions.prepareManualLayout({ ...request, options: {
                        ...request.options,
                        solidOutput: request.options.solidOutput === "auto" ? "warehouse" : request.options.solidOutput,
                        itemPolicies: request.options.itemPolicies?.map(policy => policy.output === "auto"
                          ? { ...policy, output: "warehouse" } : policy),
                      } });
                      if (!preparation.nodes.some(node => node.definitionId === "loader_1" || node.definitionId === "unloader_1")) {
                        throw new Error(t("eda.portsMissing"));
                      }
                    }
                    await controller.saveProductionTask(request);
                    await controller.selectTask(progress.taskId, planner.queries.getLastRequest(progress.taskId) ?? undefined);
                    planner.actions.continuePlanning(progress.taskId, options.evaluationsPerRound, options.concurrency, options.gpu);
                  } finally { setFileBusy(false); }
                } else await planner.actions.continuePlanning(progress.taskId,
                  options.evaluationsPerRound, options.concurrency, options.gpu);
              })}>{t(planningStarted ? "eda.continue" : "eda.start")}</button> : null}

          </div>
        </footer>
      </div>}
    </div>
  </DialogShell>
  <DialogShell dialogKey="eda-regression" dialogState={{ ...regressionDialog, visible: debugMode && regression.visible }}
    title={t("eda.regression.title")} titleId="eda-regression-title" closeTitle={t("action.close")}
    maximizeTitle="" restoreTitle="" showMaximizeButton={false} onClose={regression.close} onToggleMaximized={() => {}}
    compactMobileLayout={compact} shellStyle={{ width: "min(820px, 100%)", height: "min(640px, 100%)" }}>
    <EdaRegressionPanel controller={regression} unavailable={!debugMode || !planner || planner.state.activeTaskId !== null || fileBusy} translate={t} />
  </DialogShell></>;
});

// AI-REMOVED 2026-09-30:
// Reason: 单面板改为任务历史、设备流向图与未保存结果操作。
// Trigger: 用户授权任务化规划界面。
// Evidence: 原组件只展示 latest 单任务，不支持历史选择与导入导出。
// Replacement: 本文件 BlueprintPlannerDialog。
// Risk: Low；沿用 DialogShell 和规划契约。
// Human Review: Required
// Original code:
// import { useEffect, useMemo, useState } from "react";
// import { observer } from "mobx-react-lite";
// import type { BlueprintPlannerOptions } from "@/domain/blueprint-planner";
// import type { UiKey } from "@/shared/i18n";
// import type { AppHost } from "../host";
// import { enterBlueprintPlacement } from "../input";
// import { DialogShell } from "./shared/dialog-shell";
// import styles from "./blueprint-planner-dialog.module.scss";
//
// const OPTION_FIELDS: readonly { key: Exclude<keyof BlueprintPlannerOptions, "budgetMs" | "evaluationsPerRound">; label: UiKey; choices: readonly [string, UiKey][] }[] = [
//   { key: "solidSupply", label: "eda.solidSupply", choices: [["external", "eda.externalBelt"], ["warehouse", "eda.warehouseSupply"]] },
//   { key: "fluidSupply", label: "eda.fluidSupply", choices: [["external", "eda.externalPipe"], ["conduit", "eda.conduitSupply"]] },
//   { key: "warehouseBus", label: "eda.warehouseBus", choices: [["straight", "eda.straight"], ["free", "eda.free"]] },
//   { key: "solidOutput", label: "eda.solidOutput", choices: [["auto", "eda.autoOutput"], ["warehouse", "eda.warehouseOutput"], ["stash", "eda.stashOutput"]] },
//   { key: "byproducts", label: "eda.byproducts", choices: [["output", "eda.output"], ["destroy", "eda.destroy"]] },
//   { key: "plantStartup", label: "eda.plantStartup", choices: [["preload", "eda.preload"], ["warehouse", "eda.warehouseStartup"]] },
// ];
//
// export const BlueprintPlannerDialog = observer(function BlueprintPlannerDialog({ appHost }: { appHost: AppHost }) {
//   const controller = appHost.blueprintPlannerDialog;
//   const planner = appHost.workspace.blueprintPlanner;
//   const t = appHost.actions.translate;
//   const [, refresh] = useState(0);
//   const [error, setError] = useState<string | null>(null);
//   useEffect(() => {
//     if (!controller.dialogState.visible) return;
//     const interval = setInterval(() => refresh((value) => value + 1), 250);
//     return () => clearInterval(interval);
//   }, [controller.dialogState.visible]);
//   const latest = planner?.queries.getTask() ?? null;
//   const progress = latest?.taskId === controller.viewTaskId ? latest : null;
//   const plannerRevision = planner?.state.revision ?? 0;
//   const result = useMemo(() => {
//     void plannerRevision;
//     return progress === null ? null : planner?.queries.getResult(progress.taskId) ?? null;
//   }, [planner, plannerRevision, progress]);
//   if (!controller.dialogState.visible) return null;
//   const busy = progress !== null && ["running", "saving"].includes(progress.status);
//   const compact = appHost.state.screenProfile.deviceClass === "mobile";
//   const plan = controller.plan;
//   const validRoundSettings = Number.isFinite(controller.options.budgetMs) && controller.options.budgetMs > 0
//     && Number.isSafeInteger(controller.options.evaluationsPerRound) && controller.options.evaluationsPerRound >= 1_000
//     && controller.options.evaluationsPerRound % 1_000 === 0;
//   const act = (action: () => void) => {
//     setError(null);
//     try { action(); } catch (failure) { setError(failure instanceof Error ? failure.message : String(failure)); }
//   };
//   const start = () => act(() => {
//     if (planner === null) throw new Error(t("eda.unavailable"));
//     controller.selectTask(planner.actions.start(controller.getRequest()));
//   });
//   const openProductionPlanning = () => {
//     controller.close();
//     appHost.internalActions.setDialogTab("toolbox", "production-planning");
//     appHost.internalActions.openDialog("toolbox");
//   };
//   const place = (source: "mouse" | "touch") => act(() => {
//     const editor = appHost.workspace.editor;
//     if (result === null || editor === null) return;
//     const entered = enterBlueprintPlacement({
//       appHost, editor, record: { ...result.blueprint, parentFolderId: result.folderId },
//       source, initialMousePosition: null,
//     });
//     if (entered.status === "handled") controller.close();
//     else setError(t("eda.placeFailed"));
//   });
//   const elapsed = Math.floor((progress?.elapsedMs ?? 0) / 1000);
//   return (
//     <DialogShell dialogKey="blueprint-planner" dialogState={controller.dialogState}
//       title={t("eda.title")} titleId="blueprint-planner-title" closeTitle={t("action.close")}
//       maximizeTitle={t("dialog.maximize")} restoreTitle={t("dialog.restore")}
//       onClose={controller.close} onToggleMaximized={controller.toggleMaximized}
//       onOffsetChange={controller.setOffset} onResize={compact ? undefined : controller.setSize}
//       compactMobileLayout={compact} immersiveMaximized={controller.dialogState.maximized && appHost.state.screenProfile.deviceClass !== "desktop"}
//       shellStyle={controller.dialogState.width === null ? { width: "min(660px, 100%)", height: "min(600px, 100%)" } : undefined}>
//       <div className={`${styles.content} ${compact ? styles.compact : ""}`}>
//         <div className={styles.scroll}>
//           {plan === null && progress === null ? <div className={styles.empty}>
//             <p>{t("eda.noPlan")}</p>
//             <button type="button" onClick={openProductionPlanning}>{t("eda.openProductionPlanning")}</button>
//           </div> : <>
//             <p className={styles.target}>{plan.name || plan.targets.map((flow) => {
//               const item = appHost.workspace.registry.queries.findItemDefinition(flow.itemId);
//               return `${item === null ? flow.itemId : t(item.nameKey)} ${flow.perMinute}/min`;
//             }).join(" · ")}</p>
//             <fieldset className={styles.options} disabled={progress?.status === "running" || progress?.status === "saving"}>
//               {OPTION_FIELDS.map((field) => <label key={field.key}>
//                 <span>{t(field.label)}</span>
//                 <select disabled={busy || progress !== null} value={controller.options[field.key]} onChange={(event) => controller.updateOptions({ [field.key]: event.target.value })}>
//                   {field.choices.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
//                 </select>
//               </label>)}
//               <label><span>{t("eda.budget")}</span>
//                 <input type="number" min="10" step="10" value={controller.options.budgetMs / 1000}
//                   onChange={(event) => controller.updateOptions({ budgetMs: Number(event.target.value) * 1000 })} />
//               </label>
//               <label><span>{t("eda.evaluationsPerRound")}</span>
//                 <input type="number" min="1000" step="1000" value={controller.options.evaluationsPerRound}
//                   onChange={(event) => controller.updateOptions({ evaluationsPerRound: Number(event.target.value) })} />
//               </label>
//             </fieldset>
//             {plan.containsModules ? <p role="alert" className={styles.error}>{t("eda.modulesUnsupported")}</p> : null}
//           </>}
//           {progress !== null ? <section className={styles.progress} aria-live="polite">
//             <div className={styles.statistics}>
//               <span>{t("eda.elapsed")} <strong>{`${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, "0")}`}</strong></span>
//               <span>{t("eda.candidates")} <strong>{progress.candidateCount}</strong></span>
//               {progress.bestArea !== null ? <span>{t("eda.bestArea")} <strong>{progress.bestArea}</strong></span> : null}
//             </div>
//             {busy ? <progress aria-label={t("eda.progress")} max={1} value={progress.estimatedProgress ?? undefined} /> : null}
//             <p>{progress.message}</p>
//             {result !== null ? <p>{result.metrics.width} × {result.metrics.height} · {result.metrics.productionDeviceCount} {t("eda.devices")}</p> : null}
//           </section> : null}
//           {error !== null ? <p role="alert" className={styles.error}>{error}</p> : null}
//         </div>
//         <footer className={styles.footer}>
//           {progress?.status === "running" || progress?.status === "waiting" ? <button type="button" onClick={() => act(() => planner?.actions.cancel(progress.taskId))}>{t("action.cancel")}</button> : null}
//           {progress !== null && ["waiting", "completed"].includes(progress.status) ? <button type="button"
//             disabled={!validRoundSettings}
//             onClick={() => act(() => planner?.actions.continuePlanning(progress.taskId, controller.options.budgetMs, controller.options.evaluationsPerRound))}>{t("eda.continue")}</button> : null}
//           {progress?.bestArea !== null && progress?.bestArea !== undefined ? <button type="button" className={styles.primary}
//             disabled={progress.status !== "waiting"}
//             onClick={() => {
//               setError(null);
//               void planner?.actions.save(progress.taskId).catch((failure: unknown) => setError(String(failure)));
//             }}>{t("eda.save")}</button> : null}
//           {progress?.status === "save-failed" ? <button type="button" className={styles.primary} onClick={() => {
//             setError(null);
//             void planner?.actions.retrySave(progress.taskId).catch((failure: unknown) => setError(String(failure)));
//           }}>{t("eda.retrySave")}</button> : null}
//           {!busy && plan !== null && (progress === null || ["cancelled", "failed"].includes(progress.status)) ? <button type="button"
//             disabled={plan.containsModules || planner === null || !validRoundSettings}
//             className={result === null ? styles.primary : undefined} onClick={start}>{t(progress === null ? "eda.start" : "eda.replan")}</button> : null}
//           {result !== null ? <button type="button" className={styles.primary}
//             onPointerUp={(event) => place(event.pointerType === "mouse" ? "mouse" : "touch")}
//             onClick={(event) => { if (event.detail === 0) place("mouse"); }}>
//             {t("eda.place")}
//           </button> : null}
//         </footer>
//       </div>
//     </DialogShell>
//   );
// });


// AI-REMOVED 2026-10-13:
// Reason: 首次启动不再通过额外弹窗配置权限。
// Trigger: 用户确认页面内一体布局 A。
// Evidence: 原 DialogShell、取消和确认按钮只服务于优化权限弹窗。
// Replacement: blueprintPlacementOptions 与底部开始规划入口。
// Risk: Low；保留原有持久化、默认关闭和首次规划锁定语义。
// Human Review: Required
//
// Original code:
//     <DialogShell dialogKey="eda-blueprint-optimizations"
//       dialogState={{ ...optimizationDialogState, visible: optimizationTaskId !== null && optimizationTaskId === selectedId && !planningStarted }}
//       title={t("eda.optimizationsTitle")} titleId="eda-optimizations-title" closeTitle={t("action.close")}
//       maximizeTitle="" restoreTitle="" showMaximizeButton={false}
//       shellStyle={{ width: "min(680px, 100%)", height: "auto", minHeight: 0, maxHeight: "100%" }}
//       bodyClassName={styles.optimizationBody} onClose={() => setOptimizationTaskId(null)} onToggleMaximized={() => {}}>
//       <div className={styles.optimizationChoices}>
//         {(["reassignPorts", "reassignConnections", "rebuildLogistics", "mergeBoundaryFacilities"] as const).map(key => <label key={key} className={styles.optimizationChoice}>
//           <span><strong>{t(`eda.optimization.${key}`)}</strong><small id={`eda-${key}-description`}>{t(`eda.optimization.${key}.description`)}</small></span>
//           <input type="checkbox" role="switch" aria-label={t(`eda.optimization.${key}`)} aria-describedby={`eda-${key}-description`}
//             checked={(controller.options.blueprintOptimizations ?? DEFAULT_BLUEPRINT_OPTIMIZATIONS)[key]} disabled={busy}
//             onChange={event => {
//               const checked = event.currentTarget.checked;
//               act(async () => {
//                 if (!planner || !selectedId || planningStarted || busy) return;
//                 setFileBusy(true);
//                 const previous = toJS(controller.options);
//                 try {
//                   const options = { ...toJS(controller.options), blueprintOptimizations: {
//                     ...(controller.options.blueprintOptimizations ?? DEFAULT_BLUEPRINT_OPTIMIZATIONS), [key]: checked,
//                   } };
//                   controller.updateOptions(options);
//                   await planner.actions.updateBlueprintOptions(selectedId, options);
//                   if (controller.viewTaskId === selectedId) controller.updateOptions(options);
//                 } catch (failure) {
//                   if (controller.viewTaskId === selectedId) controller.updateOptions(previous);
//                   throw failure;
//                 } finally { setFileBusy(false); }
//               });
//             }} />
//         </label>)}
//       </div>
//       {error !== null ? <p role="alert" className={styles.error}>{error}</p> : null}
//       <div className={styles.optimizationActions}>
//         <button type="button" onClick={() => setOptimizationTaskId(null)}>{t("action.cancel")}</button>
//         <button type="button" disabled={busy || !validRoundSettings || invalidWarehouseSupply} onClick={() => act(async () => {
//           if (!planner || !selectedId || selectedId !== optimizationTaskId || busy || planningStarted) return;
//           setFileBusy(true);
//           try {
//             const options = { ...toJS(controller.options), blueprintOptimizations: {
//               ...(controller.options.blueprintOptimizations ?? DEFAULT_BLUEPRINT_OPTIMIZATIONS),
//             } };
//             await planner.actions.updateBlueprintOptions(selectedId, options);
//             controller.updateOptions(options);
//             setOptimizationTaskId(null);
//             await planner.actions.continuePlanning(selectedId, options.evaluationsPerRound, options.concurrency, options.gpu);
//           } finally { setFileBusy(false); }
//         })}>{t("eda.start")}</button>
//       </div>
//     </DialogShell>

// AI-REMOVED 2026-10-13:
// Reason: 识别页与优化页统一复用摆放规则及四项权限区。
// Trigger: 用户要求四项优化与两项摆放规则组成一体。
// Evidence: 原识别页只包含两项规则，重复渲染且没有优化权限区。
// Replacement: blueprintPlacementOptions。
// Risk: Low；保留原有持久化、默认关闭和首次规划锁定语义。
// Human Review: Required
//
// Original code:
//           {controller.blueprintDraft ? <><fieldset className={styles.options} disabled={busy}>
//             {OPTION_FIELDS.filter(field => field.key !== "plantStartup").map(field => <label key={field.key}><span>{t(field.label)}</span>
//               {/* AI-REMOVED 2026-10-11:
//                 Reason: 识别阶段和识别后的摆放配置共用保存入口。
//                 Trigger: 用户要求首次开始规划时才锁定摆放规则。
//                 Evidence: 原 onChange 只在识别页保存，优化页只修改控制器草稿。
//                 Replacement: updatePlacementOption。
//                 Risk: 保存期间临时禁用操作；保存失败保留原配置。Human Review: Required
//                 Original code:
//                 onChange={event => {
//                   const value = event.target.value;
//                   act(async () => {
//                     if (!planner || selectedId === null || busy) return;
//                     setFileBusy(true);
//                     try {
//                       const options = { ...toJS(controller.options), [field.key]: value };
//                       if (options.warehousePortPlacement === "full-side") options.warehouseBus = "straight";
//                       await planner.actions.updateBlueprintOptions(selectedId, options);
//                       controller.updateOptions(options);
//                     } finally { setFileBusy(false); }
//                   });
//                 }}
//               */}
//               <select value={controller.options[field.key]}
//                 disabled={field.key === "warehouseBus" && controller.options.warehousePortPlacement === "full-side"}
//                 onChange={event => updatePlacementOption(field.key, event.target.value)}>
//                 {field.choices.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
//               </select></label>)}
//           </fieldset>

// AI-REMOVED 2026-10-13:
// Reason: 开始按钮直接持久化默认权限后启动规划。
// Trigger: 用户要求取消开始后的确认弹窗。
// Evidence: 原分支仅设置 optimizationTaskId，需再次确认才执行。
// Replacement: 下方按钮的异步启动处理。
// Risk: Low；保留原有持久化、默认关闭和首次规划锁定语义。
// Human Review: Required
//
// Original code:
//               onClick={() => {
//                 if (controller.blueprintRequest && !planningStarted) setOptimizationTaskId(progress.taskId);
//                 else act(() => planner?.actions.continuePlanning(progress.taskId,
//                   controller.options.evaluationsPerRound, controller.options.concurrency, controller.options.gpu));
//               }

// AI-REMOVED 2026-10-25:
// Reason: 布局与启动选项统一为分段单选，直接显示有限选项。
// Trigger: 用户要求当前页面去除下拉框。
// Evidence: 取货口与存取线各三项、植物启动两项、转换器启动三项。
// Replacement: blueprint-planner-choice.tsx 与本文件 layoutOptions、启动选项。
// Risk: 需验证任务锁定和单面规则联动；Human Review: Required
// Original code:
//       {OPTION_FIELDS.filter(field => field.key !== "plantStartup").map(field => <label key={field.key}><span>{t(field.label)}</span>
//         <select disabled={placementLocked || field.key === "warehouseBus" && controller.options.warehousePortPlacement === "full-side"}
//           value={controller.options[field.key]} onChange={event => updatePlacementOption(field.key, event.target.value)}>
//           {field.choices.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
//         </select></label>)}
//                   {OPTION_FIELDS.filter(field => field.key === "plantStartup").map(field => <label key={field.key}><span>{t(field.label)}</span>
//                     <select disabled={placementLocked} value={controller.options[field.key]}
//                       onChange={event => updatePlacementOption(field.key, event.target.value)}>
//                       {field.choices.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
//                     </select></label>)}
//                   <label><span>{t("eda.converterStartup")}</span>
//                     <select disabled={progress !== null} value={controller.options.converterStartup ?? "reject"}
//                       onChange={event => controller.updateOptions({ converterStartup: event.target.value as "manual" | "tank" | "reject" })}>
//                       <option value="manual">{t("eda.converterStartupManual")}</option>
//                       <option value="tank">{t("eda.converterStartupTank")}</option>
//                       <option value="reject">{t("eda.converterStartupReject")}</option>
//                     </select></label>

// AI-REMOVED 2026-10-29:
// Reason: 产线方案进入窗口即创建未启动任务，开始按钮统一执行已有任务。
// Trigger: 用户要求任务列表包含尚未计算的任务。
// Evidence: 匿名草稿分支在开始时才调用 start 分配任务 ID。
// Replacement: Controller.open、createProductionTask、已有任务的开始/继续按钮。
// Risk: 参数仅在首次启动后锁定；创建与启动须保持同一任务 ID。Human Review: Required
// Original code:
//             {progress === null && plan !== null ? <button type="button" className={styles.primary}
//               disabled={plan.containsModules || !planner || busy || !validRoundSettings || invalidWarehouseSupply || Boolean(supply.error) || Boolean(supply.view?.issues.length)} onClick={() => act(async () => {
//                 if (planner) {
//                   // AI-REMOVED 2026-10-04:
//                   // Reason: 启动与下载共用可见配置的整理逻辑。
//                   // Trigger: 用户要求草稿下载包含当前任务及配置。
//                   // Evidence: 原逐物品与环境规则只在启动点击处理器中固化。
//                   // Replacement: 本组件 getConfiguredRequest。
//                   // Risk: Low；环境视图无效时导出保留原规则，启动仍按原条件禁用。
//                   // Human Review: Required
//                   // Original code:
//                   // const request = controller.getRequest();
//                   // // 保存当前可见路线的确定选择，隐藏上游不成为额外的供给授权。
//                   // const supplyPolicies = supply.view?.rows.flatMap(row => !row.inherited && row.policy ? [row.policy] : []) ?? [];
//                   // const rules = new PlannerItemRules(appHost.workspace.registry, request.options);
//                   // const itemPolicies = supply.view ? collectPlannerItemBoundaries(appHost.workspace.registry, request.plan, supply.view).map(row => ({
//                   //   itemId: row.itemId, ...(row.supply ? { supply: rules.supply(row.itemId) } : {}),
//                   //   ...(row.output && rules.isSolid(row.itemId) ? { output: rules.output(row.itemId) } : {}),
//                   //   ...(row.byproducts ? { byproducts: rules.byproducts(row.itemId) } : {}),
//                   // })) : request.options.itemPolicies;
//                   // select(planner.actions.start({ ...request, plan: { ...request.plan, supplyPolicies }, options: { ...request.options, itemPolicies } }));
//                   const title = controller.taskTitle;
//                   const id = planner.actions.start(getConfiguredRequest());
//                   select(id);
//                   if (title) await planner.actions.renameTask(id, title);
//                 }
//               })}>{t("eda.start")}</button> : null}

// AI-REMOVED 2026-11-11:
// Reason: 常驻任务侧栏和整页表单改为任务首页、全屏向导及只读结果汇总。
// Trigger: 用户授权 REQ-047 首版 UI 试做，人工摆放仅占位。
// Evidence: 既有请求与操作接口可复用；原 render 同时展示全部设置并占用画布宽度。
// Replacement: 上方 BlueprintPlannerDialog render、blueprint-planner-wizard-state.ts 与 summary/advanced 组件。
// Risk: 导航、识别和运行中返回需回归；求解契约保持。Human Review: Required
// Original code:
//   return <><DialogShell dialogKey="blueprint-planner" dialogState={controller.dialogState}
//     title={t("eda.title")} titleId="blueprint-planner-title" closeTitle={t("action.close")}
//     maximizeTitle={t("dialog.maximize")} restoreTitle={t("dialog.restore")}
//     onClose={controller.close} onToggleMaximized={controller.toggleMaximized}
//     onOffsetChange={controller.setOffset} onResize={compact ? undefined : controller.setSize}
//     compactMobileLayout={compact} immersiveMaximized={controller.dialogState.maximized && appHost.state.screenProfile.deviceClass !== "desktop"}
//     shellStyle={controller.dialogState.width === null ? { width: "min(1080px, 100%)", height: "min(760px, 100%)" } : undefined}>
//     <div className={`${styles.content} ${compact ? styles.compact : ""} ${appHost.state.screenProfile.deviceClass === "tablet" ? styles.tablet : ""}`}>
//       <aside className={styles.history} aria-label={t("eda.history")}>
//         <button type="button" disabled={busy} onClick={startNewProductionPlanning}>{t("eda.newTask")}</button>
//         <button type="button" disabled={busy} onClick={() => inputRef.current?.click()}>{t("eda.importTask")}</button>
//         {debugMode ? <button type="button" data-testid="eda-regression-open" onClick={regression.open}>{t("eda.regression.title")}</button> : null}
//         <input ref={inputRef} type="file" accept=".json,application/json" hidden disabled={busy} onChange={event => {
//           const file = event.target.files?.[0]; event.target.value = "";
//           if (!file || !planner || controller.taskLocked || fileBusy) return;
//           act(async () => {
//             setFileBusy(true);
//             try {
//               if (file.size > 100 * 1024 * 1024) throw new Error(t("eda.fileTooLarge"));
//               // AI-REMOVED 2026-10-13:
//               // Reason: 81MB 文本和重复解析树在主线程制造导入高峰，并与搜索堆重叠。
//               // Trigger: 1GiB 内存要求；Evidence: Windows 导入峰值与主线程堆采样。
//               // Replacement: readPlannerTaskFile 一次性 Worker；Risk: 保留原图配置与解析错误；Human Review: Required
//               // Original code: const id = await planner.actions.importTask(JSON.parse(await file.text()) as BlueprintPlannerTaskFile);
//               const id = await planner.actions.importTask(await readPlannerTaskFile(file, appHost.workspace.registry));
//               controller.selectTask(id, planner.queries.getLastRequest(id) ?? undefined);
//             } finally { setFileBusy(false); }
//           });
//         }} />
//         <strong>{t("eda.history")}</strong>
//         <div className={styles.taskList}>
//           {history.length === 0 ? <p>{t("eda.noHistory")}</p> : history.map(task => <button type="button" key={task.taskId}
//             disabled={fileBusy || controller.creatingProductionTask || anyBusy && task.taskId !== controller.activeTaskId}
//             className={styles.task} aria-pressed={selectedId === task.taskId} onClick={() => select(task.taskId)}>
//             {/* AI-REMOVED 2026-10-09:
//               Reason: 类别和状态混排，空标题和完整时间破坏列表层级。
//               Trigger: 用户确认左侧任务栏设计并要求沿用当前按钮风格。
//               Evidence: 原卡片将类别与状态合为一行 11px 文本。
//               Replacement: 下方标题、类别与状态行、简短时间。
//               Risk: Low；交互和右侧内容不变。Human Review: Required
//               Original code:
//               <strong>{task.name}</strong><span>{t(task.recognizing ? "eda.identifyBlueprint" : "eda.productionMode")} · {statusLabel(task.status)}</span>
//               <time>{new Date(task.startedAt).toLocaleString()}</time>
//             */}
//             <strong title={task.name}>{task.name}</strong>
//             <span className={styles.taskMeta}>
//               <span className={styles.taskCategory}>{t(task.categoryKey)}</span>
//               <span className={styles.taskStatus}>{statusLabel(task.status, task.taskId)}</span>
//             </span>
//             <time dateTime={new Date(task.startedAt).toISOString()}>{task.timeLabel}</time>
//           </button>)}
//         </div>
//       </aside>
//       <div className={styles.main}>
//         <div className={styles.scroll}>
//           {controller.blueprintDraft || plan !== null || progress !== null ? <BlueprintPlannerTaskTitle key={`title:${selectedId ?? controller.draftRevision}`}
//             title={taskTitle} disabled={fileBusy || controller.creatingProductionTask || plan === null && controller.blueprintDraft === null}
//             onSave={value => controller.renameTask(value)} t={t} /> : null}
//           {controller.blueprintDraft || plan !== null ? <details ref={inputsRef} className={styles.inputs} open={!planningStarted}>
//             <summary><h2>{t(blueprintInput ? "eda.blueprintMode" : "eda.productionMode")}</h2>
//               {planningStarted ? <span>{t("eda.inputsLocked")}</span> : null}</summary>
//             <div className={styles.inputContent}>
//           {controller.blueprintDraft ? <>{blueprintPlacementOptions}<BlueprintIdentification key={controller.blueprintDraft.blueprintId}
//             appHost={appHost} blueprint={controller.blueprintDraft} taskId={selectedId} /></> : plan !== null ? <>
//             {/* AI-REMOVED 2026-10-29:
//               Reason: 任务标题独立编辑，任务类别改为大字折叠入口。
//               Trigger: 用户确认平铺布局与输入参数自动收起。
//               Evidence: 原 heading 将类别与输入 plan.name 绑定，无法表达独立任务标题。
//               Replacement: BlueprintPlannerTaskTitle 与上方 summary。
//               Risk: Low；输入方案名称不变。Human Review: Required
//               Original code:
//             <div className={styles.heading}><div><span>{t(controller.blueprintRequest ? "eda.blueprintMode" : "eda.productionMode")}</span><p className={styles.target}>{plan.name}</p></div>
//
//             </div>
//             */}
//             {controller.blueprintRequest?.blueprintSource ? <BlueprintIdentification key={controller.blueprintRequest.blueprintSource.blueprint.blueprintId}
//               appHost={appHost} blueprint={controller.blueprintRequest.blueprintSource.blueprint} taskId={selectedId} /> : null}
//             <div className={controller.blueprintRequest ? undefined : styles.flow} aria-label={t(controller.blueprintRequest ? "eda.baselineOutputs" : "productionPlanning.modeDevice")}>
//               {controller.blueprintRequest ? <ul>{plan.targets.map(target => <li key={target.itemId}>
//                 {t(appHost.workspace.registry.queries.findItemDefinition(target.itemId)!.nameKey)} · {target.perMinute.toFixed(2)}/min
//               </li>)}</ul> : <PlannerTaskFlow key={selectedId ?? "draft"} plan={plan} options={controller.options} registry={appHost.workspace.registry} t={t} />}
//             </div>
//             {supply.view && !controller.blueprintRequest ? <BlueprintPlannerEnvironment plan={plan} registry={appHost.workspace.registry} view={supply.view}
//               disabled={busy || planningStarted} isTouch={appHost.state.screenProfile.hasTouch}
//               onChange={controller.updateSupplyPolicy} onPickRecipe={(itemId, recipes) => act(async () => {
//                 const item = appHost.workspace.registry.queries.findItemDefinition(itemId);
//                 const recipeId = await appHost.recipePicker.pickRecipe({ includeInactiveActivityRecipes: false,
//                   title: `${t("productionPlanning.chooseRecipe")} · ${item ? t(item.nameKey) : itemId}`, recipes });
//                 if (recipeId && controller.plan === plan && controller.viewTaskId === selectedId && !planningStarted) controller.updateSupplyPolicy({ itemId, source: "production", recipeId });
//               })} t={t} /> : null}
//             {supply.view && !controller.blueprintRequest ? <BlueprintPlannerItemPolicies plan={plan} registry={appHost.workspace.registry} environment={supply.view}
//               options={controller.options} disabled={busy || planningStarted} onChange={controller.updateItemPolicy} t={t} /> : null}
//             {invalidWarehouseSupply ? <p role="alert" className={styles.error}>{t("eda.portsSupplyInvalid")}</p> : null}
//             {supply.error && !controller.blueprintRequest ? <p role="alert" className={styles.error}>{supply.error}</p> : null}
//             {blueprintPlacementOptions}
//             {!controller.blueprintRequest ? <>
//               {layoutOptions}
//               <fieldset className={styles.optionGroup} disabled={busy}>
//                 <legend>{t("eda.startupOptions")}</legend>
//                 <div className={styles.options}>
//                   {OPTION_FIELDS.filter(field => field.key === "plantStartup").map(field => <BlueprintPlannerChoice key={field.key}
//                     label={t(field.label)} value={controller.options[field.key]} disabled={placementLocked}
//                     choices={field.choices.map(([value, label]) => ({ value, label: t(label) }))}
//                     onChange={value => updatePlacementOption(field.key, value)} />)}
//                   <BlueprintPlannerChoice label={t("eda.converterStartup")} value={controller.options.converterStartup ?? "reject"}
//                     disabled={planningStarted} onChange={converterStartup => controller.updateOptions({ converterStartup })}
//                     choices={[
//                       { value: "manual", label: t("eda.converterStartupManual") },
//                       { value: "tank", label: t("eda.converterStartupTank") },
//                       { value: "reject", label: t("eda.converterStartupReject") },
//                     ]} />
//                 </div>
//               </fieldset>
//             </> : null}
//
//             {plan.containsModules ? <p role="alert" className={styles.error}>{t("eda.modulesUnsupported")}</p> : null}
//           </> : null}
//             </div>
//           </details> : progress === null ? <div className={styles.empty}><p>{t("eda.noPlan")}</p>
//             <button type="button" disabled={busy} onClick={openProductionPlanning}>{t("eda.openProductionPlanning")}</button></div> : null}
//           {plan !== null ?
//             <fieldset className={styles.optionGroup} disabled={busy}>
//               <legend>{t("eda.computationOptions")}</legend>
//               <div className={styles.options}>
//               {/* AI-REMOVED 2026-09-30: 用户批准删除时间预算；替代：下方提案预算。Risk: Low。Human Review: Required
//               <label><span>{t("eda.budget")}</span><input type="number" min="10" step="10" value={controller.options.budgetMs / 1000}
//                 onChange={event => controller.updateOptions({ budgetMs: Number(event.target.value) * 1000 })} /></label>
//               */}
//               <label><span>{t("eda.evaluationsPerRound")}</span><input type="number" min="1" step="1"
//                 aria-describedby={warnLowBudget ? "eda-low-budget-warning" : undefined}
//                 value={controller.options.evaluationsPerRound === 0 ? "" : controller.options.evaluationsPerRound / 10_000}
//                 onChange={event => controller.updateOptions({ evaluationsPerRound: Number(event.target.value) * 10_000 })} /></label>
//               {warnLowBudget ? <p id="eda-low-budget-warning" role="status" className={styles.budgetWarning}>
//                 {t("eda.lowBudgetWarning")}
//               </p> : null}
//               {/* AI-REMOVED 2026-10-03:
//                 Reason: 并发数不再由用户手填。Trigger: 用户确认自动并发。
//                 Evidence: Planner 自动调度与 activeWorkerCount 契约。
//                 Replacement: 下方自动状态输出。Risk: Low。Human Review: Required
//                 Original code:
//               <label><span>{t("eda.concurrency")}</span><input type="number" min="1" max="32" step="1"
//                 value={controller.options.concurrency ?? 1}
//                 aria-describedby={warnConcurrency ? "eda-concurrency-warning" : undefined}
//                 onChange={event => controller.updateOptions({ concurrency: Number(event.target.value) })} />
//                 {warnConcurrency ? <span id="eda-concurrency-warning" role="status" className={styles.error}>
//                   {t("eda.concurrencyWarning").replace("{cores}", String(hardwareConcurrency))}
//                 </span> : null}</label>
//               */}
//               {/* AI-REMOVED 2026-10-03:
//                 Reason: 只读并发数不能切换单 Worker，而且搜索与验证交替会显示 0/1。
//                 Trigger: 用户要求 CPU+GPU 复选框。Evidence: Windows 真机决策记录。
//                 Replacement: 下方复选框。Risk: Low。Human Review: Required
//                 Original code:
//               <label><span>{t("eda.concurrency")}</span><output>
//                 {progress?.status === "running" ? t("eda.activeConcurrency").replace("{count}", String(progress.activeWorkerCount ?? 0))
//                   : t("eda.autoConcurrency")}
//               </output></label>
//               */}
//               </div>
//               <div className={styles.acceleration}>
//                 <label className={styles.parallel}><span>{t("eda.concurrency")}</span><input type="checkbox" role="switch" checked={controller.options.concurrency === "auto"}
//                   onChange={event => controller.updateOptions({ concurrency: event.target.checked ? "auto" : 1 })} /></label>
//                 <label className={styles.parallel}><span>{t("eda.gpu")}</span><input type="checkbox" role="switch" checked={controller.options.gpu === true}
//                   onChange={event => controller.updateOptions({ gpu: event.target.checked })} /></label>
//               </div>
//             </fieldset>
//           : null}
//           {progress !== null ? <section className={styles.progress} aria-live="polite">
//             <div className={styles.statistics}>
//               <span>{statusLabel(progress.status, progress.taskId)}</span>
//               {randomSeed !== null ? <span>{t("eda.randomSeed")} <strong>{randomSeed}</strong></span> : null}
//               <span>{t("eda.elapsed")} <strong>{elapsed}</strong></span>
//               {progress.phase !== "identification" ? <span>{t("eda.candidates")} <strong>{progress.candidateCount}</strong></span> : null}
//               {progress.bestArea !== null ? <span>{t("eda.bestArea")} <strong>{progress.bestArea}</strong></span> : null}
//               {progress.bestArea === null && progress.initialArea !== undefined ? <span>{t("eda.initialArea")} <strong>{progress.initialArea}</strong></span> : null}
//             </div>
//             {busy ? <progress aria-label={t("eda.progress")} max={1} value={progress.estimatedProgress ?? undefined} /> : null}
//             {progress.phase !== "identification" ? <div className={styles.statistics}>
//               <span>{t("eda.roundProposals")} <strong>{progress.roundEvaluatedProposals.toLocaleString()} / {planner?.queries.getLastRequest(progress.taskId)?.options.evaluationsPerRound.toLocaleString()}</strong>{" "}
//                 <span className={styles.proposalRate} title={t("eda.recentRate")}>({rate === null ? "—" : rate.toLocaleString()} {t("eda.proposalsPerSecond")})</span></span>
//               <span>{t("eda.totalProposals")} <strong>{progress.evaluatedProposals.toLocaleString()}</strong>{" "}
//                 <span className={styles.proposalRate} title={t("eda.averageRate")}>({plannerProposalRate(progress.evaluatedProposals, progress.elapsedMs).toLocaleString()} {t("eda.proposalsPerSecond")})</span></span>
//             </div> : null}
//             <p>{pausing ? t("eda.notifyingWorkers") : progress.message}</p>
//             {progress.initialArea !== undefined || progress.areaHistory?.length ? <AreaCurve points={progress.areaHistory ?? []} initialArea={progress.initialArea}
//               proposals={progress.evaluatedProposals} label={t("eda.areaCurve")}
//               xLabel={`${t("eda.totalProposals")}${t("eda.logScale")}`} yLabel={t("eda.area")}
//               initialLabel={t("eda.initialArea")} verifiedLabel={t("eda.bestArea")} /> : null}
//           </section> : null}
//           {result !== null ? <BlueprintPlannerResultPreview key={`${result.taskId}:${result.blueprint.blueprintId}`} appHost={appHost} result={result} /> : null}
//           {controller.blueprintCreationError ? <p role="alert" className={styles.error}>{controller.blueprintCreationError}</p> : null}
//           {controller.configurationError ? <p role="alert" className={styles.error}>{controller.configurationError}</p> : null}
//           {error !== null ? <p role="alert" className={styles.error}>{error}</p> : null}
//         </div>
//         <footer className={styles.footer}>
//           {selectedId !== null || plan !== null ? <div className={styles.taskActions}>
//             <button type="button" disabled={!planner || fileBusy || controller.creatingProductionTask} onClick={download}>{t("eda.downloadTask")}</button>
//             {/* AI-REMOVED 2026-10-08:
//               Reason: EDA 删除确认必须使用项目弹窗模块。
//               Trigger: 用户指出系统弹窗破坏项目交互一致性。
//               Evidence: 原按钮直接调用 window.confirm；DialogShell 已提供遮罩、叠层和 Escape 关闭。
//               Replacement: 本文件 PlannerTaskDeleteButton 与下方删除处理器。
//               Risk: 确认改为异步交互，需核验任务 ID 和运行锁。Human Review: Required
//               Original code:
//               {selectedId !== null ? <button type="button" disabled={busy || fileBusy} onClick={() => act(async () => {
//                 if (!planner || !window.confirm(t("eda.confirmDelete"))) return;
//                 setFileBusy(true);
//                 try {
//                   await planner.actions.deleteTask(selectedId);
//                   const next = planner.queries.listTasks()[0];
//                   if (next) select(next.taskId); else controller.selectTask(null);
//                 } finally { setFileBusy(false); }
//               })}>{t("eda.deleteTask")}</button> : null}
//             */}
//             {selectedId !== null ? <PlannerTaskDeleteButton key={selectedId} disabled={busy} t={t} onConfirm={() => act(async () => {
//               if (!planner || controller.taskLocked || fileBusy || controller.viewTaskId !== selectedId) return;
//               setFileBusy(true);
//               try {
//                 await planner.actions.deleteTask(selectedId);
//                 const next = planner.queries.listTasks()[0];
//                 if (next) select(next.taskId); else controller.selectTask(null);
//               } finally { setFileBusy(false); }
//             })} /> : null}
//             {progress !== null && (plan !== null || recognition !== null) && !busy ? <button type="button" disabled={anyBusy}
//               onClick={() => act(async () => {
//                 setFileBusy(true);
//                 try { await controller.duplicateTask(); } finally { setFileBusy(false); }
//               })}>{t("eda.replan")}</button> : null}
//           </div> : null}
//           <div className={styles.planningActions}>
//             {recognition && selectedId !== null ? <button type="button" className={styles.primary}
//               disabled={busy || invalidBlueprintSupply || !recognition.detectedBoundaries || !recognition.input.boundaries.length
//                 || recognition.input.boundaries.some(boundary => boundary.direction === "input" && !boundary.itemId)}
//               onClick={() => act(async () => {
//                 await planner!.actions.identifyBlueprint(selectedId);
//                 controller.selectTask(selectedId, planner!.queries.getLastRequest(selectedId) ?? undefined);
//               })}>{t(progress?.status === "running" ? "eda.identifyingBlueprint" : "eda.identifyBlueprint")}</button> : null}
//
//             {progress !== null && (progress.status === "running" || pausing) ? <button type="button" disabled={pausing} onClick={() => act(() => {
//               if (!planner || pausing) return;
//               setPausingTaskId(progress.taskId);
//               try { planner.actions.cancel(progress.taskId); }
//               catch (failure) { setPausingTaskId(null); throw failure; }
//             })}>{t(pausing ? "eda.pausing" : "eda.pause")}</button> : null}
//             {result !== null ? <>
//               {/* AI-REMOVED 2026-10-29:
//                 Reason: 最优蓝图常驻曲线下方，取消独立预览弹窗入口。
//                 Trigger: 用户要求预览直接显示，底栏只保留一个保存入口。
//                 Evidence: result 已提供交付蓝图；Renderer 提供嵌入与释放契约。
//                 Replacement: BlueprintPlannerResultPreview；下方保存按钮。
//                 Risk: 触屏滚动及画布资源释放需三屏复核。Human Review: Required
//                 Original code:
//               <button type="button" onClick={() => {
//                 appHost.blueprintPreview.open({ ...result.blueprint, parentFolderId: result.folderId }, { canDelete: false });
//                 // AI-REMOVED 2026-09-30:
//                 // Reason: 改为提案预算与真实累计计数，预览保留任务窗口。
//                 // Trigger: 用户批准本轮接口与交互调整。
//                 // Evidence: 原实现使用时间截止或关闭任务面板。
//                 // Replacement: 保留规划面板，由预览窗口管理自身关闭
//                 // Risk: Low。Human Review: Required
//                 // Original code:
//                 // controller.close();
//
//               }}>{t("eda.preview")}</button>
//               */}
//               <button type="button" disabled={busy || result.folderId !== null}
//                 onClick={() => act(() => planner?.actions.save(result.taskId))}>{t(progress?.status === "save-failed" ? "eda.retrySave" : "eda.save")}</button>
//               <button type="button" onPointerUp={event => place(event.pointerType === "mouse" ? "mouse" : "touch")}
//                 onClick={event => { if (event.detail === 0) place("mouse"); }}>{t("eda.place")}</button>
//             </> : null}
//             {progress !== null && plan !== null && !busy ? <button type="button" className={styles.primary} disabled={!validRoundSettings || anyBusy || invalidWarehouseSupply || Boolean(supply.error) || Boolean(supply.view?.issues.length) || plan.containsModules}
//               onClick={() => act(async () => {
//                 if (!planner || busy || anyBusy) return;
//                 const options = toJS(controller.options);
//                 if (controller.blueprintRequest && !planningStarted) {
//                   setFileBusy(true);
//                   try {
//                     const configured = { ...options, blueprintOptimizations: {
//                       ...(options.blueprintOptimizations ?? DEFAULT_BLUEPRINT_OPTIMIZATIONS),
//                     } };
//                     await planner.actions.updateBlueprintOptions(progress.taskId, configured);
//                     controller.updateOptions(configured);
//                     await planner.actions.continuePlanning(progress.taskId,
//                       configured.evaluationsPerRound, configured.concurrency, configured.gpu);
//                   } finally { setFileBusy(false); }
//                 } else if (!controller.blueprintRequest && !planningStarted) {
//                   setFileBusy(true);
//                   try {
//                     await controller.saveProductionTask(getConfiguredRequest());
//                     controller.selectTask(progress.taskId, planner.queries.getLastRequest(progress.taskId) ?? undefined);
//                     planner.actions.continuePlanning(progress.taskId, options.evaluationsPerRound, options.concurrency, options.gpu);
//                   } finally { setFileBusy(false); }
//                 } else await planner.actions.continuePlanning(progress.taskId,
//                   options.evaluationsPerRound, options.concurrency, options.gpu);
//               })}>{t(planningStarted ? "eda.continue" : "eda.start")}</button> : null}
//
//           </div>
//         </footer>
//       </div>
//     </div>
//   </DialogShell>
//   <DialogShell dialogKey="eda-regression" dialogState={{ ...regressionDialog, visible: debugMode && regression.visible }}
//     title={t("eda.regression.title")} titleId="eda-regression-title" closeTitle={t("action.close")}
//     maximizeTitle="" restoreTitle="" showMaximizeButton={false} onClose={regression.close} onToggleMaximized={() => {}}
//     compactMobileLayout={compact} shellStyle={{ width: "min(820px, 100%)", height: "min(640px, 100%)" }}>
//     <EdaRegressionPanel controller={regression} unavailable={!debugMode || !planner || planner.state.activeTaskId !== null || fileBusy} translate={t} />
//   </DialogShell></>;

// AI-REMOVED 2026-11-11:
// Reason: 标题编辑移入独立命名步骤，任务操作移到页脚，删除原顶部标题栏。
// Trigger: 用户确认 REQ-047 向导调整。
// Evidence: 原标题栏和重复计算区不符合新的步骤顺序。
// Replacement: 本文件任务命名步骤与 footerActions。
// Risk: Low。
// Human Review: Required
// Original code:
//         <header className={wizardStyles.taskHeading}>
//           <BlueprintPlannerTaskTitle key={`title:${selectedId ?? controller.draftRevision}`} title={taskTitle}
//             disabled={fileBusy || controller.creatingProductionTask || plan === null && controller.blueprintDraft === null}
//             onSave={value => controller.renameTask(value)} t={t} />
//           <details className={wizardStyles.taskMenu}><summary>{t("eda.wizard.taskActions")}</summary><div>
//             <button type="button" disabled={!planner || fileBusy || controller.creatingProductionTask} onClick={download}>{t("eda.downloadTask")}</button>
//             {progress !== null && (plan !== null || recognition !== null) ? <button type="button" disabled={busy}
//               onClick={() => act(async () => { setFileBusy(true); try { await controller.duplicateTask(); } finally { setFileBusy(false); } })}>{t("eda.replan")}</button> : null}
//             {selectedId !== null ? <PlannerTaskDeleteButton key={selectedId} disabled={busy} t={t} onConfirm={() => act(async () => {
//               if (!planner || busy || controller.viewTaskId !== selectedId) return;
//               setFileBusy(true);
//               try { await planner.actions.deleteTask(selectedId); controller.wizard.forgetTask(selectedId); controller.selectTask(null); }
//               finally { setFileBusy(false); }
//             })} /> : null}
//           </div></details>
//         </header>

// AI-REMOVED 2026-11-11:
// Reason: 终止条件与计算控制合并，移除结果区独立插入点。
// Trigger: 用户确认 REQ-047 向导调整。
// Evidence: 原标题栏和重复计算区不符合新的步骤顺序。
// Replacement: 本文件 runSettings。
// Risk: Low。
// Human Review: Required
// Original code:
//             {step === 5 ? <PlannerStopControls draft={draft} disabled={busy} t={t} /> : null}

// AI-REMOVED 2026-11-21:
// Reason: 四向入口与方向完整性门禁已废除。
// Trigger: REQ-051 设备组直接在画布旋转。
// Evidence: null朝向不应阻断固定模式进入画布。
// Replacement: 仅保留absoluteOrientationIncomplete固定朝向权限校验。
// Risk: Low。
// Human Review: Required
// Original code:
//   const step: PlannerStep = !planningStarted && requestedStep === "manual" && (controller.manual.absoluteOrientationIncomplete || controller.manual.absoluteDirectionIncomplete)
//     ? controller.manual.absoluteOrientationIncomplete ? "manual-options" : "boundary" : requestedStep;
