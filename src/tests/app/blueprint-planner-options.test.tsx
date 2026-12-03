import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { act } from "react";
import { BlueprintPlannerDialog } from "@/app/shell/blueprint-planner-dialog";
import { createBlueprintPlannerHost } from "@/blueprint-planner/blueprint-planner-host";
import type { BlueprintPlannerRequest, BlueprintPlannerTaskFile } from "@/domain/blueprint-planner";
import { createAppTestWorkspace } from "../helpers/app-test-workspace";
import { buttonWithText, changeTestValue, clickTestElement, mountTestComponent, radioWithLabel, settleTestDom } from "../helpers/react-test-dom";
import { createFakeIndexedDbFactory } from "../shared/fake-indexed-db";
import separator from "../blueprint-planner/fixtures/separator-core.json";
import converter from "../blueprint-planner/fixtures/converter-startup-liquid.json";
import plant from "../blueprint-planner/fixtures/plant-preload.json";
import environment from "../blueprint-planner/fixtures/environment-supply.json";
import itemPolicies from "../blueprint-planner/fixtures/pyrrolite-ore.json";
import type { BlueprintPlannerProductionPlan } from "@/domain/blueprint-planner";
import { buildPlannerTaskFlow } from "@/app/shell/production-planning/planner-task-flow";
import { createSimulationHost } from "@/simulation/simulation-host";
import { edaTaskStorage } from "@/shared/storage/eda-task-storage";
import liveTasks from "../blueprint-planner/fixtures/live-v1.6.1.2-tasks.json";

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("indexedDB", createFakeIndexedDbFactory());
  // 2026-10-11：用户授权补充 jsdom 缺失接口；不发送尺寸，不验证流程图排版。
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});

it("任务首页与向导独立，标题编辑与返回保留配置，新任务从确认方案开始", async () => {
  const { app, workspace } = createAppTestWorkspace();
  const planner = createBlueprintPlannerHost(workspace, { storage: null });
  const controller = app.blueprintPlannerDialog;
  await controller.open((separator.request as BlueprintPlannerRequest).plan);
  const id = controller.viewTaskId!;
  const view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
  try {
    expect(view.container.querySelector('aside[aria-label="任务列表"]')).toBeNull();
    expect(view.container.querySelector('[aria-current="step"]')?.textContent).toContain("确认方案");
    expect(planner.queries.listTasks()).toHaveLength(1);
    const edit = () => view.container.querySelector<HTMLButtonElement>('button[aria-label="编辑任务标题"]')!;
    await clickTestElement(buttonWithText(view.container, "下一步"));
    await changeTestValue(view.container.querySelector<HTMLInputElement>('input[aria-label="任务标题"]')!, "  自定义任务标题  ");
    await clickTestElement(view.container.querySelector<HTMLButtonElement>('button[aria-label="确认"]')!);
    expect(controller.taskTitle).toBe("自定义任务标题");
    await clickTestElement(buttonWithText(view.container, "下一步"));
    expect(controller.wizard.draft.step).toBe("production");
    await clickTestElement(buttonWithText(view.container, "返回任务列表"));
    expect(view.container.querySelector('main[aria-label="任务列表"]')).not.toBeNull();
    expect(view.container.textContent).toContain("未启动");
    expect(planner.queries.getTask(id)?.planningStarted).toBe(false);
    await clickTestElement(view.container.querySelector<HTMLButtonElement>('button[aria-label="自定义任务标题"]')!);
    expect(controller.wizard.draft.step).toBe("production");
    await clickTestElement(view.container.querySelector<HTMLButtonElement>('nav[aria-label="规划步骤"] button[aria-label="任务命名"]')!);
    const renamed = view.container.querySelector<HTMLInputElement>('input[aria-label="任务标题"]')!;
    await changeTestValue(renamed, "取消的标题");
    await act(async () => { renamed.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
    expect(planner.queries.getTaskTitle(id)).toBe("自定义任务标题");
    expect(controller.dialogState.visible).toBe(true);
    await act(async () => { await controller.renameTask(""); });
    expect(edit().parentElement!.querySelector('h2')?.textContent).not.toBe("自定义任务标题");
    await act(async () => { await controller.open((separator.request as BlueprintPlannerRequest).plan); });
    expect(controller.wizard.draft.step).toBe("confirm");
    expect(controller.taskTitle).toBeNull();
  } finally { await view.unmount(); planner.dispose(); app.dispose(); }
});

it("重复进入各建一条未启动任务，普通重开不重复创建，切换后恢复已编辑配置", async () => {
  const { app, workspace } = createAppTestWorkspace();
  const planner = createBlueprintPlannerHost(workspace, { storage: null });
  const controller = app.blueprintPlannerDialog;
  try {
    await Promise.all([
      controller.open({ ...(separator.request as BlueprintPlannerRequest).plan, name: "任务 A" }),
      controller.open({ ...(plant.request as BlueprintPlannerRequest).plan, name: "任务 B" }),
    ]);
    const id = controller.viewTaskId!;
    expect(planner.queries.listTasks()).toHaveLength(2);
    expect((planner.queries.getLastRequest(id) as BlueprintPlannerRequest).plan.name).toBe("任务 B");
    expect(planner.state.activeTaskId).toBeNull();
    controller.updateOptions({ evaluationsPerRound: 0, warehouseBus: "corner" });
    controller.updateItemPolicy({ itemId: "item_plant_moss_3", output: "warehouse" });
    await vi.waitFor(() => expect(planner.queries.getLastRequest(id)?.options).toMatchObject({ evaluationsPerRound: 0,
      itemPolicies: [{ itemId: "item_plant_moss_3", output: "warehouse" }] }));
    const other = planner.queries.listTasks().find(task => task.taskId !== id)!.taskId;
    await controller.selectTask(other, planner.queries.getLastRequest(other) ?? undefined);
    await controller.selectTask(id, planner.queries.getLastRequest(id) ?? undefined);
    expect(controller.options).toMatchObject({ evaluationsPerRound: 0, warehouseBus: "corner",
      itemPolicies: [{ itemId: "item_plant_moss_3", output: "warehouse" }] });
    controller.close(); await controller.open();
    expect(planner.queries.listTasks()).toHaveLength(2);
    expect(controller.viewTaskId).toBe(id);
  } finally { planner.dispose(); app.dispose(); }
});

it("副产物处理同步上方状态，隐藏失效去向并保留外接选择，任务可导出恢复", async () => {
  const { app, workspace } = createAppTestWorkspace();
  const simulation = createSimulationHost(workspace, { engineKind: "factorio-dense", workerMode: "runtime", blueprintFactorioDenseTickRate: 2 });
  const planner = createBlueprintPlannerHost(workspace);
  const recipe = workspace.registry.queries.findRecipeDefinition("r_chrono_liquid_furnace_refined_copper_from_copper_ore_basic")!;
  const plan: BlueprintPlannerProductionPlan = {
    ...(separator.request as BlueprintPlannerRequest).plan,
    targets: [{ itemId: "item_copper_nugget", perMinute: 30 }],
    externalSupplies: recipe.inputs.map(flow => ({ itemId: flow.itemId, perMinute: flow.amount * 30 })),
    recipes: [{ recipeId: recipe.id, deviceCount: 1, cyclesPerMinute: 30, runningInputs: [],
      inputs: recipe.inputs.map(flow => ({ itemId: flow.itemId, perMinute: flow.amount * 30 })),
      outputs: recipe.outputs.map(flow => ({ itemId: flow.itemId, perMinute: flow.amount * 30 })),
    }], byproductItemIds: ["item_liquid_sewage"],
  };
  const controller = app.blueprintPlannerDialog;
  await controller.open(plan);
  const queued = controller.viewTaskId!;
  const view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
  const summary = () => view.container.querySelector('[aria-label="副产物"]')?.textContent;
  try {
    expect(summary()).toContain("已由下方「副产物处理」设置接管：就地处理");
    expect(view.container.querySelector('[role="radiogroup"][aria-label="污水 · 产物去向"]')).toBeNull();
    await clickTestElement(radioWithLabel(view.container, "污水 · 副产物处理", "output"));
    expect(radioWithLabel(view.container, "污水 · 产物去向", "conduit").checked).toBe(true);
    await clickTestElement(radioWithLabel(view.container, "污水 · 产物去向", "external"));
    expect(summary()).toContain("管道外接");
    await clickTestElement(radioWithLabel(view.container, "污水 · 副产物处理", "destroy"));
    expect(summary()).toContain("已由下方「副产物处理」设置接管");
    expect(controller.options.itemPolicies?.find(policy => policy.itemId === "item_liquid_sewage")?.output).toBe("external");
    await clickTestElement(radioWithLabel(view.container, "污水 · 副产物处理", "output"));
    expect(radioWithLabel(view.container, "污水 · 产物去向", "external").checked).toBe(true);
    const id = await planner.actions.importTask(planner.queries.exportDraft(controller.getRequest()));
    expect(planner.queries.getLastRequest(id)?.options.itemPolicies?.find(policy => policy.itemId === "item_liquid_sewage"))
      .toMatchObject({ output: "external", byproducts: "output" });
    controller.updateOptions({ evaluationsPerRound: 10_000, concurrency: 1, gpu: false });
    await act(async () => { controller.wizard.draft.setStep("result"); });
    await clickTestElement(buttonWithText(view.container, "开始规划"));
    const started = controller.viewTaskId!;
    expect(started).toBe(queued);
    expect(planner.queries.getLastRequest(started)?.options.itemPolicies?.find(policy => policy.itemId === "item_liquid_sewage"))
      .toMatchObject({ output: "external", byproducts: "output" });
    planner.actions.cancel(started);
    await planner.whenSettled();
    const disposal = workspace.registry.queries.findRecipeDefinition("r_chrono_wastewater_treatment_void_wastewater_basic")!;
    const graph = buildPlannerTaskFlow({ ...plan, recipes: [...plan.recipes, {
      recipeId: disposal.id, deviceCount: 1, cyclesPerMinute: 30, inputs: [{ itemId: "item_liquid_sewage", perMinute: 30 }],
      outputs: [], runningInputs: [],
    }] }, workspace.registry, app.actions.translate, controller.options);
    expect(graph.nodes.find(node => node.tone === "byproduct" && node.itemId === "item_liquid_sewage")?.subtitle).toContain("管道外接");
    expect(graph.nodes.some(node => node.recipeId === disposal.id)).toBe(false);
  } finally { await view.unmount(); planner.dispose(); simulation.dispose(); app.dispose(); }
});
afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); });

it("存取线选择随任务恢复，新草稿不读取或覆盖旧全局偏好", async () => {
  const { app, workspace } = createAppTestWorkspace();
  let planner = createBlueprintPlannerHost(workspace);
  const controller = app.blueprintPlannerDialog;
  await controller.open((separator.request as BlueprintPlannerRequest).plan);
  let view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
  const goToLayout = async () => {
    for (const step of ["name", "production", "layout"] as const) {
      await clickTestElement(buttonWithText(view.container, "下一步"));
      await expect.poll(() => controller.wizard.draft.step).toBe(step);
    }
  };
  try {
    // 2026-12-02：布局控件只在对应向导步骤挂载，任务恢复后仍须通过公开导航读取。
    await goToLayout();
    const field = (value?: string) => radioWithLabel(view.container, "存取线形态", value);
    expect(field().value).toBe("straight");
    expect([...field().closest('[role="radiogroup"]')!.querySelectorAll('label > span')].map(option => option.textContent)).toEqual(["直线存取线", "直角存取线", "U型存取线"]);
    await clickTestElement(field("corner"));
    expect(controller.getRequest().options.warehouseBus).toBe("corner");
    await clickTestElement(field("u-shaped"));
    expect(controller.getRequest().manualLayout).toBeUndefined();
    const id = await planner.actions.importTask(planner.queries.exportDraft(controller.getRequest()));
    expect(localStorage.getItem("industrial-planner.eda.options")).toBeNull();
    await view.unmount();
    planner.dispose();
    planner = createBlueprintPlannerHost(workspace);
    await planner.whenSettled();
    await controller.open((separator.request as BlueprintPlannerRequest).plan);
    view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
    await goToLayout();
    expect(radioWithLabel(view.container, "存取线形态").value).toBe("straight");
    await controller.selectTask(id, planner.queries.getLastRequest(id) ?? undefined);
    await settleTestDom();
    await goToLayout();
    expect(radioWithLabel(view.container, "存取线形态").value).toBe("u-shaped");
    localStorage.setItem("industrial-planner.eda.options", JSON.stringify({ warehouseBus: "free" }));
    await controller.open((separator.request as BlueprintPlannerRequest).plan);
    await settleTestDom();
    await goToLayout();
    await clickTestElement(radioWithLabel(view.container, "存取线形态", "corner"));
    expect(JSON.parse(localStorage.getItem("industrial-planner.eda.options")!)).toEqual({ warehouseBus: "free" });
  } finally { await view.unmount(); planner.dispose(); app.dispose(); }
});

it("转换器默认拒绝自循环，手工或储罐启动解除阻断并随任务恢复", async () => {
  const { app, workspace } = createAppTestWorkspace();
  let planner = createBlueprintPlannerHost(workspace);
  const request = converter as BlueprintPlannerRequest;
  const controller = app.blueprintPlannerDialog;
  await controller.open(request.plan);
  for (const policy of request.plan.supplyPolicies ?? []) controller.updateSupplyPolicy(policy);
  controller.wizard.draft.setStep("production");
  let view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
  try {
    const field = (value?: string) => radioWithLabel(view.container, "流体循环启动处理", value);
    const warning = "液化息壤 自循环 需要外部启动器启动，请调整启动设置。";
    expect(field().value).toBe("reject");
    expect(view.container.textContent).toContain(warning);
    expect(buttonWithText(view.container, "下一步").disabled).toBe(true);
    const draft = controller.wizard.draft;
    await act(async () => { draft.setStep("layout"); draft.setStep("production"); draft.invalidateFrom("production"); });
    const nav = (label: string) => view.container.querySelector<HTMLButtonElement>(`nav button[aria-label="${label}"]`)!;
    await clickTestElement(nav("任务命名"));
    expect(draft.step).toBe("name");
    expect(nav("生产设置").dataset.state).toBe("review");
    await clickTestElement(nav("生产设置"));
    await clickTestElement(field("manual"));
    await clickTestElement(nav("任务命名"));
    expect(draft.step).toBe("name");
    expect(nav("生产设置").dataset.state).toBe("completed");
    expect(nav("布局设置").dataset.state).toBe("review");
    expect(planner.queries.getLastRequest(controller.viewTaskId!)?.options.converterStartup).toBe("manual");
    await clickTestElement(nav("生产设置"));
    let id = "";
    for (const mode of ["manual", "tank"]) {
      await clickTestElement(field(mode));
      expect(view.container.textContent).not.toContain(warning);
      expect(buttonWithText(view.container, "下一步").disabled).toBe(false);
      const file = planner.queries.exportDraft(controller.getRequest());
      expect(file.request.options.converterStartup).toBe(mode);
      id = await planner.actions.importTask(file);
      expect(planner.queries.getLastRequest(id)?.options.converterStartup).toBe(mode);
    }
    expect(localStorage.getItem("industrial-planner.eda.options")).toBeNull();
    await view.unmount();
    planner.dispose();
    planner = createBlueprintPlannerHost(workspace);
    await planner.whenSettled();
    await controller.open(request.plan);
    view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
    expect(radioWithLabel(view.container, "流体循环启动处理").value).toBe("reject");
    await controller.selectTask(id, planner.queries.getLastRequest(id) ?? undefined);
    await settleTestDom();
    expect(radioWithLabel(view.container, "流体循环启动处理").value).toBe("tank");
  } finally { await view.unmount(); planner.dispose(); app.dispose(); }
});


