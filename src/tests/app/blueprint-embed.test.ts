import { getTestView } from "@/tests/helpers/app-test-workspace";
// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createAppTestHost } from "@/tests/helpers/app-test-workspace";
import { createEditorTestHost } from "@/tests/helpers/app-test-workspace";
import { createRegistryContract } from "@/registry";
import { createWorkspaceState } from "@/domain/document/workspace-state";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import { BLUEPRINT_SCHEMA_VERSION, type BlueprintDocument } from "@/domain/document/blueprint-document";
import type { WorldEntity } from "@/domain/document/world-document";
import type { ScenePresentation } from "@/domain/document/scene-view-input";
import { createScenePresentation } from "@/app/canvas";
import { createEmbedWorldDocument, decodeEmbedBlueprint, parseBlueprintEmbedOptions, loadEmbedBlueprint, loadEmbedBlueprintLayout, loadEmbedBlueprintScene, resolveEmbedBlueprintBounds, EMBED_BLUEPRINT_MAX_BYTES } from "@/app/embed/blueprint-source";
import type { EmbedBlueprintLoadProgress, EmbedLayoutPosition } from "@/app/embed/blueprint-source";
import { applyEmbedLayoutDocument, createBlueprintEmbedLayoutDrag, createBlueprintEmbedSupplySession, resolveBlueprintEmbedOptions, type BlueprintEmbedRegionControl } from "@/app/embed";
import { BLUEPRINT_EMBED_CHANNEL, createBlueprintEmbedBridge, applyBlueprintEmbedSettings } from "@/app/embed/message-bridge";
import { resolvePlacementValidations } from "@/editor/placement-validation";
import { prepareCurrentSimulationDocument } from "@/simulation/topology/document-preparation";
import { createSimulationHost } from "@/simulation/simulation-host";
import { findDarkPipeSlotLinkForEntity } from "@/shared/dark-pipe-link";
import { createWarehouseSlotLink, loadBlueprintFromFile } from "@/tests/simulation/blueprint-test-helpers";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { BlueprintEmbed, BlueprintEmbedStatus } from "@/app/shell/blueprint-embed";
import { observable } from "mobx";
import akeSitePreview from "../fixtures/blueprints/ake-site-preview.json";

const source = readFileSync("public/blueprints/getting-started-tutorial.json", "utf8");
const cleanups: Array<() => void> = [];
const layoutPage = "https://planner.example/viewer/";

function layoutOptions(layout: unknown, baseId?: string, allowMove = false) {
  const page = new URL(layoutPage);
  page.searchParams.set("embed", JSON.stringify(layout));
  if (baseId !== undefined) page.searchParams.set("baseId", baseId);
  if (allowMove) page.searchParams.set("allowMove", "1");
  return parseBlueprintEmbedOptions(page.href);
}

function serveBlueprints(files: Readonly<Record<string, unknown>>) {
  const fetch = vi.fn<typeof globalThis.fetch>((url) => {
    const filename = new URL(String(url)).pathname.split("/").at(-1)!;
    return Promise.resolve(Object.hasOwn(files, filename)
      ? new Response(JSON.stringify(files[filename]))
      : new Response(null, { status: 404 }));
  });
  vi.stubGlobal("fetch", fetch);
  return fetch;
}

function instance(blueprint: BlueprintDocument, index: number): BlueprintDocument {
  const entityOrder = blueprint.entityOrder.filter(id => id.startsWith(`embed-${index}:`));
  return { ...blueprint, entityOrder, entities: Object.fromEntries(entityOrder.map(id => [id, blueprint.entities[id]!])) };
}

function fixture(filename: string) {
  return loadBlueprintFromFile(`src/tests/fixtures/blueprints/simulation/${filename}`);
}

function partition(blueprint: BlueprintDocument, entities: WorldEntity[]): BlueprintDocument {
  return { ...blueprint, entityOrder: entities.map(entity => entity.id),
    entities: Object.fromEntries(entities.map(entity => [entity.id, entity])) };
}

afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function session(
  viewportBounds: "base" | "unbounded" | { content: import("@/domain/shared/grid").GridRect; padding: number; maxAutoZoom: number } = "base",
  placementBounds: "base" | "unbounded" = "base",
  blueprint = decodeEmbedBlueprint(JSON.parse(source)),
) {
  const workspace: WorkspaceContract = {
    state: createWorkspaceState(), registry: createRegistryContract(), app: null, editor: null,
    render: null, simulation: null, audio: null, sync: null, blueprintPlanner: null,
  };
  const initialDocument = createEmbedWorldDocument(blueprint, workspace.registry);
  const app = createAppTestHost(workspace, { mode: "embed" });
  cleanups.push(() => app.dispose());
  const editor = createEditorTestHost(workspace, { persistence: "memory", initialDocument,
    policy: placementBounds === "base" ? undefined : {
      getOperationAvailability: () => ({ supported: true, enabled: true, reason: null }),
      resolvePlacementAreaIds: () => [initialDocument.baseId],
      validateTransition: () => [],
    },
    space: placementBounds === "base" ? undefined : { areas: [{ id: initialDocument.baseId,
      bounds: { minX: null, maxX: null, minY: null, maxY: null }, outerRing: { top: 0, right: 0, bottom: 0, left: 0 } }] },
  });
  cleanups.push(() => editor.dispose());
  if (viewportBounds === "unbounded") getTestView(workspace).actions.setBoundsPolicy({ kind: "space",
    bounds: { minX: null, maxX: null, minY: null, maxY: null }, padding: 0 });
  else if (viewportBounds !== "base") getTestView(workspace).actions.setBoundsPolicy({ kind: "content", ...viewportBounds });
  await editor.internalDocuments.ready();
  await editor.internalHistory.flush();
  getTestView(editor.workspace).actions.setViewportClientRect({ left: 0, top: 0, width: 800, height: 600 });
  return { app, editor, initialDocument };
}

type EmbedDragOptions = Parameters<typeof createBlueprintEmbedLayoutDrag>[0];

function layoutDrag(scene: Awaited<ReturnType<typeof loadEmbedBlueprintScene>>,
  editor: Awaited<ReturnType<typeof session>>["editor"], {
    present = () => {}, onCommit,
  }: { present?: EmbedDragOptions["present"]; onCommit?: EmbedDragOptions["commit"] } = {}) {
  return createBlueprintEmbedLayoutDrag({
    layout: scene.layout!, initialFrame: scene,
    validatePlacement(blueprint, ids) {
      const candidate = applyEmbedLayoutDocument(editor.document.getSnapshot(), blueprint);
      const validations = resolvePlacementValidations({ document: candidate, workspace: editor.services });
      return ids.every(id => validations[id]?.canPlace === true);
    },
    present,
    commit(frame, movedIndex) {
      if (onCommit) onCommit(frame, movedIndex);
      else editor.internalDocument.setSnapshot(applyEmbedLayoutDocument(editor.document.getSnapshot(), frame.blueprint));
    },
  });
}

function layoutBridge() {
  const frame = document.createElement("iframe");
  document.body.appendChild(frame);
  cleanups.push(() => frame.remove());
  const child = frame.contentWindow!;
  const parentWindow = child.parent;
  const bridge = createBlueprintEmbedBridge(child);
  cleanups.push(() => bridge.dispose());
  const replies = vi.spyOn(parentWindow, "postMessage");
  const parentOrigin = "https://customer.example";
  const send = (payload: Record<string, unknown>, origin = parentOrigin, sender: Window = parentWindow) => {
    child.dispatchEvent(new MessageEvent("message", { source: sender, origin,
      data: { channel: BLUEPRINT_EMBED_CHANNEL, version: 1, ...payload } }));
  };
  const messages = (type: string) => replies.mock.calls.filter(([message]) => message.type === type);
  const layouts = (): Array<{ movedIndex: number | null; layout: EmbedLayoutPosition[] }> =>
    messages("layout").map(([message, origin]) => {
      expect(origin).toBe(parentOrigin);
      expect(message).toMatchObject({ channel: BLUEPRINT_EMBED_CHANNEL, version: 1 });
      return { movedIndex: message.movedIndex, layout: message.layout };
    });
  return { bridge, child, send, messages, layouts };
}

