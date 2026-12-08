// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createBlueprintDocument, type BlueprintDocument } from "@/domain/document/blueprint-document";
import type { WorldEntity } from "@/domain/document/world-document";
import { createRegistryContract } from "@/registry";
import { createDarkPipeSlotLink } from "@/shared/dark-pipe-link";
import { exportGameBlueprint, type GameBlueprintExportResult } from "@/shared/game-blueprint-export";
import {
  BLUEPRINT_EMBED_CHANNEL,
  createBlueprintEmbedBridge,
  createBlueprintExportBridge,
  createSingleBlueprintOfficialExportController,
  EMBED_BLUEPRINT_MAX_BYTES,
  fetchEmbedNativeBlueprintInput,
  loadEmbedBlueprintScene,
  parseBlueprintEmbedOptions,
  parseBlueprintExportUrl,
  readEmbedBlueprintFiles,
  runOfficialBlueprintExport,
  type OfficialBlueprintExportWorkerLike,
} from "@/app/embed";
import { createAppTestHost, createEditorTestHost } from "@/tests/helpers/app-test-workspace";
import { createWorkspaceState } from "@/domain/document/workspace-state";
import type { WorkspaceContract } from "@/domain/document/workspace-contract";
import { createEmbedWorldDocument } from "@/app/embed/blueprint-source";
import { loadBlueprintFromFile } from "@/tests/simulation/blueprint-test-helpers";
import akeSitePreview from "../fixtures/blueprints/ake-site-preview.json";
import { startBlueprintExportPage } from "../../../blueprint-export";

const viewerPage = "https://planner.example/viewer/";
const exportPage = "https://planner.example/blueprint-export.html";
const cleanups: Array<() => void> = [];

function makeEntity(
  id: string,
  definitionId: string,
  x: number,
  y: number,
  rotation: 0 | 90 | 180 | 270 = 0,
  config: Record<string, unknown> = {},
): WorldEntity {
  return { id, definitionId, position: { x, y }, rotation, config, tags: [] };
}

function makeNativeBlueprint(options: {
  name?: string;
  baseId?: string;
  entities: readonly WorldEntity[];
  slotLinks?: BlueprintDocument["slotLinks"];
}): BlueprintDocument {
  return createBlueprintDocument({
    name: options.name ?? "官方导出测试蓝图",
    baseId: options.baseId ?? "wuling_old_dam_construction_site",
    initialGridPoint: { x: 0, y: 0 },
    entities: Object.fromEntries(options.entities.map(entity => [entity.id, entity])),
    entityOrder: options.entities.map(entity => entity.id),
    slotLinks: [...(options.slotLinks ?? [])],
    regions: [],
  });
}