it("产线选项按布局、启动和计算分组，CPU/GPU switch 独立且随任务恢复", async () => {
  const { app, workspace } = createAppTestWorkspace();
  const planner = createBlueprintPlannerHost(workspace);
  const controller = app.blueprintPlannerDialog;
  await controller.open((separator.request as BlueprintPlannerRequest).plan);
  controller.wizard.draft.setStep("layout");
  const view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
  try {
    const groups = ["布局规则", "启动方式"].map(label => [...view.container.querySelectorAll('fieldset')]
      .find(group => group.querySelector('legend')?.textContent === label)!);
    expect(groups.map(group => group.querySelector('legend')?.textContent)).toEqual(["布局规则", "启动方式"]);
    expect(view.container.querySelectorAll("select")).toHaveLength(0);
    expect([...groups[0]!.querySelectorAll('[role="radiogroup"]')].map(group => group.getAttribute('aria-label'))).toEqual(["取货口摆放规则", "存取线形态"]);
    expect([...groups[1]!.querySelectorAll('[role="radiogroup"]')].map(group => group.getAttribute('aria-label'))).toEqual(["固体循环启动处理", "流体循环启动处理"]);
    expect([...view.container.querySelectorAll('legend')].some(legend => legend.textContent === "计算设置")).toBe(false);
    await act(async () => { controller.wizard.draft.setStep("result"); });
    const computation = [...view.container.querySelectorAll('fieldset')].find(group => group.querySelector('legend')?.textContent === "计算设置")!;
    const [cpu, gpu] = [...computation.querySelectorAll<HTMLInputElement>('input[role="switch"]')];
    expect(cpu!.checked && gpu!.checked).toBe(true);
    await clickTestElement(cpu!);
    expect(controller.options).toMatchObject({ concurrency: 1, gpu: true });
    expect(gpu!.checked).toBe(true);
    await clickTestElement(gpu!);
    expect(controller.options).toMatchObject({ concurrency: 1, gpu: false });
    await clickTestElement(cpu!);
    expect(controller.options).toMatchObject({ concurrency: "auto", gpu: false });
    expect(gpu!.checked).toBe(false);
    const id = await planner.actions.importTask(planner.queries.exportDraft(controller.getRequest()));
    await controller.open((separator.request as BlueprintPlannerRequest).plan);
    await controller.selectTask(id, planner.queries.getLastRequest(id) ?? undefined);
    controller.wizard.draft.setStep("result");
    await settleTestDom();
    expect(controller.options).toMatchObject({ concurrency: "auto", gpu: false });
    expect(cpu!.checked).toBe(true);
    expect(gpu!.checked).toBe(false);
    // AI-CORRECTION 2026-10-29：进入即创建后，存在 ID 不代表已启动；布局在首次启动前仍可编辑。
    expect(cpu!.disabled || gpu!.disabled).toBe(false);
    await act(async () => { controller.wizard.draft.setStep("layout"); });
    expect(radioWithLabel(view.container, "存取线形态").disabled).toBe(false);
  } finally { await view.unmount(); planner.dispose(); app.dispose(); }
});

it("不兼容的固体外供保留满边选择并阻止下一步，纠正后可继续", async () => {
  const { app, workspace } = createAppTestWorkspace();
  const planner = createBlueprintPlannerHost(workspace);
  const controller = app.blueprintPlannerDialog;
  await controller.open((separator.request as BlueprintPlannerRequest).plan);
  controller.wizard.draft.setStep("layout");
  const view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
  try {
    const rule = (value?: string) => radioWithLabel(view.container, "取货口摆放规则", value);
    const bus = (value?: string) => radioWithLabel(view.container, "存取线形态", value);
    expect(rule().value).toBe("continuous");
    await clickTestElement(bus("corner"));
    await clickTestElement(rule("full-side"));
    expect(bus().value).toBe("straight");
    expect(bus().disabled).toBe(true);
    const goToStep = async (step: "production" | "layout") => {
      const label = app.actions.translate(`eda.wizard.${step}`);
      await clickTestElement(view.container.querySelector<HTMLButtonElement>(`nav button[aria-label="${label}"]`)!);
      await expect.poll(() => controller.wizard.draft.step).toBe(step);
    };
    const item = workspace.registry.queries.findItemDefinition("item_copper_jar")!;
    const supplyLabel = `${app.actions.translate(item.nameKey)} · ${app.actions.translate("eda.itemSupply")}`;
    // AI-REMOVED 2026-12-02: 原先查询隐藏面板的第一个 external，并假定模式已被重置。
    // Trigger: ST3-RQ-015 保留满边模式。Evidence: 保留满边后冲突物品组会设置 aria-invalid。
    // Replacement: 下方通过生产步骤选择明确的固体原料。Risk: Low。Human Review: Required。Original code:
    // const supply = [...view.container.querySelectorAll('[role="radiogroup"]')]
    // .find(field => field.querySelector('input[value="external"]'))!;
    // expect(supply).toBeDefined();
    // await clickTestElement(supply.querySelector<HTMLInputElement>('input[value="external"]')!);
    // expect(supply.getAttribute("aria-invalid")).not.toBe("true");
    await goToStep("production");
    await clickTestElement(radioWithLabel(view.container, supplyLabel, "external"));
    const supply = radioWithLabel(view.container, supplyLabel, "external").closest('[role="radiogroup"]')!;
    expect(supply.getAttribute("aria-invalid")).toBe("true");
    await goToStep("layout");
    // AI-REMOVED 2026-12-02: 显式满边选项遇到供料冲突时保留，等待用户解决。
    // Trigger: ST3-RQ-015。Evidence: Dialog 的 invalidWarehouseSupply。
    // Replacement: 下方冲突和阻断断言。Risk: Low。Human Review: Required。Original code:
    // expect(buttonWithText(view.container, "下一步").disabled).toBe(false);
    // expect(controller.getRequest().options).toMatchObject({ warehousePortPlacement: "continuous", warehouseBus: "straight" });
    // expect(view.container.textContent).toContain("已重置不兼容的设置：取货口摆放规则");
    expect(buttonWithText(view.container, "下一步").disabled).toBe(true);
    expect(controller.getRequest().options).toMatchObject({ warehousePortPlacement: "full-side", warehouseBus: "straight" });
    expect(view.container.textContent).toContain("连续且占据一边要求所有外供固体使用仓库取货口。");
    expect(controller.getRequest().options.itemPolicies?.some(policy => policy.supply === "external")).toBe(true);
    await goToStep("production");
    await clickTestElement(radioWithLabel(view.container, supplyLabel, "warehouse"));
    expect(radioWithLabel(view.container, supplyLabel, "warehouse").closest('[role="radiogroup"]')?.getAttribute("aria-invalid")).not.toBe("true");
    await goToStep("layout");
    expect(buttonWithText(view.container, "下一步").disabled).toBe(false);
    await clickTestElement(rule("continuous"));
    expect(bus().disabled).toBe(false);
  } finally { await view.unmount(); planner.dispose(); app.dispose(); }
});

it.each([false, true])("复制等待存储时明确提示，完成后进入新任务首步或显示错误：保存失败 %s", async fail => {
  const { app, workspace } = createAppTestWorkspace();
  const simulation = createSimulationHost(workspace, { engineKind: "factorio-dense", workerMode: "runtime", blueprintFactorioDenseTickRate: 2 });
  let holding = false;
  let waiting = false;
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const planner = createBlueprintPlannerHost(workspace, { storage: {
    load: () => edaTaskStorage.load(), delete: id => edaTaskStorage.delete(id),
    save: async file => {
      if (holding) { waiting = true; await gate; if (fail) throw new Error("复制保存失败"); }
      await edaTaskStorage.save(file);
    },
  } });
  const controller = app.blueprintPlannerDialog;
  let view: Awaited<ReturnType<typeof mountTestComponent>> | undefined;
  try {
    await planner.whenSettled();
    // 使用真实 live 已启动成果，覆盖复制过程中旧任务恢复与落盘的等待。
    const id = await planner.actions.importTask(structuredClone(liveTasks.tasks.best) as unknown as BlueprintPlannerTaskFile);
    await controller.open();
    await controller.selectTask(id, planner.queries.getLastRequest(id) ?? undefined);
    view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
    const source = controller.viewTaskId!;
    holding = true;
    await clickTestElement(buttonWithText(view.container, "复制任务"));
    await vi.waitFor(() => expect(waiting).toBe(true), { timeout: 15_000 });
    const pending = buttonWithText(view.container, "正在复制…");
    expect(pending.disabled).toBe(true);
    expect(pending.getAttribute("aria-busy")).toBe("true");
    expect(controller.viewTaskId).toBe(source);
    expect(buttonWithText(view.container, "下载任务").disabled).toBe(true);
    expect(buttonWithText(view.container, "删除任务").disabled).toBe(true);
    expect(view.container.textContent).not.toContain("已复制并打开新任务");
    holding = false; release();
    await vi.waitFor(async () => {
      await settleTestDom();
      expect(buttonWithText(view!.container, "复制任务").disabled).toBe(false);
      if (fail) {
        expect(controller.viewTaskId).toBe(source);
        expect(view!.container.textContent).toContain("复制保存失败");
        expect(view!.container.querySelector('[role="alert"]')).not.toBeNull();
        expect(view!.container.textContent).not.toContain("已复制并打开新任务");
      } else {
        expect(controller.viewTaskId).not.toBe(source);
        expect(controller.wizard.home).toBe(false);
        expect(controller.wizard.draft.step).toBe("confirm");
        expect(view!.container.textContent).toContain("已复制并打开新任务");
      }
    }, { timeout: 15_000 });
    expect(planner.queries.getTask(source)).not.toBeNull();
    expect(planner.queries.listTasks()).toHaveLength(fail ? 1 : 2);
    if (!fail) {
      const notice = [...view.container.querySelectorAll('[role="status"]')].find(element => element.textContent?.includes("已复制并打开新任务"))!;
      await clickTestElement(notice.querySelector<HTMLButtonElement>('button[aria-label="关闭"]')!);
      expect(view.container.textContent).not.toContain("已复制并打开新任务");
    }
  } finally { holding = false; release(); await planner.whenSettled(); await view?.unmount(); planner.dispose(); simulation.dispose(); app.dispose(); }
});

it("未开始且继承成果的任务清空次数后，点击复制仍打开副本第一步", async () => {
  const { app, workspace } = createAppTestWorkspace();
  const simulation = createSimulationHost(workspace, { engineKind: "factorio-dense", workerMode: "runtime", blueprintFactorioDenseTickRate: 2 });
  const planner = createBlueprintPlannerHost(workspace, { storage: null });
  const controller = app.blueprintPlannerDialog;
  let view: Awaited<ReturnType<typeof mountTestComponent>> | undefined;
  try {
    const original = await planner.actions.importTask(structuredClone(liveTasks.tasks.best) as unknown as BlueprintPlannerTaskFile);
    await controller.open(); await controller.selectTask(original, planner.queries.getLastRequest(original) ?? undefined);
    await controller.duplicateTask();
    const source = controller.viewTaskId!;
    const result = planner.queries.getResult(source)!;
    controller.wizard.draft.setStep("result");
    view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
    const budget = view.container.querySelector<HTMLInputElement>('input[aria-describedby="eda-low-budget-warning"]')!;
    await changeTestValue(budget, "");
    expect(controller.options.evaluationsPerRound).toBe(0);
    expect(buttonWithText(view.container, "开始规划").disabled).toBe(true);
    await clickTestElement(buttonWithText(view.container, "复制任务"));
    await vi.waitFor(async () => {
      await settleTestDom();
      expect(controller.viewTaskId).not.toBe(source);
      expect(controller.wizard.draft.step).toBe("confirm");
    });
    expect(controller.wizard.home).toBe(false);
    expect(controller.options.evaluationsPerRound).toBe(0);
    expect(planner.queries.getResult(controller.viewTaskId!)!.metrics).toEqual(result.metrics);
    expect(planner.queries.getResult(source)!.metrics).toEqual(result.metrics);
    expect(view.container.querySelector('[data-step]')?.getAttribute("data-step")).toBe("confirm");
  } finally { await view?.unmount(); planner.dispose(); simulation.dispose(); app.dispose(); }
});

