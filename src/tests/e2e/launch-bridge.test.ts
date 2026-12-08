import { access, mkdir, readFile } from "node:fs/promises";
import { createServer, type Server, type ServerResponse } from "node:http";
import { extname, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build, type Plugin } from "vite";
import { buildLaunchBridgeUrl } from "@/shared/launch";
import type { BrowserRound } from "../../../../scripts/browser-test/runtime.mjs";
import {
  expect,
  SCREEN_PROFILES,
  test,
  type BrowserContext,
  type Page,
} from "./harness/fixture";
import type { ManagedBrowser } from "./harness/fixture";
import type { TestScreenProfile } from "./harness/profiles";

const PROJECT_ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const DIST_ROOT = resolve(PROJECT_ROOT, "dist");
const DIST_LAUNCH_HTML_PATH = resolve(DIST_ROOT, "launch", "index.html");
const DIST_SW_PATH = resolve(DIST_ROOT, "sw.js");
const LAYOUT_SCREENSHOT_DIR = resolve(PROJECT_ROOT, ".temp", "playwright-test", "launch-bridge-layout");

function resolveDesktopProfile(): TestScreenProfile {
  const profile = SCREEN_PROFILES.find((item) => item.name === "desktop");
  if (profile === undefined) {
    throw new Error("Desktop screen profile is missing");
  }
  return profile;
}

const DESKTOP_PROFILE = resolveDesktopProfile();

const MIME_TYPES: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".webp": "image/webp",
};

interface ReceivedUrlRecord {
  readonly url: string;
  readonly requestId: string;
  readonly sourceOrigin: string | null;
}

interface TestPageState {
  readonly mode: "standalone" | "embed";
  readonly instanceToken: string;
  inMemoryCounter: number;
  readonly receivedUrls: ReceivedUrlRecord[];
  readonly swMessages: unknown[];
}

declare global {
  interface Window {
    __launchTestState?: TestPageState;
    __setLaunchTarget?: (launchUrl: string) => void;
    __setDirectTargetUrl?: (targetUrl: string) => void;
  }
}

interface AppTestServer {
  readonly origin: string;
  readonly requests: string[];
  close(): Promise<void>;
}

interface HostTestServer {
  readonly origin: string;
  close(): Promise<void>;
}

let cachedRuntimeBundlePromise: Promise<string> | null = null;

/** 使用 Vite 将项目真实导出的 launch 运行时打包为轻量浏览器模块，避免测试页加载完整 PixiJS。 */
async function getStandaloneRuntimeBundle(): Promise<string> {
  if (cachedRuntimeBundlePromise !== null) {
    return cachedRuntimeBundlePromise;
  }

  cachedRuntimeBundlePromise = (async () => {
    const virtualId = "\0virtual:launch-e2e-runtime";
    const appLaunchEntry = resolve(PROJECT_ROOT, "src/app/launch/index.ts");
    const sharedLaunchEntry = resolve(PROJECT_ROOT, "src/shared/launch/index.ts");
    const previousNodeEnv = process.env.NODE_ENV;

    const virtualPlugin: Plugin = {
      name: "launch-e2e-runtime",
      resolveId(source) {
        if (source === virtualId) {
          return virtualId;
        }
        return null;
      },
      load(id) {
        if (id !== virtualId) {
          return null;
        }
        return [
          `export { createAppStandaloneLaunchReceiver, registerExternalUrlHandler, handleExternalUrl } from ${JSON.stringify(appLaunchEntry)};`,
          `export { buildLaunchBridgeUrl, openInStandalone } from ${JSON.stringify(sharedLaunchEntry)};`,
        ].join("\n");
      },
    };

    try {
      const result = await build({
        configFile: false,
        logLevel: "silent",
        publicDir: false,
        plugins: [virtualPlugin],
        resolve: {
          alias: {
            "@": resolve(PROJECT_ROOT, "src"),
          },
        },
        build: {
          write: false,
          minify: false,
          target: "es2022",
          rollupOptions: {
            input: virtualId,
            preserveEntrySignatures: "exports-only",
            output: {
              format: "es",
              codeSplitting: false,
            },
          },
        },
      });

      if ("on" in result) {
        throw new Error("Unexpected Vite watch build result");
      }

      const outputs = Array.isArray(result) ? result : [result];
      for (const output of outputs) {
        const chunk = output.output.find((item) => item.type === "chunk");
        if (chunk?.type === "chunk") {
          return chunk.code;
        }
      }
      throw new Error("Launch runtime bundle emitted no JS chunk");
    } finally {
      if (previousNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = previousNodeEnv;
      }
    }
  })();

  return cachedRuntimeBundlePromise;
}

async function assertDistArtifactsReady(): Promise<void> {
  await Promise.all([
    access(DIST_LAUNCH_HTML_PATH),
    access(DIST_SW_PATH),
  ]);
}

