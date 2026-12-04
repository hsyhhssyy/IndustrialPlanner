import { resolve } from "node:path";
import { EDITOR_GRID_CELL_PIXEL_SIZE } from "@/editor/viewport-constants";
import { expect, SCREEN_PROFILES, test } from "./harness/fixture";

const blueprintPath = "/src/tests/fixtures/blueprints/simulation/belt-transport/scene-01-belt-transport-56e0e3f4.schema7.json";
const channel = "industrial-planner:blueprint";

for (const profile of SCREEN_PROFILES) {
  test(`iframe 直接拖动同源第二份蓝图并回传一次落位 [${profile.name}]`, async ({ browserSession, baseURL }) => {
    test.setTimeout(120_000);
    const parentUrl = new URL("/e2e-embed-layout-parent.html", baseURL);
    const viewerUrl = new URL("/", baseURL);
    const file = new URL(blueprintPath, viewerUrl).href;
    const initial = [{ f: file, p: "10x10" }, { f: file, p: "22x10" }];
    const moved = [initial[0], { f: file, p: "25x8" }];
    viewerUrl.search = new URLSearchParams({
      embed: JSON.stringify(initial), allowMove: "1", showBase: "0", view: "blueprint",
    }).toString();

    const cli = await browserSession.openCli(profile);
    const result = await cli.runJson(`async page => {
      const parentUrl = ${JSON.stringify(parentUrl.href)};
      const viewerUrl = ${JSON.stringify(viewerUrl.href)};
      const channel = ${JSON.stringify(channel)};
      await page.route(parentUrl, route => route.fulfill({ contentType: "text/html", body:
        '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><title>拼合蓝图回归</title>' }));
      await page.goto(parentUrl);
      await page.evaluate(({ viewerUrl, channel }) => {
        const iframe = document.createElement("iframe");
        iframe.title = "拼合蓝图";
        iframe.style.cssText = "position:fixed;inset:0;width:100%;height:100%;border:0";
        iframe.src = viewerUrl;
        const origin = new URL(viewerUrl).origin;
        window.embedMessages = [];
        window.addEventListener("message", event => {
          const message = event.data;
          if (event.source === iframe.contentWindow && event.origin === origin
            && message?.channel === channel && message.version === 1) window.embedMessages.push(message);
        });
        iframe.addEventListener("load", () => iframe.contentWindow.postMessage({ channel, version: 1, type: "connect" }, origin),
          { once: true });
        document.body.append(iframe);
      }, { viewerUrl, channel });
      const iframe = page.getByTitle("拼合蓝图");
      await iframe.contentFrame().locator(".blueprint-embed canvas").waitFor({ timeout: 60_000 });
      await page.waitForFunction(() => window.embedMessages.some(message => message.type === "layout"));
      const frame = await iframe.boundingBox();
      if (!frame) throw Error("嵌入画布未显示");
      const viewport = await page.evaluate(() => window.embedMessages.find(message => message.type === "ready").state.viewport);
      const cell = viewport.gridSize * ${EDITOR_GRID_CELL_PIXEL_SIZE};
      const start = {
        x: frame.x + frame.width / 2 + (22.5 - viewport.center.x) * cell,
        y: frame.y + frame.height / 2 + (13.5 - viewport.center.y) * cell,
      };
      await page.screenshot({ path: ${JSON.stringify(resolve(cli.directory, "before-drag.png"))}, scale: "css" });
      const drag = async (from, to) => {
        if (${profile.name === "desktop"}) {
          await page.mouse.move(from.x, from.y);
          await page.mouse.down();
          try { await page.mouse.move(to.x, to.y, { steps: 8 }); }
          finally { await page.mouse.up(); }
          return;
        }
        const cdp = await page.context().newCDPSession(page);
        let down = false;
        try {
          await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ ...from, id: 1 }] });
          down = true;
          for (let step = 1; step <= 8; step++) {
            const x = from.x + (to.x - from.x) * step / 8;
            const y = from.y + (to.y - from.y) * step / 8;
            await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y, id: 1 }] });
          }
        } finally {
          try { if (down) await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); }
          finally { await cdp.detach(); }
        }
      };
      await drag(start, { x: start.x + 3 * cell, y: start.y - 2 * cell });
      await page.waitForFunction(() => window.embedMessages.some(message => message.type === "layout" && message.movedIndex === 1));
      await page.screenshot({ path: ${JSON.stringify(resolve(cli.directory, "after-drag.png"))}, scale: "css" });

      await iframe.evaluate((element, channel) => element.contentWindow.postMessage({
        channel, version: 1, type: "command", requestId: "zoom-for-pan", command: "zoom", step: 12,
      }, location.origin), channel);
      await page.waitForFunction(() => window.embedMessages.some(message => message.type === "result" && message.requestId === "zoom-for-pan"));
      const zoomed = await page.evaluate(() => window.embedMessages.find(message => message.requestId === "zoom-for-pan").state.viewport);
      const blank = {
        x: frame.x + frame.width / 2 + (18.5 - zoomed.center.x) * zoomed.gridSize * ${EDITOR_GRID_CELL_PIXEL_SIZE},
        y: frame.y + frame.height / 2,
      };
      await drag(blank, { x: blank.x + 45, y: blank.y });
      await page.waitForFunction(center => window.embedMessages.some(message =>
        message.type === "state" && message.state.viewport?.gridSize === center.gridSize
        && Math.abs(message.state.viewport.center.x - center.x) > 0.1),
      { x: zoomed.center.x, gridSize: zoomed.gridSize });
      return page.evaluate(() => window.embedMessages.filter(message => message.type === "layout")
        .map(({ movedIndex, layout }) => ({ movedIndex, layout })));
    }`);
    expect(result).toEqual([{ movedIndex: null, layout: initial }, { movedIndex: 1, layout: moved }]);
  });
}