it("新草稿忽略旧全局预算；清空与逐位输入有效，复制保留历史和原配置", async () => {
  localStorage.setItem("industrial-planner.eda.options", JSON.stringify({ evaluationsPerRound: 70_000, concurrency: 1 }));
  const { app, workspace } = createAppTestWorkspace();
  const planner = createBlueprintPlannerHost(workspace);
  const controller = app.blueprintPlannerDialog;
  await controller.open((plant.request as BlueprintPlannerRequest).plan);
  controller.wizard.draft.setStep("result");
  const view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
  try {
    await act(async () => { controller.wizard.draft.setStep("production"); });
    expect(view.container.querySelectorAll('[role="radiogroup"][aria-label$=" · 外部接入"]')).toHaveLength(0);
    const outputs = [...view.container.querySelectorAll('[role="radiogroup"][aria-label$=" · 产物去向"] input:checked')];
    expect(outputs.length).toBeGreaterThan(0);
    // AI-REMOVED 2026-10-29: 流体新增可选去向，缺省为 conduit；旧断言仅覆盖固体。Risk: Low；Human Review: Required
    // Original code: expect(outputs.every(field => (field as HTMLInputElement).value === "auto")).toBe(true);
    expect(outputs.every(field => ["auto", "conduit"].includes((field as HTMLInputElement).value))).toBe(true);
    expect([...view.container.querySelectorAll<HTMLInputElement>('[role="radiogroup"][aria-label$=" · 副产物处理"] input:checked')]
      .every(field => field.value === "destroy")).toBe(true);
    await act(async () => { controller.wizard.draft.setStep("result"); });
    const budget = view.container.querySelector<HTMLInputElement>('input[aria-describedby="eda-low-budget-warning"]')!;
    const defaults = structuredClone(controller.getRequest().options);
    expect(budget.value).toBe("500");
    expect(defaults).toMatchObject({ evaluationsPerRound: 5_000_000, concurrency: "auto", gpu: true,
      warehouseBus: "straight", plantStartup: "preload", itemPolicies: [{ itemId: "item_plant_moss_3", output: "auto" }] });
    const warning = () => view.container.querySelector('#eda-low-budget-warning');
    expect(warning()?.textContent?.trim()).toBe("推荐至少5000万次。较低的尝试次数可能找不到结果，较高的次数可能耗时较长，请按需取舍。");
    expect(budget.getAttribute("aria-describedby")).toBe("eda-low-budget-warning");
    await changeTestValue(budget, "4999");
    expect(warning()?.textContent?.trim()).toBe("推荐至少5000万次。较低的尝试次数可能找不到结果，较高的次数可能耗时较长，请按需取舍。");
    expect(budget.getAttribute("aria-describedby")).toBe("eda-low-budget-warning");
    expect(buttonWithText(view.container, "开始规划").disabled).toBe(false);
    for (const value of ["5000", "5001"]) {
      await changeTestValue(budget, value);
      expect(warning()).toBeNull();
      expect(budget.hasAttribute("aria-describedby")).toBe(false);
    }
    await changeTestValue(budget, "");
    budget.blur();
    await settleTestDom();
    expect(budget.value).toBe("");
    expect(warning()).toBeNull();
    expect(controller.options.evaluationsPerRound).toBe(0);
    expect(buttonWithText(view.container, "开始规划").disabled).toBe(true);
    for (const value of ["1", "10", "100", "1000"]) {
      await changeTestValue(budget, value);
      expect(budget.value).toBe(value);
      expect(controller.options.evaluationsPerRound).toBe(Number(value) * 10_000);
    }
    expect(buttonWithText(view.container, "开始规划").disabled).toBe(false);
    await changeTestValue(budget, "7");
    controller.updateOptions({ concurrency: 1, gpu: false, warehouseBus: "corner" });
    controller.updateItemPolicy({ itemId: "item_plant_moss_3", output: "warehouse" });
    await controller.saveProductionTask();
    const id = controller.viewTaskId!;
    expect(controller.options).toMatchObject({ evaluationsPerRound: 70_000, concurrency: 1, gpu: false });
    await changeTestValue(budget, "");
    expect(buttonWithText(view.container, "开始规划").disabled).toBe(true);
    await changeTestValue(budget, "7");
    expect(buttonWithText(view.container, "开始规划").disabled).toBe(false);
    const original = planner.queries.exportTask(id);
    await clickTestElement(buttonWithText(view.container, "复制任务"));
    await vi.waitFor(() => expect(controller.viewTaskId).not.toBe(id));
    expect(controller.viewTaskId).not.toBeNull();
    expect(controller.wizard.home).toBe(false);
    expect(controller.wizard.draft.step).toBe("confirm");
    expect(controller.getRequest().options).toEqual(original.request.options);
    await act(async () => { controller.wizard.draft.setStep("result"); });
    expect(view.container.querySelector<HTMLInputElement>('input[aria-describedby="eda-low-budget-warning"]')?.value).toBe("7");
    expect(planner.queries.listTasks()).toHaveLength(2);
    expect(planner.queries.getRandomSeed(controller.viewTaskId!)).not.toBe(planner.queries.getRandomSeed(id));
    expect(planner.queries.exportTask(id)).toEqual(original);
  } finally { await view.unmount(); planner.dispose(); app.dispose(); }
});

it("物品物流分段单选各组独立，切换产物、副产物和接入方式保留其他规则", async () => {
  const { app, workspace } = createAppTestWorkspace();
  const planner = createBlueprintPlannerHost(workspace);
  const controller = app.blueprintPlannerDialog;
  const plan = (itemPolicies.request as BlueprintPlannerRequest).plan;
  await controller.open(plan);
  const view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
  try {
    const groups = [...view.container.querySelectorAll('[role="radiogroup"]')];
    const names = groups.map(group => group.querySelector<HTMLInputElement>('input')!.name);
    expect(new Set(names).size).toBe(groups.length);
    expect(groups.every(group => group.querySelectorAll('input:checked').length === 1)).toBe(true);
    const output = groups.find(group => group.getAttribute("aria-label")?.endsWith(" · 产物去向")
      && group.querySelectorAll('input').length === 3)!;
    expect([...output.querySelectorAll('input')].map(input => input.value)).toEqual(["auto", "warehouse", "stash"]);
    for (const value of ["warehouse", "stash", "auto"]) {
      await clickTestElement(output.querySelector<HTMLInputElement>(`input[value="${value}"]`)!);
      expect(output.querySelector<HTMLInputElement>('input:checked')!.value).toBe(value);
      expect(controller.options.itemPolicies?.find(policy => policy.itemId === plan.targets[0]!.itemId)?.output).toBe(value);
    }
    // 2026-11-12：getRequest 输出完整有效策略；此断言跟踪用户显式设置，避免把后续要修改的缺省值当作不变量。
    const outputPolicies = controller.options.itemPolicies?.map(policy => ({ ...policy }));
    const byproducts = groups.find(group => group.getAttribute("aria-label")?.endsWith(" · 副产物处理"))!;
    expect([...byproducts.querySelectorAll('input')].map(input => input.value)).toEqual(["destroy", "output"]);
    await clickTestElement(byproducts.querySelector<HTMLInputElement>('input[value="output"]')!);
    expect(controller.options.itemPolicies?.some(policy => policy.byproducts === "output")).toBe(true);
    const supply = groups.find(group => group.getAttribute("aria-label")?.endsWith(" · 外部接入"))!;
    expect(supply.querySelectorAll('input')).toHaveLength(2);
    await clickTestElement(supply.querySelector<HTMLInputElement>('input[value="external"]')!);
    expect(controller.options.itemPolicies?.some(policy => policy.supply === "external")).toBe(true);
    expect(controller.options.itemPolicies).toEqual(expect.arrayContaining([...outputPolicies!]));
    expect(byproducts.querySelector<HTMLInputElement>('input[value="output"]')!.checked).toBe(true);
    expect(groups.every(group => group.querySelectorAll('input:checked').length === 1)).toBe(true);
    expect(view.container.querySelectorAll('[aria-label="物品物流"] select')).toHaveLength(0);
  } finally { await view.unmount(); planner.dispose(); app.dispose(); }
});

it("环境树展开与供料来源联动，逐物品规则随草稿恢复，复制不覆盖原任务", async () => {
  const { app, workspace } = createAppTestWorkspace();
  let planner = createBlueprintPlannerHost(workspace);
  const controller = app.blueprintPlannerDialog;
  const plan = environment.plan as BlueprintPlannerProductionPlan;
  await controller.open(plan);
  expect(controller.plan?.supplyPolicies).toEqual([]);
  for (const policy of plan.supplyPolicies ?? []) controller.updateSupplyPolicy(policy);
  const view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
  try {
    const tree = view.container.querySelector('[aria-label="环境供料"]')!;
    expect(tree.querySelectorAll('tr')).toHaveLength(4);
    await clickTestElement(tree.querySelector<HTMLButtonElement>('button[aria-label="折叠"]')!);
    expect(tree.querySelectorAll('tr')).toHaveLength(2);
    await clickTestElement(tree.querySelector<HTMLButtonElement>('button[aria-label="展开"]')!);
    await clickTestElement(buttonWithText(tree, "外部供给"));
    expect(tree.querySelectorAll('tr')).toHaveLength(2);
    const supply = radioWithLabel(view.container, "酸气 · 外部接入", "external");
    await clickTestElement(supply);
    expect(controller.options.itemPolicies?.find(policy => policy.itemId === "item_gas_acid")?.supply).toBe("external");
    await clickTestElement(radioWithLabel(view.container, "酸气 · 外部接入", "conduit"));
    expect(tree.textContent).not.toContain("registry.recipe.");
    const file = planner.queries.exportDraft(controller.getRequest());
    expect(controller.viewTaskId).not.toBeNull();
    expect(planner.queries.listTasks()).toHaveLength(1);
    expect(planner.state.activeTaskId).toBeNull();
    let id = "";
    await act(async () => {
      id = await planner.actions.importTask(file);
      await planner.whenSettled();
      planner.dispose();
      planner = createBlueprintPlannerHost(workspace);
      await planner.whenSettled();
      await controller.selectTask(id, planner.queries.getLastRequest(id) ?? undefined);
    });
    await settleTestDom();
    // 与 Playwright isDisabled 一致，检查祖先 fieldset 继承的有效禁用状态。
    // AI-CORRECTION 2026-10-29：已入列表但未启动的任务仍允许编辑供料参数。
    expect(radioWithLabel(view.container, "酸气 · 外部接入", "conduit").matches(":disabled")).toBe(false);
    const original = planner.queries.exportTask(id);
    expect(original.request).toEqual(file.request);
    expect(original.request).toMatchObject({ plan: { supplyPolicies: expect.arrayContaining([{ itemId: "item_gas_acid", source: "external" }]) },
      // 2026-11-12：统一准备、保存和开算输入，缺省项也写入规范化请求。
      options: { itemPolicies: [{ itemId: "item_gas_copper_enr2", output: "conduit" },
        { itemId: "item_gas_copper_enr", supply: "conduit" }, { itemId: "item_gas_xiranite", supply: "conduit" },
        { itemId: "item_gas_acid", supply: "conduit" }] } });
    await clickTestElement(buttonWithText(view.container, "复制任务"));
    await vi.waitFor(() => expect(controller.viewTaskId).not.toBe(id));
    expect(controller.plan?.supplyPolicies).toEqual((original.request as BlueprintPlannerRequest).plan.supplyPolicies);
    expect(controller.options.itemPolicies).toEqual(original.request.options.itemPolicies);
    expect(planner.queries.exportTask(id)).toEqual(original);
    // 新副本保持原约束；供料编辑继续由新草稿覆盖，不把已持久化副本当作草稿。
    // AI-CORRECTION 2026-10-29：未启动副本可以编辑；下方新建仍创建独立任务并恢复默认选项。
    await controller.open(plan);
    await settleTestDom();
    await clickTestElement(buttonWithText(tree, "外部供给"));
    expect(radioWithLabel(view.container, "酸气 · 外部接入", "conduit").checked).toBe(true);
    expect(radioWithLabel(view.container, "酸气 · 外部接入", "conduit").matches(":disabled")).toBe(false);
    await clickTestElement(buttonWithText(tree, "内部生产"));
    expect(view.container.querySelector('[role="radiogroup"][aria-label="酸气 · 外部接入"]')).toBeNull();
    expect(planner.queries.listTasks()).toHaveLength(4);
  } finally { await view.unmount(); planner.dispose(); app.dispose(); }
});

it("删除确认取消不改变任务或关闭面板，确认只删除选中任务", async () => {
  const { app, workspace } = createAppTestWorkspace();
  const planner = createBlueprintPlannerHost(workspace);
  await planner.whenSettled();
  const controller = app.blueprintPlannerDialog;
  await controller.open((plant.request as BlueprintPlannerRequest).plan);
  const first = controller.viewTaskId!;
  const other = await planner.actions.importTask(planner.queries.exportDraft(controller.getRequest()));
  await controller.selectTask(first, planner.queries.getLastRequest(first) ?? undefined);
  const view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
  try {
    await clickTestElement(buttonWithText(view.container, "删除任务"));
    const confirmation = document.querySelector('[data-dialog-key="eda-delete-task"]')!;
    expect(confirmation.textContent).toContain("删除后不可恢复");
    await clickTestElement(buttonWithText(confirmation, "取消"));
    expect(controller.dialogState.visible).toBe(true);
    expect(controller.viewTaskId).toBe(first);
    expect(planner.queries.listTasks()).toHaveLength(2);
    await clickTestElement(buttonWithText(view.container, "删除任务"));
    await clickTestElement(buttonWithText(document.querySelector('[data-dialog-key="eda-delete-task"]')!, "删除任务"));
    await planner.whenSettled();
    await settleTestDom();
    expect(planner.queries.getTask(first)).toBeNull();
    expect(planner.queries.getTask(other)).not.toBeNull();
    expect(controller.dialogState.visible).toBe(true);
  } finally { await view.unmount(); planner.dispose(); app.dispose(); }
});

// AI-REMOVED 2026-10-25:
// Reason: 单选测试定位扩展为页面通用测试辅助函数。
// Trigger: 所有布局与启动下拉框改为单选组。
// Evidence: options 与 optimization 测试均需按组名定位选项。
// Replacement: helpers/react-test-dom.ts radioWithLabel。
// Risk: Low。Human Review: Required
// Original code:
// function policyChoice(container: ParentNode, label: string, value: string): HTMLInputElement {
//   const group = [...container.querySelectorAll('[role="radiogroup"]')].find(element => element.getAttribute("aria-label") === label);
//   const choice = group?.querySelector<HTMLInputElement>(`input[value="${value}"]`);
//   if (!choice) throw new Error(`未找到物品规则：${label} · ${value}`);
//   return choice;
// }

it("EDA 算法测试入口与面板跟随调试模式，关闭后不残留入口或面板", async () => {
  const { app, workspace } = createAppTestWorkspace();
  const planner = createBlueprintPlannerHost(workspace);
  await app.blueprintPlannerDialog.open((separator.request as BlueprintPlannerRequest).plan);
  await app.blueprintPlannerDialog.open();
  const view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
  try {
    expect(view.container.querySelector('[data-testid="eda-regression-open"]')).toBeNull();
    await act(async () => { app.internalState.settings.debugMode = true; });
    await clickTestElement(view.container.querySelector<HTMLButtonElement>('[data-testid="eda-regression-open"]')!);
    expect(document.querySelector('[data-dialog-key="eda-regression"]')).not.toBeNull();
    await act(async () => { app.internalState.settings.debugMode = false; });
    expect(view.container.querySelector('[data-testid="eda-regression-open"]')).toBeNull();
    expect(document.querySelector('[data-dialog-key="eda-regression"]')).toBeNull();
    await act(async () => { app.internalState.settings.debugMode = true; });
    expect(document.querySelector('[data-dialog-key="eda-regression"]')).toBeNull();
  } finally { await view.unmount(); planner.dispose(); app.dispose(); }
});

