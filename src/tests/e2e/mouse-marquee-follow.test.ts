import { resolve } from "node:path";
import { expect, SCREEN_PROFILES, test } from "./harness/fixture";

test("桌面长按后连续框选时每次首绘都跟随鼠标", async ({ browserSession, baseURL }) => {
  const desktop = SCREEN_PROFILES.find(profile => profile.name === "desktop")!;
  const cli = await browserSession.openCli(desktop);
  const result = await cli.runJson(String.raw`async page => {
    const verify = (condition, message, detail) => {
      if (!condition) throw new Error(message + (detail === undefined ? '' : '\n' + JSON.stringify(detail)));
    };
    await page.addLocatorHandler(page.locator('[data-dialog-key="help"]'), async dialog => {
      await dialog.getByRole('button', { name: '关闭', exact: true }).click();
    }, { times: 1 });
    await page.goto(${JSON.stringify(baseURL)});
    await page.waitForFunction(() => {
      const ready = window.__test__?.readiness();
      return ready?.assembled && ready.canvasAttached && ready.viewportValid;
    }, null, { timeout: 30_000 });
    await page.getByRole('button', { name: '批量选择', exact: true }).click();
    await page.waitForFunction(() => window.__test__.getAppState().tool === 'marquee'
      && !window.__test__.renderSurface().input.camera.queries.hasPendingMotion());

    const audit = await page.evaluateHandle(() => {
      const { app, input: { camera } } = window.__test__.renderSurface();
      const viewport = () => {
        const { clientRect, center, gridSize, gridCellPixelSize, displayRotation } = camera.state;
        return { ...clientRect, center: { ...center }, gridSize, gridCellPixelSize, displayRotation };
      };
      const baseline = viewport();
      const baseCell = camera.queries.findGridCellForClientPixelPoint({
        x: baseline.left + baseline.width / 2,
        y: baseline.top + baseline.height / 2,
      });
      if (!baseCell) throw new Error('无法确定画布中心格');
      const anchor = { x: baseCell.x - 4, y: baseCell.y - 3 };
      const cells = [[0, 0], [3, 2], [8, 5], [12, 8]].map(([dx, dy]) => ({ x: anchor.x + dx, y: anchor.y + dy }));
      const points = cells.map(cell => window.__test__.gridPoint(cell));
      const frames = [];
      let pointerId = null;
      let press = null;
      let move = null;

      const onDown = event => {
        if (!event.isTrusted || event.pointerType !== 'mouse' || event.button !== 0 || event.target !== app.canvas) return;
        pointerId = event.pointerId;
        press = camera.queries.findGridCellForClientPixelPoint({ x: event.clientX, y: event.clientY });
      };
      const onMove = event => {
        if (!event.isTrusted || event.pointerId !== pointerId || event.buttons !== 1) return;
        move = camera.queries.findGridCellForClientPixelPoint({ x: event.clientX, y: event.clientY });
      };
      const onEnd = event => { if (event.pointerId === pointerId) pointerId = null; };
      document.addEventListener('pointerdown', onDown, true);
      document.addEventListener('pointermove', onMove, true);
      document.addEventListener('pointerup', onEnd, true);
      document.addEventListener('pointercancel', onEnd, true);

      // 尺寸标签和自身 Graphics bounds 都来自已提交到主 Canvas 的真实绘制。
      const findLabel = node => {
        if (!node.visible || !node.renderable || node.alpha <= 0) return null;
        if (typeof node.text === 'string' && /^\d+ × \d+ (格|cells)$/.test(node.text)) return node;
        for (const child of node.children ?? []) {
          const label = findLabel(child);
          if (label) return label;
        }
        return null;
      };
      const readPaintedBox = () => {
        const label = findLabel(app.stage);
        if (!label?.parent?.bounds) return null;
        const shape = label.parent;
        const bounds = shape.bounds;
        const topLeft = shape.toGlobal({ x: bounds.minX, y: bounds.minY });
        const bottomRight = shape.toGlobal({ x: bounds.maxX, y: bounds.maxY });
        const origin = app.canvas.getBoundingClientRect();
        return {
          label: label.text,
          edges: [origin.left + topLeft.x, origin.top + topLeft.y,
            origin.left + bottomRight.x, origin.top + bottomRight.y],
        };
      };
      const listener = { postrender(options) {
        if (options.container !== app.stage || options.target !== app.renderer.view.renderTarget
          || pointerId === null || press === null || move === null) return;
        const current = move;
        move = null;
        const first = camera.queries.findClientRectForGridCell(press);
        const last = camera.queries.findClientRectForGridCell(current);
        const expectedEdges = [Math.min(first.left, last.left), Math.min(first.top, last.top),
          Math.max(first.left + first.width, last.left + last.width), Math.max(first.top + first.height, last.top + last.height)];
        frames.push({ press, current, viewport: viewport(), expectedEdges, painted: readPaintedBox() });
      } };
      app.renderer.runners.postrender.add(listener);
      return { baseline, cells, points, frames, viewport,
        held: () => pointerId !== null,
        stop() {
          app.renderer.runners.postrender.remove(listener);
          document.removeEventListener('pointerdown', onDown, true);
          document.removeEventListener('pointermove', onMove, true);
          document.removeEventListener('pointerup', onEnd, true);
          document.removeEventListener('pointercancel', onEnd, true);
        },
      };
    });

    try {
      const { baseline, cells, points } = await audit.evaluate(({ baseline, cells, points }) => ({ baseline, cells, points }));
      const [start, ...moves] = points;
      verify(await page.evaluate(point => document.elementFromPoint(point.x, point.y)
        === window.__test__.renderSurface().app.canvas, start), '鼠标起点必须命中真实画布');
      await page.mouse.move(start.x, start.y);
      await page.mouse.down({ button: 'left' });
      await page.locator('svg[class*="canvas-touch-hold-indicator-ring"]').waitFor({ state: 'visible' });

      for (const [index, point] of moves.entries()) {
        await page.mouse.move(point.x, point.y);
        // 唯一等待条件是本次移动后已经绘制，旧大小或没有框也必须进入断言。
        await page.waitForFunction(({ audit, index }) => audit.frames.length > index, { audit, index });
        const frame = await audit.evaluate((value, index) => value.frames[index], index);
        const endpoint = cells[index + 1];
        verify(frame.press.x === cells[0].x && frame.press.y === cells[0].y
          && frame.current.x === endpoint.x && frame.current.y === endpoint.y, '首帧必须对应本次真实鼠标移动', frame);
        verify(JSON.stringify(frame.viewport) === JSON.stringify(baseline), '拖动时视口发生变化', frame);
        const label = (endpoint.x - cells[0].x + 1) + ' × ' + (endpoint.y - cells[0].y + 1);
        verify(frame.painted && [label + ' 格', label + ' cells'].includes(frame.painted.label), '下一次实际绘制仍未呈现最新选框', frame);
        verify(frame.painted.edges.every((edge, side) => Math.abs(edge - frame.expectedEdges[side]) <= 4),
          '绘制边框没有覆盖从按下点到当前鼠标的格子', frame);
      }

      const report = await audit.evaluate(value => ({
        held: value.held(), fixed: JSON.stringify(value.viewport()) === JSON.stringify(value.baseline),
        labels: value.frames.map(frame => frame.painted?.label),
      }));
      verify(report.held && report.fixed, '所有绘制断言必须在左键仍按下且视口固定时完成', report);
      await page.screenshot({ path: ${JSON.stringify(resolve(cli.directory, "marquee-held.png"))} });
      return report;
    } finally {
      try { await page.mouse.up({ button: 'left' }); }
      finally {
        await audit.evaluate(value => value.stop());
        await audit.dispose();
      }
    }
  }`, "mouse-marquee-follow.log");
  expect(result).toMatchObject({ held: true, fixed: true, labels: ["4 × 3 格", "9 × 6 格", "13 × 9 格"] });
});
