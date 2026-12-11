import { resolve } from "node:path";
import blueprint from "../fixtures/blueprints/e2e/base-problem-focus.schema7.json" with { type: "json" };
import { expect, SCREEN_PROFILES, test } from "./harness/fixture";

const [targetId] = blueprint.entityOrder;
const problemRowSelector = `[data-problem-entity-id="${targetId}"]`;
const outlineSelector = `[data-focus-entity-id="${targetId}"]`;
const popoverSelector = '[class*="base-problem-popover"]:has(> [class*="base-problem-popover-text"])';

for (const profile of SCREEN_PROFILES) {
  test(`基地问题详情避开 1×1 设备的聚焦边框 [${profile.name}]`, async ({ browserSession, baseURL }) => {
    const cli = await browserSession.openCli(profile);
    const result = await cli.runJson(`async page => {
      await page.goto(${JSON.stringify(baseURL)});
      await page.waitForFunction(() => {
        const ready = window.__test__?.readiness();
        return ready?.assembled && ready.canvasAttached && ready.viewportValid;
      }, null, { timeout: 30000 });
      await page.evaluate(input => window.__test__.loadBlueprint(input), ${JSON.stringify(blueprint)});

      const activate = async (button) => {
        if (${profile.isMobile}) await button.tap();
        else await button.click();
      };
      const baseButton = page.getByRole('button', { name: '基地', exact: true });
      if (await baseButton.getAttribute('aria-pressed') !== 'true') await activate(baseButton);
      await activate(page.locator(${JSON.stringify(problemRowSelector)})
        .getByRole('button', { name: /管道准入口限速/ }));

      // 同一渲染帧读取可见详情和边框。即使叠层不接收指针事件，也能测出它的遮挡。
      const frame = await page.waitForFunction(({ outlineSelector, popoverSelector }) => {
        const outline = document.querySelector(outlineSelector);
        const popover = document.querySelector(popoverSelector);
        const visible = (node) => node?.checkVisibility({ opacityProperty: true, visibilityProperty: true });
        if (!visible(outline) || !visible(popover)) return false;

        const target = outline.getBoundingClientRect();
        const detail = popover.getBoundingClientRect();
        const intersectionWidth = Math.max(0, Math.min(target.right, detail.right) - Math.max(target.left, detail.left));
        const intersectionHeight = Math.max(0, Math.min(target.bottom, detail.bottom) - Math.max(target.top, detail.top));
        const fitsOnScreen = (rect) => rect.width > 0 && rect.height > 0
          && rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight;
        const state = window.__test__.getAppState();
        const cellSize = state.viewport.gridCellPixelSize;
        return {
          target: target.toJSON(),
          detail: detail.toJSON(),
          targetOnScreen: fitsOnScreen(target),
          detailOnScreen: fitsOnScreen(detail),
          detailText: popover.textContent?.trim(),
          coveredArea: intersectionWidth * intersectionHeight,
          singleCellTarget: Math.abs(target.width - cellSize) < 1 && Math.abs(target.height - cellSize) < 1,
          screen: state.screen,
        };
      }, ${JSON.stringify({ outlineSelector, popoverSelector })});
      const measurement = await frame.jsonValue();
      await page.screenshot({ path: ${JSON.stringify(resolve(cli.directory, "focused-problem.png"))} });
      return measurement;
    }`, "focused-problem.log");

    expect(result).toMatchObject({
      targetOnScreen: true,
      detailOnScreen: true,
      singleCellTarget: true,
      detailText: expect.stringContaining("游戏内管道准入口"),
      coveredArea: 0,
      screen: {
        deviceClass: profile.name,
        viewportWidth: profile.width,
        viewportHeight: profile.height,
        devicePixelRatio: profile.dpr,
        screenShape: profile.shape,
        hasTouch: true,
      },
    });
  });
}