// AI-REMOVED 2026-11-11:
// Reason: 原 UI 测试的常驻侧栏与单页表单导航被全屏向导替代。
// Trigger: REQ-047 UI 授权；Evidence: 上方测试同步任务首页和步骤导航，保留既有业务验证。
// Replacement: 本文件同主题用例。
// Risk: 真实布局仍需三屏浏览器验证；Human Review: Required
// Original code:
// it("任务标题原位编辑并同步历史，空白恢复自动命名，新草稿恢复展开", async () => {
//   const { app, workspace } = createAppTestWorkspace();
//   const planner = createBlueprintPlannerHost(workspace, { storage: null });
//   const controller = app.blueprintPlannerDialog;
//   await controller.open((separator.request as BlueprintPlannerRequest).plan);
//   const view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
//   try {
//     expect(view.container.querySelector('aside[aria-label="任务列表"]')).not.toBeNull();
//     expect(controller.viewTaskId).not.toBeNull();
//     expect(planner.queries.listTasks()).toHaveLength(1);
//     expect(planner.queries.getTask(controller.viewTaskId!)?.planningStarted).toBe(false);
//     expect(view.container.querySelector('[class*="taskList"] [class*="taskStatus"]')?.textContent).toBe("未启动");
//     const edit = () => view.container.querySelector<HTMLButtonElement>('button[aria-label="编辑任务标题"]')!;
//     await clickTestElement(edit());
//     const input = view.container.querySelector<HTMLInputElement>('input[aria-label="任务标题"]')!;
//     await changeTestValue(input, "  自定义任务标题  ");
//     await clickTestElement(view.container.querySelector<HTMLButtonElement>('button[aria-label="确认"]')!);
//     expect(controller.taskTitle).toBe("自定义任务标题");
//     expect(edit().parentElement!.querySelector('h2')?.textContent).toBe("自定义任务标题");
//     const id = await planner.actions.importTask({ ...planner.queries.exportDraft(controller.getRequest()), title: controller.taskTitle! });
//     await act(async () => { controller.selectTask(id, planner.queries.getLastRequest(id) ?? undefined); });
//     expect(view.container.querySelector('[class*="taskList"] strong')?.textContent).toBe("自定义任务标题");
//     await clickTestElement(edit());
//     const renamed = view.container.querySelector<HTMLInputElement>('input[aria-label="任务标题"]')!;
//     await changeTestValue(renamed, "取消的标题");
//     await act(async () => { renamed.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
//     expect(planner.queries.getTaskTitle(id)).toBe("自定义任务标题");
//     expect(controller.dialogState.visible).toBe(true);
//     await act(async () => { await controller.renameTask(""); });
//     expect(edit().parentElement!.querySelector('h2')?.textContent).not.toBe("自定义任务标题");
//     view.container.querySelector('details')!.open = false;
//     await act(async () => { await controller.open((separator.request as BlueprintPlannerRequest).plan); });
//     expect(view.container.querySelector('details')?.open).toBe(true);
//     expect(controller.taskTitle).toBeNull();
//   } finally { await view.unmount(); planner.dispose(); app.dispose(); }
// });
// it("副产物处理同步上方状态，隐藏失效去向并保留外接选择，任务可导出恢复", async () => {
//   const { app, workspace } = createAppTestWorkspace();
//   const simulation = createSimulationHost(workspace, { engineKind: "factorio-dense", workerMode: "runtime", blueprintFactorioDenseTickRate: 2 });
//   const planner = createBlueprintPlannerHost(workspace);
//   const recipe = workspace.registry.queries.findRecipeDefinition("r_chrono_liquid_furnace_refined_copper_from_copper_ore_basic")!;
//   const plan: BlueprintPlannerProductionPlan = {
//     ...(separator.request as BlueprintPlannerRequest).plan,
//     targets: [{ itemId: "item_copper_nugget", perMinute: 30 }],
//     externalSupplies: recipe.inputs.map(flow => ({ itemId: flow.itemId, perMinute: flow.amount * 30 })),
//     recipes: [{ recipeId: recipe.id, deviceCount: 1, cyclesPerMinute: 30, runningInputs: [],
//       inputs: recipe.inputs.map(flow => ({ itemId: flow.itemId, perMinute: flow.amount * 30 })),
//       outputs: recipe.outputs.map(flow => ({ itemId: flow.itemId, perMinute: flow.amount * 30 })),
//     }], byproductItemIds: ["item_liquid_sewage"],
//   };
//   const controller = app.blueprintPlannerDialog;
//   await controller.open(plan);
//   const queued = controller.viewTaskId!;
//   const view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
//   const summary = () => view.container.querySelector('[aria-label="副产物"]')?.textContent;
//   try {
//     expect(summary()).toContain("已由下方「副产物处理」设置接管：就地处理");
//     expect(view.container.querySelector('[role="radiogroup"][aria-label="污水 · 产物去向"]')).toBeNull();
//     await clickTestElement(radioWithLabel(view.container, "污水 · 副产物处理", "output"));
//     expect(radioWithLabel(view.container, "污水 · 产物去向", "conduit").checked).toBe(true);
//     await clickTestElement(radioWithLabel(view.container, "污水 · 产物去向", "external"));
//     expect(summary()).toContain("管道外接");
//     await clickTestElement(radioWithLabel(view.container, "污水 · 副产物处理", "destroy"));
//     expect(summary()).toContain("已由下方「副产物处理」设置接管");
//     expect(controller.options.itemPolicies?.find(policy => policy.itemId === "item_liquid_sewage")?.output).toBe("external");
//     await clickTestElement(radioWithLabel(view.container, "污水 · 副产物处理", "output"));
//     expect(radioWithLabel(view.container, "污水 · 产物去向", "external").checked).toBe(true);
//     const id = await planner.actions.importTask(planner.queries.exportDraft(controller.getRequest()));
//     expect(planner.queries.getLastRequest(id)?.options.itemPolicies?.find(policy => policy.itemId === "item_liquid_sewage"))
//       .toMatchObject({ output: "external", byproducts: "output" });
//     controller.updateOptions({ evaluationsPerRound: 10_000, concurrency: 1, gpu: false });
//     await clickTestElement(buttonWithText(view.container, "开始规划"));
//     const started = controller.viewTaskId!;
//     expect(started).toBe(queued);
//     expect(planner.queries.getLastRequest(started)?.options.itemPolicies?.find(policy => policy.itemId === "item_liquid_sewage"))
//       .toMatchObject({ output: "external", byproducts: "output" });
//     planner.actions.cancel(started);
//     await planner.whenSettled();
//     const disposal = workspace.registry.queries.findRecipeDefinition("r_chrono_wastewater_treatment_void_wastewater_basic")!;
//     const graph = buildPlannerTaskFlow({ ...plan, recipes: [...plan.recipes, {
//       recipeId: disposal.id, deviceCount: 1, cyclesPerMinute: 30, inputs: [{ itemId: "item_liquid_sewage", perMinute: 30 }],
//       outputs: [], runningInputs: [],
//     }] }, workspace.registry, app.actions.translate, controller.options);
//     expect(graph.nodes.find(node => node.tone === "byproduct" && node.itemId === "item_liquid_sewage")?.subtitle).toContain("管道外接");
//     expect(graph.nodes.some(node => node.recipeId === disposal.id)).toBe(false);
//   } finally { await view.unmount(); planner.dispose(); simulation.dispose(); app.dispose(); }
// });
// it("转换器默认拒绝自循环，手工或储罐启动解除阻断并随任务恢复", async () => {
//   const { app, workspace } = createAppTestWorkspace();
//   let planner = createBlueprintPlannerHost(workspace);
//   const request = converter as BlueprintPlannerRequest;
//   const controller = app.blueprintPlannerDialog;
//   await controller.open(request.plan);
//   for (const policy of request.plan.supplyPolicies ?? []) controller.updateSupplyPolicy(policy);
//   let view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
//   try {
//     const field = (value?: string) => radioWithLabel(view.container, "流体循环启动处理", value);
//     const warning = "液化息壤 自循环 需要外部启动器启动，请调整启动设置。";
//     expect(field().value).toBe("reject");
//     expect(view.container.textContent).toContain(warning);
//     expect(buttonWithText(view.container, "开始规划").disabled).toBe(true);
//     let id = "";
//     for (const mode of ["manual", "tank"]) {
//       await clickTestElement(field(mode));
//       expect(view.container.textContent).not.toContain(warning);
//       expect(buttonWithText(view.container, "开始规划").disabled).toBe(false);
//       const file = planner.queries.exportDraft(controller.getRequest());
//       expect(file.request.options.converterStartup).toBe(mode);
//       id = await planner.actions.importTask(file);
//       expect(planner.queries.getLastRequest(id)?.options.converterStartup).toBe(mode);
//     }
//     expect(localStorage.getItem("industrial-planner.eda.options")).toBeNull();
//     await view.unmount();
//     planner.dispose();
//     planner = createBlueprintPlannerHost(workspace);
//     await planner.whenSettled();
//     await controller.open(request.plan);
//     view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
//     expect(radioWithLabel(view.container, "流体循环启动处理").value).toBe("reject");
//     controller.selectTask(id, planner.queries.getLastRequest(id) ?? undefined);
//     await settleTestDom();
//     expect(radioWithLabel(view.container, "流体循环启动处理").value).toBe("tank");
//   } finally { await view.unmount(); planner.dispose(); app.dispose(); }
// });
// it("产线选项按布局、启动和计算分组，CPU/GPU switch 独立且随任务恢复", async () => {
//   const { app, workspace } = createAppTestWorkspace();
//   const planner = createBlueprintPlannerHost(workspace);
//   const controller = app.blueprintPlannerDialog;
//   await controller.open((separator.request as BlueprintPlannerRequest).plan);
//   const view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
//   try {
//     const groups = [...view.container.querySelectorAll('fieldset')].filter(group => group.querySelector('legend'));
//     expect(groups.map(group => group.querySelector('legend')?.textContent)).toEqual(["布局规则", "启动方式", "计算设置"]);
//     expect(view.container.querySelectorAll("select")).toHaveLength(0);
//     expect([...groups[0]!.querySelectorAll('[role="radiogroup"]')].map(group => group.getAttribute('aria-label'))).toEqual(["取货口摆放规则", "存取线形态"]);
//     expect([...groups[1]!.querySelectorAll('[role="radiogroup"]')].map(group => group.getAttribute('aria-label'))).toEqual(["固体循环启动处理", "流体循环启动处理"]);
//     const computation = groups[2]!;
//     const [cpu, gpu] = [...computation.querySelectorAll<HTMLInputElement>('input[role="switch"]')];
//     expect(cpu!.checked && gpu!.checked).toBe(true);
//     await clickTestElement(cpu!);
//     expect(controller.options).toMatchObject({ concurrency: 1, gpu: true });
//     expect(gpu!.checked).toBe(true);
//     await clickTestElement(gpu!);
//     expect(controller.options).toMatchObject({ concurrency: 1, gpu: false });
//     await clickTestElement(cpu!);
//     expect(controller.options).toMatchObject({ concurrency: "auto", gpu: false });
//     expect(gpu!.checked).toBe(false);
//     const id = await planner.actions.importTask(planner.queries.exportDraft(controller.getRequest()));
//     await controller.open((separator.request as BlueprintPlannerRequest).plan);
//     controller.selectTask(id, planner.queries.getLastRequest(id) ?? undefined);
//     await settleTestDom();
//     expect(controller.options).toMatchObject({ concurrency: "auto", gpu: false });
//     expect(cpu!.checked).toBe(true);
//     expect(gpu!.checked).toBe(false);
//     // AI-CORRECTION 2026-10-29：进入即创建后，存在 ID 不代表已启动；布局在首次启动前仍可编辑。
//     expect(radioWithLabel(view.container, "存取线形态").disabled).toBe(false);
//     expect(cpu!.disabled || gpu!.disabled).toBe(false);
//   } finally { await view.unmount(); planner.dispose(); app.dispose(); }
// });
// it("取货口规则默认连续，单面强制直线并阻断非法固体外供，恢复后解锁", async () => {
//   const { app, workspace } = createAppTestWorkspace();
//   const planner = createBlueprintPlannerHost(workspace);
//   const controller = app.blueprintPlannerDialog;
//   await controller.open((separator.request as BlueprintPlannerRequest).plan);
//   const view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
//   try {
//     const rule = (value?: string) => radioWithLabel(view.container, "取货口摆放规则", value);
//     const bus = (value?: string) => radioWithLabel(view.container, "存取线形态", value);
//     expect(rule().value).toBe("continuous");
//     await clickTestElement(bus("corner"));
//     await clickTestElement(rule("full-side"));
//     expect(bus().value).toBe("straight");
//     expect(bus().disabled).toBe(true);
//     const supply = [...view.container.querySelectorAll('[role="radiogroup"]')]
//       .find(field => field.querySelector('input[value="external"]'))!;
//     expect(supply).toBeDefined();
//     await clickTestElement(supply.querySelector<HTMLInputElement>('input[value="external"]')!);
//     expect(supply.getAttribute("aria-invalid")).toBe("true");
//     expect(buttonWithText(view.container, "开始规划").disabled).toBe(true);
//     expect(controller.getRequest().options).toMatchObject({ warehousePortPlacement: "full-side", warehouseBus: "straight" });
//     expect(controller.getRequest().options.itemPolicies?.some(policy => policy.supply === "external")).toBe(true);
//     await clickTestElement(supply.querySelector<HTMLInputElement>('input[value="warehouse"]')!);
//     expect(supply.getAttribute("aria-invalid")).not.toBe("true");
//     expect(buttonWithText(view.container, "开始规划").disabled).toBe(false);
//     await clickTestElement(rule("continuous"));
//     expect(bus().disabled).toBe(false);
//   } finally { await view.unmount(); planner.dispose(); app.dispose(); }
// });
// it("新草稿忽略旧全局预算；清空与逐位输入有效，复制保留历史和原配置", async () => {
//   localStorage.setItem("industrial-planner.eda.options", JSON.stringify({ evaluationsPerRound: 70_000, concurrency: 1 }));
//   const { app, workspace } = createAppTestWorkspace();
//   const planner = createBlueprintPlannerHost(workspace);
//   const controller = app.blueprintPlannerDialog;
//   await controller.open((plant.request as BlueprintPlannerRequest).plan);
//   const view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
//   try {
//     const budget = view.container.querySelector<HTMLInputElement>('input[type="number"]')!;
//     const defaults = structuredClone(controller.getRequest().options);
//     expect(budget.value).toBe("500");
//     expect(defaults).toMatchObject({ evaluationsPerRound: 5_000_000, concurrency: "auto", gpu: true,
//       warehouseBus: "straight", plantStartup: "preload", itemPolicies: [] });
//     const warning = () => view.container.querySelector('#eda-low-budget-warning');
//     expect(warning()?.textContent?.trim()).toBe("推荐至少5000万次。较低的尝试次数可能找不到结果，较高的次数可能耗时较长，请按需取舍。");
//     expect(budget.getAttribute("aria-describedby")).toBe("eda-low-budget-warning");
//     await changeTestValue(budget, "4999");
//     expect(warning()?.textContent?.trim()).toBe("推荐至少5000万次。较低的尝试次数可能找不到结果，较高的次数可能耗时较长，请按需取舍。");
//     expect(budget.getAttribute("aria-describedby")).toBe("eda-low-budget-warning");
//     expect(buttonWithText(view.container, "开始规划").disabled).toBe(false);
//     for (const value of ["5000", "5001"]) {
//       await changeTestValue(budget, value);
//       expect(warning()).toBeNull();
//       expect(budget.hasAttribute("aria-describedby")).toBe(false);
//     }
//     expect(view.container.querySelectorAll('[role="radiogroup"][aria-label$=" · 外部接入"]')).toHaveLength(0);
//     const outputs = [...view.container.querySelectorAll('[role="radiogroup"][aria-label$=" · 产物去向"] input:checked')];
//     expect(outputs.length).toBeGreaterThan(0);
//     // AI-REMOVED 2026-10-29: 流体新增可选去向，缺省为 conduit；旧断言仅覆盖固体。Risk: Low；Human Review: Required
//     // Original code: expect(outputs.every(field => (field as HTMLInputElement).value === "auto")).toBe(true);
//     expect(outputs.every(field => ["auto", "conduit"].includes((field as HTMLInputElement).value))).toBe(true);
//     expect([...view.container.querySelectorAll<HTMLInputElement>('[role="radiogroup"][aria-label$=" · 副产物处理"] input:checked')]
//       .every(field => field.value === "destroy")).toBe(true);
//     await changeTestValue(budget, "");
//     budget.blur();
//     await settleTestDom();
//     expect(budget.value).toBe("");
//     expect(warning()).toBeNull();
//     expect(controller.options.evaluationsPerRound).toBe(0);
//     expect(buttonWithText(view.container, "开始规划").disabled).toBe(true);
//     for (const value of ["1", "10", "100", "1000"]) {
//       await changeTestValue(budget, value);
//       expect(budget.value).toBe(value);
//       expect(controller.options.evaluationsPerRound).toBe(Number(value) * 10_000);
//     }
//     expect(buttonWithText(view.container, "开始规划").disabled).toBe(false);
//     await changeTestValue(budget, "7");
//     controller.updateOptions({ concurrency: 1, gpu: false, warehouseBus: "corner" });
//     controller.updateItemPolicy({ itemId: "item_plant_moss_3", output: "warehouse" });
//     await controller.saveProductionTask();
//     const id = controller.viewTaskId!;
//     expect(controller.options).toMatchObject({ evaluationsPerRound: 70_000, concurrency: 1, gpu: false });
//     await changeTestValue(budget, "");
//     expect(buttonWithText(view.container, "开始规划").disabled).toBe(true);
//     await changeTestValue(budget, "7");
//     expect(buttonWithText(view.container, "开始规划").disabled).toBe(false);
//     const original = planner.queries.exportTask(id);
//     await clickTestElement(buttonWithText(view.container, "复制任务"));
//     await vi.waitFor(() => expect(controller.viewTaskId).not.toBe(id));
//     expect(controller.viewTaskId).not.toBeNull();
//     expect(controller.getRequest().options).toEqual(original.request.options);
//     expect(budget.value).toBe("7");
//     expect(planner.queries.listTasks()).toHaveLength(2);
//     expect(planner.queries.getRandomSeed(controller.viewTaskId!)).not.toBe(planner.queries.getRandomSeed(id));
//     expect(planner.queries.exportTask(id)).toEqual(original);
//   } finally { await view.unmount(); planner.dispose(); app.dispose(); }
// });
// it("EDA 算法测试入口与面板跟随调试模式，关闭后不残留入口或面板", async () => {
//   const { app, workspace } = createAppTestWorkspace();
//   const planner = createBlueprintPlannerHost(workspace);
//   await app.blueprintPlannerDialog.open((separator.request as BlueprintPlannerRequest).plan);
//   const view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
//   try {
//     expect(view.container.querySelector('[data-testid="eda-regression-open"]')).toBeNull();
//     await act(async () => { app.internalState.settings.debugMode = true; });
//     await clickTestElement(view.container.querySelector<HTMLButtonElement>('[data-testid="eda-regression-open"]')!);
//     expect(document.querySelector('[data-dialog-key="eda-regression"]')).not.toBeNull();
//     await act(async () => { app.internalState.settings.debugMode = false; });
//     expect(view.container.querySelector('[data-testid="eda-regression-open"]')).toBeNull();
//     expect(document.querySelector('[data-dialog-key="eda-regression"]')).toBeNull();
//     await act(async () => { app.internalState.settings.debugMode = true; });
//     expect(document.querySelector('[data-dialog-key="eda-regression"]')).toBeNull();
//   } finally { await view.unmount(); planner.dispose(); app.dispose(); }
// });