function serveFiles(files: Readonly<Record<string, unknown>>) {
  const fetcher = vi.fn<typeof globalThis.fetch>((url) => {
    const pathname = new URL(String(url)).pathname;
    const filename = pathname.split("/").at(-1)!;
    return Promise.resolve(
      Object.hasOwn(files, filename)
        ? new Response(JSON.stringify(files[filename]))
        : new Response(null, { status: 404 }),
    );
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
}

function createIframeWindowPair() {
  const frame = document.createElement("iframe");
  document.body.appendChild(frame);
  cleanups.push(() => frame.remove());
  const child = frame.contentWindow!;
  const parentWindow = child.parent;
  const postSpy = vi.spyOn(parentWindow, "postMessage");
  postSpy.mockClear();
  const parentOrigin = "https://customer.example";

  const dispatchFromParent = (
    payload: Record<string, unknown>,
    options: { origin?: string; source?: Window | null; channel?: unknown; version?: unknown } = {},
  ) => {
    child.dispatchEvent(new MessageEvent("message", {
      source: options.source === undefined ? parentWindow : options.source,
      origin: options.origin ?? parentOrigin,
      data: {
        channel: options.channel === undefined ? BLUEPRINT_EMBED_CHANNEL : options.channel,
        version: options.version === undefined ? 1 : options.version,
        ...payload,
      },
    }));
  };

  const sentMessages = (type?: string) =>
    postSpy.mock.calls
      .filter(([msg]) => type === undefined || (msg as { type?: string })?.type === type)
      .map(([msg, origin]) => ({ msg: msg as Record<string, unknown>, origin }));

  return { child, parentWindow, parentOrigin, postSpy, dispatchFromParent, sentMessages };
}

function createIsolatedWindowPair(href = exportPage) {
  const targetEvents = new EventTarget();
  const postSpy = vi.fn();
  const parentWindow = { postMessage: postSpy } as unknown as Window;
  const child = Object.assign(targetEvents, {
    parent: parentWindow,
    location: new URL(href),
  }) as unknown as Window;
  const parentOrigin = "https://customer.example";

  const dispatchFromParent = (
    payload: Record<string, unknown>,
    options: { origin?: string; source?: Window | null; channel?: unknown; version?: unknown } = {},
  ) => {
    child.dispatchEvent(new MessageEvent("message", {
      source: options.source === undefined ? parentWindow : options.source,
      origin: options.origin ?? parentOrigin,
      data: {
        channel: options.channel === undefined ? BLUEPRINT_EMBED_CHANNEL : options.channel,
        version: options.version === undefined ? 1 : options.version,
        ...payload,
      },
    }));
  };

  const sentMessages = (type?: string) =>
    postSpy.mock.calls
      .filter(([msg]) => type === undefined || (msg as { type?: string })?.type === type)
      .map(([msg, origin]) => ({ msg: msg as Record<string, unknown>, origin }));

  return { child, parentWindow, parentOrigin, postSpy, dispatchFromParent, sentMessages };
}

function createMockWorker() {
  const listeners = new Map<string, Set<(event: unknown) => void>>();
  const addListener: OfficialBlueprintExportWorkerLike["addEventListener"] = (
    type: string,
    listener: ((event: MessageEvent<unknown>) => void) | ((event: ErrorEvent) => void) | (() => void),
  ) => {
    let set = listeners.get(type);
    if (!set) {
      set = new Set();
      listeners.set(type, set);
    }
    set.add(listener as (event: unknown) => void);
  };
  const removeListener: OfficialBlueprintExportWorkerLike["removeEventListener"] = (
    type: string,
    listener: ((event: MessageEvent<unknown>) => void) | ((event: ErrorEvent) => void) | (() => void),
  ) => {
    listeners.get(type)?.delete(listener as (event: unknown) => void);
  };
  const worker: OfficialBlueprintExportWorkerLike & {
    posted: unknown[];
    terminated: number;
    emitMessage(data: unknown): void;
    emitError(message: string): void;
    emitMessageError(): void;
  } = {
    posted: [],
    terminated: 0,
    postMessage(message: unknown) {
      worker.posted.push(message);
    },
    terminate() {
      worker.terminated += 1;
    },
    addEventListener: addListener,
    removeEventListener: removeListener,
    emitMessage(data: unknown) {
      const event = { data } as MessageEvent<unknown>;
      for (const listener of [...(listeners.get("message") ?? [])]) {
        listener(event);
      }
    },
    emitError(message: string) {
      const event = { message } as ErrorEvent;
      for (const listener of [...(listeners.get("error") ?? [])]) {
        listener(event);
      }
    },
    emitMessageError() {
      const event = new Event("messageerror");
      for (const listener of [...(listeners.get("messageerror") ?? [])]) {
        listener(event);
      }
    },
  };
  return worker;
}

afterEach(() => {
  while (cleanups.length) cleanups.pop()?.();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("exportOfficial URL 参数解析", () => {
  it("支持单图省略(默认 false)、0、1，并拒绝非法值和重复参数", () => {
    const omitted = parseBlueprintEmbedOptions(`${viewerPage}?embed=blueprint&blueprintUrl=a.json`);
    const disabled = parseBlueprintEmbedOptions(`${viewerPage}?embed=blueprint&blueprintUrl=a.json&exportOfficial=0`);
    const enabled = parseBlueprintEmbedOptions(`${viewerPage}?embed=blueprint&blueprintUrl=a.json&exportOfficial=1`);

    expect(omitted.exportOfficial).toBe(false);
    expect(disabled.exportOfficial).toBe(false);
    expect(enabled.exportOfficial).toBe(true);

    for (const bad of ["exportOfficial=true", "exportOfficial=false", "exportOfficial=2", "exportOfficial=", "exportOfficial=0&exportOfficial=1", "exportOfficial=1&exportOfficial=1"]) {
      expect(() => parseBlueprintEmbedOptions(`${viewerPage}?embed=blueprint&blueprintUrl=a.json&${bad}`)).toThrow(
        expect.objectContaining({ code: "INVALID_PARAMETER" }),
      );
      expect(() => parseBlueprintEmbedOptions(`${viewerPage}?embed=layout&layoutUrl=list.json&${bad}`)).toThrow(
        expect.objectContaining({ code: "INVALID_PARAMETER" }),
      );
    }

    const inlineLayout = parseBlueprintEmbedOptions(`${viewerPage}?embed=${encodeURIComponent(JSON.stringify([{ f: "a.json", p: "0x0" }]))}&exportOfficial=1`);
    const remoteLayout = parseBlueprintEmbedOptions(`${viewerPage}?embed=layout&layoutUrl=list.json&exportOfficial=1`);
    expect("exportOfficial" in inlineLayout).toBe(false);
    expect("exportOfficial" in remoteLayout).toBe(false);
  });

  it("parseBlueprintExportUrl 校验专用导出页的 blueprintUrl 参数", () => {
    expect(parseBlueprintExportUrl(`${exportPage}?blueprintUrl=%2Fblueprints%2Fa.json`))
      .toBe("https://planner.example/blueprints/a.json");
    expect(parseBlueprintExportUrl(`${exportPage}?blueprintUrl=${encodeURIComponent("https://cdn.example/bp.json?token=a+b")}`))
      .toBe("https://cdn.example/bp.json?token=a+b");

    for (const bad of [
      exportPage,
      `${exportPage}?blueprintUrl=`,
      `${exportPage}?blueprintUrl=javascript%3Aalert(1)`,
      `${exportPage}?blueprintUrl=https%3A%2F%2Fu%3Ap%40example.org%2Fa.json`,
      `${exportPage}?blueprintUrl=https%3A%2F%2Fexample.org%2Fa.json%23frag`,
      `${exportPage}?blueprintUrl=a.json&blueprintUrl=b.json`,
    ]) {
      expect(() => parseBlueprintExportUrl(bad)).toThrow(expect.objectContaining({ code: "INVALID_PARAMETER" }));
    }
  });
});

describe("rawNativeBlueprintInput 保留条件", () => {
  it("仅在原生单图 + exportOfficial=1 时保留原始输入，只 fetch 一次，且不受 baseId 覆盖或迁移影响", async () => {
    const registry = createRegistryContract();
    const legacyNative = {
      schemaVersion: 2,
      blueprintId: "legacy-single",
      version: "1.0.0",
      name: "历史单图",
      description: "",
      baseId: "wuling_old_dam_construction_site",
      initialGridPoint: { x: 0, y: 0 },
      entities: {
        e1: {
          id: "e1",
          definitionId: "item_port_storager_1",
          position: { x: 1, y: 2 },
          rotation: 0,
          config: {},
          tags: [],
        },
      },
      entityOrder: ["e1"],
      slotLinks: [],
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
    };
    const gameBody = {
      name: "游戏单图",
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
    const files = {
      "native.json": legacyNative,
      "game-exchange.json": { format: "akeblueprint/1", blueprint_name: "交换", blue_print_data: gameBody, share_code: "" },
      "game-bare.json": gameBody,
      "ake.json": akeSitePreview,
      "list.json": [{ f: "native.json", p: "0x0" }],
    };
    const fetcher = serveFiles(files);
    const signal = new AbortController().signal;

    // 1. 原生单图 + exportOfficial=1 + baseId=draft_box 覆盖：仅 fetch 一次，保留原始 schemaVersion=2 与原 baseId
    const exportReq = parseBlueprintEmbedOptions(`${viewerPage}?embed=blueprint&blueprintUrl=native.json&baseId=draft_box&exportOfficial=1`);
    const readRes = await readEmbedBlueprintFiles(exportReq, signal);
    expect(readRes.rawNativeBlueprintInput).toEqual(legacyNative);
    expect(fetcher).toHaveBeenCalledTimes(1);

    fetcher.mockClear();
    const scene = await loadEmbedBlueprintScene(exportReq, registry, signal);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(scene.blueprint.baseId).toBe("draft_box");
    expect(scene.rawNativeBlueprintInput).toEqual(legacyNative);
    expect((scene.rawNativeBlueprintInput as { schemaVersion: number }).schemaVersion).toBe(2);
    expect((scene.rawNativeBlueprintInput as { baseId: string }).baseId).toBe("wuling_old_dam_construction_site");
    expect(exportGameBlueprint(scene.rawNativeBlueprintInput, registry)).toEqual(
      exportGameBlueprint(legacyNative, registry),
    );

    // 2. 原生单图但省略或传 exportOfficial=0：不保留 rawNativeBlueprintInput
    for (const query of ["embed=blueprint&blueprintUrl=native.json", "embed=blueprint&blueprintUrl=native.json&exportOfficial=0"]) {
      const req = parseBlueprintEmbedOptions(`${viewerPage}?${query}`);
      const filesRes = await readEmbedBlueprintFiles(req, signal);
      const sceneRes = await loadEmbedBlueprintScene(req, registry, signal);
      expect(filesRes.rawNativeBlueprintInput).toBeUndefined();
      expect(sceneRes.rawNativeBlueprintInput).toBeUndefined();
    }

    // 3. 游戏交换文件、游戏裸正文、AKE 蓝图站响应，即使传 exportOfficial=1 也不保留 rawNativeBlueprintInput
    for (const file of ["game-exchange.json", "game-bare.json", "ake.json"]) {
      const req = parseBlueprintEmbedOptions(`${viewerPage}?embed=blueprint&blueprintUrl=${file}&exportOfficial=1`);
      const sceneRes = await loadEmbedBlueprintScene(req, registry, signal);
      expect(sceneRes.rawNativeBlueprintInput).toBeUndefined();
    }

    // 4. 单项内联清单和单项远程清单，即使传 exportOfficial=1 也不保留 rawNativeBlueprintInput
    const inlineOneReq = parseBlueprintEmbedOptions(
      `${viewerPage}?embed=${encodeURIComponent(JSON.stringify([{ f: "native.json", p: "0x0" }]))}&exportOfficial=1`,
    );
    const remoteOneReq = parseBlueprintEmbedOptions(`${viewerPage}?embed=layout&layoutUrl=list.json&exportOfficial=1`);
    expect((await loadEmbedBlueprintScene(inlineOneReq, registry, signal)).rawNativeBlueprintInput).toBeUndefined();
    expect((await loadEmbedBlueprintScene(remoteOneReq, registry, signal)).rawNativeBlueprintInput).toBeUndefined();
  });
});

describe("消息桥 exportResult / exportStarted 与安全隔离", () => {
  const sampleResult: GameBlueprintExportResult = {
    blueprint: {
      format: "akeblueprint/1",
      blueprint_name: "导出样本",
      blue_print_data: { name: "导出样本", bp_size: { x_len: 1, z_len: 1 }, nodes: [] },
      share_code: "",
    },
    issues: [
      {
        code: "STORAGER_WIRELESS_SUBMIT_DISABLED",
        severity: "warning",
        entityId: "box1",
        message: "无法导出已关闭的无线提交。",
      },
    ],
  };

  async function createTestAppHost() {
    const registry = createRegistryContract();
    const native = loadBlueprintFromFile("src/tests/fixtures/blueprints/simulation/belt-transport/scene-01-belt-transport-56e0e3f4.schema7.json");
    const workspace: WorkspaceContract = {
      state: createWorkspaceState(),
      registry,
      customRegistry: null,
      app: null,
      editor: null,
      render: null,
      simulation: null,
      audio: null,
      sync: null,
      blueprintPlanner: null,
    };
    const app = createAppTestHost(workspace, { mode: "embed" });
    cleanups.push(() => app.dispose());
    const editor = createEditorTestHost(workspace, {
      persistence: "memory",
      initialDocument: createEmbedWorldDocument(native, registry),
    });
    cleanups.push(() => editor.dispose());
    await editor.internalDocuments.ready();
    return app;
  }

  it("createBlueprintEmbedBridge 支持早连、晚连、重连回放 exportResult 与 exportStarted，且日常状态不重发", async () => {
    vi.useFakeTimers();
    const app = await createTestAppHost();

    // 早连接：先 connect，后 reportExportResult，再 attach 与定时 state、supplyUrl、重连
    const early = createIframeWindowPair();
    const earlyBridge = createBlueprintEmbedBridge(early.child);
    cleanups.push(() => earlyBridge.dispose());

    early.dispatchFromParent({ type: "connect" });
    expect(early.sentMessages("exportResult")).toHaveLength(0);

    earlyBridge.reportExportResult(sampleResult);
    expect(early.sentMessages("exportResult")).toEqual([
      {
        origin: early.parentOrigin,
        msg: {
          channel: BLUEPRINT_EMBED_CHANNEL,
          version: 1,
          type: "exportResult",
          blueprint: sampleResult.blueprint,
          issues: sampleResult.issues,
        },
      },
    ]);

    // 重复调用 reportExportResult、attach、500ms state 定时器、reportSupplyUrl 不重复发送 exportResult
    earlyBridge.reportExportResult(sampleResult);
    earlyBridge.attach(app);
    earlyBridge.reportSupplyUrl("https://planner.example/?supply=1");
    vi.advanceTimersByTime(1500);
    expect(early.sentMessages("exportResult")).toHaveLength(1);
    expect(early.sentMessages("state").length).toBeGreaterThanOrEqual(3);
    expect(early.sentMessages("supplyUrl")).toHaveLength(1);

    // 父页重连时回放一次缓存的 exportResult
    early.dispatchFromParent({ type: "connect" });
    expect(early.sentMessages("exportResult")).toHaveLength(2);

    // 晚连接 + exportStarted: true 错误后导出完成
    const late = createIsolatedWindowPair();
    const lateBridge = createBlueprintEmbedBridge(late.child);
    cleanups.push(() => lateBridge.dispose());

    lateBridge.reportError(Object.assign(new Error("预热失败"), { code: "SIMULATION_FAILED" }), { exportStarted: true });
    lateBridge.reportExportResult(sampleResult);
    expect(late.postSpy).not.toHaveBeenCalled();

    late.dispatchFromParent({ type: "connect" });
    expect(late.sentMessages("error")).toEqual([
      {
        origin: late.parentOrigin,
        msg: {
          channel: BLUEPRINT_EMBED_CHANNEL,
          version: 1,
          type: "error",
          error: { code: "SIMULATION_FAILED", message: "预热失败" },
          exportStarted: true,
        },
      },
    ]);
    expect(late.sentMessages("exportResult")).toHaveLength(1);

    // dispose 后忽略迟到结果
    lateBridge.dispose();
    const countBefore = late.postSpy.mock.calls.length;
    lateBridge.reportExportResult({ blueprint: null, issues: [] });
    lateBridge.reportError(new Error("late"));
    expect(late.postSpy.mock.calls.length).toBe(countBefore);
  });

  it("拦截非法 origin / source / channel / version 并保证多实例隔离", () => {
    const first = createIsolatedWindowPair();
    const second = createIsolatedWindowPair();
    const bridge1 = createBlueprintExportBridge(first.child);
    const bridge2 = createBlueprintExportBridge(second.child);
    cleanups.push(() => bridge1.dispose(), () => bridge2.dispose());

    // 无效握手：opaque "null" origin、空 origin、错误 source、错误 channel、错误 version
    first.dispatchFromParent({ type: "connect" }, { origin: "null" });
    first.dispatchFromParent({ type: "connect" }, { origin: "" });
    first.dispatchFromParent({ type: "connect" }, { source: first.child });
    first.dispatchFromParent({ type: "connect" }, { channel: "wrong-channel" });
    first.dispatchFromParent({ type: "connect" }, { version: 2 });
    expect(first.postSpy).not.toHaveBeenCalled();

    // 各自绑定首次合法父页 origin
    first.dispatchFromParent({ type: "connect" }, { origin: "https://site-a.example" });
    second.dispatchFromParent({ type: "connect" }, { origin: "https://site-b.example" });

    // 其他 origin 尝试再次 connect 或窃取不生效
    first.dispatchFromParent({ type: "connect" }, { origin: "https://evil.example" });
    expect(first.postSpy).not.toHaveBeenCalled();

    bridge1.reportExportResult(sampleResult);
    bridge2.reportError(Object.assign(new Error("读取超限"), { code: "BLUEPRINT_TOO_LARGE" }));

    expect(first.sentMessages("exportResult")).toHaveLength(1);
    expect(first.sentMessages("exportResult")[0]!.origin).toBe("https://site-a.example");
    expect(first.sentMessages("error")).toHaveLength(0);

    expect(second.sentMessages("error")).toHaveLength(1);
    expect(second.sentMessages("error")[0]!.origin).toBe("https://site-b.example");
    expect(second.sentMessages("exportResult")).toHaveLength(0);

    // 同一合法父页重连回放各自缓存结果
    first.dispatchFromParent({ type: "connect" }, { origin: "https://site-a.example" });
    second.dispatchFromParent({ type: "connect" }, { origin: "https://site-b.example" });
    expect(first.sentMessages("exportResult")).toHaveLength(2);
    expect(second.sentMessages("error")).toHaveLength(2);

    // dispose 后不再响应 connect 或 reportExportResult
    bridge1.dispose();
    const calls1 = first.postSpy.mock.calls.length;
    first.dispatchFromParent({ type: "connect" }, { origin: "https://site-a.example" });
    bridge1.reportExportResult({ blueprint: null, issues: [] });
    expect(first.postSpy.mock.calls.length).toBe(calls1);
  });
});

describe("official-export-runner 与单图预览异步导出编排", () => {
  it("正常通过 Worker 完成导出并在完成后终止一次性 Worker", async () => {
    const worker = createMockWorker();
    const expected: GameBlueprintExportResult = {
      blueprint: {
        format: "akeblueprint/1",
        blueprint_name: "ok",
        blue_print_data: { name: "ok", bp_size: { x_len: 1, z_len: 1 }, nodes: [] },
        share_code: "",
      },
      issues: [],
    };
    const promise = runOfficialBlueprintExport({
      input: { id: "native" },
      createWorker: () => worker,
    });
    expect(worker.posted).toEqual([{ input: { id: "native" } }]);
    worker.emitMessage(expected);
    await expect(promise).resolves.toEqual(expected);
    expect(worker.terminated).toBe(1);
  });

  it("Worker 异常、构造失败、无效返回值和 messageerror 均转为 EXPORT_EXECUTION_FAILED", async () => {
    const crashingWorker = createMockWorker();
    const p1 = runOfficialBlueprintExport({ input: {}, createWorker: () => crashingWorker });
    crashingWorker.emitError("worker crashed");
    await expect(p1).resolves.toEqual({
      blueprint: null,
      issues: [{ code: "EXPORT_EXECUTION_FAILED", severity: "error", message: "worker crashed" }],
    });
    expect(crashingWorker.terminated).toBe(1);

    const badPayloadWorker = createMockWorker();
    const p2 = runOfficialBlueprintExport({ input: {}, createWorker: () => badPayloadWorker });
    badPayloadWorker.emitMessage({ invalid: true });
    await expect(p2).resolves.toEqual({
      blueprint: null,
      issues: [{ code: "EXPORT_EXECUTION_FAILED", severity: "error", message: expect.any(String) }],
    });

    const msgErrWorker = createMockWorker();
    const p3 = runOfficialBlueprintExport({ input: {}, createWorker: () => msgErrWorker });
    msgErrWorker.emitMessageError();
    await expect(p3).resolves.toEqual({
      blueprint: null,
      issues: [{ code: "EXPORT_EXECUTION_FAILED", severity: "error", message: expect.any(String) }],
    });

    const p4 = runOfficialBlueprintExport({
      input: {},
      createWorker: () => { throw new Error("spawn failed"); },
    });
    await expect(p4).resolves.toEqual({
      blueprint: null,
      issues: [{ code: "EXPORT_EXECUTION_FAILED", severity: "error", message: "spawn failed" }],
    });
  });

  it("AbortSignal 取消时立即 terminate Worker 且忽略迟到结果", async () => {
    const worker = createMockWorker();
    const abort = new AbortController();
    const promise = runOfficialBlueprintExport({
      input: { id: "slow" },
      signal: abort.signal,
      createWorker: () => worker,
    });
    abort.abort();
    expect(worker.terminated).toBe(1);
    worker.emitMessage({ blueprint: null, issues: [] });
    await expect(promise).rejects.toMatchObject({ name: "AbortError" });
  });

  it("单图异步导出控制器协调并行时序、exportStarted 与卸载取消", async () => {
    const registry = createRegistryContract();
    const native = makeNativeBlueprint({
      entities: [makeEntity("b1", "storager_1", 0, 0, 0, {})],
    });

    // 场景 A：启动导出后预热失败 -> 报告 error + exportStarted: true，随后导出正常完成并可重连收取
    const winA = createIframeWindowPair();
    const bridgeA = createBlueprintEmbedBridge(winA.child);
    cleanups.push(() => bridgeA.dispose());
    const workerA = createMockWorker();
    const ctrlA = createSingleBlueprintOfficialExportController({
      href: `${viewerPage}?embed=blueprint&blueprintUrl=a.json&exportOfficial=1`,
      bridge: bridgeA,
      createWorker: () => workerA,
    });
    winA.dispatchFromParent({ type: "connect" });
    expect(ctrlA.requested).toBe(true);
    expect(ctrlA.startIfEligible({ rawNativeBlueprintInput: native, registry })).toBe(true);
    expect(ctrlA.started).toBe(true);
    ctrlA.reportStartupError(Object.assign(new Error("预热超时"), { code: "SIMULATION_FAILED" }));
    expect(winA.sentMessages("error").at(-1)?.msg).toMatchObject({
      type: "error",
      error: { code: "SIMULATION_FAILED" },
      exportStarted: true,
    });
    const exported = exportGameBlueprint(native, registry);
    workerA.emitMessage(exported);
    await ctrlA.waitForIdle();
    expect(winA.sentMessages("exportResult")).toHaveLength(1);
    expect(winA.sentMessages("exportResult")[0]!.msg).toMatchObject({
      type: "exportResult",
      blueprint: exported.blueprint,
      issues: exported.issues,
    });
    winA.dispatchFromParent({ type: "connect" });
    expect(winA.sentMessages("error")).toHaveLength(2);
    expect(winA.sentMessages("exportResult")).toHaveLength(2);

    // 场景 B：源文件读取失败（未启动导出）-> 报告 error + exportStarted: false
    const winB = createIsolatedWindowPair();
    const bridgeB = createBlueprintEmbedBridge(winB.child);
    cleanups.push(() => bridgeB.dispose());
    const ctrlB = createSingleBlueprintOfficialExportController({
      href: `${viewerPage}?embed=blueprint&blueprintUrl=missing.json&exportOfficial=1`,
      bridge: bridgeB,
    });
    winB.dispatchFromParent({ type: "connect" });
    ctrlB.reportStartupError(Object.assign(new Error("HTTP 404"), { code: "HTTP_ERROR" }));
    expect(winB.sentMessages("error").at(-1)?.msg).toMatchObject({
      type: "error",
      error: { code: "HTTP_ERROR" },
      exportStarted: false,
    });

    // 场景 C：卸载 dispose 立即终止 Worker 并丢弃迟到结果
    const winC = createIsolatedWindowPair();
    const bridgeC = createBlueprintEmbedBridge(winC.child);
    const workerC = createMockWorker();
    const ctrlC = createSingleBlueprintOfficialExportController({
      href: `${viewerPage}?embed=blueprint&blueprintUrl=a.json&exportOfficial=1`,
      bridge: bridgeC,
      createWorker: () => workerC,
    });
    winC.dispatchFromParent({ type: "connect" });
    ctrlC.startIfEligible({ rawNativeBlueprintInput: native, registry });
    ctrlC.dispose();
    bridgeC.dispose();
    expect(workerC.terminated).toBe(1);
    workerC.emitMessage(exported);
    await ctrlC.waitForIdle();
    expect(winC.sentMessages("exportResult")).toHaveLength(0);
  });
});

describe("专用导出页 blueprint-export.html / blueprint-export.ts / blueprint-export-worker.ts", () => {
  it("blueprint-export.html 仅包含极简挂载节点与脚本，不加载 Canvas/WebGL/React", () => {
    const html = readFileSync("blueprint-export.html", "utf8");
    const doc = new DOMParser().parseFromString(html, "text/html");
    expect(doc.querySelector("canvas")).toBeNull();
    expect(doc.querySelector("#blueprint-export-root")).not.toBeNull();
    expect(doc.querySelector('script[type="module"][src="/blueprint-export.ts"]')).not.toBeNull();
    expect(html).not.toContain("/src/main.tsx");
    expect(html).not.toContain("taptap-compat.js");
  });

  it("同源/跨域带查询串文件导出结果与独立 exportGameBlueprint 完全一致，并支持早连、晚连与重连", async () => {
    const registry = createRegistryContract();
    const native = makeNativeBlueprint({
      name: "带关闭上传的导出页测试",
      entities: [
        makeEntity("box_on", "storager_1", 0, 0, 0, { channelRecipes: { warehouse_submit: "r_warehouse_submit" } }),
        makeEntity("box_off", "storager_1", 4, 0, 0, {}),
      ],
    });
    const expected = exportGameBlueprint(native, registry);
    const remoteUrl = "https://cdn.example/blueprints/design.json?token=a+b&v=1";
    const fetcher = vi.fn<typeof globalThis.fetch>(() => Promise.resolve(new Response(JSON.stringify(native))));
    vi.stubGlobal("fetch", fetcher);

    const { child, parentOrigin, dispatchFromParent, sentMessages } = createIframeWindowPair();
    const pageUrl = new URL(exportPage);
    pageUrl.searchParams.set("blueprintUrl", remoteUrl);

    const session = startBlueprintExportPage({ target: child, href: pageUrl.href, registry });
    cleanups.push(() => session.dispose());

    // 转换完成前先连接一次（早连接）
    dispatchFromParent({ type: "connect" });
    await session.done;

    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledWith(remoteUrl, expect.objectContaining({ credentials: "omit", mode: "cors" }));
    expect(sentMessages("exportResult")).toHaveLength(1);
    expect(sentMessages("exportResult")[0]).toEqual({
      origin: parentOrigin,
      msg: {
        channel: BLUEPRINT_EMBED_CHANNEL,
        version: 1,
        type: "exportResult",
        blueprint: expected.blueprint,
        issues: expected.issues,
      },
    });

    // 重连再次取回同一份缓存结果（不重新 fetch 或转换）
    dispatchFromParent({ type: "connect" });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(sentMessages("exportResult")).toHaveLength(2);
  });

  it("有效 JSON 但原生结构阻断时走 exportResult（blueprint: null + 全部 issues）", async () => {
    const registry = createRegistryContract();
    const inlet = makeEntity("dp_in", "udpipe_loader_1", 0, 0, 0);
    const outlet = makeEntity("dp_out", "udpipe_unloader_1", 5, 0, 0);
    const brokenLink = createDarkPipeSlotLink({ inletEntityId: "missing_inlet", outletEntityId: outlet.id });
    const nativeWithBrokenLink = makeNativeBlueprint({
      entities: [
        makeEntity("box_off", "storager_1", 2, 0, 0, {}),
        inlet,
        outlet,
      ],
      slotLinks: [brokenLink],
    });
    const expected = exportGameBlueprint(nativeWithBrokenLink, registry);
    expect(expected.blueprint).toBeNull();
    expect(expected.issues.some(i => i.code === "STORAGER_WIRELESS_SUBMIT_DISABLED" && i.severity === "warning")).toBe(true);
    expect(expected.issues.some(i => i.code === "DARK_PIPE_LINK_BROKEN" && i.severity === "error")).toBe(true);

    serveFiles({ "broken.json": nativeWithBrokenLink });
    const { child, dispatchFromParent, sentMessages } = createIframeWindowPair();
    const session = startBlueprintExportPage({
      target: child,
      href: `${exportPage}?blueprintUrl=broken.json`,
      registry,
    });
    cleanups.push(() => session.dispose());
    await session.done;

    // 转换完成后再连接（晚连接回放）
    dispatchFromParent({ type: "connect" });
    expect(sentMessages("error")).toHaveLength(0);
    expect(sentMessages("exportResult")).toHaveLength(1);
    expect(sentMessages("exportResult")[0]!.msg).toEqual({
      channel: BLUEPRINT_EMBED_CHANNEL,
      version: 1,
      type: "exportResult",
      blueprint: null,
      issues: expected.issues,
    });
  });

  it("参数缺失、非原生文件、网络/HTTP/JSON/超限/深度超限/超时均返回稳定 error 并可晚连接回放", async () => {
    const registry = createRegistryContract();

    // 1. 缺少参数 -> INVALID_PARAMETER
    const missingWin = createIframeWindowPair();
    const missingSession = startBlueprintExportPage({ target: missingWin.child, href: exportPage, registry });
    cleanups.push(() => missingSession.dispose());
    await missingSession.done;
    missingWin.dispatchFromParent({ type: "connect" });
    expect(missingWin.sentMessages("error")[0]!.msg).toMatchObject({
      type: "error",
      error: { code: "INVALID_PARAMETER" },
    });

    // 2. 游戏蓝图 / 非法 JSON / 404 / 超 4 MiB / 嵌套超 64 层 / CORS 网络失败
    let deep: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i < 66; i += 1) deep = { child: deep };

    const cases: Array<{ name: string; run: () => void; expectedCode: string }> = [
      {
        name: "游戏蓝图",
        run: () => serveFiles({ "game.json": { format: "akeblueprint/1", blue_print_data: { name: "g", bp_size: { x_len: 1, z_len: 1 }, nodes: [] } } }),
        expectedCode: "INVALID_BLUEPRINT",
      },
      {
        name: "非法 JSON",
        run: () => vi.stubGlobal("fetch", vi.fn<typeof fetch>(() => Promise.resolve(new Response("{")))),
        expectedCode: "INVALID_JSON",
      },
      {
        name: "HTTP 404",
        run: () => vi.stubGlobal("fetch", vi.fn<typeof fetch>(() => Promise.resolve(new Response("missing", { status: 404 })))),
        expectedCode: "HTTP_ERROR",
      },
      {
        name: "超过 4 MiB",
        run: () => vi.stubGlobal("fetch", vi.fn<typeof fetch>(() => Promise.resolve(new Response(new Uint8Array(EMBED_BLUEPRINT_MAX_BYTES + 1))))),
        expectedCode: "BLUEPRINT_TOO_LARGE",
      },
      {
        name: "嵌套超过 64 层",
        run: () => serveFiles({ "deep.json": deep }),
        expectedCode: "INVALID_BLUEPRINT",
      },
      {
        name: "CORS 或网络错误",
        run: () => vi.stubGlobal("fetch", vi.fn<typeof fetch>(() => Promise.reject(new TypeError("Failed to fetch")))),
        expectedCode: "LOAD_FAILED",
      },
    ];

    for (const testCase of cases) {
      testCase.run();
      const win = createIframeWindowPair();
      const fileUrl = `${exportPage}?blueprintUrl=${encodeURIComponent(testCase.name === "嵌套超过 64 层" ? "deep.json" : "game.json")}`;
      const session = startBlueprintExportPage({ target: win.child, href: fileUrl, registry });
      cleanups.push(() => session.dispose());
      await session.done;
      win.dispatchFromParent({ type: "connect" });
      expect(win.sentMessages("error")[0]!.msg, testCase.name).toMatchObject({
        type: "error",
        error: { code: testCase.expectedCode },
      });
    }

    // 3. 30 秒读取超时 -> TIMEOUT
    vi.useFakeTimers();
    vi.stubGlobal("fetch", vi.fn<typeof fetch>((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => reject(init.signal?.reason ?? new DOMException("Aborted", "AbortError")), { once: true });
    })));
    const timeoutWin = createIframeWindowPair();
    const timeoutSession = startBlueprintExportPage({
      target: timeoutWin.child,
      href: `${exportPage}?blueprintUrl=slow.json`,
      registry,
    });
    cleanups.push(() => timeoutSession.dispose());
    timeoutWin.dispatchFromParent({ type: "connect" });
    await vi.advanceTimersByTimeAsync(30_000);
    await timeoutSession.done;
    expect(timeoutWin.sentMessages("error")[0]!.msg).toMatchObject({
      type: "error",
      error: { code: "TIMEOUT" },
    });
  });

  it("pagehide 卸载时中止 fetch 与 Worker 并丢弃迟到结果", async () => {
    const abortObserved: boolean[] = [];
    vi.stubGlobal("fetch", vi.fn<typeof fetch>((_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener("abort", () => {
        abortObserved.push(true);
        reject(new DOMException("Aborted", "AbortError"));
      }, { once: true });
    })));

    const { child, dispatchFromParent, postSpy } = createIframeWindowPair();
    const session = startBlueprintExportPage({
      target: child,
      href: `${exportPage}?blueprintUrl=pending.json`,
    });
    dispatchFromParent({ type: "connect" });
    child.dispatchEvent(new Event("pagehide"));
    await session.done;

    expect(abortObserved).toEqual([true]);
    expect(postSpy).not.toHaveBeenCalled();

    // 验证 Worker 阶段 pagehide 卸载也会立即 terminate Worker 并丢弃迟到结果
    const native = makeNativeBlueprint({ entities: [makeEntity("b1", "storager_1", 0, 0, 0, {})] });
    serveFiles({ "ready.json": native });
    const win2 = createIsolatedWindowPair();
    const worker = createMockWorker();
    const session2 = startBlueprintExportPage({
      target: win2.child,
      href: `${exportPage}?blueprintUrl=ready.json`,
      createWorker: () => worker,
    });
    win2.dispatchFromParent({ type: "connect" });
    await vi.waitFor(() => expect(worker.posted).toHaveLength(1));
    win2.child.dispatchEvent(new Event("pagehide"));
    worker.emitMessage({ blueprint: null, issues: [] });
    await session2.done;
    expect(worker.terminated).toBe(1);
    expect(win2.postSpy).not.toHaveBeenCalled();
  });

  it("fetchEmbedNativeBlueprintInput 拒绝超 20,000 实体和不支持版本", async () => {
    const overLimitEntities: Record<string, WorldEntity> = {};
    for (let i = 0; i <= 20_000; i += 1) {
      const id = `e${i}`;
      overLimitEntities[id] = makeEntity(id, "belt_straight_1x1", i, 0, 0);
    }
    serveFiles({
      "too-many.json": {
        schemaVersion: 7,
        blueprintId: "big",
        version: "1.0.0",
        name: "超大蓝图",
        description: "",
        baseId: "draft_box",
        initialGridPoint: { x: 0, y: 0 },
        entities: overLimitEntities,
        entityOrder: Object.keys(overLimitEntities),
        slotLinks: [],
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
      "future.json": {
        schemaVersion: 999,
        blueprintId: "future",
        version: "1.0.0",
        name: "未来版本",
        description: "",
        baseId: "draft_box",
        initialGridPoint: { x: 0, y: 0 },
        entities: {},
        entityOrder: [],
        slotLinks: [],
        createdAt: "2026-01-01T00:00:00.000Z",
        updatedAt: "2026-01-01T00:00:00.000Z",
      },
    });

    await expect(fetchEmbedNativeBlueprintInput("https://planner.example/too-many.json", new AbortController().signal))
      .rejects.toMatchObject({ code: "BLUEPRINT_TOO_LARGE" });
    await expect(fetchEmbedNativeBlueprintInput("https://planner.example/future.json", new AbortController().signal))
      .rejects.toMatchObject({ code: "UNSUPPORTED_VERSION" });
  });

  it("blueprint-export-worker.ts 在 Worker 顶层执行导出并捕获异常", async () => {
    const registry = createRegistryContract();
    const native = makeNativeBlueprint({ entities: [makeEntity("b1", "storager_1", 0, 0, 0, {})] });
    const originalOnMessage = globalThis.onmessage;
    const originalPostMessage = globalThis.postMessage;
    const posted: unknown[] = [];
    globalThis.postMessage = ((msg: unknown) => {
      posted.push(msg);
    }) as typeof globalThis.postMessage;
    try {
      await import("../../../blueprint-export-worker");
      const handler = globalThis.onmessage as ((event: MessageEvent) => void) | null;
      expect(typeof handler).toBe("function");
      handler!({ data: { input: native } } as MessageEvent);
      expect(posted[0]).toEqual(exportGameBlueprint(native, registry));

      // 传入无效 registrySnapshot 触发异常兜底
      handler!({ data: { input: native, registrySnapshot: null } } as MessageEvent);
      expect(posted[1]).toEqual({
        blueprint: null,
        issues: [{ code: "EXPORT_EXECUTION_FAILED", severity: "error", message: expect.any(String) }],
      });
    } finally {
      globalThis.onmessage = originalOnMessage;
      globalThis.postMessage = originalPostMessage;
    }
  });
});
