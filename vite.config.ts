import { createHash } from "node:crypto";
import { cpSync, existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import { fileURLToPath, URL } from "node:url";
import Icons from "unplugin-icons/vite";
import { VitePWA } from "vite-plugin-pwa";

const PWA_MAX_CACHE_FILE_BYTES = 50 * 1024 * 1024;
let PWA_DIST_DIRECTORY = fileURLToPath(new URL("./dist/", import.meta.url));
const APP_VERSION_CACHE_KEY = encodeURIComponent(process.env.VITE_APP_VERSION?.trim() || "dev");
const PUBLIC_BASE_PATH = process.env.VITE_PUBLIC_BASE_PATH?.trim() || "./";
const PRIVATE_REGISTRY_DIRECTORY = "private-registry";
const BLUEPRINT_TEST_ENVIRONMENT = process.env.BLUEPRINT_TEST_NODE === "1"
  ? { environment: "node" }
  : {};
const GAME_BLUEPRINT_MODULE = "game-blueprint.js";
const GAME_BLUEPRINT_ENTRY = fileURLToPath(new URL("./game-blueprint.ts", import.meta.url));
const OLD_DAM_FIXTURE_ROUTE = "/fixtures/old-dam/";
const OLD_DAM_FIXTURE_DIRECTORY = fileURLToPath(new URL("./.temp/.official_bp/", import.meta.url));
const OLD_DAM_FIXTURE_LAYOUT = fileURLToPath(new URL(
  "./.docs/stages/stage3/requirements/assets/REQ-003/old-dam-embed.json",
  import.meta.url,
));
const OLD_DAM_FIXTURE_FILES = new Set([
  "终版旧水坝 1.json",
  "终版旧水坝 2.json",
  "终版旧水坝 3.json",
  "终版旧水坝 4.json",
]);

interface WorkboxManifestEntryWithSize {
  readonly integrity?: string;
  readonly revision: string | null;
  readonly size: number;
  readonly url: string;
}

interface IndustrialPlannerPrecacheManifestEntry extends WorkboxManifestEntryWithSize {
  readonly bytes: number;
  readonly sha256: string;
}

async function createIndustrialPlannerPrecacheManifestEntry(
  entry: WorkboxManifestEntryWithSize,
): Promise<IndustrialPlannerPrecacheManifestEntry> {
  const fileBuffer = await readFile(resolvePrecacheFilePath(entry.url));

  return {
    integrity: entry.integrity,
    revision: entry.revision,
    size: entry.size,
    bytes: fileBuffer.byteLength,
    sha256: createHash("sha256").update(fileBuffer).digest("hex"),
    url: entry.url,
  };
}

function resolvePrecacheFilePath(entryUrl: string): string {
  const url = new URL(entryUrl, "https://industrial-planner.local/");
  const relativeFilePath = decodeURIComponent(url.pathname.replace(/^\/+/, ""));
  const filePath = resolve(PWA_DIST_DIRECTORY, relativeFilePath);
  const pathInsideDist = relative(PWA_DIST_DIRECTORY, filePath);

  if (pathInsideDist.startsWith("..") || isAbsolute(pathInsideDist)) {
    throw new Error(`Invalid PWA precache path: ${entryUrl}`);
  }

  return filePath;
}

function rewriteOAuthCallbackPath(requestUrl: string | undefined): string | undefined {
  return requestUrl?.replace(
    /^\/(auth|oauth)\/callback(?=\?|$)/u,
    "/$1/callback/",
  );
}

function rewriteLaunchPath(requestUrl: string | undefined): string | undefined {
  return requestUrl?.replace(
    /^\/launch(?=\?|$)/u,
    "/launch/",
  );
}

export default defineConfig({
  base: PUBLIC_BASE_PATH,
  define: {
    "import.meta.env.VITE_APP_VERSION_CACHE_KEY": JSON.stringify(APP_VERSION_CACHE_KEY),
  },
  build: {
    chunkSizeWarningLimit: 4096,
    copyPublicDir: false,
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("./index.html", import.meta.url)),
        blueprintExport: fileURLToPath(new URL("./blueprint-export.html", import.meta.url)),
        yituliuOAuthCallback: fileURLToPath(new URL("./oauth/callback/index.html", import.meta.url)),
        oauthCallback: fileURLToPath(
          new URL("./auth/callback/index.html", import.meta.url),
        ),
        launch: fileURLToPath(new URL("./launch/index.html", import.meta.url)),
      },
    },
  },
  plugins: [
    {
      name: "app-styles-after-initial-status",
      apply: "build",
      transformIndexHtml: {
        order: "post",
        handler(html, { path }) {
          const target = "<!-- app-entry-styles -->";
          if (path !== "/index.html" || !html.includes(target)) return;

          const links: string[] = [];
          const stylesheet = /\srel\s*=\s*(?:"stylesheet"|'stylesheet'|stylesheet(?=\s|\/?>))/iu;
          const withoutEntryStyles = html.replace(/<head\b[^>]*>[\s\S]*?<\/head>/iu, head =>
            head.replace(/<link\b[^>]*>/giu, link => {
              if (!stylesheet.test(link)) return link;
              links.push(link);
              return "";
            }));
          // 保留普通 stylesheet 的加载语义，先让浏览器解析并绘制嵌入状态。
          return withoutEntryStyles.replace(target, () => links.join("\n    "));
        },
      },
    },
    {
      name: "game-blueprint-module-build",
      apply: "build",
      buildStart() {
        this.emitFile({
          type: "chunk",
          id: GAME_BLUEPRINT_ENTRY,
          fileName: GAME_BLUEPRINT_MODULE,
          preserveSignature: "strict",
        });
      },
    },
    {
      name: "game-blueprint-module-dev",
      apply: "serve",
      configureServer(server) {
        const base = server.config.base;
        server.middlewares.use((request, _response, next) => {
          if (request.url?.split("?", 1)[0] === `${base}${GAME_BLUEPRINT_MODULE}`) {
            request.url = request.url.replace(GAME_BLUEPRINT_MODULE, "game-blueprint.ts");
          }
          next();
        });
      },
    },
    {
      name: "old-dam-fixtures-dev",
      apply: (_config, environment) => environment.command === "serve" && environment.mode === "development",
      configureServer(server) {
        server.middlewares.use(async (request, response, next) => {
          const pathname = request.url?.split("?", 1)[0];
          if (pathname === undefined || !pathname.startsWith(OLD_DAM_FIXTURE_ROUTE)) {
            next();
            return;
          }
          if (request.method !== "GET" && request.method !== "HEAD") {
            response.statusCode = 405;
            response.setHeader("Allow", "GET, HEAD");
            response.end();
            return;
          }

          try {
            const name = decodeURIComponent(pathname.slice(OLD_DAM_FIXTURE_ROUTE.length));
            if (name === "") {
              const layout = JSON.parse(await readFile(OLD_DAM_FIXTURE_LAYOUT, "utf8"));
              const params = new URLSearchParams({
                embed: JSON.stringify(layout),
                baseId: "wuling_old_dam_construction_site",
              });
              response.writeHead(302, { Location: `${server.config.base}?${params}` }).end();
              return;
            }

            if (OLD_DAM_FIXTURE_FILES.has(name)) {
              const entries = await readdir(OLD_DAM_FIXTURE_DIRECTORY, { withFileTypes: true });
              const matches = entries.filter(entry => entry.isFile() && entry.name.endsWith(`-${name}`));
              const file = matches[0];
              if (matches.length > 1 || !file) {
                response.writeHead(matches.length > 1 ? 409 : 404, {
                  "Content-Type": "text/plain; charset=utf-8",
                }).end(file ? `存在多份同名样本：${name}` : `未找到样本：${name}`);
                return;
              }
              const bytes = await readFile(resolve(OLD_DAM_FIXTURE_DIRECTORY, file.name));
              response.setHeader("Content-Type", "application/json; charset=utf-8");
              response.setHeader("Content-Length", bytes.length);
              response.setHeader("Cache-Control", "no-store");
              response.end(request.method === "HEAD" ? undefined : bytes);
              return;
            }
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") {
              response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" })
                .end("旧水坝验收样本或清单尚未就绪。");
              return;
            }
            if (!(error instanceof URIError)) {
              next(error);
              return;
            }
          }

          response.statusCode = 404;
          response.end();
        });
      },
    },
    {
      name: "copy-public-assets-for-build",
      apply: "build",
      generateBundle(outputOptions, _bundle, isWrite) {
        const { publicDir, root } = this.environment.config;
        if (!isWrite || !publicDir || !existsSync(publicDir) || !outputOptions.dir) {
          return;
        }

        const outputDir = resolve(root, outputOptions.dir);
        const privateSource = resolve(publicDir, PRIVATE_REGISTRY_DIRECTORY);
        if (existsSync(resolve(outputDir, PRIVATE_REGISTRY_DIRECTORY))) {
          this.error(`Build output already contains ${PRIVATE_REGISTRY_DIRECTORY}. Use a clean output directory.`);
        }

        // Vite 已清理输出目录，此时复制静态资源，随后写入打包输出并生成 PWA 预缓存。
        cpSync(publicDir, outputDir, {
          recursive: true,
          dereference: true,
          filter: (source) => source !== privateSource,
        });
      },
    },
    {
      name: "pwa-output-directory",
      configResolved(config) {
        PWA_DIST_DIRECTORY = resolve(config.root, config.build.outDir);
      },
    },
    {
      name: "oauth-callback-path-rewrite",
      configureServer(server) {
        server.middlewares.use((request, _response, next) => {
          request.url = rewriteLaunchPath(rewriteOAuthCallbackPath(request.url));
          next();
        });
      },
      configurePreviewServer(server) {
        server.middlewares.use((request, _response, next) => {
          request.url = rewriteLaunchPath(rewriteOAuthCallbackPath(request.url));
          next();
        });
      },
    },
    react(),
    Icons({
      compiler: "jsx",
      jsx: "react",
    }),
    VitePWA({
      strategies: "injectManifest",
      srcDir: "src/app/pwa",
      filename: "sw.ts",
      injectRegister: false,
      registerType: "prompt",
      scope: "./",
      manifestFilename: "manifest.webmanifest",
      includeAssets: ["pwa-icon.svg", "pwa-icon-192.webp", "pwa-icon-512.webp"],
      manifest: {
        name: "集成工业仿真",
        short_name: "工业仿真",
        description: "离线可用的工业规划与仿真工具",
        lang: "zh-CN",
        start_url: ".",
        scope: ".",
        display: "standalone",
        background_color: "#15231f",
        theme_color: "#15231f",
        icons: [
          {
            src: "pwa-icon-192.webp",
            sizes: "192x192",
            type: "image/webp",
            purpose: "any maskable",
          },
          {
            src: "pwa-icon-512.webp",
            sizes: "512x512",
            type: "image/webp",
            purpose: "any maskable",
          },
          {
            src: "pwa-icon.svg",
            sizes: "any",
            type: "image/svg+xml",
            purpose: "any",
          },
        ],
      },
      injectManifest: {
        // 高度与物流数值图均使用原始 RGBA；动画目录中的数据图随既有动画分区离线下载。
        globPatterns: ["**/*.{js,css,html,webp,svg,json,webmanifest,md,mp3}", "3d-top-view/**/*.rgba.bin"],
        globIgnores: [
          "**/sw.js",
          "**/workbox-*.js",
          `${PRIVATE_REGISTRY_DIRECTORY}/**`,
          // AI-REMOVED 2026-06-29:
          // Reason: 安装型离线包需要覆盖 changelog 图片，否则离线打开更新记录会缺图。
          // Trigger: 用户要求不做实时缓存，而是安装后真正离线可用。
          // Evidence: public/changelog 下存在图片资源；旧 globIgnores 会让这些资源永远不进入预缓存。
          // Replacement: globPatterns 已覆盖 gif/png/jpg/jpeg/webp/svg，SW 统一 cache-first。
          // AI-CORRECTION 2026-08-31: public 发布位图已统一为 WebP，当前 globPatterns 仅需覆盖 webp/svg 图片格式。
          // Risk: 离线包体积增加；通过哈希复用和并发下载降低更新成本。
          // Human Review: Required
          //
          // Original code:
          // "changelog/**/*.{png,jpg,jpeg,webp,svg,gif}",
        ],
        maximumFileSizeToCacheInBytes: PWA_MAX_CACHE_FILE_BYTES,
        manifestTransforms: [
          async (entries) => ({
            manifest: await Promise.all(entries.map(createIndustrialPlannerPrecacheManifestEntry)),
            warnings: [],
          }),
        ],
      },
    }),
    {
      name: "oauth-callback-manifest-path",
      enforce: "post",
      transformIndexHtml: {
        order: "post",
        handler(html) {
          if (!html.includes('id="oauth-callback-root"')) {
            return html;
          }
          return html.replace(
            'href="./manifest.webmanifest"',
            'href="../../manifest.webmanifest"',
          );
        },
      },
    },
    {
      name: "launch-manifest-path",
      enforce: "post",
      transformIndexHtml: {
        order: "post",
        handler(html) {
          if (!html.includes('id="launch-bridge-root"')) {
            return html;
          }
          return html.replace(
            'href="./manifest.webmanifest"',
            'href="../manifest.webmanifest"',
          );
        },
      },
    },
  ],
  server: {
    allowedHosts: [".hsyhhssyy.net"],
    fs: {
      deny: [".env", ".env.*", "*.{crt,pem}", "**/.git/**", "**/.temp/.official_bp/**"],
    },
    watch: {
      // .temp 为临时目录；.docs 文档、.omo 会话数据、Playwright 中间产物和 dist 构建输出均不参与模块图，监听只会白耗 inotify 句柄。
      ignored: [
        "**/.temp/**",
        "**/.docs/**",
        "**/.omo/**",
        "**/.playwright/**",
        "**/.playwright-cli/**",
        "**/dist/**",
      ],
    },
  },
  preview: {
    allowedHosts: [".hsyhhssyy.net"],
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  test: {
    // 全局配置（reporter、coverage 等放这里）
    environment: "jsdom",
    globals: true,
    setupFiles: [],

    projects: [
      {
        // 常规测试，继承根配置，默认并行
        extends: true,
        test: {
          name: "normal",
          include: ["src/tests/**/*.test.ts", "src/tests/**/*.test.tsx"],
          // AI-REMOVED 2026-09-15:
          // Reason: 用户要求分析慢测试，不修改 Vitest 并发限制。
          // Trigger: 用户明确要求不要修改并发限制。
          // Evidence: maxWorkers=4 仅用于验证资源争用假设，不能作为最终修复方案。
          // Replacement: None；本次 profiling 保持 Vitest 默认并发策略。
          // Risk: Low；恢复默认并发后，原有资源争用超时会继续暴露。
          // Human Review: Required
          //
          // Original code:
          // // 常规测试包含 Sharp 素材解码与长耗时仿真，限制 worker 数避免资源争用触发默认超时。
          // maxWorkers: 4,
          // AI-CORRECTION 2026-09-16: 用户确认将 normal project 正式限制为 4 个 worker，避免资源争用触发批量超时。
          // AI-CORRECTION 2026-10-02: 2 个 worker 对照仍触发素材测试的 10 秒超时，单 worker 下相关 49 项通过；常规测试改为串行执行。
          // AI-CORRECTION 2026-10-02: 单 worker 全量用时 689 秒且仍有 10 秒超时；改为 2 worker 与 30 秒上限，控制检查耗时和偶发 I/O 延迟。
          maxWorkers: 2,
          testTimeout: 30_000,
          exclude: [
            "src/tests/contracts/**",
            "src/tests/e2e/**",
            "src/tests/layout/**",
            "src/tests/eda/**",
            "src/tests/release/**",
            "src/tests/simulation/blueprint/**",
            "src/tests/simulation/blueprint-slow/**",
            "src/tests/blueprint-planner/batch/**",
            "src/tests/blueprint-planner/training-worker.test.ts",
            "src/tests/scripts/unpack-table-source.test.ts",
            "src/tests/scripts/browser-test-runtime.test.ts",
          ],
        },
      },
      {
        extends: true,
        test: {
          name: "contract",
          environment: "node",
          include: ["src/tests/contracts/**/*.test.ts"],
          fileParallelism: false,
          maxWorkers: 1,
          testTimeout: 180_000,
        },
      },
      {
        extends: true,
        test: {
          name: "layout",
          environment: "node",
          include: ["src/tests/layout/**/*.test.ts"],
          fileParallelism: false,
          maxWorkers: 1,
          maxConcurrency: 1,
          // 内部服务和 CLI 先触发有界超时，保留 finally 取证与清理时间，避免下一用例提前启动。
          testTimeout: 360_000,
        },
      },
      {
        extends: true,
        test: {
          name: "dev-tools",
          environment: "node",
          include: [
            "src/tests/blueprint-planner/training-worker.test.ts",
            "src/tests/scripts/unpack-table-source.test.ts",
            "src/tests/scripts/browser-test-runtime.test.ts",
          ],
          fileParallelism: false,
          maxWorkers: 1,
          maxConcurrency: 1,
          testTimeout: 30_000,
        },
      },
      // AI-REMOVED 2026-10-25:
      // Reason: 批量规划已改为独立 CLI，不再作为 Vitest 项目执行。
      // Trigger: 批处理入口迁移到 npm run eda:batch。
      // Evidence: src/scripts/run-eda.mjs 调用 src/scripts/eda/batch-command.ts；EDA 浏览器回归仍由 eda 项目运行。
      // Replacement: src/scripts/eda/batch-command.ts。
      // Risk: Low；批量规划不再由 Vitest 自动执行。Human Review: Required
      //
      // Original code:
      // {
      //   extends: true,
      //   test: {
      //     name: "eda-batch",
      //     environment: "node",
      //     include: ["src/tests/blueprint-planner/batch/**/*.test.ts"],
      //     fileParallelism: false,
      //     maxWorkers: 1,
      //     maxConcurrency: 1,
      //   },
      // },
      {
        // 2026-10-17：仅显式命令启动；真实有界面浏览器串行执行，不加入 normal/full-check。
        extends: true,
        test: {
          name: "eda",
          environment: "node",
          include: ["src/tests/eda/**/*.test.ts"],
          fileParallelism: false,
          maxWorkers: 1,
          maxConcurrency: 1,
          testTimeout: 4_200_000,
          hookTimeout: 120_000,
        },
      },
      {
        // 继承根配置的 resolve.alias、plugins 等，但独立设置 test 选项
        extends: true,
        test: {
          name: "blueprint",
          ...BLUEPRINT_TEST_ENVIRONMENT,
          include: ["src/tests/simulation/blueprint/**"],
          // 蓝图仿真测试内存密集，串行执行防止 OOM
          fileParallelism: false,
          maxConcurrency: 1,
          testTimeout: 120_000,
        },
      },
      {
        // 长耗时蓝图仿真测试，独立 project 与 blueprint 并行执行
        extends: true,
        test: {
          name: "blueprint-slow",
          ...BLUEPRINT_TEST_ENVIRONMENT,
          include: ["src/tests/simulation/blueprint-slow/**"],
          fileParallelism: false,
          maxConcurrency: 1,
          testTimeout: 1_800_000,
        },
      },
    ],
  },
});