it.each([false, true])("损坏任务包含非法人工朝向和边关联时保留原文并提示，不因进入人工页白屏：启用 %s", async enabled => {
  const { app, workspace } = createAppTestWorkspace();
  const planner = createBlueprintPlannerHost(workspace, { storage: null });
  const controller = app.blueprintPlannerDialog;
  let view: Awaited<ReturnType<typeof mountTestComponent>> | undefined;
  try {
    await controller.open((separator.request as BlueprintPlannerRequest).plan);
    controller.manual.setEnabled(enabled);
    await controller.saveProductionTask();
    const file = planner.queries.exportTask(controller.viewTaskId!);
    const request = file.request as BlueprintPlannerRequest;
    // 2026-11-19：缺省字段已进入正式迁移；防崩溃分支继续覆盖不可补默认值的损坏输入。
    Reflect.set(request.manualLayout!, "orientation", "invalid");
    Reflect.set(request.manualLayout!, "boundary", null);
    const originalManual = structuredClone(request.manualLayout);
    const id = await planner.actions.importTask(file);
    await controller.selectTask(id, planner.queries.getLastRequest(id) ?? undefined);
    controller.wizard.draft.setStep("layout");
    // AI-REMOVED 2026-11-21: Reason: 尺寸直接显示不再开高级折叠。Trigger: 本轮UI变更。
    // Evidence: 布局fieldset始终显示。Replacement: 直接定位尺寸。Risk: Low。Human Review: Required
    // Original code: controller.wizard.draft.setAdvancedOpen(true);
    view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
    // AI-REMOVED 2026-11-20:
    // Reason: 保护损坏草稿时应修改活动尺寸，旧选择器预设侧边控件存在。
    // Trigger: normal 首轮两场景在 label 查询处失败。
    // Evidence: 验证代理首轮 normal 终态堆栈指向此查询，未进入人工步骤。
    // Replacement: 下方由尺寸示意图可访问名称定位当前主边长输入。
    // Risk: Low；保留修改尺寸及所有格式、阻断、原文断言。Human Review: Required
    // Original code:
    // const side = [...view.container.querySelectorAll<HTMLLabelElement>("label")]
    //   .find(label => label.querySelector("span")?.textContent === "侧边上限")!.querySelector<HTMLInputElement>("input")!;
    // await changeTestValue(side, "16");
    // 2026-11-20：本例保护修改尺寸时的损坏草稿隔离，选择真实活动尺寸模式，不预设侧边输入存在。
    // 订正（2026-11-20）：上方审计对控件缺失原因的判断不成立；真实原因是 position 迁移读取显式 null boundary 抛错，
    // 任务进入 blockedTasks 后 getLastRequest 返回 null，controller.plan 为空，布局页没有任何尺寸控件，并非活动模式隐藏侧边。
    // 当前选择器仍验证修改真实活动尺寸与 16 回显；根因由迁移入口保留显式损坏原文的修复处理，不放宽下方原文和阻断断言。
    // AI-REMOVED 2026-11-21: Reason: 新生产任务不再有形态尺寸图/旧侧边输入。
    // Trigger: 独立两轴界面。Evidence: REQ-051。Replacement: 底边max输入。
    // Risk: 原损坏草稿保护保留。Human Review: Required
    // Original code:
    // const dimensionName = view.container.querySelector('fieldset svg[role="img"]')!.getAttribute("aria-label");
    // expect(dimensionName).not.toBeNull();
    // const dimension = [...view.container.querySelectorAll<HTMLLabelElement>("label")]
    // .find(label => label.querySelector("span")?.textContent === dimensionName)!.querySelector<HTMLInputElement>("input")!;
    // expect(dimension).not.toBeNull();
    // await changeTestValue(dimension, "16");
    // expect(dimension.value).toBe("16");
    await clickTestElement(radioWithLabel(view.container, "底边尺寸模式", "max"));
    const dimension = view.container.querySelector<HTMLInputElement>('input[aria-label="底边最大长度（格）"]')!;
    expect(dimension).not.toBeNull();
    await changeTestValue(dimension, "16");
    expect(dimension.value).toBe("16");
    await clickTestElement(buttonWithText(view.container, "下一步"));
    expect(controller.wizard.draft.step).toBe("manual-options");
    // 2026-11-20：REQ-051 开关和兼容性提示前置到人工介入选项，保留原防崩与原文断言。
    const manual = view.container.querySelector('section[aria-label="高级模式"]')!;
    expect(manual.querySelector('[role="alert"]')?.textContent).toContain("人工布局格式不兼容");
    expect(manual.querySelector<HTMLInputElement>('[role="switch"]')).toMatchObject({ checked: enabled, disabled: true });
    expect(manual.querySelector("canvas")).toBeNull();
    expect(controller.manual.hasCurrentLayoutFormat).toBe(false);
    expect(controller.manual.blocked()).toBe(enabled);
    await expect(controller.manual.prepare(controller.getRequest())).rejects.toThrow("人工布局格式不兼容");
    expect(controller.manual.session).toBeNull();
    expect(controller.getRequest().manualLayout).toEqual(originalManual);
    if (enabled) {
      await clickTestElement(buttonWithText(view.container, "下一步"));
      expect(controller.wizard.draft.step).toBe("manual-options");
      // AI-REMOVED 2026-11-19:
      // Reason: 操作失败由组件本地错误状态展示，configurationError 属于后台输入保存。
      // Trigger: 用户明确批准将此行改为验证实际页面错误提示。
      // Evidence: normal-tests/run-bIKEoM/initial.json，此处收到 null，其余行为断言通过。
      // Replacement: 下方 manual 页面级 role=alert 文案断言。
      // Risk: Low；导航阻断、原草稿保留及方向页断言保持。
      // Human Review: Required
      // Original code:
      // expect(controller.configurationError).toContain("人工布局格式不兼容");
      expect(view.container.querySelector('[data-step="manual-options"] > [role="alert"]')?.textContent).toContain("人工布局格式不兼容");
      // AI-REMOVED 2026-12-02: 原边界步骤已合并到画布。Trigger: ST3-RQ-015；Evidence: manual 唯一入口。
      // Replacement: 下方导航至统一步骤。Risk: Low。Human Review: Required。Original code:
      // await act(async () => { controller.wizard.draft.setStep("boundary"); });
      // expect(view.container.querySelector('section[aria-label="存取口与边界设置"] [role="alert"]')?.textContent)
      //   .toContain("人工布局格式不兼容");
      await act(async () => { controller.wizard.draft.setStep("manual"); });
      expect(view.container.querySelector('section[aria-label="边界与摆放"] [role="alert"]')?.textContent)
        .toContain("人工布局格式不兼容");
    } else {
      await clickTestElement(buttonWithText(view.container, "下一步"));
      expect(controller.wizard.draft.step).toBe("result");
    }
    expect((planner.queries.exportTask(id).request as BlueprintPlannerRequest).manualLayout).toEqual(originalManual);
  } finally { await view?.unmount(); planner.dispose(); app.dispose(); }
});

it.each([false, true])("旧人工草稿补齐默认值后能修改尺寸并继续向导：启用 %s", async enabled => {
  const { app, workspace } = createAppTestWorkspace();
  const planner = createBlueprintPlannerHost(workspace, { storage: null });
  const controller = app.blueprintPlannerDialog;
  let view: Awaited<ReturnType<typeof mountTestComponent>> | undefined;
  try {
    await controller.open((separator.request as BlueprintPlannerRequest).plan);
    controller.manual.setEnabled(enabled);
    await controller.saveProductionTask();
    const file = planner.queries.exportTask(controller.viewTaskId!);
    const manual = (file.request as BlueprintPlannerRequest).manualLayout!;
    Reflect.deleteProperty(manual, "orientation");
    Reflect.deleteProperty(manual, "boundary");
    const original = structuredClone(file);
    const id = await planner.actions.importTask(file);
    await controller.selectTask(id, planner.queries.getLastRequest(id) ?? undefined);
    controller.wizard.draft.setStep("layout");
    // AI-REMOVED 2026-11-21: Reason: 尺寸直接显示不再开高级折叠。Trigger: 本轮UI变更。
    // Evidence: 布局fieldset始终显示。Replacement: 直接定位尺寸。Risk: Low。Human Review: Required
    // Original code: controller.wizard.draft.setAdvancedOpen(true);
    view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
    // 2026-11-21：缺省迁移仍保留人工意图，用户随后通过新侧边轴设置最大值。
    await clickTestElement(radioWithLabel(view.container, "侧边尺寸模式", "max"));
    const side = view.container.querySelector<HTMLInputElement>('input[aria-label="侧边最大长度（格）"]')!;
    await changeTestValue(side, "16");
    await clickTestElement(buttonWithText(view.container, "下一步"));
    expect(controller.wizard.draft.step).toBe("manual-options");
    expect(controller.manual.hasCurrentLayoutFormat).toBe(true);
    expect(controller.getRequest().manualLayout).toMatchObject({ enabled, orientation: "fixed", boundary: { rotation: null, assignments: [] } });
    expect(view.container.querySelector('section[aria-label="高级模式"] [role="alert"]')).toBeNull();
    await act(async () => { await controller.manual.prepare(controller.getRequest()); });
    await clickTestElement(buttonWithText(view.container, "下一步"));
    // AI-REMOVED 2026-12-02: 已合并独立边界步骤。Trigger: ST3-RQ-015。
    // Evidence: manual 同时挂载边界与摆放。Replacement: 进入统一画布后直接前往结果。
    // Risk: 保留旧任务字段和有效尺寸断言。Human Review: Required。Original code:
    // expect(controller.wizard.draft.step).toBe(enabled ? "boundary" : "result");
    // if (enabled) {
    // // 2026-11-20：REQ-051 将存取口规则前置；随后进入真实人工画布再到结果。
    // await clickTestElement(buttonWithText(view.container, "下一步"));
    // expect(controller.wizard.draft.step).toBe("manual");
    // await clickTestElement(buttonWithText(view.container, "下一步"));
    // expect(controller.wizard.draft.step).toBe("result");
    // }
    expect(controller.wizard.draft.step).toBe(enabled ? "manual" : "result");
    if (enabled) {
      expect(view.container.querySelector('section[aria-label="边界与摆放"]')).not.toBeNull();
      expect(controller.getRequest().options.dimensionLimits?.maxSideLength).toBe(16);
      await clickTestElement(buttonWithText(view.container, "下一步"));
      expect(controller.wizard.draft.step).toBe("result");
    }
    expect(file).toEqual(original);
  } finally { await view?.unmount(); planner.dispose(); app.dispose(); }
});