describe("蓝图嵌入输入", () => {
  it("从工作台 observable 蓝图生成独立只读文档，不携带 Proxy 或共享嵌套配置", () => {
    const blueprint = observable(decodeEmbedBlueprint(JSON.parse(source)));
    const entityId = blueprint.entityOrder[0]!;
    blueprint.entities[entityId]!.config = { nested: { value: "before" } };
    const document = createEmbedWorldDocument(blueprint, createRegistryContract());
    expect(() => structuredClone(document)).not.toThrow();
    blueprint.entities[entityId]!.config = { nested: { value: "after" } };
    expect(document.entities[entityId]!.config).toEqual({ nested: { value: "before" } });
    expect(document.entityOrder).toEqual([...blueprint.entityOrder]);
  });
  it("仅解码外层 URL，保留来源地址中的中文、百分号、空格、加号和查询参数", () => {
    const original = "https://example.org/蓝图%20测试.json?x=a+b&y=%2520&name=中文 空格";
    const url = new URL("https://planner.example/?embed=blueprint");
    url.searchParams.set("blueprintUrl", original);
    expect(parseBlueprintEmbedOptions(url.href)).toEqual({
      blueprintUrl: new URL(original).href, exportOfficial: false, view: "3d-top", animations: false, autoplay: false, showBase: true, warmupSeconds: 0,
    });
    expect(parseBlueprintEmbedOptions("https://planner.example/path/?embed=blueprint&blueprintUrl=assets%2Fa.json").blueprintUrl)
      .toBe("https://planner.example/path/assets/a.json");
    expect(parseBlueprintEmbedOptions("https://planner.example/?embed=blueprint&blueprintUrl=%2Fa.json&showBase=0").showBase).toBe(false);
  });

  it("远程清单以最终响应地址解析相对路径，设备、颜色和标签与内联清单一致", async () => {
    const registry = createRegistryContract();
    const native = fixture("belt-transport/scene-01-belt-transport-56e0e3f4.schema7.json");
    const manifestUrl = "https://planner.example/viewer/layouts/list.json";
    const redirectedUrl = "https://cdn.example/assets/scenes/list.json";
    const blueprintUrl = "https://cdn.example/assets/scenes/a%20b.json?signature=a+b";
    const entries = [
      { f: "./a%20b.json?signature=a+b", p: "-4x-8" },
      { f: "a%20b.json?signature=a+b", p: "12x4" },
    ];
    const href = new URL(layoutPage);
    href.searchParams.set("embed", "layout");
    href.searchParams.set("layoutUrl", "layouts/list.json");
    const remoteOptions = parseBlueprintEmbedOptions(href.href);
    const inlineOptions = layoutOptions(entries.map(entry => ({ ...entry, f: blueprintUrl })));
    expect(remoteOptions.layoutUrl).toBe(manifestUrl);
    const fetcher = vi.fn<typeof fetch>(url => {
      if (String(url) === manifestUrl) {
        const response = new Response(JSON.stringify(entries));
        Object.defineProperty(response, "url", { value: redirectedUrl });
        return Promise.resolve(response);
      }
      return Promise.resolve(String(url) === blueprintUrl
        ? new Response(JSON.stringify(native))
        : new Response(null, { status: 404 }));
    });
    vi.stubGlobal("fetch", fetcher);

    const signal = new AbortController().signal;
    const report = vi.fn<(progress: EmbedBlueprintLoadProgress) => void>();
    const remote = await loadEmbedBlueprintScene(remoteOptions, registry, signal, report);
    const inline = await loadEmbedBlueprintScene(inlineOptions, registry, signal);
    expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([manifestUrl, blueprintUrl, blueprintUrl]);
    expect(report.mock.calls.map(([progress]) => progress)).toEqual([
      { stage: "manifest" },
      { stage: "files", completed: 0, total: 1 },
      { stage: "files", completed: 1, total: 1 },
      { stage: "layout" },
    ]);
    expect(remote.blueprint).toEqual(inline.blueprint);
    expect(remote.regionAnnotations).toEqual(inline.regionAnnotations);
    expect(remote.regionAnnotations).toHaveLength(2);
    expect(new Set(remote.regionAnnotations.map(region => region.annotation.id)).size).toBe(2);
    expect(remote.regionAnnotations.map(region => region.annotation.name)).toEqual([native.name, native.name]);
    for (const [index, x, y] of [[1, -4, -8], [2, 12, 4]] as const) {
      expect(resolveEmbedBlueprintBounds(instance(remote.blueprint, index), registry)).toMatchObject({ x, y });
      expect(remote.regionAnnotations[index - 1]?.labelAnchor.y).toBe(y);
    }
  });

  it.each([
    "embed=layout",
    "embed=layout&layoutUrl=https%3A%2F%2Fexample.org%2Fab.json%23fragment",
    "embed=layout&layoutUrl=https%3A%2F%2Fu%3Ap%40example.org%2Fa.json",
    "embed=layout&layoutUrl=javascript%3Aalert(1)",
    "embed=layout&layoutUrl=%2Fa.json&layoutUrl=%2Fb.json",
    "embed=layout&layoutUrl=%2Flist.json&blueprintUrl=%2Fa.json",
    "embed=blueprint&blueprintUrl=%2Fa.json&layoutUrl=%2Flist.json",
    "embed=%5B%7B%22f%22%3A%22a.json%22%2C%22p%22%3A%220x0%22%7D%5D&layoutUrl=%2Flist.json",
  ])("拒绝无效或冲突的清单查询 %s", query => {
    expect(() => parseBlueprintEmbedOptions(`${layoutPage}?${query}`)).toThrow(
      expect.objectContaining({ code: "INVALID_PARAMETER" }),
    );
  });

  it.each([
    [404, "missing", "HTTP_ERROR"],
    [200, "{", "INVALID_JSON"],
    [200, "{}", "INVALID_PARAMETER"],
    [200, "[]", "INVALID_PARAMETER"],
    [200, '[{"f":"a.json","p":"4X7"}]', "INVALID_POSITION"],
    [200, '[{"f":"a.json","p":"100001x0"}]', "INVALID_POSITION"],
  ])("远程清单无效时不加载子蓝图（%s %s）", async (status, body, code) => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(new Response(body, { status }));
    vi.stubGlobal("fetch", fetcher);
    const options = parseBlueprintEmbedOptions(`${layoutPage}?embed=layout&layoutUrl=layouts%2Flist.json`);

    await expect(loadEmbedBlueprintLayout(options, createRegistryContract(), new AbortController().signal))
      .rejects.toMatchObject({ code });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("远程清单的取消和超限不会继续请求子蓝图", async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValue(new Response(new Uint8Array(EMBED_BLUEPRINT_MAX_BYTES + 1)));
    vi.stubGlobal("fetch", fetcher);
    const options = parseBlueprintEmbedOptions(`${layoutPage}?embed=layout&layoutUrl=layouts%2Flist.json`);
    const registry = createRegistryContract();
    const cancelled = new AbortController();
    cancelled.abort();

    await expect(loadEmbedBlueprintLayout(options, registry, cancelled.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(fetcher).not.toHaveBeenCalled();
    await expect(loadEmbedBlueprintLayout(options, registry, new AbortController().signal))
      .rejects.toMatchObject({ code: "BLUEPRINT_TOO_LARGE" });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it("清单默认关闭 showRegion，支持 0/1 切换并保留在远程清单解析结果中；单图忽略 showRegion", async () => {
    const native = fixture("belt-transport/scene-01-belt-transport-56e0e3f4.schema7.json");
    const entries = [{ f: "a.json", p: "-4x8" }];
    serveBlueprints({ "a.json": native, "list.json": entries });

    const singleDefault = parseBlueprintEmbedOptions(`${layoutPage}?embed=blueprint&blueprintUrl=a.json`);
    const singleZero = parseBlueprintEmbedOptions(`${layoutPage}?embed=blueprint&blueprintUrl=a.json&showRegion=0`);
    const singleOne = parseBlueprintEmbedOptions(`${layoutPage}?embed=blueprint&blueprintUrl=a.json&showRegion=1`);
    expect("showRegion" in singleDefault).toBe(false);
    expect("showRegion" in singleZero).toBe(false);
    expect("showRegion" in singleOne).toBe(false);

    const inlineDefault = parseBlueprintEmbedOptions(`${layoutPage}?embed=${encodeURIComponent(JSON.stringify(entries))}`);
    const inlineZero = parseBlueprintEmbedOptions(`${layoutPage}?embed=${encodeURIComponent(JSON.stringify(entries))}&showRegion=0`);
    const inlineOne = parseBlueprintEmbedOptions(`${layoutPage}?embed=${encodeURIComponent(JSON.stringify(entries))}&showRegion=1`);
    expect(inlineDefault.showRegion).toBe(false);
    expect(inlineZero.showRegion).toBe(false);
    expect(inlineOne.showRegion).toBe(true);

    const remoteDefault = parseBlueprintEmbedOptions(`${layoutPage}?embed=layout&layoutUrl=list.json`);
    const remoteZero = parseBlueprintEmbedOptions(`${layoutPage}?embed=layout&layoutUrl=list.json&showRegion=0`);
    const remoteOne = parseBlueprintEmbedOptions(`${layoutPage}?embed=layout&layoutUrl=list.json&showRegion=1`);
    expect(remoteDefault.showRegion).toBe(false);
    expect(remoteZero.showRegion).toBe(false);
    expect(remoteOne.showRegion).toBe(true);

    const signal = new AbortController().signal;
    expect((await resolveBlueprintEmbedOptions(remoteDefault, signal)).showRegion).toBe(false);
    expect((await resolveBlueprintEmbedOptions(remoteZero, signal)).showRegion).toBe(false);
    expect((await resolveBlueprintEmbedOptions(remoteOne, signal)).showRegion).toBe(true);

    // 即使 URL 关闭 showRegion，场景仍完整计算 regionAnnotations，便于运行期动态开启。
    const scene = await loadEmbedBlueprintScene(remoteDefault, createRegistryContract(), signal);
    expect(scene.options.showRegion).toBe(false);
    expect(scene.regionAnnotations).toHaveLength(1);
    expect(scene.regionAnnotations[0]?.annotation.name).toBe(native.name);
  });

  it.each([
    "showRegion=0&showRegion=1",
    "showRegion=true",
    "showRegion=false",
    "showRegion=2",
    "showRegion=",
  ])("单图与清单模式均拒绝重复或非法的区域参数 %s", query => {
    const inline = encodeURIComponent(JSON.stringify([{ f: "a.json", p: "0x0" }]));
    for (const prefix of [
      `${layoutPage}?embed=blueprint&blueprintUrl=a.json`,
      `${layoutPage}?embed=layout&layoutUrl=list.json`,
      `${layoutPage}?embed=${inline}`,
    ]) {
      expect(() => parseBlueprintEmbedOptions(`${prefix}&${query}`)).toThrow(
        expect.objectContaining({ code: "INVALID_PARAMETER" }),
      );
    }
  });

  it("来源保持单图文档与内联相对路径，单图没有自动生成区域", async () => {
    const native = fixture("belt-transport/scene-01-belt-transport-56e0e3f4.schema7.json");
    const fetcher = serveBlueprints({ "a.json": native });
    const signal = new AbortController().signal;
    const registry = createRegistryContract();
    const single = parseBlueprintEmbedOptions(`${layoutPage}?embed=blueprint&blueprintUrl=assets%2Fa.json`);
    const inline = layoutOptions([{ f: "./assets/a.json", p: "-4x4" }]);

    await expect(loadEmbedBlueprintScene(single, registry, signal)).resolves.toMatchObject({
      blueprint: native, regionAnnotations: [],
    });
    const layout = await loadEmbedBlueprintScene(inline, registry, signal);
    expect(layout.regionAnnotations).toHaveLength(1);
    expect(layout.regionAnnotations[0]?.annotation.name).toBe(native.name);
    expect(resolveEmbedBlueprintBounds(layout.blueprint, registry)).toMatchObject({ x: -4, y: 4 });
    expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([
      "https://planner.example/viewer/assets/a.json", "https://planner.example/viewer/assets/a.json",
    ]);
  });

  it.each([0, 60, 0.125])("接受预热秒数 %s，保持输入精度供 Dense 换算", seconds => {
    expect(parseBlueprintEmbedOptions(`https://planner.example/?embed=blueprint&blueprintUrl=%2Fa.json&warmupSeconds=${seconds}`).warmupSeconds)
      .toBe(seconds);
  });

  it.each(["-1", "NaN", "Infinity", "", "0x10", "abc", "1&warmupSeconds=2", "9".repeat(310)])("拒绝无效预热秒数 %s", seconds => {
    expect(() => parseBlueprintEmbedOptions(`https://planner.example/?embed=blueprint&blueprintUrl=%2Fa.json&warmupSeconds=${seconds}`))
      .toThrow();
  });

  it.each([
    ["单图", "?embed=blueprint&blueprintUrl=one.json", true],
    ["清单", `?embed=${encodeURIComponent(JSON.stringify([{ f: "one.json", p: "0x0" }]))}`, true],
    ["远程清单", "?embed=layout&layoutUrl=layouts%2Flist.json", true],
    ["普通工作台", "?view=blueprint", false],
  ])("%s 初始 HTML 按独立路由显示提示", (_name, query, showsStatus) => {
    const html = new DOMParser().parseFromString(readFileSync("index.html", "utf8"), "text/html");
    const initializer = html.querySelector<HTMLScriptElement>("#blueprint-embed-initializer")!;
    const sourceScripts = Array.from(html.scripts);
    const compatibilityScript = sourceScripts.find(script => script.textContent?.includes("document.write('<script src=\"./taptap-compat.js\"")
      && script.closest("body"));
    const entryScript = html.querySelector('script[type="module"][src="/src/main.tsx"]')!;
    expect(compatibilityScript).toBeDefined();
    expect(sourceScripts.indexOf(initializer)).toBeLessThan(sourceScripts.indexOf(compatibilityScript!));
    expect(sourceScripts.indexOf(compatibilityScript!)).toBeLessThan(sourceScripts.indexOf(entryScript as HTMLScriptElement));
    runInNewContext(initializer.textContent!, { document: html, location: new URL(layoutPage + query), URLSearchParams });
    const root = html.getElementById("root")!;
    expect(root.textContent).toBe(showsStatus ? "正在加载蓝图…" : "");
    expect(root.querySelector('[role="status"]')?.getAttribute("lang")).toBe(showsStatus ? "zh-CN" : undefined);
    const progress = root.querySelector("progress");
    if (showsStatus) {
      expect(progress?.getAttribute("aria-label")).toBe("蓝图加载进度");
      expect(progress?.position).toBe(-1);
      expect(progress?.hasAttribute("value")).toBe(false);
    } else {
      expect(progress).toBeNull();
    }
    expect(root.querySelector("canvas")).toBeNull();
  });

  it("应用初始化和预热显示加载状态，失败后替换为具体错误", () => {
    const container = document.createElement("div");
    container.innerHTML = renderToStaticMarkup(createElement(BlueprintEmbedStatus, {}));
    expect(container.querySelector('[role="status"]')?.textContent).toBe("正在加载蓝图…");
    const progress = container.querySelector("progress");
    expect(progress?.getAttribute("aria-label")).toBe("蓝图加载进度");
    expect(progress?.position).toBe(-1);
    expect(container.querySelector("canvas")).toBeNull();
    container.innerHTML = renderToStaticMarkup(createElement(BlueprintEmbedStatus, {
      progress: { stage: "warmup", seconds: 4.5 }, error: "蓝图预热失败",
    }));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe("蓝图预热失败");
    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(container.querySelector("progress")).toBeNull();
  });

  it("React 显示实际文件计数，组合、预热和画布阶段不显示估算量程", () => {
    const container = document.createElement("div");
    container.innerHTML = renderToStaticMarkup(createElement(BlueprintEmbedStatus, {
      progress: { stage: "files", completed: 3, total: 4 },
    }));
    expect(container.querySelector('[role="status"]')?.textContent).toContain("3/4");
    expect(container.querySelector("progress")).toMatchObject({ value: 3, max: 4, position: 0.75 });

    for (const [progress, label] of [
      [{ stage: "registry" }, "设备数据"],
      [{ stage: "layout" }, "解析蓝图"],
      [{ stage: "warmup", seconds: 4.5 }, "4.5 秒仿真时间"],
      [{ stage: "scene" }, "准备仿真场景"],
      [{ stage: "canvas" }, "准备画布"],
    ] as const) {
      container.innerHTML = renderToStaticMarkup(createElement(BlueprintEmbedStatus, { progress }));
      expect(container.querySelector('[role="status"]')?.textContent).toContain(label);
      expect(container.querySelector("progress")?.position).toBe(-1);
    }
  });

  it("相同文件 URL 只计一次，最后一个文件成功读取前保持 3/4", async () => {
    const native = fixture("belt-transport/scene-01-belt-transport-56e0e3f4.schema7.json");
    const body = JSON.stringify(native);
    let finishLast!: (response: Response) => void;
    const lastResponse = new Promise<Response>(resolve => { finishLast = resolve; });
    const fetch = vi.fn<typeof globalThis.fetch>(url => new URL(String(url)).pathname.endsWith("/four.json")
      ? lastResponse
      : Promise.resolve(new Response(body)));
    vi.stubGlobal("fetch", fetch);
    const abort = new AbortController();
    const report = vi.fn<(progress: EmbedBlueprintLoadProgress) => void>();
    const loading = loadEmbedBlueprintLayout(layoutOptions([
      { f: "one.json", p: "0x0" }, { f: "./one.json", p: "20x0" },
      { f: "two.json", p: "40x0" }, { f: "three.json", p: "60x0" }, { f: "four.json", p: "80x0" },
    ]), createRegistryContract(), abort.signal, report);
    try {
      await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(4));
      expect(report.mock.calls.map(([progress]) => progress)).toEqual(
        [0, 1, 2, 3].map(completed => ({ stage: "files", completed, total: 4 })),
      );
      finishLast(new Response(body));
      const blueprint = await loading;
      expect(blueprint.entityOrder).toHaveLength(native.entityOrder.length * 5);
      expect(report).toHaveBeenNthCalledWith(5, { stage: "files", completed: 4, total: 4 });
      expect(report).toHaveBeenNthCalledWith(6, { stage: "layout" });
    } finally {
      abort.abort();
      finishLast(new Response(null, { status: 503 }));
      await loading.catch(() => undefined);
    }
  });

  it("无效文件不增加成功数，也不会进入组合阶段", async () => {
    serveBlueprints({ "valid.json": JSON.parse(source), "invalid.json": {} });
    const report = vi.fn<(progress: EmbedBlueprintLoadProgress) => void>();
    const options = layoutOptions([{ f: "valid.json", p: "0x0" }, { f: "invalid.json", p: "20x0" }]);
    await expect(loadEmbedBlueprintLayout(options, createRegistryContract(), new AbortController().signal, report))
      .rejects.toMatchObject({ code: "INVALID_BLUEPRINT" });
    expect(report.mock.calls.map(([progress]) => progress)).toEqual([
      { stage: "files", completed: 0, total: 2 },
      { stage: "files", completed: 1, total: 2 },
    ]);
  });

  it.each([
    "blueprintUrl=javascript%3Aalert(1)", "blueprintUrl=https%3A%2F%2Fu%3Ap%40example.org%2Fa.json",
    "blueprintUrl=%2Fa.json&animations=true", "blueprintUrl=%2Fa.json&view=other",
    "blueprintUrl=%2Fa.json&blueprintUrl=%2Fb.json", "autoplay=1",
    "blueprintUrl=%2Fa.json&showBase=false", "blueprintUrl=%2Fa.json&showBase=0&showBase=1",
  ])("拒绝无效参数 %s", query => {
    expect(() => parseBlueprintEmbedOptions(`https://planner.example/?embed=blueprint&${query}`))
      .toThrow();
  });

  it("公共蓝图沿用正式 codec；未知版本、非有限数值和畸形实体必须失败", () => {
    const raw = JSON.parse(source);
    expect(decodeEmbedBlueprint(raw).schemaVersion).toBe(BLUEPRINT_SCHEMA_VERSION);
    expect(() => decodeEmbedBlueprint({ ...raw, schemaVersion: BLUEPRINT_SCHEMA_VERSION + 1 })).toThrow();
    expect(() => decodeEmbedBlueprint({ ...raw, initialGridPoint: { x: Infinity, y: 0 } })).toThrow();
    expect(() => decodeEmbedBlueprint({ ...raw, entities: { broken: null } })).toThrow();
    expect(() => decodeEmbedBlueprint({ ...raw, entities: [], entityOrder: [] })).toThrow();
  });

  it("HTTP、非法 JSON、流式超限和取消均失败，不产生空蓝图", async () => {
    const fetcher = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetcher);
    fetcher.mockResolvedValueOnce(new Response("missing", { status: 404 }));
    await expect(loadEmbedBlueprint("https://example.org/a.json", new AbortController().signal)).rejects.toMatchObject({ code: "HTTP_ERROR" });
    fetcher.mockResolvedValueOnce(new Response("{"));
    await expect(loadEmbedBlueprint("https://example.org/a.json", new AbortController().signal)).rejects.toMatchObject({ code: "INVALID_JSON" });
    fetcher.mockResolvedValueOnce(new Response(new Uint8Array(EMBED_BLUEPRINT_MAX_BYTES + 1)));
    await expect(loadEmbedBlueprint("https://example.org/a.json", new AbortController().signal)).rejects.toMatchObject({ code: "BLUEPRINT_TOO_LARGE" });
    fetcher.mockResolvedValueOnce(new Response(source));
    const abort = new AbortController(); abort.abort();
    await expect(loadEmbedBlueprint("https://example.org/a.json", abort.signal)).rejects.toThrow();
  });

  it("清单只解码一次，错误能定位对应文件和条目", async () => {
    const source = "https://example.org/蓝图%20测试.json?x=a+b&y=%2520";
    expect(layoutOptions([{ f: source, p: "-3x10" }]).layout).toEqual([
      { url: new URL(source).href, position: { x: -3, y: 10 } },
    ]);
    expect(() => layoutOptions([{ f: "/first.json", p: "0x0" }, { f: "/bad.json", p: "2X3" }]))
      .toThrow(expect.objectContaining({ code: "INVALID_POSITION", message: expect.stringContaining("第 2 项") }));
    expect(() => layoutOptions([{ f: "https://name:secret@other.example/a.json", p: "0x0" }]))
      .toThrow(expect.objectContaining({ code: "INVALID_PARAMETER" }));
    const native = JSON.parse(readFileSync("public/blueprints/getting-started-tutorial.json", "utf8"));
    const fetch = serveBlueprints({ "first.json": native, "bad.json": {} });
    const signal = new AbortController().signal;
    const registry = createRegistryContract();
    await expect(loadEmbedBlueprintLayout(layoutOptions([
      { f: "first.json", p: "0x0" }, { f: "bad.json", p: "10x10" },
    ]), registry, signal)).rejects.toMatchObject({
      code: "INVALID_BLUEPRINT", message: expect.stringContaining("第 2 项（https://planner.example/viewer/bad.json）"),
    });
    expect(fetch).toHaveBeenNthCalledWith(2, "https://planner.example/viewer/bad.json",
      expect.objectContaining({ signal, credentials: "omit", mode: "cors" }));
  });

  it("文件请求可先于网络 registry 完成启动，解码需等待已选 registry", async () => {
    const native = fixture("belt-transport/scene-01-belt-transport-56e0e3f4.schema7.json");
    const fetch = serveBlueprints({ "native.json": native });
    const signal = new AbortController().signal;
    const options = parseBlueprintEmbedOptions(`${layoutPage}?embed=blueprint&blueprintUrl=native.json`);
    const registry = createRegistryContract();
    const report = vi.fn<(progress: EmbedBlueprintLoadProgress) => void>();
    let completeRegistry!: (value: typeof registry) => void;
    const pending = new Promise<typeof registry>(resolve => { completeRegistry = resolve; });
    const loading = loadEmbedBlueprintLayout(options, pending, signal, report);
    try {
      await vi.waitFor(() => expect(report).toHaveBeenLastCalledWith({ stage: "registry" }));
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(report.mock.calls.map(([progress]) => progress)).toEqual([
        { stage: "files", completed: 0, total: 1 },
        { stage: "files", completed: 1, total: 1 },
        { stage: "registry" },
      ]);
      completeRegistry(registry);
      await expect(loading).resolves.toEqual(native);
      expect(report).toHaveBeenLastCalledWith({ stage: "layout" });
    } finally {
      completeRegistry(registry);
      await loading.catch(() => undefined);
    }

    const failure = new Error("读取 registry 失败");
    await expect(loadEmbedBlueprintLayout(options, Promise.reject(failure), signal)).rejects.toBe(failure);
  });

  it("同一条带暗管的蓝图独立定位两次，同时平移区域并保留本地槽及公共仓库", async () => {
    const registry = createRegistryContract();
    const native = fixture("dark-pipe-throughput/scene-01-single-dark-pipe-linked-throughput-c7499722.schema7.json");
    const rotated: WorldEntity = { id: "rotated", definitionId: "loader_1", position: { x: 0, y: 3 },
      rotation: 90, config: {}, tags: [] };
    const storageLink = createWarehouseSlotLink("source", "item_liquid_water");
    const fetch = serveBlueprints({ "link.json": {
      ...native,
      initialGridPoint: { x: 200, y: 300 },
      entities: { ...native.entities, rotated },
      entityOrder: [...native.entityOrder, rotated.id],
      regions: [{ id: "region", name: "区域", description: "", color: "#43adaa", rects: [{ x: 0, y: 0, width: 2, height: 2 }] }],
      slotLinks: [...native.slotLinks, storageLink],
    } });
    const blueprint = await loadEmbedBlueprintLayout(layoutOptions([
      { f: "/link.json", p: "-10x2" }, { f: "/link.json", p: "25x10" },
    ]), registry, new AbortController().signal);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(blueprint.baseId).toBe(native.baseId);
    expect(blueprint.entityOrder).toHaveLength((native.entityOrder.length + 1) * 2);
    expect(new Set(blueprint.entityOrder).size).toBe(blueprint.entityOrder.length);
    expect(blueprint.entities["embed-1:source"]?.config).not.toBe(blueprint.entities["embed-2:source"]?.config);
    expect(blueprint.regions.map(region => [region.id, region.rects[0]?.x, region.rects[0]?.y]))
      .toEqual([["embed-1:region", -10, 2], ["embed-2:region", 25, 10]]);
    for (const [index, x, y] of [[1, -10, 2], [2, 25, 10]] as const) {
      expect(resolveEmbedBlueprintBounds(instance(blueprint, index), registry)).toMatchObject({ x, y, height: 6 });
      expect(findDarkPipeSlotLinkForEntity(blueprint, `embed-${index}:inlet`))
        .toMatchObject({ source: { entityId: `embed-${index}:outlet` }, target: { entityId: `embed-${index}:inlet` } });
      expect(blueprint.slotLinks).toContainEqual(expect.objectContaining({
        source: { ...storageLink.source, entityId: `embed-${index}:source` }, target: storageLink.target,
      }));
    }
    expect(decodeEmbedBlueprint(JSON.parse(JSON.stringify(blueprint)))).toEqual(blueprint);
    const bounds = resolveEmbedBlueprintBounds(blueprint, registry);
    const world = createEmbedWorldDocument(blueprint, registry);
    expect(world.documentSettings.viewport.center).toEqual({ x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 });
  });

  it("独立识别原生、游戏交换文件和裸正文，并按优先顺序解决目标基地", async () => {
    const registry = createRegistryContract();
    const native = fixture("belt-transport/scene-01-belt-transport-56e0e3f4.schema7.json");
    const alternativeBase = "wuling_old_dam_construction_site";
    const game = {
      name: "游戏蓝图",
      bp_size: { x_len: 1, z_len: 1 },
      nodes: [{
        template_id: "log_conditioner",
        node_id: 1,
        transform: {
          position: {},
          direction: {},
          interactive_param: { position: { x: 0.5, z: 0.5 }, rotation: {} },
        },
        coms: [],
      }],
    };
    serveBlueprints({
      "native.json": native, "alternative.json": { ...native, baseId: alternativeBase },
      "game.json": game, "exchange.json": { format: "akeblueprint/1", blue_print_data: game },
      "ake-site.json": akeSitePreview,
    });
    const signal = new AbortController().signal;
    const loadSingle = (name: string) => loadEmbedBlueprintLayout(
      parseBlueprintEmbedOptions(`${layoutPage}?embed=blueprint&blueprintUrl=${name}`), registry, signal,
    );
    const [fromGame, fromExchange, fromNative] = await Promise.all(
      ["game.json", "exchange.json", "native.json"].map(loadSingle),
    );
    expect(fromGame?.baseId).toBe("draft_box");
    expect(fromGame?.entities).toEqual(fromExchange?.entities);
    expect(fromNative).toEqual(native);
    const entries = [{ f: "native.json", p: "1x1" }, { f: "game.json", p: "0x10" }, { f: "exchange.json", p: "10x10" }];
    const loaded = await loadEmbedBlueprintLayout(layoutOptions(entries), registry, signal);
    expect(loaded.baseId).toBe(native.baseId);
    expect(resolveEmbedBlueprintBounds(instance(loaded, 2), registry)).toEqual({ x: 0, y: 10, width: 1, height: 1 });
    expect(resolveEmbedBlueprintBounds(instance(loaded, 3), registry)).toEqual({ x: 10, y: 10, width: 1, height: 1 });
    const conflicting = [...entries, { f: "alternative.json", p: "20x10" }];
    await expect(loadEmbedBlueprintLayout(layoutOptions(conflicting), registry, signal))
      .rejects.toMatchObject({ code: "BASE_CONFLICT", message: expect.stringContaining("baseId") });
    await expect(loadEmbedBlueprintLayout(layoutOptions(conflicting, alternativeBase), registry, signal))
      .resolves.toMatchObject({ baseId: alternativeBase });
    await expect(loadEmbedBlueprintLayout(layoutOptions(entries, "no-such-base"), registry, signal))
      .rejects.toMatchObject({ code: "INVALID_PARAMETER" });

    const fromAkeSite = await loadSingle("ake-site.json");
    expect(fromAkeSite).toMatchObject({
      baseId: "draft_box",
      name: akeSitePreview.blueprint.name,
      entityOrder: ["game-node:1"],
    });
    const mixed = await loadEmbedBlueprintLayout(
      layoutOptions([...entries, { f: "ake-site.json", p: "30x10" }]), registry, signal,
    );
    expect(mixed.baseId).toBe(native.baseId);
    expect(resolveEmbedBlueprintBounds(instance(mixed, 4), registry)).toMatchObject({ x: 30, y: 10 });
  });

  it("限制清单实例的总实体数与平移后的占地和区域范围", async () => {
    const registry = createRegistryContract();
    const signal = new AbortController().signal;
    const native = fixture("belt-transport/scene-01-belt-transport-56e0e3f4.schema7.json");
    const belt = native.entities.belt!;
    serveBlueprints({
      "native.json": native,
      "single.json": {
        ...native, entities: { belt }, entityOrder: ["belt"], regions: [{
          id: "region", name: "区域", description: "", color: "#43adaa",
          rects: [{ ...belt.position, width: 1, height: 1 }],
        }],
      },
      "double.json": {
        ...native,
        entities: { belt, next: { ...belt, id: "next", position: { x: belt.position.x + 1, y: belt.position.y } } },
        entityOrder: ["belt", "next"],
      },
      "region.json": { ...native, regions: [{
        id: "region", name: "区域", description: "", color: "#43adaa",
        rects: [{ x: 100_000, y: 0, width: 2, height: 1 }],
      }] },
    });
    const f = "native.json";
    await expect(loadEmbedBlueprintLayout(layoutOptions(Array.from({ length: 6_667 }, () => ({ f, p: "0x0" }))), registry, signal))
      .rejects.toMatchObject({ code: "BLUEPRINT_TOO_LARGE", message: expect.stringContaining("第 6667 项") });
    const boundary = await loadEmbedBlueprintLayout(layoutOptions([{ f: "single.json", p: "100000x100000" }]), registry, signal);
    expect(resolveEmbedBlueprintBounds(boundary, registry)).toEqual({ x: 100_000, y: 100_000, width: 1, height: 1 });
    expect(boundary.regions[0]?.rects[0]).toEqual({ x: 100_000, y: 100_000, width: 1, height: 1 });
    await expect(loadEmbedBlueprintLayout(layoutOptions([{ f: "double.json", p: "100000x100000" }]), registry, signal))
      .rejects.toMatchObject({ code: "INVALID_POSITION" });
    await expect(loadEmbedBlueprintLayout(layoutOptions([{ f: "region.json", p: "0x0" }]), registry, signal))
      .rejects.toMatchObject({ code: "INVALID_POSITION" });
  });
});

describe("拼合蓝图整图拖动", () => {
  it.each([
    ["inline", undefined, false], ["inline", "0", false], ["inline", "1", true],
    ["remote", undefined, false], ["remote", "0", false], ["remote", "1", true],
  ] as const)("%s 清单的 allowMove=%s 控制一项清单是否可落位", async (sourceKind, allowMove, enabled) => {
    const belt = fixture("belt-transport/scene-01-belt-transport-56e0e3f4.schema7.json");
    const entries = [{ f: "a.json", p: "10x10" }];
    serveBlueprints({ "a.json": partition(belt, [belt.entities.belt!]), "list.json": entries });
    const page = new URL(layoutPage);
    page.searchParams.set("embed", sourceKind === "remote" ? "layout" : JSON.stringify(entries));
    if (sourceKind === "remote") page.searchParams.set("layoutUrl", "list.json");
    if (allowMove !== undefined) page.searchParams.set("allowMove", allowMove);
    const scene = await loadEmbedBlueprintScene(parseBlueprintEmbedOptions(page.href),
      createRegistryContract(), new AbortController().signal);
    expect(scene.layout?.enabled).toBe(enabled);
    const { editor } = await session("unbounded", "unbounded", scene.blueprint);
    const drag = layoutDrag(scene, editor);
    expect(drag.start("embed-1:belt")).toBe(enabled);
    drag.finish({ x: 3, y: -2 });
    expect(scene.layout?.getSnapshot()).toEqual([{ f: `${layoutPage}a.json`, p: enabled ? "13x8" : "10x10" }]);
    expect(editor.document.getSnapshot().entities["embed-1:belt"]?.position).toEqual(enabled ? { x: 13, y: 8 } : { x: 10, y: 10 });
  });

  it.each(["allowMove=2", "allowMove=true", "allowMove=", "allowMove=1&allowMove=0"])(
    "清单拒绝非法移动参数 %s", query => {
      expect(() => parseBlueprintEmbedOptions(`${layoutPage}?embed=layout&layoutUrl=list.json&${query}`))
        .toThrow(expect.objectContaining({ code: "INVALID_PARAMETER" }));
    },
  );

  it("单图忽略 allowMove，固定清单仍向已连接父页报告布局", async () => {
    const belt = fixture("belt-transport/scene-01-belt-transport-56e0e3f4.schema7.json");
    serveBlueprints({ "a.json": belt });
    const registry = createRegistryContract();
    const signal = new AbortController().signal;
    const options = parseBlueprintEmbedOptions(`${layoutPage}?embed=blueprint&blueprintUrl=a.json&allowMove=1`);
    const single = await loadEmbedBlueprintScene(options, registry, signal);
    const fixed = await loadEmbedBlueprintScene(layoutOptions([{ f: "a.json", p: "10x10" }]), registry, signal);
    expect(single.layout).toBeUndefined();
    const { app } = await session("unbounded", "unbounded", single.blueprint);
    const parent = layoutBridge();
    parent.bridge.attach(app);
    parent.send({ type: "connect" });
    expect(parent.messages("ready")).toHaveLength(1);
    expect(parent.layouts()).toEqual([]);
    parent.bridge.attach(app, () => fixed.layout!.getSnapshot());
    expect(parent.layouts()).toEqual([{ movedIndex: null, layout: [{ f: `${layoutPage}a.json`, p: "10x10" }] }]);
  });

  it.each(["inline", "remote"] as const)("%s 同源实例只在有效落位后通知父页，并可重载保存的清单", async sourceKind => {
    const native = fixture("belt-transport/scene-01-belt-transport-56e0e3f4.schema7.json");
    const authored = fixture("dark-pipe-throughput/scene-01-single-dark-pipe-linked-throughput-c7499722.schema7.json");
    const belt = { ...native.entities.belt!, position: { x: 20, y: 4 } };
    const blueprint = partition({ ...authored, regions: [{ id: "outer", name: "分离区域", description: "",
      color: "#43adaa", rects: [{ x: 26, y: 7, width: 2, height: 1 }] }] },
    [...Object.values(authored.entities), belt]);
    const manifestUrl = `${layoutPage}list.json`;
    const redirectedUrl = "https://cdn.example/layout/group/list.json";
    const entries = [{ f: "./a.json", p: "10x10" }, { f: "a.json", p: "45x10" }];
    const blueprintUrl = new URL("a.json", sourceKind === "remote" ? redirectedUrl : layoutPage).href;
    vi.stubGlobal("fetch", vi.fn<typeof fetch>((url) => {
      if (String(url) === blueprintUrl) return Promise.resolve(new Response(JSON.stringify(blueprint)));
      if (String(url) !== manifestUrl) return Promise.resolve(new Response(null, { status: 404 }));
      const response = new Response(JSON.stringify(entries));
      Object.defineProperty(response, "url", { value: redirectedUrl });
      return Promise.resolve(response);
    }));
    const page = new URL(layoutPage);
    page.searchParams.set("embed", sourceKind === "remote" ? "layout" : JSON.stringify(entries));
    if (sourceKind === "remote") page.searchParams.set("layoutUrl", "list.json");
    page.searchParams.set("allowMove", "1");
    const registry = createRegistryContract();
    const signal = new AbortController().signal;
    const options = parseBlueprintEmbedOptions(page.href);
    const scene = await loadEmbedBlueprintScene(options, registry, signal);
    const { app, editor } = await session("unbounded", "unbounded", scene.blueprint);
    const parent = layoutBridge();
    if (sourceKind === "inline") {
      parent.send({ type: "connect" });
      expect(parent.messages("state")).toHaveLength(1);
      expect(parent.layouts()).toEqual([]);
    }
    parent.bridge.attach(app, () => scene.layout!.getSnapshot());
    if (sourceKind === "remote") {
      expect(parent.layouts()).toEqual([]);
      parent.send({ type: "connect" });
    }
    const initial = entries.map(({ p }) => ({ f: blueprintUrl, p }));
    expect(parent.layouts()).toEqual([{ movedIndex: null, layout: initial }]);
    parent.send({ type: "connect" }, "https://wrong.example");
    parent.send({ type: "connect" }, undefined, parent.child);
    expect(parent.layouts()).toHaveLength(1);

    const present = vi.fn<EmbedDragOptions["present"]>();
    const drag = layoutDrag(scene, editor, { present, onCommit(frame, movedIndex) {
      editor.internalDocument.setSnapshot(applyEmbedLayoutDocument(editor.document.getSnapshot(), frame.blueprint));
      parent.bridge.reportLayoutChange(movedIndex);
    } });
    expect(drag.start("region:outer")).toBe(false);
    expect(drag.start("embed-2:belt")).toBe(true);
    drag.preview({ x: 3, y: -2 });
    expect(present.mock.lastCall?.[0].blueprint.entities["embed-2:belt"]?.position).toEqual({ x: 68, y: 12 });
    expect(scene.layout?.getSnapshot()).toEqual(initial);
    drag.cancel();
    expect(present.mock.lastCall?.[0]).toMatchObject({ blueprint: scene.blueprint });
    expect(drag.start("embed-2:belt")).toBe(true);
    drag.preview({ x: -35, y: 0 });
    expect(present.mock.lastCall?.[1]).toEqual(instance(scene.blueprint, 2).entityOrder);
    drag.finish({ x: -35, y: 0 });
    expect(present.mock.lastCall?.[1]).toEqual([]);
    expect(editor.document.getSnapshot().entities).toEqual(scene.blueprint.entities);
    expect(drag.start("embed-2:belt")).toBe(true);
    drag.finish({ x: 0, y: 0 });
    parent.send({ type: "command", requestId: "pan", command: "pan", dx: 12, dy: -8 });
    parent.send({ type: "command", requestId: "zoom", command: "zoom", step: 1 });
    await vi.waitFor(() => expect(parent.messages("state").length).toBeGreaterThan(sourceKind === "inline" ? 1 : 0));
    expect(parent.messages("result").map(([message]) => message.requestId)).toEqual(["pan", "zoom"]);
    expect(parent.layouts()).toHaveLength(1);

    expect(drag.start("embed-2:belt")).toBe(true);
    drag.preview({ x: 3, y: -2 });
    drag.finish({ x: 3, y: -2 });
    const moved = [{ f: blueprintUrl, p: "10x10" }, { f: blueprintUrl, p: "48x8" }];
    expect(parent.layouts()).toEqual([{ movedIndex: null, layout: initial }, { movedIndex: 1, layout: moved }]);
    const committed = editor.document.getSnapshot();
    expect(committed.entityOrder).toEqual(scene.blueprint.entityOrder);
    expect(committed.slotLinks).toEqual(scene.blueprint.slotLinks);
    for (const [id, entity] of Object.entries(scene.blueprint.entities)) {
      const { x, y } = entity.position;
      expect(committed.entities[id]).toEqual(id.startsWith("embed-2:")
        ? { ...entity, position: { x: x + 3, y: y - 2 } } : entity);
    }
    expect(committed.regions.map(region => region.rects[0])).toEqual([
      { x: 36, y: 17, width: 2, height: 1 }, { x: 74, y: 15, width: 2, height: 1 },
    ]);
    parent.send({ type: "connect" });
    expect(parent.layouts().at(-1)).toEqual({ movedIndex: null, layout: moved });
    expect(parent.layouts()).toHaveLength(3);
    const saved = await loadEmbedBlueprintScene(layoutOptions(parent.layouts().at(-1)?.layout), registry, signal);
    expect(saved.blueprint.entities).toEqual(committed.entities);
    expect(saved.blueprint.regions).toEqual(committed.regions);
    expect((await loadEmbedBlueprintScene(options, registry, signal)).layout?.getSnapshot()).toEqual(initial);

    expect(drag.start("embed-2:belt")).toBe(true);
    drag.finish({ x: 1, y: 1 });
    expect(parent.layouts().at(-1)).toEqual({ movedIndex: 1,
      layout: [{ f: blueprintUrl, p: "10x10" }, { f: blueprintUrl, p: "49x9" }] });
    expect(parent.layouts()).toHaveLength(4);
  });

  it("用真实画布命中决定交叉处的实例，并在挪开后重算区域空格与标签", async () => {
    const belt = fixture("belt-transport/scene-01-belt-transport-56e0e3f4.schema7.json");
    const pipe = fixture("pipe-transport/scene-01-pipe-transport-0b364cc6.schema7.json");
    const perimeter = [[0, 0], [1, 0], [2, 0], [0, 1], [2, 1], [0, 2], [1, 2], [2, 2]] as const;
    serveBlueprints({
      "belt.json": partition(belt, perimeter.map(([x, y]) => ({ ...belt.entities.belt!, id: `belt-${x}-${y}`, position: { x, y } }))),
      "pipe.json": partition(pipe, [pipe.entities.pipe!]),
    });
    const scene = await loadEmbedBlueprintScene(layoutOptions([
      { f: "belt.json", p: "10x10" }, { f: "pipe.json", p: "11x11" },
    ], undefined, true), createRegistryContract(), new AbortController().signal);
    const { editor } = await session("unbounded", "unbounded", scene.blueprint);
    const view = getTestView(editor.workspace);
    const hit = (x: number, y: number) => {
      const rect = view.queries.findClientRectForGridCell({ x, y })!;
      return editor.queries.findEntityAtClientPixelPoint({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }, view.state)?.id;
    };
    const coversCenter = (annotations: typeof scene.regionAnnotations) => annotations[0]?.annotation.rects.some(
      ({ x, y, width, height }) => x <= 11 && 11 < x + width && y <= 11 && 11 < y + height,
    );
    const present = vi.fn<EmbedDragOptions["present"]>();
    const drag = layoutDrag(scene, editor, { present });
    expect(coversCenter(scene.regionAnnotations)).toBe(false);
    expect(hit(11, 11)).toBe("embed-2:pipe");
    expect(drag.start(hit(11, 11)!)).toBe(true);
    drag.preview({ x: -1, y: 0 });
    expect(present.mock.lastCall?.[1]).toEqual([]);
    drag.finish({ x: -1, y: 0 });
    expect(scene.layout?.getSnapshot().map(({ p }) => p)).toEqual(["10x10", "10x11"]);
    expect(hit(10, 11)).toBe("embed-2:pipe");
    expect(hit(10, 10)).toBe("embed-1:belt-0-0");
    expect(hit(11, 11)).toBeUndefined();

    expect(drag.start(hit(10, 11)!)).toBe(true);
    drag.preview({ x: 6, y: 3 });
    const preview = present.mock.lastCall?.[0];
    expect(coversCenter(preview?.regionAnnotations ?? [])).toBe(true);
    expect(preview?.regionAnnotations?.[1]?.labelAnchor).toEqual({ x: 16.5, y: 14 });
    drag.finish({ x: 6, y: 3 });
    expect(scene.layout?.getSnapshot().map(({ p }) => p)).toEqual(["10x10", "16x14"]);
    expect(drag.start(hit(10, 11)!)).toBe(true);
    drag.finish({ x: 3, y: -2 });
    expect(scene.layout?.getSnapshot().map(({ p }) => p)).toEqual(["13x8", "16x14"]);
  });

  it.each([true, false])("按 showBase=%s 判断边界，越界回退后仍能从原格再次起拖", async showBase => {
    const belt = fixture("belt-transport/scene-01-belt-transport-56e0e3f4.schema7.json");
    serveBlueprints({ "a.json": partition(belt, [belt.entities.belt!]) });
    const options = { ...layoutOptions([{ f: "a.json", p: "10x10" }], undefined, true), showBase };
    const scene = await loadEmbedBlueprintScene(options, createRegistryContract(), new AbortController().signal);
    const { editor } = await session("unbounded", showBase ? "base" : "unbounded", scene.blueprint);
    const drag = layoutDrag(scene, editor);
    expect(drag.start("embed-1:belt")).toBe(true);
    drag.preview({ x: -1010, y: -1010 });
    drag.finish({ x: -1010, y: -1010 });
    expect(scene.layout?.getSnapshot()[0]?.p).toBe(showBase ? "10x10" : "-1000x-1000");
    const current = editor.document.getSnapshot().entities["embed-1:belt"]?.position;
    expect(current).toEqual(showBase ? { x: 10, y: 10 } : { x: -1000, y: -1000 });
    expect(drag.start("embed-1:belt")).toBe(true);
    drag.finish({ x: 101_010, y: 101_010 });
    expect(editor.document.getSnapshot().entities["embed-1:belt"]?.position).toEqual(current);
  });

  it("运行时断开和恢复跨图运料，暂停时落位保持暂停与仿真进度", async () => {
    const belt = fixture("belt-transport/scene-01-belt-transport-56e0e3f4.schema7.json");
    serveBlueprints({
      "source.json": partition(belt, [belt.entities["source-storage"]!, belt.entities.belt!]),
      "sink.json": partition(belt, [
        { ...belt.entities.belt!, position: { x: 0, y: -2 } },
        { ...belt.entities["sink-storage"]!, position: { x: 0, y: -5 } },
      ]),
    });
    const registry = createRegistryContract();
    const signal = new AbortController().signal;
    const options = await resolveBlueprintEmbedOptions(layoutOptions([
      { f: "source.json", p: "20x23" }, { f: "sink.json", p: "20x19" },
    ], undefined, true), signal);
    const scene = await loadEmbedBlueprintScene(options, registry, signal);
    const { app, editor } = await session("unbounded", "unbounded", scene.blueprint);
    const supply = createBlueprintEmbedSupplySession({ document: editor.document.getSnapshot(), registry, options,
      activeActivityIds: [], href: layoutPage });
    const simulation = createSimulationHost(app.workspace, { engineKind: "factorio-dense", workerMode: "runtime",
      initialFactorioDenseTickRate: 4, prepareSimulationDocument: supply.prepareSimulationDocument });
    cleanups.push(() => simulation.dispose());
    const drag = layoutDrag(scene, editor, { onCommit(frame) {
      const document = applyEmbedLayoutDocument(editor.document.getSnapshot(), frame.blueprint);
      supply.replaceDocument(document);
      editor.internalDocument.setSnapshot(document);
    } });
    const itemId = "item_iron_ore";
    const crossing = { sourceDeviceId: "embed-1:belt", targetDeviceId: "embed-2:belt", itemId, amount: 1 };
    const tick = () => simulation.queries.getDocumentRuntimeStatus()!.tickNumber!;
    const step = async (duration: number) => {
      const first = tick() + 1;
      const transfers = [];
      for (let current = first; current < first + duration; current++) {
        await expect(simulation.internalActions.syncToTick(current)).resolves.toMatchObject({ status: "ready" });
        transfers.push(...simulation.queries.getCurrentTickItemTransfers());
      }
      return transfers;
    };
    const move = async (dx: number) => {
      const previous = simulation.topology.getSnapshot();
      const lastTick = tick();
      expect(drag.start("embed-1:belt")).toBe(true);
      drag.preview({ x: dx, y: 0 });
      expect(simulation.topology.getSnapshot()).toBe(previous);
      drag.finish({ x: dx, y: 0 });
      await vi.waitFor(() => expect(simulation.topology.getSnapshot()).not.toBe(previous));
      expect(tick()).toBe(lastTick);
    };

    await simulation.actions.start();
    const rate = simulation.queries.getDocumentRuntimeStatus()!.standardTickRate;
    expect(await step(rate * 6)).toContainEqual(crossing);
    await move(5);
    expect(simulation.state.runningState).toBe("start");
    expect(await step(rate * 5)).not.toContainEqual(crossing);
    await move(-5);
    expect(simulation.state.runningState).toBe("start");
    expect(await step(rate * 5)).toContainEqual(crossing);

    simulation.actions.pause();
    await move(5);
    expect(simulation.state.runningState).toBe("pause");
    simulation.actions.resume();
    expect(await step(rate * 5)).not.toContainEqual(crossing);
    simulation.actions.pause();
    await move(-5);
    expect(simulation.state.runningState).toBe("pause");
    simulation.actions.resume();
    expect(await step(rate * 5)).toContainEqual(crossing);
  });

  it("预览与实际落位更新流体供料标记，接回真实水源后移除虚拟补料", async () => {
    const supplyBlueprint = loadBlueprintFromFile("src/tests/fixtures/blueprints/collections/app/blueprint-embed-supply/scene-01-runtime.schema7.json");
    const pipe = fixture("pipe-transport/scene-01-pipe-transport-0b364cc6.schema7.json");
    serveBlueprints({
      "target.json": partition({ ...supplyBlueprint, slotLinks: [] }, [supplyBlueprint.entities.valve!, supplyBlueprint.entities.furnace!]),
      "water.json": partition(pipe, [pipe.entities["source-liquid-storage"]!]),
    });
    const registry = createRegistryContract();
    const signal = new AbortController().signal;
    const options = await resolveBlueprintEmbedOptions(layoutOptions([
      { f: "target.json", p: "15x10" }, { f: "water.json", p: "7x10" },
    ], supplyBlueprint.baseId, true), signal);
    const scene = await loadEmbedBlueprintScene(options, registry, signal);
    const { app, editor } = await session("unbounded", "unbounded", scene.blueprint);
    const supply = createBlueprintEmbedSupplySession({ document: editor.document.getSnapshot(), registry, options,
      activeActivityIds: [], href: layoutPage });
    const simulation = createSimulationHost(app.workspace, { engineKind: "factorio-dense", workerMode: "runtime",
      prepareSimulationDocument: supply.prepareSimulationDocument });
    cleanups.push(() => simulation.dispose());
    const target = () => supply.bind(simulation).targets.find(value => value.kind === "fluid" && value.entityId === "embed-1:valve");
    const virtualSources = () => Object.values(supply.prepareSimulationDocument(editor.document.getSnapshot()).entities)
      .filter(value => value.definitionId === "cheat_infinite_liquid").map(value => value.position);
    const drag = layoutDrag(scene, editor, { onCommit(frame) {
      const document = applyEmbedLayoutDocument(editor.document.getSnapshot(), frame.blueprint);
      supply.replaceDocument(document);
      editor.internalDocument.setSnapshot(document);
    } });
    const original = target()!;
    expect(original).toMatchObject({ position: { x: 15, y: 11 }, sourcePosition: { x: 14, y: 11 },
      automaticItemId: "item_liquid_water" });
    expect(virtualSources()).toEqual([{ x: 14, y: 11 }]);
    expect(drag.start("embed-1:valve")).toBe(true);
    drag.preview({ x: 6, y: 0 });
    expect(drag.getSupplyTarget(original)).toMatchObject({ position: { x: 21, y: 11 }, sourcePosition: { x: 20, y: 11 } });
    expect(virtualSources()).toEqual([{ x: 14, y: 11 }]);
    drag.finish({ x: 6, y: 0 });
    expect(target()).toMatchObject({ position: { x: 21, y: 11 }, sourcePosition: { x: 20, y: 11 } });
    expect(virtualSources()).toEqual([{ x: 20, y: 11 }]);
    expect(drag.start("embed-2:source-liquid-storage")).toBe(true);
    drag.finish({ x: 11, y: 0 });
    expect(target()).toBeUndefined();
    expect(virtualSources()).toEqual([]);
    expect(drag.start("embed-2:source-liquid-storage")).toBe(true);
    drag.finish({ x: -11, y: 0 });
    expect(target()).toMatchObject({ sourcePosition: { x: 20, y: 11 }, automaticItemId: "item_liquid_water" });
    expect(virtualSources()).toEqual([{ x: 20, y: 11 }]);
  });

  it("轻点后焦点从画布进入其供料标记，兼容 click 仍打开供料面板", async () => {
    const blueprint = loadBlueprintFromFile("src/tests/fixtures/blueprints/collections/app/blueprint-embed-supply/scene-01-runtime.schema7.json");
    serveBlueprints({ "a.json": partition(blueprint,
      [blueprint.entities.uncertain!, blueprint.entities.cleaner!, blueprint.entities["cleaner-power"]!]) });
    const registry = createRegistryContract();
    const signal = new AbortController().signal;
    const options = await resolveBlueprintEmbedOptions(layoutOptions([{ f: "a.json", p: "10x10" }], undefined, true), signal);
    const scene = await loadEmbedBlueprintScene(options, registry, signal);
    const { app, editor } = await session("unbounded", "unbounded", scene.blueprint);
    const supply = createBlueprintEmbedSupplySession({ document: editor.document.getSnapshot(), registry, options,
      activeActivityIds: [], href: layoutPage });
    const simulation = createSimulationHost(app.workspace, { engineKind: "factorio-dense", workerMode: "runtime" });
    cleanups.push(() => simulation.dispose());
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);
    cleanups.push(() => { act(() => root.unmount()); container.remove(); });
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    act(() => root.render(createElement(BlueprintEmbed, { appHost: app, onReady: () => {},
      supply: supply.bind(simulation), layoutDrag: layoutDrag(scene, editor) })));
    const surface = container.querySelector<HTMLDivElement>(".blueprint-embed")!;
    Object.defineProperties(surface, { clientWidth: { value: 800 }, clientHeight: { value: 600 } });
    const view = getTestView(editor.workspace);
    act(() => view.actions.setViewportClientRect({ left: 0, top: 0, width: 800, height: 600 }));
    const marker = surface.querySelector<HTMLButtonElement>('[data-entity-id="embed-1:uncertain"]')!;
    expect(marker).toBeInstanceOf(HTMLButtonElement);
    const pointer = { bubbles: true, cancelable: true, clientX: 200, clientY: 180, button: 0,
      pointerId: 1, pointerType: "touch", isPrimary: true };
    act(() => {
      marker.dispatchEvent(new PointerEvent("pointerdown", { ...pointer, buttons: 1 }));
      marker.dispatchEvent(new PointerEvent("pointerup", pointer));
    });
    expect(document.activeElement).toBe(surface);
    expect(container.querySelector("#embed-supply-inspector-title")).toBeNull();
    act(() => marker.focus());
    expect(document.activeElement).toBe(marker);
    act(() => marker.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })));
    expect(container.querySelector('select[name="embed-supply-item"]')).toBeInstanceOf(HTMLSelectElement);
    expect(scene.layout?.getSnapshot()[0]?.p).toBe("10x10");
  });

  it("拼合拖动接回仓库取货口至邻图的实际供料", async () => {
    const belt = fixture("belt-transport/scene-01-belt-transport-56e0e3f4.schema7.json");
    const itemId = "item_carbon_mtl";
    const bus: WorldEntity = { id: "bus", definitionId: "log_hongs_bus_source", position: { x: 0, y: -4 }, rotation: 0, config: {}, tags: [] };
    const depot: WorldEntity = { id: "depot", definitionId: "unloader_1", position: { x: 0, y: 0 }, rotation: 0,
      config: { "storageSlotGroups[0].slots[0].ignoreStock": false }, tags: [] };
    serveBlueprints({
      "warehouse.json": partition({ ...belt, slotLinks: [createWarehouseSlotLink("depot", itemId, "unloader_buffer")] }, [bus, depot]),
      "receiver.json": partition(belt, [{ ...belt.entities.belt!, rotation: 90 }]),
    });
    const registry = createRegistryContract();
    const signal = new AbortController().signal;
    const options = await resolveBlueprintEmbedOptions(layoutOptions([
      { f: "warehouse.json", p: "22x16" }, { f: "receiver.json", p: "30x21" },
    ], undefined, true), signal);
    const scene = await loadEmbedBlueprintScene(options, registry, signal);
    const { app, editor } = await session("unbounded", "unbounded", scene.blueprint);
    const supply = createBlueprintEmbedSupplySession({ document: editor.document.getSnapshot(), registry, options,
      activeActivityIds: [], href: layoutPage });
    const simulation = createSimulationHost(app.workspace, { engineKind: "factorio-dense", workerMode: "runtime",
      initialFactorioDenseTickRate: 2, prepareSimulationDocument: supply.prepareSimulationDocument });
    cleanups.push(() => simulation.dispose());
    const received = () => simulation.queries.getDeviceRuntimeStatus("embed-2:belt")?.slotItems
      .find(slot => slot.itemType === itemId)?.count ?? 0;
    const drag = layoutDrag(scene, editor, { onCommit(frame) {
      const document = applyEmbedLayoutDocument(editor.document.getSnapshot(), frame.blueprint);
      supply.replaceDocument(document);
      editor.internalDocument.setSnapshot(document);
    } });
    await simulation.actions.start();
    await expect(simulation.internalActions.syncToTick(12)).resolves.toMatchObject({ status: "ready" });
    expect(received()).toBe(0);
    expect(drag.start("embed-2:belt")).toBe(true);
    drag.finish({ x: -7, y: 0 });
    expect(scene.layout?.getSnapshot()[1]?.p).toBe("23x21");
    await expect(simulation.internalActions.syncToTick(24)).resolves.toMatchObject({ status: "ready" });
    expect(received()).toBeGreaterThan(0);
    expect(simulation.queries.getWarehouseStats()?.items[itemId]?.warehouseCount ?? 0).toBe(0);
    expect(editor.document.getSnapshot().entities["embed-1:depot"]?.config["storageSlotGroups[0].slots[0].ignoreStock"]).toBe(false);
  });
});