function createStandaloneTestPageHtml(): string {
  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <title>Launch Bridge Standalone Test Page</title>
  </head>
  <body>
    <main>
      <h1 id="page-mode">standalone</h1>
      <p id="received-count">0</p>
      <pre id="received-urls">[]</pre>
    </main>
    <script type="module">
      import {
        createAppStandaloneLaunchReceiver,
        registerExternalUrlHandler,
      } from "/__test/standalone-runtime.js";

      const isEmbed = new URLSearchParams(window.location.search).has("embed");
      const mode = isEmbed ? "embed" : "standalone";
      document.querySelector("#page-mode").textContent = mode;

      const state = {
        mode,
        instanceToken: crypto.randomUUID(),
        inMemoryCounter: 100,
        receivedUrls: [],
        swMessages: [],
      };
      window.__launchTestState = state;

      navigator.serviceWorker?.addEventListener("message", (event) => {
        state.swMessages.push(event.data);
      });

      const unregister = registerExternalUrlHandler(async (url, context) => {
        state.receivedUrls.push({
          url,
          requestId: context.requestId,
          sourceOrigin: context.sourceOrigin ?? null,
        });
        document.querySelector("#received-count").textContent = String(state.receivedUrls.length);
        document.querySelector("#received-urls").textContent = JSON.stringify(state.receivedUrls);
      });

      const receiver = createAppStandaloneLaunchReceiver({
        consumeFallbackOnStart: !isEmbed,
      });

      window.addEventListener("pagehide", () => {
        receiver.dispose();
        unregister();
      }, { once: true });
    </script>
  </body>
</html>`;
}

// AI-REMOVED 2026-12-07:
// Reason: 拆分为无 iframe 普通第三方页面（纯 <a target="_blank" rel="noopener"> 与 openInStandalone）和含 Embedded iframe 宿主两种独立夹具，确保覆盖两种接入方式。
// Trigger: 补充普通第三方网页与 Embedded iframe 宿主两类接入方式回归覆盖需求。
// Evidence: 原单一夹具始终嵌入 <iframe id="embed-frame"> 且缺少纯 <a target="_blank" rel="noopener"> 入口。
// Replacement: createPlainThirdPartyHostHtml、createHelperThirdPartyHostHtml 与 createEmbedThirdPartyHostHtml
// Risk: Low
// Human Review: Required
//
// Original code:
// function createCrossSiteHostHtml(appOrigin: string): string {
//   return `<!doctype html>
// <html lang="zh-CN">
//   <head>
//     <meta charset="UTF-8" />
//     <title>Cross-Site Host Fixture</title>
//   </head>
//   <body>
//     <main>
//       <h1>Cross-Site Host</h1>
//       <button id="launch-btn" type="button">打开仿真器</button>
//       <button id="launch-helper-btn" type="button">通过 HostLauncher 打开</button>
//       <iframe id="embed-frame" src="${appOrigin}/?embed=1"></iframe>
//     </main>
//     <script type="module">
//       import { openInStandalone } from "${appOrigin}/__test/standalone-runtime.js";
//
//       let currentLaunchUrl = "${appOrigin}/launch/";
//       let currentTargetUrl = "https://bp.example.com/default";
//
//       window.__setLaunchTarget = (launchUrl) => {
//         currentLaunchUrl = launchUrl;
//       };
//       window.__setDirectTargetUrl = (targetUrl) => {
//         currentTargetUrl = targetUrl;
//       };
//
//       document.querySelector("#launch-btn").addEventListener("click", () => {
//         window.open(currentLaunchUrl, "_blank", "noopener");
//       });
//
//       document.querySelector("#launch-helper-btn").addEventListener("click", () => {
//         openInStandalone(currentTargetUrl, {
//           baseUrl: "${appOrigin}/",
//           transport: "fragment",
//         });
//       });
//     </script>
//   </body>
// </html>`;
// }
/** 普通第三方网页（无 iframe，纯 <a target="_blank" rel="noopener">，不加载应用运行时）。 */
function createPlainThirdPartyHostHtml(appOrigin: string): string {
  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <title>Plain Third-Party Host Fixture</title>
  </head>
  <body>
    <main>
      <h1>Plain Third-Party Host</h1>
      <a id="launch-link" href="${appOrigin}/launch/" target="_blank" rel="noopener">打开仿真器</a>
    </main>
    <script>
      window.__setLaunchTarget = (launchUrl) => {
        document.querySelector("#launch-link").setAttribute("href", launchUrl);
      };
    </script>
  </body>
</html>`;
}

/** 普通第三方网页（无 iframe，使用 openInStandalone 辅助函数）。 */
function createHelperThirdPartyHostHtml(appOrigin: string): string {
  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <title>Helper Third-Party Host Fixture</title>
  </head>
  <body>
    <main>
      <h1>Helper Third-Party Host</h1>
      <button id="launch-helper-btn" type="button">通过 HostLauncher 打开</button>
    </main>
    <script type="module">
      import { openInStandalone } from "${appOrigin}/__test/standalone-runtime.js";

      let currentTargetUrl = "https://bp.example.com/default";
      window.__setDirectTargetUrl = (targetUrl) => {
        currentTargetUrl = targetUrl;
      };

      document.querySelector("#launch-helper-btn").addEventListener("click", () => {
        openInStandalone(currentTargetUrl, {
          baseUrl: "${appOrigin}/",
          transport: "fragment",
        });
      });
    </script>
  </body>
</html>`;
}

/** 含同源 Embedded iframe 的第三方宿主页面。 */
function createEmbedThirdPartyHostHtml(appOrigin: string): string {
  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <title>Embedded Iframe Host Fixture</title>
  </head>
  <body>
    <main>
      <h1>Embedded Iframe Host</h1>
      <button id="launch-helper-btn" type="button">通过 HostLauncher 打开</button>
      <iframe id="embed-frame" src="${appOrigin}/?embed=1"></iframe>
    </main>
    <script type="module">
      import { openInStandalone } from "${appOrigin}/__test/standalone-runtime.js";

      let currentTargetUrl = "https://bp.example.com/default";
      window.__setDirectTargetUrl = (targetUrl) => {
        currentTargetUrl = targetUrl;
      };

      document.querySelector("#launch-helper-btn").addEventListener("click", () => {
        openInStandalone(currentTargetUrl, {
          baseUrl: "${appOrigin}/",
          transport: "fragment",
        });
      });
    </script>
  </body>
</html>`;
}

function sendBuffer(
  response: ServerResponse,
  statusCode: number,
  contentType: string,
  body: Buffer | string,
  extraHeaders?: Readonly<Record<string, string>>,
): void {
  response.statusCode = statusCode;
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Content-Type", contentType);
  if (extraHeaders !== undefined) {
    for (const [header, value] of Object.entries(extraHeaders)) {
      response.setHeader(header, value);
    }
  }
  response.end(body);
}

async function closeHttpServer(server: Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>((done, reject) => {
    server.close((error) => {
      if (error !== undefined && error !== null) {
        reject(error);
        return;
      }
      done();
    });
  });
}

async function startAppOriginServer(): Promise<AppTestServer> {
  await assertDistArtifactsReady();
  const runtimeBundle = await getStandaloneRuntimeBundle();
  const standaloneHtml = createStandaloneTestPageHtml();
  const requests: string[] = [];

  const server = createServer((request, response) => {
    void (async () => {
      const parsedUrl = new URL(request.url ?? "/", "http://localhost");
      const pathname = parsedUrl.pathname;
      requests.push(`${pathname}${parsedUrl.search}`);

      if (pathname === "/__test/standalone-runtime.js") {
        sendBuffer(response, 200, "application/javascript; charset=utf-8", runtimeBundle, {
          "Access-Control-Allow-Origin": "*",
        });
        return;
      }

      if (pathname === "/sw.js") {
        const swBytes = await readFile(DIST_SW_PATH);
        sendBuffer(response, 200, "application/javascript", swBytes, {
          "Service-Worker-Allowed": "/",
        });
        return;
      }

      if (pathname === "/favicon.ico") {
        response.statusCode = 204;
        response.end();
        return;
      }

      // 将 /launch、/launch/ 与 /launch/index.html 统一重写到真实 dist/launch/index.html。
      if (pathname === "/launch" || pathname === "/launch/" || pathname === "/launch/index.html") {
        const html = await readFile(DIST_LAUNCH_HTML_PATH);
        sendBuffer(response, 200, "text/html; charset=utf-8", html);
        return;
      }

      if (pathname === "/" || pathname === "/index.html") {
        sendBuffer(response, 200, "text/html; charset=utf-8", standaloneHtml);
        return;
      }

      const relPath = pathname.replace(/^\/+/, "");
      const candidatePath = resolve(DIST_ROOT, relPath);
      const rel = relative(DIST_ROOT, candidatePath);
      if (rel.startsWith("..") || rel === "") {
        sendBuffer(response, 403, "text/plain; charset=utf-8", "Forbidden");
        return;
      }

      const fileBytes = await readFile(candidatePath).catch(() => null);
      if (fileBytes === null) {
        sendBuffer(response, 404, "text/plain; charset=utf-8", "Not Found");
        return;
      }

      const contentType = MIME_TYPES[extname(candidatePath)] ?? "application/octet-stream";
      sendBuffer(response, 200, contentType, fileBytes);
    })().catch((error: unknown) => {
      if (!response.headersSent) {
        response.statusCode = 500;
        response.setHeader("Content-Type", "text/plain; charset=utf-8");
      }
      response.end(String(error));
    });
  });

  // 不指定 host 以同时监听 ::1（localhost）与 127.0.0.1（端口释放探针）。
  await new Promise<void>((done, reject) => {
    server.once("error", reject);
    server.listen(0, done);
  });

  const address = server.address();
  if (address === null || typeof address === "string") {
    await closeHttpServer(server);
    throw new Error("App test server did not bind a TCP port");
  }

  return {
    origin: `http://localhost:${address.port}`,
    requests,
    close: () => closeHttpServer(server),
  };
}