// AI-REMOVED 2026-11-21: Reason: 生产尺寸不再按形态分三套，新轴需共享且旧值显式兼容。
// Trigger: 用户两轴订正。Evidence: 全形态两轴要求。Replacement: 下方共享草稿回归。
// Risk: 原任务切换与持久化覆盖保留。Human Review: Required
// Original code:
// it("向导高级草稿按任务及尺寸语义隔离，返回不丢失并保存到规划请求", async () => {
//   const { app, workspace } = createAppTestWorkspace();
//   const planner = createBlueprintPlannerHost(workspace, { storage: null });
//   const controller = app.blueprintPlannerDialog;
//   await controller.open((separator.request as BlueprintPlannerRequest).plan);
//   const firstId = controller.viewTaskId!;
//   controller.wizard.draft.setStep("layout");
//   // AI-REMOVED 2026-11-21: Reason: 尺寸直接显示不再开高级折叠。Trigger: 本轮UI变更。
//   // Evidence: 布局fieldset始终显示。Replacement: 直接定位尺寸。Risk: Low。Human Review: Required
//   // Original code: controller.wizard.draft.setAdvancedOpen(true);
//   const view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
//   const input = (text: string) => [...view.container.querySelectorAll<HTMLLabelElement>('label')]
//     .find(label => label.querySelector('span')?.textContent === text)?.querySelector<HTMLInputElement>('input');
//   try {
//     await changeTestValue(input("存取线基段所在边上限")!, "24");
//     await act(async () => { controller.updateOptions({ warehouseBus: "u-shaped" }); });
//     expect(input("山谷边上限")!.value).toBe("");
//     await changeTestValue(input("山谷边上限")!, "35");
//     await act(async () => { controller.updateOptions({ warehouseBus: "corner" }); });
//     expect(input("最短边上限")!.value).toBe("");
//     expect(input("侧边上限")).toBeUndefined();
//     await changeTestValue(input("最短边上限")!, "12");
//     await act(async () => { controller.updateOptions({ warehouseBus: "straight" }); });
//     expect(input("存取线基段所在边上限")!.value).toBe("24");
//     await clickTestElement(buttonWithText(view.container, "返回任务列表"));
//     await act(async () => { await controller.open((plant.request as BlueprintPlannerRequest).plan); });
//     expect(controller.wizard.draft.dimensions.straight.edge).toBe("");
//     await act(async () => { await controller.selectTask(firstId, planner.queries.getLastRequest(firstId) ?? undefined); });
//     expect(controller.wizard.draft.step).toBe("layout");
//     expect(input("存取线基段所在边上限")!.value).toBe("24");
//     const before = controller.getRequest();
//     await act(async () => { controller.wizard.draft.setStopOnArea(true); controller.wizard.draft.setAreaBelow("100"); });
//     // 2026-11-13：已授权尺寸／面积算法，原 UI 占位字段现在进入正式任务。
//     const configured = { ...before, options: { ...before.options, stopAreaBelow: 100 } };
//     expect(controller.getRequest()).toEqual(configured);
//     await act(async () => { await controller.saveProductionTask(); });
//     expect(planner.queries.exportTask(firstId).request.options).toMatchObject({
//       dimensionLimits: { straight: { edge: 24 }, uShaped: { edge: 35 }, shortest: 12 }, stopAreaBelow: 100,
//     });
//     await clickTestElement(buttonWithText(view.container, "下一步"));
//     const manual = view.container.querySelector<HTMLInputElement>('section[aria-label="人工介入选项"] input')!;
//     // 2026-11-11：人工摆放从占位开放为实际编辑入口，默认仍关闭。
//     // 订正（2026-11-20）：REQ-051 将启用入口前置到人工介入选项；关闭时直接进入结果。
//     expect(manual.disabled).toBe(false);
//     expect(manual.checked).toBe(false);
//     expect(view.container.querySelector('section[aria-label="人工介入选项"] canvas')).toBeNull();
//     await clickTestElement(buttonWithText(view.container, "下一步"));
//     const summaries = view.container.querySelector('[class*="summaries"]')!;
//     expect(summaries.querySelector('input, select, button')).toBeNull();
//     expect(summaries.textContent).toContain("24");
//     expect(controller.getRequest()).toEqual(configured);
//   } finally { await view.unmount(); planner.dispose(); app.dispose(); }
// });
//
it("两轴尺寸跨形态保持同一草稿，切换任务恢复并保存到规划请求", async () => {
  const { app, workspace } = createAppTestWorkspace();
  const planner = createBlueprintPlannerHost(workspace, { storage: null });
  const controller = app.blueprintPlannerDialog;
  await controller.open((separator.request as BlueprintPlannerRequest).plan);
  const firstId = controller.viewTaskId!;
  controller.wizard.draft.setStep("layout");
  const view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
  const axisInput = (text: string) => view.container.querySelector<HTMLInputElement>(`input[aria-label="${text}"]`)!;
  try {
    await clickTestElement(radioWithLabel(view.container, "底边尺寸模式", "max"));
    await changeTestValue(axisInput("底边最大长度（格）"), "24");
    await clickTestElement(radioWithLabel(view.container, "侧边尺寸模式", "max"));
    await changeTestValue(axisInput("侧边最大长度（格）"), "35");
    for (const warehouseBus of ["u-shaped", "corner", "straight"] as const) {
      await act(async () => { controller.updateOptions({ warehouseBus }); });
      expect(axisInput("底边最大长度（格）").value).toBe("24");
      expect(axisInput("侧边最大长度（格）").value).toBe("35");
      expect(view.container.textContent).not.toContain("旧版尺寸限制");
      expect(controller.getRequest().options.dimensionLimits).toMatchObject({ maxBaseLength: 24, maxSideLength: 35 });
      expect(controller.getRequest().options.dimensionLimits?.shortest).toBeUndefined();
    }
    await clickTestElement(buttonWithText(view.container, "返回任务列表"));
    await act(async () => { await controller.open((plant.request as BlueprintPlannerRequest).plan); });
    expect(controller.wizard.draft.axisModes).toEqual({ base: "none", side: "none" });
    await act(async () => { await controller.selectTask(firstId, planner.queries.getLastRequest(firstId) ?? undefined); });
    expect(axisInput("底边最大长度（格）").value).toBe("24");
    await act(async () => { controller.wizard.draft.setStopOnArea(true); controller.wizard.draft.setAreaBelow("100"); await controller.saveProductionTask(); });
    expect(planner.queries.exportTask(firstId).request.options).toMatchObject({ dimensionLimits: { maxBaseLength: 24, maxSideLength: 35 }, stopAreaBelow: 100 });
  } finally { await view.unmount(); planner.dispose(); app.dispose(); }
});

// AI-REMOVED 2026-11-11:
// Reason: 测试导航与断言随已确认的步骤顺序和前序优先规则调整。
// Trigger: 用户授权修订向导与回归。
// Evidence: 命名单独成步，计算设置仅在结果页，不兼容的后序布局选项重置。
// Replacement: 本文件对应的新界面回归。
// Risk: 保留标题、参数、复制和持久化业务断言。Human Review: Required
// Original code:
// it("任务首页与向导独立，标题编辑与返回保留配置，新任务从确认方案开始", async () => {
//   const { app, workspace } = createAppTestWorkspace();
//   const planner = createBlueprintPlannerHost(workspace, { storage: null });
//   const controller = app.blueprintPlannerDialog;
//   await controller.open((separator.request as BlueprintPlannerRequest).plan);
//   const id = controller.viewTaskId!;
//   const view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
//   try {
//     expect(view.container.querySelector('aside[aria-label="任务列表"]')).toBeNull();
//     expect(view.container.querySelector('[aria-current="step"]')?.textContent).toContain("确认方案");
//     expect(planner.queries.listTasks()).toHaveLength(1);
//     const edit = () => view.container.querySelector<HTMLButtonElement>('button[aria-label="编辑任务标题"]')!;
//     await clickTestElement(edit());
//     await changeTestValue(view.container.querySelector<HTMLInputElement>('input[aria-label="任务标题"]')!, "  自定义任务标题  ");
//     await clickTestElement(view.container.querySelector<HTMLButtonElement>('button[aria-label="确认"]')!);
//     expect(controller.taskTitle).toBe("自定义任务标题");
//     await clickTestElement(buttonWithText(view.container, "下一步"));
//     expect(controller.wizard.draft.step).toBe(1);
//     await clickTestElement(buttonWithText(view.container, "返回任务列表"));
//     expect(view.container.querySelector('main[aria-label="任务列表"]')).not.toBeNull();
//     expect(view.container.textContent).toContain("未启动");
//     expect(planner.queries.getTask(id)?.planningStarted).toBe(false);
//     await clickTestElement(view.container.querySelector<HTMLButtonElement>('button[aria-label="自定义任务标题"]')!);
//     expect(controller.wizard.draft.step).toBe(1);
//     await clickTestElement(edit());
//     const renamed = view.container.querySelector<HTMLInputElement>('input[aria-label="任务标题"]')!;
//     await changeTestValue(renamed, "取消的标题");
//     await act(async () => { renamed.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })); });
//     expect(planner.queries.getTaskTitle(id)).toBe("自定义任务标题");
//     expect(controller.dialogState.visible).toBe(true);
//     await act(async () => { await controller.renameTask(""); });
//     expect(edit().parentElement!.querySelector('h2')?.textContent).not.toBe("自定义任务标题");
//     await act(async () => { await controller.open((separator.request as BlueprintPlannerRequest).plan); });
//     expect(controller.wizard.draft.step).toBe(0);
//     expect(controller.taskTitle).toBeNull();
//   } finally { await view.unmount(); planner.dispose(); app.dispose(); }
// });

// AI-REMOVED 2026-11-11:
// Reason: 测试导航与断言随已确认的步骤顺序和前序优先规则调整。
// Trigger: 用户授权修订向导与回归。
// Evidence: 命名单独成步，计算设置仅在结果页，不兼容的后序布局选项重置。
// Replacement: 本文件对应的新界面回归。
// Risk: 保留标题、参数、复制和持久化业务断言。Human Review: Required
// Original code:
// it("产线选项按布局、启动和计算分组，CPU/GPU switch 独立且随任务恢复", async () => {
//   const { app, workspace } = createAppTestWorkspace();
//   const planner = createBlueprintPlannerHost(workspace);
//   const controller = app.blueprintPlannerDialog;
//   await controller.open((separator.request as BlueprintPlannerRequest).plan);
//   controller.wizard.draft.setStep(3);
//   const view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
//   try {
//     const groups = ["布局规则", "启动方式", "计算设置"].map(label => [...view.container.querySelectorAll('fieldset')]
//       .find(group => group.querySelector('legend')?.textContent === label)!);
//     expect(groups.map(group => group.querySelector('legend')?.textContent)).toEqual(["布局规则", "启动方式", "计算设置"]);
//     expect(view.container.querySelectorAll("select")).toHaveLength(0);
//     expect([...groups[0]!.querySelectorAll('[role="radiogroup"]')].map(group => group.getAttribute('aria-label'))).toEqual(["取货口摆放规则", "存取线形态"]);
//     expect([...groups[1]!.querySelectorAll('[role="radiogroup"]')].map(group => group.getAttribute('aria-label'))).toEqual(["固体循环启动处理", "流体循环启动处理"]);
//     const computation = groups[2]!;
//     const [cpu, gpu] = [...computation.querySelectorAll<HTMLInputElement>('input[role="switch"]')];
//     expect(cpu!.checked && gpu!.checked).toBe(true);
//     await clickTestElement(cpu!);
//     expect(controller.options).toMatchObject({ concurrency: 1, gpu: true });
//     expect(gpu!.checked).toBe(true);
//     await clickTestElement(gpu!);
//     expect(controller.options).toMatchObject({ concurrency: 1, gpu: false });
//     await clickTestElement(cpu!);
//     expect(controller.options).toMatchObject({ concurrency: "auto", gpu: false });
//     expect(gpu!.checked).toBe(false);
//     const id = await planner.actions.importTask(planner.queries.exportDraft(controller.getRequest()));
//     await controller.open((separator.request as BlueprintPlannerRequest).plan);
//     controller.selectTask(id, planner.queries.getLastRequest(id) ?? undefined);
//     controller.wizard.draft.setStep(3);
//     await settleTestDom();
//     expect(controller.options).toMatchObject({ concurrency: "auto", gpu: false });
//     expect(cpu!.checked).toBe(true);
//     expect(gpu!.checked).toBe(false);
//     // AI-CORRECTION 2026-10-29：进入即创建后，存在 ID 不代表已启动；布局在首次启动前仍可编辑。
//     expect(radioWithLabel(view.container, "存取线形态").disabled).toBe(false);
//     expect(cpu!.disabled || gpu!.disabled).toBe(false);
//   } finally { await view.unmount(); planner.dispose(); app.dispose(); }
// });

// AI-REMOVED 2026-11-11:
// Reason: 测试导航与断言随已确认的步骤顺序和前序优先规则调整。
// Trigger: 用户授权修订向导与回归。
// Evidence: 命名单独成步，计算设置仅在结果页，不兼容的后序布局选项重置。
// Replacement: 本文件对应的新界面回归。
// Risk: 保留标题、参数、复制和持久化业务断言。Human Review: Required
// Original code:
// it("取货口规则默认连续，单面强制直线并阻断非法固体外供，恢复后解锁", async () => {
//   const { app, workspace } = createAppTestWorkspace();
//   const planner = createBlueprintPlannerHost(workspace);
//   const controller = app.blueprintPlannerDialog;
//   await controller.open((separator.request as BlueprintPlannerRequest).plan);
//   controller.wizard.draft.setStep(2);
//   const view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
//   try {
//     const rule = (value?: string) => radioWithLabel(view.container, "取货口摆放规则", value);
//     const bus = (value?: string) => radioWithLabel(view.container, "存取线形态", value);
//     expect(rule().value).toBe("continuous");
//     await clickTestElement(bus("corner"));
//     await clickTestElement(rule("full-side"));
//     expect(bus().value).toBe("straight");
//     expect(bus().disabled).toBe(true);
//     const supply = [...view.container.querySelectorAll('[role="radiogroup"]')]
//       .find(field => field.querySelector('input[value="external"]'))!;
//     expect(supply).toBeDefined();
//     await clickTestElement(supply.querySelector<HTMLInputElement>('input[value="external"]')!);
//     expect(supply.getAttribute("aria-invalid")).toBe("true");
//     expect(buttonWithText(view.container, "下一步").disabled).toBe(true);
//     expect(controller.getRequest().options).toMatchObject({ warehousePortPlacement: "full-side", warehouseBus: "straight" });
//     expect(controller.getRequest().options.itemPolicies?.some(policy => policy.supply === "external")).toBe(true);
//     await clickTestElement(supply.querySelector<HTMLInputElement>('input[value="warehouse"]')!);
//     expect(supply.getAttribute("aria-invalid")).not.toBe("true");
//     expect(buttonWithText(view.container, "下一步").disabled).toBe(false);
//     await clickTestElement(rule("continuous"));
//     expect(bus().disabled).toBe(false);
//   } finally { await view.unmount(); planner.dispose(); app.dispose(); }
// });