describe("真实 Host 的嵌入会话", () => {
  it("相邻文件在同一 Dense 会话跨图运输物品和流体、供电并存取同一库存", async () => {
    const belt = fixture("belt-transport/scene-01-belt-transport-56e0e3f4.schema7.json");
    const pipe = fixture("pipe-transport/scene-01-pipe-transport-0b364cc6.schema7.json");
    const warehouse = fixture("dark-pipe-void/scene-01-single-dark-pipe-inlet-warehouse-e12525bf.schema7.json");
    const grinder = loadBlueprintFromFile("src/tests/fixtures/blueprints/collections-extra/simulation/power-system/scene-01-variant-1.schema7.json");
    const place = (entity: WorldEntity, id: string, x: number, y: number): WorldEntity =>
      ({ ...entity, id, position: { x, y } });
    const partition = (name: string, entities: WorldEntity[], slotLinks: BlueprintDocument["slotLinks"] = []): BlueprintDocument =>
      ({ ...belt, name, entityOrder: entities.map(entity => entity.id),
        entities: Object.fromEntries(entities.map(entity => [entity.id, entity])), slotLinks });
    serveBlueprints({
      "supplies.json": partition("上游", [
        pipe.entities["source-liquid-storage"]!,
        pipe.entities.pipe!,
        place(belt.entities["source-storage"]!, "source-storage", 0, 16),
        place(belt.entities.belt!, "belt", 0, 15),
        ...warehouse.entityOrder.map(id => {
          const entity = warehouse.entities[id]!;
          const config = id === "source"
            ? { ...entity.config, "storageSlotGroups[0].slots[0].initialItemType": "item_liquid_sewage" }
            : entity.config;
          return place({ ...entity, config }, `deposit-${id}`, entity.position.x, entity.position.y + 25);
        }),
        { id: "power", definitionId: "power_diffuser_1", position: { x: 3, y: 5 }, rotation: 0, config: {}, tags: [] },
      ]),
      "consumers.json": partition("下游", [
        place(pipe.entities.pipe!, "pipe", 4, 1),
        place(pipe.entities["sink-liquid-storage"]!, "fluid-sink", 5, 0),
        place(belt.entities.belt!, "belt", 0, 14),
        place(belt.entities["sink-storage"]!, "sink-storage", 0, 11),
        place(grinder.entities.grinder!, "grinder", 7, 5),
        place({ ...warehouse.entities.source!, config: {} }, "warehouse-outlet", 0, 31),
        place(pipe.entities.pipe!, "warehouse-pipe", 3, 32),
        place(pipe.entities["sink-liquid-storage"]!, "warehouse-sink", 4, 31),
      ], [createWarehouseSlotLink("warehouse-outlet", "item_liquid_sewage")]),
    });
    const blueprint = await loadEmbedBlueprintLayout(layoutOptions([
      { f: "supplies.json", p: "20x20" }, { f: "consumers.json", p: "20x20" },
    ]), createRegistryContract(), new AbortController().signal);
    const { editor, app } = await session("unbounded", "unbounded", blueprint);
    const simulation = createSimulationHost(app.workspace, { engineKind: "factorio-dense", workerMode: "runtime" });
    cleanups.push(() => simulation.dispose());
    await simulation.actions.start();
    simulation.actions.pause();
    const rate = simulation.queries.getDocumentRuntimeStatus()!.standardTickRate;
    expect(await simulation.internalActions.syncToTick(rate * 8)).toMatchObject({ status: "ready" });
    const count = (id: string, itemId: string) =>
      simulation.queries.getDeviceRuntimeStatus(id)?.slotItems.find(slot => slot.itemType === itemId)?.count ?? 0;
    expect(count("embed-2:sink-storage", "item_iron_ore")).toBeGreaterThan(0);
    expect(count("embed-2:fluid-sink", "item_liquid_water")).toBeGreaterThan(0);
    expect(count("embed-2:warehouse-sink", "item_liquid_sewage")).toBe(1);
    expect(simulation.queries.getDeviceRuntimeStatus("embed-2:grinder")?.powerStatus).toBe("in-power-range");
    expect(Object.keys(simulation.topology.getSnapshot()!.devices).filter(id => id.startsWith("device:warehouse:")))
      .toEqual([`device:warehouse:${blueprint.baseId}`]);
    expect(simulation.topology.getSnapshot()!.slots[`device:warehouse:${blueprint.baseId}/node:warehouse/slot:item_liquid_sewage`])
      .toMatchObject({ initialCount: 0, ignoreStock: false });
    expect(editor.document.getSnapshot().entityOrder).toEqual(blueprint.entityOrder);
  });

  it("三格边距约束覆盖缩小、平移、尺寸变化及视口旋转", async () => {
    const { editor } = await session({ content: { x: 0, y: 0, width: 94, height: 44 }, padding: 3, maxAutoZoom: 2 });
    getTestView(editor.workspace).actions.zoom(-12);
    expect(getTestView(editor.workspace).state.gridSize).toBeCloseTo(0.75);
    expect(getTestView(editor.workspace).state.center.y).toBeCloseTo(22);
    getTestView(editor.workspace).actions.moveViewportByClientPixelVector({ startClientPixel: { x: 0, y: 0 }, endClientPixel: { x: -10000, y: -10000 } });
    expect(getTestView(editor.workspace).state.center.x + 800 / getTestView(editor.workspace).state.gridCellPixelSize / 2).toBeCloseTo(97);
    expect(getTestView(editor.workspace).state.center.y).toBeCloseTo(22);
    getTestView(editor.workspace).actions.setViewportClientRect({ left: 0, top: 0, width: 3200, height: 1600 });
    expect(getTestView(editor.workspace).state.gridSize).toBe(2);
    expect({ ...getTestView(editor.workspace).state.center }).toEqual({ x: 47, y: 22 });
    getTestView(editor.workspace).actions.setViewportDisplayRotation(90);
    expect(getTestView(editor.workspace).state.center.y).toBe(22);
    getTestView(editor.workspace).actions.moveViewportByClientPixelVector({ startClientPixel: { x: 0, y: 0 }, endClientPixel: { x: 10000, y: 10000 } });
    expect(getTestView(editor.workspace).state.center.y).toBe(22);
    expect(getTestView(editor.workspace).state.center.x).toBeGreaterThanOrEqual(22);
    expect(getTestView(editor.workspace).state.center.x).toBeLessThanOrEqual(72);
  });

  it("200% 后仅锁住违规方向，进一步放大满足边距后可重新平移", async () => {
    const { editor } = await session({ content: { x: -20, y: -30, width: 4, height: 100 }, padding: 3, maxAutoZoom: 2 });
    expect(getTestView(editor.workspace).state.gridSize).toBe(2);
    expect(getTestView(editor.workspace).state.center.x).toBe(-18);
    const y = getTestView(editor.workspace).state.center.y;
    getTestView(editor.workspace).actions.moveViewportByClientPixelVector({ startClientPixel: { x: 0, y: 0 }, endClientPixel: { x: 100, y: 100 } });
    expect(getTestView(editor.workspace).state.center.x).toBe(-18);
    expect(getTestView(editor.workspace).state.center.y).toBeLessThan(y);
    getTestView(editor.workspace).actions.zoom(6);
    getTestView(editor.workspace).actions.moveViewportByClientPixelVector({ startClientPixel: { x: 0, y: 0 }, endClientPixel: { x: 100, y: 0 } });
    expect(getTestView(editor.workspace).state.gridSize).toBe(4);
    expect(getTestView(editor.workspace).state.center.x).toBe(-18);
    getTestView(editor.workspace).actions.zoom(6);
    getTestView(editor.workspace).actions.moveViewportByClientPixelVector({ startClientPixel: { x: 0, y: 0 }, endClientPixel: { x: 100, y: 0 } });
    expect(getTestView(editor.workspace).state.gridSize).toBe(8);
    expect(getTestView(editor.workspace).state.center.x).toBeLessThan(-18);
    getTestView(editor.workspace).actions.zoom(-12);
    expect(getTestView(editor.workspace).state.gridSize).toBe(2);
    expect(getTestView(editor.workspace).state.center.x).toBe(-18);
  });

  it("空蓝图和极窄容器仍有有限视口，尺寸恢复后重新约束", async () => {
    const { editor } = await session({ content: { x: 0, y: 0, width: 0, height: 0 }, padding: 3, maxAutoZoom: 2 });
    expect(getTestView(editor.workspace).state.gridSize).toBe(2);
    expect({ ...getTestView(editor.workspace).state.center }).toEqual({ x: 0, y: 0 });
    getTestView(editor.workspace).actions.setViewportClientRect({ left: 0, top: 0, width: 0, height: 0 });
    getTestView(editor.workspace).actions.zoom(-12);
    expect(Number.isFinite(getTestView(editor.workspace).state.gridSize)).toBe(true);
    getTestView(editor.workspace).actions.setViewportClientRect({ left: 0, top: 0, width: 764, height: 345 });
    expect(getTestView(editor.workspace).state.gridSize).toBe(2);
    expect({ ...getTestView(editor.workspace).state.center }).toEqual({ x: 0, y: 0 });
  });

  it("无边基地保留原坐标，解除基地拒绝后原实体进入仿真文档", async () => {
    // 公共蓝图本身合法；按用户授权整体平移副本，明确构造超出基地的场景。
    const blueprint = decodeEmbedBlueprint(JSON.parse(source));
    const shifted = {
      ...blueprint,
      initialGridPoint: { x: blueprint.initialGridPoint.x + 100, y: blueprint.initialGridPoint.y + 100 },
      entities: Object.fromEntries(Object.entries(blueprint.entities).map(([id, entity]) => [id, {
        ...entity, position: { x: entity.position.x + 100, y: entity.position.y + 100 },
      }])),
    };
    const bounded = await session("base", "base", shifted);
    const unlimited = await session("unbounded", "unbounded", shifted);
    const outside = bounded.initialDocument.entityOrder.filter(id =>
      bounded.editor.queries.getEntityPlacementValidation(id).reasons.some(reason => reason.code === "outside-base"));
    expect(outside.length).toBeGreaterThan(0);
    expect(unlimited.editor.document.getSnapshot().entities).toEqual(unlimited.initialDocument.entities);
    const prepared = prepareCurrentSimulationDocument({ document: unlimited.editor.document.getSnapshot(), workspace: unlimited.app.workspace });
    for (const id of outside) {
      const validation = unlimited.editor.queries.getEntityPlacementValidation(id);
      expect(validation.reasons.some(reason => reason.code === "outside-base")).toBe(false);
      if (validation.canPlace) expect(prepared.entities[id]).toEqual(unlimited.initialDocument.entities[id]);
    }
  });

  it("每次进入 3Dtop 都开启草地、关闭网格，蓝图外观恢复静态网格", async () => {
    const { app } = await session();
    applyBlueprintEmbedSettings(app, { view: "3d-top", animations: true });
    expect(app.state.settings.showGrassBackground).toBe(true);
    expect(app.state.settings.gameAlwaysShowGridLines).toBe(false);
    applyBlueprintEmbedSettings(app, { view: "blueprint", animations: true });
    expect(app.state.settings.showGrassBackground).toBe(false);
    expect(app.state.settings.gameAlwaysShowGridLines).toBe(true);
    applyBlueprintEmbedSettings(app, { view: "3d-top", animations: false });
    expect(app.state.settings.showGrassBackground).toBe(true);
    expect(app.state.settings.gameAlwaysShowGridLines).toBe(false);
  });

  it("无边界浏览保留蓝图中心，允许查看超出基地边界的内容", async () => {
    const { editor, initialDocument } = await session("unbounded");
    expect({ ...getTestView(editor.workspace).state.center }).toEqual(initialDocument.documentSettings.viewport.center);
    const center = { ...getTestView(editor.workspace).state.center };
    const cellSize = getTestView(editor.workspace).state.gridCellPixelSize;
    getTestView(editor.workspace).actions.moveViewportByClientPixelVector({ startClientPixel: { x: 0, y: 0 }, endClientPixel: { x: 2000, y: 2000 } });
    expect(getTestView(editor.workspace).state.center.x).toBeCloseTo(center.x - 2000 / cellSize);
    expect(getTestView(editor.workspace).state.center.y).toBeCloseTo(center.y - 2000 / cellSize);
  });

  it("浏览和设置只保存在独立内存，不读取或写入主站存储", async () => {
    const storageRead = vi.spyOn(Storage.prototype, "getItem");
    const storageWrite = vi.spyOn(Storage.prototype, "setItem");
    const open = vi.fn(() => { throw new Error("嵌入会话不可访问 IndexedDB"); });
    vi.stubGlobal("indexedDB", { open });
    const first = await session();
    const second = await session();
    getTestView(first.editor.workspace).actions.zoom(2);
    getTestView(first.editor.workspace).actions.moveViewportByClientPixelVector({ startClientPixel: { x: 0, y: 0 }, endClientPixel: { x: 30, y: 20 } });
    applyBlueprintEmbedSettings(first.app, { view: "blueprint", animations: true });
    await first.editor.internalHistory.flush();
    await first.editor.internalDocuments.flush();
    expect(first.editor.document.getSnapshot().entities).toEqual(first.initialDocument.entities);
    expect(second.app.state.settings.gameUseBlueprintStyleDeviceImages).toBe(false);
    expect(getTestView(second.editor.workspace).state.gridSize).toBe(1);
    expect(first.app.state.settings.regionalMultiBaseEnabled).toBe(false);
    await expect(first.editor.internalDocuments.read("other-base")).rejects.toThrow("memory session");
    first.editor.dispose(); second.editor.dispose();
    first.app.dispose(); second.app.dispose();
    expect(open).not.toHaveBeenCalled();
    expect(storageRead).not.toHaveBeenCalled();
    expect(storageWrite).not.toHaveBeenCalled();
  });

  it("绑定直接父页来源，白名单之外的操作不影响蓝图，销毁后不再接受命令", async () => {
    const { app, editor } = await session();
    const frame = document.createElement("iframe"); document.body.appendChild(frame);
    cleanups.push(() => frame.remove());
    const child = frame.contentWindow!;
    // Vitest 的全局 window 是代理；来源身份使用 iframe 实际持有的父 Window。
    const parentWindow = child.parent;
    const bridge = createBlueprintEmbedBridge(child);
    cleanups.push(() => bridge.dispose());
    bridge.attach(app);
    const replies = vi.spyOn(parentWindow, "postMessage");
    const send = (payload: Record<string, unknown>, origin = "https://customer.example", sender: Window = parentWindow) => {
      child.dispatchEvent(new MessageEvent("message", {
        source: sender, origin, data: { channel: BLUEPRINT_EMBED_CHANNEL, version: 1, ...payload },
      }));
    };
    send({ type: "connect" }, "https://attacker.example", child);
    expect(replies).not.toHaveBeenCalled();
    send({ type: "connect" });
    expect(replies).toHaveBeenCalledWith(expect.objectContaining({ type: "ready" }), "https://customer.example");
    send({ type: "command", requestId: "bad-origin", command: "setView", value: "blueprint" }, "https://attacker.example");
    await Promise.resolve();
    expect(app.state.settings.gameUseBlueprintStyleDeviceImages).toBe(false);
    send({ type: "command", requestId: "view", command: "setView", value: "blueprint" });
    await vi.waitFor(() => expect(app.state.settings.gameUseBlueprintStyleDeviceImages).toBe(true));
    const before = editor.document.getSnapshot().entities;
    send({ type: "command", requestId: "edit", command: "deleteEntities" });
    await vi.waitFor(() => expect(replies).toHaveBeenCalledWith(expect.objectContaining({ type: "error", requestId: "edit" }), "https://customer.example"));
    expect(editor.document.getSnapshot().entities).toBe(before);
    bridge.dispose();
    send({ type: "command", requestId: "disposed", command: "setView", value: "3d-top" });
    await Promise.resolve();
    expect(app.state.settings.gameUseBlueprintStyleDeviceImages).toBe(true);
  });

  it("未传 regionControl（单图模式）及就绪前正确处理 setShowRegion 与 state.showRegion", async () => {
    const { app } = await session();
    const parent = layoutBridge();
    const waitReply = async (type: "result" | "error", requestId: string) => {
      await vi.waitFor(() =>
        expect(parent.messages(type).some(([message]) => message.requestId === requestId)).toBe(true));
      return parent.messages(type).find(([message]) => message.requestId === requestId)![0];
    };

    parent.send({ type: "connect" });
    expect(parent.messages("state").at(-1)?.[0].state).toMatchObject({ ready: false, showRegion: false });

    parent.send({ type: "command", requestId: "before-ready", command: "setShowRegion", value: true });
    expect(await waitReply("error", "before-ready")).toMatchObject({ error: { code: "NOT_READY" } });

    parent.bridge.attach(app);
    expect(parent.messages("ready").at(-1)?.[0].state).toMatchObject({ ready: true, showRegion: false });

    for (const [index, badValue] of (["1", 1, null] as const).entries()) {
      const requestId = `invalid-${index}`;
      parent.send({ type: "command", requestId, command: "setShowRegion", value: badValue });
      expect(await waitReply("error", requestId)).toMatchObject({ error: { code: "INVALID_COMMAND" } });
    }

    parent.send({ type: "command", requestId: "enable-single", command: "setShowRegion", value: true });
    expect(await waitReply("result", "enable-single")).toMatchObject({ state: { showRegion: false } });

    parent.send({ type: "command", requestId: "disable-single", command: "setShowRegion", value: false });
    expect(await waitReply("result", "disable-single")).toMatchObject({ state: { showRegion: false } });
    expect(app.state.settings.showRegionAnnotations).toBe(false);
  });

  it("清单模式通过 setShowRegion 运行期切换区域展示，拖动保持最新几何且关闭引用稳定", async () => {
    const belt = fixture("belt-transport/scene-01-belt-transport-56e0e3f4.schema7.json");
    const authored = {
      ...partition(belt, [belt.entities.belt!]),
      regions: [{ id: "manual", name: "手工区域", description: "", color: "#43adaa",
        rects: [{ x: 0, y: 0, width: 2, height: 2 }] }],
    };
    serveBlueprints({ "a.json": authored });

    const registry = createRegistryContract();
    const signal = new AbortController().signal;
    const options = parseBlueprintEmbedOptions(
      `${layoutPage}?embed=${encodeURIComponent(JSON.stringify([{ f: "a.json", p: "10x10" }]))}&allowMove=1`,
    );
    const scene = await loadEmbedBlueprintScene(options, registry, signal);
    expect(scene.options.showRegion).toBe(false);
    expect(scene.regionAnnotations).toHaveLength(1);

    const { app, editor } = await session("unbounded", "unbounded", scene.blueprint);
    const EMPTY: NonNullable<ScenePresentation["regionAnnotations"]> = [];
    let showRegion = scene.options.showRegion ?? false;
    let currentRegionAnnotations: ScenePresentation["regionAnnotations"] = scene.regionAnnotations;
    const visibleRegionAnnotations = () => (showRegion ? currentRegionAnnotations : EMPTY);

    const presentation = createScenePresentation({
      app,
      showBaseBoundary: false,
      regionAnnotations: visibleRegionAnnotations(),
      readTools: () => ({ activeTool: "select", moveKind: null, toolInfo: { marqueeType: "marquee", darkPipeLink: null } }),
    });
    cleanups.push(() => presentation.dispose());

    const regionControl: BlueprintEmbedRegionControl = {
      get: () => showRegion,
      set: (next: boolean) => {
        if (showRegion === next) return;
        showRegion = next;
        presentation.setRegionAnnotations(visibleRegionAnnotations());
      },
    };

    expect(presentation.snapshot.getSnapshot().regionAnnotations).toBe(EMPTY);
    expect(app.state.settings.showRegionAnnotations).toBe(false);

    const parent = layoutBridge();
    const waitResult = async (requestId: string) => {
      await vi.waitFor(() =>
        expect(parent.messages("result").some(([message]) => message.requestId === requestId)).toBe(true));
      return parent.messages("result").find(([message]) => message.requestId === requestId)![0];
    };

    parent.bridge.attach(app, () => scene.layout!.getSnapshot(), regionControl);
    parent.send({ type: "connect" });
    expect(parent.messages("ready").at(-1)?.[0].state).toMatchObject({ ready: true, showRegion: false });

    parent.send({ type: "command", requestId: "show-1", command: "setShowRegion", value: true });
    expect(await waitResult("show-1")).toMatchObject({ state: { showRegion: true } });
    expect(presentation.snapshot.getSnapshot().regionAnnotations).toEqual(scene.regionAnnotations);
    expect(app.state.settings.showRegionAnnotations).toBe(false);

    const drag = layoutDrag(scene, editor, {
      present(frame) {
        currentRegionAnnotations = frame.regionAnnotations;
        presentation.setRegionAnnotations(visibleRegionAnnotations());
      },
      onCommit(frame) {
        const document = applyEmbedLayoutDocument(editor.document.getSnapshot(), frame.blueprint);
        editor.internalDocument.setSnapshot(document);
        currentRegionAnnotations = frame.regionAnnotations;
        presentation.setRegionAnnotations(visibleRegionAnnotations());
      },
    });

    parent.send({ type: "command", requestId: "hide-1", command: "setShowRegion", value: false });
    expect(await waitResult("hide-1")).toMatchObject({ state: { showRegion: false } });
    expect(presentation.snapshot.getSnapshot().regionAnnotations).toBe(EMPTY);

    // 重复传 false 以及隐藏态下拖动更新帧，均保持同一空数组引用。
    parent.send({ type: "command", requestId: "hide-2", command: "setShowRegion", value: false });
    expect(await waitResult("hide-2")).toMatchObject({ state: { showRegion: false } });
    expect(presentation.snapshot.getSnapshot().regionAnnotations).toBe(EMPTY);

    expect(drag.start("embed-1:belt")).toBe(true);
    drag.preview({ x: 4, y: 2 });
    expect(presentation.snapshot.getSnapshot().regionAnnotations).toBe(EMPTY);
    drag.finish({ x: 4, y: 2 });
    expect(presentation.snapshot.getSnapshot().regionAnnotations).toBe(EMPTY);

    // 再次开启立即展示拖动后最新帧的区域几何与锚点，无需重算。
    parent.send({ type: "command", requestId: "show-2", command: "setShowRegion", value: true });
    expect(await waitResult("show-2")).toMatchObject({ state: { showRegion: true } });
    expect(presentation.snapshot.getSnapshot().regionAnnotations).toEqual([
      expect.objectContaining({
        labelAnchor: { x: 14.5, y: 12 },
        annotation: expect.objectContaining({ rects: [{ x: 14, y: 12, width: 1, height: 1 }] }),
      }),
    ]);

    parent.send({ type: "command", requestId: "hide-3", command: "setShowRegion", value: false });
    expect(await waitResult("hide-3")).toMatchObject({ state: { showRegion: false } });
    expect(presentation.snapshot.getSnapshot().regionAnnotations).toBe(EMPTY);
    expect(app.state.settings.showRegionAnnotations).toBe(false);

    const beforeDisposeResults = parent.messages("result").length;
    const beforeDisposeErrors = parent.messages("error").length;
    parent.bridge.dispose();
    parent.send({ type: "command", requestId: "after-dispose", command: "setShowRegion", value: true });
    await Promise.resolve();
    await Promise.resolve();
    expect(parent.messages("result")).toHaveLength(beforeDisposeResults);
    expect(parent.messages("error")).toHaveLength(beforeDisposeErrors);
    expect(presentation.snapshot.getSnapshot().regionAnnotations).toBe(EMPTY);
    expect(app.state.settings.showRegionAnnotations).toBe(false);
  });
});