async function startCrossSiteHostServer(appOrigin: string): Promise<HostTestServer> {
  const plainHtml = createPlainThirdPartyHostHtml(appOrigin);
  const helperHtml = createHelperThirdPartyHostHtml(appOrigin);
  const embedHtml = createEmbedThirdPartyHostHtml(appOrigin);
  const server = createServer((request, response) => {
    const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    if (pathname === "/" || pathname === "/index.html") {
      sendBuffer(response, 200, "text/html; charset=utf-8", plainHtml);
      return;
    }
    if (pathname === "/helper" || pathname === "/helper.html") {
      sendBuffer(response, 200, "text/html; charset=utf-8", helperHtml);
      return;
    }
    if (pathname === "/embed" || pathname === "/embed.html") {
      sendBuffer(response, 200, "text/html; charset=utf-8", embedHtml);
      return;
    }
    sendBuffer(response, 404, "text/plain; charset=utf-8", "Not Found");
  });

  await new Promise<void>((done, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", done);
  });

  const address = server.address();
  if (address === null || typeof address === "string") {
    await closeHttpServer(server);
    throw new Error("Host test server did not bind a TCP port");
  }

  return {
    origin: `http://127.0.0.1:${address.port}`,
    close: () => closeHttpServer(server),
  };
}

async function waitForTestPageReady(page: Page): Promise<TestPageState> {
  await page.waitForFunction(() => window.__launchTestState !== undefined);
  return page.evaluate(() => window.__launchTestState!);
}

function listOpenStandalonePages(context: BrowserContext, appOrigin: string): Page[] {
  return context.pages().filter((page) => {
    if (page.isClosed()) {
      return false;
    }
    try {
      const url = new URL(page.url());
      return url.origin === appOrigin && !url.pathname.startsWith("/launch");
    } catch {
      return false;
    }
  });
}

interface CrossSiteServers {
  readonly appServer: AppTestServer;
  readonly hostServer: HostTestServer;
}

interface CrossSiteTestEnv extends CrossSiteServers {
  readonly context: BrowserContext;
}

const activeServerCleanups = new Set<() => Promise<void>>();

/** 创建并托管单轮跨站双服务器，异常和结束时逆序彻底释放。 */
async function withCrossSiteServers(
  round: BrowserRound,
  run: (servers: CrossSiteServers) => Promise<void>,
): Promise<void> {
  const cleanups: Array<() => Promise<void>> = [];
  let runError: unknown = null;
  let hasRunError = false;
  const cleanupErrors: unknown[] = [];

  try {
    const appServer = await startAppOriginServer();
    const closeApp = async () => {
      await appServer.close();
    };
    activeServerCleanups.add(closeApp);
    cleanups.push(async () => {
      activeServerCleanups.delete(closeApp);
      await closeApp();
    });
    round.ports.add(Number(new URL(appServer.origin).port));

    const hostServer = await startCrossSiteHostServer(appServer.origin);
    const closeHost = async () => {
      await hostServer.close();
    };
    activeServerCleanups.add(closeHost);
    cleanups.push(async () => {
      activeServerCleanups.delete(closeHost);
      await closeHost();
    });
    round.ports.add(Number(new URL(hostServer.origin).port));

    await run({ appServer, hostServer });
  } catch (error: unknown) {
    hasRunError = true;
    runError = error;
  } finally {
    while (cleanups.length > 0) {
      const cleanup = cleanups.pop();
      if (cleanup !== undefined) {
        await cleanup().catch((error: unknown) => {
          cleanupErrors.push(error);
        });
      }
    }
  }

  if (hasRunError && cleanupErrors.length === 0) {
    throw runError;
  }
  if (cleanupErrors.length > 0) {
    const errors = hasRunError ? [runError, ...cleanupErrors] : cleanupErrors;
    throw new AggregateError(errors, "Launch bridge test cleanup failed");
  }
}