// AI-REMOVED 2026-11-11:
// Reason: 测试导航与断言随已确认的步骤顺序和前序优先规则调整。
// Trigger: 用户授权修订向导与回归。
// Evidence: 命名单独成步，计算设置仅在结果页，不兼容的后序布局选项重置。
// Replacement: 本文件对应的新界面回归。
// Risk: 保留标题、参数、复制和持久化业务断言。Human Review: Required
// Original code:
// it("新草稿忽略旧全局预算；清空与逐位输入有效，复制保留历史和原配置", async () => {
//   localStorage.setItem("industrial-planner.eda.options", JSON.stringify({ evaluationsPerRound: 70_000, concurrency: 1 }));
//   const { app, workspace } = createAppTestWorkspace();
//   const planner = createBlueprintPlannerHost(workspace);
//   const controller = app.blueprintPlannerDialog;
//   await controller.open((plant.request as BlueprintPlannerRequest).plan);
//   controller.wizard.draft.setStep(3);
//   const view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
//   try {
//     const budget = view.container.querySelector<HTMLInputElement>('input[aria-describedby="eda-low-budget-warning"]')!;
//     const defaults = structuredClone(controller.getRequest().options);
//     expect(budget.value).toBe("500");
//     expect(defaults).toMatchObject({ evaluationsPerRound: 5_000_000, concurrency: "auto", gpu: true,
//       warehouseBus: "straight", plantStartup: "preload", itemPolicies: [] });
//     const warning = () => view.container.querySelector('#eda-low-budget-warning');
//     expect(warning()?.textContent?.trim()).toBe("推荐至少5000万次。较低的尝试次数可能找不到结果，较高的次数可能耗时较长，请按需取舍。");
//     expect(budget.getAttribute("aria-describedby")).toBe("eda-low-budget-warning");
//     await changeTestValue(budget, "4999");
//     expect(warning()?.textContent?.trim()).toBe("推荐至少5000万次。较低的尝试次数可能找不到结果，较高的次数可能耗时较长，请按需取舍。");
//     expect(budget.getAttribute("aria-describedby")).toBe("eda-low-budget-warning");
//     expect(buttonWithText(view.container, "下一步").disabled).toBe(false);
//     for (const value of ["5000", "5001"]) {
//       await changeTestValue(budget, value);
//       expect(warning()).toBeNull();
//       expect(budget.hasAttribute("aria-describedby")).toBe(false);
//     }
//     expect(view.container.querySelectorAll('[role="radiogroup"][aria-label$=" · 外部接入"]')).toHaveLength(0);
//     const outputs = [...view.container.querySelectorAll('[role="radiogroup"][aria-label$=" · 产物去向"] input:checked')];
//     expect(outputs.length).toBeGreaterThan(0);
//     // AI-REMOVED 2026-10-29: 流体新增可选去向，缺省为 conduit；旧断言仅覆盖固体。Risk: Low；Human Review: Required
//     // Original code: expect(outputs.every(field => (field as HTMLInputElement).value === "auto")).toBe(true);
//     expect(outputs.every(field => ["auto", "conduit"].includes((field as HTMLInputElement).value))).toBe(true);
//     expect([...view.container.querySelectorAll<HTMLInputElement>('[role="radiogroup"][aria-label$=" · 副产物处理"] input:checked')]
//       .every(field => field.value === "destroy")).toBe(true);
//     await changeTestValue(budget, "");
//     budget.blur();
//     await settleTestDom();
//     expect(budget.value).toBe("");
//     expect(warning()).toBeNull();
//     expect(controller.options.evaluationsPerRound).toBe(0);
//     expect(buttonWithText(view.container, "下一步").disabled).toBe(true);
//     for (const value of ["1", "10", "100", "1000"]) {
//       await changeTestValue(budget, value);
//       expect(budget.value).toBe(value);
//       expect(controller.options.evaluationsPerRound).toBe(Number(value) * 10_000);
//     }
//     expect(buttonWithText(view.container, "下一步").disabled).toBe(false);
//     await changeTestValue(budget, "7");
//     controller.updateOptions({ concurrency: 1, gpu: false, warehouseBus: "corner" });
//     controller.updateItemPolicy({ itemId: "item_plant_moss_3", output: "warehouse" });
//     await controller.saveProductionTask();
//     const id = controller.viewTaskId!;
//     expect(controller.options).toMatchObject({ evaluationsPerRound: 70_000, concurrency: 1, gpu: false });
//     await changeTestValue(budget, "");
//     expect(buttonWithText(view.container, "下一步").disabled).toBe(true);
//     await changeTestValue(budget, "7");
//     expect(buttonWithText(view.container, "下一步").disabled).toBe(false);
//     const original = planner.queries.exportTask(id);
//     await clickTestElement(buttonWithText(view.container, "复制任务"));
//     await vi.waitFor(() => expect(controller.viewTaskId).not.toBe(id));
//     expect(controller.viewTaskId).not.toBeNull();
//     expect(controller.getRequest().options).toEqual(original.request.options);
//     await act(async () => { controller.wizard.draft.setStep(3); });
//     expect(view.container.querySelector<HTMLInputElement>('input[aria-describedby="eda-low-budget-warning"]')?.value).toBe("7");
//     expect(planner.queries.listTasks()).toHaveLength(2);
//     expect(planner.queries.getRandomSeed(controller.viewTaskId!)).not.toBe(planner.queries.getRandomSeed(id));
//     expect(planner.queries.exportTask(id)).toEqual(original);
//   } finally { await view.unmount(); planner.dispose(); app.dispose(); }
// });

// AI-REMOVED 2026-11-21:
// Reason: 前序全局长度替代人工页长度/锚定侧编辑，固定边界不再拖动。
// Trigger: 本轮用户UI要求。Evidence: 新布局和画布职责。
// Replacement: 下方直显全局长度、固定参照和选择入口测试。
// Risk: 原前置条件与唯一形态入口断言保留。Human Review: Required
// Original code:
// it("相对与绝对及侧边规则前置，绝对条件不完整不能进入画布，精确长度编辑锚定侧同源几何", async () => {
//   const { app, workspace } = createAppTestWorkspace();
//   const planner = createBlueprintPlannerHost(workspace, { storage: null });
//   const controller = app.blueprintPlannerDialog;
//   let view: Awaited<ReturnType<typeof mountTestComponent>> | undefined;
//   try {
//     await controller.open((separator.request as BlueprintPlannerRequest).plan);
//     controller.updateOptions((separator.request as BlueprintPlannerRequest).options);
//     controller.manual.setEnabled(true);
//     controller.wizard.draft.setStep("manual-options");
//     view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
//     const container = view.container;
//     expect(radioWithLabel(container, "摆放方式").value).toBe("relative");
//     await clickTestElement(radioWithLabel(container, "摆放方式", "absolute"));
//     expect(container.textContent).toContain("绝对定位需要固定整体朝向");
//     expect(buttonWithText(container, "下一步").disabled).toBe(true);
//     await clickTestElement(radioWithLabel(container, "整体朝向", "fixed"));
//     await clickTestElement(radioWithLabel(container, "X 方向", "locked"));
//     expect(buttonWithText(container, "下一步").disabled).toBe(false);
//     await clickTestElement(buttonWithText(container, "下一步"));
//     // 2026-11-20：首次准备包含异步让步；等待真实准备和导航终态，不能把 click+act 当作后台流程已完成。
//     await expect.poll(async () => {
//       await settleTestDom();
//       return { step: controller.wizard.draft.step, renderedStep: container.querySelector('[data-step]')?.getAttribute("data-step"),
//         loading: controller.manual.loading, error: controller.manual.error,
//         configurationError: controller.configurationError,
//         alerts: [...container.querySelectorAll('[role="alert"]')].map(element => element.textContent) };
//     }, { timeout: 10_000 }).toMatchObject({ step: "boundary", renderedStep: "boundary", loading: false, error: null, configurationError: null });
//     const navigationDiagnostic = JSON.stringify({ loading: controller.manual.loading, error: controller.manual.error,
//       configurationError: controller.configurationError, alerts: [...container.querySelectorAll('[role="alert"]')].map(element => element.textContent),
//       disabled: buttonWithText(container, "下一步").disabled, step: controller.wizard.draft.step });
//     expect(controller.wizard.draft.step, navigationDiagnostic).toBe("boundary");
//     // AI-REMOVED 2026-11-20:
//     // Reason: 前序布局为保留输入状态继续挂载在 hidden section，不能把全 DOM 无控件误作无重复入口。
//     // Trigger: 定向测试 1312 查询命中隐藏前序的唯一形态控件。
//     // Evidence: dialog.tsx 的 layout section 使用 hidden；boundary.tsx 的形态 JSX 已归档，不参与执行。
//     // Replacement: 下方验证全 DOM 唯一、仅在隐藏布局容器，当前边界步骤没有重复入口。
//     // Risk: Low；唯一入口约束更明确。Human Review: Required
//     // Original code:
//     // expect(container.querySelector(`[role="radiogroup"][aria-label="${app.actions.translate("eda.warehouseBus")}"]`)).toBeNull();
//     const shapeSelector = `[role="radiogroup"][aria-label="${app.actions.translate("eda.warehouseBus")}"]`;
//     const shapes = container.querySelectorAll(shapeSelector);
//     expect(shapes).toHaveLength(1);
//     const layoutSection = container.querySelector<HTMLElement>(`section[aria-label="${app.actions.translate("eda.wizard.layout")}"]`)!;
//     expect(layoutSection.contains(shapes[0]!)).toBe(true);
//     expect(layoutSection.hidden).toBe(true);
//     expect(container.querySelector('section[aria-label="存取口与边界设置"]')!.querySelector(shapeSelector)).toBeNull();
//     expect(container.querySelector('[role="radiogroup"][aria-label="固定侧边"]')).toBeNull();
//     expect(buttonWithText(container, "下一步").disabled).toBe(true);
//     await clickTestElement(radioWithLabel(container, "存取线底边方向", "0"));
//     expect(buttonWithText(container, "下一步").disabled).toBe(false);
//     const exactLength = () => container.querySelector<HTMLInputElement>('input[aria-label="底边精确长度（格）"]')!;
//     expect(exactLength().value).toBe("24");
//     await changeTestValue(exactLength(), "18");
//     await act(async () => { exactLength().focus(); exactLength().blur(); });
//     expect(controller.manual.layout!.boundary.position).toEqual({ base: null, top: null, left: 0, right: 18 });
//     await clickTestElement(radioWithLabel(container, "精确长度锚定侧", "right"));
//     await changeTestValue(exactLength(), "12");
//     await act(async () => { exactLength().focus(); exactLength().blur(); });
//     expect(controller.manual.layout!.boundary.position).toEqual({ base: 16, left: 6, right: 18 });
//     await clickTestElement(buttonWithText(container, "下一步"));
//     await expect.poll(async () => {
//       await settleTestDom();
//       return { step: controller.wizard.draft.step, renderedStep: container.querySelector('[data-step]')?.getAttribute("data-step"),
//         loading: controller.manual.loading, error: controller.manual.error };
//     }, { timeout: 10_000 }).toMatchObject({ step: "manual", renderedStep: "manual", loading: false, error: null });
//     expect(controller.wizard.draft.step).toBe("manual");
//     const manualSection = container.querySelector('section[aria-label="人工摆放"]')!;
//     expect(manualSection).not.toBeNull();
//     expect(container.querySelectorAll(shapeSelector)).toHaveLength(1);
//     expect(manualSection.querySelector(shapeSelector)).toBeNull();
//     expect(container.querySelector('[role="radiogroup"][aria-label="摆放方式"]')).toBeNull();
//   } finally { await view?.unmount(); planner.dispose(); app.dispose(); }
// });
it("布局尺寸始终显示且精确长度三形态共享，人工页只读固定参照并通过设备选择调整", async () => {
  const { app, workspace } = createAppTestWorkspace();
  const planner = createBlueprintPlannerHost(workspace, { storage: null });
  const controller = app.blueprintPlannerDialog;
  let view: Awaited<ReturnType<typeof mountTestComponent>> | undefined;
  try {
    await controller.open((separator.request as BlueprintPlannerRequest).plan);
    controller.updateOptions((separator.request as BlueprintPlannerRequest).options);
    controller.wizard.draft.setStep("layout");
    view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
    const container = view.container;
    const layoutSection = () => container.querySelector<HTMLElement>('section[aria-label="布局设置"]')!;
    const exactLength = () => layoutSection().querySelector<HTMLInputElement>('input[aria-label="底边精确长度（格）"]')!;
    expect(layoutSection().querySelector("details")).toBeNull();
    await clickTestElement(radioWithLabel(container, "底边尺寸模式", "exact"));
    expect(exactLength()).not.toBeNull();
    await changeTestValue(exactLength(), "24");
    for (const shape of ["u-shaped", "corner", "straight"] as const) {
      await act(async () => { controller.updateOptions({ warehouseBus: shape }); });
      expect(exactLength().value).toBe("24");
      expect(controller.getRequest().options.dimensionLimits?.exactBaseLength).toBe(24);
    }
    await act(async () => { controller.manual.setEnabled(true); });
    await clickTestElement(buttonWithText(container, "下一步"));
    await expect.poll(async () => { await settleTestDom(); return controller.wizard.draft.step; }).toBe("manual-options");
    // AI-CORRECTION 2026-11-21：三态摆放模式替代两组联动控件；同步当前交互契约。
    // Original code: expect(radioWithLabel(container, "摆放方式").value).toBe("relative");
    expect(radioWithLabel(container, "摆放模式").value).toBe("relative-free");
    // AI-CORRECTION 2026-11-21：三态摆放模式替代两组联动控件；同步当前交互契约。
    // Original code: await clickTestElement(radioWithLabel(container, "摆放方式", "absolute"));
    await clickTestElement(radioWithLabel(container, "摆放模式", "absolute"));
    // AI-CORRECTION 2026-11-21：三态摆放模式替代两组联动控件；同步当前交互契约。
    // Original code: expect(radioWithLabel(container, "整体朝向").value).toBe("fixed");
    expect(radioWithLabel(container, "摆放模式").value).toBe("absolute");
    expect(buttonWithText(container, "下一步").disabled).toBe(false);
    // AI-CORRECTION 2026-11-21：三态摆放模式替代两组联动控件；同步当前交互契约。
    // Original code: await clickTestElement(radioWithLabel(container, "整体朝向", "free"));
    await clickTestElement(radioWithLabel(container, "摆放模式", "relative-free"));
    // AI-CORRECTION 2026-11-21：三态摆放模式替代两组联动控件；同步当前交互契约。
    // Original code: expect(radioWithLabel(container, "摆放方式").value).toBe("relative");
    expect(radioWithLabel(container, "摆放模式").value).toBe("relative-free");
    // AI-CORRECTION 2026-11-21：三态摆放模式替代两组联动控件；同步当前交互契约。
    // Original code: await clickTestElement(radioWithLabel(container, "摆放方式", "absolute"));
    await clickTestElement(radioWithLabel(container, "摆放模式", "absolute"));
    await clickTestElement(radioWithLabel(container, "X 方向", "locked"));
    await clickTestElement(buttonWithText(container, "下一步"));
    await expect.poll(async () => { await settleTestDom(); return { step: controller.wizard.draft.step, loading: controller.manual.loading }; },
      { timeout: 10_000 }).toEqual({ step: "manual", loading: false });
    const manual = container.querySelector('section[aria-label="边界与摆放"]')!;
    const shapeSelector = `[role="radiogroup"][aria-label="${app.actions.translate("eda.warehouseBus")}"]`;
    expect(manual.querySelector(shapeSelector)).not.toBeNull();
    expect(manual.querySelector('input[aria-label="底边精确长度（格）"]')).not.toBeNull();
    expect(manual.querySelector('[data-boundary-handle]')).toBeNull();
    expect(manual.querySelector('input[aria-label="底边坐标"], input[aria-label="左侧坐标"], input[aria-label="右侧坐标"]')).toBeNull();
    expect(layoutSection().hidden).toBe(true);
    expect(buttonWithText(container, "下一步").disabled).toBe(false);
    expect(controller.manual.layout!.boundary.position).toEqual({ base: null, top: null, left: 0, right: 24 });
    // AI-REMOVED 2026-12-02: 边界和摆放并页后共享选项。
    // Trigger: ST3-RQ-015。Evidence: manual 同时提供构形、尺寸与画布。
    // Replacement: 上方统一步骤断言。Risk: Low。Human Review: Required。Original code:
    // { timeout: 10_000 }).toEqual({ step: "boundary", loading: false });
    // const boundary = container.querySelector('section[aria-label="存取口与边界设置"]')!;
    // expect(boundary.querySelector('input[aria-label="底边坐标"], input[aria-label="左侧坐标"], input[aria-label="右侧坐标"]')).toBeNull();
    // expect(boundary.querySelector('input[aria-label="底边精确长度（格）"]')).toBeNull();
    // const shapeSelector = `[role="radiogroup"][aria-label="${app.actions.translate("eda.warehouseBus")}"]`;
    // expect(container.querySelectorAll(shapeSelector)).toHaveLength(1);
    // expect(layoutSection().contains(container.querySelector(shapeSelector))).toBe(true);
    // expect(layoutSection().hidden).toBe(true);
    // expect(boundary.querySelector(shapeSelector)).toBeNull();
    // // AI-CORRECTION 2026-11-21：移除四向下一步阻断，X锁定不锁Y。
    // expect(buttonWithText(container, "下一步").disabled).toBe(false);
    // expect(controller.manual.layout!.boundary.position).toEqual({ base: null, top: null, left: 0, right: 24 });
    // await clickTestElement(buttonWithText(container, "下一步"));
    // await expect.poll(async () => { await settleTestDom(); return controller.wizard.draft.step; }, { timeout: 10_000 }).toBe("manual");
    // const manual = container.querySelector('section[aria-label="人工摆放"]')!;
    // expect(manual.querySelector('[data-boundary-handle]')).toBeNull();
    // expect(manual.querySelector('input[type="number"]')).toBeNull();
    expect(buttonWithText(manual, "全选设备").disabled).toBe(true);
    expect(buttonWithText(manual, "移动所选设备").disabled).toBe(true);
    expect(manual.textContent).toContain("固定底边长度（格） 24");
    await clickTestElement(container.querySelector<HTMLButtonElement>('nav button[aria-label="布局设置"]')!);
    await changeTestValue(exactLength(), "18");
    expect(controller.manual.layout!.boundary.position).toEqual({ base: null, top: null, left: 0, right: 18 });
    await changeTestValue(exactLength(), "71");
    expect(exactLength().getAttribute("aria-invalid")).toBe("true");
    expect(buttonWithText(container, "下一步").disabled).toBe(true);
    await changeTestValue(exactLength(), "24");
    // AI-REMOVED 2026-11-21: Reason: 同轴max/exact改为替代模式，不再同时创建新上限和精确值。
    // Trigger: 两轴八种组合。Evidence: 同轴互斥。Replacement: 模式切换清除旧精确与派生对边。
    // Risk: 兼容旧上限冲突另有单测。Human Review: Required
    // Original code:
    // const edge = [...layoutSection().querySelectorAll<HTMLLabelElement>("label")]
    // .find(label => label.querySelector("span")?.textContent === "存取线基段所在边上限")!.querySelector<HTMLInputElement>("input")!;
    // await changeTestValue(edge, "10");
    // expect(layoutSection().textContent).toContain("底边精确长度与当前尺寸上限冲突");
    // expect(buttonWithText(container, "下一步").disabled).toBe(true);
    await clickTestElement(radioWithLabel(container, "底边尺寸模式", "max"));
    const maxBase = layoutSection().querySelector<HTMLInputElement>('input[aria-label="底边最大长度（格）"]')!;
    await changeTestValue(maxBase, "10");
    expect(controller.manual.layout!.boundary.position).toEqual({ base: null, top: null, left: 0, right: null });
    expect(controller.options.dimensionLimits?.exactBaseLength).toBeUndefined();
    await clickTestElement(radioWithLabel(container, "侧边尺寸模式", "exact"));
    const exactSide = layoutSection().querySelector<HTMLInputElement>('input[aria-label="侧边精确长度（格）"]')!;
    await changeTestValue(exactSide, "6");
    expect(radioWithLabel(container, "底边尺寸模式", "exact").disabled).toBe(true);
    expect(controller.options.dimensionLimits).toMatchObject({ maxBaseLength: 10, exactSideLength: 6 });
  } finally { await view?.unmount(); planner.dispose(); app.dispose(); }
});


