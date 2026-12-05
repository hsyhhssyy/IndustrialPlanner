import { expect, test } from "./harness/fixture";
import { waitForAppReady } from "./harness/workbench";

test("支持地图通过基地开关同时运行，帮助说明泵配置并禁用时间轴", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await page.goto("/");
  await waitForAppReady(page);

  // AI-REMOVED 2026-12-05:
  // Reason: 多基地资格已从实验选项迁为支持地图上的常驻能力。
  // Trigger: 用户要求取消多基地开关。
  // Evidence: AppHost 按当前文档地图路由派生资格。
  // Replacement: 下方以实际工作台当前地图检查帮助和控制。
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // await page.addInitScript(() => {
  //   localStorage.setItem("v3-user-settings-dialog", JSON.stringify({
  //     selectedGroupId: "experimental",
  //     values: { "other-experimental-features": true },
  //   }));
  //   localStorage.setItem("v3-experimental-regional-multi-base", "true");
  // });

  await page.getByRole("button", { name: "基地" }).click();
  // AI-CORRECTION 2026-12-06: 实验设置恒开不代表多基地仿真强制开启；基地开关默认关闭，打开后显示原教程。
  const regionalSwitch = page.getByRole("switch", { name: "同时运行所有基地" });
  await expect(regionalSwitch).not.toBeChecked();
  await expect(page.locator('[data-ui-button-id="top-bar-timeline"]')).toBeEnabled();
  await page.locator("label").filter({ hasText: "同时运行所有基地" }).click();
  await expect(regionalSwitch).toBeChecked();
  const tutorial = page.locator('[data-dialog-key="regional-multi-base-guide"]');
  await expect(tutorial).toBeVisible();
  await tutorial.click({ position: { x: 4, y: 4 } });
  const helpButton = page.getByRole("button", { name: "同时运行所有基地帮助" });
  await helpButton.click();

  const tooltip = page.getByRole("tooltip");
  await expect(tooltip).toContainText("启用该选项后，会同时运行同一地区的所有基地，共享仓库。");
  await expect(tooltip).toContainText("抽水泵和气体收集泵可能需要重新配置产出，请在启动仿真后检查它们的配置。");
  await expect(tooltip).toContainText("多基地仿真期间，时间轴功能不可用。");
  const scrollable = await tooltip.evaluate(element => element.scrollHeight > element.clientHeight);
  if (scrollable) {
    const box = await tooltip.boundingBox();
    if (box !== null) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.wheel(0, 200);
      await expect(tooltip).toBeVisible();
    }
  }
  await page.keyboard.press("Escape");
  await expect(tooltip).toBeHidden();

  // AI-REMOVED 2026-12-05:
  // Reason: 多基地仿真启动前也不再允许打开时间轴。
  // Trigger: 用户要求多基地期间时间轴保持禁用。
  // Evidence: 顶栏与 AppActionImpl.openDialog 共用资格限制。
  // Replacement: 下方断言时间轴入口禁用；直接 action 的启用状态由 Vitest 覆盖。
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // await page.getByRole("button", { name: "时间轴" }).click();
  // await expect.poll(() => page.evaluate(() =>
  //   window.__industrialPlannerAppHost?.internalState.workbench.dialogState.timeline.visible,
  // )).toBe(true);
  // await expect.poll(() => page.evaluate(() =>
  //   window.__industrialPlannerAppHost?.workspace.simulation?.state.timeline.enabled,
  // )).toBe(true);
  // await page.getByRole("button", { name: "停止仿真" }).click();
  // AI-CORRECTION 2026-12-06: 内部 AppActionImpl.openDialog 不再附加 guard；用户入口由顶栏禁用状态控制，正式 E2E 只断言该按钮禁用。

  // AI-REMOVED 2026-12-05:
  // Reason: 不再打开已禁用的时间轴弹窗，因此时间轴不可用提示不再出现。
  // Trigger: 多基地会话的时间轴入口从打开后冲突收敛为入口直接禁用。
  // Evidence: AppActionImpl.openDialog 与顶栏共享资格限制。
  // Replacement: 断言时间轴入口禁用且状态保持关闭。
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // await expect(page.getByText("同时运行所有基地功能不能和时间轴功能同时使用", { exact: true })).toBeVisible();
  // AI-CORRECTION 2026-12-06: AppActionImpl 的内部直接调用未设 guard；此用例不再依赖“入口 guard 共用”的解释。

  await expect(page.locator('[data-ui-button-id="top-bar-timeline"]')).toBeDisabled();
  await page.getByRole("button", { name: "速率 x16" }).click();
  await page.getByRole("button", { name: "开始仿真" }).click();
  await expect.poll(() => page.evaluate(() =>
    window.__industrialPlannerAppHost?.workspace.simulation?.state.runningState,
  )).toBe("start");
  await expect.poll(() => page.evaluate(() =>
    window.__industrialPlannerAppHost?.workspace.simulation?.state.simulationMode,
  )).toBe("regional-multi-base");

  // AI-REMOVED 2026-09-22:
  // Reason: 多基地模式不再回落 x1，也不再隐藏 x4/x16。
  // Trigger: 用户要求所有模式均可使用完整速度。
  // Evidence: 顶栏始终渲染完整速度集合，Dense Host 保留并接受高倍率。
  // Replacement: 下方验证 x16 保持选中且 x4/x16 均可见。
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // await expect(page.getByRole("button", { name: "速率 x1" })).toHaveAttribute("aria-pressed", "true");
  // await expect(page.getByRole("button", { name: "速率 x4" })).toHaveCount(0);
  // await expect(page.getByRole("button", { name: "速率 x16" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "速率 x16" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("button", { name: "速率 x4" })).toHaveCount(1);
  await expect(page.getByRole("button", { name: "速率 x16" })).toHaveCount(1);
  await expect(page.locator('[data-ui-button-id="top-bar-timeline"]')).toBeDisabled();
  // AI-REMOVED 2026-09-22:
  // Reason: 多基地开关不再把先前选择的 x16 改写为 x1。
  // Trigger: 用户撤销区域模式倍率归一化需求。
  // Evidence: 上方按钮状态与 Dense simulationSpeed 均应继续保持 x16。
  // Replacement: 下方 speed: 16 状态断言。
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  // await expect.poll(() => page.evaluate(() => ({
  //   speed: window.__industrialPlannerAppHost?.workspace.simulation?.state.simulationSpeed,
  //   timelineEnabled: window.__industrialPlannerAppHost?.workspace.simulation?.state.timeline.enabled,
  //   timelineVisible: window.__industrialPlannerAppHost?.internalState.workbench.dialogState.timeline.visible,
  // }))).toEqual({
  //   speed: 1,
  //   timelineEnabled: false,
  //   timelineVisible: true,
  // });
  await expect.poll(() => page.evaluate(() => ({
    speed: window.__industrialPlannerAppHost?.workspace.simulation?.state.simulationSpeed,
    timelineEnabled: window.__industrialPlannerAppHost?.workspace.simulation?.state.timeline.enabled,
    timelineVisible: window.__industrialPlannerAppHost?.internalState.workbench.dialogState.timeline.visible,
  }))).toEqual({
    speed: 16,
    timelineEnabled: false,
    timelineVisible: false,
  });

  await page.getByRole("button", { name: "速率 x4" }).click();
  await expect(page.getByRole("button", { name: "速率 x4" })).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => page.evaluate(() =>
    window.__industrialPlannerAppHost?.workspace.simulation?.state.simulationSpeed,
  )).toBe(4);
  await page.getByRole("button", { name: "停止仿真" }).click();
  await expect.poll(() => page.evaluate(() =>
    window.__industrialPlannerAppHost?.workspace.simulation?.state.runningState,
  )).toBe("stop");
  await page.locator("label").filter({ hasText: "同时运行所有基地" }).click();
  await expect(regionalSwitch).not.toBeChecked();
  await expect(page.locator('[data-ui-button-id="top-bar-timeline"]')).toBeEnabled();
});