/** 创建并托管单轮跨站双服务器与桌面浏览器上下文，异常和结束时逆序彻底释放。 */
async function withCrossSiteTestEnv(
  browserSession: ManagedBrowser,
  round: BrowserRound,
  run: (env: CrossSiteTestEnv) => Promise<void>,
): Promise<void> {
  await withCrossSiteServers(round, async ({ appServer, hostServer }) => {
    let context: BrowserContext | null = null;
    let runError: unknown = null;
    let hasRunError = false;
    let closeError: unknown = null;

    try {
      context = await browserSession.profile(DESKTOP_PROFILE);
      await run({ appServer, hostServer, context });
    } catch (error: unknown) {
      hasRunError = true;
      runError = error;
    } finally {
      if (context !== null) {
        await browserSession.closeContext(context).catch((error: unknown) => {
          closeError = error;
        });
      }
    }

    if (hasRunError && closeError === null) {
      throw runError;
    }
    if (closeError !== null) {
      const errors = hasRunError ? [runError, closeError] : [closeError];
      throw new AggregateError(errors, "Launch bridge browser context cleanup failed");
    }
  });
}

// AI-REMOVED 2026-12-07:
// Reason: 改用纯 <a target="_blank" rel="noopener"> 与 openInStandalone 两种真实宿主触发方式，替换原 #launch-btn window.open 辅助函数。
// Trigger: 覆盖普通第三方网页与 Embedded iframe 宿主两种接入方式需求。
// Evidence: 原 openLaunchFromHost 仅点击 #launch-btn。
// Replacement: openLaunchLinkFromHost 与 openLaunchViaHelperFromHost
// Risk: Low
// Human Review: Required
//
// Original code:
// async function openLaunchFromHost(
//   context: BrowserContext,
//   hostPage: Page,
//   launchUrl: string,
// ): Promise<Page> {
//   await hostPage.evaluate((url) => {
//     window.__setLaunchTarget?.(url);
//   }, launchUrl);
//   const [popup] = await Promise.all([
//     context.waitForEvent("page"),
//     hostPage.locator("#launch-btn").click(),
//   ]);
//   return popup;
// }
async function openLaunchLinkFromHost(
  context: BrowserContext,
  hostPage: Page,
  launchUrl: string,
): Promise<Page> {
  await hostPage.evaluate((url) => {
    window.__setLaunchTarget?.(url);
  }, launchUrl);
  const [popup] = await Promise.all([
    context.waitForEvent("page"),
    hostPage.locator("#launch-link").click(),
  ]);
  return popup;
}

async function openLaunchViaHelperFromHost(
  context: BrowserContext,
  hostPage: Page,
  targetUrl: string,
): Promise<Page> {
  await hostPage.evaluate((url) => {
    window.__setDirectTargetUrl?.(url);
  }, targetUrl);
  const [popup] = await Promise.all([
    context.waitForEvent("page"),
    hostPage.locator("#launch-helper-btn").click(),
  ]);
  return popup;
}

test.use({ appServer: false });
test.describe.configure({ mode: "serial" });