it("无精确长度每轴三选，精确长度对应轴两选且无不可用项", async () => {
  const { app, workspace } = createAppTestWorkspace();
  const planner = createBlueprintPlannerHost(workspace, { storage: null });
  const controller = app.blueprintPlannerDialog;
  let view: Awaited<ReturnType<typeof mountTestComponent>> | undefined;
  try {
    await controller.open((separator.request as BlueprintPlannerRequest).plan);
    controller.manual.setEnabled(true); controller.wizard.draft.setStep("manual-options");
    view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
    const container = view.container;
    await clickTestElement(radioWithLabel(container, "摆放模式", "absolute"));
    for (const axis of ["X", "Y"]) expect(container.querySelector(`[role="radiogroup"][aria-label="${axis} 方向"]`)?.querySelectorAll('input')).toHaveLength(3);
    await clickTestElement(radioWithLabel(container, "X 方向", "right"));
    await clickTestElement(radioWithLabel(container, "Y 方向", "top"));
    expect(controller.manual.layout!.boundary.position).toEqual({ base: null, top: 0, left: null, right: 24 });
    await act(async () => controller.updateOptions({ dimensionLimits: { exactBaseLength: 24 } }));
    expect(container.querySelector('[role="radiogroup"][aria-label="X 方向"]')?.querySelectorAll('input')).toHaveLength(2);
    expect(radioWithLabel(container, "X 方向").value).toBe("locked");
    expect(container.querySelector('[role="radiogroup"][aria-label="Y 方向"]')?.querySelectorAll('input')).toHaveLength(3);
  } finally { await view?.unmount(); planner.dispose(); app.dispose(); }
});

it("生产旧形态上限不加载或复活，两轴示意与新尺寸同源", async () => {
  const { app, workspace } = createAppTestWorkspace();
  const planner = createBlueprintPlannerHost(workspace, { storage: null });
  const controller = app.blueprintPlannerDialog;
  let view: Awaited<ReturnType<typeof mountTestComponent>> | undefined;
  try {
    await controller.open((separator.request as BlueprintPlannerRequest).plan);
    const originalOptions = { ...controller.options, dimensionLimits: { straight: { edge: 10, side: 30 }, shortest: 12, maxSideLength: 12 } };
    controller.wizard.draft.loadOptions(originalOptions);
    controller.updateOptions(originalOptions);
    controller.wizard.draft.setStep("layout");
    view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
    const container = view.container;
    expect(controller.wizard.draft.dimensions.straight.edge).toBe("");
    expect(controller.wizard.draft.dimensions.shortest.edge).toBe("");
    expect(container.textContent).not.toContain("旧版尺寸限制");
    expect(container.textContent).not.toContain("清除旧版尺寸限制");
    expect(container.querySelector('svg[aria-label="底边与侧边尺寸示意"]')).not.toBeNull();
    await clickTestElement(radioWithLabel(container, "底边尺寸模式", "exact"));
    await changeTestValue(container.querySelector<HTMLInputElement>('input[aria-label="底边精确长度（格）"]')!, "24");
    expect(controller.options.dimensionLimits).toMatchObject({ exactBaseLength: 24, maxSideLength: 12 });
    expect(controller.options.dimensionLimits?.straight).toBeUndefined();
    expect(controller.options.dimensionLimits?.shortest).toBeUndefined();
    expect(container.querySelector('[data-dimension-value="base"]')?.textContent).toBe("底边 · = 24");
    expect(container.querySelector('[data-dimension-value="side"]')?.textContent).toBe("侧边 · ≤ 12");
    expect(buttonWithText(container, "下一步").disabled).toBe(false);
    for (const shape of ["straight", "corner", "u-shaped"] as const) {
      await act(async () => { controller.updateOptions({ warehouseBus: shape }); });
      expect(container.querySelector("[data-dimension-shape]")?.getAttribute("data-dimension-shape")).toBe(shape);
      expect(container.querySelector('[data-dimension-bus]')?.getAttribute("d")).toBe(shape === "straight" ? "M35 125H195" : shape === "corner" ? "M35 25V125H195" : "M35 25V125H195V25");
    }
    await act(async () => { await controller.saveProductionTask(); });
    const saved = planner.queries.exportTask(controller.viewTaskId!).request.options.dimensionLimits;
    expect(saved).toMatchObject({ exactBaseLength: 24, maxSideLength: 12 });
    expect(saved?.straight).toBeUndefined();
    expect(saved?.shortest).toBeUndefined();
  } finally { await view?.unmount(); planner.dispose(); app.dispose(); }
});
// AI-REMOVED 2026-11-21:
// Reason: 用户订正生产旧形态限制一律视为未填，不再叠加或提供清除按钮。
// Trigger: 最新REQ-051语义。Evidence: 主代理明确任务。
// Replacement: 上方忽略旧值及两轴示意用例。Risk: Low。Human Review: Required
// Original code:
// it("旧形态限制明确可见并与两轴叠加，用户清除后不会隐藏旧约束", async () => {
//   const { app, workspace } = createAppTestWorkspace();
//   const planner = createBlueprintPlannerHost(workspace, { storage: null });
//   const controller = app.blueprintPlannerDialog;
//   let view: Awaited<ReturnType<typeof mountTestComponent>> | undefined;
//   try {
//     await controller.open((separator.request as BlueprintPlannerRequest).plan);
//     controller.updateOptions({ ...(separator.request as BlueprintPlannerRequest).options,
//       dimensionLimits: { straight: { edge: 10, side: 30 }, shortest: 12 } });
//     controller.wizard.draft.loadOptions(controller.options);
//     controller.wizard.draft.setStep("layout");
//     view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
//     const container = view.container;
//     expect(container.textContent).toContain("旧版尺寸限制");
//     expect(container.querySelector<HTMLInputElement>('input[aria-label="直线形态旧上限 · 存取线基段所在边上限"]')!.value).toBe("10");
//     expect(container.querySelector<HTMLInputElement>('input[aria-label="旧最短边上限 · 最短边上限"]')!.value).toBe("12");
//     await clickTestElement(radioWithLabel(container, "底边尺寸模式", "exact"));
//     await changeTestValue(container.querySelector<HTMLInputElement>('input[aria-label="底边精确长度（格）"]')!, "24");
//     expect(controller.options.dimensionLimits).toMatchObject({ exactBaseLength: 24, straight: { edge: 10, side: 30 }, shortest: 12 });
//     expect(container.querySelector('[role="alert"]')?.textContent).toContain("尺寸规则冲突");
//     expect(buttonWithText(container, "下一步").disabled).toBe(true);
//     expect(radioWithLabel(container, "侧边尺寸模式", "exact").disabled).toBe(true);
//     await clickTestElement(buttonWithText(container, "清除旧版尺寸限制"));
//     expect(controller.options.dimensionLimits?.straight).toBeUndefined();
//     expect(controller.options.dimensionLimits?.shortest).toBeUndefined();
//     expect(controller.options.dimensionLimits?.exactBaseLength).toBe(24);
//     expect(buttonWithText(container, "下一步").disabled).toBe(false);
//     await act(async () => { await controller.saveProductionTask(); });
//     expect(planner.queries.exportTask(controller.viewTaskId!).request.options.dimensionLimits).toMatchObject({ exactBaseLength: 24 });
//   } finally { await view?.unmount(); planner.dispose(); app.dispose(); }
// });

it("遗留双侧隐含精确宽度可见且阻止精确纵深，明确解除后才可配置侧边精确", async () => {
  const { app, workspace } = createAppTestWorkspace();
  const planner = createBlueprintPlannerHost(workspace, { storage: null });
  const controller = app.blueprintPlannerDialog;
  let view: Awaited<ReturnType<typeof mountTestComponent>> | undefined;
  try {
    await controller.open((separator.request as BlueprintPlannerRequest).plan);
    controller.manual.setEnabled(true); controller.manual.setPositioningMode("absolute"); controller.manual.setBoundaryRotation(0);
    controller.manual.setBoundaryPosition({ base: 16, left: -4, right: 20 });
    const session = controller.manual.ensureSession();
    controller.wizard.draft.setStep("layout");
    view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
    const container = view.container;
    expect(container.textContent).toContain("当前人工双侧固定底边长度（格）： 24");
    expect(radioWithLabel(container, "侧边尺寸模式", "exact").disabled).toBe(true);
    await clickTestElement(buttonWithText(container, "解除双侧固定"));
    expect(controller.manual.layout!.boundary.position).toEqual({ base: 16, left: -4, right: null });
    expect(radioWithLabel(container, "侧边尺寸模式", "exact").disabled).toBe(false);
    await clickTestElement(radioWithLabel(container, "侧边尺寸模式", "exact"));
    await changeTestValue(container.querySelector<HTMLInputElement>('input[aria-label="侧边精确长度（格）"]')!, "10");
    expect(controller.options.dimensionLimits).toMatchObject({ exactSideLength: 10 });
    expect(session.source.snapshot.getSnapshot().space.areas[0]!.bounds).toEqual({ minX: -4, maxX: null, minY: 6, maxY: 16 });
    expect(radioWithLabel(container, "底边尺寸模式", "exact").disabled).toBe(true);
  } finally { await view?.unmount(); planner.dispose(); app.dispose(); }
});

// AI-REMOVED 2026-11-21: Reason: 双侧禁用入口已被双轴条件选项替代。Trigger: 用户订正。Evidence: REQ-051。Replacement: 上方。Risk: Low。Human Review: Required
// Original code:
// it("无精确长度的双侧选项真正禁用，原因支持hover、焦点和点击且其他选项可用", async () => {
//   const { app, workspace } = createAppTestWorkspace();
//   const planner = createBlueprintPlannerHost(workspace, { storage: null });
//   const controller = app.blueprintPlannerDialog;
//   let view: Awaited<ReturnType<typeof mountTestComponent>> | undefined;
//   try {
//     await controller.open((separator.request as BlueprintPlannerRequest).plan);
//     controller.manual.setEnabled(true);
//     controller.wizard.draft.setStep("manual-options");
//     view = await mountTestComponent(<BlueprintPlannerDialog appHost={app} />);
//     const container = view.container;
//     // AI-CORRECTION 2026-11-21：三态摆放模式替代两组联动控件；同步当前交互契约。
//     // Original code: await clickTestElement(radioWithLabel(container, "摆放方式", "absolute"));
//     await clickTestElement(radioWithLabel(container, "摆放模式", "absolute"));
//     const both = radioWithLabel(container, "固定侧边", "both");
//     expect(both.disabled).toBe(true);
//     const trigger = both.closest<HTMLLabelElement>('label[role="button"]')!;
//     expect(trigger.tabIndex).toBe(0);
//     expect(radioWithLabel(container, "固定侧边", "single").disabled).toBe(false);
//     await act(async () => { trigger.dispatchEvent(new MouseEvent("mouseover", { bubbles: true })); });
//     expect(document.querySelector('[role="tooltip"]')?.textContent).toContain("请先在布局设置中填写底边精确长度");
//     await act(async () => { trigger.dispatchEvent(new MouseEvent("mouseout", { bubbles: true })); trigger.focus(); });
//     expect(document.querySelector('[role="tooltip"]')?.textContent).toContain("请先在布局设置中填写底边精确长度");
//     await act(async () => { trigger.blur(); });
//     await clickTestElement(trigger);
//     expect(document.querySelector('[role="tooltip"]')?.textContent).toContain("请先在布局设置中填写底边精确长度");
//     expect(radioWithLabel(container, "固定侧边").value).toBe("none");
//     await clickTestElement(radioWithLabel(container, "固定侧边", "single"));
//     expect(radioWithLabel(container, "固定侧边").value).toBe("single");
//     expect(controller.manual.layout!.boundary.position).toEqual({ base: 16, left: 0, right: null });
//   } finally { await view?.unmount(); planner.dispose(); app.dispose(); }
// });
