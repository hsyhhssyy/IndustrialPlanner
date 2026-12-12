import { portIsOpen } from "../../../scripts/browser-test/runtime.mjs";
import { expect, SCREEN_PROFILES, test } from "./harness/fixture";

// 复用完整检查中已构建的 dist，每种屏幕分别启动和清理预览服务。
test.use({ appServer: false });
const baseURL = "http://127.0.0.1:42827";

for (const profile of SCREEN_PROFILES) {
  test(`白垩洲草稿通过产品入口试放、刷新并运行 [${profile.name}]`, async ({ browserSession, round }) => {
    test.setTimeout(120_000);
    if (await portIsOpen(42827)) throw new Error("发布预览端口 42827 已被占用");
    const server = await round.start(process.execPath, [
      "node_modules/vite/bin/vite.js", "preview", "--host", "127.0.0.1", "--port", "42827", "--strictPort",
    ], "regional-preview.log", { NODE_ENV: "production" });
    await round.waitForServer(server, baseURL);
    const cli = await browserSession.openCli(profile);
    const result = await cli.runJson(`async page => {
      const touch = ${profile.isMobile};
      const button = (scope, name) => scope.getByRole("button", { name, exact: true });
      const ui = id => page.locator('[data-ui-button-id="' + id + '"]');
      const activate = control => touch ? control.tap() : control.click();
      const baseDialog = page.getByRole("dialog", { name: "选择基地", exact: true });
      const settings = page.getByRole("dialog", { name: "设置", exact: true });
      const baseSelector = page.locator('[data-ui-button-id="base-current-select"]:visible');
      const whiteRegion = baseDialog.getByRole("button", { name: /^白垩洲/ });
      const wulingRegion = baseDialog.getByRole("button", { name: /^武陵/ });
      const countSelector = '[data-regional-reading="building-count"]';
      const tickSelector = '[data-regional-reading="tick"]';
      const inspector = page.locator('[data-dialog-key="inspector"]');
      const masterSwitch = settings.locator("#setting-other-experimental-features");
      const regionalSwitch = settings.locator("#setting-experimental-regional-mode");

      const showBase = async () => {
        if (!await baseSelector.isVisible()) await activate(button(page, "基地"));
        await baseSelector.waitFor();
      };

      const openRegionList = async () => {
        await showBase();
        await activate(baseSelector);
        await activate(button(baseDialog, "返回地区"));
        await wulingRegion.waitFor();
      };

      const chooseSettingsGroup = async name => {
        const group = settings.getByRole("treeitem", { name, exact: true });
        if (await group.isVisible()) await activate(group);
      };

      const enterRegionalDraft = async () => {
        await openRegionList();
        const card = await whiteRegion.innerText();
        await activate(whiteRegion);
        await activate(baseDialog.locator('[data-base-id="regional_draft_box"]'));
        await baseDialog.waitFor({ state: "hidden" });
        await showBase();
        await page.locator(countSelector).waitFor();
        return card;
      };

      const runAndRead = async (expectedCount, observeWorker = false) => {
        await showBase();
        const play = ui("top-bar-simulation-control");
        let startedWorker = false;
        if (observeWorker) {
          const [worker] = await Promise.all([
            page.waitForEvent("worker", { predicate: worker => /simulation-worker[.-]/.test(new URL(worker.url()).pathname) }),
            activate(play),
          ]);
          startedWorker = worker !== null;
        } else {
          await activate(play);
        }

        const first = await page.waitForFunction(({ countSelector, tickSelector, expectedCount }) => {
          const count = document.querySelector(countSelector)?.textContent?.trim();
          const tick = Number(document.querySelector(tickSelector)?.textContent);
          return count === String(expectedCount) && Number.isSafeInteger(tick) ? { count: Number(count), tick } : false;
        }, { countSelector, tickSelector, expectedCount });
        const sample = await first.jsonValue();
        const next = await page.waitForFunction(({ tickSelector, previous }) => {
          const tick = Number(document.querySelector(tickSelector)?.textContent);
          return Number.isSafeInteger(tick) && tick > previous ? tick : false;
        }, { tickSelector, previous: sample.tick });

        await activate(ui("top-bar-simulation-stop"));
        await page.waitForFunction(selector => document.querySelector(selector)?.textContent?.trim() === "—", countSelector);
        return { count: sample.count, advanced: await next.jsonValue() > sample.tick, startedWorker };
      };

      const changeHistory = async action => {
        const control = ui("history-action-" + action).filter({ visible: true });
        if (!await control.isVisible()) await activate(button(page, "操作历史"));
        await activate(control);
      };

      await page.addLocatorHandler(button(page, "暂不"), control => activate(control), { times: 1 });
      await page.addLocatorHandler(page.locator('[data-dialog-key="help"]'), dialog => activate(button(dialog, "关闭")), { times: 1 });
      await page.goto(${JSON.stringify(baseURL)});
      await openRegionList();
      const hiddenByDefault = !await whiteRegion.isVisible();
      await activate(button(baseDialog, "取消"));

      await activate(button(page, "设置"));
      await chooseSettingsGroup("其他");
      const masterInitiallyOff = !await masterSwitch.isChecked();
      await activate(settings.locator('label[for="setting-other-experimental-features"]'));
      await activate(button(page, "开启实验性功能"));
      await activate(button(settings, "关闭"));
      await openRegionList();
      const hiddenWithOnlyMaster = !await whiteRegion.isVisible();
      await activate(button(baseDialog, "取消"));

      await activate(button(page, "设置"));
      await chooseSettingsGroup("实验性功能");
      const childInitiallyOff = !await regionalSwitch.isChecked();
      await activate(settings.locator('label[for="setting-experimental-regional-mode"]'));
      await activate(button(settings, "关闭"));
      const regionCard = await enterRegionalDraft();
      const initial = await runAndRead(0, true);

      await activate(button(page, "放置模式"));
      await activate(ui("placement-regional_test_building"));
      let hitPoint = { x: 1610, y: 889 };
      if (touch) {
        const rotate = ui("canvas-floating-toolbar-button-rotate");
        await rotate.waitFor();
        const anchor = await rotate.boundingBox();
        if (anchor === null) throw new Error("触控放置工具缺少旋转按钮的位置");
        // 确认后浮动按钮退出，按钮下方是本次使用的画布落点。
        hitPoint = { x: anchor.x + anchor.width / 2, y: anchor.y + anchor.height / 2 + 45 };
        await activate(ui("canvas-floating-toolbar-button-ok"));
      }

      const hitCanvas = async () => {
        await page.waitForFunction(({ x, y }) => document.elementFromPoint(x, y) instanceof HTMLCanvasElement, hitPoint);
        if (touch) await page.touchscreen.tap(hitPoint.x, hitPoint.y);
        else await page.mouse.click(hitPoint.x, hitPoint.y);
      };

      if (!touch) {
        await page.mouse.move(hitPoint.x, hitPoint.y);
        await hitCanvas();
        await page.keyboard.press("Escape");
      }
      await hitCanvas();
      await inspector.getByRole("heading", { name: "测试建筑", exact: true }).waitFor();
      const placedPosition = await inspector.getByText(/^位置 /).innerText();
      await activate(button(inspector, "关闭"));

      // 通过正常切换等待草稿与历史写入完成，再刷新并从该地区的二级页重开。
      await openRegionList();
      await activate(wulingRegion);
      await activate(baseDialog.locator('[data-base-id="draft_box"]'));
      await baseDialog.waitFor({ state: "hidden" });
      await page.locator(countSelector).waitFor({ state: "hidden" });
      await page.reload();
      await enterRegionalDraft();
      const restored = await runAndRead(1);
      await changeHistory("undo");
      const undone = await runAndRead(0);
      await changeHistory("redo");
      const redone = await runAndRead(1);

      return {
        hiddenByDefault, hiddenWithOnlyMaster, masterInitiallyOff, childInitiallyOff, regionCard, placedPosition,
        initial, restored, undone, redone,
      };
    }`, "regional-industry-workbench.log");

    expect(result).toMatchObject({
      hiddenByDefault: true,
      hiddenWithOnlyMaster: true,
      masterInitiallyOff: true,
      childInitiallyOff: true,
      regionCard: expect.stringContaining("区域经营模式"),
      placedPosition: expect.stringMatching(/^位置 \([^)]*\)$/),
      initial: { count: 0, advanced: true, startedWorker: true },
      restored: { count: 1, advanced: true },
      undone: { count: 0, advanced: true },
      redone: { count: 1, advanced: true },
    });
  });
}