test.describe("跨站 Launch Bridge 与 Standalone 标签页复用 E2E 回归", () => {
  test.afterAll(async () => {
    for (const closeServer of [...activeServerCleanups]) {
      activeServerCleanups.delete(closeServer);
      await closeServer().catch(() => undefined);
    }
  });

  test("场景 1：普通第三方网页（无 iframe，纯 <a target=\"_blank\" rel=\"noopener\">）冷启动注册 router-only SW（零 precache 缓存）、原位跳转并清理地址栏降级载荷", async ({ browserSession, round }) => {
    await withCrossSiteTestEnv(browserSession, round, async ({ appServer, hostServer, context }) => {
      const hostPage = await context.newPage();
      await hostPage.goto(hostServer.origin);
      await expect(hostPage.locator("iframe")).toHaveCount(0);

      const targetUrl = "https://bp.example.com/cold-start?bp=iron-smelter";
      const launchUrl = buildLaunchBridgeUrl(targetUrl, {
        baseUrl: appServer.origin,
      });

      const launchPage = await openLaunchLinkFromHost(context, hostPage, launchUrl);
      await launchPage.waitForURL((url) => url.origin === appServer.origin && url.pathname === "/");
      await launchPage.waitForFunction(() => (window.__launchTestState?.receivedUrls.length ?? 0) === 1);

      const snapshot = await launchPage.evaluate(async () => {
        const registration = await navigator.serviceWorker.getRegistration("/");
        const cacheNames = await caches.keys();
        return {
          href: window.location.href,
          hash: window.location.hash,
          search: window.location.search,
          historyLength: window.history.length,
          swScriptUrl: registration?.active?.scriptURL ?? null,
          cacheNames,
          fallbackLeftover: sessionStorage.getItem("industrial-planner:launch:fallback-payload"),
          receivedUrls: window.__launchTestState?.receivedUrls ?? [],
        };
      });

      expect(snapshot.href).toBe(`${appServer.origin}/`);
      expect(snapshot.hash).toBe("");
      expect(snapshot.search).toBe("");
      expect(snapshot.historyLength).toBe(1);
      expect(snapshot.swScriptUrl).toBe(`${appServer.origin}/sw.js?mode=router`);
      expect(snapshot.cacheNames).toEqual([]);
      expect(snapshot.fallbackLeftover).toBeNull();
      expect(snapshot.receivedUrls).toHaveLength(1);
      expect(snapshot.receivedUrls[0]?.url).toBe(targetUrl);
      expect(appServer.requests.some((req) => req.startsWith("/launch/"))).toBe(true);
      expect(appServer.requests).toContain("/sw.js?mode=router");
    });
  });

  test("场景 2：已有未受控 Standalone 与同源 Embedded iframe 共存时仅投递 Standalone，不刷新且保持 controller 为 null", async ({ browserSession, round }) => {
    await withCrossSiteTestEnv(browserSession, round, async ({ appServer, hostServer, context }) => {
      const standalonePage = await context.newPage();
      await standalonePage.goto(`${appServer.origin}/`);
      const initialStandalone = await waitForTestPageReady(standalonePage);
      await standalonePage.evaluate(() => {
        if (window.__launchTestState !== undefined) {
          window.__launchTestState.inMemoryCounter = 777;
        }
      });
      const initialController = await standalonePage.evaluate(
        () => navigator.serviceWorker.controller?.scriptURL ?? null,
      );
      expect(initialController).toBeNull();

      const hostPage = await context.newPage();
      await hostPage.goto(`${hostServer.origin}/embed`);

      const embedFrameHandle = hostPage.frameLocator("#embed-frame").locator("#page-mode");
      await expect(embedFrameHandle).toHaveText("embed");
      const embedFrame = hostPage.frames().find((frame) => frame.url().startsWith(`${appServer.origin}/?embed=1`));
      expect(embedFrame).toBeDefined();
      await embedFrame!.waitForFunction(() => window.__launchTestState !== undefined);

      const targetUrl = "https://bp.example.com/reuse?plan=steel-1";
      const launchPage = await openLaunchViaHelperFromHost(context, hostPage, targetUrl);

      await standalonePage.waitForFunction(
        () => (window.__launchTestState?.receivedUrls.length ?? 0) === 1,
      );

      // 等待 Launch Bridge 处理完投递及聚焦阶段（可能自动关闭或保留在 COMPLETED）。
      await expect.poll(async () => {
        if (launchPage.isClosed()) {
          return "closed";
        }
        return launchPage.locator(".launch-bridge-card").getAttribute("data-launch-state").catch(() => "closed");
      }).toMatch(/^(COMPLETED|closed)$/);

      const standaloneAfter = await standalonePage.evaluate(async () => ({
        instanceToken: window.__launchTestState?.instanceToken ?? null,
        inMemoryCounter: window.__launchTestState?.inMemoryCounter ?? null,
        receivedUrls: window.__launchTestState?.receivedUrls ?? [],
        controllerScript: navigator.serviceWorker.controller?.scriptURL ?? null,
        cacheNames: await caches.keys(),
        registrationScript: (await navigator.serviceWorker.getRegistration("/"))?.active?.scriptURL ?? null,
      }));

      expect(standaloneAfter.instanceToken).toBe(initialStandalone.instanceToken);
      expect(standaloneAfter.inMemoryCounter).toBe(777);
      expect(standaloneAfter.controllerScript).toBeNull();
      expect(standaloneAfter.registrationScript).toBe(`${appServer.origin}/sw.js?mode=router`);
      expect(standaloneAfter.cacheNames).toEqual([]);
      expect(standaloneAfter.receivedUrls).toHaveLength(1);
      expect(standaloneAfter.receivedUrls[0]?.url).toBe(targetUrl);

      const embedState = await embedFrame!.evaluate(() => ({
        receivedUrls: window.__launchTestState?.receivedUrls ?? [],
        swMessages: window.__launchTestState?.swMessages ?? [],
      }));
      expect(embedState.receivedUrls).toEqual([]);
      expect(embedState.swMessages).toEqual([]);

      expect(listOpenStandalonePages(context, appServer.origin)).toHaveLength(1);
    });
  });

  test("场景 3：特殊字符 URL 无损传递（含 /launch 路径重写）与恶意 URL 拦截", async ({ browserSession, round }) => {
    await withCrossSiteTestEnv(browserSession, round, async ({ appServer, hostServer, context }) => {
      const observedDialogs: string[] = [];
      context.on("page", (newPage) => {
        newPage.on("dialog", (dialog) => {
          observedDialogs.push(dialog.message());
          void dialog.dismiss();
        });
      });

      const hostPage = await context.newPage();
      await hostPage.goto(hostServer.origin);

      // 1. 恶意 URL 在真实 /launch/ 页面必须立即拦截为 FAILED，不注册 SW 且不跳转 Standalone。
      for (const maliciousUrl of ["javascript:alert(1)", "data:text/html,<script>alert(1)</script>"]) {
        const maliciousLaunchUrl = `${appServer.origin}/launch/#url=${encodeURIComponent(maliciousUrl)}`;
        const blockedPage = await openLaunchLinkFromHost(context, hostPage, maliciousLaunchUrl);

        await expect(blockedPage.locator(".launch-bridge-card")).toHaveAttribute("data-launch-state", "FAILED");
        await expect(blockedPage.locator("#launch-status")).toHaveText("链接无效，无法打开目标内容。");

        const blockedSnapshot = await blockedPage.evaluate(async () => ({
          pathname: window.location.pathname,
          registration: (await navigator.serviceWorker.getRegistration("/")) ?? null,
          cacheNames: await caches.keys(),
        }));
        expect(blockedSnapshot.pathname).toBe("/launch/");
        expect(blockedSnapshot.registration).toBeNull();
        expect(blockedSnapshot.cacheNames).toEqual([]);
        await blockedPage.close();
      }

      expect(observedDialogs).toEqual([]);

      // 2. 特殊字符 URL（query + '+' + '%2B' + Unicode + fragment）通过无斜杠 /launch 重写冷启动无损传递。
      const specialColdUrl = "https://bp.example.com/蓝图/详情?name=a+b%2B1&tag=工业+系统#section+2/节点";
      const rewriteLaunchUrl = buildLaunchBridgeUrl(specialColdUrl, {
        baseUrl: appServer.origin,
        launchPath: "/launch",
      });
      expect(rewriteLaunchUrl.startsWith(`${appServer.origin}/launch#url=`)).toBe(true);

      const standalonePage = await openLaunchLinkFromHost(context, hostPage, rewriteLaunchUrl);
      await standalonePage.waitForURL((url) => url.origin === appServer.origin && url.pathname === "/");
      await standalonePage.waitForFunction(() => (window.__launchTestState?.receivedUrls.length ?? 0) === 1);

      const firstReceived = await standalonePage.evaluate(
        () => window.__launchTestState?.receivedUrls[0]?.url ?? null,
      );
      expect(firstReceived).toBe(specialColdUrl);

      // 3. 再次投递含特殊字符的 URL 到既有 Standalone 实例，验证实时路由通道同样无损。
      const specialReuseUrl = "https://bp.example.com/方案+B?ratio=3%2B1&lang=中文#锚点+9/末尾";
      const reuseLaunchUrl = buildLaunchBridgeUrl(specialReuseUrl, {
        baseUrl: appServer.origin,
      });
      const reuseBridgePage = await openLaunchLinkFromHost(context, hostPage, reuseLaunchUrl);

      await standalonePage.waitForFunction(
        () => (window.__launchTestState?.receivedUrls.length ?? 0) === 2,
      );
      const secondReceived = await standalonePage.evaluate(
        () => window.__launchTestState?.receivedUrls[1]?.url ?? null,
      );
      expect(secondReceived).toBe(specialReuseUrl);

      if (!reuseBridgePage.isClosed()) {
        await reuseBridgePage.close();
      }

      // 4. 在已有 Standalone 实例时投递恶意 URL，同样被 /launch/ 拦截且不触发 Standalone 接收。
      const secondMaliciousUrl = `${appServer.origin}/launch/#url=${encodeURIComponent("javascript:alert(2)")}`;
      const secondBlockedPage = await openLaunchLinkFromHost(context, hostPage, secondMaliciousUrl);
      await expect(secondBlockedPage.locator(".launch-bridge-card")).toHaveAttribute("data-launch-state", "FAILED");
      const totalDeliveredAfterBlocked = await standalonePage.evaluate(
        () => window.__launchTestState?.receivedUrls.length ?? -1,
      );
      expect(totalDeliveredAfterBlocked).toBe(2);
      expect(observedDialogs).toEqual([]);
    });
  });

  // AI-REMOVED 2026-12-07:
  // Reason: 更新场景 4 以匹配新版 Launch Bridge 交互契约（移除聚焦按钮、仅保留「关闭此页面」、展示动态回传 pageTitle 指引、禁止使用 page.bringToFront()），并补充场景 5 多主题×多语言×三 Screen Profile 布局验证。
  // Trigger: Launch 页面分阶段 ACK 交互与移除已知无效聚焦按钮改版。
  // Evidence: launch-bridge-view.ts 与 launch-bridge-i18n.ts 已移除「切换至应用」按钮并接入 targetTabMessage。
  // Replacement: 下方更新后的场景 4 与新增的场景 5
  // Risk: Low
  // Human Review: Required
  //
  // Original code:
  //   test("场景 4：多 Standalone 实例时仅向单个目标投递，聚焦失败保留实例并展示重试入口与降级文案", async ({ browserSession, round }) => {
  //     await withCrossSiteTestEnv(browserSession, round, async ({ appServer, hostServer, context }) => {
  //       const standaloneOne = await context.newPage();
  //       await standaloneOne.goto(`${appServer.origin}/?instance=1`);
  //       const tokenOne = (await waitForTestPageReady(standaloneOne)).instanceToken;
  //
  //       await standaloneOne.waitForTimeout(40);
  //
  //       const standaloneTwo = await context.newPage();
  //       await standaloneTwo.goto(`${appServer.origin}/?instance=2`);
  //       const tokenTwo = (await waitForTestPageReady(standaloneTwo)).instanceToken;
  //       await standaloneTwo.bringToFront();
  //
  //       const hostPage = await context.newPage();
  //       await hostPage.goto(hostServer.origin);
  //
  //       const targetUrl = "https://bp.example.com/multi-instance/target?slot=2";
  //       const launchUrl = buildLaunchBridgeUrl(targetUrl, {
  //         baseUrl: appServer.origin,
  //       });
  //
  //       const launchPage = await openLaunchFromHost(context, hostPage, launchUrl);
  //
  //       await expect(launchPage.locator(".launch-bridge-card")).toHaveAttribute("data-launch-state", "COMPLETED");
  //       await expect(launchPage.locator(".launch-bridge-card")).toHaveAttribute("data-focus-state", "failed");
  //       await expect(launchPage.locator("#launch-status")).toHaveText("内容已在已打开的应用窗口中加载。");
  //       await expect(launchPage.locator(".launch-bridge-detail")).toHaveText(
  //         "浏览器未能自动切换窗口，请点击“切换至应用”重试或手动切换到应用标签页。",
  //       );
  //       await expect(launchPage.getByRole("button", { name: "切换至应用", exact: true })).toBeVisible();
  //       await expect(launchPage.getByRole("button", { name: "关闭页面", exact: true })).toBeVisible();
  //
  //       const stateOne = await standaloneOne.evaluate(() => ({
  //         instanceToken: window.__launchTestState?.instanceToken ?? null,
  //         receivedUrls: window.__launchTestState?.receivedUrls ?? [],
  //       }));
  //       const stateTwo = await standaloneTwo.evaluate(() => ({
  //         instanceToken: window.__launchTestState?.instanceToken ?? null,
  //         receivedUrls: window.__launchTestState?.receivedUrls ?? [],
  //       }));
  //
  //       // 保持已有实例不刷新，且两个实例中仅单个目标收到本次投递。
  //       expect(stateOne.instanceToken).toBe(tokenOne);
  //       expect(stateTwo.instanceToken).toBe(tokenTwo);
  //       expect(stateOne.receivedUrls.length + stateTwo.receivedUrls.length).toBe(1);
  //       expect(stateTwo.receivedUrls.map((entry) => entry.url)).toEqual([targetUrl]);
  //       expect(stateOne.receivedUrls).toEqual([]);
  //
  //       // 未新建重复 Standalone 标签页。
  //       expect(listOpenStandalonePages(context, appServer.origin)).toHaveLength(2);
  //
  //       // 点击“切换至应用”按钮触发 RETRY_FOCUS，聚焦仍失败时保持降级文案与按钮不新建标签页。
  //       await launchPage.getByRole("button", { name: "切换至应用", exact: true }).click();
  //       await expect(launchPage.getByRole("button", { name: "切换至应用", exact: true })).toBeEnabled();
  //       await expect(launchPage.locator(".launch-bridge-card")).toHaveAttribute("data-focus-state", "failed");
  //       await expect(launchPage.locator(".launch-bridge-detail")).toHaveText(
  //         "浏览器未能自动切换窗口，请点击“切换至应用”重试或手动切换到应用标签页。",
  //       );
  //       expect(listOpenStandalonePages(context, appServer.origin)).toHaveLength(2);
  //     });
  //   });
  test("场景 4：多 Standalone 实例时仅向单个目标投递，回传动态 pageTitle 指引且不渲染聚焦按钮（仅保留关闭此页面）", async ({ browserSession, round }) => {
    await withCrossSiteTestEnv(browserSession, round, async ({ appServer, hostServer, context }) => {
      const standaloneOne = await context.newPage();
      await standaloneOne.goto(`${appServer.origin}/?instance=1`);
      const tokenOne = (await waitForTestPageReady(standaloneOne)).instanceToken;
      await standaloneOne.evaluate(() => {
        document.title = "空闲仿真器实例 1 - 终末地工业系统仿真器";
      });

      await standaloneOne.waitForTimeout(50);

      const standaloneTwo = await context.newPage();
      await standaloneTwo.goto(`${appServer.origin}/?instance=2`);
      const tokenTwo = (await waitForTestPageReady(standaloneTwo)).instanceToken;
      const expectedTargetTitle = "🔔 待保存蓝图 - 终末地工业系统仿真器";
      await standaloneTwo.evaluate((title) => {
        document.title = title;
      }, expectedTargetTitle);

      // 使用无 iframe 的第三方宿主（通过 openInStandalone 触发）发起跨站启动，不使用 bringToFront 或 CDP。
      const hostPage = await context.newPage();
      await hostPage.goto(`${hostServer.origin}/helper`);
      await expect(hostPage.locator("iframe")).toHaveCount(0);

      const targetUrl = "https://bp.example.com/multi-instance/target?slot=2";
      const launchPage = await openLaunchViaHelperFromHost(context, hostPage, targetUrl);

      const card = launchPage.locator(".launch-bridge-card");
      await expect(card).toHaveAttribute("data-launch-state", "COMPLETED");
      await expect(card).toHaveAttribute("data-focus-state", "failed");
      await expect(card).toHaveAttribute("data-accepted", "true");
      await expect(card).toHaveAttribute("data-handled", "true");
      await expect(launchPage.locator(".launch-bridge-eyebrow")).toHaveText("终末地工业系统仿真器");
      await expect(card.locator("h1")).toHaveText("蓝图已发送至仿真器");
      await expect(launchPage.locator("#launch-status")).toHaveText("蓝图已准备就绪，请切换至仿真器完成保存。");
      await expect(launchPage.locator(".launch-bridge-detail")).toHaveText(
        "已在您之前打开的仿真器中弹出蓝图保存对话框，请切换至该标签页完成保存。",
      );
      await expect(launchPage.locator(".launch-bridge-target-hint")).toHaveText(
        `请切换至标题为「${expectedTargetTitle}」的标签页。`,
      );

      // 断言不存在任何聚焦按钮，仅存在「关闭此页面」按钮。
      await expect(launchPage.getByRole("button", { name: "切换至应用" })).toHaveCount(0);
      await expect(launchPage.locator("button")).toHaveCount(1);
      const closeButton = launchPage.getByRole("button", { name: "关闭此页面", exact: true });
      await expect(closeButton).toBeVisible();

      const stateOne = await standaloneOne.evaluate(() => ({
        instanceToken: window.__launchTestState?.instanceToken ?? null,
        receivedUrls: window.__launchTestState?.receivedUrls ?? [],
      }));
      const stateTwo = await standaloneTwo.evaluate(() => ({
        instanceToken: window.__launchTestState?.instanceToken ?? null,
        receivedUrls: window.__launchTestState?.receivedUrls ?? [],
      }));

      // 保持已有实例不刷新，且两个实例中仅单个目标收到本次投递。
      expect(stateOne.instanceToken).toBe(tokenOne);
      expect(stateTwo.instanceToken).toBe(tokenTwo);
      expect(stateOne.receivedUrls.length + stateTwo.receivedUrls.length).toBe(1);
      expect(stateTwo.receivedUrls.map((entry) => entry.url)).toEqual([targetUrl]);
      expect(stateOne.receivedUrls).toEqual([]);

      // 未新建重复 Standalone 标签页。
      expect(listOpenStandalonePages(context, appServer.origin)).toHaveLength(2);

      // 点击「关闭此页面」按钮后，要么关闭当前页，要么进入 closeBlocked 提示，且绝不新建重复标签页。
      await closeButton.click();
      await expect.poll(async () => {
        if (launchPage.isClosed()) {
          return "closed";
        }
        return card.getAttribute("data-close-blocked").catch(() => "closed");
      }).toMatch(/^(true|closed)$/);
      if (!launchPage.isClosed()) {
        await expect(launchPage.locator(".launch-bridge-close-hint")).toHaveText(
          "浏览器限制了自动关闭，请手动关闭当前标签页。",
        );
      }
      expect(listOpenStandalonePages(context, appServer.origin)).toHaveLength(2);
    });
  });

  test("场景 5：真实 dist/launch/index.html 在深/浅色主题与中/英文下跨三 Screen Profile 渲染无横向溢出且主卡片完整可见", async ({ browserSession, round }) => {
    interface ThemeLocaleVariant {
      readonly themeId: "ayu-light" | "ayu-dark";
      readonly locale: "zh-CN" | "en-US";
      readonly standaloneTitle: string;
      readonly expectedHeading: string;
      readonly expectedStatus: string;
      readonly expectedTargetHint: string;
      readonly expectedCloseButton: string;
      readonly expectedBgRgb: string;
      readonly expectedColorScheme: "light" | "dark";
    }

    const variants: readonly ThemeLocaleVariant[] = [
      {
        themeId: "ayu-light",
        locale: "zh-CN",
        standaloneTitle: "🔔 待保存蓝图 - 终末地工业系统仿真器",
        expectedHeading: "蓝图已发送至仿真器",
        expectedStatus: "蓝图已准备就绪，请切换至仿真器完成保存。",
        expectedTargetHint: "请切换至标题为「🔔 待保存蓝图 - 终末地工业系统仿真器」的标签页。",
        expectedCloseButton: "关闭此页面",
        expectedBgRgb: "rgb(245, 247, 250)",
        expectedColorScheme: "light",
      },
      {
        themeId: "ayu-dark",
        locale: "zh-CN",
        standaloneTitle: "🔔 待保存蓝图 - 终末地工业系统仿真器",
        expectedHeading: "蓝图已发送至仿真器",
        expectedStatus: "蓝图已准备就绪，请切换至仿真器完成保存。",
        expectedTargetHint: "请切换至标题为「🔔 待保存蓝图 - 终末地工业系统仿真器」的标签页。",
        expectedCloseButton: "关闭此页面",
        expectedBgRgb: "rgb(15, 20, 25)",
        expectedColorScheme: "dark",
      },
      {
        themeId: "ayu-light",
        locale: "en-US",
        standaloneTitle: "🔔 Pending Blueprint - Endfield Industrial System Simulator",
        expectedHeading: "Blueprint Sent to Simulator",
        expectedStatus: "The blueprint is ready. Please switch to the simulator to save it.",
        expectedTargetHint: 'Please switch to the tab titled "🔔 Pending Blueprint - Endfield Industrial System Simulator".',
        expectedCloseButton: "Close This Page",
        expectedBgRgb: "rgb(245, 247, 250)",
        expectedColorScheme: "light",
      },
      {
        themeId: "ayu-dark",
        locale: "en-US",
        standaloneTitle: "🔔 Pending Blueprint - Endfield Industrial System Simulator",
        expectedHeading: "Blueprint Sent to Simulator",
        expectedStatus: "The blueprint is ready. Please switch to the simulator to save it.",
        expectedTargetHint: 'Please switch to the tab titled "🔔 Pending Blueprint - Endfield Industrial System Simulator".',
        expectedCloseButton: "Close This Page",
        expectedBgRgb: "rgb(15, 20, 25)",
        expectedColorScheme: "dark",
      },
    ];

    await mkdir(LAYOUT_SCREENSHOT_DIR, { recursive: true });

    await withCrossSiteServers(round, async ({ appServer, hostServer }) => {
      for (const profile of SCREEN_PROFILES) {
        const context = await browserSession.profile(profile);
        const pageErrors: string[] = [];
        const consoleErrors: string[] = [];
        context.on("page", (page) => {
          page.on("pageerror", (error) => {
            pageErrors.push(error.stack ?? error.message);
          });
          page.on("console", (message) => {
            if (message.type() === "error") {
              consoleErrors.push(message.text());
            }
          });
        });

        try {
          const standalonePage = await context.newPage();
          await standalonePage.goto(`${appServer.origin}/`);
          await waitForTestPageReady(standalonePage);

          const hostPage = await context.newPage();
          await hostPage.goto(hostServer.origin);

          for (const variant of variants) {
            await standalonePage.evaluate(({ themeId, locale, title }) => {
              localStorage.setItem("v3-app-settings", JSON.stringify({ themeId, locale }));
              document.title = title;
            }, {
              themeId: variant.themeId,
              locale: variant.locale,
              title: variant.standaloneTitle,
            });

            const targetUrl = `https://bp.example.com/layout-audit?profile=${profile.name}&theme=${variant.themeId}&locale=${variant.locale}`;
            const launchUrl = buildLaunchBridgeUrl(targetUrl, {
              baseUrl: appServer.origin,
            });
            const launchPage = await openLaunchLinkFromHost(context, hostPage, launchUrl);

            const card = launchPage.locator(".launch-bridge-card");
            await expect(card).toHaveAttribute("data-launch-state", "COMPLETED");
            await expect(card).toHaveAttribute("data-handled", "true");
            await expect(card.locator("h1")).toHaveText(variant.expectedHeading);
            await expect(launchPage.locator("#launch-status")).toHaveText(variant.expectedStatus);
            await expect(launchPage.locator(".launch-bridge-target-hint")).toHaveText(variant.expectedTargetHint);
            await expect(launchPage.locator("button")).toHaveCount(1);
            await expect(launchPage.getByRole("button", { name: variant.expectedCloseButton, exact: true })).toBeVisible();

            const metrics = await launchPage.evaluate(() => {
              const root = document.documentElement;
              const body = document.body;
              const cardEl = document.querySelector(".launch-bridge-card");
              const rect = cardEl?.getBoundingClientRect() ?? null;
              return {
                themeAttr: root.dataset.appTheme ?? null,
                langAttr: root.lang,
                colorScheme: root.style.colorScheme,
                bodyBgRgb: getComputedStyle(body).backgroundColor,
                innerWidth: window.innerWidth,
                innerHeight: window.innerHeight,
                docScrollWidth: root.scrollWidth,
                docClientWidth: root.clientWidth,
                bodyScrollWidth: body.scrollWidth,
                bodyClientWidth: body.clientWidth,
                cardRect: rect === null ? null : {
                  left: rect.left,
                  top: rect.top,
                  right: rect.right,
                  bottom: rect.bottom,
                  width: rect.width,
                  height: rect.height,
                },
              };
            });

            expect(metrics.themeAttr).toBe(variant.themeId);
            expect(metrics.langAttr).toBe(variant.locale);
            expect(metrics.colorScheme).toBe(variant.expectedColorScheme);
            expect(metrics.bodyBgRgb).toBe(variant.expectedBgRgb);
            expect(metrics.innerWidth).toBe(profile.width);
            expect(metrics.innerHeight).toBe(profile.height);
            expect(metrics.docScrollWidth).toBeLessThanOrEqual(metrics.docClientWidth);
            expect(metrics.bodyScrollWidth).toBeLessThanOrEqual(metrics.bodyClientWidth);
            await expect(card).toBeVisible();
            expect(metrics.cardRect).not.toBeNull();
            expect(metrics.cardRect!.width).toBeGreaterThan(0);
            expect(metrics.cardRect!.height).toBeGreaterThan(0);
            expect(metrics.cardRect!.left).toBeGreaterThanOrEqual(0);
            expect(metrics.cardRect!.right).toBeLessThanOrEqual(metrics.innerWidth);
            expect(metrics.cardRect!.top).toBeGreaterThanOrEqual(0);
            expect(metrics.cardRect!.bottom).toBeLessThanOrEqual(metrics.innerHeight);

            await launchPage.screenshot({
              path: resolve(LAYOUT_SCREENSHOT_DIR, `${profile.name}-${variant.themeId}-${variant.locale}.png`),
            });

            if (!launchPage.isClosed()) {
              await launchPage.close();
            }
          }

          expect(pageErrors).toEqual([]);
          expect(consoleErrors).toEqual([]);
        } finally {
          await browserSession.closeContext(context);
        }
      }
    });
  });
});
